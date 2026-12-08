import React from 'react';
import { CalendarClock, CalendarX2, CheckCircle2, Archive, X } from 'lucide-react';
import { dateFromToday } from '../../lib/board-helpers.mjs';

const ACTION = 'flex items-center gap-1.5 px-2.5 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-slate-700 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500';

/**
 * Shown while the board is in select mode (UX-02): act on many tasks at once. Every action is one
 * request, can be undone from the toast, and leaves select mode on so the next batch is quick.
 */
export default function BulkBar({ selectedCount, shownCount, onSelectAll, onClear, onApply, onExit, busy }) {
  const none = selectedCount === 0 || busy;
  return (
    <div role="toolbar" aria-label="Bulk actions" className="shrink-0 mb-4 flex items-center gap-2 flex-wrap rounded-xl border border-indigo-200 dark:border-orange-500/40 bg-indigo-50 dark:bg-orange-500/10 px-3 py-2">
      <span className="text-sm font-semibold text-slate-800 dark:text-neutral-100 tabular-nums" aria-live="polite">
        {selectedCount} selected
      </span>
      <button onClick={onSelectAll} disabled={busy || shownCount === 0 || selectedCount === shownCount} className="text-sm text-indigo-700 dark:text-orange-400 underline underline-offset-2 disabled:opacity-40 disabled:no-underline">
        Select all {shownCount} shown
      </button>
      {selectedCount > 0 && (
        <button onClick={onClear} disabled={busy} className="text-sm text-slate-600 dark:text-neutral-300 underline underline-offset-2">
          Clear
        </button>
      )}

      <span aria-hidden="true" className="w-px h-6 bg-indigo-200 dark:bg-orange-500/30 mx-1" />

      <span className="text-xs font-medium text-slate-600 dark:text-neutral-400">Due</span>
      <button className={ACTION} disabled={none} onClick={() => onApply({ dueDate: dateFromToday(1) }, 'Rescheduled to tomorrow')}>
        <CalendarClock size={14} /> Tomorrow
      </button>
      <button className={ACTION} disabled={none} onClick={() => onApply({ dueDate: dateFromToday(7) }, 'Rescheduled to next week')}>
        <CalendarClock size={14} /> Next week
      </button>
      <input
        type="date"
        aria-label="Reschedule selected tasks to a date"
        disabled={none}
        value=""
        onChange={(e) => { if (e.target.value) onApply({ dueDate: e.target.value }, 'Rescheduled'); }}
        className="px-2 py-1 text-sm rounded-lg border border-slate-200 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-slate-700 dark:text-neutral-200 disabled:opacity-40 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:focus:ring-orange-500"
      />
      <button className={ACTION} disabled={none} onClick={() => onApply({ dueDate: null }, 'Cleared the due date')}>
        <CalendarX2 size={14} /> No date
      </button>

      <span aria-hidden="true" className="w-px h-6 bg-indigo-200 dark:bg-orange-500/30 mx-1" />

      <button className={ACTION} disabled={none} onClick={() => onApply({ status: 'done' }, 'Marked done')}>
        <CheckCircle2 size={14} /> Mark done
      </button>
      <button className={ACTION} disabled={none} onClick={() => onApply({ archived: true }, 'Archived')}>
        <Archive size={14} /> Archive
      </button>

      <div className="flex-1" />
      <button onClick={onExit} className={ACTION} aria-label="Leave select mode">
        <X size={14} /> Done selecting
      </button>
    </div>
  );
}
