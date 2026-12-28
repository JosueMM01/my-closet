import { expect, test, type Page } from '@playwright/test';
import { createGarment, registerAndLogin, waitForHydration } from './helpers';

/** Registro local de la prenda (incluye las marcadas como eliminadas). */
function localGarment(page: Page, name: string): Promise<{ deletedAt?: string | null } | null> {
  return page.evaluate(async (garmentName) => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('my-closet');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const garments = await new Promise<{ name?: string | null; deletedAt?: string | null }[]>((resolve, reject) => {
      const request = database.transaction('garments').objectStore('garments').getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    database.close();
    return garments.find((garment) => garment.name === garmentName) ?? null;
  }, name);
}

test.describe('Armario', () => {
  test('crear prenda y verla en el armario', async ({ page }) => {
    await registerAndLogin(page);
    await createGarment(page, 'Blusa de lino');
    await page.goto('/wardrobe');
    await waitForHydration(page);
    await expect(page.getByTestId('wardrobe-count')).toContainText('1 prenda');
    await expect(page.getByTestId('garment-card').first()).toContainText('Blusa de lino');
  });

  test('editar prenda cambia el nombre', async ({ page }) => {
    await registerAndLogin(page);
    await createGarment(page, 'Falda original');
    await page.getByTestId('edit-garment').click();
    await page.getByLabel('Nombre', { exact: true }).fill('Falda plisada');
    await page.getByTestId('save-garment').click();
    await expect(page.getByTestId('garment-name')).toContainText('Falda plisada');
  });

  test('archivar oculta la prenda del armario activo', async ({ page }) => {
    await registerAndLogin(page);
    await createGarment(page, 'Abrigo viejo');
    await page.getByTestId('archive-garment').click();
    // Esperar a que la escritura local se confirme (el botón cambia de texto).
    await expect(page.getByTestId('archive-garment')).toContainText('Desarchivar');
    await page.goto('/wardrobe');
    await waitForHydration(page);
    await expect(page.getByTestId('wardrobe-count')).toContainText('0 prendas');
    // Filtro de archivadas la muestra
    await page.getByTestId('wardrobe-filters-toggle').click();
    await page.getByRole('button', { name: 'Archivadas' }).click();
    await expect(page.getByTestId('wardrobe-count')).toContainText('1 prenda');
  });

  test('clonar crea una copia', async ({ page }) => {
    await registerAndLogin(page);
    await createGarment(page, 'Vestido azul');
    await page.getByTestId('clone-garment').click();
    await expect(page.getByTestId('garment-name')).toContainText('(copia)');
  });

  test('eliminar prenda pide confirmación y cancelar la conserva', async ({ page }) => {
    await registerAndLogin(page);
    await createGarment(page, 'Camiseta gris');
    await page.getByTestId('delete-garment').click();

    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('¿Seguro que quieres eliminar "Camiseta gris"?');
    await expect(dialog).toContainText('La prenda se eliminará de forma definitiva, junto con su fotografía si ninguna otra prenda la usa.');
    await expect(dialog.getByRole('button', { name: 'Eliminar', exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancelar', exact: true }).click();

    await expect(dialog).toBeHidden();
    const garment = await localGarment(page, 'Camiseta gris');
    expect(garment).not.toBeNull();
    expect(garment?.deletedAt ?? null).toBeNull();
    await page.goto('/wardrobe');
    await waitForHydration(page);
    await expect(page.getByTestId('wardrobe-count')).toContainText('1 prenda');
    await expect(page.getByTestId('garment-card').first()).toContainText('Camiseta gris');
  });

  test('confirmar sin conexión elimina en local y vuelve al armario', async ({ page, context }, testInfo) => {
    test.skip(testInfo.project.name !== 'chromium-desktop', 'solo en desktop para estado estable');
    await registerAndLogin(page);
    await createGarment(page, 'Camiseta sin red');
    // Visitar el armario con conexión para que quede en la caché del service worker.
    await page.goto('/wardrobe');
    await waitForHydration(page);
    await page.waitForTimeout(2_500);
    await page.getByTestId('garment-card').first().getByRole('link').click();
    await expect(page.getByTestId('garment-name')).toContainText('Camiseta sin red');

    await context.setOffline(true);
    // setOffline no siempre cambia navigator.onLine: avisar a la app como en offline.spec.
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'onLine', { get: () => false, configurable: true });
      window.dispatchEvent(new Event('offline'));
    });
    await page.getByTestId('delete-garment').click();
    await page.getByRole('dialog').getByRole('button', { name: 'Eliminar', exact: true }).click();

    await expect(page).toHaveURL(/\/wardrobe$/);
    await expect(page.getByTestId('wardrobe-count')).toContainText('0 prendas');
    const garment = await localGarment(page, 'Camiseta sin red');
    expect(garment?.deletedAt).toBeTruthy();
  });

  test('búsqueda filtra por nombre', async ({ page }) => {
    await registerAndLogin(page);
    await createGarment(page, 'Pantalón negro');
    await createGarment(page, 'Bufanda roja');
    await page.goto('/wardrobe');
    await waitForHydration(page);
    await page.getByTestId('wardrobe-search').fill('bufanda');
    await expect(page.getByTestId('wardrobe-count')).toContainText('1 prenda');
    await expect(page.getByTestId('garment-card').first()).toContainText('Bufanda');
  });

  test('filtros por categoría funcionan', async ({ page }) => {
    await registerAndLogin(page);
    await createGarment(page, 'Camisa blanca', 'Partes de arriba');
    await createGarment(page, 'Botines', 'Calzado');
    await page.goto('/wardrobe');
    await waitForHydration(page);
    await page.getByTestId('wardrobe-filters-toggle').click();
    await page.getByRole('button', { name: 'Calzado', exact: true }).click();
    await expect(page.getByTestId('wardrobe-count')).toContainText('1 prenda');
    await expect(page.getByTestId('garment-card').first()).toContainText('Botines');
  });

  test('favorita desde tarjeta no navega, persiste y filtra', async ({ page }) => {
    await registerAndLogin(page);
    await createGarment(page, 'Camisa favorita');
    await createGarment(page, 'Camisa normal');
    await page.goto('/wardrobe');
    await waitForHydration(page);

    const card = page.getByTestId('garment-card').filter({ hasText: 'Camisa favorita' });
    const button = card.getByRole('button', { name: 'Añadir a favoritas' });
    await button.click();
    await expect(page).toHaveURL(/\/wardrobe$/);
    await expect(card.getByRole('button', { name: 'Quitar de favoritas' })).toHaveAttribute('aria-pressed', 'true');

    await page.getByRole('button', { name: 'Favoritas', exact: true }).click();
    await expect(page.getByTestId('wardrobe-count')).toContainText('1 prenda');
    await expect(page.getByTestId('garment-card')).toContainText('Camisa favorita');

    await card.getByRole('link').click();
    await expect(page.getByRole('button', { name: 'Quitar de favoritas' })).toHaveAttribute('aria-pressed', 'true');
  });
});
