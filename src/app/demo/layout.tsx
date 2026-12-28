import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { DemoApp } from '@/components/demo/demo-app';

export const metadata: Metadata = {
  title: 'Demostración',
  description: 'Recorre My Closet con datos de ejemplo, sin cuenta.',
  robots: { index: false, follow: false },
};

/** Ruta pública aislada: no monta sesión, IndexedDB, sincronización ni service worker. */
export default function DemoLayout({ children }: { children: ReactNode }) {
  return <DemoApp>{children}</DemoApp>;
}
