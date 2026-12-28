'use client';

import { DemoOutfitPhotos, slotGarments } from '@/components/demo/demo-outfit-photos';
import { useDemo } from '@/lib/demo/store';

export default function DemoOutfitsPage() {
  const { state } = useDemo();
  return (
    <div>
      <h1 className="text-4xl font-semibold tracking-tight">Conjuntos</h1>
      <p className="mt-1 text-sm text-text-secondary">
        {state.outfits.length} conjuntos de ejemplo
      </p>
      <div className="mt-6 grid gap-4 md:grid-cols-2 desktop:grid-cols-3">
        {state.outfits.map((outfit) => {
          const garments = slotGarments(outfit.slots, state.garments);
          return (
            <article key={outfit.id} data-testid="demo-outfit-card" className="card-surface flex flex-col overflow-hidden">
              <DemoOutfitPhotos garments={garments} />
              <div className="p-5">
                <h2 className="font-heading text-xl">{outfit.name}</h2>
                <p className="mt-1 text-sm text-text-secondary">
                  {garments.map((garment) => garment.name).join(' · ')}
                </p>
                {outfit.notes ? <p className="mt-2 text-sm text-text-secondary">{outfit.notes}</p> : null}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
