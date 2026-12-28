# Stack de My Closet

Actualización: 2026-12-28. Las versiones ejecutables están en `package.json`
y `pnpm-lock.yaml`; este documento resume sus funciones y entornos.

## Tecnologías

| Área | Tecnología | Versión fijada o familia |
|---|---|---|
| Runtime | Node.js LTS | 24.13.0 en archivos de versión y CI; engines >=24.13.0 |
| Gestor de paquetes | pnpm | 12.30.1, resuelta desde el tag estable latest y fijada en packageManager |
| Framework | Next.js App Router | 16.5.3 |
| Interfaz | React / React DOM | 19.3.1 |
| Lenguaje | TypeScript estricto | 5.9.3 |
| Estilos | Tailwind CSS | 4.x |
| Base y migraciones | Drizzle ORM / Drizzle Kit | 0.45.4 / 0.31.11 |
| PostgreSQL | Neon / postgres.js | PostgreSQL 18 en producción / 3.4.9 |
| Base aislada | better-sqlite3 | 13.2.0 |
| Offline | Dexie / dexie-react-hooks | 4.4.7 / 4.4.0 |
| Validación | Zod | 4.6.7 |
| OAuth y criptografía JOSE | jose | 6.3.1 |
| Correo | Nodemailer | 10.6.11 |
| Eliminación de fondo | IMG.LY background-removal | 1.7.0 |
| Inferencia en navegador | ONNX Runtime Web | 1.21.0 |
| Pruebas unitarias e integración | Vitest | 4.1.12 |
| E2E | Playwright | 1.62.1 |

La versión de pnpm se fija de forma exacta para evitar cambios de herramienta
entre instalaciones y builds. GitHub Actions y Playwright reutilizan esa versión;
no requieren una instalación global.

## Entornos

| Entorno | Datos | Imágenes | Correo y acceso externo |
|---|---|---|---|
| Producción | PostgreSQL en Neon main | Cloudinary | Proveedores de producción configurados en Vercel |
| Preview autorizado | Neon staging o rama temporal aislada | Prefijo de pruebas separado para imágenes nuevas | Variables y sesión separadas de producción |
| Local y pruebas aisladas | SQLite en `./data/` | LocalImageStorage | Correo capture y OAuth desactivado por defecto |

IndexedDB se usa en todos los entornos para la experiencia offline del navegador.
Una rama Git no selecciona la base: verificar endpoint, proyecto y rama Neon antes
de cualquier migración. `.env.local` puede contener staging autorizado;
`drizzle.config.ts` le da prioridad al ejecutar migraciones locales.

Las credenciales pertenecen a los gestores de secretos y archivos ignorados.
No publicar valores reales en documentación, fixtures o logs. No procesar
imágenes en servidor ni conectar terceros en desarrollo sin autorización.

## Limpieza de imágenes

Comportamiento: [ARCHITECTURE.md](ARCHITECTURE.md#cola-de-borrado-de-imágenes).
Configuración necesaria, sin aplicar ni validar todavía:

| Dónde | Nombre | Valor |
|---|---|---|
| Vercel | `ACCOUNT_DELETION_REMOTE_CLEANUP_ENABLED` | `false` por defecto; `true` permite borrar en Cloudinary |
| Vercel | `ACCOUNT_DELETION_WORKER_SECRET` | Secreto de 32 caracteres o más |
| Vercel | `CLOUDINARY_FOLDER_PREFIX` | `my-closet` en Production; `my-closet-staging` en el Preview de `develop`. Sin él, toda imagen de Cloudinary termina `BLOCKED`, sin reintento |
| GitHub Actions (secret) | `CLEANUP_ENDPOINT_URL` o `APP_URL` | URL `https://` del endpoint o de la app |
| GitHub Actions (secret) | `ACCOUNT_DELETION_WORKER_SECRET` | El mismo valor que en Vercel |

El workflow `Image cleanup` corre en `ubuntu-24.04` cada seis horas. GitHub solo
ejecuta los workflows programados desde la rama por defecto (`main`): si se fusiona
allí antes de configurar los secrets, la ejecución fallará cada seis horas.

## Desarrollo y comprobaciones

Para iniciar, instalar las dependencias con la versión fijada y ejecutar Next.js:

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm dev -- --port 3001
```

Las pruebas ordinarias usan SQLite, imágenes locales y correo capturado. Las
variables del proceso de prueba deben prevalecer sobre configuraciones reales.

```bash
pnpm typecheck
pnpm lint
pnpm test
PLAYWRIGHT_BROWSERS_PATH=./.playwright-browsers pnpm e2e
```

Los E2E usan un build de producción local. Los contratos PostgreSQL de CI usan
un contenedor aislado. Las pruebas reales de modelos y servicios externos
requieren habilitación explícita. Las cifras válidas son las de cada ejecución,
no una cantidad histórica escrita en el README.

## Licencias y assets

Las fotografías de `public/demo/` alimentan la demostración pública `/demo`, por lo
que sí se publican en producción. Son recortes WebP de 480 x 600 con canal alfa,
sin metadatos y de 70 KB como máximo. El fondo se eliminó en local con el modelo
de la propia app (el mismo del alta de prendas), seguido de limpieza manual con
`sharp` (perchas, soportes, restos de escena, etiquetas y marcas visibles). Los
originales no se versionan. Licencia y autoría consultadas el 2026-12-27:
[Unsplash License](https://unsplash.com/license) y
[Pexels License](https://www.pexels.com/license/).

| Archivo | Muestra | Autoría | Licencia | Origen |
|---|---|---|---|---|
| `camiseta-blanca.webp` | Camiseta blanca | mockupbee | Unsplash License | [Unsplash `4rUYuwJ2vGw`](https://unsplash.com/photos/4rUYuwJ2vGw) |
| `camisa-de-lino.webp` | Camisa de lino sin cuello | dayong tien | Pexels License | [Pexels `22441292`](https://www.pexels.com/photo/shirt-on-hanger-on-branch-22441292/) |
| `jersey-de-rayas.webp` | Jersey de rayas doblado | Dom J | Pexels License | [Pexels `45982`](https://www.pexels.com/photo/gray-and-black-striped-crew-neck-top-45982/) |
| `vaqueros-azules.webp` | Vaqueros rectos | Pesce Huang | Unsplash License | [Unsplash `nC4-PXzKZcI`](https://unsplash.com/photos/nC4-PXzKZcI) |
| `pantalon-negro.webp` | Pantalón negro doblado | TuanAnh Blue | Unsplash License | [Unsplash `h6PKsr0wDH4`](https://unsplash.com/photos/h6PKsr0wDH4) |
| `vestido-rojo.webp` | Vestido rojo | Marcelo Verfe | Pexels License | [Pexels `19895956`](https://www.pexels.com/photo/red-dress-on-hanger-19895956/) |
| `americana-negra.webp` | Americana negra | Victoria Priessnitz | Unsplash License | [Unsplash `VsCBt8j-qg4`](https://unsplash.com/photos/VsCBt8j-qg4) |
| `botin-de-cuero.webp` | Botín de cuero | roberto saborizado | Unsplash License | [Unsplash `o1P_ylA6t3k`](https://unsplash.com/photos/o1P_ylA6t3k) |
| `zapatillas-camel.webp` | Zapatillas camel | Ishaan Aggarwal | Pexels License | [Pexels `7926150`](https://www.pexels.com/photo/brown-and-white-sneakers-on-white-background-7926150/) |
| `bolso-granate.webp` | Bolso de asa granate | Muneeb Malhotra | Pexels License | [Pexels `22434764`](https://www.pexels.com/photo/red-bag-on-white-background-22434764/) |
| `gafas-redondas.webp` | Gafas de sol redondas | Alondra Lucia | Unsplash License | [Unsplash `tUyg4nIQHPk`](https://unsplash.com/photos/tUyg4nIQHPk) |
| `sombrero-de-paja.webp` | Sombrero de paja | Debby Hudson | Unsplash License | [Unsplash `nEhiF06YDRM`](https://unsplash.com/photos/nEhiF06YDRM) |

El pronóstico procede de Open-Meteo: su plan gratuito es solo para uso no
comercial, por debajo de 10.000 llamadas al día, y los datos tienen licencia
[CC BY 4.0](https://open-meteo.com/en/licence), que pide un enlace de atribución
junto a ellos. Las IP compartidas de proveedores como Vercel pueden limitarse
antes ([términos](https://open-meteo.com/en/terms), revisados el 2026-12-27).

Fotos de la pantalla de acceso (`public/login/`):

| Archivo | Uso | Autoría | Licencia | Origen |
|---|---|---|---|---|
| `phone.webp` | Teléfono | Thom Bradley | [Unsplash License](https://unsplash.com/license) | [Unsplash `mwa_nzFpnJw`](https://unsplash.com/photos/clothing-racks-with-neutral-toned-garments-mwa_nzFpnJw), recortada y convertida a WebP |

`tablet.webp` (tablet vertical) y `wide.webp` (pantallas apaisadas) son recortes de
`public/login-bg.jpg`, que ya estaba en el repositorio y cuyo origen sigue sin
documentar. El original se conserva, aunque la app ya no lo referencia.

Los iconos de la app son obra propia, generados por `scripts/generate-icons.mjs`
a partir de `public/icon.svg`.
