import React, { useState, useRef, useEffect } from 'react';
import { User, Clock, CheckCircle2, ArrowRight, Trash2, Pencil, Pin, X, RotateCcw, RefreshCw, Github, AlertTriangle, Package } from 'lucide-react';
import { priorityColors, TAG_COLORS, isCurrentUser } from '../constants';
import { parseDueDate, daysLate, lateLabel } from '../../lib/board-helpers.mjs';

export function GithubResolutionBadge({ task }) {
  if (!task.githubIssueNumber) return null;

  const resolution = task.githubResolution;
  let Icon = Github;
  let classes = 'bg-slate-100 text-slate-500 dark:bg-neutral-800 dark:text-neutral-400';
  let label = `#${task.githubIssueNumber}`;
  let title = `GitHub issue #${task.githubIssueNumber} — pending auto-implement`;

  if (resolution?.outcome === 'success') {
    Icon = CheckCircle2;
    classes = 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400';
    label = `#${task.githubIssueNumber} fixed`;
    title = resolution.summary || 'Auto-implemented successfully';
  } else if (resolution?.outcome === 'failed') {
    Icon = AlertTriangle;
    classes = 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-400';
    label = `#${task.githubIssueNumber} failed`;
    title = resolution.summary || 'Auto-implementation failed';
  } else if (resolution?.outcome === 'needs_clarification') {
    Icon = AlertTriangle;
    classes = 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400';
    label = `#${task.githubIssueNumber} ?`;
    title = resolution.analysis || 'Bot needs clarification on this issue';
  } else if (resolution?.outcome === 'needs_deps') {
    Icon = Package;
    classes = 'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-400';
    label = `#${task.githubIssueNumber} deps`;
    title = resolution.summary || 'Needs allow-deps label to proceed';
  }

  return (
    <span
      className={`inline-flex items-center gap-1 text-xs px-1.5 py-0.5 rounded-full ${classes}`}
      title={title}
    >
      <Icon size={10} />
      <span>{label}</span>
    </span>
  );
}

export function TagBadge({ tag, onRemove, small = false }) {
  const tagKey = tag.toLowerCase();
  const colors = TAG_COLORS[tagKey] || TAG_COLORS.default;

  return (
    <span className={`inline-flex items-center gap-1 ${small ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-xs'} rounded-full ${colors.bg} ${colors.text} border ${colors.border} shadow-sm font-medium`}>
      #{tag}
      {onRemove && (
        <button onClick={(e) => { e.stopPropagation(); onRemove(tag); }} className="hover:opacity-70">
          <X size={small ? 10 : 12} />
        </button>
      )}
    </span>
  );
}

export function SubtaskProgress({ subtasks = [], compact = false }) {
  const completed = subtasks.filter(s => s.completed).length;
  const total = subtasks.length;
  const percentage = total > 0 ? (completed / total) * 100 : 0;

  if (total === 0) return null;

  return (
    <div className={`flex items-center gap-2 ${compact ? 'text-[10px]' : 'text-xs'}`}>
      <div className={`flex-1 ${compact ? 'h-1' : 'h-1.5'} bg-slate-200 dark:bg-neutral-800 rounded-full overflow-hidden`}>
        <div
          className={`h-full rounded-full transition-all ${percentage === 100 ? 'bg-emerald-500' : 'bg-indigo-500'}`}
          style={{ width: `${percentage}%` }}
        />
      </div>
      <span className="text-slate-500 dark:text-neutral-400 whitespace-nowrap">
        {completed}/{total}
      </span>
    </div>
  );
}

export function DueDateBadge({ dueDate, status, onChangeDueDate }) {
  const [showDatePicker, setShowDatePicker] = useState(false);
  const pickerRef = useRef(null);

  // Local calendar date (lib/board-helpers.mjs): `new Date('YYYY-MM-DD')` is UTC midnight, which made a
  // task due today read as overdue in US zones, and a task with no date read as due in 1970.
  const date = parseDueDate(dueDate);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const nextWeek = new Date(today);
  nextWeek.setDate(nextWeek.getDate() + 7);

  const isCompleted = status === 'done';
  const late = date && !isCompleted ? daysLate(dueDate) : 0;
  const isOverdue = late > 0;
  const isToday = !!date && date.getTime() === today.getTime();
  const isTomorrow = !!date && date.getTime() === tomorrow.getTime();
  const isThisWeek = !!date && date > today && date <= nextWeek;

  // Click outside to close date picker
  useEffect(() => {
    if (!showDatePicker) return;
    const handleClickOutside = (e) => {
      if (pickerRef.current && !pickerRef.current.contains(e.target)) {
        setShowDatePicker(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [showDatePicker]);

  const dateText = date ? date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : null;
  let label = dateText || 'No date';
  let classes = 'text-slate-500 dark:text-neutral-400';

  if (!date) {
    classes = 'text-slate-500 dark:text-neutral-400';
  } else if (isCompleted) {
    classes = 'text-slate-500 dark:text-neutral-400';
  } else if (isOverdue) {
    // Static, and says how late: with most of the board overdue, a pulsing "Overdue" on every card
    // signalled nothing (UX-01).
    label = lateLabel(late);
    classes = 'bg-rose-50 dark:bg-rose-500/15 text-rose-700 dark:text-rose-400 px-2 py-0.5 rounded-full font-medium';
  } else if (isToday) {
    label = 'Due Today';
    classes = 'bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400 px-2 py-0.5 rounded-full';
  } else if (isTomorrow) {
    label = 'Tomorrow';
    classes = 'bg-blue-50 dark:bg-blue-500/20 text-blue-600 dark:text-blue-400 px-2 py-0.5 rounded-full';
  } else if (isThisWeek) {
    classes = 'text-blue-600 dark:text-blue-400';
  }

  const canEdit = (isOverdue || (!date && !isCompleted)) && !!onChangeDueDate;
  const hint = isOverdue
    ? `Was due ${dateText}${canEdit ? '. Click to reschedule' : ''}`
    : !date && canEdit ? 'Click to set a due date' : undefined;

  const handleClick = (e) => {
    if (!canEdit) return;
    e.stopPropagation();
    setShowDatePicker(true);
  };

  const handleDateChange = (e) => {
    e.stopPropagation();
    const newDate = e.target.value;
    if (newDate) {
      onChangeDueDate(newDate);
      setShowDatePicker(false);
    }
  };

  return (
    <div className="relative" ref={pickerRef}>
      <div
        onClick={handleClick}
        className={`flex items-center gap-1 text-xs whitespace-nowrap ${classes} ${canEdit ? 'cursor-pointer hover:opacity-80' : ''}`}
        title={hint}
      >
        <Clock size={12} />
        {label}
      </div>
      {showDatePicker && (
        <div
          className="absolute right-0 top-full mt-1 z-50 bg-white dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded-lg shadow-lg p-2"
          onClick={(e) => e.stopPropagation()}
        >
          <input
            type="date"
            defaultValue={dueDate || ''}
            onChange={handleDateChange}
            onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setShowDatePicker(false); } }}
            className="px-2 py-1 text-sm border border-slate-300 dark:border-neutral-600 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:bg-neutral-900 dark:text-white"
            autoFocus
          />
        </div>
      )}
    </div>
  );
}

// Card action icons: a 24px target with a visible focus ring; never invisible while focused.
const ACTION_BUTTON = 'p-1 rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500';

export default function TaskCard({ task, meeting, onDelete, onEdit, isTrashView, onRestore, onPermanentDelete, onPin, viewDensity = 'normal', currentUser, onUpdateDueDate }) {
  const [isDragging, setIsDragging] = useState(false);
  const [expandContext, setExpandContext] = useState(false);
  const [expandSubtasks, setExpandSubtasks] = useState(false);

  // Active auto-implement state: a GitHub issue exists but the bot hasn't
  // reported a resolution yet. Drives the overlay below.
  const isAutoImplementing = task.githubIssueNumber && !task.githubResolution;

  const handleDragStart = (e) => {
    if (isTrashView) {
      e.preventDefault();
      return;
    }
    setIsDragging(true);
    e.dataTransfer.setData('taskId', task.id);
    e.dataTransfer.setData('taskOrder', task.order || 0);
  };

  const handleDragEnd = () => setIsDragging(false);

  const densityStyles = {
    compact: { padding: 'p-2', text: 'text-xs', gap: 'gap-1', hideContext: true },
    normal: { padding: 'p-3', text: 'text-sm', gap: 'gap-2', hideContext: false },
    spacious: { padding: 'p-4', text: 'text-sm', gap: 'gap-3', hideContext: false },
  };
  const density = densityStyles[viewDensity] || densityStyles.normal;

  return (
    <div
      draggable={!isTrashView && !isAutoImplementing}
      onDragStart={handleDragStart}
      onDragEnd={handleDragEnd}
      onDoubleClick={() => !isTrashView && onEdit(task)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && !isTrashView) {
          e.preventDefault();
          onEdit(task);
        }
      }}
      tabIndex={isTrashView ? -1 : 0}
      className={`rounded-lg border ${task.status === 'uncategorized' && task.owner && !isCurrentUser(task.owner, currentUser) ? 'border-2 border-red-500' : 'border-slate-200 dark:border-neutral-800'} ${density.padding} ${isTrashView ? 'cursor-default opacity-75' : 'cursor-grab active:cursor-grabbing'} shadow-sm hover:shadow-md transition-all relative group/card ${isDragging ? 'opacity-50 rotate-2' : ''} ${task.pinned ? 'bg-orange-50 dark:bg-[rgb(27_13_1_/_80%)]' : 'bg-white dark:bg-neutral-900'} focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:focus:ring-orange-500`}
    >
      {task.pinned && (
        <div className="absolute -top-2 -left-2 w-5 h-5 bg-orange-400 dark:bg-orange-500 rounded-full flex items-center justify-center shadow-sm">
          <Pin size={10} className="text-white transform rotate-45" />
        </div>
      )}

      {isAutoImplementing && (
        <div className="absolute inset-0 flex items-center justify-center bg-white/70 dark:bg-neutral-900/70 backdrop-blur-sm rounded-lg z-10">
          <div className="flex flex-col items-center gap-1.5 px-3 text-center">
            <RefreshCw className="animate-spin text-indigo-500 dark:text-orange-500" size={22} />
            <span className="text-xs font-semibold text-slate-700 dark:text-neutral-200">
              Auto-implementing #{task.githubIssueNumber}…
            </span>
          </div>
        </div>
      )}

      {/* Shown on hover and whenever the card or one of its buttons has keyboard focus (UX-05). */}
      <div className="absolute top-1.5 right-1.5 flex items-center gap-0.5 opacity-0 group-hover/card:opacity-100 group-focus-within/card:opacity-100 group-focus/card:opacity-100 transition-opacity bg-white dark:bg-neutral-800 border border-slate-200 dark:border-neutral-700 rounded-md px-1 py-0.5 shadow-sm">
        {isTrashView ? (
          <>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onRestore(task.id);
              }}
              className={`${ACTION_BUTTON} text-slate-500 dark:text-neutral-400 hover:text-emerald-600`}
              title="Restore task"
              aria-label="Restore task"
            >
              <RotateCcw size={14} />
            </button>
            <span aria-hidden="true" className="w-px h-4 bg-slate-200 dark:bg-neutral-700 ml-1" />
            <button
              onClick={(e) => {
                e.stopPropagation();
                onPermanentDelete(task.id);
              }}
              className={`${ACTION_BUTTON} ml-1 text-rose-500 dark:text-rose-400 hover:text-rose-700`}
              title="Delete permanently"
              aria-label="Delete permanently"
            >
              <Trash2 size={14} />
            </button>
          </>
        ) : (
          <>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onPin(task.id, !task.pinned);
              }}
              className={`${ACTION_BUTTON} ${task.pinned ? 'text-orange-500' : 'text-slate-500 dark:text-neutral-400 hover:text-orange-500'}`}
              title={task.pinned ? 'Unpin task' : 'Pin task'}
              aria-label={task.pinned ? 'Unpin task' : 'Pin task'}
              aria-pressed={!!task.pinned}
            >
              <Pin size={14} className={task.pinned ? 'transform rotate-45' : ''} />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onEdit(task);
              }}
              className={`${ACTION_BUTTON} text-slate-500 dark:text-neutral-400 hover:text-indigo-600 dark:hover:text-orange-500`}
              title="Edit task"
              aria-label="Edit task"
            >
              <Pencil size={14} />
            </button>
            <span aria-hidden="true" className="w-px h-4 bg-slate-200 dark:bg-neutral-700 ml-1" />
            <button
              onClick={(e) => {
                e.stopPropagation();
                onDelete(task.id);
              }}
              className={`${ACTION_BUTTON} ml-1 text-rose-500 dark:text-rose-400 hover:text-rose-700 hover:bg-rose-50 dark:hover:bg-rose-500/10`}
              title="Move to trash (you can undo)"
              aria-label="Delete task"
            >
              <Trash2 size={14} />
            </button>
          </>
        )}
      </div>

      {meeting && (
        <div className="mb-2 -mt-1">
          <span className="text-xs text-indigo-600 dark:text-orange-500 font-medium truncate block group-hover/card:pr-24 group-focus-within/card:pr-24 group-focus/card:pr-24" title={meeting.title}>
            {meeting.title}
          </span>
        </div>
      )}

      <p className={`${density.text} text-slate-800 dark:text-white font-medium leading-snug mb-2`}>
        {task.task}
      </p>

      {task.tags && task.tags.length > 0 && (
        <div className="flex flex-wrap gap-1 mb-2">
          {task.tags.map(tag => (
            <TagBadge key={tag} tag={tag} small={viewDensity === 'compact'} />
          ))}
        </div>
      )}

      {task.subtasks && task.subtasks.length > 0 && (
        <div className="mb-2">
          <button
            onClick={(e) => {
              e.stopPropagation();
              setExpandSubtasks(!expandSubtasks);
            }}
            className="w-full"
          >
            <SubtaskProgress subtasks={task.subtasks} compact={viewDensity === 'compact'} />
          </button>
          {expandSubtasks && (
            <div className="mt-2 space-y-1 text-xs">
              {task.subtasks.map(st => (
                <div key={st.id} className={`flex items-center gap-2 ${st.completed ? 'text-slate-400 dark:text-neutral-500 line-through' : 'text-slate-600 dark:text-neutral-300'}`}>
                  <CheckCircle2 size={12} className={st.completed ? 'text-emerald-500' : 'text-slate-300 dark:text-neutral-600'} />
                  {st.text}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {task.context && !density.hideContext && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            setExpandContext(!expandContext);
          }}
          className={`text-xs text-slate-400 dark:text-neutral-500 mb-2 mr-1 italic text-left hover:text-slate-500 dark:hover:text-slate-400 break-words ${expandContext ? '' : 'line-clamp-2'}`}
          style={{ maxWidth: 'calc(100% - 1.5rem)' }}
          title={expandContext ? 'Click to collapse' : 'Click to expand'}
        >
          {task.context}
        </button>
      )}

      <div className="flex items-center gap-1.5 mb-2">
        <User size={12} className="text-slate-400 dark:text-neutral-500" />
        <span className={`text-xs ${isCurrentUser(task.owner, currentUser) ? 'text-indigo-600 dark:text-orange-500 font-medium' : 'text-slate-500 dark:text-neutral-400'}`}>
          {task.owner || 'Unassigned'}
        </span>
        {task.person && task.type === 'follow-up' && (
          <>
            <ArrowRight size={10} className="text-slate-300 dark:text-neutral-600" />
            <span className="text-xs text-slate-500 dark:text-neutral-400">{task.person}</span>
          </>
        )}
      </div>

      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2 flex-wrap">
          <span className={`text-xs px-2 py-0.5 rounded-full ${priorityColors[task.priority] || priorityColors['medium']}`}>
            {task.priority}
          </span>
          <GithubResolutionBadge task={task} />
        </div>
        <DueDateBadge dueDate={task.dueDate} status={task.status} onChangeDueDate={!isTrashView && onUpdateDueDate ? (newDate) => onUpdateDueDate(task.id, newDate) : undefined} />
      </div>
    </div>
  );
}
