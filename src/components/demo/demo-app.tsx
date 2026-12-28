'use client';

import type { ReactNode } from 'react';
import { DemoProvider, useDemo } from '@/lib/demo/store';
import { DemoFrame } from './demo-frame';

export function DemoApp({ children }: { children: ReactNode }) {
  return (
    <DemoProvider fallback={<DemoFrame><DemoSkeleton /></DemoFrame>}>
      <ReadyFrame>{children}</ReadyFrame>
    </DemoProvider>
  );
}

function ReadyFrame({ children }: { children: ReactNode }) {
  const { generation, reset } = useDemo();
  return (
    <DemoFrame onReset={reset}>
      <div key={generation}>{children}</div>
    </DemoFrame>
  );
}

function DemoSkeleton() {
  return (
    <div role="status" aria-label="Preparando la demostración" className="grid grid-cols-2 gap-4 tablet:grid-cols-3 desktop:grid-cols-4">
      {Array.from({ length: 4 }, (_, index) => (
        <div key={index} className="aspect-[4/5] animate-pulse rounded-2xl bg-surface-alt" />
      ))}
    </div>
  );
}
