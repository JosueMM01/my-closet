import type { Garment, OutfitSlot } from '@/lib/domain/types';
import { CATEGORY_LABELS } from '@/lib/domain/constants';
import { DemoPhoto } from './demo-photo';

export function slotGarments(slots: readonly OutfitSlot[], garments: readonly Garment[]): Garment[] {
  return slots.flatMap((slot) => {
    const garment = garments.find((candidate) => candidate.id === slot.garmentId);
    return garment ? [garment] : [];
  });
}

/*
  Área de proporción fija, igual en todas las tarjetas: `contain: size` impide que
  las fotos la agranden. Cuadrícula 2x2; con 1, 2 o 3 prendas no quedan huecos.
*/
const PHOTO_AREA = [
  'grid aspect-[4/3] grid-cols-2 grid-rows-2 gap-2 overflow-hidden bg-surface-alt p-3 [contain:size]',
  '[&>*:only-child]:col-span-2 [&>*:only-child]:row-span-2',
  '[&>*:first-child:nth-last-child(2)]:row-span-2 [&>*:nth-child(2):last-child]:row-span-2',
  '[&>*:first-child:nth-last-child(3)]:row-span-2',
].join(' ');

export function DemoOutfitPhotos({ garments }: { garments: readonly Garment[] }) {
  return (
    <ul className={PHOTO_AREA}>
      {garments.slice(0, 4).map((garment) => (
        <li key={garment.id} className="relative min-h-0 min-w-0 overflow-hidden rounded-2xl bg-surface">
          <DemoPhoto garment={garment} eager className="absolute inset-0 h-full w-full object-contain p-2 pb-7" />
          <span className="absolute bottom-1.5 left-1.5 rounded-full bg-surface/95 px-2 py-1 text-[11px] font-semibold text-text-primary">
            {CATEGORY_LABELS[garment.category] ?? garment.category}
          </span>
        </li>
      ))}
    </ul>
  );
}
