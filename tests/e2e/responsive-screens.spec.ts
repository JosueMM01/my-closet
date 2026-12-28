import { expect, test, type Locator, type Page } from '@playwright/test';
import { createGarment, localDate, registerAndLogin, waitForHydration } from './helpers';

const PHONE = { width: 360, height: 800 };
const TABLET = { width: 768, height: 1024 };
const DESKTOP = { width: 1280, height: 800 };

async function box(locator: Locator) {
  await expect(locator).toBeVisible();
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error('Elemento sin caja visible');
  return bounds;
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await waitForHydration(page);
  await expect(page.getByRole('main')).toBeVisible();
}

async function expectNoHorizontalOverflow(page: Page, context: string) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow, `desbordamiento horizontal en ${context}`).toBeLessThanOrEqual(0);
}

/** Cuenta con tres prendas y un conjunto programado para hoy. */
async function seed(page: Page) {
  await registerAndLogin(page, 'Pantallas');
  await createGarment(page, 'Camisa de lino con un nombre bastante largo');
  const garmentPath = new URL(page.url()).pathname;
  await createGarment(page, 'Pantalón negro', 'Partes de abajo');
  await createGarment(page, 'Zapatos negros', 'Calzado');

  const today = await localDate(page);
  await open(page, `/outfits/new?date=${today}`);
  await page.getByLabel('Nombre', { exact: false }).fill('Oficina');
  for (const category of ['Partes de arriba', 'Partes de abajo', 'Calzado']) {
    await page.getByRole('button', { name: category, exact: true }).click();
  }
  await page.getByTestId('save-outfit').click();
  await expect(page.getByTestId('outfit-name')).toContainText('Oficina');

  return { garmentPath, outfitPath: new URL(page.url()).pathname };
}

test.describe('Pantallas en teléfono, tablet y escritorio', () => {
  test.beforeEach(({}, testInfo) => {
    test.skip(
      testInfo.project.name !== 'chromium-desktop',
      'cada prueba fija sus propios viewports; basta con un proyecto',
    );
  });

  test('ninguna pantalla se desborda en horizontal', async ({ page }) => {
    test.slow();
    const { garmentPath, outfitPath } = await seed(page);
    const paths = [
      '/calendar',
      '/outfits',
      outfitPath,
      '/outfits/new',
      '/outfits/suggestions',
      garmentPath,
      `${garmentPath}/edit`,
      '/wardrobe/new',
      '/profile',
      '/sharing',
    ];
    for (const viewport of [PHONE, TABLET, DESKTOP]) {
      await page.setViewportSize(viewport);
      for (const path of paths) {
        await open(page, path);
        await expectNoHorizontalOverflow(page, `${path} a ${viewport.width}x${viewport.height}`);
      }
    }
  });

  test('el calendario coloca el día junto al mes solo en escritorio', async ({ page }) => {
    await seed(page);
    const month = page.locator('section[aria-labelledby="calendar-month-title"]');
    const day = page.locator('section[aria-labelledby="selected-day-title"]');

    await page.setViewportSize(DESKTOP);
    await open(page, '/calendar');
    await expect(page.getByTestId('day-entries')).toContainText('Oficina');
    const wideMonth = await box(month);
    const wideDay = await box(day);
    expect(wideDay.x).toBeGreaterThanOrEqual(wideMonth.x + wideMonth.width);
    expect(wideMonth.y + wideMonth.height).toBeLessThanOrEqual(DESKTOP.height);

    for (const viewport of [TABLET, PHONE]) {
      await page.setViewportSize(viewport);
      const narrowMonth = await box(month);
      const narrowDay = await box(day);
      expect(narrowDay.y).toBeGreaterThanOrEqual(narrowMonth.y + narrowMonth.height);
    }
  });

  test('las tarjetas de conjuntos comparten la altura de las fotos', async ({ page }) => {
    await seed(page);
    await open(page, '/outfits/new');
    await page.getByLabel('Nombre', { exact: false }).fill('Una sola prenda');
    await page.getByRole('button', { name: 'Calzado', exact: true }).click();
    await page.getByTestId('save-outfit').click();
    await expect(page.getByTestId('outfit-name')).toContainText('Una sola prenda');

    await page.setViewportSize(DESKTOP);
    await open(page, '/outfits');
    const photos = page.getByTestId('outfit-card-photos');
    await expect(photos).toHaveCount(2);
    const first = await box(photos.nth(0));
    const second = await box(photos.nth(1));
    expect(Math.abs(first.height - second.height)).toBeLessThanOrEqual(1);
  });

  test('el selector de estilo no recorta su valor en escritorio', async ({ page }) => {
    await registerAndLogin(page, 'Pantallas');
    await page.setViewportSize(DESKTOP);
    await open(page, '/outfits/suggestions');
    const style = page.getByLabel('Estilo');
    await style.selectOption('minimal');
    await expect(style).toHaveValue('minimal');

    const spare = await style.evaluate((element) => {
      const select = element as HTMLSelectElement;
      const computed = getComputedStyle(select);
      const context = document.createElement('canvas').getContext('2d');
      if (!context) return -1;
      context.font = `${computed.fontWeight} ${computed.fontSize} ${computed.fontFamily}`;
      const text = context.measureText(select.selectedOptions[0]?.text ?? '').width;
      return (
        select.clientWidth - parseFloat(computed.paddingLeft) - parseFloat(computed.paddingRight) - text
      );
    });
    expect(spare).toBeGreaterThanOrEqual(0);
  });

  test('el detalle de prenda usa dos columnas en tablet y escritorio', async ({ page }) => {
    const { garmentPath } = await seed(page);
    const photo = page.getByTestId('garment-detail-photo');
    const name = page.getByTestId('garment-name');

    for (const viewport of [DESKTOP, TABLET]) {
      await page.setViewportSize(viewport);
      await open(page, garmentPath);
      const photoBox = await box(photo);
      expect((await box(name)).x).toBeGreaterThanOrEqual(photoBox.x + photoBox.width);
    }

    await page.setViewportSize(PHONE);
    const photoBox = await box(photo);
    expect((await box(name)).y).toBeGreaterThanOrEqual(photoBox.y + photoBox.height);
  });
});
