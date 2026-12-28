import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';

export function uniqueEmail(prefix = 'user'): string {
  return `${prefix}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@test.local`;
}

/**
 * Espera a que React complete la hidratación antes de interactuar.
 * networkidle asegura que todos los chunks JS se descargaron y ejecutaron
 * (la hidratación ocurre en esa misma cadena de tareas).
 */
export async function waitForHydration(page: Page): Promise<void> {
  await page.waitForLoadState('load').catch(() => undefined);
  await page.waitForLoadState('networkidle', { timeout: 8_000 }).catch(() => undefined);
  await page.waitForTimeout(400);
}

/**
 * Fecha `YYYY-MM-DD` según el reloj local del navegador, como la usa la app.
 * `toISOString()` da la fecha UTC y adelanta un día por la tarde en América.
 */
export async function localDate(page: Page, offsetDays = 0): Promise<string> {
  return page.evaluate((offset) => {
    const date = new Date();
    date.setDate(date.getDate() + offset);
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  }, offsetDays);
}

/** Registra una cuenta nueva y espera el home con saludo. */
export async function registerAndLogin(page: Page, displayName = 'María'): Promise<string> {
  const email = uniqueEmail();
  await page.goto('/register');
  await waitForHydration(page);
  await page.getByLabel('Nombre').fill(displayName);
  await page.getByLabel('Correo electrónico').fill(email);
  await page.getByLabel('Contraseña', { exact: true }).fill('contrasena-segura');
  await page.getByRole('button', { name: 'Crear cuenta' }).click();
  await expect(page.getByTestId('home-greeting')).toContainText(
    `Hola, ${displayName.trim().split(/\s+/)[0] ?? displayName}`,
  );
  return email;
}

/** Fixture local: deja a esta cuenta como único admin para probar la UI real. */
export function grantAdminAccess(email: string): void {
  const database = new Database(path.resolve('data/my-closet-e2e.db'));
  try {
    database.transaction(() => {
      // A failed/retried E2E must not leave a synthetic ADMIN reservation for
      // another test. This connection is exclusively the local E2E database.
      database.prepare(`UPDATE account_invitations SET revoked_at = ?
        WHERE role = 'ADMIN' AND email LIKE '%@test.local'
          AND accepted_at IS NULL AND revoked_at IS NULL`).run(new Date().toISOString());
      const current = database
        .prepare<[string], { id: string; role: string; status: string; admin_slot: number | null }>(
          'SELECT id, role, status, admin_slot FROM users WHERE email = ?',
        )
        .get(email);
      if (!current) throw new Error(`Cuenta E2E no encontrada: ${email}`);
      if (current.role === 'ADMIN' && current.status === 'ACTIVE') {
        database
          .prepare("UPDATE users SET role = 'USER', admin_slot = NULL WHERE id <> ? AND role = 'ADMIN'")
          .run(current.id);
        return;
      }

      const admins = database
        .prepare<[], { id: string; admin_slot: number }>(
          "SELECT id, admin_slot FROM users WHERE role = 'ADMIN' AND status = 'ACTIVE' ORDER BY admin_slot",
        )
        .all();
      if (admins.length >= 2) {
        database.prepare("UPDATE users SET role = 'USER', admin_slot = NULL WHERE id = ?").run(admins[1]?.id);
        admins.pop();
      }
      const used = new Set(admins.map((admin) => admin.admin_slot));
      const slot = used.has(1) ? 2 : 1;
      database
        .prepare("UPDATE users SET role = 'ADMIN', status = 'ACTIVE', admin_slot = ? WHERE id = ?")
        .run(slot, current.id);
      database
        .prepare("UPDATE users SET role = 'USER', admin_slot = NULL WHERE id <> ? AND role = 'ADMIN'")
        .run(current.id);
    })();
  } finally {
    database.close();
  }
}

export function createUserFixture(email: string, displayName: string): void {
  const database = new Database(path.resolve('data/my-closet-e2e.db'));
  try {
    database.prepare(`
      INSERT INTO users (
        id, email, display_name, password_hash, role, status, admin_slot,
        profile_image_id, created_at
      ) VALUES (?, ?, ?, ?, 'USER', 'ACTIVE', NULL, NULL, ?)
    `).run(
      randomUUID(),
      email,
      displayName,
      'e2e-fixture-not-for-login',
      new Date().toISOString(),
    );
  } finally {
    database.close();
  }
}

/** Crea una prenda mínima desde la UI y vuelve al armario. */
export async function createGarment(
  page: Page,
  name: string,
  category = 'Partes de arriba',
): Promise<void> {
  await page.goto('/wardrobe/new');
  await waitForHydration(page);
  await page.getByLabel('Nombre', { exact: true }).fill(name);
  // Categoría viene preseleccionada (tops); elegir la pedida si es distinta.
  const chip = page.getByRole('button', { name: category, exact: true });
  if (await chip.count()) {
    await chip.first().click();
  }
  await page.getByTestId('save-garment').click();
  await expect(page.getByTestId('garment-name')).toContainText(name);
}
