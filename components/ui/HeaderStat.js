import React from 'react';

/**
 * One header counter that is also a filter: click to apply, click again to clear.
 * Neutral by default; `tone` colours the number only when it needs attention (red for overdue,
 * amber for due today), so a zero never shouts.
 */
export default function HeaderStat({ value, label, onClick, active = false, tone = 'neutral', title }) {
  const number = {
    neutral: 'text-slate-800 dark:text-neutral-100',
    danger: 'text-rose-600 dark:text-rose-400',
    warning: 'text-amber-600 dark:text-amber-400',
  }[tone] || 'text-slate-800 dark:text-neutral-100';

  return (
    <button
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className={`shrink-0 text-center px-2.5 py-1 rounded-lg border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500 ${
        active
          ? 'bg-indigo-50 dark:bg-orange-500/15 border-indigo-200 dark:border-orange-500/40'
          : 'border-transparent hover:bg-slate-100 dark:hover:bg-neutral-800'
      }`}
    >
      <span className={`block text-xl font-bold leading-tight tabular-nums ${number}`}>{value}</span>
      <span className="block text-xs text-slate-600 dark:text-neutral-400 whitespace-nowrap">{label}</span>
    </button>
  );
}
