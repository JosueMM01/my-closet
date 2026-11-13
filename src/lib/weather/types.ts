import { z } from 'zod';

export function weatherDateIn(timeZone: string, now = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(now);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((item) => item.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export const weatherCitySchema = z.object({
  id: z.number().int(),
  name: z.string().min(1).max(100),
  admin1: z.string().max(100).optional(),
  country: z.string().min(1).max(100),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  timezone: z.string().min(1).max(100).refine((value) => {
    try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; }
    catch { return false; }
  }),
}).strict();

export const weatherSettingsSchema = z.object({ city: weatherCitySchema }).strict();

export const dailyWeatherSchema = z.object({
  city: weatherCitySchema,
  localDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  fetchedAt: z.string().datetime(),
  currentTemperature: z.number().finite(),
  weatherCode: z.number().int().min(0).max(99),
  minimumTemperature: z.number().finite(),
  averageTemperature: z.number().finite(),
  maximumTemperature: z.number().finite(),
  precipitationProbability: z.number().min(0).max(100),
}).strict();

export type WeatherCity = z.infer<typeof weatherCitySchema>;
export type WeatherSettings = z.infer<typeof weatherSettingsSchema>;
export type DailyWeather = z.infer<typeof dailyWeatherSchema>;

export const weatherSearchResponseSchema = z.object({
  results: z.array(weatherCitySchema).max(8),
}).strict();

export const weatherForecastResponseSchema = z.object({
  city: weatherCitySchema,
  current: z.object({ temperature_2m: z.number(), weather_code: z.number().int() }).passthrough(),
  daily: z.object({
    time: z.array(z.string()).min(1),
    temperature_2m_min: z.array(z.number()).min(1),
    temperature_2m_mean: z.array(z.number()).min(1),
    temperature_2m_max: z.array(z.number()).min(1),
    precipitation_probability_max: z.array(z.number().nullable()).min(1),
  }).passthrough(),
}).strict();
