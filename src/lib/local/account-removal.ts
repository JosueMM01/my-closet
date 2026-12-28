/**
 * Salida de una cuenta cuya eliminación confirmó el servidor. La comparten la
 * baja desde el perfil, el sync engine y la comprobación periódica de sesión.
 */
import { markAccountDeleted } from './kv';

/** Solo cachés con contenido de la cuenta; las estáticas y la del modelo se conservan. */
const ACCOUNT_CACHE_PREFIXES = ['mc-images-', 'mc-runtime-'];

const leaving = new Map<string, Promise<void>>();

async function removeAccountCaches(): Promise<void> {
  try {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => ACCOUNT_CACHE_PREFIXES.some((prefix) => name.startsWith(prefix)))
      .map((name) => caches.delete(name)));
  } catch {
    // Cache Storage puede no existir o fallar; no debe impedir la limpieza local.
  }
}

async function leave(userId: string): Promise<void> {
  // Navigate before purging: unloading terminates in-flight sync/upload callbacks.
  // getLocalProfile purges this account transactionally before the next app starts.
  await markAccountDeleted(userId);
  await removeAccountCaches();
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel('my-closet-account');
    channel.postMessage({ type: 'account-deleted', userId });
    channel.close();
  }
  window.location.replace('/login?account=deleted');
}

export function leaveDeletedAccount(userId: string): Promise<void> {
  const active = leaving.get(userId);
  if (active) return active;
  const task = leave(userId).finally(() => leaving.delete(userId));
  leaving.set(userId, task);
  return task;
}
