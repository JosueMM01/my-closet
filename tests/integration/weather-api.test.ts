/**
 * Rutas de clima frente a respuestas con la forma documentada de Open-Meteo.
 * `fetch` está simulado: estas pruebas no hacen llamadas reales.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  weatherDateIn,
  weatherForecastResponseSchema,
  weatherSearchResponseSchema,
  type WeatherCity,
} from '@/lib/weather/types';

const session = vi.hoisted(() => ({
  user: null as { userId: string; email: string } | null,
}));

vi.mock('@/server/auth/session', () => ({
  getSessionUser: async () => session.user,
  AuthGuardError: class AuthGuardError extends Error {},
}));
vi.mock('@/server/auth/rate-limit', () => ({ guardRateLimit: async () => null }));

import { GET as getCities } from '@/app/api/weather/cities/route';
import { GET as getForecast } from '@/app/api/weather/forecast/route';

const USER = { userId: 'user-privado-123', email: 'persona.privada@example.test' };

const CITY: WeatherCity = {
  id: 3530597,
  name: 'Ciudad de México',
  admin1: 'Ciudad de México',
  country: 'México',
  latitude: 19.42847,
  longitude: -99.12766,
  timezone: 'America/Mexico_City',
};

/** Resultado de geocodificación con todos los campos que documenta el proveedor. */
const PROVIDER_CITY = {
  ...CITY,
  elevation: 2240,
  feature_code: 'PPLC',
  country_code: 'MX',
  admin1_id: 3527646,
  admin2_id: 3530589,
  admin3_id: 8581816,
  admin4_id: 8581817,
  admin2: 'Cuauhtémoc',
  admin3: 'Centro',
  admin4: 'Centro Histórico',
  population: 12294193,
  postcodes: ['06000', '06010'],
  country_id: 3996063,
};

/** El proveedor omite los campos vacíos, por ejemplo `admin1` y `postcodes`. */
const PROVIDER_CITY_WITHOUT_ADMIN = {
  id: 1880252,
  name: 'Singapur',
  latitude: 1.28967,
  longitude: 103.85007,
  elevation: 23,
  feature_code: 'PPLC',
  country_code: 'SG',
  timezone: 'Asia/Singapore',
  population: 5638700,
  country_id: 1880251,
  country: 'Singapur',
};

function providerForecast(date: string) {
  return {
    latitude: 19.375,
    longitude: -99.125,
    generationtime_ms: 0.08,
    utc_offset_seconds: -21600,
    timezone: CITY.timezone,
    timezone_abbreviation: 'GMT-6',
    elevation: 2241,
    current_units: { time: 'iso8601', interval: 'seconds', temperature_2m: '°C', weather_code: 'wmo code' },
    current: { time: `${date}T12:00`, interval: 900, temperature_2m: 21.4, weather_code: 3 },
    daily_units: {
      time: 'iso8601',
      temperature_2m_min: '°C',
      temperature_2m_mean: '°C',
      temperature_2m_max: '°C',
      precipitation_probability_max: '%',
    },
    daily: {
      time: [date],
      temperature_2m_min: [12.1],
      temperature_2m_mean: [17.6],
      temperature_2m_max: [24.3],
      precipitation_probability_max: [null],
    },
  };
}

const providerFetch = vi.fn<typeof fetch>();

function providerReturns(body: unknown, status = 200) {
  providerFetch.mockResolvedValueOnce(Response.json(body, { status }));
}

/** Petición del navegador con datos de sesión que no deben llegar al proveedor. */
function request(path: string) {
  return new Request(`http://localhost${path}`, {
    headers: { cookie: 'session=secreto', 'x-forwarded-for': '203.0.113.7' },
  });
}

const searchCities = (query = 'mexico') =>
  getCities(request(`/api/weather/cities?q=${encodeURIComponent(query)}`));

function forecast(date: string) {
  const params = new URLSearchParams({ city: JSON.stringify(CITY), date });
  return getForecast(request(`/api/weather/forecast?${params}`));
}

/** Comprueba la llamada saliente completa: URL y opciones. */
function expectProviderRequest(origin: string, params: Record<string, string>) {
  expect(providerFetch).toHaveBeenCalledTimes(1);
  const [input, init] = providerFetch.mock.calls[0]!;
  const url = new URL(String(input));
  expect(url.origin + url.pathname).toBe(origin);
  expect(Object.fromEntries(url.searchParams)).toEqual(params);
  expect(Object.keys(init ?? {}).sort()).toEqual(['next', 'signal']);
}

beforeEach(() => {
  session.user = USER;
  providerFetch.mockReset();
  vi.stubGlobal('fetch', providerFetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('búsqueda de ciudades', () => {
  it('acepta los campos del proveedor y devuelve solo los de la ciudad', async () => {
    providerReturns({ results: [PROVIDER_CITY, PROVIDER_CITY_WITHOUT_ADMIN], generationtime_ms: 0.9 });

    const response = await searchCities();

    expect(response.status).toBe(200);
    const body: unknown = await response.json();
    expect(body).toEqual({
      results: [
        CITY,
        {
          id: 1880252,
          name: 'Singapur',
          country: 'Singapur',
          latitude: 1.28967,
          longitude: 103.85007,
          timezone: 'Asia/Singapore',
        },
      ],
    });
    expect(weatherSearchResponseSchema.safeParse(body).success).toBe(true);
    expectProviderRequest('https://geocoding-api.open-meteo.com/v1/search', {
      name: 'mexico',
      count: '8',
      language: 'es',
      format: 'json',
    });
  });

  it('devuelve una lista vacía cuando el proveedor omite `results`', async () => {
    providerReturns({ generationtime_ms: 0.4 });

    const response = await searchCities('zzzz');

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ results: [] });
  });

  it('descarta un resultado inválido sin perder los válidos', async () => {
    providerReturns({ results: [{ ...PROVIDER_CITY, id: 1, timezone: 'No/Existe' }, PROVIDER_CITY] });

    const response = await searchCities();

    expect(await response.json()).toEqual({ results: [CITY] });
  });

  it('responde 502 ante un error del proveedor', async () => {
    providerReturns({ error: true, reason: 'Parameter count must be between 1 and 100.' }, 400);

    expect((await searchCities()).status).toBe(502);
  });

  it('exige sesión y no llama al proveedor sin ella', async () => {
    session.user = null;

    expect((await searchCities()).status).toBe(401);
    expect(providerFetch).not.toHaveBeenCalled();
  });
});

describe('pronóstico', () => {
  const today = () => weatherDateIn(CITY.timezone);

  it('acepta la respuesta completa del proveedor y el cliente puede leerla', async () => {
    const date = today();
    providerReturns(providerForecast(date));

    const response = await forecast(date);

    expect(response.status).toBe(200);
    const body = weatherForecastResponseSchema.parse(await response.json());
    expect(body.city).toEqual(CITY);
    expect(body.current.temperature_2m).toBe(21.4);
    expect(body.daily.precipitation_probability_max).toEqual([null]);
    expectProviderRequest('https://api.open-meteo.com/v1/forecast', {
      latitude: String(CITY.latitude),
      longitude: String(CITY.longitude),
      timezone: CITY.timezone,
      start_date: date,
      end_date: date,
      current: 'temperature_2m,weather_code',
      daily: 'temperature_2m_min,temperature_2m_mean,temperature_2m_max,precipitation_probability_max',
    });
  });

  it('responde 502 ante un error del proveedor', async () => {
    providerReturns({ error: true, reason: 'Invalid timezone' }, 400);

    expect((await forecast(today())).status).toBe(502);
  });

  it('exige sesión y no llama al proveedor sin ella', async () => {
    session.user = null;

    expect((await forecast(today())).status).toBe(401);
    expect(providerFetch).not.toHaveBeenCalled();
  });
});
