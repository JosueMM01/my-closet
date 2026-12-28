'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { AppFrame, type AppNavItem } from '@/components/app-frame';
import { CalendarIcon, HangerIcon, ShirtIcon, SparklesIcon } from '@/components/icons';
import { LegalLinks } from '@/components/legal-links';

const SECTIONS = [
  { href: '/demo', label: 'Armario', icon: HangerIcon },
  { href: '/demo/conjuntos', label: 'Conjuntos', icon: ShirtIcon },
  { href: '/demo/sugerencias', label: 'Sugerencias', icon: SparklesIcon },
  { href: '/demo/calendario', label: 'Calendario', icon: CalendarIcon },
] as const;

export function DemoFrame({ children, onReset }: { children: ReactNode; onReset?: () => void }) {
  const pathname = usePathname();
  const navItems: AppNavItem[] = SECTIONS.map((section) => ({
    ...section,
    active: pathname === section.href,
  }));

  return (
    <AppFrame
      brandHref="/demo"
      navItems={navItems}
      status={
        <span className="rounded-full bg-surface-alt px-3 py-1 text-xs font-semibold text-text-secondary">
          Demostración
        </span>
      }
      banner={
        <aside aria-label="Modo demostración" className="border-b border-border bg-primary-soft">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-1 md:px-8">
            <p className="text-sm text-text-primary">Modo demostración: los cambios no se guardan</p>
            <div className="ml-auto flex items-center gap-1">
              <button
                type="button"
                onClick={onReset}
                disabled={!onReset}
                className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold text-primary hover:bg-surface disabled:opacity-50"
              >
                Reiniciar
              </button>
              <Link
                href="/login"
                prefetch={false}
                className="inline-flex min-h-11 items-center rounded-full border border-primary px-4 text-sm font-semibold text-primary hover:bg-surface"
              >
                Entrar
              </Link>
            </div>
          </div>
        </aside>
      }
    >
      {children}
      <footer className="mt-10 border-t border-border/60 pt-3">
        <LegalLinks />
      </footer>
    </AppFrame>
  );
}
