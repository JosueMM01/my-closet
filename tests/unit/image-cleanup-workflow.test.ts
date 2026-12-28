import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const workflow = readFileSync(new URL('../../.github/workflows/image-cleanup.yml', import.meta.url), 'utf8')
  .replace(/\r\n/g, '\n');

describe('contrato del workflow de limpieza de imágenes', () => {
  it('se programa cada seis horas, admite ejecución manual y no se solapa', () => {
    expect(workflow).toContain("- cron: '17 */6 * * *'");
    expect(workflow).toMatch(/^ {2}workflow_dispatch:$/m);
    expect(workflow).toContain('permissions: {}');
    expect(workflow).toContain('cancel-in-progress: false');
    expect(workflow).toContain('runs-on: ubuntu-24.04');
  });

  it('usa solo sus tres secrets y no descarga ni instala nada', () => {
    const secrets = [...workflow.matchAll(/secrets\.([A-Z0-9_]+)/g)].map((match) => match[1]);
    expect(secrets.sort()).toEqual(['ACCOUNT_DELETION_WORKER_SECRET', 'APP_URL', 'CLEANUP_ENDPOINT_URL']);
    expect(workflow).not.toContain('uses:');
    expect(workflow).not.toContain('vars.');
  });

  it('exige configuración válida y HTTPS antes de enviar la petición', () => {
    expect(workflow).toContain('set -euo pipefail');
    expect(workflow).toContain('-ge 32');
    expect(workflow).toContain('"$endpoint" == https://*');
    expect(workflow).toContain('/api/internal/account-deletions/cleanup');
    expect(workflow.indexOf('https://*')).toBeLessThan(workflow.indexOf('curl '));
  });

  it('hace como máximo 10 POST con tiempos límite y sin seguir redirecciones', () => {
    expect(workflow).toContain('for batch in {1..10}; do');
    expect(workflow).toContain('--request POST');
    expect(workflow).toContain('--connect-timeout 10');
    const maxTime = Number(/--max-time (\d+)/.exec(workflow)?.[1]);
    const jobMinutes = Number(/timeout-minutes: (\d+)/.exec(workflow)?.[1]);
    expect(maxTime).toBeGreaterThan(60);
    expect(jobMinutes * 60).toBeGreaterThan(10 * maxTime);
    expect(workflow).not.toMatch(/--location|\s-[a-zA-Z]*L[a-zA-Z]*\s/);
  });

  it('falla ante errores y termina cuando no queda nada', () => {
    expect(workflow).toContain('"$status" == "200"');
    expect(workflow).toContain('"$failed" == "0"');
    expect(workflow).toMatch(/if \[\[ "\$completed" == "0" \]\]; then\n[^\n]*\n\s*exit 0/);
    expect(workflow).toContain('próxima ejecución');
  });

  it('no expone el secreto, la URL ni el cuerpo de la respuesta', () => {
    expect(workflow).not.toMatch(/set -[a-z]*x|xtrace|--verbose|--trace|--show-error/);
    expect(workflow).toContain('--header "@$header_file"');
    expect(workflow).toContain('umask 077');
    expect(workflow).toContain('trap \'rm -f "$header_file" "$body_file"\' EXIT');
    // The secret is only written to the private header file.
    expect(workflow.split('\n').filter((line) => /\$\{?secret\b/.test(line)).map((line) => line.trim()))
      .toEqual(['printf \'Authorization: Bearer %s\\n\' "$secret" > "$header_file"']);
    const printed = workflow.split('\n').filter((line) => /^\s*(echo|fail|cat)\b|\|\| fail/.test(line));
    expect(printed.length).toBeGreaterThan(5);
    for (const line of printed) {
      const message = line.slice(line.search(/echo|fail|cat/));
      expect(message).not.toMatch(/\$\{?(secret|endpoint|base|APP_URL|CLEANUP_ENDPOINT_URL|ACCOUNT_DELETION_WORKER_SECRET|body_file|header_file|counts)\b/);
    }
    expect(workflow).not.toMatch(/\bcat\b/);
  });
});
