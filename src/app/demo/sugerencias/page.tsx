'use client';

import { useState } from 'react';
import { DemoOutfitPhotos, slotGarments } from '@/components/demo/demo-outfit-photos';
import { CheckIcon, SparklesIcon } from '@/components/icons';
import { Button, EmptyState, Field, Select } from '@/components/ui';
import { WeatherPanel } from '@/components/weather-panel';
import { createDemoWeather, DEMO_USER_ID, demoRecommendationContext } from '@/lib/demo/data';
import { slotSignature } from '@/lib/demo/reducer';
import { useDemo } from '@/lib/demo/store';
import { uuid } from '@/lib/domain/ids';
import { recommendOutfits, type RecommendationContext } from '@/lib/domain/recommendations';

const OCCASION_LABELS: Record<RecommendationContext['occasion'], string> = {
  casual: 'Casual',
  work: 'Trabajo',
  formal: 'Formal',
  active: 'Actividad',
};
const TEMPERATURE_LABELS: Record<RecommendationContext['temperature'], string> = {
  cold: 'Frío',
  mild: 'Templado',
  warm: 'Cálido',
};
const STYLE_LABELS: Record<RecommendationContext['style'], string> = {
  classic: 'Clásico',
  minimal: 'Minimalista',
  colorful: 'Colorido',
};

export default function DemoSuggestionsPage() {
  const { state, dispatch } = useDemo();
  const weather = createDemoWeather(state.today);
  const [context, setContext] = useState(() => demoRecommendationContext(weather));
  const [variationSeed, setVariationSeed] = useState(0);

  const suggestions = recommendOutfits({
    userId: DEMO_USER_ID,
    context,
    garments: state.garments,
    outfits: state.outfits,
    calendarEntries: state.calendarEntries,
    variationSeed,
  });
  const saved = new Set(state.outfits.map((outfit) => slotSignature(outfit.slots)));

  function update(patch: Partial<RecommendationContext>): void {
    setContext((current) => ({ ...current, ...patch }));
    setVariationSeed(0);
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-4xl font-semibold tracking-tight">Sugerencias</h1>
        <p className="mt-2 max-w-2xl text-sm text-text-secondary">
          Combinaciones calculadas en tu navegador con el armario de ejemplo.
        </p>
      </header>

      <div className="grid gap-4 desktop:grid-cols-[minmax(0,1fr)_20rem] desktop:items-start">
        <section aria-label="Contexto" className="card-surface grid gap-4 p-4 sm:grid-cols-2 sm:p-6">
          <Field label="Ocasión">
            <Select value={context.occasion} onChange={(event) => update({ occasion: event.target.value as RecommendationContext['occasion'] })}>
              {Object.entries(OCCASION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          <Field label="Estilo">
            <Select value={context.style} onChange={(event) => update({ style: event.target.value as RecommendationContext['style'] })}>
              {Object.entries(STYLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          <Field label="Temperatura">
            <Select value={context.temperature} onChange={(event) => update({ temperature: event.target.value as RecommendationContext['temperature'] })}>
              {Object.entries(TEMPERATURE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          <Field label="Lluvia">
            <Button type="button" variant="secondary" className="w-full" aria-pressed={context.rain} onClick={() => update({ rain: !context.rain })}>
              {context.rain ? 'Puede llover' : 'Sin lluvia'}
            </Button>
          </Field>
        </section>
        <WeatherPanel
          weather={weather}
          compact
          eyebrow="Clima de ejemplo"
          label="Clima de ejemplo"
          footnote={`Promedio del día ${weather.averageTemperature}° · datos inventados, no es un pronóstico real`}
        />
      </div>

      {suggestions.length === 0 ? (
        <EmptyState icon={<SparklesIcon size={28} />} title="No hay combinaciones para este contexto" />
      ) : (
        <section aria-labelledby="demo-suggestions-title">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 id="demo-suggestions-title" className="font-heading text-2xl">Combinaciones</h2>
            <Button type="button" variant="secondary" onClick={() => setVariationSeed((current) => current + 1)}>
              <SparklesIcon size={17} />
              Otras opciones
            </Button>
          </div>
          <div className="grid gap-4 md:grid-cols-2 desktop:grid-cols-3">
            {suggestions.map((suggestion, index) => {
              const isSaved = saved.has(suggestion.key);
              return (
                <article key={suggestion.key} data-testid="demo-suggestion-card" className="card-surface flex flex-col overflow-hidden">
                  <DemoOutfitPhotos garments={slotGarments(suggestion.slots, state.garments)} />
                  <div className="flex flex-1 flex-col p-5">
                    <h3 className="font-heading text-xl">Opción {index + 1}</h3>
                    <ul className="mt-3 flex-1 space-y-2 text-sm text-text-secondary">
                      {suggestion.reasons.map((reason) => (
                        <li key={reason} className="flex gap-2">
                          <CheckIcon size={16} className="mt-0.5 shrink-0 text-success" />
                          <span className="first-letter:uppercase">{reason}</span>
                        </li>
                      ))}
                    </ul>
                    <Button
                      type="button"
                      className="mt-4 w-full"
                      disabled={isSaved}
                      data-testid="demo-save-suggestion"
                      onClick={() =>
                        dispatch({
                          type: 'saveOutfit',
                          id: uuid(),
                          name: `Sugerencia ${OCCASION_LABELS[context.occasion].toLocaleLowerCase('es')}`,
                          slots: suggestion.slots,
                          now: new Date().toISOString(),
                        })
                      }
                    >
                      {isSaved ? 'Guardado en conjuntos' : 'Guardar conjunto'}
                    </Button>
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}
