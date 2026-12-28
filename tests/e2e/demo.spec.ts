import { expect, test, type Page } from '@playwright/test';
import { createGarment, registerAndLogin, waitForHydration } from './helpers';

const SECTIONS = ['/demo', '/demo/conjuntos', '/demo/sugerencias', '/demo/calendario'] as const;

async function openSection(page: Page, name: string): Promise<void> {
  await page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name, exact: true }).click();
  await expect(page.getByRole('heading', { level: 1, name, exact: true })).toBeVisible();
}

/** Contenido de las prendas y de la outbox de la base local de la cuenta real. */
function localSnapshot(page: Page): Promise<{ garments: unknown[]; outbox: unknown[] }> {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('my-closet');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const readAll = (store: string) => new Promise<unknown[]>((resolve, reject) => {
      const request = database.transaction(store).objectStore(store).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const snapshot = { garments: await readAll('garments'), outbox: await readAll('outbox') };
    database.close();
    return snapshot;
  });
}

test.describe('Demostración pública @demo', () => {
  test('recorre las cuatro secciones sin sesión, red privada ni almacenamiento', async ({ page, context, baseURL }) => {
    const forbidden: string[] = [];
    context.on('request', (request) => {
      const url = new URL(request.url());
      if (url.protocol === 'data:' || url.protocol === 'blob:') return;
      if (url.origin !== new URL(baseURL!).origin || url.pathname.startsWith('/api/') || url.pathname === '/sw.js') {
        forbidden.push(request.url());
      }
    });

    const response = await page.goto('/demo');
    expect(response?.status()).toBe(200);
    await waitForHydration(page);
    await expect(page.getByText('Modo demostración: los cambios no se guardan')).toBeVisible();

    const cards = page.getByTestId('demo-garment-card');
    await expect(cards).toHaveCount(12);
    const favorite = cards.nth(1).getByTestId('demo-favorite');
    await expect(favorite).toHaveAttribute('aria-pressed', 'false');
    await favorite.click();
    await expect(favorite).toHaveAttribute('aria-pressed', 'true');

    const opener = cards.first().getByRole('button').first();
    await opener.click();
    await expect(page.getByTestId('demo-garment-dialog')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('demo-garment-dialog')).toHaveCount(0);
    await expect(opener).toBeFocused();

    await openSection(page, 'Conjuntos');
    await expect(page.getByTestId('demo-outfit-card')).toHaveCount(6);

    await openSection(page, 'Sugerencias');
    await expect(page.getByRole('region', { name: 'Clima de ejemplo' })).toBeVisible();
    await expect(page.getByTestId('demo-suggestion-card')).toHaveCount(3);
    const save = page.locator('[data-testid="demo-save-suggestion"]:enabled').first();
    await save.click();
    await expect(page.getByRole('button', { name: 'Guardado en conjuntos' }).first()).toBeVisible();

    await openSection(page, 'Conjuntos');
    await expect(page.getByTestId('demo-outfit-card')).toHaveCount(7);

    await openSection(page, 'Calendario');
    await expect(page.getByTestId('demo-day-entry')).toHaveCount(1);
    await page.getByTestId('demo-plan').click();
    await expect(page.getByTestId('demo-day-entry')).toHaveCount(2);

    await openSection(page, 'Armario');
    await expect(favorite).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await waitForHydration(page);
    await expect(favorite).toHaveAttribute('aria-pressed', 'false');
    await openSection(page, 'Conjuntos');
    await expect(page.getByTestId('demo-outfit-card')).toHaveCount(6);

    expect(forbidden).toEqual([]);
    expect(await context.cookies()).toEqual([]);
    expect(await page.evaluate(async () => ({
      databases: (await indexedDB.databases()).length,
      local: localStorage.length,
      session: sessionStorage.length,
      workers: (await navigator.serviceWorker.getRegistrations()).length,
      caches: (await caches.keys()).length,
    }))).toEqual({ databases: 0, local: 0, session: 0, workers: 0, caches: 0 });
  });

  test('al quitar de favoritas desde el detalle con el filtro activo, el foco no se pierde', async ({ page }) => {
    await page.goto('/demo');
    await waitForHydration(page);
    await page.getByRole('button', { name: 'Favoritas', exact: true }).click();
    const cards = page.getByTestId('demo-garment-card');
    const total = await cards.count();

    await cards.first().getByRole('button').first().click();
    const dialog = page.getByTestId('demo-garment-dialog');
    await dialog.getByTestId('demo-favorite').click();
    await page.keyboard.press('Escape');

    await expect(dialog).toHaveCount(0);
    await expect(cards).toHaveCount(total - 1);
    await expect(page.getByRole('heading', { level: 1, name: 'Armario' })).toBeFocused();
  });

  test('no desborda en teléfono, tablet ni escritorio', async ({ page }) => {
    for (const width of [360, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      for (const route of SECTIONS) {
        await page.goto(route);
        await waitForHydration(page);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
          `${route} a ${width}px`,
        ).toBe(true);
      }
    }
  });

  test('se alcanza desde login y about; los documentos legales siguen respondiendo', async ({ page }) => {
    for (const route of ['/login', '/about']) {
      await page.goto(route);
      await waitForHydration(page);
      await page.getByRole('link', { name: 'Ver demostración' }).click();
      await expect(page).toHaveURL(/\/demo$/);
      await expect(page.getByRole('heading', { level: 1, name: 'Armario' })).toBeVisible();
    }
    for (const route of ['/privacy', '/terms']) {
      expect((await page.goto(route))?.status()).toBe(200);
    }
  });

  test('visitar la demo con una cuenta real no cambia sus datos locales', async ({ page }) => {
    // Sin sincronización la outbox conserva la operación y la comparación es estable.
    await page.route('**/api/sync/**', (route) => route.abort());
    await registerAndLogin(page);
    await createGarment(page, 'Prenda real');

    await page.goto('/demo');
    await waitForHydration(page);
    const before = await localSnapshot(page);
    expect(before.garments).toHaveLength(1);
    expect(before.outbox.length).toBeGreaterThan(0);

    await expect(page.getByText('Prenda real')).toHaveCount(0);
    await page.getByTestId('demo-favorite').first().click();
    await openSection(page, 'Sugerencias');
    await page.locator('[data-testid="demo-save-suggestion"]:enabled').first().click();
    await openSection(page, 'Calendario');
    await page.getByTestId('demo-plan').click();

    expect(await localSnapshot(page)).toEqual(before);
    const cachedDemo = await page.evaluate(async () => {
      const paths: string[] = [];
      for (const name of await caches.keys()) {
        for (const request of await (await caches.open(name)).keys()) paths.push(new URL(request.url).pathname);
      }
      return paths.filter((pathname) => pathname === '/demo' || pathname.startsWith('/demo/'));
    });
    expect(cachedDemo).toEqual([]);
  });
});
