import React, { useEffect, useState } from 'react';
import { RefreshCw, AlertTriangle } from 'lucide-react';
import { syncStatus } from '../../lib/board-helpers.mjs';

/**
 * Refresh button with a relative "Synced 5 min ago" that ticks on its own, turns amber when the
 * data is older than 15 minutes, and says so when the last sync failed.
 */
export default function SyncStatus({ lastSynced, loading, error, onRefresh }) {
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => { setNow(new Date()); }, [lastSynced, loading]);

  const { label, stale } = syncStatus(lastSynced, now);
  const state = loading ? 'syncing' : error ? 'error' : stale ? 'stale' : 'fresh';
  const text = { syncing: 'Syncing…', error: 'Sync failed', stale: label, fresh: label }[state];
  const hint = { syncing: null, error: 'Retry', stale: 'Refresh', fresh: null }[state];
  const tone = {
    syncing: 'text-slate-500 dark:text-neutral-400',
    error: 'text-rose-700 dark:text-rose-400',
    stale: 'text-amber-700 dark:text-amber-400',
    fresh: 'text-slate-500 dark:text-neutral-400',
  }[state];
  const exact = lastSynced ? `Last synced ${lastSynced.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Not synced yet';

  return (
    <button
      onClick={onRefresh}
      disabled={loading}
      title={`${exact}. Click to refresh.`}
      aria-label={`${text}. ${hint || 'Refresh'}`}
      className={`flex items-center gap-2 p-2 rounded-lg transition-colors hover:bg-slate-100 dark:hover:bg-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500 ${tone}`}
    >
      {state === 'error'
        ? <AlertTriangle size={20} />
        : <RefreshCw size={20} className={loading ? 'animate-spin' : ''} />}
      <span className="hidden lg:block text-left text-xs leading-tight whitespace-nowrap">
        <span className="block">{text}</span>
        {hint && <span className="block font-semibold underline underline-offset-2">{hint}</span>}
      </span>
    </button>
  );
}
