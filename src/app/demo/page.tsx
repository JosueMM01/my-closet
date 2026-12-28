'use client';

import { useRef, useState } from 'react';
import { DemoGarmentCard } from '@/components/demo/demo-garment-card';
import { DemoGarmentDialog } from '@/components/demo/demo-garment-dialog';
import { SearchIcon } from '@/components/icons';
import { Chip, EmptyState, TextInput } from '@/components/ui';
import { useDemo } from '@/lib/demo/store';
import { CATEGORY_LABELS } from '@/lib/domain/constants';
import { availableFilterOptions, EMPTY_FILTERS, filterGarments, type WardrobeFilters } from '@/lib/local/queries';

export default function DemoWardrobePage() {
  const { state } = useDemo();
  const [filters, setFilters] = useState<WardrobeFilters>(EMPTY_FILTERS);
  const [openId, setOpenId] = useState<string | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const options = availableFilterOptions(state.garments);
  const filtered = filterGarments(state.garments, filters);
  const open = state.garments.find((garment) => garment.id === openId);

  function update(patch: Partial<WardrobeFilters>): void {
    setFilters((current) => ({ ...current, ...patch }));
  }

  function closeDialog(): void {
    // Si la prenda ya no pasa el filtro, su tarjeta no existe y el diálogo no puede devolverle el foco.
    if (!filtered.some((garment) => garment.id === openId)) headingRef.current?.focus();
    setOpenId(null);
  }

  return (
    <div>
      <h1 ref={headingRef} tabIndex={-1} className="text-4xl font-semibold tracking-tight">Armario</h1>
      <p className="mt-1 text-sm text-text-secondary" data-testid="demo-count" aria-live="polite">
        {filtered.length} {filtered.length === 1 ? 'prenda' : 'prendas'}
      </p>

      <div className="relative mb-4 mt-5 tablet:max-w-md">
        <SearchIcon size={20} className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-text-secondary" />
        <TextInput
          type="search"
          placeholder="Buscar en el armario"
          aria-label="Buscar prendas"
          value={filters.keyword}
          onChange={(event) => update({ keyword: event.target.value })}
          className="h-12 rounded-full pl-12"
        />
      </div>

      <div className="no-scrollbar mb-6 flex gap-2 overflow-x-auto p-1">
        <Chip className="h-11" active={!filters.category && !filters.favoriteOnly} onClick={() => update({ category: null, favoriteOnly: false })}>
          Todas
        </Chip>
        <Chip className="h-11" active={filters.favoriteOnly} onClick={() => update({ favoriteOnly: !filters.favoriteOnly })}>
          Favoritas
        </Chip>
        {options.categories.map((category) => (
          <Chip
            key={category}
            className="h-11"
            active={filters.category === category}
            onClick={() => update({ category: filters.category === category ? null : category })}
          >
            {CATEGORY_LABELS[category] ?? category}
          </Chip>
        ))}
      </div>

      {filtered.length === 0 ? (
        <EmptyState title="Sin resultados" description="Prueba con otra búsqueda o quita los filtros." />
      ) : (
        <div className="grid grid-cols-2 gap-x-4 gap-y-6 tablet:grid-cols-3 desktop:grid-cols-4 xl:grid-cols-5">
          {filtered.map((garment, index) => (
            <DemoGarmentCard key={garment.id} garment={garment} eager={index < 4} onOpen={() => setOpenId(garment.id)} />
          ))}
        </div>
      )}

      {open ? <DemoGarmentDialog garment={open} onClose={closeDialog} /> : null}
    </div>
  );
}
