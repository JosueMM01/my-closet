import type { ReactNode } from 'react';
import type { DailyWeather } from '@/lib/weather/types';

function weatherLabel(code: number): string {
  if (code === 0) return 'Despejado';
  if (code <= 3) return 'Parcialmente nublado';
  if (code <= 48) return 'Niebla';
  if (code <= 67) return 'Lluvia';
  if (code <= 77) return 'Nieve';
  if (code <= 82) return 'Chubascos';
  if (code <= 86) return 'Nieve';
  return 'Tormenta';
}

/** Presentación pura del clima: no lee almacenamiento ni consulta la red. */
export function WeatherPanel({
  weather,
  eyebrow,
  label,
  footnote,
  compact = false,
}: {
  weather: DailyWeather | null;
  eyebrow: string;
  label: string;
  footnote: ReactNode;
  compact?: boolean;
}) {
  return (
    <section className={`card-surface ${compact ? 'p-4' : 'p-5 sm:p-6'}`} aria-label={label}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.15em] text-primary">{eyebrow}</p>
          {weather ? <p className="mt-1 text-sm text-text-secondary">{weatherLabel(weather.weatherCode)}</p> : null}
        </div>
        <div className="text-right">
          <p className="font-heading text-3xl">{weather ? `${Math.round(weather.currentTemperature)}°` : '--°'}</p>
          <p className="text-xs text-text-muted">actual</p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2 border-t border-border/60 pt-3 text-center">
        <WeatherValue label="Mínima" value={weather ? `${Math.round(weather.minimumTemperature)}°` : '--°'} />
        <WeatherValue label="Máxima" value={weather ? `${Math.round(weather.maximumTemperature)}°` : '--°'} />
        <WeatherValue label="Lluvia" value={weather ? `${Math.round(weather.precipitationProbability)}%` : '--%'} />
      </div>
      <div className="mt-3 flex flex-wrap justify-between gap-2 text-xs text-text-secondary">
        <p>{footnote}</p>
      </div>
    </section>
  );
}

function WeatherValue({ label, value }: { label: string; value: string }) {
  return <div><p className="text-xs text-text-muted">{label}</p><p className="mt-1 font-semibold text-text-primary">{value}</p></div>;
}
