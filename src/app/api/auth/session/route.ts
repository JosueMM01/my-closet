import { z } from 'zod';
import { getSessionUser } from '@/server/auth/session';
import { isAccountDeleted } from '@/server/repositories/users-repository';
import { sessionResponseSchema } from '@/lib/domain/validation';
import { jsonOk } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const accountIdSchema = z.string().uuid();

/** En cabecera, no en la URL, para que el id no quede en historiales ni logs. */
async function accountWasDeleted(request: Request | undefined): Promise<boolean> {
  const accountId = accountIdSchema.safeParse(request?.headers.get('x-my-closet-account'));
  if (!accountId.success) return false;
  // Un fallo de consulta se trata como sesión expirada, que no borra nada.
  return isAccountDeleted(accountId.data).catch(() => false);
}

export async function GET(request?: Request) {
  const user = await getSessionUser();
  if (!user) {
    // Las sesiones desaparecen con la cuenta: sin esto, otro dispositivo no distingue la baja.
    return jsonOk(sessionResponseSchema.parse(await accountWasDeleted(request)
      ? { authenticated: false, accountDeleted: true }
      : { authenticated: false }));
  }
  return jsonOk(
    sessionResponseSchema.parse({
      authenticated: true,
      profile: {
        userId: user.userId,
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
