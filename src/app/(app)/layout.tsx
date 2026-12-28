'use client';

/**
 * Shell de la aplicación: sesión, providers y destinos de navegación.
 * El aspecto según el tamaño de pantalla vive en AppFrame.
 */
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { AppProviders, useSession } from '@/components/providers';
import { ServiceWorkerRegister } from '@/components/sw-register';
import { CalendarIcon, HangerIcon, HomeIcon, PlusIcon, SparklesIcon, UserIcon } from '@/components/icons';
import { AppFrame } from '@/components/app-frame';
import { SyncBadge } from '@/components/sync-badge';
import { OfflineRouteCache } from '@/components/offline-route-cache';

const NAV_ITEMS = [
  { href: '/', label: 'Inicio', icon: HomeIcon, testId: 'nav-home' },
  { href: '/wardrobe', label: 'Armario', icon: HangerIcon, testId: 'nav-wardrobe' },
  { href: '/outfits', label: 'Conjuntos', icon: SparklesIcon, wideOnly: true, testId: 'nav-outfits' },
  { href: '/wardrobe/new', label: 'Añadir', labelSuffix: ' prenda', icon: PlusIcon, create: true, testId: 'nav-create' },
  { href: '/calendar', label: 'Calendario', icon: CalendarIcon, testId: 'nav-calendar' },
  { href: '/profile', label: 'Perfil', icon: UserIcon, atEnd: true, testId: 'nav-profile' },
] as const;

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <AppProviders>
      <AppShell>{children}</AppShell>
      <ServiceWorkerRegister />
    </AppProviders>
  );
}

function AppShell({ children }: { children: ReactNode }) {
  const { profile, loading } = useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    if (!loading && !profile) router.replace('/login');
  }, [loading, profile, router]);

  if (loading || !profile) {
    return (
      <div className="flex min-h-dvh items-center justify-center">
        <div
          className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent"
          role="status"
          aria-label="Cargando"
        />
      </div>
    );
  }

  const navItems = NAV_ITEMS.map((item) => ({
    ...item,
    active: item.href === '/' ? pathname === '/' : pathname.startsWith(item.href),
  }));

  return (
    <>
      <OfflineRouteCache userId={profile.userId} />
      <AppFrame brandHref="/" navItems={navItems} status={<SyncBadge />}>
        {children}
      </AppFrame>
    </>
  );
}
