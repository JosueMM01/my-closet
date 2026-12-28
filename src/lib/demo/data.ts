/**
 * Datos de ejemplo de la demostración pública /demo. Persona, marcas, ciudad y
 * clima son ficticios. Módulo puro: la fecha de «hoy» llega como argumento.
 */
import type { RecommendationContext } from '@/lib/domain/recommendations';
import { DEFAULT_RECOMMENDATION_CONTEXT } from '@/lib/domain/recommendations';
import { addDays, parseDateOnly, toDateOnly } from '@/lib/domain/dates';
import type { CalendarEntry, Garment, Outfit } from '@/lib/domain/types';
import type { DailyWeather } from '@/lib/weather/types';

export const DEMO_USER_ID = '00000000-0000-4000-8000-000000000001';
export const DEMO_PERSON = 'Lucía';

export interface DemoData {
  garments: Garment[];
  outfits: Outfit[];
  calendarEntries: CalendarEntry[];
}

function demoId(group: number, index: number): string {
  return `00000000-0000-4000-8${group}00-${String(index).padStart(12, '0')}`;
}

interface GarmentSeed {
  slug: string;
  name: string;
  category: string;
  colors: string[];
  brand: string;
  size: string | null;
  /** Días antes de hoy en que se compró y se dio de alta. */
  boughtDaysAgo: number;
  notes?: string;
  washingInstructions?: string;
  favorite?: boolean;
}

const GARMENT_SEEDS: GarmentSeed[] = [
  { slug: 'camiseta-blanca', name: 'Camiseta blanca', category: 'tops', colors: ['white'], brand: 'Hilo Norte', size: 'Medium', boughtDaysAgo: 412, notes: 'La que va con todo. Ya toca buscar repuesto.', washingInstructions: 'A 30 °C, sin secadora', favorite: true },
  { slug: 'camisa-de-lino', name: 'Camisa de lino sin cuello', category: 'tops', colors: ['white'], brand: 'Hilo Norte', size: 'Medium', boughtDaysAgo: 233, notes: 'Se arruga, pero con calor se agradece.', washingInstructions: 'A 30 °C y tender en percha' },
  { slug: 'jersey-de-rayas', name: 'Jersey de rayas marino', category: 'tops', colors: ['blue', 'grey'], brand: 'Taller Aurora', size: 'Large', boughtDaysAgo: 196, notes: 'Regalo de cumpleaños. Abriga mucho.', washingInstructions: 'A mano y secar en plano' },
  { slug: 'vaqueros-azules', name: 'Vaqueros rectos azules', category: 'bottoms', colors: ['blue'], brand: 'Línea Sur', size: 'Medium', boughtDaysAgo: 358, favorite: true },
  { slug: 'pantalon-negro', name: 'Pantalón negro con vuelta', category: 'bottoms', colors: ['black'], brand: 'Línea Sur', size: 'Medium', boughtDaysAgo: 121, washingInstructions: 'Del revés, para que no destiña' },
  { slug: 'vestido-rojo', name: 'Vestido rojo plisado', category: 'dresses', colors: ['red'], brand: 'Casa Brisa', size: 'Medium', boughtDaysAgo: 87, notes: 'Para cenas y celebraciones.', washingInstructions: 'Lavado delicado' },
  { slug: 'americana-negra', name: 'Americana negra', category: 'outerwear', colors: ['black'], brand: 'Casa Brisa', size: 'Medium', boughtDaysAgo: 290, notes: 'Arregla cualquier conjunto en un minuto.', favorite: true },
  { slug: 'zapatillas-camel', name: 'Zapatillas camel', category: 'footwear', colors: ['brown'], brand: 'Paso Claro', size: '38', boughtDaysAgo: 174, notes: 'Cómodas para caminar todo el día.' },
  { slug: 'botin-de-cuero', name: 'Botines de cuero', category: 'footwear', colors: ['brown'], brand: 'Paso Claro', size: '38', boughtDaysAgo: 505, notes: 'Con calcetín fino.' },
  { slug: 'bolso-granate', name: 'Bolso granate de asa', category: 'bags', colors: ['red'], brand: 'Taller Aurora', size: null, boughtDaysAgo: 33, notes: 'Capricho de rebajas.', favorite: true },
  { slug: 'gafas-redondas', name: 'Gafas de sol redondas', category: 'accessories', colors: ['brown', 'gold'], brand: 'Taller Aurora', size: null, boughtDaysAgo: 64 },
  { slug: 'sombrero-de-paja', name: 'Sombrero de paja', category: 'accessories', colors: ['brown'], brand: 'Casa Brisa', size: null, boughtDaysAgo: 148, notes: 'Solo sale cuando aprieta el sol.' },
];

const PHOTOS = new Map(
  GARMENT_SEEDS.map((seed, index) => [demoId(1, index + 1), `/demo/${seed.slug}.webp`]),
);

export const DEMO_PHOTO_PATHS: readonly string[] = [...PHOTOS.values()];

export function demoPhotoSrc(photoId: string | null): string | null {
  return photoId ? (PHOTOS.get(photoId) ?? null) : null;
}

const OUTFIT_SEEDS: { name: string; notes: string | null; daysAgo: number; slugs: string[] }[] = [
  { name: 'Básico de diario', notes: 'Cuando no quiero pensar.', daysAgo: 150, slugs: ['camiseta-blanca', 'vaqueros-azules', 'zapatillas-camel'] },
  { name: 'Oficina sin complicarme', notes: null, daysAgo: 96, slugs: ['camisa-de-lino', 'pantalon-negro', 'botin-de-cuero', 'americana-negra'] },
  { name: 'Cena de viernes', notes: 'El vestido ya hace todo el trabajo.', daysAgo: 30, slugs: ['vestido-rojo', 'botin-de-cuero', 'americana-negra', 'bolso-granate'] },
  { name: 'Domingo de paseo', notes: null, daysAgo: 61, slugs: ['jersey-de-rayas', 'vaqueros-azules', 'zapatillas-camel', 'sombrero-de-paja'] },
  { name: 'Mañanas frías', notes: 'La americana sobra a mediodía.', daysAgo: 45, slugs: ['jersey-de-rayas', 'pantalon-negro', 'botin-de-cuero', 'americana-negra'] },
  { name: 'Tarde de terraza', notes: null, daysAgo: 22, slugs: ['camisa-de-lino', 'vaqueros-azules', 'zapatillas-camel', 'gafas-redondas'] },
];

/** `offset` en días respecto a hoy; `outfit` es el índice en OUTFIT_SEEDS. */
const ENTRY_SEEDS: { offset: number; outfit: number; notes?: string }[] = [
  { offset: -20, outfit: 0 },
  { offset: -17, outfit: 3 },
  { offset: -14, outfit: 1, notes: 'Presentación. Bien, pero calor al final.' },
  { offset: -11, outfit: 4 },
  { offset: -8, outfit: 0 },
  { offset: -5, outfit: 2, notes: 'Cumple de Marta.' },
  { offset: -2, outfit: 3 },
  { offset: 0, outfit: 4 },
  { offset: 2, outfit: 1, notes: 'Reunión de equipo.' },
  { offset: 4, outfit: 5 },
  { offset: 7, outfit: 0 },
  { offset: 12, outfit: 2, notes: 'Reservar mesa.' },
];

export function createDemoData(today: string): DemoData {
  const base = parseDateOnly(today);
  const day = (offset: number) => toDateOnly(addDays(base, offset));
  const sync = (daysAgo: number) => {
    const stamp = `${day(-daysAgo)}T12:00:00.000Z`;
    return { createdAt: stamp, updatedAt: stamp, version: 1, deletedAt: null, syncStatus: 'synced' as const };
  };

  const garments: Garment[] = GARMENT_SEEDS.map((seed, index) => {
    const id = demoId(1, index + 1);
    return {
      ...sync(seed.boughtDaysAgo),
      id,
      userId: DEMO_USER_ID,
      shareableId: demoId(2, index + 1),
      name: seed.name,
      category: seed.category,
      colors: [...seed.colors],
      brand: seed.brand,
      size: seed.size,
      notes: seed.notes ?? null,
      washingInstructions: seed.washingInstructions ?? null,
      dateAcquired: day(-seed.boughtDaysAgo),
      archived: false,
      favorite: seed.favorite ?? false,
      photoId: id,
    };
  });
  const bySlug = new Map(GARMENT_SEEDS.map((seed, index) => [seed.slug, garments[index]]));

  const outfits: Outfit[] = OUTFIT_SEEDS.map((seed, index) => ({
    ...sync(seed.daysAgo),
    id: demoId(3, index + 1),
    userId: DEMO_USER_ID,
    shareableId: demoId(4, index + 1),
    name: seed.name,
    notes: seed.notes,
    slots: seed.slugs.flatMap((slug) => {
      const garment = bySlug.get(slug);
      return garment ? [{ category: garment.category, garmentId: garment.id }] : [];
    }),
  }));

  const calendarEntries: CalendarEntry[] = ENTRY_SEEDS.flatMap((seed, index) => {
    const outfit = outfits[seed.outfit];
    if (!outfit) return [];
    const date = day(seed.offset);
    return [{
      ...sync(Math.max(0, -seed.offset)),
      id: demoId(5, index + 1),
      userId: DEMO_USER_ID,
      date,
      outfitId: outfit.id,
      wornAt: seed.offset < 0 ? `${date}T12:00:00.000Z` : null,
      notes: seed.notes ?? null,
    }];
  });

  return { garments, outfits, calendarEntries };
}

export function createDemoWeather(today: string): DailyWeather {
  return {
    city: { id: 0, name: 'Ciudad de ejemplo', country: 'Ficticio', latitude: 0, longitude: 0, timezone: 'UTC' },
    localDate: today,
    fetchedAt: `${today}T12:00:00.000Z`,
    currentTemperature: 17,
    weatherCode: 2,
    minimumTemperature: 12,
    averageTemperature: 16,
    maximumTemperature: 21,
    precipitationProbability: 40,
  };
}

/** Mismos umbrales que las sugerencias de la aplicación. */
export function demoRecommendationContext(weather: DailyWeather): RecommendationContext {
  return {
    ...DEFAULT_RECOMMENDATION_CONTEXT,
    temperature: weather.averageTemperature < 15 ? 'cold' : weather.averageTemperature >= 24 ? 'warm' : 'mild',
    rain: weather.precipitationProbability >= 30,
  };
}
