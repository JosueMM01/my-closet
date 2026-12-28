'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { GarmentPhoto } from '@/components/garment-photo';
import { ArrowLeftIcon, CheckIcon, SparklesIcon } from '@/components/icons';
import { useSession } from '@/components/providers';
import { Button, EmptyState, Field, Select } from '@/components/ui';
import { CATEGORY_LABELS } from '@/lib/domain/constants';
import {
  DEFAULT_RECOMMENDATION_CONTEXT,
  recommendOutfits,
  type RecommendationContext,
} from '@/lib/domain/recommendations';
import type { Garment } from '@/lib/domain/types';
import { getDB } from '@/lib/local/db';
import {
  clearRecommendationContext,
  getRecommendationContext,
  setRecommendationContext,
} from '@/lib/local/kv';
import { createOutfit } from '@/lib/local/repositories';
import { WeatherCard } from '@/components/weather';
import {
  clearWeatherContextOverrides,
  getWeatherContextOverrides,
  setWeatherContextOverrides,
} from '@/lib/weather/local';
import type { DailyWeather } from '@/lib/weather/types';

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

/* Tres tarjetas solo desde xl: con la barra lateral, a 1024px quedan demasiado estrechas. */
const RESULTS_GRID =
  'grid gap-4 lg:grid-cols-3 tablet:grid-cols-2 desktop:grid-cols-2 desktop:xl:grid-cols-3';

/*
  Misma proporción en todas las tarjetas para que los títulos queden alineados,
  sea cual sea el número de prendas; con 1, 2 o 3 no quedan huecos.
*/
const PHOTO_AREA = [
  'tablet:aspect-square tablet:min-h-0 tablet:auto-rows-[minmax(0,1fr)] tablet:[contain:size]',
  'tablet:[&>*:only-child]:col-span-2 tablet:[&>*:only-child]:row-span-2',
  'tablet:[&>*:first-child:nth-last-child(2)]:row-span-2 tablet:[&>*:nth-child(2):last-child]:row-span-2',
  'tablet:[&>*:first-child:nth-last-child(3)]:row-span-2',
].join(' ');

function signature(ids: readonly (string | null)[]): string {
  return ids.filter((id): id is string => id !== null).sort().join('|');
}

export default function OutfitSuggestionsPage() {
  const { profile } = useSession();
  const [variationSeed, setVariationSeed] = useState(0);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [weather, setWeather] = useState<DailyWeather | null>(null);

  const data = useLiveQuery(
    async () => {
      if (!profile) return null;
      const db = getDB();
      const [garments, outfits, calendarEntries, context, overrides] = await Promise.all([
        db.garments.where('userId').equals(profile.userId).toArray(),
        db.outfits.where('userId').equals(profile.userId).toArray(),
        db.calendarEntries.where('userId').equals(profile.userId).toArray(),
        getRecommendationContext(profile.userId),
        getWeatherContextOverrides(profile.userId),
      ]);
      return { garments, outfits, calendarEntries, context, overrides };
    },
    [profile?.userId],
  );

  const storedContext = data?.context ?? DEFAULT_RECOMMENDATION_CONTEXT;
  const weatherTemperature: RecommendationContext['temperature'] | null = weather
    ? weather.averageTemperature < 15 ? 'cold' : weather.averageTemperature >= 24 ? 'warm' : 'mild'
    : null;
  const context = useMemo<RecommendationContext>(() => ({
    ...storedContext,
    temperature: data?.overrides.temperature || !weatherTemperature ? storedContext.temperature : weatherTemperature,
    rain: data?.overrides.rain || !weather ? storedContext.rain : weather.precipitationProbability >= 30,
  }), [data?.overrides.rain, data?.overrides.temperature, storedContext, weather, weatherTemperature]);
  const suggestions = useMemo(() => {
    if (!profile || !data) return [];
    return recommendOutfits({
      userId: profile.userId,
      context,
      garments: data.garments,
      outfits: data.outfits,
      calendarEntries: data.calendarEntries,
      variationSeed,
    });
  }, [context, data, profile, variationSeed]);
  const garmentById = useMemo(
    () => new Map((data?.garments ?? []).map((garment) => [garment.id, garment])),
    [data?.garments],
  );
  const savedSignatures = useMemo(
    () => new Set(
      (data?.outfits ?? [])
        .filter((outfit) => !outfit.deletedAt)
        .map((outfit) => signature(outfit.slots.map((slot) => slot.garmentId))),
    ),
    [data?.outfits],
  );

  if (!profile) return null;

  function updateContext(patch: Partial<RecommendationContext>): void {
    if (!profile) return;
    const { userId } = profile;
    const db = getDB();
    setError(null);
    setVariationSeed(0);
    void db.transaction('rw', db.kv, async () => {
      const [manual, overrides] = await Promise.all([getRecommendationContext(userId), getWeatherContextOverrides(userId)]);
      await Promise.all([
        setRecommendationContext(userId, { ...(manual ?? DEFAULT_RECOMMENDATION_CONTEXT), ...patch }),
        setWeatherContextOverrides(userId, {
          temperature: overrides.temperature || 'temperature' in patch,
          rain: overrides.rain || 'rain' in patch,
        }),
      ]);
    }).catch(() => {
      setError('No se pudo guardar el contexto en este dispositivo.');
    });
  }

  function resetContext(): void {
    if (!profile) return;
    const db = getDB();
    const { userId } = profile;
    setError(null);
    setVariationSeed(0);
    void db.transaction('rw', db.kv, async () => {
      await Promise.all([clearRecommendationContext(userId), clearWeatherContextOverrides(userId)]);
    }).catch(() => {
      setError('No se pudo restablecer el contexto.');
    });
  }

  async function saveSuggestion(key: string): Promise<void> {
    const suggestion = suggestions.find((candidate) => candidate.key === key);
    if (!suggestion || savedSignatures.has(key)) return;
    setSavingKey(key);
    setError(null);
    try {
      await createOutfit(profile!.userId, {
        name: `Sugerencia ${OCCASION_LABELS[context.occasion].toLocaleLowerCase('es')}`,
        notes: 'Creado desde sugerencias locales',
        slots: suggestion.slots,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'No se pudo guardar el conjunto.');
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex items-start gap-3">
        <Link
          href="/outfits"
          aria-label="Volver a conjuntos"
          className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-text-secondary hover:bg-surface-alt"
        >
          <ArrowLeftIcon size={20} />
        </Link>
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-[0.18em] text-primary">Inspiración local</p>
          <h1 className="font-heading text-3xl font-semibold tracking-tight">Ideas para vestirte</h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-text-secondary">
            Estas sugerencias se crean únicamente en este dispositivo con tu armario e historial local.
            No analizan fotos ni necesitan conexión.
          </p>
        </div>
      </header>

      {/* En el teléfono el contenedor solo conserva la separación vertical. */}
      <div className="space-y-6 desktop:grid desktop:grid-cols-[minmax(0,1fr)_20rem] desktop:gap-6 desktop:space-y-0">
      <section className="card-surface p-4 sm:p-6" aria-labelledby="context-title">
        <div className="mb-4 flex items-center justify-between gap-4">
          <div>
            <h2 id="context-title" className="font-heading text-xl">¿Qué necesitas hoy?</h2>
            <p className="mt-1 text-xs text-text-muted">El contexto queda guardado solo en este dispositivo.</p>
          </div>
          <button type="button" onClick={resetContext} className="text-sm font-semibold text-primary hover:underline">
            Restablecer
          </button>
        </div>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4 desktop:grid-cols-2 desktop:2xl:grid-cols-4">
          <Field label="Ocasión">
            <Select
              value={context.occasion}
              onChange={(event) => updateContext({ occasion: event.target.value as RecommendationContext['occasion'] })}
            >
              {Object.entries(OCCASION_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          <Field label="Temperatura">
            <Select
              value={context.temperature}
              onChange={(event) => updateContext({ temperature: event.target.value as RecommendationContext['temperature'] })}
            >
              {Object.entries(TEMPERATURE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          <Field label="Estilo">
            <Select
              value={context.style}
              onChange={(event) => updateContext({ style: event.target.value as RecommendationContext['style'] })}
            >
              {Object.entries(STYLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </Select>
          </Field>
          <Field label="Clima">
            <button
              type="button"
              aria-pressed={context.rain}
              onClick={() => updateContext({ rain: !context.rain })}
              className={`flex h-11 w-full items-center justify-center rounded-xl border px-4 text-sm font-semibold transition-colors ${
                context.rain
                  ? 'border-primary bg-primary-soft text-primary'
                  : 'border-border bg-surface text-text-secondary hover:bg-surface-alt'
              }`}
            >
              {context.rain ? 'Puede llover' : 'Sin lluvia'}
            </button>
          </Field>
        </div>
      </section>

      <WeatherCard userId={profile.userId} compact onWeather={setWeather} />
      </div>

      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}

      {data === undefined ? (
        <div className={RESULTS_GRID} aria-label="Preparando sugerencias">
          {Array.from({ length: 3 }).map((_, index) => <div key={index} className="card-surface h-96 animate-pulse" />)}
        </div>
      ) : suggestions.length === 0 ? (
        <EmptyState
          icon={<SparklesIcon size={28} />}
          title="Faltan prendas para una combinación completa"
          description="Necesitas calzado y, además, un vestido o una parte de arriba con una parte de abajo."
          action={<Link href="/wardrobe" className="font-semibold text-primary hover:underline">Revisar mi armario</Link>}
        />
      ) : (
        <section aria-labelledby="suggestions-title">
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <div>
              <h2 id="suggestions-title" className="font-heading text-2xl">Tus combinaciones</h2>
              <p className="mt-1 text-sm text-text-secondary">Elige una para guardarla; nada se guarda automáticamente.</p>
            </div>
            <Button
              type="button"
              variant="secondary"
              onClick={() => setVariationSeed((current) => current + 1)}
              data-testid="other-suggestions"
            >
              <SparklesIcon size={17} />
              Otras opciones
            </Button>
          </div>

          <div className={RESULTS_GRID}>
            {suggestions.map((suggestion, index) => {
              const suggestionGarments = suggestion.slots
                .map((slot) => garmentById.get(slot.garmentId ?? ''))
                .filter((garment): garment is Garment => garment !== undefined);
              const saved = savedSignatures.has(suggestion.key);
              return (
                <article key={suggestion.key} className="card-surface flex min-w-0 flex-col overflow-hidden" data-testid="suggestion-card">
                  <div className={`grid min-h-56 grid-cols-2 gap-2 bg-surface-alt p-3 ${PHOTO_AREA}`}>
                    {suggestionGarments.map((garment) => (
                      <div key={garment.id} className="relative min-h-24 overflow-hidden rounded-2xl bg-surface tablet:min-h-0">
                        <GarmentPhoto
                          imageId={garment.photoId}
                          alt={garment.name ?? CATEGORY_LABELS[garment.category] ?? 'Prenda'}
                          className="h-full w-full object-contain p-2 tablet:absolute tablet:inset-0 tablet:pb-8"
                          rounded="rounded-2xl"
                          iconSize={26}
                        />
                        <span className="absolute bottom-1.5 left-1.5 rounded-full bg-surface/90 px-2 py-1 text-[10px] font-semibold text-text-secondary backdrop-blur tablet:max-w-[calc(100%-0.75rem)] tablet:truncate">
                          {CATEGORY_LABELS[garment.category] ?? garment.category}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-1 flex-col p-5">
                    <p className="text-xs font-semibold uppercase tracking-[0.16em] text-text-muted">Opción {index + 1}</p>
                    <h3 className="mt-1 font-heading text-xl">{OCCASION_LABELS[context.occasion]}</h3>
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
                      className="mt-5 w-full"
                      variant={saved ? 'secondary' : 'primary'}
                      disabled={saved}
                      loading={savingKey === suggestion.key}
                      onClick={() => void saveSuggestion(suggestion.key)}
                      data-testid="save-suggestion"
                    >
                      {saved ? <><CheckIcon size={17} /> Guardado</> : 'Guardar conjunto'}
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
