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

/** Google y Turnstile visibles, sin ninguna llamada real a terceros. */
async function simulateLoginProviders(page: Page, enabled = true) {
  await page.route('**/api/auth/providers', (route) =>
    route.fulfill({
      json: {
        credentials: true,
        google: enabled,
        publicRegistration: false,
        invitationRegistration: true,
        turnstile: { enabled, siteKey: enabled ? 'synthetic-site' : null },
      },
    }),
  );
  await page.route('https://challenges.cloudflare.com/**', (route) =>
    route.fulfill({
      contentType: 'application/javascript',
      body: `window.turnstile = {
        render(container, options) {
          const block = document.createElement('div');
          block.style.cssText = 'height:65px;border:1px solid #ddd;background:#fafafa;font:13px sans-serif;padding:22px 12px;box-sizing:border-box';
          block.textContent = 'Turnstile simulado';
          container.append(block);
          options.callback('synthetic-token');
          return 'synthetic-widget';
        }, remove() {}
      };`,
    }),
  );
}

async function openCompleteLogin(page: Page, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await simulateLoginProviders(page);
  await page.goto('/login');
  await expect(page.getByText('Turnstile simulado')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Iniciar sesión con Google' })).toBeVisible();
}

const LEGAL_LINKS = ['Sobre My Closet', 'Privacidad', 'Términos'];

const overflowY = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight);

for (const [width, height] of [
  [360, 640],
  [360, 740],
  [360, 800],
  [412, 780],
  [412, 915],
  [768, 1024],
  [1024, 768],
  [1280, 650],
  [1280, 720],
  [1366, 640],
  [1366, 768],
  [1440, 900],
  [1920, 1080],
] as const) {
  test(`el acceso completo cabe sin desplazar en ${width}x${height}`, async ({ page }) => {
    await openCompleteLogin(page, width, height);
    await expect.poll(() => overflowY(page)).toBeLessThanOrEqual(0);
    await expectNoHorizontalOverflow(page);

    const controls = [
      page.getByRole('heading', { name: 'My Closet' }),
      page.getByLabel('Correo electrónico'),
      page.getByRole('button', { name: 'Entrar', exact: true }),
      page.getByRole('link', { name: 'Iniciar sesión con Google' }),
      page.getByRole('link', { name: 'Ver demostración' }),
      ...LEGAL_LINKS.map((name) => page.getByRole('link', { name, exact: true })),
    ];
    for (const control of controls) await expect(control).toBeInViewport({ ratio: 1 });

    for (const target of [
      page.getByLabel('Correo electrónico'),
      page.getByLabel('Contraseña', { exact: true }),
      page.getByRole('button', { name: 'Mostrar contraseña' }),
      page.getByRole('button', { name: 'Entrar', exact: true }),
      page.getByRole('link', { name: 'Iniciar sesión con Google' }),
    ]) {
      expect((await box(target)).height).toBeGreaterThanOrEqual(44);
    }
    for (const name of ['¿Olvidaste tu contraseña?', 'Ver demostración', ...LEGAL_LINKS]) {
      expect((await box(page.getByRole('link', { name, exact: true }))).height).toBeGreaterThanOrEqual(24);
    }
    // Por debajo de 16px los navegadores móviles amplían al enfocar.
    for (const label of ['Correo electrónico', 'Contraseña']) {
      await expect(page.getByLabel(label, { exact: true })).toHaveCSS('font-size', '16px');
    }

    // El enlace de recuperación no tapa la etiqueta ni el campo.
    const forgot = await box(page.getByRole('link', { name: '¿Olvidaste tu contraseña?' }));
    const password = await box(page.getByLabel('Contraseña', { exact: true }));
    expect(forgot.y + forgot.height).toBeLessThanOrEqual(password.y);

    // Los enlaces legales existen una sola vez.
    await expect(page.getByRole('navigation', { name: 'Información pública' })).toHaveCount(1);
    if (width > height) {
      const card = await box(page.getByTestId('login-panel'));
      const footer = await box(page.locator('footer'));
      expect(footer.y).toBeGreaterThanOrEqual(card.y + card.height);
      expect(card.y).toBeGreaterThanOrEqual(0);
    }
  });
}

test('en un teléfono alto sin Google ni Turnstile la foto llena el hueco', async ({ page }) => {
  await page.setViewportSize({ width: 412, height: 915 });
  await simulateLoginProviders(page, false);
  await page.goto('/login');
  await waitForHydration(page);
  await expect.poll(() => overflowY(page)).toBeLessThanOrEqual(0);
  const photo = await box(page.getByTestId('login-photo'));
  const panel = await box(page.getByTestId('login-panel'));
  expect(photo.y).toBe(0);
  // La foto llega hasta debajo de la hoja: no queda una franja vacía.
  expect(photo.y + photo.height).toBeGreaterThanOrEqual(panel.y - 24);
});

for (const [width, height] of [
  [360, 420],
  [1280, 500],
] as const) {
  test(`en ${width}x${height} el acceso se puede desplazar hasta el final`, async ({ page }) => {
    await openCompleteLogin(page, width, height);
    for (const name of ['Ver demostración', 'Términos']) {
      const link = page.getByRole('link', { name, exact: true });
      await link.scrollIntoViewIfNeeded();
      // El desplazamiento puede dejar una fracción de píxel fuera.
      await expect(link).toBeInViewport({ ratio: 0.98 });
    }
  });
}

for (const [width, height, file] of [
  [412, 780, '/login/phone.webp'],
  [768, 1024, '/login/tablet.webp'],
  [1366, 680, '/login/wide.webp'],
] as const) {
  test(`en ${width}x${height} el acceso solo descarga su foto`, async ({ page }) => {
    const photos: string[] = [];
    page.on('request', (request) => {
      const { pathname } = new URL(request.url());
      if (/^\/login(\/|-bg)/.test(pathname)) photos.push(pathname);
    });
    await page.setViewportSize({ width, height });
    await page.goto('/login');
    await waitForHydration(page);
    expect(photos).toEqual([file]);
  });
}
