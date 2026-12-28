import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Garment } from '@/lib/domain/types';
import { closeServerDB, getServerDB, type SqliteServerDB } from '@/server/db';
import { deleteOwnAccount, deletionDigest, ORPHAN_IMAGE_GRACE_MS } from '@/server/repositories/account-deletion-repository';
import { credentialFingerprint } from '@/server/repositories/email-change-repository';
import { processImageDeletionJobs } from '@/server/services/account-deletion-cleanup';
import { upsertGarment } from '@/server/repositories/sync-repository';
import { POST } from '@/app/api/sync/push/route';

const session = vi.hoisted(() => ({ userId: 'aaaaaaaa-0000-4000-8000-000000000001' }));
vi.mock('@/server/auth/session', async importOriginal => ({
  ...await importOriginal<typeof import('@/server/auth/session')>(),
  getSessionUser: vi.fn(async () => ({ userId: session.userId })),
}));

const USER_A = 'aaaaaaaa-0000-4000-8000-000000000001';
const USER_B = 'aaaaaaaa-0000-4000-8000-000000000002';
const PREFIX = 'my-closet-staging';

let database: SqliteServerDB;
let fetchSpy: ReturnType<typeof vi.fn>;
let destroy: ReturnType<typeof vi.fn<(publicId: string) => Promise<void>>>;

beforeEach(async () => {
  process.env.DATABASE_URL = 'file::memory:';
  fetchSpy = vi.fn(() => { throw new Error('Sin red en pruebas'); });
  vi.stubGlobal('fetch', fetchSpy);
  destroy = vi.fn<(publicId: string) => Promise<void>>().mockResolvedValue(undefined);
  const db = await getServerDB();
  if (db.dialect !== 'sqlite') throw new Error('Esta prueba requiere SQLite');
  database = db;
  for (const id of [USER_A, USER_B]) {
    database.raw.prepare('INSERT INTO users(id,email,display_name,password_hash) VALUES(?,?,?,?)')
      .run(id, `${id}@example.test`, 'Cuenta sintética', 'synthetic-hash');
  }
});

afterEach(async () => {
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  await closeServerDB();
});

function image(userId = USER_A, provider: 'local' | 'cloudinary' = 'cloudinary', key = `${PREFIX}/${randomUUID()}`) {
  const id = randomUUID();
  const url = `https://images.example.test/${id}`;
  database.raw.prepare('INSERT INTO images(id,user_id,mime_type,byte_size,data,storage_provider,storage_key,remote_url) VALUES(?,?,?,?,?,?,?,?)')
    .run(id, userId, 'image/webp', 1, Buffer.from([1]), provider, key, url);
  return { id, key, url };
}

function makeGarment(photoId: string | null, overrides: Partial<Garment> = {}): Garment {
  const now = new Date().toISOString();
  return {
    id: randomUUID(), userId: USER_A, shareableId: randomUUID(), name: 'Prenda sintética', category: 'tops',
    colors: ['blue'], brand: null, size: null, notes: null, washingInstructions: null, dateAcquired: null,
    archived: false, favorite: false, photoId, createdAt: now, updatedAt: now, version: 1, deletedAt: null,
    syncStatus: 'pending', ...overrides,
  };
}

const edit = (garment: Garment, changes: Partial<Garment>): Garment =>
  ({ ...garment, version: garment.version + 1, updatedAt: new Date().toISOString(), ...changes });
const tombstone = (garment: Garment) => edit(garment, { deletedAt: new Date().toISOString() });

async function push(...garments: Garment[]) {
  const operations = garments.map(garment => ({
    operationId: randomUUID(), entityType: 'garment', entityId: garment.id,
    operation: garment.deletedAt ? 'delete' : 'upsert', payload: garment,
    clientUpdatedAt: garment.updatedAt, clientVersion: garment.version,
  }));
  const response = await POST(new Request('http://localhost/api/sync/push', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ operations }),
  }));
  const body = await response.json() as { results: { status: string }[] };
  return { status: response.status, statuses: body.results.map(result => result.status) };
}

async function pushApplied(...garments: Garment[]) {
  expect(await push(...garments)).toEqual({ status: 200, statuses: garments.map(() => 'applied') });
}

const jobs = () => database.raw.prepare(
  'SELECT image_id, storage_provider, storage_key, remote_url, state, attempts FROM image_deletion_jobs',
).all();
const work = () => processImageDeletionJobs({ database, destroy, allowCloudinary: true, storagePrefix: PREFIX });
const stored = (id: string) => database.raw.prepare('SELECT photo_id, deleted_at, version FROM garments WHERE id=?').get(id);
const imageRow = (id: string) => database.raw.prepare('SELECT id FROM images WHERE id=?').get(id);
const schedule = () => database.raw.prepare<[], { image_id: string; state: string; next_attempt_at: string; created_at: string }>(
  'SELECT image_id, state, next_attempt_at, created_at FROM image_deletion_jobs',
).all();
/** Da por cumplido el margen (o la revisión diaria) de los trabajos en espera. */
const endWait = () => database.raw.prepare(
  "UPDATE image_deletion_jobs SET next_attempt_at='2000-01-01T00:00:00.000Z' WHERE state IN ('PENDING','SHARED')",
).run();
const IDLE = { completed: 0, sharedOrLeased: 0 };

async function deleteAccount() {
  const sessionId = randomUUID();
  database.raw.prepare('INSERT INTO sessions(id,user_id,expires_at) VALUES(?,?,?)').run(sessionId, USER_A, '2099-01-01T00:00:00.000Z');
  await deleteOwnAccount({ userId: USER_A, sessionId, sessionHash: deletionDigest('session', sessionId),
    credentialHash: credentialFingerprint('synthetic-hash') }, database);
}

describe('limpieza de fotos huérfanas de prendas (SQLite)', () => {
  it('encola una sola vez al eliminar la prenda y destruye exactamente su public_id', async () => {
    const photo = image();
    const garment = makeGarment(photo.id);
    await pushApplied(garment);
    expect(jobs()).toEqual([]);
    const removed = tombstone(garment);
    await pushApplied(removed);
    expect(jobs()).toEqual([{ image_id: photo.id, storage_provider: 'cloudinary', storage_key: photo.key,
      remote_url: photo.url, state: 'PENDING', attempts: 0 }]);

    endWait();
    expect(await work()).toMatchObject({ completed: 1 });
    expect(destroy.mock.calls).toEqual([[photo.key]]);
    expect(jobs()).toMatchObject([{ state: 'DONE', attempts: 1 }]);
    expect(imageRow(photo.id)).toBeUndefined();

    expect((await push(removed)).status).toBe(200);
    expect(await work()).toMatchObject({ completed: 0 });
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(jobs()).toHaveLength(1);
  });

  it('conserva la foto compartida con un clon hasta eliminar la última prenda', async () => {
    const photo = image();
    const original = makeGarment(photo.id);
    const clone = makeGarment(photo.id);
    await pushApplied(original, clone);
    await pushApplied(tombstone(original));
    expect(jobs()).toEqual([]);
    await work();
    expect(destroy).not.toHaveBeenCalled();
    await pushApplied(tombstone(clone));
    expect(jobs()).toHaveLength(1);
    endWait();
    await work();
    expect(destroy.mock.calls).toEqual([[photo.key]]);
  });

  it('no encola una foto que también es la foto de perfil', async () => {
    const photo = image();
    database.raw.prepare('UPDATE users SET profile_image_id=? WHERE id=?').run(photo.id, USER_A);
    const garment = makeGarment(photo.id);
    await pushApplied(garment);
    await pushApplied(tombstone(garment));
    expect(jobs()).toEqual([]);
    await work();
    expect(destroy).not.toHaveBeenCalled();
  });

  it.each([['otra foto', true], ['ninguna', false]])(
    'encola la foto reemplazada por %s solo si ya nadie la usa', async (_label, replace) => {
      const alone = image();
      const shared = image();
      const first = makeGarment(alone.id);
      const second = makeGarment(shared.id);
      await pushApplied(first, second, makeGarment(shared.id));
      await pushApplied(
        edit(first, { photoId: replace ? image().id : null }),
        edit(second, { photoId: replace ? image().id : null }),
      );
      expect(jobs()).toMatchObject([{ image_id: alone.id, state: 'PENDING' }]);
    },
  );

  it('no encola nada cuando un push atrasado pierde el conflicto', async () => {
    const photo = image();
    const garment = makeGarment(photo.id, { version: 3 });
    await pushApplied(garment);
    expect(await push({ ...garment, version: 1, photoId: null })).toEqual({ status: 200, statuses: ['conflict'] });
    expect(await push({ ...garment, version: 2, deletedAt: garment.updatedAt })).toEqual({ status: 200, statuses: ['conflict'] });
    expect(jobs()).toEqual([]);
  });

  it.each(['un clon', 'una restauración'])('queda SHARED si reaparece la referencia con %s', async (kind) => {
    const photo = image();
    const garment = makeGarment(photo.id);
    await pushApplied(garment);
    const removed = tombstone(garment);
    await pushApplied(removed);
    await pushApplied(kind === 'un clon' ? makeGarment(photo.id) : edit(removed, { deletedAt: null }));
    endWait();
    expect(await work()).toMatchObject({ completed: 0, sharedOrLeased: 1 });
    expect(destroy).not.toHaveBeenCalled();
    expect(jobs()).toMatchObject([{ state: 'SHARED' }]);
    expect(imageRow(photo.id)).toBeDefined();
  });

  it('acepta escrituras tardías con una foto ya borrada sin atascar el lote', async () => {
    const photo = image();
    const first = makeGarment(photo.id);
    const second = makeGarment(photo.id);
    await pushApplied(first, second);
    await pushApplied(tombstone(first), tombstone(second));
    endWait();
    await work();
    expect(jobs()).toMatchObject([{ state: 'DONE' }]);

    const lateDelete = edit(first, { version: 5, deletedAt: new Date().toISOString() });
    const lateEdit = edit(second, { version: 5, name: 'Editada sin conexión' });
    const lateClone = makeGarment(photo.id);
    const unrelated = makeGarment(null);
    await pushApplied(lateDelete, lateEdit, lateClone, unrelated);
    for (const garment of [lateDelete, lateEdit, lateClone]) {
      expect(stored(garment.id)).toMatchObject({ photo_id: null, version: garment.version });
    }
    expect(stored(unrelated.id)).toBeDefined();
    expect(jobs()).toHaveLength(1);
    expect(destroy).toHaveBeenCalledTimes(1);
  });

  it('nunca encola la foto de otra persona', async () => {
    const foreign = image(USER_B);
    const garment = makeGarment(foreign.id);
    await pushApplied(garment);
    await pushApplied(tombstone(garment));
    expect(jobs()).toEqual([]);
    await work();
    expect(destroy).not.toHaveBeenCalled();
    expect(imageRow(foreign.id)).toBeDefined();
  });

  it('no duplica el trabajo de un mismo recurso con dos filas de imagen', async () => {
    const key = `${PREFIX}/${randomUUID()}`;
    const first = makeGarment(image(USER_A, 'cloudinary', key).id);
    const second = makeGarment(image(USER_A, 'cloudinary', key).id);
    await pushApplied(first, second);
    await pushApplied(tombstone(first), tombstone(second));
    expect(jobs()).toHaveLength(1);
  });

  it('bloquea una clave fuera del prefijo sin llamar a destroy', async () => {
    const photo = image(USER_A, 'cloudinary', 'my-closet-production/synthetic');
    const garment = makeGarment(photo.id);
    await pushApplied(garment);
    await pushApplied(tombstone(garment));
    endWait();
    expect(await work()).toMatchObject({ blocked: 1, completed: 0 });
    expect(jobs()).toMatchObject([{ state: 'BLOCKED' }]);
    expect(destroy).not.toHaveBeenCalled();
    expect(imageRow(photo.id)).toBeDefined();
  });

  it.each([['presente', false], ['ya eliminada', true]])(
    'completa la limpieza local con la fila de imagen %s', async (_label, gone) => {
      const photo = image(USER_A, 'local');
      const garment = makeGarment(photo.id);
      await pushApplied(garment);
      await pushApplied(tombstone(garment));
      if (gone) database.raw.prepare('DELETE FROM images WHERE id=?').run(photo.id);
      endWait();
      expect(await work()).toMatchObject({ completed: 1, failed: 0 });
      expect(jobs()).toMatchObject([{ state: 'DONE' }]);
      expect(imageRow(photo.id)).toBeUndefined();
      expect(destroy).not.toHaveBeenCalled();
    },
  );

  it('revierte la escritura de la prenda si no puede encolar', async () => {
    const photo = image();
    const garment = makeGarment(photo.id);
    await upsertGarment(USER_A, garment, database);
    database.raw.exec(`CREATE TRIGGER synthetic_enqueue_failure BEFORE INSERT ON image_deletion_jobs
      BEGIN SELECT RAISE(ABORT, 'SYNTHETIC_ENQUEUE_FAILURE'); END`);
    for (const change of [tombstone(garment), edit(garment, { photoId: null })]) {
      const error: unknown = await upsertGarment(USER_A, change, database).catch((reason: unknown) => reason);
      expect(error).toBeInstanceOf(Error);
      const { message, cause } = error as Error;
      expect(`${message} ${String(cause)}`).toContain('SYNTHETIC_ENQUEUE_FAILURE');
      expect(stored(garment.id)).toEqual({ photo_id: photo.id, deleted_at: null, version: 1 });
    }
    expect(jobs()).toEqual([]);
  });

  it.each(['eliminar la prenda', 'reemplazar la foto'])('programa el borrado 7 días después de %s', async (kind) => {
    const photo = image();
    const garment = makeGarment(photo.id);
    await pushApplied(garment);
    await pushApplied(kind === 'eliminar la prenda' ? tombstone(garment) : edit(garment, { photoId: image().id }));
    const [job] = schedule();
    expect(job).toMatchObject({ image_id: photo.id, state: 'PENDING' });
    expect(Date.parse(job!.next_attempt_at) - Date.parse(job!.created_at)).toBe(ORPHAN_IMAGE_GRACE_MS);
    expect(ORPHAN_IMAGE_GRACE_MS).toBe(7 * 24 * 60 * 60 * 1000);
    expect(await work()).toMatchObject(IDLE);
    expect(destroy).not.toHaveBeenCalled();
    expect(imageRow(photo.id)).toBeDefined();
  });

  it('conserva la foto de un clon que sincroniza dentro del margen', async () => {
    const photo = image();
    const garment = makeGarment(photo.id);
    await pushApplied(garment);
    await pushApplied(tombstone(garment));
    expect(await work()).toMatchObject(IDLE);
    const clone = makeGarment(photo.id);
    await pushApplied(clone);
    expect(stored(clone.id)).toMatchObject({ photo_id: photo.id });
    endWait();
    expect(await work()).toMatchObject({ completed: 0, sharedOrLeased: 1 });
    expect(schedule()).toMatchObject([{ state: 'SHARED' }]);
    expect(destroy).not.toHaveBeenCalled();
    expect(imageRow(photo.id)).toBeDefined();
  });

  it.each(['PENDING', 'SHARED'])('reinicia el margen sin duplicar si la foto vuelve a quedar huérfana en %s', async (state) => {
    const photo = image();
    const garment = makeGarment(photo.id);
    await pushApplied(garment);
    await pushApplied(tombstone(garment));
    const [queued] = schedule();
    const clone = makeGarment(photo.id);
    await pushApplied(clone);
    endWait();
    if (state === 'SHARED') {
      await work();
      expect(schedule()).toMatchObject([{ state: 'SHARED' }]);
    }

    const before = Date.now();
    await pushApplied(tombstone(clone));
    const after = Date.now();

    const rows = schedule();
    expect(rows).toMatchObject([{ state, created_at: queued!.created_at }]);
    expect(Date.parse(rows[0]!.next_attempt_at)).toBeGreaterThanOrEqual(before + ORPHAN_IMAGE_GRACE_MS);
    expect(Date.parse(rows[0]!.next_attempt_at)).toBeLessThanOrEqual(after + ORPHAN_IMAGE_GRACE_MS);
    expect(await work()).toMatchObject(IDLE);
    expect(destroy).not.toHaveBeenCalled();
    endWait();
    expect(await work()).toMatchObject({ completed: 1 });
    expect(destroy.mock.calls).toEqual([[photo.key]]);
  });

  it('la baja de la cuenta encola sin margen', async () => {
    const photo = image();
    await pushApplied(makeGarment(photo.id));
    await deleteAccount();
    const [job] = schedule();
    expect(job!.next_attempt_at).toBe(job!.created_at);
    expect(await work()).toMatchObject({ completed: 1 });
    expect(destroy.mock.calls).toEqual([[photo.key]]);
  });

  it.each(['PENDING', 'SHARED'])('la baja de la cuenta adelanta un trabajo %s que esperaba el margen', async (state) => {
    const photo = image();
    const garment = makeGarment(photo.id);
    await pushApplied(garment);
    await pushApplied(tombstone(garment));
    database.raw.prepare('UPDATE image_deletion_jobs SET state=?').run(state);
    const [queued] = schedule();
    expect(await work()).toMatchObject(IDLE);

    await deleteAccount();

    const rows = schedule();
    expect(rows).toMatchObject([{ state, created_at: queued!.created_at }]);
    expect(Date.parse(rows[0]!.next_attempt_at)).toBeLessThanOrEqual(Date.now());
    expect(await work()).toMatchObject({ completed: 1 });
    expect(destroy.mock.calls).toEqual([[photo.key]]);
  });

  it.each(['PROCESSING', 'DONE', 'BLOCKED'])('la baja de la cuenta no modifica un trabajo %s', async (state) => {
    const photo = image();
    const garment = makeGarment(photo.id);
    await pushApplied(garment);
    await pushApplied(tombstone(garment));
    database.raw.prepare('UPDATE image_deletion_jobs SET state=?').run(state);
    const queued = schedule();

    await deleteAccount();

    expect(schedule()).toEqual(queued);
  });
});
