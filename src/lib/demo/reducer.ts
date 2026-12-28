/** Estado en memoria de la demostración. Puro: ids y marcas de tiempo llegan en la acción. */
import type { CalendarEntry, Outfit, OutfitSlot } from '@/lib/domain/types';
import { createDemoData, DEMO_USER_ID, type DemoData } from './data';

export interface DemoState extends DemoData {
  today: string;
}

export type DemoAction =
  | { type: 'toggleFavorite'; garmentId: string; now: string }
  | { type: 'saveOutfit'; id: string; name: string; slots: OutfitSlot[]; now: string }
  | { type: 'planOutfit'; id: string; outfitId: string; date: string; now: string }
  | { type: 'removeEntry'; entryId: string }
  | { type: 'toggleWorn'; entryId: string; now: string }
  | { type: 'reset' };

export function createDemoState(today: string): DemoState {
  return { today, ...createDemoData(today) };
}

export function slotSignature(slots: readonly OutfitSlot[]): string {
  return slots
    .map((slot) => slot.garmentId)
    .filter((id): id is string => id !== null)
    .sort()
    .join('|');
}

function newEntity(id: string, now: string) {
  return { id, createdAt: now, updatedAt: now, version: 1, deletedAt: null, syncStatus: 'synced' as const };
}

export function demoReducer(state: DemoState, action: DemoAction): DemoState {
  switch (action.type) {
    case 'toggleFavorite':
      return {
        ...state,
        garments: state.garments.map((garment) =>
          garment.id === action.garmentId
            ? { ...garment, favorite: !garment.favorite, updatedAt: action.now, version: garment.version + 1 }
            : garment,
        ),
      };
    case 'saveOutfit': {
      const signature = slotSignature(action.slots);
      if (state.outfits.some((outfit) => slotSignature(outfit.slots) === signature)) return state;
      const outfit: Outfit = {
        ...newEntity(action.id, action.now),
        userId: DEMO_USER_ID,
        shareableId: action.id,
        name: action.name,
        notes: 'Creado desde sugerencias',
        slots: action.slots.map((slot) => ({ ...slot })),
      };
      return { ...state, outfits: [...state.outfits, outfit] };
    }
    case 'planOutfit': {
      const exists = state.outfits.some((outfit) => outfit.id === action.outfitId);
      const planned = state.calendarEntries.some(
        (entry) => entry.date === action.date && entry.outfitId === action.outfitId,
      );
      if (!exists || planned) return state;
      const entry: CalendarEntry = {
        ...newEntity(action.id, action.now),
        userId: DEMO_USER_ID,
        date: action.date,
        outfitId: action.outfitId,
        wornAt: null,
        notes: null,
      };
      return { ...state, calendarEntries: [...state.calendarEntries, entry] };
    }
    case 'removeEntry':
      return {
        ...state,
        calendarEntries: state.calendarEntries.filter((entry) => entry.id !== action.entryId),
      };
    case 'toggleWorn':
      return {
        ...state,
        calendarEntries: state.calendarEntries.map((entry) =>
          entry.id === action.entryId
            ? { ...entry, wornAt: entry.wornAt ? null : action.now, updatedAt: action.now, version: entry.version + 1 }
            : entry,
        ),
      };
    case 'reset':
      return createDemoState(state.today);
  }
}
