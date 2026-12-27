/** Origen ficticio: solo sirve para resolver rutas relativas como el navegador. */
const PLACEHOLDER_ORIGIN = 'http://return-path.invalid';
const MAX_RETURN_PATH_LENGTH = 512;

/**
 * Normaliza una ruta de retorno interna, o devuelve null si podría salir de la
 * aplicación.
 *
 * Comparar prefijos no basta: el navegador elimina tabuladores y saltos de
 * línea, trata `\` como `/` y resuelve segmentos `.`; así, `/<tab>/host` y
 * `/.//host` acaban siendo `//host`. Por eso se valida la URL ya resuelta y se
 * devuelve esa forma, no el texto recibido.
 */
export function parseReturnPath(value: string | null | undefined): string | null {
  if (!value?.startsWith('/') || value.length > MAX_RETURN_PATH_LENGTH) return null;
  try {
    const url = new URL(value, PLACEHOLDER_ORIGIN);
    if (url.origin !== PLACEHOLDER_ORIGIN) return null;
    const path = `${url.pathname}${url.search}${url.hash}`;
    return path.startsWith('//') ? null : path;
  } catch {
    return null;
  }
}
