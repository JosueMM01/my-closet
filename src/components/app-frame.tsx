'use client';

/**
 * Marco de la aplicación, puramente visual: sin sesión, base de datos ni red.
 * Lo usan el layout real y la demo pública.
 *
 * - Teléfono (incluido en horizontal): cabecera y dock inferior.
 * - `tablet`: riel lateral de iconos.
 * - `desktop`: barra lateral; la cabecera se reubica como pie con el estado.
 *
 * Hay un solo <nav> y un solo elemento por destino; CSS decide la forma.
 * En el DOM (foco y lector de pantalla) el <nav> va después de <main> en el
 * teléfono y antes en tablet y escritorio.
 */
import clsx from 'clsx';
import Link from 'next/link';
import { useSyncExternalStore, type ComponentType, type ReactNode } from 'react';

export type AppNavItem = {
  label: string;
  icon: ComponentType<{ size?: number }>;
  /** Destino actual: resaltado y `aria-current="page"`. */
  active?: boolean;
  testId?: string;
  /** Acción principal de añadir. Solo se marca activa en tablet y escritorio. */
  create?: boolean;
  /** No aparece en el dock del teléfono. */
  wideOnly?: boolean;
  /** Anclado al final de la barra lateral. */
  atEnd?: boolean;
  /** Texto que completa la etiqueta solo en escritorio (p. ej. « prenda»). */
  labelSuffix?: string;
} & ({ href: string; onSelect?: never } | { href?: never; onSelect: () => void });

export interface AppFrameProps {
  brandHref: string;
  /** En orden del dock; en la barra lateral la acción `create` pasa al principio. */
  navItems: readonly AppNavItem[];
  /** Estado de sincronización o equivalente; se renderiza una sola vez. */
  status?: ReactNode;
  /** Aviso sobre el contenido. */
  banner?: ReactNode;
  /** Pie de la barra lateral; no se muestra en el teléfono. */
  footer?: ReactNode;
  children: ReactNode;
}

/** Debe coincidir con la variante `tablet` de globals.css. */
const WIDE_QUERY = '(min-width: 48rem) and (min-height: 30rem)';

function subscribeWide(onChange: () => void) {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/**
 * Indica si aplica la variante `tablet`. Solo para lo que CSS no puede:
 * orden del DOM (y con él del foco) y `aria-current`.
 */
export function useWideLayout(): boolean {
  return useSyncExternalStore(
    subscribeWide,
    () => window.matchMedia(WIDE_QUERY).matches,
    () => false,
  );
}

export function AppFrame({ brandHref, navItems, status, banner, footer, children }: AppFrameProps) {
  const wide = useWideLayout();
  const items = wide
    ? [...navItems.filter((item) => item.create), ...navItems.filter((item) => !item.create)]
    : navItems;
  // En la barra lateral «Añadir» gana a la sección que lo contiene.
  const creating = wide && navItems.some((item) => item.create && item.active);

  const navigation = (
    <nav
      aria-label="Principal"
      className="safe-bottom fixed inset-x-0 bottom-0 z-40 border-t border-border/60 bg-surface/95 shadow-[0_-4px_24px_rgba(0,0,0,0.04)] backdrop-blur tablet:right-auto tablet:top-0 tablet:flex tablet:w-[calc(5rem+env(safe-area-inset-left,0px))] tablet:flex-col tablet:overflow-y-auto tablet:overscroll-contain tablet:border-r tablet:border-t-0 tablet:pl-[env(safe-area-inset-left,0px)] tablet:pt-[env(safe-area-inset-top,0px)] tablet:shadow-none desktop:bottom-[calc(3.5rem+env(safe-area-inset-bottom,0px))] desktop:w-[calc(15.5rem+env(safe-area-inset-left,0px))] desktop:pb-0"
    >
      <Link
        href={brandHref}
        className="hidden h-16 shrink-0 items-center px-6 font-heading text-2xl font-bold tracking-tight text-primary desktop:flex"
      >
        My Closet
      </Link>
      <div className="mx-auto flex h-20 w-full max-w-4xl items-center justify-between px-4 sm:px-12 md:px-20 tablet:h-auto tablet:flex-1 tablet:shrink-0 tablet:flex-col tablet:justify-start tablet:gap-1 tablet:px-2 tablet:py-3 desktop:px-3 desktop:py-2">
        {items.map((item) =>
          item.create ? (
            <CreateItem key={item.label} item={item} active={wide && Boolean(item.active)} />
          ) : (
            <NavItem key={item.label} item={item} active={!creating && Boolean(item.active)} />
          ),
        )}
      </div>
      {footer ? <div className="hidden shrink-0 p-2 tablet:block desktop:px-3">{footer}</div> : null}
    </nav>
  );

  return (
    <div className="min-h-dvh pb-28 tablet:pb-0 tablet:pl-[calc(5rem+env(safe-area-inset-left,0px))] tablet:pr-[env(safe-area-inset-right,0px)] desktop:pl-[calc(15.5rem+env(safe-area-inset-left,0px))]">
      <header className="safe-top sticky top-0 z-30 bg-background/95 backdrop-blur border-b border-border/30 desktop:fixed desktop:bottom-0 desktop:left-0 desktop:top-auto desktop:z-[45] desktop:w-[calc(15.5rem+env(safe-area-inset-left,0px))] desktop:border-b-0 desktop:border-r desktop:border-t desktop:border-border/60 desktop:bg-surface/95 desktop:pb-[env(safe-area-inset-bottom,0px)] desktop:pl-[env(safe-area-inset-left,0px)] desktop:pt-0">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between px-6 tablet:max-w-none tablet:px-8 desktop:justify-start desktop:px-6">
          <Link
            href={brandHref}
            className="font-heading text-2xl font-bold tracking-tight text-primary desktop:hidden"
          >
            My Closet
          </Link>
          {status}
        </div>
      </header>

      {/* Dos huecos fijos: al cambiar de diseño se recoloca el <nav> y <main> no se toca. */}
      {wide ? navigation : null}

      {banner}

      <main className="mx-auto w-full max-w-5xl px-4 py-6 md:px-8 md:py-8 tablet:max-w-none tablet:pb-[calc(2rem+env(safe-area-inset-bottom,0px))] desktop:max-w-[80rem] desktop:px-10">
        {children}
      </main>

      {wide ? null : navigation}
    </div>
  );
}

function ItemControl({
  item,
  active,
  className,
  children,
}: {
  item: AppNavItem;
  active: boolean;
  className: string;
  children: ReactNode;
}) {
  const shared = {
    'data-testid': item.testId,
    'aria-current': active ? ('page' as const) : undefined,
    className,
  };
  if (item.href !== undefined) {
    return (
      <Link href={item.href} {...shared}>
        {children}
      </Link>
    );
  }
  return (
    <button type="button" onClick={item.onSelect} {...shared}>
      {children}
    </button>
  );
}

function NavItem({ item, active }: { item: AppNavItem; active: boolean }) {
  return (
    <ItemControl
      item={item}
      active={active}
      className={clsx(
        'h-full flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors py-2 px-3',
        'tablet:h-auto tablet:min-h-14 tablet:w-full tablet:shrink-0 tablet:rounded-xl tablet:px-1',
        'desktop:min-h-12 desktop:flex-row desktop:justify-start desktop:gap-3 desktop:px-3 desktop:text-sm',
        item.wideOnly ? 'hidden tablet:flex' : 'flex',
        item.atEnd && 'tablet:mt-auto',
        active
          ? 'text-primary tablet:bg-primary-soft'
          : 'text-text-muted hover:text-text-secondary tablet:text-text-secondary tablet:hover:bg-surface-alt tablet:hover:text-text-primary',
      )}
    >
      <item.icon size={22} />
      <span>{item.label}</span>
    </ItemControl>
  );
}

function CreateItem({ item, active }: { item: AppNavItem; active: boolean }) {
  return (
    <div
      className={clsx(
        'h-full items-center justify-center tablet:h-auto tablet:w-full tablet:shrink-0 tablet:pb-2',
        item.wideOnly ? 'hidden tablet:flex' : 'flex',
      )}
    >
      <ItemControl
        item={item}
        active={active}
        className={clsx(
          'flex flex-col items-center justify-center gap-1 transition-transform hover:scale-105 active:scale-95',
          'tablet:min-h-14 tablet:w-full tablet:rounded-xl',
          'desktop:h-12 desktop:min-h-12 desktop:flex-row desktop:gap-2 desktop:bg-primary desktop:text-white desktop:shadow-soft desktop:hover:scale-100 desktop:hover:bg-primary-hover',
          active && 'tablet:bg-primary-soft desktop:ring-2 desktop:ring-primary desktop:ring-offset-2',
        )}
      >
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-primary text-white shadow-soft transition-colors hover:bg-primary-hover desktop:h-auto desktop:w-auto desktop:bg-transparent desktop:shadow-none desktop:hover:bg-transparent">
          <item.icon size={22} />
        </div>
        <span className="text-[11px] font-medium text-text-muted tablet:text-text-secondary desktop:text-sm desktop:font-semibold desktop:text-white">
          {item.label}
          {item.labelSuffix ? <span className="hidden desktop:inline">{item.labelSuffix}</span> : null}
        </span>
      </ItemControl>
    </div>
  );
}
