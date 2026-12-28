/**
 * Sync Engine: replica IndexedDB con el backend cuando hay conexión.
 *
 * Comportamiento:
 *  - push de la outbox por lotes;
 *  - pull incremental (since lastSyncedAt);
 *  - nunca descarta operaciones por fallos de red;
 *  - 401 → sesión expirada: se conservan datos y outbox, se pide re-login;
 *  - solo un `accountDeleted: true` explícito retira la cuenta de este dispositivo.
 */
import type {
  CalendarEntry,
  Garment,
  ImageRecord,
  OutboxOperation,
  Outfit,
  WardrobeShare,
} from '@/lib/domain/types';
import {
  cloudinaryUploadSignatureSchema,
  imageUploadResponseSchema,
  remoteImageMetadataSchema,
  syncPullResponseSchema,
  syncPushResponseSchema,
  type RemoteImageMetadata,
} from '@/lib/domain/validation';
import { z } from 'zod';
import {
  getDB,
  readSyncState,
  readSyncStats,
  writeLastSyncedAt,
  writeSyncState,
} from './db';
import { leaveDeletedAccount } from './account-removal';
import { getLocalProfile } from './kv';
import {
  claimPendingOperations,
  markOperationFailed,
  markOperationSynced,
  releaseStaleSyncing,
} from './outbox';
import {
  applyRemoteCalendarEntry,
  applyRemoteGarment,
  applyRemoteOutfit,
  applyRemoteWardrobeShare,
  markEntitySynced,
} from './repositories';

type SyncStateListener = () => void;

const listeners = new Set<SyncStateListener>();
let running = false;
let activeSync: Promise<void> | null = null;
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let periodicTimer: ReturnType<typeof setInterval> | null = null;
let started = false;
const imageUploads = new Map<string, Promise<boolean>>();

export function subscribeSyncState(listener: SyncStateListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(): void {
  for (const listener of listeners) listener();
}

export class SessionExpiredError extends Error {
  constructor() {
    super('La sesión remota expiró; los datos locales se conservan.');
    this.name = 'SessionExpiredError';
  }
}

export class SessionIdentityMismatchError extends Error {
  constructor() {
    super('La sesión remota pertenece a otra cuenta; no se sincronizó ningún dato.');
    this.name = 'SessionIdentityMismatchError';
  }
}

export class AccountDeletedError extends Error {
  constructor() {
    super('La cuenta fue eliminada; se retiran sus datos de este dispositivo.');
    this.name = 'AccountDeletedError';
  }
}

const remoteSessionSchema = z.discriminatedUnion('authenticated', [
  z.object({
    authenticated: z.literal(false),
    accountDeleted: z.literal(true).optional(),
  }).passthrough(),
  z.object({
    authenticated: z.literal(true),
    profile: z.object({ userId: z.string().uuid() }).passthrough(),
  }).passthrough(),
]);

async function assertRemoteSession(userId: string): Promise<void> {
  const response = await fetch('/api/auth/session', {
    headers: { 'x-requested-with': 'my-closet', 'x-my-closet-account': userId },
    cache: 'no-store',
  });
  if (response.status === 401) throw new SessionExpiredError();
  if (!response.ok) throw new Error(`session HTTP ${response.status}`);
  const session = remoteSessionSchema.parse(await response.json());
  if (!session.authenticated) {
    if (session.accountDeleted) throw new AccountDeletedError();
    throw new SessionExpiredError();
  }
  if (session.profile.userId !== userId) throw new SessionIdentityMismatchError();
}

async function pushBatch(ops: OutboxOperation[]): Promise<void> {
  const response = await fetch('/api/sync/push', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'my-closet' },
    body: JSON.stringify({
      operations: ops.map((op) => ({
        operationId: op.operationId,
        entityType: op.entityType,
        entityId: op.entityId,
        operation: op.operation,
        payload: op.payload,
        clientUpdatedAt: (op.payload as { updatedAt?: string }).updatedAt ?? op.createdAt,
        clientVersion: (op.payload as { version?: number }).version ?? 1,
      })),
    }),
  });

  if (response.status === 401) throw new SessionExpiredError();
  if (!response.ok) throw new Error(`push HTTP ${response.status}`);

  const data = syncPushResponseSchema.parse(await response.json());
  const byId = new Map(data.results.map((r) => [r.operationId, r]));

  for (const op of ops) {
    const result = byId.get(op.operationId);
    if (!result) {
      await markOperationFailed(op.operationId, 'sin respuesta del servidor', false);
      continue;
    }
    switch (result.status) {
      case 'applied':
        await markOperationSynced(op.operationId);
        await markEntitySynced(
          op.entityType,
          op.entityId,
          (op.payload as { version?: number }).version ?? 1,
        );
        break;
      case 'conflict':
        // El servidor conservó una versión más nueva: aplicarla localmente.
        await markOperationSynced(op.operationId);
        if (result.remote) {
          await applyRemote(op.entityType, result.remote);
        }
        break;
      case 'invalid':
        // Error permanente (validación): no reintentar infinitamente.
        await markOperationFailed(op.operationId, 'rechazado por validación del servidor', true);
        break;
    }
  }
}

async function applyRemote(
  entityType: OutboxOperation['entityType'],
  remote: Record<string, unknown>,
): Promise<void> {
  switch (entityType) {
    case 'garment':
      await applyRemoteGarment(remote as unknown as Garment);
      break;
    case 'outfit':
      await applyRemoteOutfit(remote as unknown as Outfit);
      break;
    case 'calendarEntry':
      await applyRemoteCalendarEntry(remote as unknown as CalendarEntry);
      break;
    case 'wardrobeShare':
      await applyRemoteWardrobeShare(remote as unknown as WardrobeShare);
      break;
  }
}

export async function applyRemoteImageMetadata(remote: RemoteImageMetadata): Promise<boolean> {
  const db = getDB();
  const metadata = remoteImageMetadataSchema.parse(remote);
  const existing = await db.images.get(metadata.id);
  if (existing && existing.userId !== metadata.userId) return false;
  const merged: ImageRecord = {
    ...metadata,
    blob: existing?.blob ?? null,
    syncStatus: 'synced',
  };
  await db.images.put(merged);
  return true;
}

async function uploadProcessedImageOnce(imageId: string, userId: string): Promise<boolean> {
  const db = getDB();
  const image = await db.images.get(imageId);
  if (!image || image.userId !== userId || !image.blob || image.width === null || image.height === null) {
    return false;
  }

  if (image.syncStatus === 'synced' && image.remoteUrl) return true;

  const markFailed = async () => {
    const current = await db.images.get(imageId);
    if (current?.userId === userId && current.syncStatus !== 'synced') {
      await db.images.put({ ...current, syncStatus: 'failed' });
    }
  };

  try {

    const signatureResponse = await fetch(`/api/images/sign?id=${encodeURIComponent(image.id)}`, {
      headers: { 'x-requested-with': 'my-closet' },
    });
    if (signatureResponse.status === 401) throw new SessionExpiredError();
    if (signatureResponse.ok) {
      const signed = cloudinaryUploadSignatureSchema.parse(await signatureResponse.json());
      const cloudinaryForm = new FormData();
      cloudinaryForm.append('file', image.blob, `${image.id}.webp`);
      cloudinaryForm.append('api_key', signed.apiKey);
      cloudinaryForm.append('timestamp', String(signed.timestamp));
      cloudinaryForm.append('folder', signed.folder);
      cloudinaryForm.append('public_id', signed.publicId);
      cloudinaryForm.append('overwrite', 'false');
      cloudinaryForm.append('signature', signed.signature);
      const uploadedToCloudinary = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(signed.cloudName)}/image/upload`,
        { method: 'POST', body: cloudinaryForm },
      );
      if (!uploadedToCloudinary.ok && uploadedToCloudinary.status !== 409) {
        await markFailed();
        return false;
      }
      const finalized = await fetch('/api/images/finalize', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-requested-with': 'my-closet',
        },
        body: JSON.stringify({ id: image.id, authorizationId: signed.authorizationId }),
      });
      if (finalized.status === 401) throw new SessionExpiredError();
      if (!finalized.ok) {
        await markFailed();
        return false;
      }
      const result = imageUploadResponseSchema.parse(await finalized.json());
      await applyRemoteImageMetadata(result.image);
      return true;
    }
    if (signatureResponse.status !== 501) {
      await markFailed();
      return false;
    }

    const form = new FormData();
    form.append('id', image.id);
    form.append('width', String(image.width));
    form.append('height', String(image.height));
    form.append('file', image.blob, `${image.id}.webp`);
    const response = await fetch('/api/images', {
      method: 'POST',
      headers: { 'x-requested-with': 'my-closet' },
      body: form,
    });
    if (response.status === 401) throw new SessionExpiredError();
    if (!response.ok) {
      await markFailed();
      return false;
    }
    const uploaded = imageUploadResponseSchema.parse(await response.json());
    await applyRemoteImageMetadata(uploaded.image);
    return true;
  } catch (error) {
    await markFailed();
    throw error;
  }
}

/**
 * Sube una imagen procesada concreta. Todos los consumidores de la misma
 * imagen comparten una única promesa para evitar carreras entre la acción de
 * Perfil y el ciclo automático de sincronización.
 */
export function uploadProcessedImage(imageId: string, userId: string): Promise<boolean> {
  const key = `${userId}:${imageId}`;
  const active = imageUploads.get(key);
  if (active) return active;

  const task = uploadProcessedImageOnce(imageId, userId).finally(() => {
    if (imageUploads.get(key) === task) imageUploads.delete(key);
  });
  imageUploads.set(key, task);
  return task;
}

/** Libera una imagen retenida localmente para subirla después de guardar su entidad. */
export async function queueProcessedImage(imageId: string, userId: string): Promise<void> {
  const db = getDB();
  const image = await db.images.get(imageId);
  if (!image || image.userId !== userId || !image.blob) return;
  if (image.syncStatus !== 'synced' || !image.remoteUrl) {
    await db.images.put({ ...image, syncStatus: 'pending' });
    void maybeSync();
  }
}

async function pushPendingImages(userId: string): Promise<void> {
  const db = getDB();
  const pending = (await db.images.where('syncStatus').anyOf(['pending', 'failed']).toArray())
    .filter((image) => image.userId === userId);
  for (const image of pending) {
    await uploadProcessedImage(image.id, userId);
  }
}

async function pull(userId: string): Promise<void> {
  let state = await readSyncState(userId);
  let cursor = state.pullCursor;
  let resetInvalidCursor = true;

  for (;;) {
    const params = new URLSearchParams({ limit: '100' });
    if (cursor) params.set('cursor', cursor);
    else if (state.lastPulledAt) params.set('since', state.lastPulledAt);

    const response = await fetch(`/api/sync/pull?${params.toString()}`, {
      headers: { 'x-requested-with': 'my-closet' },
    });
    if (response.status === 401) throw new SessionExpiredError();
    if (response.status === 400 && cursor && resetInvalidCursor) {
      await writeSyncState(userId, { pullCursor: undefined });
      state = await readSyncState(userId);
      cursor = undefined;
      resetInvalidCursor = false;
      continue;
    }
    if (!response.ok) throw new Error(`pull HTTP ${response.status}`);

    const data = syncPullResponseSchema.parse(await response.json());
    for (const image of data.images) await applyRemoteImageMetadata(image);
    for (const garment of data.garments) await applyRemoteGarment(garment);
    for (const outfit of data.outfits) await applyRemoteOutfit(outfit);
    for (const entry of data.calendarEntries) await applyRemoteCalendarEntry(entry);
    for (const share of data.wardrobeShares) await applyRemoteWardrobeShare(share);

    if (data.hasMore) {
      if (!data.nextCursor) throw new Error('pull paginado sin cursor de continuación');
      cursor = data.nextCursor;
      await writeSyncState(userId, { pullCursor: cursor });
      continue;
    }
    await writeSyncState(userId, {
      lastPulledAt: data.serverTime,
      pullCursor: undefined,
    });
    return;
  }
}

async function syncAccount(userId: string): Promise<void> {
  await releaseStaleSyncing(userId);
  await pushPendingImages(userId);

  // Push por lotes hasta agotar la outbox.
  for (;;) {
    const batch = await claimPendingOperations(50, userId);
    if (batch.length === 0) break;
    await pushBatch(batch);
  }
  await pull(userId);
  await writeLastSyncedAt(userId, new Date().toISOString());
}

/** Un 401 a mitad del ciclo puede ser expiración o baja: se pregunta una sola vez. */
async function syncCheckedAccount(userId: string): Promise<void> {
  await assertRemoteSession(userId);
  try {
    await syncAccount(userId);
  } catch (error) {
    if (error instanceof SessionExpiredError) {
      await assertRemoteSession(userId).catch((recheck: unknown) => {
        if (recheck instanceof AccountDeletedError) throw recheck;
      });
    }
    throw error;
  }
}

/** Ejecuta un ciclo completo push+pull. Lanza si la sesión expiró o la cuenta se eliminó. */
export function runSync(): Promise<void> {
  if (activeSync) return activeSync;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return Promise.resolve();

  activeSync = (async () => {
    // Sin perfil local no hay sesión que sincronizar (evita 401 espurios).
    const profile = await getLocalProfile();
    if (!profile) return;
    running = true;
    notify();
    try {
      await syncCheckedAccount(profile.userId);
    } catch (error) {
      if (error instanceof AccountDeletedError) await leaveDeletedAccount(profile.userId);
      throw error;
    }
  })().finally(() => {
    running = false;
    activeSync = null;
    notify();
  });
  return activeSync;
}

/** Sincroniza si es posible; los errores de red se ignoran silenciosamente. */
export async function maybeSync(): Promise<void> {
  if (typeof window === 'undefined') return;
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    void runSync().catch(() => {
      /* offline o servidor no disponible: estado normal */
    });
  }, 800);
}

/**
 * Arranca los disparadores: reconnect, foreground, intervalo y carga.
 * No depende de Background Sync: siempre hay fallback al abrir/reanudar.
 */
export function startSyncEngine(): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  window.addEventListener('online', () => void maybeSync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void maybeSync();
  });
  periodicTimer = setInterval(() => void maybeSync(), 60_000);

  // Background Sync cuando exista soporte (además del fallback anterior).
  if ('serviceWorker' in navigator && 'SyncManager' in window) {
    void navigator.serviceWorker.ready.then((registration) => {
      return (registration as ServiceWorkerRegistration & {
        sync?: { register: (tag: string) => Promise<void> };
      }).sync?.register('outbox-sync');
    }).catch(() => undefined);
  }

  void maybeSync();
}

export function stopSyncEngine(): void {
  if (periodicTimer) clearInterval(periodicTimer);
  periodicTimer = null;
  started = false;
}

export function isSyncRunning(): boolean {
  return running;
}

export { readSyncStats };
