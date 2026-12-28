'use client';

import Link from 'next/link';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSession } from '@/components/providers';
import { getDB } from '@/lib/local/db';
import type { Garment, Outfit } from '@/lib/domain/types';
import { GarmentPhoto } from '@/components/garment-photo';
import { PlusIcon, SparklesIcon } from '@/components/icons';
import { Button, EmptyState } from '@/components/ui';

/*
  Área de fotos con proporción fija: `contain: size` impide que el tamaño natural
  de las imágenes la agrande. Cuadrícula 2x2; con 1, 2 o 3 prendas no quedan huecos.
*/
const PHOTO_AREA = [
  'tablet:grid tablet:aspect-[4/3] tablet:grid-cols-2 tablet:grid-rows-2 tablet:gap-2 tablet:space-x-0',
  'tablet:overflow-hidden tablet:rounded-2xl tablet:bg-surface-alt tablet:p-2 tablet:[contain:size]',
  'tablet:[&>*:only-child]:col-span-2 tablet:[&>*:only-child]:row-span-2',
  'tablet:[&>*:first-child:nth-last-child(2)]:row-span-2 tablet:[&>*:nth-child(2):last-child]:row-span-2',
  'tablet:[&>*:first-child:nth-last-child(3)]:row-span-2',
].join(' ');

const OUTFIT_GRID =
  'grid gap-3 sm:grid-cols-2 tablet:gap-4 desktop:grid-cols-3 desktop:2xl:grid-cols-4';

export default function OutfitsPage() {
  const { profile } = useSession();

  const data = useLiveQuery(
    async () => {
      if (!profile) return null;
      const db = getDB();
      const [outfits, garments] = await Promise.all([
        db.outfits.where('userId').equals(profile.userId).toArray(),
        db.garments.where('userId').equals(profile.userId).toArray(),
      ]);
      return { outfits, garments };
    },
    [profile?.userId],
  );

  if (!profile) return null;

  const outfits = ((data?.outfits ?? []) as Outfit[]).filter((o) => !o.deletedAt);
  const garments = (data?.garments ?? []) as Garment[];

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-2xl">Conjuntos</h1>
        <div className="flex items-center gap-2">
          <Link
            href="/outfits/suggestions"
            data-testid="outfit-suggestions"
            className="inline-flex h-11 items-center justify-center gap-2 rounded-full border border-border bg-surface px-4 text-sm font-semibold text-text-primary hover:bg-surface-alt"
          >
            <SparklesIcon size={18} />
            Inspirarme
          </Link>
          <Link href="/outfits/new">
            <Button data-testid="new-outfit">
              <PlusIcon size={18} />
              Nuevo
            </Button>
          </Link>
        </div>
      </div>

      {data === undefined ? (
        <div className={OUTFIT_GRID}>
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="card-surface h-40 animate-pulse" />
          ))}
        </div>
      ) : outfits.length === 0 ? (
        <EmptyState
          icon={<SparklesIcon size={28} />}
          title="Aún no hay conjuntos"
          description="Combina tus prendas y reutiliza tus combinaciones cuando quieras."
          action={
            <Link href="/outfits/new">
              <Button data-testid="empty-new-outfit">Crear conjunto</Button>
            </Link>
          }
        />
      ) : (
        <div className={OUTFIT_GRID} data-testid="outfits-list">
          {outfits.map((outfit) => {
            const slotGarments = outfit.slots
              .map((slot) => garments.find((g) => g.id === slot.garmentId && !g.deletedAt))
              .filter((g): g is Garment => Boolean(g));
            return (
              <Link
                key={outfit.id}
                href={`/outfits/${outfit.id}`}
                data-testid="outfit-card"
                className="card-surface flex items-center gap-4 p-4 transition-shadow hover:shadow-card tablet:flex-col tablet:items-stretch tablet:gap-3"
              >
                <div className={`flex -space-x-4 ${PHOTO_AREA}`} data-testid="outfit-card-photos">
                  {slotGarments.slice(0, 4).map((garment) => (
                    <GarmentPhoto
                      key={garment.id}
                      imageId={garment.photoId}
                      alt={garment.name ?? ''}
                      className="h-16 w-16 border-2 border-surface object-cover tablet:h-full tablet:min-h-0 tablet:w-full tablet:min-w-0 tablet:border-0 tablet:object-contain"
                      iconSize={20}
                    />
                  ))}
                  {slotGarments.length === 0 && (
                    <div className="flex h-16 w-16 items-center justify-center rounded-xl bg-surface-alt text-text-muted tablet:h-full tablet:w-full">
                      <SparklesIcon size={22} />
                    </div>
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{outfit.name ?? 'Conjunto sin nombre'}</p>
                  <p className="text-xs text-text-secondary">
                    {outfit.slots.length} {outfit.slots.length === 1 ? 'prenda' : 'prendas'}
                  </p>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
