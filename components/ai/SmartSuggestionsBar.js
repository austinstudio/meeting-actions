import React, { useState, useEffect, useRef } from 'react';
import { Sparkles, ChevronUp, ChevronDown, AlertTriangle, Star, MessageCircle, Eye } from 'lucide-react';

const TYPE_CONFIG = {
  OVERDUE_REMINDER: {
    icon: AlertTriangle,
    label: 'Overdue',
    borderColor: 'border-l-rose-500',
    iconColor: 'text-rose-500 dark:text-rose-400',
    bgColor: 'bg-rose-50 dark:bg-rose-950/30',
  },
  PRIORITY_RECOMMENDATION: {
    icon: Star,
    label: 'Priority',
    borderColor: 'border-l-amber-500',
    iconColor: 'text-amber-500 dark:text-amber-400',
    bgColor: 'bg-amber-50 dark:bg-amber-950/30',
  },
  FOLLOW_UP_NUDGE: {
    icon: MessageCircle,
    label: 'Follow-up',
    borderColor: 'border-l-blue-500',
    iconColor: 'text-blue-500 dark:text-blue-400',
    bgColor: 'bg-blue-50 dark:bg-blue-950/30',
  },
};

/**
 * Fetches the AI suggestions once the tasks are loaded, and holds the open/dismissed state shared by
 * the button in the filter row and the panel above the board.
 */
export function useSuggestions(tasks, loading) {
  const [suggestions, setSuggestions] = useState([]);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);
  const [hasFetched, setHasFetched] = useState(false);

  useEffect(() => {
    if (hasFetched || loading) return;

    const activeTasks = tasks.filter(t => !t.deleted && !t.archived && t.status !== 'done');
    if (activeTasks.length === 0) return;

    const fetchSuggestions = async () => {
      setIsLoading(true);
      setHasFetched(true);

      try {
        const res = await fetch('/api/suggestions');
        if (!res.ok) throw new Error('Failed to fetch');
        const data = await res.json();
        setSuggestions(data.suggestions || []);
      } catch (err) {
        console.error('Failed to fetch suggestions:', err);
      } finally {
        setIsLoading(false);
      }
    };

    fetchSuggestions();
  }, [tasks, loading, hasFetched]);

  const available = !isDismissed && (isLoading || suggestions.length > 0);
  return {
    suggestions, isLoading, available,
    isExpanded: available && isExpanded,
    toggle: () => setIsExpanded(open => !open),
    collapse: () => setIsExpanded(false),
    dismiss: () => setIsDismissed(true),
  };
}

/** The button in the filter row. It sits in the page flow, so it never covers a card (UX-18). */
export function SuggestionsButton({ state }) {
  const { suggestions, isLoading, available, isExpanded, toggle } = state;
  if (!available) return null;
  return (
    <button
      onClick={toggle}
      aria-expanded={isExpanded}
      aria-controls="ai-suggestions-panel"
      className={`flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg border transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500 ${
        isExpanded
          ? 'bg-indigo-100 dark:bg-orange-500/20 border-indigo-200 dark:border-orange-500/40 text-indigo-700 dark:text-orange-500 font-medium'
          : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 text-slate-600 dark:text-neutral-300 hover:border-slate-300 dark:hover:border-neutral-600'
      }`}
    >
      <Sparkles size={16} className={isLoading ? 'motion-safe:animate-pulse' : ''} />
      <span className="hidden sm:inline">{isLoading ? 'Thinking…' : 'AI Suggestions'}</span>
      {!isLoading && suggestions.length > 0 && (
        <span className="flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-slate-200 dark:bg-neutral-700 text-slate-700 dark:text-neutral-200 text-xs font-bold">
          {suggestions.length}
        </span>
      )}
      {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
    </button>
  );
}

/**
 * The suggestions themselves, as a block above the board. Opening it pushes the board down instead of
 * floating over the columns and the sidebar footer.
 */
export default function SuggestionsPanel({ state, tasks, onEditTask }) {
  const { suggestions, isLoading, isExpanded, collapse, dismiss } = state;
  const scrollRef = useRef(null);

  const handleViewTask = (suggestion) => {
    if (!suggestion.taskIds?.length) return;
    const task = tasks.find(t => t.id === suggestion.taskIds[0]);
    if (task) onEditTask(task);
  };

  if (!isExpanded) return null;

  return (
    <div id="ai-suggestions-panel" className="shrink-0 mb-4">
      <div className="bg-white dark:bg-neutral-900 rounded-xl border border-slate-200 dark:border-neutral-800 shadow-sm">
        {/* Header */}
        <div className="flex items-center justify-between px-4 py-2 border-b border-slate-100 dark:border-neutral-800">
          <div className="flex items-center gap-2">
            <Sparkles size={14} className="text-slate-500 dark:text-neutral-400" />
            <h2 className="text-sm font-semibold text-slate-700 dark:text-neutral-200">
              AI Suggestions
            </h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={dismiss}
              className="px-2 py-1 text-xs text-slate-500 dark:text-neutral-400 hover:text-slate-700 dark:hover:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors"
              title="Hide suggestions until the page is reloaded"
            >
              Dismiss
            </button>
            <button
              onClick={collapse}
              className="p-1.5 text-slate-500 dark:text-neutral-400 hover:text-slate-700 dark:hover:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors"
              title="Collapse"
              aria-label="Collapse suggestions"
            >
              <ChevronUp size={16} />
            </button>
          </div>
        </div>

        {/* Cards */}
        <div
          ref={scrollRef}
          className="flex gap-3 p-3 overflow-x-auto snap-x snap-mandatory scrollbar-hide"
        >
          {isLoading ? (
            // Skeleton cards
            <>
              {[1, 2, 3].map(i => (
                <div
                  key={i}
                  className="flex-shrink-0 w-64 md:w-72 rounded-lg border border-slate-100 dark:border-neutral-800 p-3 border-l-4 border-l-slate-200 dark:border-l-neutral-700 snap-start motion-safe:animate-pulse"
                >
                  <div className="flex items-center gap-2 mb-2">
                    <div className="w-4 h-4 rounded bg-slate-200 dark:bg-neutral-700" />
                    <div className="h-3 w-16 rounded bg-slate-200 dark:bg-neutral-700" />
                  </div>
                  <div className="h-4 w-full rounded bg-slate-200 dark:bg-neutral-700 mb-2" />
                  <div className="h-3 w-3/4 rounded bg-slate-100 dark:bg-neutral-800" />
                </div>
              ))}
            </>
          ) : (
            suggestions.map((suggestion, index) => {
              const config = TYPE_CONFIG[suggestion.type] || TYPE_CONFIG.PRIORITY_RECOMMENDATION;
              const IconComponent = config.icon;

              return (
                <div
                  key={index}
                  className={`flex-shrink-0 w-64 md:w-72 rounded-lg border border-slate-100 dark:border-neutral-800 p-3 border-l-4 ${config.borderColor} ${config.bgColor} snap-start hover:shadow-md transition-shadow`}
                >
                  <div className="flex items-center gap-2 mb-1.5">
                    <IconComponent size={14} className={config.iconColor} />
                    <span className={`text-xs font-medium ${config.iconColor}`}>
                      {config.label}
                    </span>
                  </div>
                  <h3 className="text-sm font-medium text-slate-800 dark:text-neutral-100 mb-1 line-clamp-1">
                    {suggestion.title}
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-neutral-400 mb-2.5 line-clamp-2">
                    {suggestion.description}
                  </p>
                  {suggestion.taskIds?.length > 0 && (
                    <button
                      onClick={() => handleViewTask(suggestion)}
                      className="flex items-center gap-1 text-xs font-medium text-indigo-600 dark:text-orange-500 hover:text-indigo-700 dark:hover:text-orange-400 transition-colors"
                    >
                      <Eye size={12} />
                      View Task
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
