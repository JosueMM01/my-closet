import { describe, expect, it } from 'vitest';
import { parseReturnPath } from '@/lib/domain/return-path';

describe('ruta de retorno tras iniciar sesión', () => {
  it.each([
    '/',
    '/profile',
    '/wardrobe/new?from=home#photo',
    '/share/wardrobe/abcdef0123456789abcdef0123456789',
    '/login?reauth=1&next=%2Fprofile',
  ])('conserva la ruta interna %s', (path) => {
    expect(parseReturnPath(path)).toBe(path);
  });

  it.each([
    ['URL absoluta', 'https://evil.example'],
    ['esquema javascript', 'javascript:alert(1)'],
    ['doble barra', '//evil.example'],
    ['barra invertida', '/\\evil.example'],
    ['tabulador', '/\t/evil.example'],
    ['salto de línea', '/\n/evil.example'],
    ['retorno de carro', '/\r/evil.example'],
    ['tabulador inicial', '\t//evil.example'],
    ['segmento actual', '/.//evil.example'],
    ['segmento actual codificado', '/%2e//evil.example'],
    ['segmento padre', '/profile/..//evil.example'],
    ['ruta relativa', 'profile'],
    ['texto vacío', ''],
    ['ausente', null],
    ['demasiado larga', `/${'a'.repeat(512)}`],
  ])('rechaza %s', (_name, value) => {
    expect(parseReturnPath(value)).toBeNull();
  });
});
