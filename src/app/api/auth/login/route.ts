import { authResponseSchema, loginSchema } from '@/lib/domain/validation';
import { verifyPassword } from '@/server/auth/password';
import { guardRateLimit, requestRateLimitIdentity } from '@/server/auth/rate-limit';
import { createSession } from '@/server/auth/session';
import { invalidBody, jsonError, jsonOk, requireSameOrigin } from '@/server/http';
import { findUserByEmail } from '@/server/repositories/users-repository';
import { guardTurnstile, turnstileConfiguration } from '@/server/auth/turnstile';

export const runtime = 'nodejs';

const ACCOUNT_ATTEMPT_LIMIT = 30;
const ACCOUNT_ATTEMPT_WINDOW_MS = 15 * 60_000;

export async function POST(request: Request) {
  const originError = requireSameOrigin(request);
  if (originError) return originError;

  const body = await request.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) return invalidBody('Datos de acceso inválidos');

  // Throttle por IP+email: 5 intentos / 60 s (mitiga fuerza bruta).
  const ip = requestRateLimitIdentity(request);
  const ipLimited = await guardRateLimit(`login-ip:${ip}`, 30);
  if (ipLimited) return ipLimited;
  const email = parsed.data.email.toLowerCase();
  const limited = await guardRateLimit(`login:${ip}:${email}`, 5);
  if (limited) return limited;

  const challengeError = await guardTurnstile(parsed.data.turnstileToken, 'login');
  if (challengeError) return challengeError;

  // Límite por cuenta contra intentos repartidos entre muchas IP. Solo se aplica
  // con Turnstile activo: sin él, cualquiera podría agotarlo con un script y
  // dejar a otra persona sin acceso por contraseña.
  if (turnstileConfiguration().enabled) {
    const accountLimited = await guardRateLimit(
      `login-account:${email}`, ACCOUNT_ATTEMPT_LIMIT, ACCOUNT_ATTEMPT_WINDOW_MS,
    );
    if (accountLimited) return accountLimited;
  }

  const user = await findUserByEmail(parsed.data.email);
  const valid = user ? await verifyPassword(parsed.data.password, user.passwordHash) : false;
  if (!user || !valid || user.status !== 'ACTIVE') {
    return jsonError(401, 'Correo o contraseña incorrectos');
  }

  await createSession(user.id);
  return jsonOk(
    authResponseSchema.parse({
      profile: {
        userId: user.id,
        email: user.email,
        displayName: user.displayName,
        createdAt: user.createdAt,
        role: user.role,
        status: user.status,
        profileImageId: user.profileImageId,
      },
    }),
  );
}
