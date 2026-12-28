'use client';

import { CATEGORY_LABELS, COLOR_LABELS } from '@/lib/domain/constants';
import type { Garment } from '@/lib/domain/types';
import { DemoFavoriteButton } from './demo-favorite-button';
import { DemoPhoto } from './demo-photo';

export function DemoGarmentCard({
  garment,
  onOpen,
  eager,
}: {
  garment: Garment;
  onOpen: () => void;
  eager?: boolean;
}) {
  const categoryLabel = CATEGORY_LABELS[garment.category] ?? garment.category;
  const color = garment.colors[0];
  return (
    <article className="group relative" data-testid="demo-garment-card">
      <button type="button" onClick={onOpen} aria-haspopup="dialog" className="block w-full text-left">
        <span className="mb-2 block aspect-[4/5] w-full overflow-hidden rounded-2xl bg-surface-alt transition-colors group-hover:bg-primary-soft">
          <DemoPhoto garment={garment} eager={eager} className="h-full w-full object-contain p-2" />
        </span>
        <span className="block min-h-11 px-1 pr-11">
          <span className="block truncate text-[13px] font-semibold text-text-primary">{garment.name}</span>
          <span className="block truncate text-xs text-text-secondary">
            {color ? (COLOR_LABELS[color] ?? color) : categoryLabel}
          </span>
        </span>
      </button>
      <DemoFavoriteButton garment={garment} className="absolute -right-1 bottom-0" />
    </article>
  );
}
