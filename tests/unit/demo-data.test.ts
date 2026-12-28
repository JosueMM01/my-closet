import { statSync } from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import {
  createDemoData,
  createDemoWeather,
  DEMO_PHOTO_PATHS,
  DEMO_USER_ID,
  demoPhotoSrc,
  demoRecommendationContext,
} from '@/lib/demo/data';
import { createDemoState, demoReducer, slotSignature } from '@/lib/demo/reducer';
import { recommendOutfits } from '@/lib/domain/recommendations';
import {
  calendarEntryEntitySchema,
  garmentEntitySchema,
  outfitEntitySchema,
} from '@/lib/domain/validation';
import { dailyWeatherSchema } from '@/lib/weather/types';

const TODAY = '2026-03-02';
const NOW = '2026-03-02T15:00:00.000Z';
const NEW_ID = '00000000-0000-4000-8900-000000000001';

function suggestionsFor(state: ReturnType<typeof createDemoState>) {
  return recommendOutfits({
    userId: DEMO_USER_ID,
    context: demoRecommendationContext(createDemoWeather(TODAY)),
    garments: state.garments,
    outfits: state.outfits,
    calendarEntries: state.calendarEntries,
    variationSeed: 0,
  });
}

describe('datos de la demostración', () => {
  const data = createDemoData(TODAY);

  it('cumple los esquemas del dominio', () => {
    for (const garment of data.garments) expect(garmentEntitySchema.safeParse(garment).success).toBe(true);
    for (const outfit of data.outfits) expect(outfitEntitySchema.safeParse(outfit).success).toBe(true);
    for (const entry of data.calendarEntries) expect(calendarEntryEntitySchema.safeParse(entry).success).toBe(true);
    expect(dailyWeatherSchema.safeParse(createDemoWeather(TODAY)).success).toBe(true);
  });

  it('solo referencia prendas y conjuntos que existen', () => {
    const garments = new Map(data.garments.map((garment) => [garment.id, garment]));
    for (const outfit of data.outfits) {
      expect(outfit.slots.length).toBeGreaterThanOrEqual(3);
      for (const slot of outfit.slots) expect(garments.get(slot.garmentId ?? '')?.category).toBe(slot.category);
    }
    const outfitIds = new Set(data.outfits.map((outfit) => outfit.id));
    for (const entry of data.calendarEntries) expect(outfitIds.has(entry.outfitId)).toBe(true);
    expect(data.calendarEntries.some((entry) => entry.wornAt)).toBe(true);
    expect(data.calendarEntries.some((entry) => entry.date === TODAY)).toBe(true);
  });

  it('cubre todas las categorías principales del armario', () => {
    const present = new Set(data.garments.map((garment) => garment.category));
    for (const category of ['tops', 'bottoms', 'dresses', 'outerwear', 'footwear', 'bags', 'accessories']) {
      expect(present.has(category), category).toBe(true);
    }
  });

  it('tiene una foto local ligera por prenda', () => {
    expect(DEMO_PHOTO_PATHS).toHaveLength(data.garments.length);
    for (const garment of data.garments) {
      const src = demoPhotoSrc(garment.photoId);
      expect(src).toMatch(/^\/demo\/[a-z-]+\.webp$/);
      expect(statSync(path.join(process.cwd(), 'public', src ?? '')).size).toBeLessThanOrEqual(70 * 1024);
    }
  });

  it('usa recortes sin fondo: canal alfa y esquinas transparentes', async () => {
    for (const src of DEMO_PHOTO_PATHS) {
      const { data: pixels, info } = await sharp(path.join(process.cwd(), 'public', src))
        .raw()
        .toBuffer({ resolveWithObject: true });
      expect([info.width, info.height, info.channels], src).toEqual([480, 600, 4]);
      const alpha = (x: number, y: number) => pixels[(y * info.width + x) * 4 + 3];
      expect([alpha(0, 0), alpha(479, 0), alpha(0, 599), alpha(479, 599)], src).toEqual([0, 0, 0, 0]);
      expect(pixels.some((value, index) => index % 4 === 3 && value === 255), src).toBe(true);
    }
  });

  it('tiene un historial creíble y visible en el mes, el día 1 y el 31', () => {
    for (const day of ['2026-03-01', '2026-03-31', TODAY]) {
      const { calendarEntries } = createDemoData(day);
      expect(calendarEntries.length).toBeGreaterThanOrEqual(9);
      expect(calendarEntries.length).toBeLessThanOrEqual(12);
      expect(new Set(calendarEntries.map((entry) => entry.date)).size).toBe(calendarEntries.length);
      expect(calendarEntries.filter((entry) => entry.date.startsWith(day.slice(0, 7))).length).toBeGreaterThanOrEqual(1);
      for (const entry of calendarEntries) expect(entry.wornAt !== null).toBe(entry.date < day);
      const upcoming = calendarEntries.filter((entry) => entry.date > day).length;
      expect(upcoming).toBeGreaterThanOrEqual(3);
      expect(upcoming).toBeLessThanOrEqual(4);
    }
  });

  it('ofrece al menos tres sugerencias con el clima de ejemplo', () => {
    expect(demoRecommendationContext(createDemoWeather(TODAY))).toMatchObject({ temperature: 'mild', rain: true });
    const state = createDemoState(TODAY);
    const suggestions = suggestionsFor(state);
    expect(suggestions.length).toBeGreaterThanOrEqual(3);
    const saved = new Set(state.outfits.map((outfit) => slotSignature(outfit.slots)));
    expect(suggestions.some((suggestion) => !saved.has(suggestion.key))).toBe(true);
  });
});

describe('estado en memoria de la demostración', () => {
  const initial = createDemoState(TODAY);
  const garment = initial.garments[1]!;
  const outfit = initial.outfits[0]!;

  it('alterna favoritas sin mutar el estado anterior', () => {
    const next = demoReducer(initial, { type: 'toggleFavorite', garmentId: garment.id, now: NOW });
    expect(next.garments[1]?.favorite).toBe(!garment.favorite);
    expect(initial.garments[1]).toBe(garment);
  });

  it('guarda una sugerencia una sola vez', () => {
    const saved = new Set(initial.outfits.map((item) => slotSignature(item.slots)));
    const suggestion = suggestionsFor(initial).find((item) => !saved.has(item.key))!;
    const action = { type: 'saveOutfit', id: NEW_ID, name: 'Sugerencia', slots: suggestion.slots, now: NOW } as const;
    const next = demoReducer(initial, action);
    expect(next.outfits).toHaveLength(initial.outfits.length + 1);
    expect(outfitEntitySchema.safeParse(next.outfits.at(-1)).success).toBe(true);
    expect(demoReducer(next, action)).toBe(next);
  });

  it('planifica, marca vestido, quita y reinicia', () => {
    const action = { type: 'planOutfit', id: NEW_ID, outfitId: outfit.id, date: '2026-03-20', now: NOW } as const;
    const planned = demoReducer(initial, action);
    expect(planned.calendarEntries).toHaveLength(initial.calendarEntries.length + 1);
    expect(demoReducer(planned, action)).toBe(planned);
    expect(demoReducer(initial, { ...action, outfitId: NEW_ID })).toBe(initial);

    const worn = demoReducer(planned, { type: 'toggleWorn', entryId: NEW_ID, now: NOW });
    expect(worn.calendarEntries.at(-1)?.wornAt).toBe(NOW);
    const removed = demoReducer(worn, { type: 'removeEntry', entryId: NEW_ID });
    expect(removed.calendarEntries).toEqual(initial.calendarEntries);
    expect(demoReducer(worn, { type: 'reset' })).toEqual(initial);
  });
});
