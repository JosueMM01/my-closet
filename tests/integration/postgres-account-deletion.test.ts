import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { inArray } from 'drizzle-orm';
import { createServerDB, pgSchema, type ServerDB } from '@/server/db';
import { parseServerEnv } from '@/server/env';
import type { Garment } from '@/lib/domain/types';
import { credentialFingerprint } from '@/server/repositories/email-change-repository';
import { upsertGarment } from '@/server/repositories/sync-repository';
import { claimImageDeletionJob, deleteOwnAccount, deleteDisabledAccountForAdmin, deletionDigest, finishImageDeletionJob, ORPHAN_IMAGE_GRACE_MS, saveDeletionProof, validDeletionProof } from '@/server/repositories/account-deletion-repository';

type Database = Extract<ServerDB, { dialect: 'postgres' }>;
let first: Database;
let second: Database;
const users: string[] = [];
const images: string[] = [];
let keeperId: string;
const suite = process.env.ACCOUNT_DELETION_CONTRACT_DATABASE_URL ? describe : describe.skip;

suite('baja PostgreSQL en base sintética aislada', { timeout: 30_000 }, () => {
  beforeAll(async () => {
    const uri = new URL(process.env.ACCOUNT_DELETION_CONTRACT_DATABASE_URL!);
    const host = uri.hostname.replace('-pooler', '');
    if (!process.env.INVITATION_CONTRACT_EXPECTED_HOST || !process.env.INVITATION_CONTRACT_PRODUCTION_HOST
      || host !== process.env.INVITATION_CONTRACT_EXPECTED_HOST || host === process.env.INVITATION_CONTRACT_PRODUCTION_HOST
      || uri.pathname !== '/closet_5c_preview' || uri.username !== 'closet_5c_preview_owner') {
      throw new Error('Destino rechazado: solo base y rol de pruebas 5C');
    }
    const env = parseServerEnv({ NODE_ENV: 'test', DATABASE_PROVIDER: 'postgres', DATABASE_URL: uri.toString(), IMAGE_PROVIDER: 'local' });
    const a = await createServerDB(env);
    const b = await createServerDB(env);
    if (a.dialect !== 'postgres' || b.dialect !== 'postgres') throw new Error('Contrato requiere PostgreSQL');
    first = a; second = b;
    const [existing] = await first.raw`SELECT id FROM users WHERE role='ADMIN' AND status='ACTIVE' ORDER BY id LIMIT 1`;
    keeperId = typeof existing?.id === 'string' ? existing.id : randomUUID();
    if (!existing) await first.raw`INSERT INTO users(id,email,display_name,password_hash,role,admin_slot)
      VALUES(${keeperId},'keeper-5c@example.test','Administrador sintético','unusable-fixture','ADMIN',1)`;
  });
  afterEach(async () => {
    if (!first) return;
    // Respect the real last-admin trigger during fixture cleanup too.
    const [keeper] = await first.raw`SELECT role FROM users WHERE id=${keeperId}`;
    if (keeper?.role !== 'ADMIN') {
      const active = await first.raw`SELECT id,admin_slot FROM users WHERE role='ADMIN' AND status='ACTIVE' ORDER BY id`;
      if (active.length >= 2 && typeof active[0]?.id === 'string' && users.includes(active[0].id)) {
        await first.raw`UPDATE users SET role='USER',admin_slot=NULL WHERE id=${active[0].id}`;
      }
      const [free] = await first.raw`SELECT s AS slot FROM generate_series(1,2) s WHERE NOT EXISTS(SELECT 1 FROM users WHERE admin_slot=s) LIMIT 1`;
      if (!free) throw new Error('No free fixture slot');
      await first.raw`UPDATE users SET role='ADMIN',status='ACTIVE',admin_slot=${free.slot} WHERE id=${keeperId}`;
    }
    if (images.length) await first.postgres.delete(pgSchema.imageDeletionJobs).where(inArray(pgSchema.imageDeletionJobs.imageId, images));
    if (users.length) {
      await first.postgres.delete(pgSchema.accountDeletionProofs).where(inArray(pgSchema.accountDeletionProofs.userId, users));
      await first.postgres.delete(pgSchema.users).where(inArray(pgSchema.users.id, users));
      await first.postgres.delete(pgSchema.accountDeletions).where(inArray(pgSchema.accountDeletions.userId, users));
    }
    users.length = 0; images.length = 0;
  });
  afterAll(async () => { if (first) await first.raw.end({ timeout: 5 }); if (second) await second.raw.end({ timeout: 5 }); });

  async function account(role: 'USER' | 'ADMIN' = 'USER', slot: number | null = null) {
    const userId = randomUUID(); users.push(userId);
    const passwordHash = 'synthetic-pg-credential';
    await first.raw`INSERT INTO users(id,email,display_name,password_hash,role,admin_slot)
      VALUES(${userId},${`${userId}@example.test`},'Sintético',${passwordHash},${role},${slot})`;
    const sessionId = randomBytes(32).toString('hex');
    await first.raw`INSERT INTO sessions(id,user_id,expires_at) VALUES(${sessionId},${userId},'2099-01-01T00:00:00Z')`;
    return { userId, sessionId, sessionHash: deletionDigest('session', sessionId), credentialHash: credentialFingerprint(passwordHash) };
  }
  async function image(userId: string) {
    const id = randomUUID(); images.push(id);
    await first.raw`INSERT INTO images(id,user_id,mime_type,byte_size,data,storage_provider,storage_key)
      VALUES(${id},${userId},'image/webp',1,'AQ==','local',${id})`;
    return id;
  }

  it('baja administrativa exige objetivo desactivado y conserva la sesión del actor', async () => {
    const [free] = await first.raw`SELECT s AS slot FROM generate_series(1,2) s WHERE NOT EXISTS(SELECT 1 FROM users WHERE admin_slot=s) LIMIT 1`;
    if (!free) throw new Error('No free isolated ADMIN fixture slot');
    const actor = await account('ADMIN', Number(free.slot)); const target = await account();
    const input = { actorId: actor.userId, userId: target.userId, sessionId: actor.sessionId, credentialHash: actor.credentialHash };
    await expect(deleteDisabledAccountForAdmin(input, first)).rejects.toMatchObject({ status: 409 });
    await first.raw`UPDATE users SET status='DISABLED' WHERE id=${target.userId}`;
    expect(await deleteDisabledAccountForAdmin(input, first)).toEqual({ ok: true, cleanupPending: false });
    const sessions = await first.raw`SELECT id FROM sessions WHERE user_id=${actor.userId}`;
    expect(sessions).toHaveLength(1);
    await expect(deleteDisabledAccountForAdmin(input, first)).rejects.toMatchObject({ status: 409 });
  });

  it('serializa reactivación contra baja administrativa sin resucitar una cuenta eliminada', async () => {
    const [free] = await first.raw`SELECT s AS slot FROM generate_series(1,2) s WHERE NOT EXISTS(SELECT 1 FROM users WHERE admin_slot=s) LIMIT 1`;
    if (!free) throw new Error('No free isolated ADMIN fixture slot');
    const actor = await account('ADMIN', Number(free.slot)); const target = await account();
    await first.raw`UPDATE users SET status='DISABLED' WHERE id=${target.userId}`;
    const [removal] = await Promise.allSettled([
      deleteDisabledAccountForAdmin({ actorId: actor.userId, userId: target.userId, sessionId: actor.sessionId, credentialHash: actor.credentialHash }, first),
      second.raw`UPDATE users SET status='ACTIVE' WHERE id=${target.userId}`,
    ]);
    const [state] = await first.raw`SELECT status FROM users WHERE id=${target.userId}`;
    const deleted = await first.raw`SELECT user_id FROM account_deletions WHERE user_id=${target.userId}`;
    if (removal.status === 'fulfilled') { expect(state?.status).toBe('DISABLED'); expect(deleted).toHaveLength(1); }
    else { expect(state?.status).toBe('ACTIVE'); expect(deleted).toHaveLength(0); }
  });
  async function garment(database: Database, userId: string, photoId: string | null = null) {
    const now = new Date().toISOString();
    await database.raw`INSERT INTO garments(id,user_id,shareable_id,category,photo_id,created_at,updated_at,server_updated_at)
      VALUES(${randomUUID()},${userId},${randomUUID()},'tops',${photoId},${now},${now},${now})`;
  }
  it('dos bajas ADMIN concurrentes conservan exactamente un administrador activo', async () => {
    const [keeper] = await first.raw`SELECT admin_slot FROM users WHERE id=${keeperId}`;
    const keeperSlot = Number(keeper?.admin_slot);
    const a = await account('ADMIN', keeperSlot === 1 ? 2 : 1);
    await first.raw`UPDATE users SET role='USER',admin_slot=NULL WHERE id=${keeperId}`;
    const b = await account('ADMIN', keeperSlot);
    const results = await Promise.allSettled([deleteOwnAccount(a, first), deleteOwnAccount(b, second)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(result => result.status === 'rejected');
    expect(rejected?.reason).toMatchObject({ status: 409 });
    const [row] = await first.raw`SELECT count(*)::int AS count FROM users WHERE role='ADMIN' AND status='ACTIVE'`;
    expect(row?.count).toBe(1);
  });
  it('las escrituras concurrentes no sobreviven a la baja y no se puede reactivar la cuenta', async () => {
    const target = await account();
    const outcomes = await Promise.allSettled([deleteOwnAccount(target, first), ...Array.from({ length: 6 }, () => garment(second, target.userId))]);
    expect(outcomes[0]?.status).toBe('fulfilled');
    const [row] = await first.raw`SELECT count(*)::int AS count FROM garments WHERE user_id=${target.userId}`;
    expect(row?.count).toBe(0);
    await expect(garment(second, target.userId)).rejects.toMatchObject({ code: '23514' });
    await expect(second.raw`UPDATE users SET status='ACTIVE' WHERE id=${target.userId}`).rejects.toMatchObject({ code: '23514' });
  });
  it('conserva imágenes referenciadas por otra cuenta', async () => {
    const target = await account(); const other = await account();
    const photo = await image(target.userId);
    await garment(second, other.userId, photo);
    await deleteOwnAccount(target, first);
    expect(await claimImageDeletionJob(photo, second)).toBeNull();
    const [job] = await first.raw`SELECT state FROM image_deletion_jobs WHERE image_id=${photo}`;
    expect(job?.state).toBe('SHARED');
  });
  it('los triggers bloquean nuevas referencias durante y después de la limpieza', async () => {
    const target = await account(); const other = await account();
    const photo = await image(target.userId);
    await deleteOwnAccount(target, first);
    expect(await claimImageDeletionJob(photo, first)).not.toBeNull();
    await expect(garment(second, other.userId, photo)).rejects.toMatchObject({ code: '23514' });
    await finishImageDeletionJob(photo, first);
    await finishImageDeletionJob(photo, second);
    await expect(garment(second, other.userId, photo)).rejects.toMatchObject({ code: '23514' });
  });
  it('liga la prueba Google a sesión y sujeto y la consume al eliminar', async () => {
    const target = await account();
    await first.raw`INSERT INTO auth_accounts(id,user_id,provider,provider_subject,provider_email)
      VALUES(${randomUUID()},${target.userId},'GOOGLE','synthetic-google-subject','synthetic@example.test')`;
    const token = randomBytes(32).toString('base64url');
    await saveDeletionProof({ ...target, token, googleSubject: 'synthetic-google-subject' }, first);
    expect(await validDeletionProof(target.userId, token, 'other-session', second)).toBe(false);
    expect(await validDeletionProof(target.userId, token, target.sessionHash, second)).toBe(true);
    await deleteOwnAccount({ ...target, credentialHash: undefined, googleProof: token }, second);
    expect(await validDeletionProof(target.userId, token, target.sessionHash, first)).toBe(false);
  });

  function synced(userId: string, photoId: string | null): Garment {
    const now = new Date().toISOString();
    return { id: randomUUID(), userId, shareableId: randomUUID(), name: null, category: 'tops', colors: [],
      brand: null, size: null, notes: null, washingInstructions: null, dateAcquired: null, archived: false,
      favorite: false, photoId, createdAt: now, updatedAt: now, version: 1, deletedAt: null, syncStatus: 'pending' };
  }
  const edit = (entity: Garment, changes: Partial<Garment>): Garment =>
    ({ ...entity, version: entity.version + 1, updatedAt: new Date().toISOString(), ...changes });
  const tombstone = (entity: Garment) => edit(entity, { deletedAt: new Date().toISOString() });
  async function save(userId: string, entity: Garment, database: Database = first) {
    const outcome = await upsertGarment(userId, entity, database);
    if (outcome.status !== 'applied') throw new Error('Se esperaba una escritura aplicada');
    return outcome.entity;
  }
  async function jobsFor(...ids: string[]) {
    const rows = await first.postgres.select().from(pgSchema.imageDeletionJobs)
      .where(inArray(pgSchema.imageDeletionJobs.imageId, ids));
    return rows.map(row => ({ imageId: row.imageId, state: row.state, attempts: row.attempts, key: row.storageKey }));
  }
  async function scheduleFor(id: string) {
    const rows = await first.postgres.select().from(pgSchema.imageDeletionJobs)
      .where(inArray(pgSchema.imageDeletionJobs.imageId, [id]));
    return rows.map(row => ({ state: row.state, nextAttemptAt: row.nextAttemptAt, createdAt: row.createdAt }));
  }
  /** Da por cumplido el margen (o la revisión diaria) del trabajo en espera. */
  async function endWait(id: string) {
    await first.raw`UPDATE image_deletion_jobs SET next_attempt_at='2000-01-01T00:00:00.000Z'
      WHERE image_id=${id} AND state IN ('PENDING','SHARED')`;
  }
  /** Prenda eliminada cuya foto queda esperando el margen. */
  async function orphan(userId: string) {
    const photo = await image(userId);
    await save(userId, tombstone(await save(userId, synced(userId, photo))));
    return photo;
  }

  it('encola una sola vez la foto de una prenda eliminada', async () => {
    const { userId } = await account(); const photo = await image(userId);
    const entity = await save(userId, synced(userId, photo));
    const removed = tombstone(entity);
    await save(userId, removed);
    expect(await upsertGarment(userId, removed, second)).toMatchObject({ status: 'conflict' });
    expect(await jobsFor(photo)).toEqual([{ imageId: photo, state: 'PENDING', attempts: 0, key: photo }]);
    await endWait(photo);
    expect(await claimImageDeletionJob(photo, second)).toMatchObject({ image_id: photo, storage_key: photo });
    await finishImageDeletionJob(photo, second);
    expect(await jobsFor(photo)).toMatchObject([{ state: 'DONE' }]);
  });
  it('conserva la foto de un clon hasta eliminar la última prenda', async () => {
    const { userId } = await account(); const photo = await image(userId);
    const original = await save(userId, synced(userId, photo));
    const clone = await save(userId, synced(userId, photo));
    await save(userId, tombstone(original));
    expect(await jobsFor(photo)).toEqual([]);
    await save(userId, tombstone(clone));
    expect(await jobsFor(photo)).toHaveLength(1);
  });
  it('no encola la foto de perfil ni la de otra cuenta', async () => {
    const { userId } = await account(); const other = await account();
    const profile = await image(userId); const foreign = await image(other.userId);
    await first.raw`UPDATE users SET profile_image_id=${profile} WHERE id=${userId}`;
    for (const photo of [profile, foreign]) {
      const entity = await save(userId, synced(userId, photo));
      await save(userId, tombstone(entity));
    }
    expect(await jobsFor(profile, foreign)).toEqual([]);
  });
  it('encola la foto reemplazada solo cuando queda sin uso', async () => {
    const { userId } = await account();
    const alone = await image(userId); const shared = await image(userId); const next = await image(userId);
    const a = await save(userId, synced(userId, alone));
    const b = await save(userId, synced(userId, shared));
    await save(userId, synced(userId, shared));
    await save(userId, edit(a, { photoId: next }));
    await save(userId, edit(b, { photoId: null }));
    expect(await jobsFor(alone, shared, next)).toMatchObject([{ imageId: alone, state: 'PENDING' }]);
  });
  it('queda SHARED si reaparece una referencia antes de la limpieza', async () => {
    const { userId } = await account(); const photo = await image(userId);
    const entity = await save(userId, synced(userId, photo));
    await save(userId, tombstone(entity));
    await save(userId, synced(userId, photo), second);
    await endWait(photo);
    expect(await claimImageDeletionJob(photo, first)).toBeNull();
    expect(await jobsFor(photo)).toMatchObject([{ state: 'SHARED' }]);
  });
  it('acepta escrituras tardías sin foto cuando la imagen ya se limpió', async () => {
    const { userId } = await account(); const photo = await image(userId);
    const entity = await save(userId, synced(userId, photo));
    const removed = await save(userId, tombstone(entity));
    await endWait(photo);
    await claimImageDeletionJob(photo, first);
    await finishImageDeletionJob(photo, first);
    expect(await save(userId, tombstone(removed), second)).toMatchObject({ photoId: null });
    expect(await save(userId, edit(entity, { version: 9 }), second)).toMatchObject({ photoId: null });
    expect(await save(userId, synced(userId, photo), second)).toMatchObject({ photoId: null });
    const rows = await first.raw`SELECT photo_id FROM garments WHERE user_id=${userId}`;
    expect(rows.map(row => row.photo_id)).toEqual([null, null]);
  });
  it('dos bajas concurrentes de prenda y clon terminan con un único trabajo', async () => {
    const { userId } = await account();
    // Varias rondas: un solo intento puede no solaparse.
    for (let round = 0; round < 5; round++) {
      const photo = await image(userId);
      const original = await save(userId, synced(userId, photo));
      const clone = await save(userId, synced(userId, photo));
      await Promise.all([save(userId, tombstone(original), first), save(userId, tombstone(clone), second)]);
      expect(await jobsFor(photo)).toHaveLength(1);
    }
  });

  it('no permite reclamar la foto huérfana antes de 7 días', async () => {
    const { userId } = await account(); const photo = await orphan(userId);
    const [job] = await scheduleFor(photo);
    expect(Date.parse(job!.nextAttemptAt) - Date.parse(job!.createdAt)).toBe(ORPHAN_IMAGE_GRACE_MS);
    expect(await claimImageDeletionJob(photo, second)).toBeNull();
    expect(await jobsFor(photo)).toMatchObject([{ state: 'PENDING', attempts: 0 }]);
  });
  it('reinicia el margen de un trabajo PENDING o SHARED sin duplicarlo', async () => {
    const { userId } = await account();
    for (const state of ['PENDING', 'SHARED']) {
      const photo = await orphan(userId);
      const [queued] = await scheduleFor(photo);
      const clone = await save(userId, synced(userId, photo), second);
      await endWait(photo);
      if (state === 'SHARED') {
        expect(await claimImageDeletionJob(photo, first)).toBeNull();
        expect(await scheduleFor(photo)).toMatchObject([{ state: 'SHARED' }]);
      }
      const before = Date.now();
      await save(userId, tombstone(clone));
      const rows = await scheduleFor(photo);
      expect(rows).toMatchObject([{ state, createdAt: queued!.createdAt }]);
      expect(Date.parse(rows[0]!.nextAttemptAt)).toBeGreaterThanOrEqual(before + ORPHAN_IMAGE_GRACE_MS);
    }
  });
  it('la baja de cuenta adelanta PENDING y SHARED sin tocar PROCESSING, DONE ni BLOCKED', async () => {
    const target = await account();
    const states = ['PENDING', 'SHARED', 'PROCESSING', 'DONE', 'BLOCKED'];
    const queued: { photo: string; state: string; job: Awaited<ReturnType<typeof scheduleFor>>[number] }[] = [];
    for (const state of states) {
      const photo = await orphan(target.userId);
      await first.raw`UPDATE image_deletion_jobs SET state=${state} WHERE image_id=${photo}`;
      const [job] = await scheduleFor(photo);
      queued.push({ photo, state, job: job! });
    }
    await deleteOwnAccount(target, first);
    for (const { photo, state, job } of queued) {
      const [after] = await scheduleFor(photo);
      if (state === 'PENDING' || state === 'SHARED') {
        expect(after).toMatchObject({ state, createdAt: job.createdAt });
        expect(Date.parse(after!.nextAttemptAt)).toBeLessThanOrEqual(Date.now());
      } else {
        expect(after).toEqual(job);
      }
    }
  });
});
