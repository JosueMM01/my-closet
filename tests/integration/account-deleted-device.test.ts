import 'fake-indexeddb/auto';

import { randomBytes, randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { syncPullResponseSchema } from '@/lib/domain/validation';
import { leaveDeletedAccount } from '@/lib/local/account-removal';
import { getDB } from '@/lib/local/db';
import { getLocalProfile, setLocalProfile } from '@/lib/local/kv';
import { createGarment } from '@/lib/local/repositories';
import { AccountDeletedError, runSync, SessionExpiredError, SessionIdentityMismatchError } from '@/lib/local/sync-engine';
import { closeServerDB, getServerDB, type SqliteServerDB } from '@/server/db';
import { deleteOwnAccount, deletionDigest } from '@/server/repositories/account-deletion-repository';
import { credentialFingerprint } from '@/server/repositories/email-change-repository';
import { pullAll } from '@/server/repositories/sync-repository';

const cookies = vi.hoisted(() => new Map<string, string>());
vi.mock('next/headers', () => ({ cookies: async () => ({
  get: (name: string) => cookies.has(name) ? { value: cookies.get(name) } : undefined,
  set: (name: string, value: string) => cookies.set(name, value),
  delete: (name: string) => cookies.delete(name),
}) }));
import { GET as sessionRoute } from '@/app/api/auth/session/route';
import { createSession } from '@/server/auth/session';

let database: SqliteServerDB;
const now = () => new Date().toISOString();

beforeEach(async () => {
  vi.stubEnv('DATABASE_PROVIDER', 'sqlite');
  vi.stubEnv('DATABASE_URL', 'file::memory:');
  vi.stubEnv('AUTH_SECRET', 'isolated-deleted-device-only');
  cookies.clear();
  await closeServerDB();
  const db = await getServerDB();
  if (db.dialect !== 'sqlite') throw new Error('Solo SQLite aislado');
  database = db;
  for (const table of getDB().tables) await table.clear();
});
afterEach(async () => {
  await closeServerDB();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

function serverUser() {
  const userId = randomUUID();
  database.raw.prepare('INSERT INTO users(id,email,display_name,password_hash,created_at) VALUES(?,?,?,?,?)')
    .run(userId, `${userId}@example.test`, 'Cuenta sintética', 'synthetic-credential-hash', now());
  return userId;
}

async function deleteAccount(userId: string) {
  const sessionId = randomBytes(32).toString('hex');
  database.raw.prepare('INSERT INTO sessions(id,user_id,expires_at) VALUES(?,?,?)').run(sessionId, userId, '2099-01-01T00:00:00.000Z');
  await deleteOwnAccount({ userId, sessionId, sessionHash: deletionDigest('session', sessionId),
    credentialHash: credentialFingerprint('synthetic-credential-hash') }, database);
}

function sessionRequest(accountId?: string) {
  return new Request('http://localhost/api/auth/session',
    accountId === undefined ? undefined : { headers: { 'x-my-closet-account': accountId } });
}

describe('respuesta de sesión para una cuenta eliminada', () => {
  it('solo avisa de la baja ante el id exacto de una cuenta eliminada', async () => {
    const deleted = serverUser();
    const alive = serverUser();
    await deleteAccount(deleted);

    const response = await sessionRoute(sessionRequest(deleted));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ authenticated: false, accountDeleted: true });

    for (const request of [sessionRequest(alive), sessionRequest(randomUUID()), sessionRequest('no-es-un-uuid'),
      sessionRequest(), undefined]) {
      expect(await (await sessionRoute(request)).json()).toEqual({ authenticated: false });
    }
  });

  it('con una sesión válida ignora la cabecera', async () => {
    const deleted = serverUser();
    const alive = serverUser();
    await deleteAccount(deleted);
    await createSession(alive);
    const body: unknown = await (await sessionRoute(sessionRequest(deleted))).json();
    expect(body).toMatchObject({ authenticated: true, profile: { userId: alive } });
    expect(body).not.toHaveProperty('accountDeleted');
  });
});

describe('accesos compartidos que deja una baja', () => {
  it.each(['propietaria', 'invitada'])('la otra persona sigue pudiendo sincronizar si se elimina la cuenta %s', async (role) => {
    const deleted = serverUser();
    const other = serverUser();
    const [grantor, grantee] = role === 'propietaria' ? [deleted, other] : [other, deleted];
    database.raw.prepare(`INSERT INTO wardrobe_shares(id,grantor_id,grantee_id,permission,invite_token,created_at,updated_at,server_updated_at)
      VALUES(?,?,?,?,?,?,?,?)`).run(randomUUID(), grantor, grantee, 'VIEW', randomBytes(24).toString('base64url'), now(), now(), now());
    await deleteAccount(deleted);

    // Con el grantee eliminado, la fila solo sigue siendo de quien la concedió.
    const page = syncPullResponseSchema.parse(await pullAll(other, null));
    expect(page.wardrobeShares).toHaveLength(1);
    expect(page.wardrobeShares[0]?.deletedAt).not.toBeNull();
  });
});

const fetchMock = vi.fn<typeof fetch>();
const replace = vi.fn<(url: string) => void>();
const cacheNames = new Set<string>();

/** Perfil local con trabajo pendiente, más datos de otra cuenta en el mismo dispositivo. */
async function seedDevice(userId: string) {
  await setLocalProfile({ userId, email: 'synthetic@example.test', displayName: 'Sintético',
    createdAt: now(), role: 'USER', profileImageId: null });
  await createGarment(userId, { name: 'Pendiente', category: 'tops', colors: [] });
  await getDB().images.put({ id: randomUUID(), userId, mimeType: 'image/webp', width: 2, height: 2, byteSize: 4,
    createdAt: now(), updatedAt: now(), blob: new Blob(['webp'], { type: 'image/webp' }), remoteUrl: null,
    storageProvider: 'local', storageKey: null, syncStatus: 'pending' });
  const foreignId = randomUUID();
  await createGarment(foreignId, { name: 'Ajena', category: 'tops', colors: [] });
  return foreignId;
}

async function expectDataKept(userId: string) {
  expect(replace).not.toHaveBeenCalled();
  expect(cacheNames.size).toBe(4);
  expect(await getLocalProfile()).toMatchObject({ userId });
  expect(await getDB().garments.where('userId').equals(userId).count()).toBe(1);
  expect(await getDB().images.where('userId').equals(userId).count()).toBe(1);
  expect(await getDB().outbox.where('userId').equals(userId).count()).toBeGreaterThan(0);
}

const requestedPaths = () => fetchMock.mock.calls.map(([input]) => String(input).split('?')[0]);

const activeSession = (userId: string) => Response.json({ authenticated: true, profile: { userId } });
const expiredSession = () => Response.json({ authenticated: false });
const deletedSession = () => Response.json({ authenticated: false, accountDeleted: true });
const unauthorized = () => new Response(null, { status: 401 });

describe('cliente en otro dispositivo', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    replace.mockReset();
    cacheNames.clear();
    for (const name of ['mc-images-v8', 'mc-runtime-v8', 'mc-static-v8', 'mc-background-removal-1']) cacheNames.add(name);
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('navigator', { onLine: true });
    vi.stubGlobal('window', { location: { replace } });
    vi.stubGlobal('caches', {
      keys: async () => [...cacheNames],
      delete: async (name: string) => cacheNames.delete(name),
    });
  });

  it('con accountDeleted no envía nada y purga solo esa cuenta al recargar', async () => {
    const userId = serverUser();
    await deleteAccount(userId);
    const foreignId = await seedDevice(userId);
    // La respuesta sale de la ruta real: cubre el contrato de la cabecera.
    fetchMock.mockImplementation(async (input, init) =>
      sessionRoute(new Request(`http://localhost${String(input)}`, init)));
    const messages: unknown[] = [];
    const channel = new BroadcastChannel('my-closet-account');
    const received = new Promise<void>((resolve) => {
      channel.onmessage = (event: MessageEvent<unknown>) => { messages.push(event.data); resolve(); };
    });

    await expect(runSync()).rejects.toBeInstanceOf(AccountDeletedError);
    await received;
    channel.close();

    expect(requestedPaths()).toEqual(['/api/auth/session']);
    expect(replace).toHaveBeenCalledExactlyOnceWith('/login?account=deleted');
    expect(messages).toEqual([{ type: 'account-deleted', userId }]);
    expect([...cacheNames]).toEqual(['mc-static-v8', 'mc-background-removal-1']);
    expect((await getDB().outbox.where('userId').equals(userId).toArray()).every((op) => op.status === 'pending')).toBe(true);

    expect(await getLocalProfile()).toBeNull();
    for (const table of [getDB().garments, getDB().images, getDB().outbox]) {
      expect(await table.where('userId').equals(userId).count()).toBe(0);
    }
    expect(await getDB().garments.where('userId').equals(foreignId).count()).toBe(1);
    expect(await getDB().outbox.where('userId').equals(foreignId).count()).toBe(1);
  });

  it.each<[string, () => Promise<Response>]>([
    ['sesión expirada', async () => expiredSession()],
    ['401', async () => unauthorized()],
    ['error 500', async () => Response.json({ authenticated: false, accountDeleted: true }, { status: 500 })],
    ['fallo de red', async () => { throw new TypeError('offline'); }],
    ['sesión de otra cuenta', async () => Response.json({ authenticated: true, profile: { userId: randomUUID() }, accountDeleted: true })],
    ['valor que no es el booleano true', async () => Response.json({ authenticated: false, accountDeleted: 'true' })],
  ])('conserva datos y outbox ante %s, sin peticiones extra', async (_name, respond) => {
    const userId = randomUUID();
    await seedDevice(userId);
    fetchMock.mockImplementation(respond);
    const failure: unknown = await runSync().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure).not.toBeInstanceOf(AccountDeletedError);
    expect(fetchMock).toHaveBeenCalledOnce();
    await expectDataKept(userId);
  });

  it('distingue la sesión de otra cuenta', async () => {
    const userId = randomUUID();
    await seedDevice(userId);
    fetchMock.mockImplementation(async () => activeSession(randomUUID()));
    await expect(runSync()).rejects.toBeInstanceOf(SessionIdentityMismatchError);
    await expectDataKept(userId);
  });

  /** El 401 llega en el paso indicado; los anteriores responden con normalidad. */
  function failHalfway(userId: string, step: 'imagen' | 'push' | 'pull', recheck: () => Response) {
    let checks = 0;
    fetchMock.mockImplementation(async (input, init) => {
      const path = String(input).split('?')[0];
      if (path === '/api/auth/session') return ++checks === 1 ? activeSession(userId) : recheck();
      if (path === '/api/images/sign') return step === 'imagen' ? unauthorized() : new Response(null, { status: 503 });
      if (path === '/api/sync/push') {
        if (step === 'push') return unauthorized();
        const body = JSON.parse(String(init?.body)) as { operations: { operationId: string }[] };
        return Response.json({ serverTime: now(), results: body.operations.map(({ operationId }) => ({ operationId, status: 'invalid' })) });
      }
      if (path === '/api/sync/pull') return unauthorized();
      throw new Error(`Solicitud inesperada: ${path}`);
    });
    return () => checks;
  }

  const steps = ['imagen', 'push', 'pull'] as const;

  it.each(steps)('un 401 de %s con sesión expirada conserva todo', async (step) => {
    const userId = randomUUID();
    await seedDevice(userId);
    const checks = failHalfway(userId, step, expiredSession);
    await expect(runSync()).rejects.toBeInstanceOf(SessionExpiredError);
    expect(checks()).toBe(2);
    await expectDataKept(userId);
  });

  it('si la segunda comprobación falla, el 401 se trata como expiración', async () => {
    const userId = randomUUID();
    await seedDevice(userId);
    const checks = failHalfway(userId, 'push', () => new Response(null, { status: 500 }));
    await expect(runSync()).rejects.toBeInstanceOf(SessionExpiredError);
    expect(checks()).toBe(2);
    await expectDataKept(userId);
  });

  it.each(steps)('un 401 de %s seguido de accountDeleted retira la cuenta', async (step) => {
    const userId = randomUUID();
    await seedDevice(userId);
    const checks = failHalfway(userId, step, deletedSession);
    await expect(runSync()).rejects.toBeInstanceOf(AccountDeletedError);
    expect(checks()).toBe(2);
    expect(replace).toHaveBeenCalledExactlyOnceWith('/login?account=deleted');
    expect(await getLocalProfile()).toBeNull();
    expect(await getDB().outbox.where('userId').equals(userId).count()).toBe(0);
  });

  it('salir dos veces, a la vez o después, no falla ni borra datos ajenos', async () => {
    const userId = randomUUID();
    const foreignId = await seedDevice(userId);
    await Promise.all([leaveDeletedAccount(userId), leaveDeletedAccount(userId)]);
    expect(replace).toHaveBeenCalledOnce();
    expect(await getLocalProfile()).toBeNull();
    await leaveDeletedAccount(userId);
    expect(await getLocalProfile()).toBeNull();
    expect(await getDB().garments.where('userId').equals(foreignId).count()).toBe(1);
  });

  it('un fallo de Cache Storage no impide la salida', async () => {
    const userId = randomUUID();
    await seedDevice(userId);
    vi.stubGlobal('caches', { keys: async () => { throw new Error('sin cuota'); } });
    await leaveDeletedAccount(userId);
    expect(replace).toHaveBeenCalledOnce();
    expect(await getLocalProfile()).toBeNull();
  });
});
