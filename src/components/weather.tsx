'use client';

import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useSync } from '@/components/providers';
import { Field, TextInput } from '@/components/ui';
import { getDailyWeather, getWeatherSettings, setWeatherSettings } from '@/lib/weather/local';
import { getCachedWeatherCities, refreshWeather, searchWeatherCities } from '@/lib/weather/sync';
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
  const [savedCity, setSavedCity] = useState<WeatherCity | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const searchRequest = useRef<AbortController | null>(null);
  const searchSequence = useRef(0);
  const { online } = useSync();

  useEffect(() => {
    let active = true;
    void getWeatherSettings(userId).then(settings => {
      if (active) setSavedCity(settings?.city ?? null);
    });
    return () => { active = false; };
  }, [userId]);

  useEffect(() => {
    searchSequence.current += 1;
    const sequence = searchSequence.current;
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchRequest.current?.abort();
    const normalizedQuery = query.trim();
    if (normalizedQuery.length < 3) {
      queueMicrotask(() => { if (sequence === searchSequence.current) setLoading(false); });
      return;
    }

    const cached = getCachedWeatherCities(normalizedQuery);
    if (cached) {
      queueMicrotask(() => {
        if (sequence !== searchSequence.current) return;
        setCities(cached);
        setMessage(cached.length ? null : 'No se encontraron coincidencias.');
        setLoading(false);
      });
      return;
    }
    if (!online || !navigator.onLine) {
      queueMicrotask(() => {
        if (sequence !== searchSequence.current) return;
        setMessage('Sin conexión. Puedes elegir una ciudad buscada recientemente.');
        setLoading(false);
      });
      return;
    }

    searchTimer.current = setTimeout(() => {
      setLoading(true);
      const controller = new AbortController();
      searchRequest.current = controller;
      void searchWeatherCities(normalizedQuery, controller.signal).then(({ results }) => {
        if (sequence !== searchSequence.current || controller.signal.aborted) return;
        setCities(results);
        setMessage(results.length ? null : 'No se encontraron coincidencias.');
      }).catch((caught: unknown) => {
        if (sequence !== searchSequence.current || controller.signal.aborted) return;
        setMessage(caught instanceof Error ? caught.message : 'No se pudo buscar la ciudad.');
      }).finally(() => {
        if (sequence === searchSequence.current && !controller.signal.aborted) setLoading(false);
      });
    }, 350);

    return () => {
      searchSequence.current += 1;
      if (searchTimer.current) clearTimeout(searchTimer.current);
      searchRequest.current?.abort();
    };
  }, [online, query]);

  function handleSearchKeyDown(event: React.KeyboardEvent<HTMLInputElement>): void {
    if (event.key === 'ArrowDown' && cities.length > 0) {
      event.preventDefault();
      setActiveIndex(index => (index + 1) % cities.length);
    } else if (event.key === 'ArrowUp' && cities.length > 0) {
      event.preventDefault();
      setActiveIndex(index => index <= 0 ? cities.length - 1 : index - 1);
    } else if (event.key === 'Home' && cities.length > 0) {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === 'End' && cities.length > 0) {
      event.preventDefault();
      setActiveIndex(cities.length - 1);
    } else if (event.key === 'Enter' && cities.length > 0) {
      event.preventDefault();
      const city = cities[activeIndex] ?? cities[0];
      if (city) void chooseCity(city);
    } else if (event.key === 'Escape') {
      searchSequence.current += 1;
      if (searchTimer.current) clearTimeout(searchTimer.current);
      searchRequest.current?.abort();
      setCities([]);
      setActiveIndex(-1);
      setLoading(false);
    }
  }

  async function chooseCity(city: WeatherCity): Promise<void> {
    searchRequest.current?.abort();
    if (searchTimer.current) clearTimeout(searchTimer.current);
    setLoading(false);
    await saveCity(city);
  }

  async function saveCity(city: WeatherCity): Promise<void> {
    try {
      await setWeatherSettings(userId, { city });
      setSavedCity(city);
      setCities([]);
      setQuery('');
      setMessage('Ciudad guardada en este dispositivo.');
      if (online && navigator.onLine) void refreshWeather(userId, city, weatherDateIn(city.timezone)).catch(() => {});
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
      <Field label="Buscar ciudad" hint="Escribe al menos tres caracteres. Selecciona una sugerencia para guardarla.">
        <TextInput
          value={query}
          onChange={event => {
            setQuery(event.target.value);
            setCities([]);
            setActiveIndex(-1);
            setMessage(null);
            setLoading(false);
          }}
          onKeyDown={handleSearchKeyDown}
          maxLength={100}
          autoComplete="off"
          placeholder="Ej. Guadalajara"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={cities.length > 0}
          aria-controls="weather-city-options"
          aria-activedescendant={activeIndex >= 0 ? `weather-city-${activeIndex}` : undefined}
          aria-describedby="weather-city-status"
        />
      </Field>
      {loading ? <p role="status" className="text-sm text-text-secondary">Buscando ciudades…</p> : null}
      {cities.length ? <div id="weather-city-options" className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-border p-1" role="listbox" aria-label="Ciudades disponibles">
        {cities.map((city, index) => <div
          key={`${city.id}:${city.latitude}:${city.longitude}`}
          id={`weather-city-${index}`}
          role="option"
          aria-selected={activeIndex === index}
          onMouseDown={event => event.preventDefault()}
          onMouseEnter={() => setActiveIndex(index)}
          onClick={() => void chooseCity(city)}
          className={`cursor-pointer rounded-lg px-3 py-2.5 text-sm ${activeIndex === index ? 'bg-primary-soft text-primary' : 'hover:bg-surface-alt'}`}
        >
          <span className="font-semibold">{city.name}</span><span className="text-text-secondary">{city.admin1 ? `, ${city.admin1}` : ''}, {city.country}</span>
        </div>)}
      </div> : null}
      <p id="weather-city-status" role="status" aria-live="polite" className="text-sm text-text-secondary">{message}</p>
      <p className="text-xs text-text-muted">Pronóstico de <a href="https://open-meteo.com/" className="underline" rel="noreferrer" target="_blank">Open-Meteo</a>.</p>
    </section>
  );
}
