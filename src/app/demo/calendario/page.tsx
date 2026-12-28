'use client';

import { useState } from 'react';
import { slotGarments } from '@/components/demo/demo-outfit-photos';
import { DemoPhoto } from '@/components/demo/demo-photo';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon, TrashIcon } from '@/components/icons';
import { Button, Field, Select } from '@/components/ui';
import { useDemo } from '@/lib/demo/store';
import { longDateLabel, monthYearLabel, parseDateOnly, toDateOnly } from '@/lib/domain/dates';
import { uuid } from '@/lib/domain/ids';

const WEEKDAY_LABELS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'] as const;

/* En escritorio la altura de la celda sigue al alto de la ventana para que el mes quepa sin desplazarse. */
const CELL_SIZE =
  'tablet:aspect-[5/4] desktop:aspect-auto desktop:h-[clamp(3.5rem,calc((100dvh-21rem)/6),7rem)]';

/** Celdas del mes con la semana empezando en lunes; null es hueco. */
function monthCells(anchor: Date): (string | null)[] {
  const year = anchor.getFullYear();
  const month = anchor.getMonth();
  const leading = (new Date(year, month, 1).getDay() + 6) % 7;
  const length = new Date(year, month + 1, 0).getDate();
  const cells: (string | null)[] = Array.from({ length: leading }, () => null);
  for (let day = 1; day <= length; day += 1) cells.push(toDateOnly(new Date(year, month, day)));
  return cells;
}

export default function DemoCalendarPage() {
  const { state, dispatch } = useDemo();
  const [selected, setSelected] = useState(state.today);
  const [anchor, setAnchor] = useState(() => parseDateOnly(state.today));
  const [outfitId, setOutfitId] = useState(() => state.outfits[0]?.id ?? '');

  const entries = state.calendarEntries.filter((entry) => entry.date === selected);
  const alreadyPlanned = entries.some((entry) => entry.outfitId === outfitId);

  function moveMonth(offset: -1 | 1): void {
    const next = new Date(anchor.getFullYear(), anchor.getMonth() + offset, 1);
    setAnchor(next);
    setSelected(toDateOnly(next));
  }

  return (
    <div className="space-y-6 desktop:grid desktop:grid-cols-[minmax(0,1fr)_22rem] desktop:items-start desktop:gap-x-8 desktop:gap-y-4 desktop:space-y-0">
      <h1 className="text-4xl font-semibold tracking-tight desktop:col-span-2">Calendario</h1>

      <section aria-labelledby="demo-month-title">
        <div className="mb-4 flex items-center justify-between">
          <button type="button" onClick={() => moveMonth(-1)} aria-label="Mes anterior" className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-surface text-text-secondary hover:bg-surface-alt">
            <ChevronLeftIcon size={20} />
          </button>
          <h2 id="demo-month-title" className="text-lg font-semibold" aria-live="polite">{monthYearLabel(anchor)}</h2>
          <button type="button" onClick={() => moveMonth(1)} aria-label="Mes siguiente" className="flex h-11 w-11 items-center justify-center rounded-full border border-border bg-surface text-text-secondary hover:bg-surface-alt">
            <ChevronRightIcon size={20} />
          </button>
        </div>
        <div className="grid grid-cols-7 gap-1.5 md:gap-2">
          {WEEKDAY_LABELS.map((label) => (
            <div key={label} className="py-2 text-center text-xs font-semibold uppercase tracking-wider text-text-muted">{label}</div>
          ))}
          {monthCells(anchor).map((date, index) => {
            if (!date) return <div key={`empty-${index}`} className={`aspect-square ${CELL_SIZE}`} aria-hidden="true" />;
            const dayEntries = state.calendarEntries.filter((entry) => entry.date === date);
            const count = dayEntries.length;
            const firstOutfit = state.outfits.find((outfit) => outfit.id === dayEntries[0]?.outfitId);
            const thumbnail = firstOutfit ? slotGarments(firstOutfit.slots, state.garments)[0] : undefined;
            const isSelected = date === selected;
            const isToday = date === state.today;
            return (
              <button
                key={date}
                type="button"
                onClick={() => setSelected(date)}
                aria-label={`${longDateLabel(date)}, ${count === 0 ? 'sin conjuntos' : `${count} ${count === 1 ? 'conjunto' : 'conjuntos'}`}`}
                aria-pressed={isSelected}
                aria-current={isToday ? 'date' : undefined}
                data-testid="demo-calendar-day"
                data-date={date}
                className={`relative flex aspect-square flex-col items-center justify-center overflow-hidden rounded-2xl border transition-all ${CELL_SIZE} ${
                  isSelected
                    ? 'z-10 scale-105 border-primary bg-primary-soft shadow-soft ring-2 ring-primary/20'
                    : 'border-border/50 bg-surface hover:border-border hover:bg-surface-alt'
                }`}
              >
                <span
                  className={`absolute left-2 top-1.5 text-[11px] font-semibold ${
                    isToday
                      ? '-ml-1 -mt-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-white'
                      : isSelected
                        ? 'text-primary'
                        : 'text-text-primary'
                  }`}
                >
                  {Number(date.slice(-2))}
                </span>
                {thumbnail ? (
                  <span className="pointer-events-none absolute inset-0 top-4 px-1.5 pb-0.5 pt-1">
                    <DemoPhoto garment={thumbnail} alt="" className="h-full w-full object-contain" />
                  </span>
                ) : null}
                {count > 0 ? <span aria-hidden="true" className="absolute bottom-1.5 h-1.5 w-1.5 rounded-full bg-primary" /> : null}
              </button>
            );
          })}
        </div>
      </section>

      <section aria-labelledby="demo-day-title" className="space-y-3 desktop:sticky desktop:top-6">
        <div>
          <h2 id="demo-day-title" className="text-xl font-semibold">Conjuntos del día</h2>
          <p className="text-sm text-text-secondary">{longDateLabel(selected)}</p>
        </div>

        {entries.length === 0 ? (
          <p className="card-surface p-4 text-sm text-text-secondary">No hay conjuntos programados.</p>
        ) : (
          entries.map((entry) => {
            const outfit = state.outfits.find((candidate) => candidate.id === entry.outfitId);
            if (!outfit) return null;
            return (
              <article key={entry.id} data-testid="demo-day-entry" className="card-surface p-4">
                <h3 className="font-semibold">{outfit.name}</h3>
                {entry.notes ? <p className="text-sm text-text-secondary">{entry.notes}</p> : null}
                <div className="mt-3 flex gap-2">
                  {slotGarments(outfit.slots, state.garments).map((garment) => (
                    <DemoPhoto key={garment.id} garment={garment} className="aspect-[4/5] min-w-0 max-w-16 flex-1 rounded-lg bg-surface-alt object-contain p-1" />
                  ))}
                </div>
                <div className="mt-3 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'toggleWorn', entryId: entry.id, now: new Date().toISOString() })}
                    aria-pressed={entry.wornAt !== null}
                    className={`inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold ${
                      entry.wornAt ? 'bg-primary-soft text-primary' : 'bg-surface-alt text-text-primary'
                    }`}
                  >
                    <CheckIcon size={16} />
                    {entry.wornAt ? 'Vestido' : 'Marcar vestido'}
                  </button>
                  <button
                    type="button"
                    onClick={() => dispatch({ type: 'removeEntry', entryId: entry.id })}
                    aria-label={`Quitar ${outfit.name} del calendario`}
                    className="flex h-11 w-11 items-center justify-center rounded-full text-danger hover:bg-danger/10"
                  >
                    <TrashIcon size={18} />
                  </button>
                </div>
              </article>
            );
          })
        )}

        <form
          className="card-surface space-y-3 p-4"
          onSubmit={(event) => {
            event.preventDefault();
            dispatch({ type: 'planOutfit', id: uuid(), outfitId, date: selected, now: new Date().toISOString() });
          }}
        >
          <Field label="Planificar un conjunto">
            <Select value={outfitId} onChange={(event) => setOutfitId(event.target.value)}>
              {state.outfits.map((outfit) => <option key={outfit.id} value={outfit.id}>{outfit.name}</option>)}
            </Select>
          </Field>
          <Button type="submit" className="w-full" disabled={alreadyPlanned} data-testid="demo-plan">
            {alreadyPlanned ? 'Ya está planificado' : 'Planificar este día'}
          </Button>
        </form>
      </section>
    </div>
  );
}
