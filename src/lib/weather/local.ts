import { getDB } from '@/lib/local/db';
import { dailyWeatherSchema, weatherSettingsSchema, type DailyWeather, type WeatherSettings } from './types';
import { z } from 'zod';

const SETTINGS_PREFIX = 'weather:settings:';
const DAILY_PREFIX = 'weather:daily:';
const CONTEXT_OVERRIDE_PREFIX = 'weather:context-override:';

export const weatherContextOverridesSchema = z.object({
  temperature: z.boolean(),
  rain: z.boolean(),
}).strict();
export type WeatherContextOverrides = z.infer<typeof weatherContextOverridesSchema>;

function settingsKey(userId: string): string {
  return `${SETTINGS_PREFIX}${userId}`;
}

function dailyKey(userId: string, cityId: number, localDate: string): string {
  return `${DAILY_PREFIX}${userId}:${cityId}:${localDate}`;
}

export async function getWeatherSettings(userId: string): Promise<WeatherSettings | null> {
  const row = await getDB().kv.get(settingsKey(userId));
  const parsed = weatherSettingsSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : null;
}

export async function setWeatherSettings(userId: string, settings: WeatherSettings): Promise<void> {
  const value = weatherSettingsSchema.parse(settings);
  const db = getDB();
  await db.transaction('rw', db.kv, async () => {
    await db.kv.put({ key: settingsKey(userId), value });
    await db.kv.where('key').startsWith(`${DAILY_PREFIX}${userId}:`)
      .filter(row => !row.key.startsWith(`${DAILY_PREFIX}${userId}:${value.city.id}:`)).delete();
  });
}

export async function getDailyWeather(userId: string, cityId: number, localDate: string): Promise<DailyWeather | null> {
  const row = await getDB().kv.get(dailyKey(userId, cityId, localDate));
  const parsed = dailyWeatherSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : null;
}

export async function setDailyWeather(userId: string, weather: DailyWeather): Promise<void> {
  const value = dailyWeatherSchema.parse(weather);
  const db = getDB();
  await db.transaction('rw', db.kv, async () => {
    const settings = await getWeatherSettings(userId);
    if (settings?.city.id !== value.city.id) return;
    await db.kv.put({ key: dailyKey(userId, weather.city.id, weather.localDate), value });
    const olderKeys = await db.kv.where('key').startsWith(`${DAILY_PREFIX}${userId}:${weather.city.id}:`).primaryKeys();
    const retained = new Set(olderKeys.slice(-4));
    await db.kv.where('key').startsWith(`${DAILY_PREFIX}${userId}:${weather.city.id}:`)
      .filter(row => !retained.has(row.key)).delete();
  });
}

export async function getWeatherContextOverrides(userId: string): Promise<WeatherContextOverrides> {
  const row = await getDB().kv.get(`${CONTEXT_OVERRIDE_PREFIX}${userId}`);
  const parsed = weatherContextOverridesSchema.safeParse(row?.value);
  return parsed.success ? parsed.data : { temperature: false, rain: false };
}

export async function setWeatherContextOverrides(userId: string, value: WeatherContextOverrides): Promise<void> {
  const overrides = weatherContextOverridesSchema.parse(value);
  await getDB().kv.put({ key: `${CONTEXT_OVERRIDE_PREFIX}${userId}`, value: overrides });
}

export async function clearWeatherContextOverrides(userId: string): Promise<void> {
  await getDB().kv.delete(`${CONTEXT_OVERRIDE_PREFIX}${userId}`);
}
