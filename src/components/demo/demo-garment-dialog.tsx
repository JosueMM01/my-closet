'use client';

import { useEffect, useRef } from 'react';
import { XIcon } from '@/components/icons';
import { CATEGORY_LABELS, COLOR_LABELS, SIZE_LABELS } from '@/lib/domain/constants';
import { monthYearLabel, parseDateOnly } from '@/lib/domain/dates';
import type { Garment } from '@/lib/domain/types';
import { DemoFavoriteButton } from './demo-favorite-button';
import { DemoPhoto } from './demo-photo';

/** <dialog> modal nativo: retiene el foco, cierra con Escape y devuelve el foco al cerrar. */
export function DemoGarmentDialog({ garment, onClose }: { garment: Garment; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

  const details: [string, string | null][] = [
    ['Categoría', CATEGORY_LABELS[garment.category] ?? garment.category],
    ['Colores', garment.colors.map((color) => COLOR_LABELS[color] ?? color).join(', ') || null],
    ['Marca ficticia', garment.brand],
    ['Talla', garment.size ? (SIZE_LABELS[garment.size] ?? garment.size) : null],
    ['Lavado', garment.washingInstructions],
    ['Adquirida', garment.dateAcquired ? monthYearLabel(parseDateOnly(garment.dateAcquired)) : null],
    ['Notas', garment.notes],
  ];

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === event.currentTarget) event.currentTarget.close();
      }}
      aria-labelledby="demo-garment-title"
      data-testid="demo-garment-dialog"
      className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-[1.25rem] border border-border bg-surface p-0 text-text-primary shadow-card backdrop:bg-black/40 tablet:max-w-2xl"
    >
      <div className="p-5">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id="demo-garment-title" className="font-heading text-xl">{garment.name}</h2>
          <div className="flex shrink-0">
            <DemoFavoriteButton garment={garment} />
            <button
              type="button"
              onClick={() => ref.current?.close()}
              aria-label="Cerrar"
              className="flex h-11 w-11 items-center justify-center rounded-full text-text-secondary hover:bg-surface-alt"
            >
              <XIcon size={20} />
            </button>
          </div>
        </div>
        <div className="tablet:grid tablet:grid-cols-2 tablet:items-start tablet:gap-5">
          <DemoPhoto garment={garment} eager className="mx-auto aspect-[4/5] max-h-[50dvh] w-auto max-w-full rounded-2xl bg-surface-alt object-contain p-3 tablet:max-h-none tablet:w-full" />
          <dl className="mt-4 space-y-3 text-sm tablet:mt-0">
            {details.map(([term, value]) =>
              value ? (
                <div key={term}>
                  <dt className="text-xs font-semibold text-text-secondary">{term}</dt>
                  <dd>{value}</dd>
                </div>
              ) : null,
            )}
          </dl>
        </div>
      </div>
    </dialog>
  );
}
