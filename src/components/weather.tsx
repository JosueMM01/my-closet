'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Field, TextInput } from '@/components/ui';
import { getDailyWeather, getWeatherSettings, setDailyWeather, setWeatherSettings } from '@/lib/weather/local';
import {
  dailyWeatherSchema,
  weatherSearchResponseSchema,
  type DailyWeather,
  type WeatherCity,
} from '@/lib/weather/types';

const LOADING_WEATHER: DailyWeather | null = null;
const inFlight = new Map<string, Promise<DailyWeather>>();

function localDateIn(timeZone: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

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

export async function refreshWeather(userId: string, city: WeatherCity, force = false): Promise<DailyWeather> {
  const date = localDateIn(city.timezone);
  const existing = await getDailyWeather(userId, city.id, date);
  if (existing && !force) return existing;
  const key = `${userId}:${city.id}:${date}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const request = (async () => {
    const params = new URLSearchParams({ city: JSON.stringify(city) });
    const response = await fetch(`/api/weather/forecast?${params}`, { cache: 'no-store' });
    if (!response.ok) throw new Error('No se pudo actualizar el pronóstico.');
    const body = await response.json();
    const result = dailyWeatherSchema.safeParse({
      city,
      localDate: date,
      fetchedAt: new Date().toISOString(),
      currentTemperature: body.current.temperature_2m,
      weatherCode: body.current.weather_code,
      minimumTemperature: body.daily.temperature_2m_min?.[0],
      averageTemperature: body.daily.temperature_2m_mean?.[0],
      maximumTemperature: body.daily.temperature_2m_max?.[0],
      precipitationProbability: body.daily.precipitation_probability_max?.[0],
    });
    if (!result.success) throw new Error('El pronóstico recibido no es válido.');
    await setDailyWeather(userId, result.data);
    return result.data;
  })();
  inFlight.set(key, request);
  try {
    return await request;
  } finally {
    inFlight.delete(key);
  }
}

export function WeatherCard({ userId, compact = false, onWeather }: { userId: string; compact?: boolean; onWeather?: (weather: DailyWeather | null) => void }) {
  const [weather, setWeather] = useState<DailyWeather | null>(LOADING_WEATHER);
  const [cityName, setCityName] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    const settings = await getWeatherSettings(userId);
    if (!settings) {
      setWeather(null);
      setCityName(null);
      setError(false);
      return;
    }
    const date = localDateIn(settings.city.timezone);
    const cached = await getDailyWeather(userId, settings.city.id, date);
    setWeather(cached);
    setCityName(settings.city.name);
    setOffline(!navigator.onLine);
    setError(false);
    if (!cached && !navigator.onLine) return;
    if (cached || !navigator.onLine) return;
    try {
      setWeather(await refreshWeather(userId, settings.city));
    } catch {
      setError(true);
    }
  }, [userId]);

  useEffect(() => {
    queueMicrotask(() => { void load(); });
    const onOnline = () => { setOffline(false); void load(); };
    const onOffline = () => setOffline(true);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [load]);

  useEffect(() => { onWeather?.(weather); }, [onWeather, weather]);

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
      <p className="mt-3 text-xs text-text-muted">
        {weather ? `Promedio del día ${Math.round(weather.averageTemperature)}° · guardado para hoy` : offline ? 'Sin conexión y todavía no hay datos de hoy.' : error ? 'No se pudo consultar el clima. Intenta más tarde.' : 'Consultando el pronóstico…'}
      </p>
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
      const response = await fetch(`/api/weather/cities?q=${encodeURIComponent(query.trim())}`, { cache: 'no-store' });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? 'No se encontraron ciudades.');
      const parsed = weatherSearchResponseSchema.safeParse(body);
      if (!parsed.success) throw new Error('Respuesta de ciudades inválida.');
      setCities(parsed.data.results);
      setSelected(null);
      setMessage(parsed.data.results.length ? null : 'No se encontraron coincidencias.');
    } catch (caught) {
      setMessage(caught instanceof Error ? caught.message : 'No se pudo buscar la ciudad.');
    } finally {
      setLoading(false);
    }
  }

  async function save(): Promise<void> {
    if (!selected) return;
    await setWeatherSettings(userId, { city: selected });
    setSavedCity(selected);
    setCities([]);
    setMessage('Ciudad guardada en este dispositivo.');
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
