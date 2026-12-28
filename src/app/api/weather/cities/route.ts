import { z } from 'zod';
import { getSessionUser } from '@/server/auth/session';
import { guardRateLimit } from '@/server/auth/rate-limit';
import { jsonError, jsonOk, unauthorized } from '@/server/http';
import { weatherCitySchema } from '@/lib/weather/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const responseSchema = z.object({
  results: z.array(z.unknown()).default([]),
}).passthrough();

// El proveedor añade campos (elevation, country_code, population…): se descartan
// aquí. `weatherCitySchema` sigue siendo estricto en nuestras propias fronteras.
const providerCitySchema = weatherCitySchema.strip();

export async function GET(request: Request) {
  const user = await getSessionUser();
  if (!user) return unauthorized();
  const limited = await guardRateLimit(`weather-cities:${user.userId}`, 30);
  if (limited) return limited;
  const query = new URL(request.url).searchParams.get('q')?.trim() ?? '';
  if (query.length < 2 || query.length > 100) return jsonError(400, 'Escribe al menos dos caracteres');

  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', query);
  url.searchParams.set('count', '8');
  url.searchParams.set('language', 'es');
  url.searchParams.set('format', 'json');
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8_000), next: { revalidate: 86_400 } });
    if (!response.ok) return jsonError(502, 'No se pudo consultar la ciudad');
    const parsed = responseSchema.safeParse(await response.json());
    if (!parsed.success) return jsonError(502, 'Respuesta de ciudades inválida');
    const results = parsed.data.results.flatMap((result) => {
      const city = providerCitySchema.safeParse(result);
      return city.success ? [city.data] : [];
    });
    return jsonOk({ results });
  } catch {
    return jsonError(503, 'No hay conexión para buscar ciudades');
  }
}
