/**
 * Repositorio de sincronización compartido por SQLite y PostgreSQL.
 */
import { and, asc, eq, gt, gte, getTableColumns, inArray, isNull, lte, or, sql } from 'drizzle-orm';
import { resolveConflict } from '@/lib/domain/conflict';
import {
  syncPullCursorPayloadSchema,
  type SyncPullCursorPayload,
} from '@/lib/domain/validation';
import type {
  CalendarEntry,
  Garment,
  ImageRecord,
  Outfit,
  PublicGarment,
  PublicOutfit,
  WardrobeShare,
} from '@/lib/domain/types';
import { getServerDB, pgSchema, sqliteSchema, type ServerDB } from '@/server/db';
import { enqueueOrphanImageDeletionSql, UNAVAILABLE_IMAGE_STATES } from './account-deletion-repository';

export type UpsertOutcome<T> =
  | { status: 'applied'; entity: T }
  | { status: 'conflict'; remote: T };

// --- Mapeo fila ↔ entidad --------------------------------------------------

type GarmentRow =
  | typeof sqliteSchema.garments.$inferSelect
  | typeof pgSchema.garments.$inferSelect;
type OutfitRow =
  | typeof sqliteSchema.outfits.$inferSelect
  | typeof pgSchema.outfits.$inferSelect;
type CalendarRow =
  | typeof sqliteSchema.calendarEntries.$inferSelect
  | typeof pgSchema.calendarEntries.$inferSelect;
type ShareRow =
  | typeof sqliteSchema.wardrobeShares.$inferSelect
  | typeof pgSchema.wardrobeShares.$inferSelect;
type ImageRow =
  | typeof sqliteSchema.images.$inferSelect
  | typeof pgSchema.images.$inferSelect;

function fromGarmentRow(row: GarmentRow): Garment {
  return {
    id: row.id,
    userId: row.userId,
    shareableId: row.shareableId,
    name: row.name,
    category: row.category,
    colors: JSON.parse(row.colors) as string[],
    brand: row.brand,
    size: row.size,
    notes: row.notes,
    washingInstructions: row.washingInstructions,
    dateAcquired: row.dateAcquired,
    archived: row.archived,
    favorite: row.favorite,
    photoId: row.photoId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    deletedAt: row.deletedAt,
    syncStatus: 'synced',
  };
}

function fromImageRow(row: ImageRow): Omit<ImageRecord, 'blob' | 'syncStatus'> {
  return {
    id: row.id,
    userId: row.userId,
    mimeType: row.mimeType,
    width: row.width,
    height: row.height,
    byteSize: row.byteSize,
    remoteUrl: row.remoteUrl ?? `/api/images/${row.id}`,
    storageProvider: row.storageProvider,
    storageKey: row.storageKey,
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    updatedAt: row.updatedAt instanceof Date ? row.updatedAt.toISOString() : row.updatedAt,
  };
}

function fromOutfitRow(row: OutfitRow): Outfit {
  return {
    id: row.id,
    userId: row.userId,
    shareableId: row.shareableId,
    name: row.name,
    notes: row.notes,
    slots: JSON.parse(row.slots) as Outfit['slots'],
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    deletedAt: row.deletedAt,
    syncStatus: 'synced',
  };
}

function fromCalendarRow(row: CalendarRow): CalendarEntry {
  return {
    id: row.id,
    userId: row.userId,
    date: row.date,
    outfitId: row.outfitId,
    wornAt: row.wornAt,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    deletedAt: row.deletedAt,
    syncStatus: 'synced',
  };
}

function fromShareRow(row: ShareRow): WardrobeShare {
  return {
    id: row.id,
    grantorId: row.grantorId,
    granteeId: row.granteeId,
    granteeEmail: row.granteeEmail,
    permission: row.permission,
    inviteToken: row.inviteToken,
    acceptedAt: row.acceptedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    version: row.version,
    deletedAt: row.deletedAt,
    syncStatus: 'synced',
  };
}

// --- Upserts con detección de conflictos ------------------------------------

async function upsertGeneric<T extends { id: string; version: number; updatedAt: string; deletedAt: string | null }>(
  existing: T | undefined,
  incoming: T,
  write: () => Promise<void>,
): Promise<UpsertOutcome<T>> {
  if (existing && resolveConflict(existing, incoming) === 'local') {
    return { status: 'conflict', remote: existing };
  }
  await write();
  return { status: 'applied', entity: incoming };
}

function toGarmentValues(userId: string, garment: Garment) {
  return {
    id: garment.id,
    userId,
    shareableId: garment.shareableId,
    name: garment.name,
    category: garment.category,
    colors: JSON.stringify(garment.colors),
    brand: garment.brand,
    size: garment.size,
    notes: garment.notes,
    washingInstructions: garment.washingInstructions,
    dateAcquired: garment.dateAcquired,
    archived: garment.archived,
    favorite: garment.favorite,
    photoId: garment.photoId,
    createdAt: garment.createdAt,
    updatedAt: garment.updatedAt,
    version: garment.version,
    deletedAt: garment.deletedAt,
  };
}

function uniqueIds(...ids: (string | null | undefined)[]): string[] {
  return [...new Set(ids.filter((id): id is string => !!id))];
}

/** Fotos que esta escritura puede haber dejado sin ninguna prenda. */
function orphanCandidates(existing: Garment | undefined, written: Garment): string[] {
  if (written.deletedAt !== null) return uniqueIds(written.photoId, existing?.photoId);
  return existing?.photoId === written.photoId ? [] : uniqueIds(existing?.photoId);
}

export async function upsertGarment(
  userId: string,
  garment: Garment,
  database?: ServerDB,
): Promise<UpsertOutcome<Garment>> {
  const db = database ?? await getServerDB();
  if (db.dialect === 'postgres') {
    return db.postgres.transaction(async (tx): Promise<UpsertOutcome<Garment>> => {
      // Orden fijo para no interbloquear: usuario, prenda, imágenes (por id), trabajos.
      // La baja de cuenta toma usuario -> imágenes -> prendas; el usuario primero las serializa.
      await tx.select({ id: pgSchema.users.id }).from(pgSchema.users)
        .where(eq(pgSchema.users.id, userId)).for('share');
      const [row] = await tx.select().from(pgSchema.garments)
        .where(eq(pgSchema.garments.id, garment.id)).for('update');
      const existing = row ? fromGarmentRow(row) : undefined;
      if (existing && existing.userId !== userId) throw new OwnershipError();
      if (existing && resolveConflict(existing, garment) === 'local') {
        return { status: 'conflict', remote: existing };
      }
      // Antes de escribir: el trigger de la prenda toma FOR SHARE sobre la imagen y
      // subir después a FOR UPDATE interbloquearía dos bajas concurrentes.
      const imageIds = uniqueIds(garment.photoId, existing?.photoId);
      if (imageIds.length) {
        await tx.select({ id: pgSchema.images.id }).from(pgSchema.images)
          .where(inArray(pgSchema.images.id, imageIds)).orderBy(asc(pgSchema.images.id)).for('update');
      }
      let written = garment;
      if (garment.photoId) {
        const [job] = await tx.select({ state: pgSchema.imageDeletionJobs.state }).from(pgSchema.imageDeletionJobs)
          .where(and(eq(pgSchema.imageDeletionJobs.imageId, garment.photoId),
            inArray(pgSchema.imageDeletionJobs.state, [...UNAVAILABLE_IMAGE_STATES])));
        // La foto ya no existe: conservar la prenda evita que el trigger atasque el outbox.
        if (job) written = { ...garment, photoId: null };
      }
      // Después de los bloqueos: una espera no debe dejar la marca detras del cursor de pull.
      const now = new Date();
      const values = { ...toGarmentValues(userId, written), serverUpdatedAt: now };
      await tx.insert(pgSchema.garments).values(values)
        .onConflictDoUpdate({ target: pgSchema.garments.id, set: values });
      for (const imageId of orphanCandidates(existing, written)) {
        await tx.execute(enqueueOrphanImageDeletionSql(imageId, userId, now.toISOString()));
      }
      return { status: 'applied', entity: written };
    });
  }
  // better-sqlite3: la transacción es síncrona, sin await dentro.
  return db.sqlite.transaction((tx): UpsertOutcome<Garment> => {
    const row = tx.select().from(sqliteSchema.garments)
      .where(eq(sqliteSchema.garments.id, garment.id)).get();
    const existing = row ? fromGarmentRow(row) : undefined;
    // Protección IDOR: la entidad pertenece a otro usuario.
    if (existing && existing.userId !== userId) throw new OwnershipError();
    if (existing && resolveConflict(existing, garment) === 'local') {
      return { status: 'conflict', remote: existing };
    }
    let written = garment;
    if (garment.photoId) {
      const job = tx.select({ state: sqliteSchema.imageDeletionJobs.state }).from(sqliteSchema.imageDeletionJobs)
        .where(and(eq(sqliteSchema.imageDeletionJobs.imageId, garment.photoId),
          inArray(sqliteSchema.imageDeletionJobs.state, [...UNAVAILABLE_IMAGE_STATES])))
        .get();
      if (job) written = { ...garment, photoId: null };
    }
    const now = new Date();
    const values = { ...toGarmentValues(userId, written), serverUpdatedAt: now.toISOString() };
    tx.insert(sqliteSchema.garments).values(values)
      .onConflictDoUpdate({ target: sqliteSchema.garments.id, set: values })
      .run();
    for (const imageId of orphanCandidates(existing, written)) {
      tx.all(enqueueOrphanImageDeletionSql(imageId, userId, now.toISOString()));
    }
    return { status: 'applied', entity: written };
  }, { behavior: 'immediate' });
}

export async function upsertOutfit(
  userId: string,
  outfit: Outfit,
): Promise<UpsertOutcome<Outfit>> {
  const db = await getServerDB();
  if (db.dialect === 'postgres') {
    const existingRow = await db.postgres
      .select()
      .from(pgSchema.outfits)
      .where(eq(pgSchema.outfits.id, outfit.id))
      .limit(1);
    const existing = existingRow[0] ? fromOutfitRow(existingRow[0]) : undefined;
    if (existing && existing.userId !== userId) throw new OwnershipError();
    const values = {
      id: outfit.id,
      userId,
      shareableId: outfit.shareableId,
      name: outfit.name,
      notes: outfit.notes,
      slots: JSON.stringify(outfit.slots),
      createdAt: outfit.createdAt,
      updatedAt: outfit.updatedAt,
      serverUpdatedAt: new Date(),
      version: outfit.version,
      deletedAt: outfit.deletedAt,
    };
    return upsertGeneric(existing, outfit, async () => {
      await db.postgres
        .insert(pgSchema.outfits)
        .values(values)
        .onConflictDoUpdate({ target: pgSchema.outfits.id, set: values });
    });
  }
  const sqlite = db.sqlite;
  const existingRow = await sqlite
    .select()
    .from(sqliteSchema.outfits)
    .where(eq(sqliteSchema.outfits.id, outfit.id))
    .limit(1);
  const existing = existingRow[0] ? fromOutfitRow(existingRow[0]) : undefined;
  if (existing && existing.userId !== userId) throw new OwnershipError();
  const values = {
    id: outfit.id,
    userId,
    shareableId: outfit.shareableId,
    name: outfit.name,
    notes: outfit.notes,
    slots: JSON.stringify(outfit.slots),
    createdAt: outfit.createdAt,
    updatedAt: outfit.updatedAt,
    serverUpdatedAt: new Date().toISOString(),
    version: outfit.version,
    deletedAt: outfit.deletedAt,
  };
  return upsertGeneric(existing, outfit, async () => {
    await sqlite
      .insert(sqliteSchema.outfits)
      .values(values)
      .onConflictDoUpdate({ target: sqliteSchema.outfits.id, set: values });
  });
}

export async function upsertCalendarEntry(
  userId: string,
  entry: CalendarEntry,
): Promise<UpsertOutcome<CalendarEntry>> {
  const db = await getServerDB();
  if (db.dialect === 'postgres') {
    const existingRow = await db.postgres
      .select()
      .from(pgSchema.calendarEntries)
      .where(eq(pgSchema.calendarEntries.id, entry.id))
      .limit(1);
    const existing = existingRow[0] ? fromCalendarRow(existingRow[0]) : undefined;
    if (existing && existing.userId !== userId) throw new OwnershipError();
    const values = {
      id: entry.id,
      userId,
      date: entry.date,
      outfitId: entry.outfitId,
      wornAt: entry.wornAt,
      notes: entry.notes,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      serverUpdatedAt: new Date(),
      version: entry.version,
      deletedAt: entry.deletedAt,
    };
    return upsertGeneric(existing, entry, async () => {
      await db.postgres
        .insert(pgSchema.calendarEntries)
        .values(values)
        .onConflictDoUpdate({ target: pgSchema.calendarEntries.id, set: values });
    });
  }
  const sqlite = db.sqlite;
  const existingRow = await sqlite
    .select()
    .from(sqliteSchema.calendarEntries)
    .where(eq(sqliteSchema.calendarEntries.id, entry.id))
    .limit(1);
  const existing = existingRow[0] ? fromCalendarRow(existingRow[0]) : undefined;
  if (existing && existing.userId !== userId) throw new OwnershipError();
  const values = {
    id: entry.id,
    userId,
    date: entry.date,
    outfitId: entry.outfitId,
    wornAt: entry.wornAt,
    notes: entry.notes,
    createdAt: entry.createdAt,
    updatedAt: entry.updatedAt,
    serverUpdatedAt: new Date().toISOString(),
    version: entry.version,
    deletedAt: entry.deletedAt,
  };
  return upsertGeneric(existing, entry, async () => {
    await sqlite
      .insert(sqliteSchema.calendarEntries)
      .values(values)
      .onConflictDoUpdate({ target: sqliteSchema.calendarEntries.id, set: values });
  });
}

export async function upsertWardrobeShare(
  userId: string,
  share: WardrobeShare,
): Promise<UpsertOutcome<WardrobeShare>> {
  const db = await getServerDB();
  if (db.dialect === 'postgres') {
    const existingRow = await db.postgres
      .select()
      .from(pgSchema.wardrobeShares)
      .where(eq(pgSchema.wardrobeShares.id, share.id))
      .limit(1);
    const existing = existingRow[0] ? fromShareRow(existingRow[0]) : undefined;
    if (existing && existing.grantorId !== userId) throw new OwnershipError();
    if (share.grantorId !== userId) throw new OwnershipError();
    const values = {
      id: share.id,
      grantorId: userId,
      granteeId: share.granteeId,
      granteeEmail: share.granteeEmail,
      permission: share.permission,
      inviteToken: share.inviteToken,
      acceptedAt: share.acceptedAt,
      createdAt: share.createdAt,
      updatedAt: share.updatedAt,
      serverUpdatedAt: new Date(),
      version: share.version,
      deletedAt: share.deletedAt,
    };
    return upsertGeneric(existing, share, async () => {
      await db.postgres
        .insert(pgSchema.wardrobeShares)
        .values(values)
        .onConflictDoUpdate({ target: pgSchema.wardrobeShares.id, set: values });
    });
  }
  const sqlite = db.sqlite;
  const existingRow = await sqlite
    .select()
    .from(sqliteSchema.wardrobeShares)
    .where(eq(sqliteSchema.wardrobeShares.id, share.id))
    .limit(1);
  const existing = existingRow[0] ? fromShareRow(existingRow[0]) : undefined;
  // Solo el grantor puede escribir su share.
  if (existing && existing.grantorId !== userId) throw new OwnershipError();
  if (share.grantorId !== userId) throw new OwnershipError();
  const values = {
    id: share.id,
    grantorId: userId,
    granteeId: share.granteeId,
    granteeEmail: share.granteeEmail,
    permission: share.permission,
    inviteToken: share.inviteToken,
    acceptedAt: share.acceptedAt,
    createdAt: share.createdAt,
    updatedAt: share.updatedAt,
    serverUpdatedAt: new Date().toISOString(),
    version: share.version,
    deletedAt: share.deletedAt,
  };
  return upsertGeneric(existing, share, async () => {
    await sqlite
      .insert(sqliteSchema.wardrobeShares)
      .values(values)
      .onConflictDoUpdate({ target: sqliteSchema.wardrobeShares.id, set: values });
  });
}

export class OwnershipError extends Error {
  constructor() {
    super('El recurso pertenece a otro usuario');
    this.name = 'OwnershipError';
  }
}

// --- Pull incremental --------------------------------------------------------

export interface PullResult {
  serverTime: string;
  hasMore: boolean;
  nextCursor: string | null;
  images: Omit<ImageRecord, 'blob' | 'syncStatus'>[];
  garments: Garment[];
  outfits: Outfit[];
  calendarEntries: CalendarEntry[];
  wardrobeShares: WardrobeShare[];
}

export class InvalidPullCursorError extends Error {
  constructor() {
    super('El cursor de sincronización no es válido');
    this.name = 'InvalidPullCursorError';
  }
}

type PullEntityName = keyof SyncPullCursorPayload['entities'];
type PullPosition = SyncPullCursorPayload['entities'][PullEntityName]['position'];

function initialPullCursor(since: string | null, upperBound: string): SyncPullCursorPayload {
  const initialEntity = () => ({ done: false, position: null });
  return {
    since,
    upperBound,
    entities: {
      images: initialEntity(),
      garments: initialEntity(),
      outfits: initialEntity(),
      calendarEntries: initialEntity(),
      wardrobeShares: initialEntity(),
    },
  };
}

function decodePullCursor(cursor: string): SyncPullCursorPayload {
  try {
    const decoded: unknown = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
    return syncPullCursorPayloadSchema.parse(decoded);
  } catch {
    throw new InvalidPullCursorError();
  }
}

function encodePullCursor(cursor: SyncPullCursorPayload): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function pageRows<T extends { id: string }>(
  rows: T[],
  limit: number,
  timestamp: (row: T) => string,
): { rows: T[]; done: boolean; position: PullPosition } {
  const selected = rows.slice(0, limit);
  const last = selected.at(-1);
  return {
    rows: selected,
    done: rows.length <= limit,
    position: last ? { at: timestamp(last), id: last.id } : null,
  };
}

export async function pullAll(
  userId: string,
  since: string | null,
  options: { cursor?: string; limit?: number } = {},
): Promise<PullResult> {
  const db = await getServerDB();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 100);
  let serverTime = new Date().toISOString();
  if (db.dialect === 'postgres') {
    // Keep PostgreSQL microseconds: Date truncation can exclude fresh writes
    // from the snapshot or repeat the last row when continuing a keyset page.
    const clockRows = await db.postgres.execute<{ value: string }>(
      sql`select to_char(current_timestamp at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as value`,
    );
    serverTime = clockRows[0]?.value
      ? clockRows[0].value
      : '';
  }
  if (!serverTime) throw new Error('PostgreSQL no devolvió la hora del servidor');
  const state = options.cursor
    ? decodePullCursor(options.cursor)
    : initialPullCursor(since, serverTime);
  const cutoff = state.since ?? new Date(0).toISOString();
  const upperBound = state.upperBound;

  if (db.dialect === 'postgres') {
    const after = (position: PullPosition) => position?.at ?? cutoff;
    const imagePosition = state.entities.images.position;
    const garmentPosition = state.entities.garments.position;
    const outfitPosition = state.entities.outfits.position;
    const calendarPosition = state.entities.calendarEntries.position;
    const sharePosition = state.entities.wardrobeShares.position;
    const [imageRows, garmentRows, outfitRows, calendarRows, shareRows] = await Promise.all([
      state.entities.images.done ? Promise.resolve([]) : db.postgres
        .select({ ...getTableColumns(pgSchema.images), cursorAt: sql<string>`to_char(${pgSchema.images.updatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` })
        .from(pgSchema.images)
        .where(
          and(
            eq(pgSchema.images.userId, userId),
            lte(pgSchema.images.updatedAt, sql`${upperBound}::timestamptz`),
            or(
              imagePosition
                ? gt(pgSchema.images.updatedAt, sql`${after(imagePosition)}::timestamptz`)
                : gte(pgSchema.images.updatedAt, sql`${cutoff}::timestamptz`),
              imagePosition
                ? and(
                    eq(pgSchema.images.updatedAt, sql`${imagePosition.at}::timestamptz`),
                    gt(pgSchema.images.id, imagePosition.id),
                  )
                : undefined,
            ),
          ),
        )
        .orderBy(asc(pgSchema.images.updatedAt), asc(pgSchema.images.id))
        .limit(limit + 1),
      state.entities.garments.done ? Promise.resolve([]) : db.postgres
        .select({ ...getTableColumns(pgSchema.garments), cursorAt: sql<string>`to_char(${pgSchema.garments.serverUpdatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` })
        .from(pgSchema.garments)
        .where(and(
          eq(pgSchema.garments.userId, userId),
          lte(pgSchema.garments.serverUpdatedAt, sql`${upperBound}::timestamptz`),
          or(
            garmentPosition
              ? gt(pgSchema.garments.serverUpdatedAt, sql`${after(garmentPosition)}::timestamptz`)
              : gte(pgSchema.garments.serverUpdatedAt, sql`${cutoff}::timestamptz`),
            garmentPosition
              ? and(
                  eq(pgSchema.garments.serverUpdatedAt, sql`${garmentPosition.at}::timestamptz`),
                  gt(pgSchema.garments.id, garmentPosition.id),
                )
              : undefined,
          ),
        ))
        .orderBy(asc(pgSchema.garments.serverUpdatedAt), asc(pgSchema.garments.id))
        .limit(limit + 1),
      state.entities.outfits.done ? Promise.resolve([]) : db.postgres
        .select({ ...getTableColumns(pgSchema.outfits), cursorAt: sql<string>`to_char(${pgSchema.outfits.serverUpdatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` })
        .from(pgSchema.outfits)
        .where(and(
          eq(pgSchema.outfits.userId, userId),
          lte(pgSchema.outfits.serverUpdatedAt, sql`${upperBound}::timestamptz`),
          or(
            outfitPosition
              ? gt(pgSchema.outfits.serverUpdatedAt, sql`${after(outfitPosition)}::timestamptz`)
              : gte(pgSchema.outfits.serverUpdatedAt, sql`${cutoff}::timestamptz`),
            outfitPosition
              ? and(
                  eq(pgSchema.outfits.serverUpdatedAt, sql`${outfitPosition.at}::timestamptz`),
                  gt(pgSchema.outfits.id, outfitPosition.id),
                )
              : undefined,
          ),
        ))
        .orderBy(asc(pgSchema.outfits.serverUpdatedAt), asc(pgSchema.outfits.id))
        .limit(limit + 1),
      state.entities.calendarEntries.done ? Promise.resolve([]) : db.postgres
        .select({ ...getTableColumns(pgSchema.calendarEntries), cursorAt: sql<string>`to_char(${pgSchema.calendarEntries.serverUpdatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` })
        .from(pgSchema.calendarEntries)
        .where(
          and(
            eq(pgSchema.calendarEntries.userId, userId),
            lte(pgSchema.calendarEntries.serverUpdatedAt, sql`${upperBound}::timestamptz`),
            or(
              calendarPosition
                ? gt(pgSchema.calendarEntries.serverUpdatedAt, sql`${after(calendarPosition)}::timestamptz`)
                : gte(pgSchema.calendarEntries.serverUpdatedAt, sql`${cutoff}::timestamptz`),
              calendarPosition
                ? and(
                    eq(pgSchema.calendarEntries.serverUpdatedAt, sql`${calendarPosition.at}::timestamptz`),
                    gt(pgSchema.calendarEntries.id, calendarPosition.id),
                  )
                : undefined,
            ),
          ),
        )
        .orderBy(asc(pgSchema.calendarEntries.serverUpdatedAt), asc(pgSchema.calendarEntries.id))
        .limit(limit + 1),
      state.entities.wardrobeShares.done ? Promise.resolve([]) : db.postgres
        .select({ ...getTableColumns(pgSchema.wardrobeShares), cursorAt: sql<string>`to_char(${pgSchema.wardrobeShares.serverUpdatedAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` })
        .from(pgSchema.wardrobeShares)
        .where(
          and(
            or(
              eq(pgSchema.wardrobeShares.grantorId, userId),
              eq(pgSchema.wardrobeShares.granteeId, userId),
            ),
            lte(pgSchema.wardrobeShares.serverUpdatedAt, sql`${upperBound}::timestamptz`),
            or(
              sharePosition
                ? gt(pgSchema.wardrobeShares.serverUpdatedAt, sql`${after(sharePosition)}::timestamptz`)
                : gte(pgSchema.wardrobeShares.serverUpdatedAt, sql`${cutoff}::timestamptz`),
              sharePosition
                ? and(
                    eq(pgSchema.wardrobeShares.serverUpdatedAt, sql`${sharePosition.at}::timestamptz`),
                    gt(pgSchema.wardrobeShares.id, sharePosition.id),
                  )
                : undefined,
            ),
          ),
        )
        .orderBy(asc(pgSchema.wardrobeShares.serverUpdatedAt), asc(pgSchema.wardrobeShares.id))
        .limit(limit + 1),
    ]);
    const pages = {
      images: pageRows(imageRows, limit, (row) => row.cursorAt),
      garments: pageRows(garmentRows, limit, (row) => row.cursorAt),
      outfits: pageRows(outfitRows, limit, (row) => row.cursorAt),
      calendarEntries: pageRows(calendarRows, limit, (row) => row.cursorAt),
      wardrobeShares: pageRows(shareRows, limit, (row) => row.cursorAt),
    };
    const nextState: SyncPullCursorPayload = {
      ...state,
      entities: {
        images: state.entities.images.done ? state.entities.images : { done: pages.images.done, position: pages.images.position },
        garments: state.entities.garments.done ? state.entities.garments : { done: pages.garments.done, position: pages.garments.position },
        outfits: state.entities.outfits.done ? state.entities.outfits : { done: pages.outfits.done, position: pages.outfits.position },
        calendarEntries: state.entities.calendarEntries.done ? state.entities.calendarEntries : { done: pages.calendarEntries.done, position: pages.calendarEntries.position },
        wardrobeShares: state.entities.wardrobeShares.done ? state.entities.wardrobeShares : { done: pages.wardrobeShares.done, position: pages.wardrobeShares.position },
      },
    };
    const hasMore = Object.values(nextState.entities).some((entity) => !entity.done);
    return {
      serverTime: upperBound,
      hasMore,
      nextCursor: hasMore ? encodePullCursor(nextState) : null,
      images: pages.images.rows.map(fromImageRow),
      garments: pages.garments.rows.map(fromGarmentRow),
      outfits: pages.outfits.rows.map(fromOutfitRow),
      calendarEntries: pages.calendarEntries.rows.map(fromCalendarRow),
      wardrobeShares: pages.wardrobeShares.rows.map(fromShareRow),
    };
  }
  const sqlite = db.sqlite;
  const after = (position: PullPosition) => position?.at ?? cutoff;
  const imagePosition = state.entities.images.position;
  const garmentPosition = state.entities.garments.position;
  const outfitPosition = state.entities.outfits.position;
  const calendarPosition = state.entities.calendarEntries.position;
  const sharePosition = state.entities.wardrobeShares.position;
  const [imageRows, garmentRows, outfitRows, calendarRows, shareRows] = await Promise.all([
    state.entities.images.done ? Promise.resolve([]) : sqlite
      .select()
      .from(sqliteSchema.images)
      .where(and(
        eq(sqliteSchema.images.userId, userId),
        lte(sqliteSchema.images.updatedAt, upperBound),
        or(
          imagePosition
            ? gt(sqliteSchema.images.updatedAt, after(imagePosition))
            : gte(sqliteSchema.images.updatedAt, cutoff),
          imagePosition
            ? and(eq(sqliteSchema.images.updatedAt, imagePosition.at), gt(sqliteSchema.images.id, imagePosition.id))
            : undefined,
        ),
      ))
      .orderBy(asc(sqliteSchema.images.updatedAt), asc(sqliteSchema.images.id))
      .limit(limit + 1),
    state.entities.garments.done ? Promise.resolve([]) : sqlite
      .select()
      .from(sqliteSchema.garments)
      .where(and(
        eq(sqliteSchema.garments.userId, userId),
        lte(sqliteSchema.garments.serverUpdatedAt, upperBound),
        or(
          garmentPosition
            ? gt(sqliteSchema.garments.serverUpdatedAt, after(garmentPosition))
            : gte(sqliteSchema.garments.serverUpdatedAt, cutoff),
          garmentPosition
            ? and(eq(sqliteSchema.garments.serverUpdatedAt, garmentPosition.at), gt(sqliteSchema.garments.id, garmentPosition.id))
            : undefined,
        ),
      ))
      .orderBy(asc(sqliteSchema.garments.serverUpdatedAt), asc(sqliteSchema.garments.id))
      .limit(limit + 1),
    state.entities.outfits.done ? Promise.resolve([]) : sqlite
      .select()
      .from(sqliteSchema.outfits)
      .where(and(
        eq(sqliteSchema.outfits.userId, userId),
        lte(sqliteSchema.outfits.serverUpdatedAt, upperBound),
        or(
          outfitPosition
            ? gt(sqliteSchema.outfits.serverUpdatedAt, after(outfitPosition))
            : gte(sqliteSchema.outfits.serverUpdatedAt, cutoff),
          outfitPosition
            ? and(eq(sqliteSchema.outfits.serverUpdatedAt, outfitPosition.at), gt(sqliteSchema.outfits.id, outfitPosition.id))
            : undefined,
        ),
      ))
      .orderBy(asc(sqliteSchema.outfits.serverUpdatedAt), asc(sqliteSchema.outfits.id))
      .limit(limit + 1),
    state.entities.calendarEntries.done ? Promise.resolve([]) : sqlite
      .select()
      .from(sqliteSchema.calendarEntries)
      .where(
        and(
          eq(sqliteSchema.calendarEntries.userId, userId),
          lte(sqliteSchema.calendarEntries.serverUpdatedAt, upperBound),
          or(
            calendarPosition
              ? gt(sqliteSchema.calendarEntries.serverUpdatedAt, after(calendarPosition))
              : gte(sqliteSchema.calendarEntries.serverUpdatedAt, cutoff),
            calendarPosition
              ? and(eq(sqliteSchema.calendarEntries.serverUpdatedAt, calendarPosition.at), gt(sqliteSchema.calendarEntries.id, calendarPosition.id))
              : undefined,
          ),
        ),
      )
      .orderBy(asc(sqliteSchema.calendarEntries.serverUpdatedAt), asc(sqliteSchema.calendarEntries.id))
      .limit(limit + 1),
    state.entities.wardrobeShares.done ? Promise.resolve([]) : sqlite
      .select()
      .from(sqliteSchema.wardrobeShares)
      .where(
        and(
          or(
            eq(sqliteSchema.wardrobeShares.grantorId, userId),
            eq(sqliteSchema.wardrobeShares.granteeId, userId),
          ),
          lte(sqliteSchema.wardrobeShares.serverUpdatedAt, upperBound),
          or(
            sharePosition
              ? gt(sqliteSchema.wardrobeShares.serverUpdatedAt, after(sharePosition))
              : gte(sqliteSchema.wardrobeShares.serverUpdatedAt, cutoff),
            sharePosition
              ? and(eq(sqliteSchema.wardrobeShares.serverUpdatedAt, sharePosition.at), gt(sqliteSchema.wardrobeShares.id, sharePosition.id))
              : undefined,
          ),
        ),
      )
      .orderBy(asc(sqliteSchema.wardrobeShares.serverUpdatedAt), asc(sqliteSchema.wardrobeShares.id))
      .limit(limit + 1),
  ]);
  const pages = {
    images: pageRows(imageRows, limit, (row) => row.updatedAt),
    garments: pageRows(garmentRows, limit, (row) => row.serverUpdatedAt),
    outfits: pageRows(outfitRows, limit, (row) => row.serverUpdatedAt),
    calendarEntries: pageRows(calendarRows, limit, (row) => row.serverUpdatedAt),
    wardrobeShares: pageRows(shareRows, limit, (row) => row.serverUpdatedAt),
  };
  const nextState: SyncPullCursorPayload = {
    ...state,
    entities: {
      images: state.entities.images.done ? state.entities.images : { done: pages.images.done, position: pages.images.position },
      garments: state.entities.garments.done ? state.entities.garments : { done: pages.garments.done, position: pages.garments.position },
      outfits: state.entities.outfits.done ? state.entities.outfits : { done: pages.outfits.done, position: pages.outfits.position },
      calendarEntries: state.entities.calendarEntries.done ? state.entities.calendarEntries : { done: pages.calendarEntries.done, position: pages.calendarEntries.position },
      wardrobeShares: state.entities.wardrobeShares.done ? state.entities.wardrobeShares : { done: pages.wardrobeShares.done, position: pages.wardrobeShares.position },
    },
  };
  const hasMore = Object.values(nextState.entities).some((entity) => !entity.done);
  return {
    serverTime: upperBound,
    hasMore,
    nextCursor: hasMore ? encodePullCursor(nextState) : null,
    images: pages.images.rows.map(fromImageRow),
    garments: pages.garments.rows.map(fromGarmentRow),
    outfits: pages.outfits.rows.map(fromOutfitRow),
    calendarEntries: pages.calendarEntries.rows.map(fromCalendarRow),
    wardrobeShares: pages.wardrobeShares.rows.map(fromShareRow),
  };
}

// --- Lecturas públicas (shareableId) ----------------------------------------

export async function getPublicGarment(shareableId: string): Promise<PublicGarment | null> {
  const db = await getServerDB();
  const rows = db.dialect === 'postgres'
    ? await db.postgres
        .select({
          name: pgSchema.garments.name,
          category: pgSchema.garments.category,
          colors: pgSchema.garments.colors,
          brand: pgSchema.garments.brand,
        })
        .from(pgSchema.garments)
        .where(and(
          eq(pgSchema.garments.shareableId, shareableId),
          isNull(pgSchema.garments.deletedAt),
        ))
        .limit(1)
    : await db.sqlite
        .select({
          name: sqliteSchema.garments.name,
          category: sqliteSchema.garments.category,
          colors: sqliteSchema.garments.colors,
          brand: sqliteSchema.garments.brand,
        })
        .from(sqliteSchema.garments)
        .where(and(
          eq(sqliteSchema.garments.shareableId, shareableId),
          isNull(sqliteSchema.garments.deletedAt),
        ))
        .limit(1);
  const row = rows[0];
  if (!row) return null;
  return { ...row, colors: JSON.parse(row.colors) as string[] };
}

export async function getPublicOutfit(shareableId: string): Promise<PublicOutfit | null> {
  const db = await getServerDB();
  const rows = db.dialect === 'postgres'
    ? await db.postgres
        .select({ name: pgSchema.outfits.name, slots: pgSchema.outfits.slots })
        .from(pgSchema.outfits)
        .where(and(
          eq(pgSchema.outfits.shareableId, shareableId),
          isNull(pgSchema.outfits.deletedAt),
        ))
        .limit(1)
    : await db.sqlite
        .select({ name: sqliteSchema.outfits.name, slots: sqliteSchema.outfits.slots })
        .from(sqliteSchema.outfits)
        .where(and(
          eq(sqliteSchema.outfits.shareableId, shareableId),
          isNull(sqliteSchema.outfits.deletedAt),
        ))
        .limit(1);
  const row = rows[0];
  if (!row) return null;
  const slots = JSON.parse(row.slots) as Outfit['slots'];
  return { name: row.name, slots: slots.map(({ category }) => ({ category })) };
}
