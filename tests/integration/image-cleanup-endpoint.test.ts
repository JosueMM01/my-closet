import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const secret = 'synthetic-worker-secret-0123456789abcdef';
const publicId = 'my-closet-staging/synthetic-user/synthetic-image';
const fetchMock = vi.fn<typeof fetch>();
let closeDatabase: (() => Promise<void>) | undefined;

beforeEach(() => {
  for (const [name, value] of Object.entries({
    NODE_ENV: 'test', DATABASE_PROVIDER: 'sqlite', DATABASE_URL: 'file::memory:',
    IMAGE_PROVIDER: 'cloudinary', CLOUDINARY_CLOUD_NAME: 'synthetic-cloud',
    CLOUDINARY_API_KEY: 'synthetic-key', CLOUDINARY_API_SECRET: 'synthetic-api-secret',
    CLOUDINARY_FOLDER_PREFIX: 'my-closet-staging', EMAIL_PROVIDER: 'disabled',
    GOOGLE_AUTH_ENABLED: 'false', ACCOUNT_DELETION_ENABLED: 'false',
    ADMIN_ACCOUNT_DELETION_ENABLED: 'false', ACCOUNT_DELETION_REMOTE_CLEANUP_ENABLED: 'true',
    ACCOUNT_DELETION_WORKER_SECRET: secret,
  })) vi.stubEnv(name, value);
  for (const name of ['VERCEL_ENV', 'BOOTSTRAP_ADMIN_EMAIL', 'BOOTSTRAP_ADMIN_PASSWORD']) vi.stubEnv(name, undefined);
  fetchMock.mockReset().mockImplementation(async () => Response.json({ result: 'ok' }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(async () => {
  await closeDatabase?.();
  closeDatabase = undefined;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

/** Fresh modules per test: the parsed environment and the database are cached singletons. */
async function load(storageKey = publicId) {
  vi.resetModules();
  const database = await import('@/server/db');
  closeDatabase = database.closeServerDB;
  const { POST } = await import('@/app/api/internal/account-deletions/cleanup/route');
  const db = await database.getServerDB();
  if (db.dialect !== 'sqlite') throw new Error('La prueba requiere SQLite en memoria');
  const past = new Date(Date.now() - 1_000).toISOString();
  db.raw.prepare(`INSERT INTO image_deletion_jobs
    (image_id, storage_provider, storage_key, state, attempts, next_attempt_at, created_at)
    VALUES ('synthetic-image', 'cloudinary', ?, 'PENDING', 0, ?, ?)`).run(storageKey, past, past);
  return {
    async post(authorization: string | null = `Bearer ${secret}`) {
      const response = await POST(new Request('http://localhost/api/internal/account-deletions/cleanup', {
        method: 'POST', headers: authorization === null ? {} : { authorization },
      }));
      expect(response.headers.get('cache-control')).toBe('no-store');
      return response;
    },
    jobState: () => db.raw.prepare<[], { state: string }>('SELECT state FROM image_deletion_jobs').get()?.state,
    authorizations: () => db.raw.prepare<[], { count: number }>(
      'SELECT COUNT(*) AS count FROM cloudinary_upload_authorizations').get()?.count,
  };
}

// La primera carga en frío de los módulos puede superar los 5 s en un equipo ocupado.
describe('endpoint de limpieza de imágenes', { timeout: 30_000 }, () => {
  it('procesa un trabajo pendiente con la baja de cuentas apagada', async () => {
    const worker = await load();
    expect(worker.authorizations()).toBe(0);

    const response = await worker.post();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ completed: 1, sharedOrLeased: 0, deferred: 0, blocked: 0, failed: 0 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] ?? [];
    expect(url).toBe('https://api.cloudinary.com/v1_1/synthetic-cloud/image/destroy');
    expect(init?.method).toBe('POST');
    const body = init?.body;
    if (!(body instanceof URLSearchParams)) throw new Error('Cuerpo inesperado');
    expect(body.get('public_id')).toBe(publicId);
    expect(body.get('signature')).toBe(createHash('sha1')
      .update(`invalidate=true&public_id=${publicId}&timestamp=${body.get('timestamp')}synthetic-api-secret`)
      .digest('hex'));
    expect(worker.jobState()).toBe('DONE');
  });

  it('rechaza un secreto ausente o incorrecto sin tocar la cola', async () => {
    const worker = await load();
    for (const authorization of [null, `Bearer ${secret.slice(0, -1)}x`, 'Bearer corto', secret]) {
      expect((await worker.post(authorization)).status).toBe(401);
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(worker.jobState()).toBe('PENDING');
  });

  it('no está disponible con las dos banderas apagadas', async () => {
    vi.stubEnv('ACCOUNT_DELETION_REMOTE_CLEANUP_ENABLED', 'false');
    const worker = await load();
    expect((await worker.post()).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(worker.jobState()).toBe('PENDING');
  });

  it('no está disponible con un secreto de menos de 32 caracteres', async () => {
    const short = 'x'.repeat(31);
    vi.stubEnv('ACCOUNT_DELETION_WORKER_SECRET', short);
    const worker = await load();
    expect((await worker.post(`Bearer ${short}`)).status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(worker.jobState()).toBe('PENDING');
  });

  it.each([
    ['fuera del prefijo', 'my-closet-preview/synthetic-user/synthetic-image', 'my-closet-staging'],
    ['con un prefijo solo parecido', 'my-closet-staging-otra/synthetic-user/synthetic-image', 'my-closet-staging'],
    ['sin prefijo configurado', publicId, undefined],
  ])('bloquea una clave %s sin llamar a Cloudinary', async (_case, storageKey, prefix) => {
    vi.stubEnv('CLOUDINARY_FOLDER_PREFIX', prefix);
    const worker = await load(storageKey);
    const response = await worker.post();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ completed: 0, blocked: 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(worker.jobState()).toBe('BLOCKED');
  });
});
