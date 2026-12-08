import React, { useState } from 'react';
import { Plus, ArrowUpDown, User, ChevronsRightLeft, ChevronsLeftRight, Trash2 } from 'lucide-react';
import { COLUMN_COLORS, isCurrentUser } from '../constants';
import TaskCard from './TaskCard';

function SkeletonCard() {
  return (
    <div className="bg-white dark:bg-neutral-900 rounded-lg border border-slate-200 dark:border-neutral-800 p-3 motion-safe:animate-pulse">
      <div className="flex items-center gap-1.5 mb-2">
        <div className="w-3 h-3 rounded bg-indigo-200 dark:bg-indigo-900" />
        <div className="h-3 bg-indigo-100 dark:bg-indigo-900/50 rounded w-24" />
      </div>
      <div className="flex items-start gap-2 mb-2">
        <div className="w-4 h-4 rounded bg-slate-200 dark:bg-neutral-800 mt-0.5" />
        <div className="flex-1 space-y-2">
          <div className="h-4 bg-slate-200 dark:bg-neutral-800 rounded w-full" />
          <div className="h-4 bg-slate-200 dark:bg-neutral-800 rounded w-3/4" />
        </div>
      </div>
      <div className="flex items-center gap-1.5 mb-2 ml-6">
        <div className="w-3 h-3 rounded bg-slate-200 dark:bg-neutral-800" />
        <div className="h-3 bg-slate-100 dark:bg-neutral-800 rounded w-16" />
      </div>
      <div className="flex items-center justify-between ml-6">
        <div className="h-5 bg-slate-100 dark:bg-neutral-800 rounded-full w-14" />
        <div className="h-3 bg-slate-100 dark:bg-neutral-800 rounded w-12" />
      </div>
    </div>
  );
}

export default function Column({ column, tasks, meetings, onDrop, onDeleteTask, onEditTask, onAddTask, onColumnDragStart, onColumnDragEnd, onColumnDragOver, onColumnDrop, isDraggingColumn, showSkeletons, isTrashView, onRestoreTask, onPermanentDelete, onPinTask, onUpdateDueDate, viewDensity, onSortColumn, currentUser, showOnlyMyTasks, onToggleMyTasksFilter, selectMode = false, selectedIds, onToggleSelect, collapsed = false, onToggleCollapse, activeTaskId, onDeleteColumn }) {
  const [isDragOver, setIsDragOver] = useState(false);
  const [isColumnDragOver, setIsColumnDragOver] = useState(false);
  const [dropIndex, setDropIndex] = useState(null);

  const handleDragOver = (e) => {
    e.preventDefault();
    const dragType = e.dataTransfer.types.includes('taskid') ? 'task' : 'column';
    if (dragType === 'task' || e.dataTransfer.getData('taskId')) {
      setIsDragOver(true);
    }
  };

  const handleDragLeave = () => {
    setIsDragOver(false);
    setIsColumnDragOver(false);
    setDropIndex(null);
  };

  const handleDrop = (e, targetIndex) => {
    e.preventDefault();
    setIsDragOver(false);
    setIsColumnDragOver(false);
    setDropIndex(null);

    const taskId = e.dataTransfer.getData('taskId');
    const columnId = e.dataTransfer.getData('columnId');

    if (taskId) {
      onDrop(taskId, column.id, targetIndex);
    } else if (columnId && onColumnDrop) {
      onColumnDrop(columnId, column.id);
    }
  };

  const handleColumnDragStart = (e) => {
    e.dataTransfer.setData('columnId', column.id);
    if (onColumnDragStart) onColumnDragStart(column.id);
  };

  const handleColumnDragEnd = () => {
    if (onColumnDragEnd) onColumnDragEnd();
  };

  let columnTasks = tasks
    .filter(t => t.status === column.id);
  
  // Apply 'my tasks only' filter for uncategorized column
  if (column.id === 'uncategorized' && showOnlyMyTasks) {
    columnTasks = columnTasks.filter(t => isCurrentUser(t.owner, currentUser));
  }
  
  columnTasks = columnTasks.sort((a, b) => {
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;
      const orderA = a.order ?? Number.MAX_SAFE_INTEGER;
      const orderB = b.order ?? Number.MAX_SAFE_INTEGER;
      return orderA - orderB;
    });

  const colors = COLUMN_COLORS[column.color] || COLUMN_COLORS.slate;

  // Collapsed: a narrow rail with the name and count (UX-17). It still takes drops, so a card can be
  // filed into a column without opening it.
  if (collapsed) {
    return (
      <button
        type="button"
        onClick={onToggleCollapse}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={(e) => handleDrop(e, columnTasks.length)}
        title={`Expand ${column.label} (${columnTasks.length})`}
        aria-label={`Expand column ${column.label}, ${columnTasks.length} tasks`}
        aria-expanded={false}
        className={`w-11 shrink-0 h-full rounded-xl ${colors.header} dark:bg-neutral-800 border-2 ${isDragOver ? 'border-slate-900 dark:border-white' : 'border-transparent'} flex flex-col items-center gap-2 py-2 text-white dark:text-slate-200 hover:brightness-110 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500`}
      >
        <span className={`text-xs ${colors.badge} dark:bg-neutral-700 px-1.5 py-0.5 rounded-full tabular-nums`}>{columnTasks.length}</span>
        <span className="font-semibold text-sm whitespace-nowrap [writing-mode:vertical-rl] flex-1 min-h-0 overflow-hidden">{column.label}</span>
        <ChevronsLeftRight size={14} className="opacity-70" />
      </button>
    );
  }

  return (
    <div
      draggable
      onDragStart={handleColumnDragStart}
      onDragEnd={handleColumnDragEnd}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={(e) => handleDrop(e, columnTasks.length)}
      className={`flex-1 min-w-[280px] max-w-[320px] rounded-xl ${colors.bg} dark:bg-neutral-900 border-2 ${isDragOver ? colors.accent : 'border-transparent'} transition-colors ${isDraggingColumn ? 'opacity-50' : ''} flex flex-col h-full`}
    >
      <div className={`p-3 rounded-t-xl ${colors.header} dark:bg-neutral-800 cursor-grab active:cursor-grabbing`}>
        <div className="flex items-center justify-between">
          <h3 className="font-semibold text-white dark:text-slate-200 text-sm">{column.label}</h3>
          <div className="flex items-center gap-1">
            {column.id === 'uncategorized' && onToggleMyTasksFilter && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMyTasksFilter();
                }}
                className={`p-1 rounded transition-colors ${
                  showOnlyMyTasks
                    ? 'text-white bg-white/30 dark:text-orange-500 dark:bg-orange-500/10'
                    : 'text-white/70 hover:text-white hover:bg-white/20 dark:text-neutral-500 dark:hover:text-neutral-300 dark:hover:bg-neutral-700/50'
                }`}
                title={showOnlyMyTasks ? 'Show all tasks' : 'Show only my tasks'}
              >
                <User size={16} />
              </button>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                onSortColumn(column.id);
              }}
              className="p-1 text-white/70 hover:text-white hover:bg-white/20 dark:text-neutral-500 dark:hover:text-neutral-300 dark:hover:bg-neutral-700/50 rounded transition-colors"
              title="Sort tasks in this column"
            >
              <ArrowUpDown size={16} />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                onAddTask(column.id);
              }}
              className="p-1 text-white/70 hover:text-white hover:bg-white/20 dark:text-neutral-500 dark:hover:text-neutral-300 dark:hover:bg-neutral-700/50 rounded transition-colors"
              title="Add task to this column"
            >
              <Plus size={16} />
            </button>
            <span className={`text-xs ${colors.badge} text-white dark:bg-neutral-700 dark:text-neutral-300 px-2 py-0.5 rounded-full`}>
              {columnTasks.length}
            </span>
            {/* Custom columns can be deleted. The button sits in the row with the others (it used to float
                over this corner, on top of whatever was there). Shown on hover or keyboard focus. */}
            {onDeleteColumn && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteColumn();
                }}
                className="p-1 text-white/70 hover:text-white hover:bg-rose-600/70 dark:text-neutral-500 dark:hover:text-rose-400 dark:hover:bg-neutral-700/50 rounded transition-colors opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                title="Delete this column"
                aria-label={`Delete column ${column.label}`}
              >
                <Trash2 size={16} />
              </button>
            )}
            {onToggleCollapse && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleCollapse();
                }}
                className="p-1 text-white/70 hover:text-white hover:bg-white/20 dark:text-neutral-500 dark:hover:text-neutral-300 dark:hover:bg-neutral-700/50 rounded transition-colors"
                title="Collapse this column"
                aria-label={`Collapse column ${column.label}`}
                aria-expanded={true}
              >
                <ChevronsRightLeft size={16} />
              </button>
            )}
          </div>
        </div>
      </div>
      <div className="p-2 space-y-2 flex-1 overflow-y-auto">
        {showSkeletons && column.id === 'uncategorized' && (
          <>
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </>
        )}
        {columnTasks.map((task, index) => (
          <div
            key={task.id}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setDropIndex(index);
            }}
            onDrop={(e) => {
              e.stopPropagation();
              handleDrop(e, index);
            }}
            className={dropIndex === index ? 'border-t-2 border-indigo-400' : ''}
          >
            <TaskCard
              task={task}
              meeting={meetings.find(m => m.id === task.meetingId)}
              onDelete={onDeleteTask}
              onEdit={onEditTask}
              isTrashView={isTrashView}
              onRestore={onRestoreTask}
              onPermanentDelete={onPermanentDelete}
              onPin={onPinTask}
              onUpdateDueDate={onUpdateDueDate}
              viewDensity={viewDensity}
              currentUser={currentUser}
              selectMode={selectMode}
              selected={!!selectedIds?.has(task.id)}
              onToggleSelect={onToggleSelect}
              active={task.id === activeTaskId}
            />
          </div>
        ))}
      </div>
    </div>
  );
}
