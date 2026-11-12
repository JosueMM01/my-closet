'use client';

import { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSync } from '@/components/providers';
import { Button, Field, TextInput } from '@/components/ui';
import { getDailyWeather, getWeatherSettings, setWeatherSettings } from '@/lib/weather/local';
import { refreshWeather, searchWeatherCities } from '@/lib/weather/sync';
import { weatherDateIn, type DailyWeather, type WeatherCity } from '@/lib/weather/types';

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

export function WeatherCard({ userId, compact = false, onWeather }: { userId: string; compact?: boolean; onWeather?: (weather: DailyWeather | null) => void }) {
  const { online } = useSync();
  const city = useLiveQuery(async () => (await getWeatherSettings(userId))?.city ?? null, [userId]);
  const [now, setNow] = useState(() => new Date());
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const date = city ? weatherDateIn(city.timezone, now) : null;
  const cityName = city?.name;
  const key = city && date ? `${userId}:${city.id}:${date}` : null;
  const stored = useLiveQuery(
    () => city && date ? getDailyWeather(userId, city.id, date) : Promise.resolve(null),
    [key],
  );
  const weather = stored?.city.id === city?.id && stored?.localDate === date ? stored : null;

  useEffect(() => {
    const update = () => setNow(new Date());
    const timer = window.setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);

  useEffect(() => {
    if (!online || !city || !date || stored === undefined || weather) return;
    let active = true;
    void refreshWeather(userId, city, date).catch(() => { if (active) setFailedKey(key); });
    return () => { active = false; };
  }, [online, city, date, stored, weather, key, userId]);

  useEffect(() => { onWeather?.(weather ?? null); }, [onWeather, weather]);

  const offline = !online;
  const error = Boolean(key && failedKey === key);
  if (!cityName) {
    return (
      <section className="card-surface flex flex-wrap items-center justify-between gap-3 p-4" aria-label="Clima">
        <div><h2 className="font-heading text-lg">Clima</h2><p className="text-sm text-text-secondary">Configura una ciudad en Perfil.</p></div>
        <span className="font-heading text-xl">--° · --%</span>
      </section>
    );
  }

  return (
    <section className={`card-surface ${compact ? 'p-4' : 'p-5 sm:p-6'}`} aria-label={`Clima en ${cityName}`}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.15em] text-primary">Clima · {cityName}</p>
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
        <p>{weather ? `Promedio del día ${Math.round(weather.averageTemperature)}° · guardado para hoy` : offline ? 'Sin conexión y todavía no hay datos de hoy.' : error ? 'No se pudo consultar el clima. Intenta más tarde.' : 'Consultando el pronóstico…'}</p>
        {weather && <a href="https://open-meteo.com/" className="underline" rel="noreferrer" target="_blank">Open-Meteo</a>}
      </div>
    </section>
  );
}

function WeatherValue({ label, value }: { label: string; value: string }) {
  return <div><p className="text-xs text-text-muted">{label}</p><p className="mt-1 font-semibold text-text-primary">{value}</p></div>;
}

export function WeatherSettings({ userId }: { userId: string }) {
  const [query, setQuery] = useState('');
  const [cities, setCities] = useState<WeatherCity[]>([]);
  const [selected, setSelected] = useState<WeatherCity | null>(null);
  const [savedCity, setSavedCity] = useState<WeatherCity | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;
    void getWeatherSettings(userId).then(settings => {
      if (active) setSavedCity(settings?.city ?? null);
    });
    return () => { active = false; };
  }, [userId]);

  async function search(): Promise<void> {
    if (query.trim().length < 2) return;
    setLoading(true);
    setMessage(null);
    try {
      const { results } = await searchWeatherCities(query);
      setCities(results);
      setSelected(null);
      setMessage(results.length ? null : 'No se encontraron coincidencias.');
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'No se pudo buscar la ciudad.');
    } finally {
      setLoading(false);
    }
  }

  async function save(): Promise<void> {
    if (!selected) return;
    try {
      await setWeatherSettings(userId, { city: selected });
      setSavedCity(selected);
      setCities([]);
      setMessage('Ciudad guardada en este dispositivo.');
      if (navigator.onLine) void refreshWeather(userId, selected, weatherDateIn(selected.timezone)).catch(() => {});
    } catch {
      setMessage('No se pudo guardar la ciudad. Inténtalo otra vez.');
    }
  }

  return (
    <section className="card-surface space-y-4 p-5" aria-labelledby="weather-settings-title">
      <div>
        <h2 id="weather-settings-title" className="font-heading text-xl">Clima</h2>
        <p className="mt-1 text-sm text-text-secondary">Elige la ciudad del pronóstico. My Closet no solicita tu ubicación.</p>
      </div>
      <p className="text-sm text-text-secondary">Ciudad actual: <strong className="text-text-primary">{savedCity ? `${savedCity.name}, ${savedCity.country}` : 'Sin configurar'}</strong></p>
      <form className="flex items-end gap-2" onSubmit={event => { event.preventDefault(); void search(); }}>
        <div className="min-w-0 flex-1"><Field label="Buscar ciudad">
          <TextInput value={query} onChange={event => setQuery(event.target.value)} maxLength={100} autoComplete="off" placeholder="Ej. Guadalajara" />
        </Field></div>
        <Button type="submit" variant="secondary" loading={loading} disabled={query.trim().length < 2}>Buscar</Button>
      </form>
      {cities.length ? <div className="space-y-2" role="radiogroup" aria-label="Resultados de ciudades">
        {cities.map(city => {
          const active = selected?.id === city.id && selected.latitude === city.latitude;
          return <button key={`${city.id}:${city.latitude}:${city.longitude}`} type="button" role="radio" aria-checked={active} onClick={() => setSelected(city)} className={`w-full rounded-xl border p-3 text-left text-sm ${active ? 'border-primary bg-primary-soft' : 'border-border hover:bg-surface-alt'}`}>
            <span className="font-semibold">{city.name}</span><span className="text-text-secondary">{city.admin1 ? `, ${city.admin1}` : ''}, {city.country}</span>
          </button>;
        })}
        <Button type="button" onClick={() => void save()} disabled={!selected}>Usar esta ciudad</Button>
      </div> : null}
      {message ? <p role="status" className="text-sm text-text-secondary">{message}</p> : null}
    </section>
  );
}
