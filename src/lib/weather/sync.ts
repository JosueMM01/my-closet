import { requestJSON } from '@/lib/api/client';
import { getDailyWeather, setDailyWeather } from './local';
import {
  dailyWeatherSchema, weatherDateIn, weatherForecastResponseSchema, weatherSearchResponseSchema,
  type DailyWeather, type WeatherCity,
} from './types';

const inFlight = new Map<string, Promise<void>>();

export function searchWeatherCities(query: string) {
  return requestJSON(`/api/weather/cities?q=${encodeURIComponent(query.trim())}`, weatherSearchResponseSchema, { cache: 'no-store' });
}

export async function refreshWeather(userId: string, city: WeatherCity, date: string): Promise<void> {
  if (await getDailyWeather(userId, city.id, date)) return;
  const key = `${userId}:${city.id}:${date}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const request = (async () => {
    const params = new URLSearchParams({ city: JSON.stringify(city), date });
    const body = await requestJSON(`/api/weather/forecast?${params}`, weatherForecastResponseSchema, { cache: 'no-store' });
    if (body.city.id !== city.id || body.daily.time[0] !== date || weatherDateIn(city.timezone) !== date) return;
    const weather: DailyWeather = dailyWeatherSchema.parse({
      city,
      localDate: date,
      fetchedAt: new Date().toISOString(),
      currentTemperature: body.current.temperature_2m,
      weatherCode: body.current.weather_code,
      minimumTemperature: body.daily.temperature_2m_min[0],
      averageTemperature: body.daily.temperature_2m_mean[0],
      maximumTemperature: body.daily.temperature_2m_max[0],
      precipitationProbability: body.daily.precipitation_probability_max[0],
    });
    await setDailyWeather(userId, weather);
  })();
  inFlight.set(key, request);
  try {
    await request;
  } finally {
    inFlight.delete(key);
  }
}
