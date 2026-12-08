import React from 'react';
import { RotateCcw, X } from 'lucide-react';

/** One-line confirmation with an Undo button, shown for a few seconds after a reversible action. */
export default function UndoToast({ toast, onUndo, onDismiss }) {
  if (!toast) return null;
  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 px-3 w-full max-w-md pointer-events-none" role="status" aria-live="polite">
      <div className="pointer-events-auto flex items-center gap-3 rounded-lg bg-slate-900 dark:bg-neutral-800 text-white shadow-xl border border-slate-700 dark:border-neutral-600 pl-4 pr-2 py-2">
        <span className="flex-1 min-w-0 text-sm truncate">{toast.message}</span>
        {onUndo && toast.undoable !== false && <button
          onClick={onUndo}
          className="flex items-center gap-1.5 px-2.5 py-1 rounded-md text-sm font-semibold text-indigo-200 dark:text-orange-400 hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <RotateCcw size={14} />
          Undo
        </button>}
        <button
          onClick={onDismiss}
          aria-label="Dismiss"
          className="p-1 rounded-md text-slate-300 hover:text-white hover:bg-white/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-white"
        >
          <X size={14} />
        </button>
      </div>
    </div>
  );
}
