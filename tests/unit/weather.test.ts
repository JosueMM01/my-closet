import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { getDB } from '@/lib/local/db';
import {
  clearWeatherContextOverrides,
  getDailyWeather,
  getWeatherContextOverrides,
  getWeatherSettings,
  setDailyWeather,
  setWeatherContextOverrides,
  setWeatherSettings,
} from '@/lib/weather/local';
import { weatherDateIn, weatherForecastResponseSchema, type WeatherCity } from '@/lib/weather/types';

const CITY_CDMX: WeatherCity = {
  id: 3530597,
  name: 'Ciudad de México',
  admin1: 'Ciudad de México',
  country: 'México',
  latitude: 19.42847,
  longitude: -99.12766,
  timezone: 'America/Mexico_City',
};

const CITY_MADRID: WeatherCity = {
  id: 3117735,
  name: 'Madrid',
  admin1: 'Madrid',
  country: 'España',
  latitude: 40.4165,
  longitude: -3.70256,
  timezone: 'Europe/Madrid',
};

describe('weather types and local store', () => {
  beforeEach(async () => {
    await getDB().kv.clear();
  });

  it('formatea la fecha local en la zona horaria indicada', () => {
    const utcMidnight = new Date('2026-11-12T01:30:00.000Z');
    expect(weatherDateIn('America/Mexico_City', utcMidnight)).toBe('2026-11-11');
    expect(weatherDateIn('Europe/Madrid', utcMidnight)).toBe('2026-11-12');
  });

  it('acepta probabilidad de precipitación nula desde Open-Meteo', () => {
    const parsed = weatherForecastResponseSchema.parse({
      city: CITY_CDMX,
      current: { temperature_2m: 21.4, weather_code: 2 },
      daily: {
        time: ['2026-11-12'],
        temperature_2m_min: [12.1],
        temperature_2m_mean: [17.8],
        temperature_2m_max: [24.2],
        precipitation_probability_max: [null],
      },
    });
    expect(parsed.daily.precipitation_probability_max[0]).toBeNull();
  });

  it('guarda ciudad, conserva solo los últimos 4 días y purga pronósticos al cambiar de ciudad', async () => {
    await setWeatherSettings('user-1', { city: CITY_CDMX });
    expect((await getWeatherSettings('user-1'))?.city.name).toBe('Ciudad de México');

    for (const day of ['2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12']) {
      await setDailyWeather('user-1', {
        city: CITY_CDMX,
        localDate: day,
        fetchedAt: '2026-11-12T12:00:00.000Z',
        currentTemperature: 20,
        weatherCode: 0,
        minimumTemperature: 12,
        averageTemperature: 18,
        maximumTemperature: 24,
        precipitationProbability: 10,
      });
    }

    expect(await getDailyWeather('user-1', CITY_CDMX.id, '2026-11-08')).toBeNull();
    expect(await getDailyWeather('user-1', CITY_CDMX.id, '2026-11-12')).not.toBeNull();

    await setWeatherSettings('user-1', { city: CITY_MADRID });
    expect(await getDailyWeather('user-1', CITY_CDMX.id, '2026-11-12')).toBeNull();
  });

  it('persiste y limpia overrides manuales de clima', async () => {
    expect(await getWeatherContextOverrides('user-1')).toEqual({ temperature: false, rain: false });
    await setWeatherContextOverrides('user-1', { temperature: true, rain: false });
    expect(await getWeatherContextOverrides('user-1')).toEqual({ temperature: true, rain: false });
    await clearWeatherContextOverrides('user-1');
    expect(await getWeatherContextOverrides('user-1')).toEqual({ temperature: false, rain: false });
  });
});
