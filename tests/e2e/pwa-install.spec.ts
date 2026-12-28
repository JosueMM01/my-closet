import { expect, test, type Page, type Locator } from '@playwright/test';
import { registerAndLogin, waitForHydration } from './helpers';

test.beforeEach(async ({ page }) => {
  // Test only our UI, never the OS installer or browser heuristics.
  await page.addInitScript(() => {
    window.addEventListener('beforeinstallprompt', event => {
      if (event.isTrusted) event.stopImmediatePropagation();
    });
  });
});

async function offerInstall(page: Page, outcome: 'accepted' | 'dismissed', fail = false) {
  await page.evaluate(({ outcome, fail }) => {
    const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
      prompt: async () => {
        const root = document.documentElement;
        root.dataset.installPromptCalls = String(Number(root.dataset.installPromptCalls ?? '0') + 1);
        if (fail) throw new Error('Synthetic installer failure');
      },
      userChoice: Promise.resolve({ outcome }),
    });
    window.dispatchEvent(event);
  }, { outcome, fail });
}

async function openProfile(page: Page) {
  await page.getByTestId('nav-profile').click();
  await expect(page.getByRole('heading', { name: 'Perfil', exact: true })).toBeVisible();
}

test('conserva la oferta al navegar y no confunde aceptar con instalación completada', async ({ page }) => {
  await registerAndLogin(page, 'Instalación');
  await offerInstall(page, 'accepted'); // Offer arrives before Profile is mounted.
  await openProfile(page);
  await page.getByRole('button', { name: 'Instalar app', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Completa la instalación' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Instalar app', exact: true })).toHaveCount(0);
  await expect(page.locator('html')).toHaveAttribute('data-install-prompt-calls', '1');
  await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
  await expect(page.getByRole('heading', { name: 'My Closet en tu dispositivo' })).toHaveCount(0);
});

test('al cancelar no reutiliza el evento y permite una oferta nueva', async ({ page }) => {
  await registerAndLogin(page);
  await openProfile(page);
  await offerInstall(page, 'dismissed');
  await page.getByRole('button', { name: 'Instalar app', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'No se instaló la app' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Instalar app', exact: true })).toHaveCount(0);
  await offerInstall(page, 'accepted');
  await page.getByRole('button', { name: 'Instalar app', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-install-prompt-calls', '2');
});

test('muestra instrucciones si el instalador falla', async ({ page }) => {
  await registerAndLogin(page);
  await openProfile(page);
  await offerInstall(page, 'accepted', true);
  await page.getByRole('button', { name: 'Instalar app', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'No se pudo abrir el instalador' })).toBeVisible();
  await page.getByText('Cómo instalar la app', { exact: true }).click();
  await expect(page.getByText(/ese navegador puede no ofrecer instalación/)).toBeVisible();
});

test('sin aviso nativo ofrece una guía sin botón de instalación inoperante', async ({ page }) => {
  await registerAndLogin(page);
  await openProfile(page);
  await expect(page.getByRole('button', { name: 'Instalar app', exact: true })).toHaveCount(0);
  const options = page.getByRole('button', { name: 'Ver opciones de instalación', exact: true });
  await expect(options).toBeVisible();
  await options.click();
  await expect(page.locator('#install-app-guide')).toHaveAttribute('open', '');
  await expect(page.getByText(/inicia sesión con el mismo correo/)).toBeVisible();
});

test.describe('vista embebida', () => {
  test.use({ serviceWorkers: 'block' });

  test('desde un marco ofrece abrir el perfil en una pestaña propia', async ({ page }) => {
    await registerAndLogin(page);
    const origin = new URL(page.url()).origin;
    // La extensión del simulador puede incrustar la página. Reproducirlo solo
    // en este navegador de pruebas, sin modificar las cabeceras del servidor.
    await page.route(`${origin}/__pwa-frame-test`, route => route.fulfill({
      contentType: 'text/html; charset=utf-8',
      body: '<iframe title="Simulador móvil" src="/profile" style="width:360px;height:800px"></iframe>',
    }));
    await page.route(`${origin}/profile`, async route => {
      const response = await route.fetch();
      const headers = response.headers();
      delete headers['x-frame-options'];
      if (headers['content-security-policy']) {
        headers['content-security-policy'] = headers['content-security-policy'].replace(/(?:^|;\s*)frame-ancestors[^;]*/, '');
      }
      await route.fulfill({ response, headers });
    });
    await page.goto('/__pwa-frame-test');
    const profile = page.frameLocator('iframe[title="Simulador móvil"]');
    await expect(profile.getByRole('heading', { name: 'Perfil', exact: true })).toBeVisible();
    const openInTab = profile.getByRole('link', { name: 'Abrir My Closet en una pestaña' });
    await expect(openInTab).toBeVisible();
    await expect(openInTab).toHaveAttribute('href', '/profile');
    await expect(openInTab).toHaveAttribute('target', '_blank');
    await expect(profile.getByRole('button', { name: 'Instalar app', exact: true })).toHaveCount(0);
  });
});

test('ordena las tarjetas sin desbordamiento en móvil y escritorio', async ({ page }) => {
  await registerAndLogin(page);
  await openProfile(page);
  const summary = page.getByRole('heading', { name: 'Tus datos en este dispositivo' });
  const sharing = page.getByRole('heading', { name: 'Compartir', exact: true });
  const installation = page.getByRole('region', { name: 'My Closet en tu dispositivo' });
  const summaryBox = await summary.boundingBox();
  const sharingBox = await sharing.boundingBox();
  const installationBox = await installation.boundingBox();
  expect(summaryBox).not.toBeNull();
  expect(sharingBox).not.toBeNull();
  expect(installationBox).not.toBeNull();
  if (!summaryBox || !sharingBox || !installationBox) throw new Error('Faltan tarjetas del perfil');
  if ((page.viewportSize()?.width ?? 0) >= 768) {
    // En ancho, Datos y Compartir se apilan en una columna con Clima a su derecha.
    const card = async (heading: Locator) => {
      const box = await page.locator('section').filter({ has: heading }).boundingBox();
      if (!box) throw new Error('Faltan tarjetas del perfil');
      return box;
    };
    const data = await card(summary);
    const share = await card(sharing);
    const weather = await card(page.getByRole('heading', { name: 'Clima', exact: true }));
    expect(Math.abs(share.x - data.x)).toBeLessThan(2);
    expect(Math.abs(share.width - data.width)).toBeLessThan(2);
    expect(share.y).toBeGreaterThanOrEqual(data.y + data.height);
    expect(weather.x).toBeGreaterThanOrEqual(data.x + data.width);
    expect(Math.abs(weather.y - data.y)).toBeLessThan(2);
    expect(installationBox.y).toBeGreaterThanOrEqual(share.y + share.height);
    expect(installationBox.y).toBeGreaterThanOrEqual(weather.y + weather.height);
  } else {
    expect(sharingBox.y).toBeGreaterThan(summaryBox.y);
  }
  expect(installationBox.y).toBeGreaterThan(sharingBox.y);
  const options = installation.getByRole('button', { name: 'Ver opciones de instalación' });
  await options.scrollIntoViewIfNeeded();
  await expect(options).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('en iPhone explica el flujo de Safari', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { configurable: true, value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1' });
  });
  await registerAndLogin(page);
  await openProfile(page);
  await page.getByText('Instalar en iPhone o iPad', { exact: true }).click();
  await expect(page.getByText('Abre My Closet en Safari.')).toBeVisible();
  await expect(page.getByText(/Añadir a pantalla de inicio/)).toBeVisible();
});

test('no ofrece instalar cuando ya se ejecuta en modo app', async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window);
    window.matchMedia = query => {
      const media = original(query);
      if (query === '(display-mode: standalone)') Object.defineProperty(media, 'matches', { value: true });
      return media;
    };
  });
  await registerAndLogin(page);
  await openProfile(page);
  await expect(page.getByRole('heading', { name: 'My Closet en tu dispositivo' })).toHaveCount(0);
});

test('reconoce el modo app de Safari sin depender de matchMedia', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await registerAndLogin(page);
  await openProfile(page);
  await waitForHydration(page);
  await expect(page.getByRole('heading', { name: 'My Closet en tu dispositivo' })).toHaveCount(0);
});
