import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { GET } from '@/app/api/share/[type]/[shareableId]/route';
import { closeServerDB, getServerDB, sqliteSchema } from '@/server/db';
import { upsertGarment, upsertOutfit } from '@/server/repositories/sync-repository';

const USER = 'aaaaaaaa-0000-4000-8000-000000000001';
const GARMENT = 'bbbbbbbb-0000-4000-8000-000000000001';
const GARMENT_SHARE = 'cccccccc-0000-4000-8000-000000000001';
const OUTFIT_SHARE = 'cccccccc-0000-4000-8000-000000000002';
const NOW = '2026-01-15T10:00:00.000Z';

const sync = {
  userId: USER, createdAt: NOW, updatedAt: NOW, version: 1, deletedAt: null, syncStatus: 'pending',
} as const;

const garment = {
  ...sync,
  id: GARMENT,
  shareableId: GARMENT_SHARE,
  name: 'Vestido midi',
  category: 'dresses',
  colors: ['blue'],
  brand: 'Mango',
  size: 'M',
  notes: 'Nota privada',
  washingInstructions: 'Lavar a mano',
  dateAcquired: '2026-01-15',
  archived: false,
  favorite: true,
  photoId: null,
};

function read(type: string, shareableId: string): Promise<Response> {
  return GET(new Request('http://localhost/api/share'), {
    params: Promise.resolve({ type, shareableId }),
  });
}

beforeEach(async () => {
  process.env.DATABASE_URL = 'file::memory:';
  const db = await getServerDB();
  if (db.dialect !== 'sqlite') throw new Error('Esta prueba de integración requiere SQLite');
  await db.sqlite.insert(sqliteSchema.users).values({
    id: USER, email: 'ana@test.local', displayName: 'Ana', passwordHash: 'hash',
  });
});

afterEach(closeServerDB);

describe('enlace público', () => {
  it('entrega solo los datos visibles de una prenda', async () => {
    await upsertGarment(USER, garment);

    const response = await read('garment', GARMENT_SHARE);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      type: 'garment',
      garment: { name: 'Vestido midi', category: 'dresses', colors: ['blue'], brand: 'Mango' },
    });
  });

  it('entrega solo el nombre y las categorías de un conjunto', async () => {
    await upsertGarment(USER, garment);
    await upsertOutfit(USER, {
      ...sync,
      id: 'dddddddd-0000-4000-8000-000000000001',
      shareableId: OUTFIT_SHARE,
      name: 'Cena',
      notes: 'Nota privada',
      slots: [{ category: 'dresses', garmentId: GARMENT }],
    });

    const response = await read('outfit', OUTFIT_SHARE);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      type: 'outfit',
      outfit: { name: 'Cena', slots: [{ category: 'dresses' }] },
    });
  });

  it('no entrega una prenda eliminada', async () => {
    await upsertGarment(USER, { ...garment, deletedAt: NOW });

    expect((await read('garment', GARMENT_SHARE)).status).toBe(404);
  });
});
