import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as login } from '@/app/api/auth/login/route';
import { resetRateLimits } from '@/server/auth/rate-limit';
import { closeServerDB } from '@/server/db';

function attempt(email: string, ip: string): Promise<Response> {
  return login(new Request('http://localhost/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': ip },
    body: JSON.stringify({ email, password: 'contrasena-incorrecta', turnstileToken: 'synthetic-token' }),
  }));
}

beforeEach(async () => {
  vi.stubEnv('DATABASE_URL', 'file::memory:');
  vi.stubEnv('VERCEL', '1');
  vi.stubEnv('TURNSTILE_ENABLED', 'true');
  vi.stubEnv('TURNSTILE_SITE_KEY', 'synthetic-site-key');
  vi.stubEnv('TURNSTILE_SECRET_KEY', 'synthetic-secret-key');
  vi.stubEnv('NEXT_PUBLIC_APP_URL', 'http://localhost');
  vi.stubGlobal('fetch', vi.fn(async () => (
    Response.json({ success: true, action: 'login', hostname: 'localhost' })
  )));
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-01-15T10:00:00.000Z') });
  await closeServerDB();
  await resetRateLimits();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await closeServerDB();
});

describe('límite de acceso por cuenta', () => {
  it('detiene intentos repartidos entre muchas IP sin afectar a otras cuentas', async () => {
    for (let index = 1; index <= 30; index += 1) {
      expect((await attempt('objetivo@example.test', `203.0.113.${index}`)).status).toBe(401);
    }

    const blocked = await attempt('OBJETIVO@example.test', '203.0.113.200');
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('900');
    expect((await attempt('otra@example.test', '203.0.113.201')).status).toBe(401);

    vi.setSystemTime(new Date('2026-01-15T10:15:00.000Z'));
    expect((await attempt('objetivo@example.test', '203.0.113.202')).status).toBe(401);
  });

  it('no consume el límite si la verificación de Turnstile falla', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ success: false })));
    for (let index = 1; index <= 31; index += 1) {
      expect((await attempt('objetivo@example.test', `203.0.113.${index}`)).status).toBe(403);
    }

    vi.stubGlobal('fetch', vi.fn(async () => (
      Response.json({ success: true, action: 'login', hostname: 'localhost' })
    )));
    expect((await attempt('objetivo@example.test', '203.0.113.200')).status).toBe(401);
  });

  it('sin Turnstile no permite que terceros bloqueen una cuenta', async () => {
    vi.stubEnv('TURNSTILE_ENABLED', 'false');
    for (let index = 1; index <= 31; index += 1) {
      expect((await attempt('objetivo@example.test', `203.0.113.${index}`)).status).toBe(401);
    }
  });
});
