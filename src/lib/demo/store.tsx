'use client';

/**
 * Estado de la demostración: solo memoria de React. Se conserva al navegar
 * entre secciones de /demo y se pierde al recargar.
 */
import {
  createContext,
  useContext,
  useReducer,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
} from 'react';
import { today } from '@/lib/domain/dates';
import { createDemoState, demoReducer, type DemoAction, type DemoState } from './reducer';

interface DemoStore {
  state: DemoState;
  dispatch: Dispatch<DemoAction>;
  /** Cambia con cada reinicio para descartar también el estado de las pantallas. */
  generation: number;
  reset: () => void;
}

const DemoContext = createContext<DemoStore | null>(null);
const subscribe = () => () => undefined;
const serverDay = () => null;

/** La fecha solo existe en el cliente: así el prerenderizado no fija el día del build. */
export function DemoProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const day = useSyncExternalStore<string | null>(subscribe, today, serverDay);
  return day ? <DemoStoreProvider day={day}>{children}</DemoStoreProvider> : fallback;
}

function DemoStoreProvider({ day, children }: { day: string; children: ReactNode }) {
  const [state, dispatch] = useReducer(demoReducer, day, createDemoState);
  const [generation, setGeneration] = useState(0);

  function reset(): void {
    dispatch({ type: 'reset' });
    setGeneration((current) => current + 1);
  }

  return (
    <DemoContext.Provider value={{ state, dispatch, generation, reset }}>
      {children}
    </DemoContext.Provider>
  );
}

export function useDemo(): DemoStore {
  const store = useContext(DemoContext);
  if (!store) throw new Error('useDemo requiere DemoProvider');
  return store;
}
