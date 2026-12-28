import { expect, test } from '@playwright/test';
import { registerAndLogin, waitForHydration } from './helpers';

const EXTERNAL_HOST = 'evil.example';

test.describe('Límites de seguridad', () => {
  for (const [name, next] of [
    ['tabulador', `/%09/${EXTERNAL_HOST}`],
    ['segmento actual', `/.//${EXTERNAL_HOST}`],
  ] as const) {
    test(`el retorno del login no sale de la aplicación: ${name}`, async ({ page, baseURL }) => {
      const externalRequests: string[] = [];
      await page.route(`**://${EXTERNAL_HOST}/**`, async (route) => {
        externalRequests.push(route.request().url());
        await route.abort();
      });
      await registerAndLogin(page);

      await page.goto(`/login?next=${next}`);

      await expect(page.getByTestId('home-greeting')).toBeVisible();
      expect(new URL(page.url()).origin).toBe(new URL(baseURL ?? '').origin);
      expect(externalRequests).toEqual([]);
    });
  }

  test('el retorno del login conserva una ruta interna', async ({ page }) => {
    await registerAndLogin(page);
    await page.goto('/login?next=/profile');
    await expect(page).toHaveURL(/\/profile$/);
    await waitForHydration(page);
  });

  test('el optimizador solo admite las imágenes incluidas en la aplicación', async ({ request }) => {
    const optimize = (url: string) =>
      request.get(`/_next/image?url=${encodeURIComponent(url)}&w=640&q=75`);

    expect((await optimize('/item-jacket.jpg')).status()).toBe(200);
    for (const url of [
      '/login-bg.jpg',
      '/item-jacket.jpg?v=1',
      '/api/images/00000000-0000-4000-8000-000000000001',
      'https://res.cloudinary.com/demo/image/upload/sample.jpg',
    ]) {
      expect((await optimize(url)).status(), url).toBe(400);
    }
  });
});
