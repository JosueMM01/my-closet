import { expect, test, type Locator, type Page } from '@playwright/test';
import { createGarment, registerAndLogin, waitForHydration } from './helpers';

type Layout = 'dock' | 'rail' | 'sidebar';

const VIEWPORTS: { name: string; width: number; height: number; layout: Layout; columns: number }[] = [
  { name: 'teléfono vertical', width: 360, height: 800, layout: 'dock', columns: 2 },
  { name: 'teléfono horizontal', width: 915, height: 412, layout: 'dock', columns: 3 },
  { name: 'tablet vertical', width: 768, height: 1024, layout: 'rail', columns: 4 },
  { name: 'escritorio', width: 1280, height: 800, layout: 'sidebar', columns: 5 },
];

const DESTINATIONS = ['nav-home', 'nav-wardrobe', 'nav-create', 'nav-calendar', 'nav-profile'];

async function box(locator: Locator) {
  const rect = await locator.boundingBox();
  expect(rect).not.toBeNull();
  return rect!;
}

async function expectNoHorizontalOverflow(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth))
    .toBeLessThanOrEqual(0);
}

async function expectOnlyCurrent(page: Page, testId: string) {
  const current = page.getByRole('navigation', { name: 'Principal' }).locator('[aria-current="page"]');
  await expect(current).toHaveCount(1);
  await expect(current).toHaveAttribute('data-testid', testId);
}

for (const viewport of VIEWPORTS) {
  test.describe(`Diseño adaptable: ${viewport.name}`, () => {
    test.use({ viewport: { width: viewport.width, height: viewport.height } });
    const wide = viewport.layout !== 'dock';

    test('el acceso muestra foto, formulario y demostración sin desbordar', async ({ page }) => {
      await page.goto('/login');
      await waitForHydration(page);
      await expect(page.getByRole('link', { name: 'Ver demostración' })).toHaveAttribute('href', '/demo');
      await expectNoHorizontalOverflow(page);

      if (viewport.name === 'tablet vertical') {
        // Sin Google ni Turnstile (como en E2E) todo cabe sin desplazar.
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight))
          .toBeLessThanOrEqual(0);
      }

      // En el teléfono la hoja del formulario se superpone a la foto a propósito.
      if (!wide) return;
      const photo = await box(page.getByTestId('login-photo'));
      for (const other of [
        page.getByTestId('login-panel'),
        page.getByRole('heading', { name: 'My Closet' }),
      ]) {
        const rect = await box(other);
        const overlaps =
          rect.x < photo.x + photo.width &&
          rect.x + rect.width > photo.x &&
          rect.y < photo.y + photo.height &&
          rect.y + rect.height > photo.y;
        expect(overlaps).toBe(false);
      }
    });

    test('navegación, inicio y armario usan el diseño que corresponde', async ({ page }) => {
      await registerAndLogin(page, 'Diseño Adaptable');
      await waitForHydration(page);

      const nav = page.getByRole('navigation', { name: 'Principal' });
      await expect(nav).toHaveCount(1);
      const navBox = await box(nav);
      if (viewport.layout === 'dock') {
        expect(navBox.width).toBeGreaterThan(viewport.width - 24);
        expect(navBox.y + navBox.height).toBeCloseTo(viewport.height, 0);
        expect(navBox.height).toBeLessThan(100);
      } else {
        expect(navBox.x).toBe(0);
        expect(navBox.y).toBe(0);
        expect(navBox.width).toBeCloseTo(viewport.layout === 'rail' ? 80 : 248, 0);
        expect(navBox.height).toBeGreaterThan(viewport.height - 80);
      }

      for (const testId of DESTINATIONS) {
        await expect(page.getByTestId(testId)).toHaveCount(1);
        await expect(page.getByTestId(testId)).toBeVisible();
      }
      await expect(page.getByTestId('nav-outfits')).toHaveCount(1);
      await expect(page.getByTestId('nav-outfits')).toBeVisible({ visible: wide });
      await expect(
        nav.getByRole('link', {
          name: viewport.layout === 'sidebar' ? 'Añadir prenda' : 'Añadir',
          exact: true,
        }),
      ).toHaveCount(1);
      for (const name of ['Inicio', 'Armario', 'Calendario', 'Perfil']) {
        await expect(nav.getByRole('link', { name, exact: true })).toHaveCount(1);
      }
      await expect(page.getByTestId('sync-badge')).toHaveCount(1);
      await expect(page.getByTestId('sync-badge')).toBeVisible();
      await expectOnlyCurrent(page, 'nav-home');
      await expectNoHorizontalOverflow(page);

      await createGarment(page, 'Camisa de prueba');
      await page.goto('/wardrobe/new');
      await waitForHydration(page);
      // El dock conserva Armario resaltado; la navegación lateral resalta Añadir.
      await expectOnlyCurrent(page, wide ? 'nav-create' : 'nav-wardrobe');

      await page.getByTestId('nav-wardrobe').click();
      const grid = page.getByTestId('wardrobe-grid');
      await expect(grid).toBeVisible();
      await expectOnlyCurrent(page, 'nav-wardrobe');
      expect(
        await grid.evaluate((element) => getComputedStyle(element).gridTemplateColumns.split(' ').length),
      ).toBe(viewport.columns);
      await expectNoHorizontalOverflow(page);
    });
  });
}

test('el corazón de las prendas recientes no tapa la fecha en pantallas anchas', async ({ page }) => {
  await registerAndLogin(page, 'Fecha Visible');
  await createGarment(page, 'Camisa con fecha');
  await page.goto('/');
  await waitForHydration(page);

  const card = page.getByTestId('home-recent-grid').locator('article').first();
  const date = card.getByText(/^Añadida el/);
  for (const size of [
    { width: 768, height: 1024 },
    { width: 1024, height: 768 },
    { width: 1280, height: 800 },
    { width: 1920, height: 1080 },
  ]) {
    await page.setViewportSize(size);
    const text = await box(date);
    const heart = await box(card.getByRole('button'));
    const overlaps =
      heart.x < text.x + text.width &&
      heart.x + heart.width > text.x &&
      heart.y < text.y + text.height &&
      heart.y + heart.height > text.y;
    expect(overlaps, `${size.width}px`).toBe(false);
    expect(await date.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
  }
});

/** Indica si el <nav> principal va después de <main> en el orden del DOM. */
function navFollowsMain(page: Page) {
  return page.evaluate(() => {
    const main = document.querySelector('main')!;
    const nav = document.querySelector('nav[aria-label="Principal"]')!;
    return Boolean(main.compareDocumentPosition(nav) & Node.DOCUMENT_POSITION_FOLLOWING);
  });
}

test('el orden del DOM y las prendas montadas dependen del diseño sin perder estado', async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await registerAndLogin(page, 'Orden Adaptable');
  for (let index = 1; index <= 5; index += 1) {
    await createGarment(page, `Prenda ${index}`);
  }

  await page.goto('/');
  await waitForHydration(page);
  const cards = page.getByTestId('home-recent-grid').locator('article');
  await expect(cards).toHaveCount(4);
  expect(await navFollowsMain(page)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(cards).toHaveCount(5);
  await expect.poll(() => navFollowsMain(page)).toBe(false);

  await page.setViewportSize({ width: 360, height: 800 });
  await page.getByTestId('nav-wardrobe').click();
  const search = page.getByTestId('wardrobe-search');
  await search.fill('Prenda 3');
  const main = await page.locator('main').elementHandle();
  for (const size of [
    { width: 1280, height: 800 },
    { width: 360, height: 800 },
  ]) {
    await page.setViewportSize(size);
    await expect.poll(() => navFollowsMain(page)).toBe(size.width < 768);
    await expect(search).toHaveValue('Prenda 3');
    await expect(search).toBeFocused();
    expect(await main!.evaluate((element) => element.isConnected)).toBe(true);
  }
});
