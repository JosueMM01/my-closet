/**
 * Aislamiento de /demo: recorre los imports estáticos y dinámicos (sin contar
 * los de solo tipos) y comprueba que nada alcance almacenamiento, sesión,
 * sincronización o servidor.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

const ROOT = process.cwd();
const SRC = path.join(ROOT, 'src');

const FORBIDDEN_PACKAGES = /^(dexie|dexie-react-hooks)(\/|$)/;
const FORBIDDEN_FILES = [
  /^src\/lib\/local\/(?!queries\.ts$)/,
  /^src\/lib\/(api|auth|account|admin)(\/|\.tsx?$)/,
  /^src\/lib\/weather\/(local|sync)\.ts$/,
  /^src\/server\//,
  /^src\/components\/(providers|sw-register)\.tsx$/,
];
const FORBIDDEN_NAMES = new Set([
  'fetch', 'indexedDB', 'localStorage', 'sessionStorage', 'caches', 'sendBeacon', 'XMLHttpRequest', 'WebSocket', 'cookie',
]);

const relative = (file: string) => path.relative(ROOT, file).split(path.sep).join('/');
const parse = (file: string, code: string) => ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);

function listSources(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) return listSources(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

function isTypeOnly(node: ts.ImportDeclaration | ts.ExportDeclaration): boolean {
  if (ts.isExportDeclaration(node)) return node.isTypeOnly;
  const clause = node.importClause;
  if (!clause) return false;
  if (clause.phaseModifier === ts.SyntaxKind.TypeKeyword) return true;
  const bindings = clause.namedBindings;
  return !clause.name && bindings !== undefined && ts.isNamedImports(bindings)
    && bindings.elements.length > 0 && bindings.elements.every((element) => element.isTypeOnly);
}

function importsOf(file: string, code: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier
      && ts.isStringLiteral(node.moduleSpecifier) && !isTypeOnly(node)) {
      found.push(node.moduleSpecifier.text);
    }
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword
      || (ts.isIdentifier(node.expression) && node.expression.text === 'require'))) {
      const [argument] = node.arguments;
      // Un import calculado no se puede auditar: cuenta como violación.
      found.push(argument && ts.isStringLiteralLike(argument) ? argument.text : '<dinámico>');
    }
    ts.forEachChild(node, visit);
  };
  visit(parse(file, code));
  return found;
}

function forbiddenNames(file: string, code: string): string[] {
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && FORBIDDEN_NAMES.has(node.text)) found.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(parse(file, code));
  return found;
}

/** Devuelve la ruta del módulo local, null si es un paquete externo o un estilo. */
function resolveLocal(from: string, specifier: string): string | null {
  if (!specifier.startsWith('.') && !specifier.startsWith('@/')) return null;
  if (specifier.endsWith('.css')) return null;
  const base = specifier.startsWith('@/')
    ? path.join(SRC, specifier.slice(2))
    : path.resolve(path.dirname(from), specifier);
  const match = ['', '.ts', '.tsx', '/index.ts', '/index.tsx']
    .map((suffix) => `${base}${suffix}`)
    .find((candidate) => existsSync(candidate) && statSync(candidate).isFile());
  if (!match) throw new Error(`Import sin resolver: ${specifier} desde ${relative(from)}`);
  return match;
}

/** `overrides` sustituye el contenido de un archivo para los controles negativos. */
function audit(entries: string[], overrides = new Map<string, string>()) {
  const reached = new Set<string>();
  const violations: string[] = [];
  const pending = [...entries];
  while (pending.length > 0) {
    const file = pending.pop();
    if (!file || reached.has(file)) continue;
    reached.add(file);
    const name = relative(file);
    const code = overrides.get(file) ?? readFileSync(file, 'utf8');
    if (FORBIDDEN_FILES.some((pattern) => pattern.test(name))) violations.push(`módulo ${name}`);
    violations.push(...forbiddenNames(file, code).map((used) => `${used} en ${name}`));
    for (const specifier of importsOf(file, code)) {
      if (specifier === '<dinámico>' || FORBIDDEN_PACKAGES.test(specifier)) {
        violations.push(`${specifier} desde ${name}`);
        continue;
      }
      const local = resolveLocal(file, specifier);
      if (local) pending.push(local);
    }
  }
  return { reached: [...reached].map(relative), violations };
}

describe('aislamiento de /demo', () => {
  it('no alcanza Dexie, sesión, sincronización ni servidor', () => {
    // El layout raíz envuelve también a /demo (solo aporta la instalación PWA, sin almacenamiento ni red).
    const { reached, violations } = audit([
      ...listSources(path.join(SRC, 'app/demo')),
      path.join(SRC, 'app/layout.tsx'),
    ]);
    expect(violations).toEqual([]);
    expect(reached).toEqual(expect.arrayContaining([
      'src/app/demo/page.tsx',
      'src/lib/demo/store.tsx',
      'src/lib/local/queries.ts',
      'src/components/app-frame.tsx',
      'src/components/ui.tsx',
    ]));
  });

  it('control negativo: una pantalla real sí se detecta', () => {
    const { violations } = audit([path.join(SRC, 'app/(app)/wardrobe/page.tsx')]);
    expect(violations).toEqual(expect.arrayContaining([
      'módulo src/components/providers.tsx',
      'módulo src/lib/local/db.ts',
    ]));
    expect(violations.some((violation) => violation.startsWith('dexie-react-hooks desde '))).toBe(true);
  });

  it('control negativo: detecta red y almacenamiento en un componente compartido', () => {
    const shared = path.join(SRC, 'components/ui.tsx');
    const tainted = `${readFileSync(shared, 'utf8')}\nvoid fetch('/api/sync/push'); localStorage.clear();`;
    const { violations } = audit([path.join(SRC, 'app/demo/page.tsx')], new Map([[shared, tainted]]));
    expect(violations).toEqual(['fetch en src/components/ui.tsx', 'localStorage en src/components/ui.tsx']);
  });

  it('control negativo: detecta imports dinámicos y APIs de red o almacenamiento', () => {
    const fixture = "import type { A } from 'dexie';\nexport const load = () => import('@/lib/local/db');\n"
      + "window.fetch('/api/sync'); localStorage.clear(); document.cookie = '';";
    expect(importsOf('fixture.ts', fixture)).toEqual(['@/lib/local/db']);
    expect(forbiddenNames('fixture.ts', fixture)).toEqual(['fetch', 'localStorage', 'cookie']);
  });
});
