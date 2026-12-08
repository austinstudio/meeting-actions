import React, { useState, useEffect, useRef } from 'react';
import { X, Pencil, Tag, ListChecks, MessageSquare, History, CheckCircle2, RefreshCw, Send, Github, ExternalLink, Link, AlertTriangle, FileText, Calendar, User } from 'lucide-react';
import { priorityColors, TAG_COLORS, PREDEFINED_TAGS, isCurrentUser } from '../constants';
import { TagBadge, SubtaskProgress } from './TaskCard';
import { parseDueDate, daysLate, lateLabel, dateFromToday } from '../../lib/board-helpers.mjs';

// Fields the Edit tab's form holds until Save is pressed. Everything else in the drawer (status, due
// date and priority on the Overview, tags, subtasks, comments) saves as it is changed.
const FORM_FIELDS = ['task', 'owner', 'person', 'dueDate', 'priority', 'type', 'context', 'status'];

/**
 * The task drawer (UX-16): everything the old Edit Task modal did, in a panel beside the board. It opens
 * on the Overview, which is for reading: the full text, context, source meeting and the facts, with
 * status, due date and priority changeable in place. Clicking another card swaps the content, so a
 * column can be read through without opening and closing anything. On a phone it is a bottom sheet.
 */
export default function TaskDrawer({ isOpen, task, meeting, onClose, onSave, columns, onAddComment, githubStatus, onRefreshGithubStatus, onSelectMeeting, currentUser, onDirtyChange }) {
  const [formData, setFormData] = useState({
    task: '',
    owner: '',
    person: '',
    dueDate: '',
    priority: 'medium',
    type: 'action',
    context: '',
    status: 'todo',
    tags: [],
    subtasks: [],
    githubIssueUrl: null,
    githubIssueNumber: null
  });
  const [isSaving, setIsSaving] = useState(false);
  const [activeTab, setActiveTab] = useState('overview');
  const [newComment, setNewComment] = useState('');
  const [isAddingComment, setIsAddingComment] = useState(false);
  const [newTag, setNewTag] = useState('');
  const [newSubtask, setNewSubtask] = useState('');
  const [editingSubtaskId, setEditingSubtaskId] = useState(null);
  const [editingSubtaskText, setEditingSubtaskText] = useState('');
  const [currentTaskId, setCurrentTaskId] = useState(null);
  const [isCreatingIssue, setIsCreatingIssue] = useState(false);
  const [issueStatus, setIssueStatus] = useState(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(false);

  // Fetch GitHub issue status when issue exists
  useEffect(() => {
    if (!isOpen || !task?.githubIssueNumber) {
      setIssueStatus(null);
      return;
    }

    const fetchStatus = async () => {
      setIsLoadingStatus(true);
      try {
        const response = await fetch(`/api/github/issue-status?issueNumber=${task.githubIssueNumber}`);
        if (response.ok) {
          const data = await response.json();
          setIssueStatus(data);
        }
      } catch (error) {
        console.error('Failed to fetch issue status:', error);
      } finally {
        setIsLoadingStatus(false);
      }
    };

    fetchStatus();

    const interval = setInterval(() => {
      if (issueStatus?.status === 'pending' || issueStatus?.status === 'in-progress') {
        fetchStatus();
      }
    }, 10000);

    return () => clearInterval(interval);
  }, [isOpen, task?.githubIssueNumber, issueStatus?.status]);

  useEffect(() => {
    if (task && isOpen) {
      const isNewTask = task.id !== currentTaskId;

      if (isNewTask) {
        setFormData({
          task: task.task || '',
          owner: task.owner || '',
          person: task.person || '',
          dueDate: task.dueDate || '',
          priority: task.priority || 'medium',
          type: task.type || 'action',
          context: task.context || '',
          status: task.status || 'todo',
          tags: task.tags || [],
          subtasks: task.subtasks || [],
          githubIssueUrl: task.githubIssueUrl || null,
          githubIssueNumber: task.githubIssueNumber || null
        });
        setActiveTab('overview');
        setNewComment('');
        setNewTag('');
        setNewSubtask('');
        setCurrentTaskId(task.id);
      }
    }
  }, [task, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      setCurrentTaskId(null);
    }
  }, [isOpen]);

  // The same task changed outside the form (a date pill on the card, a bulk action, the Overview
  // controls): fields the user has not touched follow it; fields being edited are left alone.
  const lastTaskRef = useRef(null);
  useEffect(() => {
    const previous = lastTaskRef.current;
    lastTaskRef.current = task;
    if (!task || !previous || previous.id !== task.id || previous === task) return;
    setFormData(current => {
      const next = { ...current };
      for (const field of FORM_FIELDS) {
        if ((current[field] ?? '') === (previous[field] ?? '') && (task[field] ?? '') !== (previous[field] ?? '')) next[field] = task[field] ?? '';
      }
      for (const field of ['tags', 'subtasks']) {
        if (JSON.stringify(current[field] || []) === JSON.stringify(previous[field] || [])) next[field] = task[field] || [];
      }
      return next;
    });
  }, [task]);

  const addTag = (tag) => {
    const normalizedTag = tag.toLowerCase().trim().replace(/^#/, '');
    if (normalizedTag && !formData.tags.includes(normalizedTag)) {
      const tags = [...formData.tags, normalizedTag];
      setFormData({ ...formData, tags });
      onSave(task.id, { tags });
    }
    setNewTag('');
  };

  const removeTag = (tagToRemove) => {
    const tags = formData.tags.filter(t => t !== tagToRemove);
    setFormData({ ...formData, tags });
    onSave(task.id, { tags });
  };

  // Unsaved text in the Edit tab. The page asks before swapping to another card, and closing asks too.
  const isDirty = !!task && isOpen && task.id === currentTaskId
    && FORM_FIELDS.some(field => (formData[field] ?? '') !== (task[field] ?? (field === 'priority' ? 'medium' : field === 'type' ? 'action' : field === 'status' ? 'todo' : '')));
  const onDirtyChangeRef = useRef(onDirtyChange);
  onDirtyChangeRef.current = onDirtyChange;
  useEffect(() => { onDirtyChangeRef.current?.(isDirty); }, [isDirty]);
  useEffect(() => () => onDirtyChangeRef.current?.(false), []);

  const resetForm = () => {
    if (!task) return;
    setFormData(prev => ({ ...prev, ...Object.fromEntries(FORM_FIELDS.map(field => [field, task[field] ?? prev[field] ?? ''])),
      owner: task.owner || '', person: task.person || '', dueDate: task.dueDate || '', context: task.context || '', task: task.task || '' }));
  };

  const requestClose = () => {
    if (isDirty && !window.confirm('You have unsaved edits to this task. Discard them?')) return;
    onClose();
  };
  const requestCloseRef = useRef(requestClose);
  requestCloseRef.current = requestClose;

  // Escape closes the drawer, unless a dialog is open on top of it or a field is being typed in.
  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"]')) return;
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') { document.activeElement.blur(); return; }
      requestCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  // Overview controls: one field, saved at once, and mirrored into the Edit form so it never shows a stale value.
  const quickSave = (fields) => {
    setFormData(prev => ({ ...prev, ...Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value ?? ''])) }));
    onSave(task.id, fields);
  };

  const saveSubtasksUpdate = async (updatedSubtasks) => {
    const updatedFormData = { ...formData, subtasks: updatedSubtasks };
    setFormData(updatedFormData);
    await onSave(task.id, updatedFormData);
  };

  const addSubtask = async () => {
    if (!newSubtask.trim()) return;
    const subtask = {
      id: `st_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
      text: newSubtask.trim(),
      completed: false
    };
    setNewSubtask('');
    await saveSubtasksUpdate([...formData.subtasks, subtask]);
  };

  const toggleSubtask = async (subtaskId) => {
    const updatedSubtasks = formData.subtasks.map(st =>
      st.id === subtaskId ? { ...st, completed: !st.completed } : st
    );
    await saveSubtasksUpdate(updatedSubtasks);
  };

  const removeSubtask = async (subtaskId) => {
    await saveSubtasksUpdate(formData.subtasks.filter(st => st.id !== subtaskId));
  };

  const startEditingSubtask = (subtask) => {
    setEditingSubtaskId(subtask.id);
    setEditingSubtaskText(subtask.text);
  };

  const saveSubtaskEdit = async () => {
    if (!editingSubtaskId) return;
    if (!editingSubtaskText.trim()) {
      await removeSubtask(editingSubtaskId);
    } else {
      const updatedSubtasks = formData.subtasks.map(st =>
        st.id === editingSubtaskId ? { ...st, text: editingSubtaskText.trim() } : st
      );
      await saveSubtasksUpdate(updatedSubtasks);
    }
    setEditingSubtaskId(null);
    setEditingSubtaskText('');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setIsSaving(true);
    await onSave(task.id, { ...formData, dueDate: formData.dueDate || null });
    setIsSaving(false);
    setActiveTab('overview');   // the drawer stays open: back to reading what was just saved
  };

  const handleMarkAsDone = async () => {
    setIsSaving(true);
    await onSave(task.id, { ...formData, dueDate: formData.dueDate || null, status: 'done' });
    setIsSaving(false);
    onClose();
  };

  const handleAddComment = async () => {
    if (!newComment.trim() || isAddingComment) return;

    setIsAddingComment(true);
    try {
      await onAddComment(task.id, newComment.trim());
      setNewComment('');
    } catch (err) {
      console.error('Failed to add comment:', err);
    } finally {
      setIsAddingComment(false);
    }
  };

  const formatTimestamp = (timestamp) => {
    const date = new Date(timestamp);
    const now = new Date();
    const diffMs = now - date;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  };

  const getActivityDescription = (activity) => {
    const fieldLabels = {
      status: 'status',
      priority: 'priority',
      task: 'description',
      owner: 'owner',
      person: 'follow-up person',
      dueDate: 'due date',
      context: 'context',
      type: 'type',
      archived: 'archived status'
    };

    if (activity.type === 'comment') {
      return 'added a comment';
    }

    if (activity.type === 'created') {
      return activity.source ? `extracted from "${activity.source}"` : 'task created';
    }

    const fieldLabel = fieldLabels[activity.field] || activity.field;
    if (activity.oldValue && activity.newValue) {
      return `changed ${fieldLabel} from "${activity.oldValue}" to "${activity.newValue}"`;
    }
    if (activity.newValue) {
      return `set ${fieldLabel} to "${activity.newValue}"`;
    }
    return `updated ${fieldLabel}`;
  };

  const renderCommentText = (text) => {
    const parts = text.split(/(@\w+)/g);
    return parts.map((part, i) => {
      if (part.startsWith('@')) {
        return (
          <span key={i} className="text-indigo-600 font-medium bg-indigo-50 px-1 rounded">
            {part}
          </span>
        );
      }
      return part;
    });
  };

  if (!isOpen || !task) return null;

  const comments = task.comments || [];
  const activity = task.activity || [];

  const due = parseDueDate(task.dueDate);
  const late = task.status !== 'done' ? daysLate(task.dueDate) : 0;
  const mine = isCurrentUser(task.owner, currentUser);
  const column = columns.find(c => c.id === task.status);
  const created = task.createdAt ? new Date(task.createdAt) : null;
  const tabs = [
    { id: 'overview', label: 'Overview', icon: FileText },
    { id: 'details', label: 'Edit', icon: Pencil },
    { id: 'tags', label: 'Tags', icon: Tag, badge: formData.tags.length || null },
    { id: 'subtasks', label: 'Subtasks', icon: ListChecks, badge: formData.subtasks.length ? `${formData.subtasks.filter(st => st.completed).length}/${formData.subtasks.length}` : null },
    { id: 'comments', label: 'Comments', icon: MessageSquare, badge: comments.length || null },
    { id: 'activity', label: 'Activity', icon: History, badge: activity.length || null },
  ];
  const field = 'w-full px-2 py-1.5 text-sm border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:focus:ring-orange-500 bg-white dark:bg-neutral-950 text-slate-800 dark:text-white';
  const quick = 'px-2 py-1 text-xs rounded border border-slate-200 dark:border-neutral-600 text-slate-700 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-700 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500';
  const factLabel = 'text-xs font-medium text-slate-500 dark:text-neutral-400 mb-1';

  return (
    // Phone: a bottom sheet over a backdrop. md–lg: a panel over the right edge of the board (the header
    // stays clear because the panel lives in the row below it). lg and up: beside the board, in the flow.
    <div
      className="fixed inset-0 z-50 bg-black/50 flex items-end md:absolute md:inset-y-0 md:left-auto md:right-0 md:z-40 md:w-[420px] md:bg-transparent md:block lg:static lg:z-auto lg:w-[400px] xl:w-[460px] lg:shrink-0"
      onMouseDown={(e) => { if (e.target === e.currentTarget) requestClose(); }}
    >
      <aside
        aria-label="Task details"
        className="bg-white dark:bg-neutral-900 rounded-t-xl md:rounded-none shadow-2xl lg:shadow-none w-full h-[90vh] md:h-full overflow-hidden flex flex-col border-t md:border-t-0 md:border-l border-slate-200 dark:border-neutral-800"
      >
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-200 dark:border-neutral-800 flex-shrink-0">
          <h2 className="text-sm font-semibold text-slate-700 dark:text-neutral-200 truncate">
            {column ? column.label : 'Task'}{isDirty ? ' · unsaved edits' : ''}
          </h2>
          <button onClick={requestClose} aria-label="Close task details" title="Close (Esc)" className="p-1 rounded text-slate-500 dark:text-neutral-400 hover:text-slate-700 dark:hover:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500">
            <X size={18} />
          </button>
        </div>

        {/* Tabs: the open one shows its name, the rest are icons with a count. */}
        <div role="tablist" aria-label="Task sections" className="flex border-b border-slate-200 dark:border-neutral-800 px-2 flex-shrink-0">
          {tabs.map(({ id, label, icon: Icon, badge }) => (
            <button
              key={id}
              role="tab"
              aria-selected={activeTab === id}
              aria-label={badge ? `${label} (${badge})` : label}
              title={label}
              onClick={() => setActiveTab(id)}
              className={`flex items-center gap-1.5 px-3 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500 ${
                activeTab === id
                  ? 'border-indigo-500 dark:border-orange-500 text-indigo-600 dark:text-orange-500'
                  : 'border-transparent text-slate-500 dark:text-neutral-400 hover:text-slate-700 dark:hover:text-neutral-200'
              }`}
            >
              <Icon size={16} />
              {activeTab === id && <span>{label}</span>}
              {badge && (
                <span className="bg-slate-100 dark:bg-neutral-800 text-slate-600 dark:text-neutral-300 text-xs px-1.5 py-0.5 rounded-full tabular-nums">{badge}</span>
              )}
            </button>
          ))}
        </div>

        {/* Tab Content */}
        <div className="flex-1 overflow-y-auto">
          {/* Overview Tab: for reading. Status, due date and priority change in place. */}
          {activeTab === 'overview' && (
            <div className="p-4 space-y-4">
              {meeting && (
                <button
                  type="button"
                  onClick={() => onSelectMeeting?.(meeting.id)}
                  title="Show only this meeting's tasks on the board"
                  className="flex items-center gap-1.5 text-xs font-medium text-indigo-600 dark:text-orange-500 hover:underline text-left"
                >
                  <Calendar size={12} className="shrink-0" />
                  <span>{meeting.title}{meeting.date ? ` · ${new Date(meeting.date + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}</span>
                </button>
              )}

              <p className="text-base font-semibold text-slate-900 dark:text-white leading-snug whitespace-pre-wrap break-words">{task.task}</p>

              {task.context && (
                <p className="text-sm text-slate-600 dark:text-neutral-300 leading-relaxed whitespace-pre-wrap break-words">{task.context}</p>
              )}

              {formData.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {formData.tags.map(tag => <TagBadge key={tag} tag={tag} />)}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <div className={factLabel}>Status</div>
                  <select aria-label="Status" value={task.status || ''} onChange={(e) => quickSave({ status: e.target.value })} className={field}>
                    {columns.map(col => <option key={col.id} value={col.id}>{col.label}</option>)}
                  </select>
                </div>
                <div>
                  <div className={factLabel}>Priority</div>
                  <select aria-label="Priority" value={task.priority || 'medium'} onChange={(e) => quickSave({ priority: e.target.value })} className={field}>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
                <div className="col-span-2">
                  <div className={factLabel}>
                    Due
                    {late > 0 && mine && <span className="ml-2 text-rose-700 dark:text-rose-400 font-semibold">{lateLabel(late)}</span>}
                    {!due && <span className="ml-2 font-normal">no date</span>}
                  </div>
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <input type="date" aria-label="Due date" value={task.dueDate ? String(task.dueDate).slice(0, 10) : ''} onChange={(e) => quickSave({ dueDate: e.target.value || null })} className={`${field} !w-auto`} />
                    <button type="button" className={quick} onClick={() => quickSave({ dueDate: dateFromToday(1) })}>Tomorrow</button>
                    <button type="button" className={quick} onClick={() => quickSave({ dueDate: dateFromToday(7) })}>Next week</button>
                    {due && <button type="button" className={quick} onClick={() => quickSave({ dueDate: null })}>No date</button>}
                  </div>
                </div>
                <div>
                  <div className={factLabel}>Owner</div>
                  <div className={`flex items-center gap-1.5 text-sm ${mine ? 'text-indigo-600 dark:text-orange-500 font-medium' : 'text-slate-700 dark:text-neutral-200'}`}>
                    <User size={14} className="shrink-0" />
                    <span className="truncate">{task.owner || 'Unassigned'}</span>
                  </div>
                </div>
                <div>
                  <div className={factLabel}>{task.type === 'follow-up' ? 'Follow up with' : 'Type'}</div>
                  <div className="text-sm text-slate-700 dark:text-neutral-200 truncate">
                    {task.type === 'follow-up' ? (task.person || 'Not set') : (task.type || 'action')}
                  </div>
                </div>
                {created && !Number.isNaN(created.getTime()) && (
                  <div className="col-span-2 text-xs text-slate-500 dark:text-neutral-400">
                    Added {created.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </div>
                )}
              </div>

              {formData.subtasks.length > 0 && (
                <button type="button" onClick={() => setActiveTab('subtasks')} className="w-full text-left" title="Open subtasks">
                  <SubtaskProgress subtasks={formData.subtasks} />
                </button>
              )}

              <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-neutral-800">
                {task.status !== 'done' && (
                  <button
                    type="button"
                    disabled={isSaving}
                    onClick={handleMarkAsDone}
                    className="px-3 py-1.5 text-sm bg-emerald-600 text-white rounded-lg font-medium hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1.5"
                  >
                    <CheckCircle2 size={14} />
                    Mark as done
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('details')}
                  className="px-3 py-1.5 text-sm rounded-lg font-medium border border-slate-200 dark:border-neutral-700 text-slate-700 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800 flex items-center gap-1.5"
                >
                  <Pencil size={14} />
                  Edit text and owner
                </button>
              </div>
            </div>
          )}

          {/* Details Tab */}
          {activeTab === 'details' && (
            <form id="edit-task-form" onSubmit={handleSubmit} className="p-4 space-y-4">
              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1">
                  Task Description <span className="text-rose-500">*</span>
                </label>
                <textarea
                  value={formData.task}
                  onChange={(e) => setFormData({ ...formData, task: e.target.value })}
                  rows={2}
                  required
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-none dark:bg-neutral-950 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1">
                  Owner / Assigned To
                </label>
                <input
                  type="text"
                  value={formData.owner}
                  onChange={(e) => setFormData({ ...formData, owner: e.target.value })}
                  placeholder="Me, John, Sarah, etc."
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:bg-neutral-950 dark:text-white"
                />
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1">
                    Type
                  </label>
                  <select
                    value={formData.type}
                    onChange={(e) => setFormData({ ...formData, type: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:bg-neutral-950 dark:text-white"
                  >
                    <option value="action">Action</option>
                    <option value="follow-up">Follow-up</option>
                    <option value="enhancement">Enhancement</option>
                    <option value="bug">Bug</option>
                  </select>
                </div>
                {formData.type === 'follow-up' && (
                  <div>
                    <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1">
                      Follow-up With
                    </label>
                    <input
                      type="text"
                      value={formData.person}
                      onChange={(e) => setFormData({ ...formData, person: e.target.value })}
                      placeholder="Person name"
                      className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:bg-neutral-950 dark:text-white"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1">
                    Due Date
                  </label>
                  <input
                    type="date"
                    value={formData.dueDate}
                    onChange={(e) => setFormData({ ...formData, dueDate: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:bg-neutral-950 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1">
                    Priority
                  </label>
                  <select
                    value={formData.priority}
                    onChange={(e) => setFormData({ ...formData, priority: e.target.value })}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:bg-neutral-950 dark:text-white"
                  >
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1">
                  Status
                </label>
                <select
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent dark:bg-neutral-950 dark:text-white"
                >
                  {columns.map(col => (
                    <option key={col.id} value={col.id}>{col.label}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1">
                  Context / Notes
                </label>
                <textarea
                  value={formData.context}
                  onChange={(e) => setFormData({ ...formData, context: e.target.value })}
                  rows={3}
                  placeholder="Additional context about this task..."
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-none dark:bg-neutral-950 dark:text-white"
                />
              </div>

              {/* GitHub Integration */}
              {(formData.type === 'enhancement' || formData.type === 'bug') && (
                <div className="border border-slate-200 dark:border-neutral-700 rounded-lg p-4 bg-slate-50 dark:bg-neutral-900/50">
                  <div className="flex items-center gap-2 mb-3">
                    <Github size={18} className="text-slate-600 dark:text-neutral-400" />
                    <span className="font-medium text-slate-700 dark:text-neutral-300">GitHub Integration</span>
                  </div>

                  {formData.githubIssueUrl ? (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2">
                        {isLoadingStatus ? (
                          <RefreshCw size={16} className="text-slate-400 animate-spin" />
                        ) : issueStatus?.status === 'success' ? (
                          <CheckCircle2 size={16} className="text-emerald-500" />
                        ) : issueStatus?.status === 'in-progress' || issueStatus?.status === 'pending' ? (
                          <RefreshCw size={16} className="text-blue-500 animate-spin" />
                        ) : issueStatus?.status === 'needs-approval' ? (
                          <AlertTriangle size={16} className="text-amber-500" />
                        ) : issueStatus?.status === 'failed' ? (
                          <X size={16} className="text-rose-500" />
                        ) : (
                          <Github size={16} className="text-slate-400" />
                        )}
                        <span className="text-sm text-slate-600 dark:text-neutral-400">
                          Issue #{formData.githubIssueNumber}
                        </span>
                        <span className={`text-xs px-2 py-0.5 rounded-full ${
                          issueStatus?.status === 'success' ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-400' :
                          issueStatus?.status === 'in-progress' || issueStatus?.status === 'pending' ? 'bg-blue-100 text-blue-700 dark:bg-blue-500/20 dark:text-blue-400' :
                          issueStatus?.status === 'needs-approval' ? 'bg-amber-100 text-amber-700 dark:bg-amber-500/20 dark:text-amber-400' :
                          issueStatus?.status === 'failed' ? 'bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-400' :
                          'bg-slate-100 text-slate-600 dark:bg-neutral-800 dark:text-neutral-400'
                        }`}>
                          {issueStatus?.statusMessage || 'Checking...'}
                        </span>
                      </div>

                      {issueStatus?.status === 'needs-approval' && (
                        <p className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-500/10 p-2 rounded">
                          This change needs new dependencies. Add the <code className="bg-amber-100 dark:bg-amber-500/20 px-1 rounded">allow-deps</code> label on GitHub to proceed.
                        </p>
                      )}

                      <a
                        href={formData.githubIssueUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 text-sm bg-slate-200 dark:bg-neutral-800 text-slate-700 dark:text-neutral-300 rounded-lg hover:bg-slate-300 dark:hover:bg-neutral-700 transition-colors"
                      >
                        View on GitHub
                        <ExternalLink size={14} />
                      </a>
                    </div>
                  ) : githubStatus?.connected ? (
                    <div>
                      <p className="text-sm text-slate-500 dark:text-neutral-500 mb-2">
                        Connected as <span className="font-medium text-slate-700 dark:text-neutral-300">@{githubStatus.username}</span>
                      </p>
                      <button
                        type="button"
                        onClick={async () => {
                          setIsCreatingIssue(true);
                          try {
                            const response = await fetch('/api/github/create-issue', {
                              method: 'POST',
                              headers: { 'Content-Type': 'application/json' },
                              body: JSON.stringify({
                                task: formData.task,
                                owner: formData.owner,
                                dueDate: formData.dueDate,
                                priority: formData.priority,
                                type: formData.type,
                                context: formData.context,
                              }),
                            });
                            const data = await response.json();
                            if (data.success) {
                              // Persist the link to the task, then close the modal
                              // immediately so the user sees the in-progress overlay
                              // on the kanban card without having to save/close manually.
                              await onSave(task.id, {
                                ...formData,
                                githubIssueUrl: data.issueUrl,
                                githubIssueNumber: data.issueNumber,
                              });
                              onClose();
                            } else {
                              alert('Failed to create issue: ' + (data.error || 'Unknown error'));
                            }
                          } catch (error) {
                            console.error('Create issue error:', error);
                            alert('Failed to create issue');
                          } finally {
                            setIsCreatingIssue(false);
                          }
                        }}
                        disabled={isCreatingIssue || !formData.task.trim()}
                        className="inline-flex items-center gap-2 px-4 py-2 bg-slate-800 dark:bg-neutral-700 text-white rounded-lg hover:bg-slate-700 dark:hover:bg-neutral-600 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                      >
                        {isCreatingIssue ? (
                          <>
                            <RefreshCw size={16} className="animate-spin" />
                            Creating...
                          </>
                        ) : (
                          <>
                            <Github size={16} />
                            Create GitHub Issue
                          </>
                        )}
                      </button>
                    </div>
                  ) : (
                    <div>
                      <p className="text-sm text-slate-500 dark:text-neutral-500 mb-3">
                        Connect your GitHub account to create issues directly.
                      </p>
                      <a
                        href="/api/github/connect"
                        className="inline-flex items-center gap-2 px-4 py-2 bg-slate-800 dark:bg-neutral-700 text-white rounded-lg hover:bg-slate-700 dark:hover:bg-neutral-600 transition-colors"
                      >
                        <Link size={16} />
                        Connect GitHub
                      </a>
                    </div>
                  )}
                </div>
              )}

              {/* Buttons */}
              <div className="flex justify-between pt-2">
                {formData.status !== 'done' ? (
                  <button
                    type="button"
                    disabled={!formData.task.trim() || isSaving}
                    onClick={handleMarkAsDone}
                    className="px-4 py-2 bg-emerald-600 text-white rounded-lg font-medium hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    <CheckCircle2 size={16} />
                    Mark as Done
                  </button>
                ) : (
                  <div />
                )}
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => { resetForm(); setActiveTab('overview'); }}
                    className="px-4 py-2 text-slate-600 dark:text-neutral-300 hover:text-slate-800 dark:hover:text-slate-100 font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={!formData.task.trim() || isSaving}
                    className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-2"
                  >
                    {isSaving ? (
                      <>
                        <RefreshCw size={16} className="animate-spin" />
                        Saving...
                      </>
                    ) : (
                      'Save Changes'
                    )}
                  </button>
                </div>
              </div>
            </form>
          )}

          {/* Tags Tab */}
          {activeTab === 'tags' && (
            <div className="p-4">
              <div className="mb-4">
                <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-2">
                  Quick Add Tags
                </label>
                <div className="flex flex-wrap gap-2">
                  {PREDEFINED_TAGS.map(tag => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => addTag(tag)}
                      disabled={formData.tags.includes(tag)}
                      className={`px-3 py-1.5 text-sm rounded-full border transition-colors ${
                        formData.tags.includes(tag)
                          ? 'bg-slate-100 dark:bg-neutral-800 text-slate-400 dark:text-neutral-500 border-slate-200 dark:border-neutral-700 cursor-not-allowed'
                          : `${TAG_COLORS[tag]?.bg || TAG_COLORS.default.bg} ${TAG_COLORS[tag]?.text || TAG_COLORS.default.text} ${TAG_COLORS[tag]?.border || TAG_COLORS.default.border} hover:opacity-80`
                      }`}
                    >
                      #{tag}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mb-4">
                <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1">
                  Add Custom Tag
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newTag}
                    onChange={(e) => setNewTag(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addTag(newTag);
                      }
                    }}
                    placeholder="Type a tag name..."
                    className="flex-1 px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:bg-neutral-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() => addTag(newTag)}
                    disabled={!newTag.trim()}
                    className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-2">
                  Current Tags ({formData.tags.length})
                </label>
                {formData.tags.length === 0 ? (
                  <p className="text-sm text-slate-400 dark:text-neutral-500 italic">No tags added yet</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {formData.tags.map(tag => (
                      <TagBadge key={tag} tag={tag} onRemove={removeTag} />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Subtasks Tab */}
          {activeTab === 'subtasks' && (
            <div className="p-4">
              <div className="mb-4">
                <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-1">
                  Add Subtask
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={newSubtask}
                    onChange={(e) => setNewSubtask(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addSubtask();
                      }
                    }}
                    placeholder="Enter subtask..."
                    className="flex-1 px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:bg-neutral-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={addSubtask}
                    disabled={!newSubtask.trim()}
                    className="px-4 py-2 bg-indigo-600 text-white rounded-lg font-medium hover:bg-indigo-700 disabled:opacity-50"
                  >
                    Add
                  </button>
                </div>
              </div>

              {formData.subtasks.length > 0 && (
                <div className="mb-4">
                  <SubtaskProgress subtasks={formData.subtasks} />
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-slate-700 dark:text-neutral-300 mb-2">
                  Subtasks ({formData.subtasks.length})
                </label>
                {formData.subtasks.length === 0 ? (
                  <p className="text-sm text-slate-400 dark:text-neutral-500 italic">No subtasks added yet</p>
                ) : (
                  <div className="space-y-2">
                    {formData.subtasks.map(subtask => (
                      <div
                        key={subtask.id}
                        className={`flex items-center gap-3 p-2 rounded-lg border ${
                          subtask.completed
                            ? 'bg-slate-50 dark:bg-neutral-900 border-slate-200 dark:border-neutral-800'
                            : 'bg-white dark:bg-neutral-950 border-slate-200 dark:border-neutral-800'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleSubtask(subtask.id)}
                          className={`flex-shrink-0 w-5 h-5 rounded border-2 flex items-center justify-center transition-colors ${
                            subtask.completed
                              ? 'bg-emerald-500 border-emerald-500 text-white'
                              : 'border-slate-300 dark:border-neutral-700 hover:border-emerald-500'
                          }`}
                        >
                          {subtask.completed && <CheckCircle2 size={12} />}
                        </button>
                        {editingSubtaskId === subtask.id ? (
                          <input
                            type="text"
                            value={editingSubtaskText}
                            onChange={(e) => setEditingSubtaskText(e.target.value)}
                            onBlur={saveSubtaskEdit}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                saveSubtaskEdit();
                              } else if (e.key === 'Escape') {
                                setEditingSubtaskId(null);
                                setEditingSubtaskText('');
                              }
                            }}
                            autoFocus
                            className="flex-1 text-sm px-2 py-1 border border-indigo-300 dark:border-indigo-600 rounded focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:bg-neutral-900 dark:text-white"
                          />
                        ) : (
                          <span
                            onClick={() => startEditingSubtask(subtask)}
                            className={`flex-1 text-sm cursor-pointer hover:bg-slate-100 dark:hover:bg-neutral-800 px-2 py-1 rounded ${subtask.completed ? 'text-slate-400 dark:text-neutral-500 line-through' : 'text-slate-700 dark:text-neutral-300'}`}
                          >
                            {subtask.text}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => removeSubtask(subtask.id)}
                          className="text-slate-400 hover:text-rose-500 transition-colors"
                        >
                          <X size={16} />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Comments Tab */}
          {activeTab === 'comments' && (
            <div className="p-4 flex flex-col h-full">
              <div className="mb-4">
                <div className="flex gap-2">
                  <div className="flex-1 relative">
                    <textarea
                      value={newComment}
                      onChange={(e) => setNewComment(e.target.value)}
                      placeholder="Add a comment... (use @name to mention someone)"
                      rows={2}
                      className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:border-transparent resize-none text-sm dark:bg-neutral-950 dark:text-white"
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                          handleAddComment();
                        }
                      }}
                    />
                    <div className="absolute right-2 bottom-2 text-xs text-slate-400 dark:text-neutral-500">
                      {navigator.platform.includes('Mac') ? '\u2318' : 'Ctrl'}+Enter to send
                    </div>
                  </div>
                  <button
                    onClick={handleAddComment}
                    disabled={!newComment.trim() || isAddingComment}
                    className="px-3 py-2 bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 disabled:cursor-not-allowed self-end"
                  >
                    {isAddingComment ? (
                      <RefreshCw size={18} className="animate-spin" />
                    ) : (
                      <Send size={18} />
                    )}
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto space-y-3">
                {comments.length === 0 ? (
                  <div className="text-center py-8 text-slate-400 dark:text-neutral-500">
                    <MessageSquare size={32} className="mx-auto mb-2 opacity-50" />
                    <p className="text-sm">No comments yet</p>
                    <p className="text-xs mt-1">Add a comment to keep track of updates</p>
                  </div>
                ) : (
                  [...comments].reverse().map(comment => (
                    <div key={comment.id} className="bg-slate-50 dark:bg-neutral-950 rounded-lg p-3">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-sm font-medium text-slate-700 dark:text-slate-200">{comment.user}</span>
                        <span className="text-xs text-slate-400 dark:text-neutral-500">{formatTimestamp(comment.timestamp)}</span>
                      </div>
                      <p className="text-sm text-slate-600 dark:text-neutral-300">{renderCommentText(comment.text)}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}

          {/* Activity Tab */}
          {activeTab === 'activity' && (
            <div className="p-4">
              {activity.length === 0 ? (
                <div className="text-center py-8 text-slate-400 dark:text-neutral-500">
                  <History size={32} className="mx-auto mb-2 opacity-50" />
                  <p className="text-sm">No activity yet</p>
                  <p className="text-xs mt-1">Changes to this task will appear here</p>
                </div>
              ) : (
                <div className="space-y-3">
                  {[...activity].reverse().map(item => (
                    <div key={item.id} className="flex gap-3 text-sm">
                      <div className="flex-shrink-0 w-8 h-8 bg-slate-100 dark:bg-neutral-800 rounded-full flex items-center justify-center">
                        {item.type === 'comment' ? (
                          <MessageSquare size={14} className="text-slate-500 dark:text-neutral-400" />
                        ) : (
                          <History size={14} className="text-slate-500 dark:text-neutral-400" />
                        )}
                      </div>
                      <div className="flex-1 pt-1">
                        <p className="text-slate-600 dark:text-neutral-300">
                          <span className="font-medium text-slate-700 dark:text-slate-200">{item.user}</span>
                          {' '}{getActivityDescription(item)}
                        </p>
                        <p className="text-xs text-slate-400 dark:text-neutral-500 mt-0.5">{formatTimestamp(item.timestamp)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </aside>
    </div>
  );
}
