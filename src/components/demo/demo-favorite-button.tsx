'use client';

import clsx from 'clsx';
import { HeartIcon } from '@/components/icons';
import { useDemo } from '@/lib/demo/store';
import type { Garment } from '@/lib/domain/types';

export function DemoFavoriteButton({ garment, className }: { garment: Garment; className?: string }) {
  const { dispatch } = useDemo();
  const label = `${garment.favorite ? 'Quitar de favoritas' : 'Añadir a favoritas'}: ${garment.name ?? 'prenda'}`;
  return (
    <button
      type="button"
      onClick={() => dispatch({ type: 'toggleFavorite', garmentId: garment.id, now: new Date().toISOString() })}
      aria-label={label}
      aria-pressed={garment.favorite}
      title={label}
      data-testid="demo-favorite"
      className={clsx(
        'flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors hover:bg-primary-soft',
        garment.favorite ? 'text-primary' : 'text-text-secondary',
        className,
      )}
    >
      <HeartIcon size={21} className={garment.favorite ? 'fill-current' : ''} />
    </button>
  );
}
