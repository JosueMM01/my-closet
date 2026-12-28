import { expect, test } from '@playwright/test';
import { createGarment, registerAndLogin, waitForHydration } from './helpers';

test.describe('Clima y bloqueo de scroll en modales', () => {
  test('bloquea el scroll de fondo al abrir un diálogo y conserva la posición al cerrar', async ({ page }) => {
    await registerAndLogin(page, 'Lucía');
    await page.goto('/profile');
    await waitForHydration(page);

    // Garantizar que el documento tenga altura suficiente para probar scroll real incluso en escritorio.
    await page.evaluate(() => {
      document.body.style.minHeight = '2200px';
    });
    await page.getByRole('tab', { name: 'Seguridad', exact: true }).click();
    await page.evaluate(() => window.scrollTo(0, 320));
    const scrollBefore = await page.evaluate(() => window.scrollY);
    expect(scrollBefore).toBeGreaterThan(200);

    await page.getByRole('button', { name: /Cambiar contraseña/ }).click();
    const dialog = page.getByRole('dialog', { name: 'Cambiar contraseña' });
    await expect(dialog).toBeVisible();

    const lockStyles = await page.evaluate(() => {
      const htmlStyle = getComputedStyle(document.documentElement);
      const bodyStyle = getComputedStyle(document.body);
      return {
        htmlOverflow: htmlStyle.overflowY,
        bodyOverflow: bodyStyle.overflowY,
      };
    });
    expect(lockStyles.htmlOverflow === 'hidden' || lockStyles.bodyOverflow === 'hidden').toBe(true);

    // Intentar desplazar la ventana mientras el diálogo está abierto no debe mover el fondo.
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(80);
    const scrollDuring = await page.evaluate(() => window.scrollY);
    expect(scrollDuring).toBe(scrollBefore);

    await dialog.getByRole('button', { name: 'Cerrar' }).click();
    await expect(dialog).toHaveCount(0);

    const unlocked = await page.evaluate(() => getComputedStyle(document.documentElement).overflowY);
    expect(unlocked).not.toBe('hidden');
    const scrollAfter = await page.evaluate(() => window.scrollY);
    expect(scrollAfter).toBe(scrollBefore);
  });

  test('autocompleta ciudades y aplica el pronóstico diario en sugerencias', async ({ page }) => {
    await registerAndLogin(page, 'Mateo');
    await createGarment(page, 'Playera blanca', 'Partes de arriba');
    await createGarment(page, 'Pantalón negro', 'Partes de abajo');
    await createGarment(page, 'Tenis urbanos', 'Calzado');

    await page.route('**/api/weather/cities*', async (route) => {
      await route.fulfill({
        status: 200,
        json: {
          results: [
            {
              id: 4005539,
              name: 'Guadalajara',
              admin1: 'Jalisco',
              country: 'México',
              latitude: 20.6668,
              longitude: -103.3918,
              timezone: 'America/Mexico_City',
            },
          ],
        },
      });
    });

    await page.route('**/api/weather/forecast*', async (route) => {
      const url = new URL(route.request().url());
      const rawCity = url.searchParams.get('city');
      const parsedCity = rawCity ? JSON.parse(rawCity) : {
        id: 4005539,
        name: 'Guadalajara',
        admin1: 'Jalisco',
        country: 'México',
        latitude: 20.6668,
        longitude: -103.3918,
        timezone: 'America/Mexico_City',
      };
      const date = url.searchParams.get('date') ?? new Intl.DateTimeFormat('en-CA', {
        timeZone: parsedCity.timezone ?? 'America/Mexico_City',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
      }).format(new Date());
      await route.fulfill({
        status: 200,
        json: {
          city: parsedCity,
          current: { temperature_2m: 18.6, weather_code: 61 },
          daily: {
            time: [date],
            temperature_2m_min: [13.2],
            temperature_2m_mean: [17.3],
            temperature_2m_max: [21.4],
            precipitation_probability_max: [75],
          },
        },
      });
    });

    await page.goto('/profile');
    await waitForHydration(page);
    await page.getByLabel('Buscar ciudad').fill('Guad');
    const option = page.getByRole('option', { name: /Guadalajara/ });
    await expect(option).toBeVisible();
    await option.click();
    await expect(page.getByText('Ciudad guardada en este dispositivo.')).toBeVisible();

    await page.goto('/outfits/suggestions');
    await waitForHydration(page);
    await expect(page.getByText('Clima · Guadalajara')).toBeVisible();
    await expect(page.getByText('19°')).toBeVisible();
    await expect(page.getByText('75%')).toBeVisible();
    // Atribución exigida por la licencia de Open-Meteo, junto a sus datos.
    const attribution = page
      .getByRole('region', { name: 'Clima en Guadalajara' })
      .getByRole('link', { name: 'Open-Meteo', exact: true });
    await expect(attribution).toBeVisible();
    await expect(attribution).toHaveAttribute('href', 'https://open-meteo.com/');
    await expect(attribution).toHaveAttribute('target', '_blank');
    await expect(attribution).toHaveAttribute('rel', 'noreferrer');
    const rainToggle = page.getByRole('button', { name: 'Clima' });
    await expect(rainToggle).toHaveAttribute('aria-pressed', 'true');
    await expect(rainToggle).toHaveText('Puede llover');
  });
});
