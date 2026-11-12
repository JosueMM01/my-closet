import { z } from 'zod';
import { getSessionUser } from '@/server/auth/session';
import { guardRateLimit } from '@/server/auth/rate-limit';
import { jsonError, jsonOk, unauthorized } from '@/server/http';
import { weatherCitySchema, weatherForecastResponseSchema } from '@/lib/weather/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const querySchema = z.object({
  city: z.string().min(1).max(1_000),
}).strict();

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const limited = await guardRateLimit(`weather-forecast:${user.userId}`, 24, 86_400_000);
  if (limited) return limited;
  const query = querySchema.safeParse({ city: new URL(request.url).searchParams.get('city') });
  if (!query.success) return jsonError(400, 'Ciudad inválida');
  let rawCity: unknown;
  try { rawCity = JSON.parse(query.data.city); } catch { return jsonError(400, 'Ciudad inválida'); }
  const city = weatherCitySchema.safeParse(rawCity);
  if (!city.success) return jsonError(400, 'Ciudad inválida');

  const url = new URL('https://api.open-meteo.com/v1/forecast');
  url.searchParams.set('latitude', String(city.data.latitude));
  url.searchParams.set('longitude', String(city.data.longitude));
  url.searchParams.set('timezone', city.data.timezone);
  url.searchParams.set('forecast_days', '1');
  url.searchParams.set('current', 'temperature_2m,weather_code');
  url.searchParams.set('daily', 'temperature_2m_min,temperature_2m_mean,temperature_2m_max,precipitation_probability_max');
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000), next: { revalidate: 1_800 } });
    if (!response.ok) return jsonError(502, 'No se pudo consultar el pronóstico');
    const body = await response.json();
    const source = z.object({
      current: z.unknown(),
      daily: z.unknown(),
    }).passthrough().safeParse(body);
    const parsed = source.success
      ? weatherForecastResponseSchema.safeParse({
          city: city.data,
          current: source.data.current,
          daily: source.data.daily,
        })
      : null;
    if (!parsed?.success || !parsed.data.daily.time[0]) return jsonError(502, 'Pronóstico inválido');
    return jsonOk(parsed.data);
  } catch {
    return jsonError(503, 'No hay conexión para consultar el clima');
  }
}
