import { expect, test, type Page } from '@playwright/test';
import { registerAndLogin, waitForHydration } from './helpers';

const PASSWORD = 'contrasena-segura';

async function setBrowserOnline(page: Page, online: boolean): Promise<void> {
  // setOffline no cambia navigator.onLine en este Chromium (ver offline.spec.ts).
  await page.evaluate((value) => {
    Object.defineProperty(navigator, 'onLine', { get: () => value, configurable: true });
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  }, online);
}

/** Cuenta las filas que quedan de la cuenta en las tablas con datos propios. */
async function localRows(page: Page, userId: string): Promise<number> {
  return page.evaluate(async (id) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('my-closet');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      let total = 0;
      for (const store of ['garments', 'outfits', 'calendarEntries', 'images', 'outbox']) {
        const rows = await new Promise<{ userId?: string }[]>((resolve, reject) => {
          const request = db.transaction(store).objectStore(store).getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        total += rows.filter((row) => row.userId === id).length;
      }
      return total;
    } finally {
      db.close();
    }
  }, userId);
}

test('la baja hecha en un dispositivo limpia el otro al reconectarse', async ({ browser, page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-desktop', 'solo en desktop para estado estable');
  const email = await registerAndLogin(page);
  const status = await (await page.request.get('/api/profile/deletion')).json() as { enabled: boolean };
  test.skip(!status.enabled, 'ACCOUNT_DELETION_ENABLED está apagado en este servidor: la baja no existe todavía');

  const secondContext = await browser.newContext();
  try {
    const second = await secondContext.newPage();
    await second.goto('/login');
    await waitForHydration(second);
    await second.getByRole('textbox', { name: 'Correo electrónico' }).fill(email);
    await second.getByLabel('Contraseña', { exact: true }).fill(PASSWORD);
    await second.getByRole('button', { name: 'Entrar', exact: true }).click();
    await expect(second.getByTestId('home-greeting')).toBeVisible();
    const session = await (await second.request.get('/api/auth/session')).json() as { profile: { userId: string } };
    const { userId } = session.profile;

    await second.goto('/wardrobe/new');
    await waitForHydration(second);
    await secondContext.setOffline(true);
    await setBrowserOnline(second, false);
    await second.getByLabel('Nombre', { exact: true }).fill('Prenda pendiente');
    await second.getByTestId('save-garment').click();
    await expect(second.getByTestId('wardrobe-count')).toContainText('1 prenda');
    expect(await localRows(second, userId)).toBeGreaterThan(0);

    const deletion = await page.evaluate(async (currentPassword) => (await fetch('/api/profile/deletion', {
      method: 'DELETE',
      headers: { 'content-type': 'application/json', 'x-requested-with': 'my-closet' },
      body: JSON.stringify({ acknowledge: true, currentPassword }),
    })).status, PASSWORD);
    expect(deletion).toBe(202);

    let pushes = 0;
    second.on('request', (request) => {
      if (request.url().includes('/api/sync/push')) pushes += 1;
    });
    await secondContext.setOffline(false);
    await setBrowserOnline(second, true);

    await expect(second).toHaveURL(/\/login\?account=deleted$/, { timeout: 30_000 });
    await expect(second.getByRole('status').filter({ hasText: 'Tu cuenta se eliminó' })).toBeVisible();
    await expect.poll(() => localRows(second, userId)).toBe(0);

    await second.reload();
    await waitForHydration(second);
    // Margen para el arranque del sync engine (800 ms de debounce).
    await second.waitForTimeout(2_000);
    expect(pushes).toBe(0);
    expect(await localRows(second, userId)).toBe(0);
  } finally {
    await secondContext.close();
  }
});
