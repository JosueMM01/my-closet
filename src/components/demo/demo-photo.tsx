import clsx from 'clsx';
import { demoPhotoSrc } from '@/lib/demo/data';
import type { Garment } from '@/lib/domain/types';
import { ShirtIcon } from '@/components/icons';

export function DemoPhoto({
  garment,
  alt,
  className,
  eager = false,
}: {
  garment: Garment;
  alt?: string;
  className?: string;
  eager?: boolean;
}) {
  const label = alt ?? garment.name ?? 'Prenda';
  const src = demoPhotoSrc(garment.photoId);
  if (!src) {
    return (
      <span role="img" aria-label={`${label} (sin foto)`} className={clsx('flex items-center justify-center bg-surface-alt', className)}>
        <ShirtIcon size={24} />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element -- WebP ya optimizados en public/demo
    <img src={src} alt={label} width={480} height={600} loading={eager ? 'eager' : 'lazy'} decoding="async" className={className} />
  );
}
