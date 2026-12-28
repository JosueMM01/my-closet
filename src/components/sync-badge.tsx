'use client';

/**
 * Indicador de sincronización. Vive aparte del kit base porque depende de
 * los providers (Dexie + motor de sync) y el kit debe poder usarse sin ellos.
 */
import { CloudOffIcon, CloudSyncIcon, WarningIcon } from './icons';
import { useSync } from './providers';

export function SyncBadge() {
  return (
    <span
      data-testid="sync-badge"
      className="inline-flex items-center gap-1.5 rounded-full bg-surface-alt px-3 py-1 text-xs font-medium text-text-secondary"
    >
      <SyncBadgeContent />
    </span>
  );
}

function SyncBadgeContent() {
  const { stats, running, online } = useSync();
  if (!online) {
    return (
      <>
        <CloudOffIcon size={14} />
        Sin conexión · {stats.pending} pendiente{stats.pending === 1 ? '' : 's'}
      </>
    );
  }
  if (stats.failed > 0) {
    return (
      <>
        <WarningIcon size={14} className="text-warning" />
        {stats.failed} sin sincronizar
      </>
    );
  }
  if (running || stats.syncing > 0) {
    return (
      <>
        <CloudSyncIcon size={14} className="animate-pulse" />
        Sincronizando…
      </>
    );
  }
  if (stats.pending > 0) {
    return (
      <>
        <CloudSyncIcon size={14} />
        {stats.pending} pendiente{stats.pending === 1 ? '' : 's'}
      </>
    );
  }
  return (
    <>
      <CloudSyncIcon size={14} className="text-success" />
      Sincronizado
    </>
  );
}
