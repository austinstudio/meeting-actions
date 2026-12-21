import React, { useState, useEffect, useRef } from 'react';
import Head from 'next/head';
import { signOut, useSession } from 'next-auth/react';
import { LogOut } from 'lucide-react';
import { Calendar, Clock, CheckCircle2, RefreshCw, Plus, FileText, X, Users, Trash2, Archive, Pencil, Search, Sparkles, Bell, History, Sun, Moon, Monitor, Tag, Rows3, Rows4, LayoutList, PanelLeftClose, PanelLeft, Menu, SlidersHorizontal, ArrowUpDown, Gift, Bot, Github, Unlink, Mail, ListChecks } from 'lucide-react';
import { APP_VERSION, FEATURES, getNewFeatures, getAllFeatures } from '../lib/features';

import { DEFAULT_COLUMNS, COLUMN_COLORS, priorityColors, isCurrentUser } from '../components/constants';
import { parseDueDate, isOverdue, daysLate, tagOptions, groupMeetings, meetingMatches } from '../lib/board-helpers.mjs';
import Column from '../components/task/Column';
import MeetingCard from '../components/meeting/MeetingCard';
import EditMeetingModal from '../components/meeting/EditMeetingModal';
import TranscriptModal from '../components/meeting/TranscriptModal';
import ImportHistoryModal from '../components/meeting/ImportHistoryModal';
import PasteModal from '../components/meeting/PasteModal';
import TaskDrawer from '../components/task/TaskDrawer';
import AddTaskModal from '../components/task/AddTaskModal';
import AskAIModal from '../components/ai/AskAIModal';
import SuggestionsPanel, { SuggestionsButton, useSuggestions } from '../components/ai/SmartSuggestionsBar';
// PeopleGlossaryModal removed — replaced by /contacts page
import WhatsNewModal from '../components/ui/WhatsNewModal';
import ConfirmModal from '../components/ui/ConfirmModal';
import AddColumnModal from '../components/ui/AddColumnModal';
import FilterDropdown from '../components/ui/FilterDropdown';
import MobileFilterSheet from '../components/ui/MobileFilterSheet';
import SearchInput from '../components/ui/SearchInput';
import UndoToast from '../components/ui/UndoToast';
import SyncStatus from '../components/ui/SyncStatus';
import HeaderStat from '../components/ui/HeaderStat';
import BulkBar from '../components/task/BulkBar';
import useIsMobile from '../hooks/useIsMobile';
import MobileTriage from '../components/mobile/MobileTriage';
import MobileBoard from '../components/mobile/MobileBoard';

export default function MeetingKanban() {
  const { data: session } = useSession();
  const currentUser = session?.user?.name?.split(' ')[0] || 'User';
  const [tasks, setTasks] = useState([]);
  const [meetings, setMeetings] = useState([]);
  const [columns, setColumns] = useState(DEFAULT_COLUMNS);
  const [selectedMeeting, setSelectedMeeting] = useState(null);
  const [view, setView] = useState('all');
  const [showArchived, setShowArchived] = useState(false);
  const [showTrash, setShowTrash] = useState(false);
  const [showEmptyMeetings, setShowEmptyMeetings] = useState(false);
  // Sidebar meeting order. Persisted; default is the meeting's own date (newest first),
  // not the order meetings were added to the board.
  const [meetingSort, setMeetingSort] = useState('date-desc');
  useEffect(() => {
    const saved = typeof window !== 'undefined' ? localStorage.getItem('meetingSort') : null;
    if (saved) setMeetingSort(saved);
  }, []);
  const changeMeetingSort = (value) => {
    setMeetingSort(value);
    localStorage.setItem('meetingSort', value);
  };
  const MEETING_SORTS = [
    { value: 'date-desc', label: 'Meeting date · newest' },
    { value: 'date-asc', label: 'Meeting date · oldest' },
    { value: 'added-desc', label: 'Recently added' },
    { value: 'title', label: 'Title A–Z' },
    { value: 'tasks-desc', label: 'Most tasks' },
    { value: 'triage-desc', label: 'Needs triage first' },
  ];
  const sortMeetings = (list) => {
    const byDate = (m) => Date.parse(m.date || '') || 0;
    const byAdded = (m) => Date.parse(m.processedAt || m.createdAt || '') || (parseInt(String(m.id).replace(/^m_/, ''), 10) || 0);
    const cmp = {
      'date-desc': (a, b) => byDate(b) - byDate(a) || byAdded(b) - byAdded(a),
      'date-asc': (a, b) => byDate(a) - byDate(b) || byAdded(a) - byAdded(b),
      'added-desc': (a, b) => byAdded(b) - byAdded(a),
      'title': (a, b) => String(a.title || '').localeCompare(String(b.title || ''), undefined, { sensitivity: 'base' }),
      'tasks-desc': (a, b) => (b.taskCount - a.taskCount) || byDate(b) - byDate(a),
      'triage-desc': (a, b) => (b.uncategorizedCount - a.uncategorizedCount) || byDate(b) - byDate(a),
    }[meetingSort] || ((a, b) => byDate(b) - byDate(a));
    return [...list].sort(cmp);
  };
  const [loading, setLoading] = useState(true);
  const [lastSynced, setLastSynced] = useState(null);
  const [error, setError] = useState(null);
  const [showPasteModal, setShowPasteModal] = useState(false);
  const [showColumnModal, setShowColumnModal] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [confirmModal, setConfirmModal] = useState({ isOpen: false });
  const suggestionsState = useSuggestions(tasks, loading);
  // Select mode (UX-02): pick many cards, then reschedule / clear / finish / archive them in one go.
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  // Columns folded down to a rail (UX-17); remembered in this browser.
  const [collapsedColumns, setCollapsedColumns] = useState([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem('collapsedColumns') || '[]');
      if (Array.isArray(saved)) setCollapsedColumns(saved.filter(id => typeof id === 'string'));
    } catch { /* a bad saved value just means nothing is collapsed */ }
  }, []);
  const setColumnCollapsed = (columnId, collapsed) => {
    setCollapsedColumns(prev => {
      const next = collapsed ? [...new Set([...prev, columnId])] : prev.filter(id => id !== columnId);
      localStorage.setItem('collapsedColumns', JSON.stringify(next));
      return next;
    });
  };
  // Sidebar meeting search (UX-12).
  const [meetingQuery, setMeetingQuery] = useState('');
  // Undo strip for the last task moved to the trash: { taskId, message }.
  const [undoToast, setUndoToast] = useState(null);
  const undoTimer = useRef(null);
  const pendingDeletes = useRef({});
  const [editingTask, setEditingTaskState] = useState(null);
  // The drawer reports unsaved text in its Edit tab; opening another card asks before discarding it.
  const drawerDirty = useRef(false);
  const editingTaskRef = useRef(null);
  editingTaskRef.current = editingTask;
  const setEditingTask = (task) => {
    const current = editingTaskRef.current;
    if (task && current && task.id !== current.id && drawerDirty.current
      && !window.confirm('You have unsaved edits to the open task. Discard them?')) return;
    setEditingTaskState(task);
  };
  const [editingMeeting, setEditingMeeting] = useState(null);
  const [viewingTranscript, setViewingTranscript] = useState(null);
  const [returnToAskAI, setReturnToAskAI] = useState(false);
  const [addingToColumn, setAddingToColumn] = useState(null);
  const [draggingColumn, setDraggingColumn] = useState(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [processingInBackground, setProcessingInBackground] = useState(false);
  const [canNotify, setCanNotify] = useState(false);
  const processingDataRef = useRef(null);

  // New state for features
  const [theme, setTheme] = useState('system'); // 'light', 'dark', 'system'
  const [tagFilter, setTagFilter] = useState([]); // Array of tags to filter by
  const [dueDateFilter, setDueDateFilter] = useState(null); // 'overdue', 'today', 'this-week', 'upcoming', null
  const [viewDensity, setViewDensity] = useState('normal'); // 'compact', 'normal', 'spacious'
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false); // Collapsible sidebar
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false); // Mobile sidebar drawer
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false); // Mobile filter sheet
  const [showImportHistory, setShowImportHistory] = useState(false); // Import history modal
  // showGlossary removed — replaced by /contacts page
  const [showWhatsNew, setShowWhatsNew] = useState(false); // What's New modal
  const [newFeatures, setNewFeatures] = useState([]); // Features to display in What's New
  const [showAllFeatures, setShowAllFeatures] = useState(false); // Show all features vs just new
  const [showAskAI, setShowAskAI] = useState(false); // AI Assistant modal
  const [githubStatus, setGithubStatus] = useState(null); // GitHub connection status
  const isMobile = useIsMobile();
  const [mobileView, setMobileView] = useState('triage'); // 'triage' | 'board'
  const [showOnlyMyTasksInUncategorized, setShowOnlyMyTasksInUncategorized] = useState(false); // Filter for uncategorized column

  // Fetch GitHub connection status
  const fetchGithubStatus = async () => {
    try {
      const response = await fetch('/api/github/status');
      if (response.ok) {
        const data = await response.json();
        setGithubStatus(data);
      }
    } catch (error) {
      console.error('Failed to fetch GitHub status:', error);
    }
  };

  // Check for GitHub connection result from OAuth callback
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('github_connected') === 'true') {
      fetchGithubStatus();
      // Clean up URL
      window.history.replaceState({}, '', window.location.pathname);
    }
    if (params.get('github_error')) {
      console.error('GitHub connection error:', params.get('github_error'));
      // Clean up URL
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  // Fetch GitHub status on mount
  useEffect(() => {
    if (session) {
      fetchGithubStatus();
    }
  }, [session]);

  // Initialize theme from localStorage and system preference
  useEffect(() => {
    const savedTheme = localStorage.getItem('theme') || 'system';
    const savedDensity = localStorage.getItem('viewDensity') || 'normal';
    const savedSidebarState = localStorage.getItem('sidebarCollapsed') === 'true';
    setTheme(savedTheme);
    setViewDensity(savedDensity);
    setSidebarCollapsed(savedSidebarState);

    // Apply theme
    applyTheme(savedTheme);

    // Listen for system preference changes
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = () => {
      if (savedTheme === 'system') {
        applyTheme('system');
      }
    };
    mediaQuery.addEventListener('change', handleChange);

    // Keyboard shortcut for sidebar toggle (Cmd/Ctrl + B)
    const handleKeyDown = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'b') {
        e.preventDefault();
        setSidebarCollapsed(prev => {
          const newState = !prev;
          localStorage.setItem('sidebarCollapsed', String(newState));
          return newState;
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      mediaQuery.removeEventListener('change', handleChange);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  const applyTheme = (themeValue) => {
    const isDark = themeValue === 'dark' ||
      (themeValue === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);

    if (isDark) {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  };

  const changeTheme = (newTheme) => {
    setTheme(newTheme);
    localStorage.setItem('theme', newTheme);
    applyTheme(newTheme);
  };

  const changeViewDensity = (density) => {
    setViewDensity(density);
    localStorage.setItem('viewDensity', density);
  };

  const toggleSidebar = () => {
    setSidebarCollapsed(prev => {
      const newState = !prev;
      localStorage.setItem('sidebarCollapsed', String(newState));
      return newState;
    });
  };

  // Check for overdue tasks and send notification on page load
  useEffect(() => {
    const lastNotified = localStorage.getItem('lastOverdueNotification');
    const today = new Date().toDateString();

    if (lastNotified !== today && tasks.length > 0) {
      const overdueTasks = tasks.filter(t => isOverdue(t) && isCurrentUser(t.owner, currentUser) && !t.archived && !t.deleted);

      if (overdueTasks.length > 0 && canNotify) {
        sendNotification(
          'Overdue Tasks',
          `You have ${overdueTasks.length} overdue task${overdueTasks.length > 1 ? 's' : ''} that need attention.`
        );
        localStorage.setItem('lastOverdueNotification', today);
      }
    }
  }, [tasks, canNotify]);

  // Check notification permission on mount
  useEffect(() => {
    if ('Notification' in window) {
      setCanNotify(Notification.permission === 'granted');
    }
  }, []);

  // Request notification permission
  const requestNotificationPermission = async () => {
    if ('Notification' in window) {
      const permission = await Notification.requestPermission();
      setCanNotify(permission === 'granted');
      return permission === 'granted';
    }
    return false;
  };

  // Send browser notification
  const sendNotification = (title, body) => {
    if (canNotify && 'Notification' in window) {
      new Notification(title, {
        body,
        icon: '/favicon.ico',
        tag: 'meeting-actions'
      });
    }
  };

  // Fetch data from API
  const fetchData = async () => {
    try {
      setLoading(true);
      const [dataRes, columnsRes] = await Promise.all([
        fetch('/api/webhook'),
        fetch('/api/columns')
      ]);
      if (!dataRes.ok || !columnsRes.ok) throw new Error(`Sync failed (${dataRes.ok ? columnsRes.status : dataRes.status})`);
      const data = await dataRes.json();
      const columnsData = await columnsRes.json();

      setMeetings(data.meetings || []);
      setTasks(data.tasks || []);
      setColumns(columnsData.columns || DEFAULT_COLUMNS);
      setLastSynced(new Date());
      setError(null);
    } catch (err) {
      setError('Failed to fetch data');
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  // Background refresh while at least one task has a GitHub issue that
  // hasn't been resolved yet. Polls the lightweight webhook endpoint every
  // 8s and silently updates `tasks`. React's reconciliation only re-renders
  // cards that actually changed (e.g., status moved to 'done', or
  // githubResolution stamped on it). Interval clears automatically when no
  // tasks are pending so we're not polling forever.
  const hasPendingAutoImplement = tasks.some(
    t => t.githubIssueNumber && !t.githubResolution
  );

  useEffect(() => {
    if (!hasPendingAutoImplement) return;

    let cancelled = false;
    const interval = setInterval(async () => {
      try {
        const response = await fetch('/api/webhook');
        if (!response.ok || cancelled) return;
        const data = await response.json();
        if (cancelled) return;
        if (Array.isArray(data.tasks)) setTasks(data.tasks);
        if (Array.isArray(data.meetings)) setMeetings(data.meetings);
      } catch (err) {
        console.error('Background refresh failed:', err);
      }
    }, 8000);

    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [hasPendingAutoImplement]);

  // Check for new features on mount
  useEffect(() => {
    const checkNewFeatures = async () => {
      try {
        const response = await fetch('/api/user-preferences');
        if (!response.ok) return;

        const data = await response.json();
        const features = getNewFeatures(data.lastSeenVersion);

        if (features.length > 0) {
          setNewFeatures(features);
          setShowWhatsNew(true);
        }
      } catch (err) {
        console.error('Failed to check for new features:', err);
      }
    };

    checkNewFeatures();
  }, []);

  // Handle What's New modal dismiss
  const handleWhatsNewDismiss = async () => {
    setShowWhatsNew(false);
    setShowAllFeatures(false);

    // Only update lastSeenVersion if we were showing new features (not release history)
    if (!showAllFeatures) {
      try {
        await fetch('/api/user-preferences', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lastSeenVersion: APP_VERSION })
        });
      } catch (err) {
        console.error('Failed to update last seen version:', err);
      }
    }
  };

  // Open release history modal
  const handleShowReleaseHistory = () => {
    setNewFeatures(getAllFeatures());
    setShowAllFeatures(true);
    setShowWhatsNew(true);
  };

  // Process a pasted transcript
  const handlePasteSubmit = async ({ title, transcript }) => {
    setIsProcessing(true);
    setError(null);

    // Store the request data in case we switch to background processing
    processingDataRef.current = { title, transcript };

    try {
      const response = await fetch('/api/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          transcript,
          title,
          date: new Date().toLocaleDateString('en-CA')   // the browser's calendar date, not UTC
        })
      });

      const data = await response.json();

      if (data.success) {
        setMeetings(prev => [data.meeting, ...prev]);
        setTasks(prev => [...data.tasks, ...prev]);
        setShowPasteModal(false);

        // Send notification if processing was in background
        if (processingInBackground) {
          sendNotification(
            'Meeting processed!',
            `Extracted ${data.tasks.length} action items from "${data.meeting.title}"`
          );
        }
      } else {
        setError(data.error || 'Failed to process transcript');
        if (processingInBackground) {
          sendNotification('Processing failed', data.error || 'Failed to process transcript');
        }
      }
    } catch (err) {
      setError('Failed to process transcript');
      console.error(err);
      if (processingInBackground) {
        sendNotification('Processing failed', 'Failed to process transcript');
      }
    } finally {
      setIsProcessing(false);
      setProcessingInBackground(false);
      processingDataRef.current = null;
    }
  };

  // Bulk import handler - processes multiple files sequentially
  const handleBulkSubmit = async (files) => {
    setIsProcessing(true);
    setProcessingInBackground(true); // Auto-enable background mode for bulk
    setShowPasteModal(false);
    setError(null);

    let successCount = 0;
    let totalTasks = 0;

    for (const file of files) {
      try {
        const response = await fetch('/api/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            transcript: file.transcript,
            title: file.title,
            date: new Date().toLocaleDateString('en-CA')   // the browser's calendar date, not UTC
          })
        });

        const data = await response.json();

        if (data.success) {
          setMeetings(prev => [data.meeting, ...prev]);
          setTasks(prev => [...data.tasks, ...prev]);
          successCount++;
          totalTasks += data.tasks.length;
        }
      } catch (err) {
        console.error(`Failed to process ${file.title}:`, err);
      }
    }

    setIsProcessing(false);
    setProcessingInBackground(false);

    // Send completion notification
    if (canNotify) {
      sendNotification(
        'Bulk import complete!',
        `Processed ${successCount}/${files.length} files, extracted ${totalTasks} action items`
      );
    }
  };

  // Handle switching to background processing
  const handleProcessInBackground = async () => {
    // Request notification permission if not already granted
    if (!canNotify) {
      const granted = await requestNotificationPermission();
      if (!granted) {
        // Still allow background processing, just won't get notification
        console.log('Notifications not granted, continuing without');
      }
    }

    // Close modal and show skeletons
    setShowPasteModal(false);
    setProcessingInBackground(true);
  };

  const handleDrop = async (taskId, newStatus, targetIndex) => {
    // Get tasks in the target column, sorted by current order
    const columnTasks = tasks
      .filter(t => t.status === newStatus && t.id !== taskId && !t.deleted)
      .sort((a, b) => {
        if (a.pinned && !b.pinned) return -1;
        if (!a.pinned && b.pinned) return 1;
        return (a.order ?? Number.MAX_SAFE_INTEGER) - (b.order ?? Number.MAX_SAFE_INTEGER);
      });

    // Insert at target position
    const updatedTasks = [...columnTasks];
    const movingTask = tasks.find(t => t.id === taskId);
    if (targetIndex !== undefined && targetIndex >= 0) {
      updatedTasks.splice(targetIndex, 0, { ...movingTask, status: newStatus });
    } else {
      updatedTasks.push({ ...movingTask, status: newStatus });
    }

    // Recalculate order values
    const updates = updatedTasks.map((t, idx) => ({ id: t.id, order: idx }));

    // Optimistic update
    setTasks(prev => prev.map(t => {
      if (t.id === taskId) {
        const newOrder = updates.find(u => u.id === taskId)?.order ?? t.order;
        return { ...t, status: newStatus, order: newOrder };
      }
      const orderUpdate = updates.find(u => u.id === t.id);
      if (orderUpdate) {
        return { ...t, order: orderUpdate.order };
      }
      return t;
    }));

    try {
      // Update the dragged task's status
      await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus, order: updates.find(u => u.id === taskId)?.order })
      });

      // Bulk update order for all tasks in the column
      if (updates.length > 1) {
        await fetch('/api/tasks/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'reorder', updates })
        });
      }
    } catch (err) {
      console.error('Failed to update task:', err);
    }
  };

  const handlePinTask = async (taskId, pinned) => {
    // Optimistic update
    setTasks(prev => prev.map(t =>
      t.id === taskId ? { ...t, pinned, pinnedAt: pinned ? new Date().toISOString() : null } : t
    ));

    try {
      await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinned })
      });
    } catch (err) {
      console.error('Failed to pin task:', err);
      fetchData();
    }
  };

  const handleUpdateDueDate = async (taskId, newDueDate) => {
    // Optimistic update
    setTasks(prev => prev.map(t =>
      t.id === taskId ? { ...t, dueDate: newDueDate } : t
    ));

    try {
      await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dueDate: newDueDate })
      });
    } catch (err) {
      console.error('Failed to update due date:', err);
      fetchData();
    }
  };

  const UNDO_WINDOW_MS = 8000;
  useEffect(() => () => clearTimeout(undoTimer.current), []);

  const dismissUndoToast = () => {
    clearTimeout(undoTimer.current);
    setUndoToast(null);
  };

  // Moves the task to the trash straight away and offers Undo for a few seconds (UX-05). The trash is a
  // soft delete, so a confirmation dialog on every delete only slowed the common case down.
  const handleDeleteTask = (taskId) => {
    const task = tasks.find(t => t.id === taskId);
    if (!task) return;

    setTasks(prev => prev.map(t =>
      t.id === taskId ? { ...t, deleted: true, deletedAt: new Date().toISOString() } : t
    ));

    const title = task.task || 'Task';
    clearTimeout(undoTimer.current);
    setUndoToast({ message: `Moved to trash: ${title.slice(0, 60)}${title.length > 60 ? '…' : ''}`, undo: () => undoDelete(taskId) });
    undoTimer.current = setTimeout(() => setUndoToast(null), UNDO_WINDOW_MS);

    pendingDeletes.current[taskId] = (async () => {
      try {
        const res = await fetch(`/api/tasks/${taskId}`, {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ permanent: false })
        });
        if (!res.ok) throw new Error(`Delete failed (${res.status})`);
      } catch (err) {
        console.error('Failed to delete task:', err);
        await fetchData();   // the server still has the task: put it back on the board
        clearTimeout(undoTimer.current);
        setUndoToast({ message: 'Could not move that task to the trash. It is back on the board.', undoable: false });
        undoTimer.current = setTimeout(() => setUndoToast(null), UNDO_WINDOW_MS);
      } finally {
        delete pendingDeletes.current[taskId];
      }
    })();
  };

  const undoDelete = async (taskId) => {
    // Let the delete reach the server first, so the restore cannot be overtaken by it.
    await pendingDeletes.current[taskId];
    handleRestoreTask(taskId);
  };

  const handleUndo = () => {
    const undo = undoToast?.undo;
    dismissUndoToast();
    undo?.();
  };

  const showToast = (toast) => {
    clearTimeout(undoTimer.current);
    setUndoToast(toast);
    undoTimer.current = setTimeout(() => setUndoToast(null), UNDO_WINDOW_MS);
  };

  // ---- Bulk actions (select mode) ----

  const toggleSelected = (taskId) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId); else next.add(taskId);
      return next;
    });
  };

  const exitSelectMode = () => {
    setSelectMode(false);
    setSelectedIds(new Set());
  };

  const postBulk = async (body) => {
    const res = await fetch('/api/tasks/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.success) throw new Error(data.error || `Bulk action failed (${res.status})`);
    return data;
  };

  // One request and one write for the whole selection; the toast's Undo puts every task back.
  const handleBulkApply = async (set, label) => {
    const ids = [...selectedIds];
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    const wanted = new Set(ids);
    const stamp = new Date().toISOString();
    setTasks(prev => prev.map(t => (wanted.has(t.id) ? { ...t, ...set, ...(set.archived ? { archivedAt: stamp } : {}) } : t)));
    setSelectedIds(new Set());
    try {
      const data = await postBulk({ action: 'update', ids, set });
      const previous = data.previous || [];
      showToast({
        message: `${label}: ${data.count} ${data.count === 1 ? 'task' : 'tasks'}`,
        undoable: previous.length > 0,
        undo: async () => {
          try {
            await postBulk({ action: 'restore', items: previous });
          } catch (err) {
            console.error('Failed to undo bulk action:', err);
            setError('Could not undo that change.');
          }
          fetchData();
        },
      });
    } catch (err) {
      console.error('Bulk action failed:', err);
      await fetchData();
      showToast({ message: `Could not apply that to ${ids.length} tasks. Nothing was changed.`, undoable: false });
    } finally {
      setBulkBusy(false);
    }
  };

  const handleRestoreTask = async (taskId) => {
    // Optimistic update
    setTasks(prev => prev.map(t =>
      t.id === taskId ? { ...t, deleted: false, deletedAt: null } : t
    ));

    try {
      await fetch(`/api/tasks/${taskId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ restore: true })
      });
    } catch (err) {
      console.error('Failed to restore task:', err);
      fetchData();
    }
  };

  const handlePermanentDelete = (taskId) => {
    const task = tasks.find(t => t.id === taskId);
    if (!task) return;

    setConfirmModal({
      isOpen: true,
      title: 'Permanently Delete',
      message: 'This will permanently delete the task. This action cannot be undone.',
      subMessage: task.task?.slice(0, 100) + (task.task?.length > 100 ? '...' : ''),
      confirmLabel: 'Delete Forever',
      onConfirm: async () => {
        setTasks(prev => prev.filter(t => t.id !== taskId));
        setConfirmModal({ isOpen: false });

        try {
          await fetch(`/api/tasks/${taskId}`, {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ permanent: true })
          });
        } catch (err) {
          console.error('Failed to permanently delete task:', err);
          fetchData();
        }
      },
      onCancel: () => setConfirmModal({ isOpen: false })
    });
  };

  const handleEditTask = async (taskId, updatedData) => {
    // Optimistic update
    setTasks(prev => prev.map(t =>
      t.id === taskId ? { ...t, ...updatedData } : t
    ));

    try {
      const response = await fetch(`/api/tasks/${taskId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedData)
      });

      const data = await response.json();
      if (data.success) {
        // Update with server response to get activity log
        setTasks(prev => prev.map(t =>
          t.id === taskId ? data.task : t
        ));

      }
    } catch (err) {
      console.error('Failed to update task:', err);
      fetchData(); // Refresh on error
    }
  };

  const handleAddComment = async (taskId, comment) => {
    try {
      const response = await fetch(`/api/tasks/${taskId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comment, user: currentUser })
      });

      const data = await response.json();
      if (data.success) {
        // Update the task in state with new comment
        setTasks(prev => prev.map(t =>
          t.id === taskId ? data.task : t
        ));
      }
    } catch (err) {
      console.error('Failed to add comment:', err);
    }
  };

  const handleAddTask = async (taskData) => {
    try {
      const response = await fetch('/api/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(taskData)
      });

      const data = await response.json();

      if (data.success) {
        setTasks(prev => [data.task, ...prev]);
      } else {
        setError(data.error || 'Failed to add task');
      }
    } catch (err) {
      console.error('Failed to add task:', err);
      setError('Failed to add task');
    }
  };

  const handleColumnDrop = async (draggedColumnId, targetColumnId) => {
    if (draggedColumnId === targetColumnId) return;

    // Find indices
    const draggedIndex = columns.findIndex(c => c.id === draggedColumnId);
    const targetIndex = columns.findIndex(c => c.id === targetColumnId);

    if (draggedIndex === -1 || targetIndex === -1) return;

    // Reorder columns
    const newColumns = [...columns];
    const [draggedColumn] = newColumns.splice(draggedIndex, 1);
    newColumns.splice(targetIndex, 0, draggedColumn);

    // Update order property
    const reorderedColumns = newColumns.map((col, idx) => ({ ...col, order: idx }));

    // Optimistic update
    setColumns(reorderedColumns);

    // Save to API
    try {
      await fetch('/api/columns', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ columns: reorderedColumns })
      });
    } catch (err) {
      console.error('Failed to reorder columns:', err);
      fetchData(); // Refresh on error
    }
  };

  const handleDeleteMeeting = (meetingId, meetingTitle) => {
    setConfirmModal({
      isOpen: true,
      title: 'Delete Meeting',
      message: `Are you sure you want to delete "${meetingTitle}" and all its tasks? This cannot be undone.`,
      onConfirm: async () => {
        setMeetings(prev => prev.filter(m => m.id !== meetingId));
        setTasks(prev => prev.filter(t => t.meetingId !== meetingId));
        if (selectedMeeting === meetingId) setSelectedMeeting(null);

        try {
          await fetch(`/api/meetings/${meetingId}`, { method: 'DELETE' });
        } catch (err) {
          console.error('Failed to delete meeting:', err);
          fetchData();
        }
        setConfirmModal({ isOpen: false });
      },
      onCancel: () => setConfirmModal({ isOpen: false })
    });
  };

  const handleUpdateMeeting = async (meetingId, updates) => {
    // Optimistic update
    setMeetings(prev => prev.map(m =>
      m.id === meetingId ? { ...m, ...updates } : m
    ));

    try {
      const response = await fetch(`/api/meetings/${meetingId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      });

      if (!response.ok) {
        throw new Error('Failed to update meeting');
      }
    } catch (err) {
      console.error('Failed to update meeting:', err);
      fetchData(); // Revert on error
    }
  };

  const handleArchiveDone = async () => {
    const doneTasks = tasks.filter(t => t.status === 'done' && !t.archived);
    if (doneTasks.length === 0) return;

    setTasks(prev => prev.map(t =>
      t.status === 'done' && !t.archived
        ? { ...t, archived: true, archivedAt: new Date().toISOString() }
        : t
    ));

    try {
      await fetch('/api/tasks/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'archive-done' })
      });
    } catch (err) {
      console.error('Failed to archive tasks:', err);
      fetchData();
    }
  };

  const handleAddColumn = async ({ label, color }) => {
    try {
      const response = await fetch('/api/columns', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label, color })
      });
      const data = await response.json();
      if (data.success) {
        setColumns(data.columns);
      }
    } catch (err) {
      console.error('Failed to add column:', err);
    }
  };

  const handleSortColumn = async (columnId) => {
    // Get all non-deleted tasks in this column
    const columnTasks = tasks.filter(t => t.status === columnId && !t.deleted && !t.archived);

    if (columnTasks.length === 0) return;

    // Sort tasks by: 1) pinned, 2) priority (high > medium > low), 3) due date (earliest first)
    const priorityMap = { high: 0, medium: 1, low: 2 };

    const sortedTasks = [...columnTasks].sort((a, b) => {
      // Pinned tasks first
      if (a.pinned && !b.pinned) return -1;
      if (!a.pinned && b.pinned) return 1;

      // Then by priority
      const priorityA = priorityMap[a.priority] ?? 1;
      const priorityB = priorityMap[b.priority] ?? 1;
      if (priorityA !== priorityB) return priorityA - priorityB;

      // Then by due date (earliest first, tasks without dates go to end)
      const dateA = a.dueDate ? new Date(a.dueDate).getTime() : Infinity;
      const dateB = b.dueDate ? new Date(b.dueDate).getTime() : Infinity;
      return dateA - dateB;
    });

    // Calculate new order values
    const updates = sortedTasks.map((task, index) => ({
      id: task.id,
      order: index
    }));

    // Optimistic update
    setTasks(prev => prev.map(t => {
      const update = updates.find(u => u.id === t.id);
      if (update) {
        return { ...t, order: update.order };
      }
      return t;
    }));

    try {
      // Bulk update order
      await fetch('/api/tasks/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'reorder', updates })
      });
    } catch (err) {
      console.error('Failed to reorder tasks:', err);
      fetchData(); // Refresh on error
    }
  };

  const handleDeleteColumn = async (columnId) => {
    const column = columns.find(c => c.id === columnId);
    setConfirmModal({
      isOpen: true,
      title: 'Delete Column',
      message: `Are you sure you want to delete "${column?.label}"? Tasks in this column will be moved to "To Do".`,
      onConfirm: async () => {
        try {
          const response = await fetch('/api/columns', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ columnId })
          });
          const data = await response.json();
          if (data.success) {
            setColumns(data.columns);
            setTasks(prev => prev.map(t =>
              t.status === columnId ? { ...t, status: 'todo' } : t
            ));
          }
        } catch (err) {
          console.error('Failed to delete column:', err);
        }
        setConfirmModal({ isOpen: false });
      },
      onCancel: () => setConfirmModal({ isOpen: false })
    });
  };

  // Filter tasks
  const filteredTasks = tasks.filter(t => {
    // Trash filter - if viewing trash, only show deleted tasks
    if (showTrash) {
      return t.deleted === true;
    }

    // Exclude deleted tasks from normal views
    if (t.deleted) return false;

    // Archived filter
    if (!showArchived && t.archived) return false;
    if (showArchived && !t.archived) return false;

    // Meeting filter
    if (selectedMeeting && t.meetingId !== selectedMeeting) return false;

    // Type/owner filters
    if (view === 'mine' && !isCurrentUser(t.owner, currentUser)) return false;
    if (view === 'follow-ups' && t.type !== 'follow-up') return false;
    if (view === 'actions' && t.type !== 'action') return false;

    // Tag filter
    if (tagFilter.length > 0) {
      const taskTags = t.tags || [];
      if (!tagFilter.some(tag => taskTags.includes(tag))) {
        return false;
      }
    }

    // Due date filter
    if (dueDateFilter) {
      const dueDate = parseDueDate(t.dueDate);
      if (!dueDate) return false;
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const tomorrow = new Date(today);
      tomorrow.setDate(tomorrow.getDate() + 1);
      const nextWeek = new Date(today);
      nextWeek.setDate(nextWeek.getDate() + 7);

      switch (dueDateFilter) {
        case 'overdue':
          if (dueDate >= today || t.status === 'done' || !isCurrentUser(t.owner, currentUser)) return false;
          break;
        case 'today':
          if (dueDate.getTime() !== today.getTime()) return false;
          break;
        case 'this-week':
          if (dueDate < today || dueDate > nextWeek) return false;
          break;
        case 'upcoming':
          if (dueDate < today) return false;
          break;
      }
    }

    // Search filter
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      const meeting = meetings.find(m => m.id === t.meetingId);

      const searchFields = [
        t.task,
        t.owner,
        t.person,
        t.context,
        meeting?.title,
        meeting?.participants?.join(' '),
        ...(t.tags || [])
      ].filter(Boolean).join(' ').toLowerCase();

      if (!searchFields.includes(query)) {
        return false;
      }
    }

    return true;
  });

  const unfiledTasks = tasks.filter(t => t.status === 'uncategorized' && !t.deleted && !t.archived);
  const drawerTask = editingTask ? (tasks.find(t => t.id === editingTask.id && !t.deleted) || null) : null;

  const shownTasks = filteredTasks
    .filter(t => !(t.status === 'uncategorized' && showOnlyMyTasksInUncategorized && !isCurrentUser(t.owner, currentUser)))
    .filter(t => columns.some(c => c.id === t.status));
  // Select all leaves out cards folded away in a collapsed column: what you cannot see is not selected.
  const shownTaskIds = shownTasks.filter(t => !collapsedColumns.includes(t.status)).map(t => t.id);
  const shownTaskIdsByColumn = shownTasks.reduce((counts, t) => { counts[t.status] = (counts[t.status] || 0) + 1; return counts; }, {});

  // Tag filter options come from the tags the tasks actually carry (UX-11), not a fixed list.
  const availableTags = tagOptions(
    tasks.filter(t => (showTrash ? t.deleted : !t.deleted && (showArchived ? t.archived : !t.archived))),
    tagFilter
  );

  // What a screen reader hears when the board changes (UX-07).
  const liveStatus = loading
    ? 'Syncing'
    : error
      ? error
      : `Showing ${filteredTasks.length} ${filteredTasks.length === 1 ? 'task' : 'tasks'}`;

  // Auto-switch to board when no unfiled tasks on mobile
  useEffect(() => {
    if (isMobile && mobileView === 'triage' && unfiledTasks.length === 0) {
      setMobileView('board');
    }
  }, [isMobile, unfiledTasks.length, mobileView]);

  const stats = {
    total: tasks.filter(t => !t.archived && !t.deleted).length,
    mine: tasks.filter(t => isCurrentUser(t.owner, currentUser) && !t.archived && !t.deleted).length,
    // Overdue is what I owe: other people's late tasks show their date quietly and are not counted.
    overdue: tasks.filter(t => isOverdue(t) && isCurrentUser(t.owner, currentUser) && !t.archived && !t.deleted).length,
    dueToday: tasks.filter(t => {
      const due = parseDueDate(t.dueDate);
      return due && daysLate(t.dueDate) === 0 && due.getTime() <= Date.now() && t.status !== 'done' && !t.archived && !t.deleted;
    }).length,
    inbox: unfiledTasks.length,
    archived: tasks.filter(t => t.archived && !t.deleted).length,
    trash: tasks.filter(t => t.deleted).length,
  };

  // Build column stats dynamically
  const columnStats = columns.sort((a, b) => a.order - b.order).map(col => ({
    ...col,
    count: tasks.filter(t => t.status === col.id && !t.archived && !t.deleted).length
  }));

  // The Inbox stat jumps to its column: there is no status filter, and the column is the inbox.
  const jumpToColumn = (columnId) => {
    if (collapsedColumns.includes(columnId)) setColumnCollapsed(columnId, false);
    // After the next paint, so a column that was just expanded has its full width to scroll to.
    requestAnimationFrame(() => {
      const el = document.getElementById(`board-column-${columnId}`);
      if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', inline: 'start', block: 'nearest' });
      el.querySelector('[tabindex="0"]')?.focus({ preventScroll: true });
    });
  };

  return (
    <div className="h-dvh flex flex-col overflow-hidden bg-slate-50 dark:bg-black transition-colors">
      <Head>
        <title>{stats.overdue > 0 ? `Meeting Actions · ${stats.overdue} overdue` : 'Meeting Actions'}</title>
      </Head>
      <div className="sr-only" role="status" aria-live="polite">{liveStatus}</div>
      {/* Header */}
      <header className="shrink-0 bg-white dark:bg-neutral-950 border-b border-slate-200 dark:border-neutral-800 px-4 md:px-6 py-3">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            {/* Mobile menu button */}
            <button
              onClick={() => setMobileMenuOpen(true)}
              className="p-2 text-slate-500 dark:text-neutral-400 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg md:hidden"
            >
              <Menu size={20} />
            </button>
            <div className="min-w-0">
              <h1 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white whitespace-nowrap">Meeting Actions</h1>
              <p className="text-sm text-slate-500 dark:text-neutral-400 mt-0.5 hidden xl:block truncate">Extract and track action items from your meetings</p>
            </div>
          </div>
          <div className="flex items-center gap-2 md:gap-4 shrink-0">
            {/* Refresh, with how long ago the board was synced (UX-14) */}
            <SyncStatus lastSynced={lastSynced} loading={loading} error={error} onRefresh={fetchData} />

            {/* Divider - hidden on mobile */}
            <div className="w-px h-10 bg-slate-200 dark:bg-neutral-800 hidden md:block" />

            {/* Four counters that drive a decision; each one is a filter (UX-10). Per-column counts live
                on the column headers. */}
            <div className="hidden md:flex items-center gap-1">
              <HeaderStat
                value={stats.mine}
                label="My Tasks"
                active={view === 'mine'}
                onClick={() => setView(view === 'mine' ? 'all' : 'mine')}
                title="Show only tasks I own"
              />
              <HeaderStat
                value={stats.inbox}
                label="Inbox"
                onClick={() => jumpToColumn('uncategorized')}
                title="Jump to the Uncategorized column"
              />
              <HeaderStat
                value={stats.dueToday}
                label="Due today"
                tone={stats.dueToday > 0 ? 'warning' : 'neutral'}
                active={dueDateFilter === 'today'}
                onClick={() => setDueDateFilter(dueDateFilter === 'today' ? null : 'today')}
                title="Show tasks due today"
              />
              <HeaderStat
                value={stats.overdue}
                label="Overdue"
                tone={stats.overdue > 0 ? 'danger' : 'neutral'}
                active={dueDateFilter === 'overdue'}
                onClick={() => setDueDateFilter(dueDateFilter === 'overdue' ? null : 'overdue')}
                title="Show overdue tasks"
              />
            </div>

            {/* User Menu */}
            {session && (
              <div
                className="relative group shrink-0"
                onKeyDown={(e) => {
                  if (e.key === 'Escape' && e.currentTarget.contains(document.activeElement)) document.activeElement.blur();
                }}
              >
                <button
                  className="flex items-center gap-2 p-1.5 text-slate-500 dark:text-neutral-400 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500"
                  title={session.user?.email}
                  aria-label="Account menu"
                  aria-haspopup="menu"
                >
                  {session.user?.image ? (
                    <img src={session.user.image} alt="" className="w-7 h-7 min-w-7 rounded-full" />
                  ) : (
                    <div className="w-7 h-7 min-w-7 rounded-full bg-indigo-100 dark:bg-orange-500/20 flex items-center justify-center text-sm font-medium text-indigo-600 dark:text-orange-500">
                      {session.user?.email?.[0].toUpperCase()}
                    </div>
                  )}
                </button>
                <div className="absolute right-0 top-full mt-1 bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-lg shadow-lg opacity-0 invisible group-hover:opacity-100 group-hover:visible group-focus-within:opacity-100 group-focus-within:visible transition-all z-50 min-w-[240px]">
                  <div className="px-3 py-2 border-b border-slate-200 dark:border-neutral-800">
                    <div className="text-sm font-medium text-slate-700 dark:text-neutral-200 truncate">{session.user?.name || 'User'}</div>
                    <div className="text-xs text-slate-500 dark:text-neutral-400 truncate">{session.user?.email}</div>
                  </div>

                  {/* Theme Options */}
                  <div className="px-3 py-2 border-b border-slate-200 dark:border-neutral-800">
                    <div className="text-xs text-slate-400 dark:text-neutral-500 mb-1.5">Theme</div>
                    <div className="flex gap-1">
                      {[
                        { id: 'light', icon: Sun },
                        { id: 'dark', icon: Moon },
                        { id: 'system', icon: Monitor },
                      ].map(option => (
                        <button
                          key={option.id}
                          onClick={() => changeTheme(option.id)}
                          className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-xs rounded ${theme === option.id ? 'bg-indigo-100 dark:bg-orange-500/20 text-indigo-600 dark:text-orange-500' : 'text-slate-500 dark:text-neutral-400 hover:bg-slate-100 dark:hover:bg-neutral-800'}`}
                          title={option.id.charAt(0).toUpperCase() + option.id.slice(1)}
                          aria-label={option.id.charAt(0).toUpperCase() + option.id.slice(1)}
                        >
                          <option.icon size={14} />
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* View Density Options */}
                  <div className="px-3 py-2 border-b border-slate-200 dark:border-neutral-800">
                    <div className="text-xs text-slate-400 dark:text-neutral-500 mb-1.5">Card Density</div>
                    <div className="flex gap-1">
                      {[
                        { id: 'compact', icon: Rows4 },
                        { id: 'normal', icon: Rows3 },
                        { id: 'spacious', icon: LayoutList },
                      ].map(option => (
                        <button
                          key={option.id}
                          onClick={() => changeViewDensity(option.id)}
                          className={`flex-1 flex items-center justify-center gap-1 px-2 py-1.5 text-xs rounded ${viewDensity === option.id ? 'bg-indigo-100 dark:bg-orange-500/20 text-indigo-600 dark:text-orange-500' : 'text-slate-500 dark:text-neutral-400 hover:bg-slate-100 dark:hover:bg-neutral-800'}`}
                          title={option.id.charAt(0).toUpperCase() + option.id.slice(1)}
                          aria-label={option.id.charAt(0).toUpperCase() + option.id.slice(1)}
                        >
                          <option.icon size={14} />
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* What's New Link */}
                  <button
                    onClick={handleShowReleaseHistory}
                    className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-600 dark:text-neutral-300 hover:bg-slate-50 dark:hover:bg-neutral-800 border-b border-slate-200 dark:border-neutral-800"
                  >
                    <Gift size={16} />
                    What's New
                  </button>

                  {/* GitHub Connection */}
                  <div className="px-3 py-2 border-b border-slate-200 dark:border-neutral-800">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2 text-sm text-slate-600 dark:text-neutral-300">
                        <Github size={16} title="GitHub Integration" />
                        {githubStatus?.connected ? (
                          <span>@{githubStatus.username}</span>
                        ) : (
                          <span>GitHub</span>
                        )}
                      </div>
                      {githubStatus?.connected ? (
                        <button
                          onClick={async () => {
                            if (confirm('Disconnect your GitHub account?')) {
                              try {
                                await fetch('/api/github/status', { method: 'DELETE' });
                                fetchGithubStatus();
                              } catch (error) {
                                console.error('Failed to disconnect GitHub:', error);
                              }
                            }
                          }}
                          className="p-1 text-slate-400 dark:text-neutral-500 hover:text-rose-500 dark:hover:text-rose-400 rounded hover:bg-slate-100 dark:hover:bg-neutral-800"
                          title="Disconnect GitHub"
                          aria-label="Disconnect GitHub"
                        >
                          <Unlink size={14} />
                        </button>
                      ) : (
                        <a
                          href="/api/github/connect"
                          className="text-xs text-indigo-600 dark:text-orange-500 hover:text-indigo-700 dark:hover:text-orange-400"
                        >
                          Connect
                        </a>
                      )}
                    </div>
                  </div>

                  <button
                    onClick={() => signOut({ callbackUrl: '/login' })}
                    className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-600 dark:text-neutral-300 hover:bg-slate-50 dark:hover:bg-neutral-800 rounded-b-lg"
                  >
                    <LogOut size={16} />
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="relative flex flex-1 min-h-0">
        {/* Mobile sidebar backdrop */}
        {mobileMenuOpen && (
          <div
            className="fixed inset-0 bg-black/50 z-40 md:hidden"
            onClick={() => setMobileMenuOpen(false)}
          />
        )}

        {/* Sidebar - drawer on mobile, fixed on desktop */}
        <aside className={`
          ${sidebarCollapsed ? 'md:w-16' : 'md:w-80'}
          fixed md:relative inset-y-0 left-0 z-50 md:z-auto
          w-64
          transform ${mobileMenuOpen ? 'translate-x-0' : '-translate-x-full'} md:translate-x-0
          border-r border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-950
          h-full md:h-auto
          transition-all duration-300 ease-in-out flex flex-col overflow-hidden
        `}>
          {sidebarCollapsed ? (
            /* Collapsed Sidebar */
            <div className="flex flex-col items-center gap-2 p-2 pt-4">
              {/* Expand button */}
              <button
                onClick={toggleSidebar}
                className="p-2 text-slate-400 dark:text-neutral-500 hover:text-slate-600 dark:hover:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors"
                title="Expand sidebar (⌘B)"
              >
                <PanelLeft size={20} />
              </button>

              {/* Add Meeting Button - Icon only */}
              <button
                onClick={() => setShowPasteModal(true)}
                className="w-10 h-10 flex items-center justify-center border border-emerald-600 dark:border-orange-500 text-emerald-600 dark:text-orange-500 rounded-lg hover:bg-emerald-50 dark:hover:bg-orange-500/10 transition-colors"
                title="Add Meeting Transcript"
              >
                <Plus size={18} />
              </button>

              {/* Meetings count badge */}
              <button
                onClick={toggleSidebar}
                className="w-10 h-10 flex flex-col items-center justify-center text-slate-500 dark:text-neutral-400 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors"
                title={`${meetings.length} meetings - Click to expand`}
              >
                <FileText size={16} />
                <span className="text-[10px] mt-0.5">{meetings.length}</span>
              </button>

              {/* Import History Button */}
              <button
                onClick={() => setShowImportHistory(true)}
                className="w-10 h-10 flex items-center justify-center text-slate-500 dark:text-neutral-400 hover:text-indigo-600 dark:hover:text-orange-500 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors"
                title="Import History"
                    aria-label="Import History"
              >
                <History size={16} />
              </button>

              {/* Contacts Link */}
              <a
                href="/contacts"
                className="w-10 h-10 flex items-center justify-center text-slate-500 dark:text-neutral-400 hover:text-indigo-600 dark:hover:text-orange-500 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors"
                title="Contacts"
                    aria-label="Contacts"
              >
                <Users size={16} />
              </a>

              {/* Follow-ups Link */}
              <a
                href="/triage"
                className="w-10 h-10 flex items-center justify-center text-slate-500 dark:text-neutral-400 hover:text-indigo-600 dark:hover:text-orange-500 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors"
                title="Follow-ups"
                    aria-label="Follow-ups"
              >
                <Mail size={16} />
              </a>

              {/* Divider */}
              <div className="w-8 h-px bg-slate-200 dark:bg-neutral-800 my-1" />

              {/* Archive button */}
              <button
                onClick={() => {
                  setShowArchived(!showArchived);
                  if (showTrash) setShowTrash(false);
                }}
                className={`w-10 h-10 flex flex-col items-center justify-center rounded-lg transition-colors ${showArchived ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400' : 'text-slate-500 dark:text-neutral-400 hover:bg-slate-100 dark:hover:bg-neutral-800'}`}
                title={showArchived ? 'Show active tasks' : `View archived (${stats.archived})`}
              >
                <Archive size={16} />
                {stats.archived > 0 && <span className="text-[10px] mt-0.5">{stats.archived}</span>}
              </button>

              {/* Trash button */}
              <button
                onClick={() => {
                  setShowTrash(!showTrash);
                  if (showArchived) setShowArchived(false);
                }}
                className={`w-10 h-10 flex flex-col items-center justify-center rounded-lg transition-colors ${showTrash ? 'bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-400' : 'text-slate-500 dark:text-neutral-400 hover:bg-slate-100 dark:hover:bg-neutral-800'}`}
                title={showTrash ? 'Back to tasks' : `View trash (${stats.trash})`}
              >
                <Trash2 size={16} />
                {stats.trash > 0 && <span className="text-[10px] mt-0.5">{stats.trash}</span>}
              </button>
            </div>
          ) : (
            /* Expanded Sidebar */
            <div className="flex-1 flex flex-col min-h-0">
              {/* Fixed Header Section */}
              <div className="px-4 pt-4 pb-2 flex-shrink-0">
                <div className="flex items-center gap-2 mb-3">
                  {/* Mobile close button */}
                  <button
                    onClick={() => setMobileMenuOpen(false)}
                    className="p-1.5 text-slate-400 dark:text-neutral-500 hover:text-slate-600 dark:hover:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors md:hidden"
                  >
                    <X size={18} />
                  </button>
                  <h2 className="font-semibold text-slate-700 dark:text-slate-200">Meetings</h2>
                  <button
                    onClick={() => { setShowPasteModal(true); setMobileMenuOpen(false); }}
                    className="flex items-center gap-1 px-2 py-1 text-xs border border-emerald-600 dark:border-orange-500 text-emerald-600 dark:text-orange-500 rounded-md font-medium hover:bg-emerald-50 dark:hover:bg-orange-500/10 transition-colors"
                    title="Add Meeting Transcript"
                  >
                    <Plus size={12} />
                    Add
                  </button>
                  <button
                    onClick={() => { setShowImportHistory(true); setMobileMenuOpen(false); }}
                    className="p-1.5 text-slate-400 dark:text-neutral-500 hover:text-indigo-600 dark:hover:text-orange-500 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors"
                    title="Import History"
                    aria-label="Import History"
                  >
                    <History size={16} />
                  </button>
                  <a
                    href="/contacts"
                    className="p-1.5 text-slate-400 dark:text-neutral-500 hover:text-indigo-600 dark:hover:text-orange-500 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors"
                    title="Contacts"
                    aria-label="Contacts"
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <Users size={16} />
                  </a>
                  <a
                    href="/triage"
                    className="p-1.5 text-slate-400 dark:text-neutral-500 hover:text-indigo-600 dark:hover:text-orange-500 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors"
                    title="Follow-ups"
                    aria-label="Follow-ups"
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    <Mail size={16} />
                  </a>
                  <div className="flex-1" />
                  <button
                    onClick={toggleSidebar}
                    className="p-1.5 text-slate-400 dark:text-neutral-500 hover:text-slate-600 dark:hover:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors hidden md:block"
                    title="Collapse sidebar (⌘B)"
                  >
                    <PanelLeftClose size={18} />
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => { setSelectedMeeting(null); setMobileMenuOpen(false); }}
                    className={`flex-1 min-w-0 text-left px-3 py-2 rounded-lg text-sm transition-colors ${!selectedMeeting ? 'bg-indigo-100 dark:bg-orange-500/20 text-indigo-700 dark:text-orange-500 font-medium' : 'text-slate-600 dark:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800'}`}
                  >
                    All Meetings ({meetings.length})
                  </button>
                  <label
                    className="relative flex items-center text-slate-400 dark:text-neutral-500 hover:text-slate-600 dark:hover:text-neutral-300 cursor-pointer"
                    title={`Sort: ${MEETING_SORTS.find(o => o.value === meetingSort)?.label || ''}`}
                  >
                    <ArrowUpDown size={16} className="pointer-events-none" />
                    <select
                      aria-label="Sort meetings"
                      value={meetingSort}
                      onChange={(e) => changeMeetingSort(e.target.value)}
                      className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                    >
                      {MEETING_SORTS.map(o => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="relative mt-2">
                  <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 dark:text-neutral-500 pointer-events-none" />
                  <input
                    type="search"
                    value={meetingQuery}
                    onChange={(e) => setMeetingQuery(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Escape' && meetingQuery) { e.stopPropagation(); setMeetingQuery(''); } }}
                    placeholder="Find a meeting"
                    aria-label="Find a meeting by title, attendee or date"
                    className="w-full pl-8 pr-2 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-slate-700 dark:text-neutral-200 placeholder:text-slate-400 dark:placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-indigo-500 dark:focus:ring-orange-500"
                  />
                </div>
              </div>

              {/* Scrollable Meetings List */}
              <div className="flex-1 overflow-y-auto px-4 min-h-0">
                {loading && meetings.length === 0 ? (
                  <div className="text-center py-8 text-slate-400 dark:text-neutral-500">
                    <RefreshCw size={24} className="animate-spin mx-auto mb-2" />
                    <p className="text-sm">Loading...</p>
                  </div>
                ) : meetings.length === 0 ? (
                  <div className="text-center py-8 text-slate-400 dark:text-neutral-500">
                    <FileText size={32} className="mx-auto mb-2 opacity-50" />
                    <p className="text-sm mb-2">No meetings yet</p>
                    <p className="text-xs">Click "Add Meeting Transcript" to get started</p>
                  </div>
                ) : (
                  <div className="space-y-2 pb-2">
                    {(() => {
                      const searching = meetingQuery.trim().length > 0;
                      const listed = sortMeetings(meetings
                        .map(meeting => {
                          const meetingTasks = tasks.filter(t => t.meetingId === meeting.id && !t.archived && !t.deleted);
                          return {
                            ...meeting,
                            taskCount: meetingTasks.length,
                            uncategorizedCount: meetingTasks.filter(t => t.status === 'uncategorized').length
                          };
                        })
                        // A search looks through every meeting, including the ones with no tasks.
                        .filter(meeting => (searching ? meetingMatches(meeting, meetingQuery) : (showEmptyMeetings || meeting.taskCount > 0))));
                      if (searching && listed.length === 0) {
                        return <p className="text-sm text-slate-500 dark:text-neutral-400 py-6 text-center">No meeting matches “{meetingQuery.trim()}”</p>;
                      }
                      // Date headings only make sense when the list is in date order.
                      const dated = meetingSort === 'date-desc' || meetingSort === 'date-asc';
                      const groups = dated ? groupMeetings(listed) : [{ key: 'all', label: null, meetings: listed }];
                      return groups.map(group => (
                        <section key={group.key} aria-label={group.label || 'Meetings'} className="space-y-2">
                          {group.label && (
                            <div className="sticky top-0 z-20 -mx-1 px-1 py-1 bg-white dark:bg-neutral-950 text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-neutral-400 flex items-center justify-between">
                              <span>{group.label}</span>
                              <span className="tabular-nums font-normal">{group.meetings.length}</span>
                            </div>
                          )}
                          {group.meetings.map(meeting => (
                            <MeetingCard
                              key={meeting.id}
                              meeting={meeting}
                              taskCount={meeting.taskCount}
                              isSelected={selectedMeeting === meeting.id}
                              onClick={() => { setSelectedMeeting(meeting.id === selectedMeeting ? null : meeting.id); setMobileMenuOpen(false); }}
                              onDelete={handleDeleteMeeting}
                              onEdit={setEditingMeeting}
                              onViewTranscript={setViewingTranscript}
                              isEmpty={meeting.taskCount === 0}
                              uncategorizedCount={meeting.uncategorizedCount}
                            />
                          ))}
                        </section>
                      ));
                    })()}
                    {/* Show empty meetings toggle */}
                    {!meetingQuery.trim() && meetings.some(m => tasks.filter(t => t.meetingId === m.id && !t.archived && !t.deleted).length === 0) && (
                      <button
                        onClick={() => setShowEmptyMeetings(!showEmptyMeetings)}
                        className="w-full text-xs text-slate-400 dark:text-neutral-500 hover:text-slate-600 dark:hover:text-slate-400 py-2 flex items-center justify-center gap-1"
                      >
                        {showEmptyMeetings ? (
                          <>Hide empty meetings</>
                        ) : (
                          <>Show {meetings.filter(m => tasks.filter(t => t.meetingId === m.id && !t.archived && !t.deleted).length === 0).length} empty meetings</>
                        )}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Fixed Bottom Section - Archive & Trash */}
              <div className="flex-shrink-0 px-4 pb-4 pt-3 border-t border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-950 space-y-1">
                <button
                  onClick={handleArchiveDone}
                  disabled={(columnStats.find(c => c.id === 'done')?.count || 0) === 0}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-sm text-slate-600 dark:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <Archive size={16} />
                  Archive completed ({columnStats.find(c => c.id === 'done')?.count || 0})
                </button>
                <button
                  onClick={() => {
                    setShowArchived(!showArchived);
                    if (showTrash) setShowTrash(false);
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg ${showArchived ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400' : 'text-slate-600 dark:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800'}`}
                >
                  <FileText size={16} />
                  {showArchived ? 'Show active tasks' : `View archived${stats.archived > 0 ? ` (${stats.archived})` : ''}`}
                </button>
                <button
                  onClick={() => {
                    setShowTrash(!showTrash);
                    if (showArchived) setShowArchived(false);
                  }}
                  className={`w-full flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg ${showTrash ? 'bg-rose-100 dark:bg-rose-900/30 text-rose-700 dark:text-rose-400' : 'text-slate-600 dark:text-neutral-300 hover:bg-slate-100 dark:hover:bg-neutral-800'}`}
                >
                  <Trash2 size={16} />
                  {showTrash ? 'Back to tasks' : `View trash${stats.trash > 0 ? ` (${stats.trash})` : ''}`}
                </button>
              </div>
            </div>
          )}
        </aside>

        {/* Main Content */}
        <main className={`flex-1 min-w-0 min-h-0 flex flex-col ${isMobile ? '' : 'p-3 md:p-6 overflow-x-auto'}`}>
          {isMobile ? (
            mobileView === 'triage' && unfiledTasks.length > 0 ? (
              <MobileTriage
                tasks={unfiledTasks}
                columns={columns}
                meetings={meetings}
                onAssign={handleDrop}
                onDelete={handleDeleteTask}
                onPin={handlePinTask}
                onViewBoard={() => setMobileView('board')}
                onEditTask={(task) => setEditingTask(task)}
              />
            ) : (
              <MobileBoard
                tasks={filteredTasks}
                columns={columns}
                meetings={meetings}
                onEditTask={(task) => setEditingTask(task)}
                onViewTriage={() => setMobileView('triage')}
                unfiledCount={unfiledTasks.length}
              />
            )
          ) : (
          <>
          {/* Filters - Compact single row with dropdowns */}
          <div className="flex items-center justify-between gap-2 md:gap-4 mb-4 md:mb-6">
            <div className="flex items-center gap-2 flex-wrap flex-1">
              <SearchInput
                value={searchQuery}
                onChange={setSearchQuery}
                resultCount={filteredTasks.length}
              />

              {/* Mobile filter button */}
              <button
                onClick={() => setMobileFiltersOpen(true)}
                className="flex md:hidden items-center gap-1.5 px-3 py-2 text-sm border border-slate-200 dark:border-neutral-700 rounded-lg text-slate-600 dark:text-neutral-300 hover:bg-slate-50 dark:hover:bg-neutral-800"
              >
                <SlidersHorizontal size={16} />
                Filters
                {(tagFilter.length > 0 || dueDateFilter || view !== 'all') && (
                  <span className="w-5 h-5 rounded-full bg-indigo-600 dark:bg-orange-500 text-white text-xs flex items-center justify-center">
                    {(tagFilter.length > 0 ? 1 : 0) + (dueDateFilter ? 1 : 0) + (view !== 'all' ? 1 : 0)}
                  </span>
                )}
              </button>

              {/* Desktop filters */}
              <div className="hidden md:contents">
                <div className="w-px h-6 bg-slate-200 dark:bg-neutral-800" />

                {/* View Dropdown */}
                <FilterDropdown
                  label={view === 'all' ? 'View' : view === 'mine' ? 'My Tasks' : view === 'actions' ? 'Actions' : 'Follow-ups'}
                  options={[
                    { id: 'all', label: 'All Items', count: filteredTasks.length },
                    { id: 'mine', label: 'My Tasks', count: stats.mine },
                    { id: 'actions', label: 'Actions' },
                    { id: 'follow-ups', label: 'Follow-ups' },
                  ]}
                  value={view}
                  onChange={setView}
                />

                {/* Due Date Dropdown */}
                <FilterDropdown
                  label={dueDateFilter ? dueDateFilter === 'overdue' ? 'Overdue' : dueDateFilter === 'today' ? 'Today' : dueDateFilter === 'this-week' ? 'This Week' : 'Upcoming' : 'Due'}
                  icon={Clock}
                  options={[
                    { id: null, label: 'Any time' },
                    { id: 'overdue', label: 'Overdue', color: 'text-rose-500' },
                    { id: 'today', label: 'Due Today', color: 'text-amber-500' },
                    { id: 'this-week', label: 'This Week', color: 'text-blue-500' },
                    { id: 'upcoming', label: 'Upcoming' },
                  ]}
                  value={dueDateFilter}
                  onChange={setDueDateFilter}
                />

                {/* Tags Dropdown */}
                <FilterDropdown
                  label="Tags"
                  icon={Tag}
                  badge={tagFilter.length > 0 ? tagFilter.length : null}
                  options={availableTags}
                  emptyLabel="No tags on these tasks yet"
                  value={tagFilter}
                  onChange={setTagFilter}
                  multiple
                />
              </div>

              {/* Active Filters as Chips - hidden on mobile */}
              {(searchQuery || selectedMeeting || showArchived || tagFilter.length > 0 || dueDateFilter || view !== 'all') && (
                <div className="hidden md:contents">
                  <div className="w-px h-6 bg-slate-200 dark:bg-neutral-800" />

                  {searchQuery && (
                    <button
                      onClick={() => setSearchQuery('')}
                      className="px-2 py-1 rounded-full text-xs bg-indigo-100 dark:bg-orange-500/20 text-indigo-700 dark:text-orange-500 font-medium flex items-center gap-1"
                    >
                      &quot;{searchQuery.slice(0, 12)}{searchQuery.length > 12 ? '...' : ''}&quot;
                      <X size={12} />
                    </button>
                  )}

                  {selectedMeeting && (
                    <button
                      onClick={() => setSelectedMeeting(null)}
                      className="px-2 py-1 rounded-full text-xs bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400 font-medium flex items-center gap-1"
                    >
                      <FileText size={10} />
                      {meetings.find(m => m.id === selectedMeeting)?.title?.slice(0, 15)}...
                      <X size={12} />
                    </button>
                  )}

                  {showArchived && (
                    <span className="px-2 py-1 rounded-full text-xs bg-slate-200 dark:bg-neutral-700 text-slate-600 dark:text-neutral-300 font-medium flex items-center gap-1">
                      <Archive size={10} />
                      Archived
                    </span>
                  )}

                  {/* Clear all filters button */}
                  {(tagFilter.length > 0 || dueDateFilter || view !== 'all' || searchQuery || selectedMeeting) && (
                    <button
                      onClick={() => {
                        setView('all');
                        setDueDateFilter(null);
                        setTagFilter([]);
                        setSearchQuery('');
                        setSelectedMeeting(null);
                      }}
                      className="px-2 py-1 text-xs text-slate-500 dark:text-neutral-400 hover:text-slate-700 dark:hover:text-neutral-200 transition-colors"
                    >
                      Clear all
                    </button>
                  )}
                </div>
              )}
            </div>

            {!showTrash && (
              <button
                onClick={() => (selectMode ? exitSelectMode() : setSelectMode(true))}
                aria-pressed={selectMode}
                title="Select several tasks to reschedule, finish or archive together"
                className={`hidden md:flex items-center gap-2 px-3 py-1.5 text-sm rounded-lg border transition-colors whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500 ${
                  selectMode
                    ? 'bg-indigo-100 dark:bg-orange-500/20 border-indigo-200 dark:border-orange-500/40 text-indigo-700 dark:text-orange-500 font-medium'
                    : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 text-slate-600 dark:text-neutral-300 hover:border-slate-300 dark:hover:border-neutral-600'
                }`}
              >
                <ListChecks size={16} />
                Select
              </button>
            )}

            <SuggestionsButton state={suggestionsState} />

            <button
              onClick={() => setShowAskAI(true)}
              className="flex items-center gap-2 px-3 py-1.5 text-sm bg-gradient-to-r from-indigo-500 to-purple-500 dark:from-orange-500 dark:to-amber-500 text-white rounded-lg hover:from-indigo-600 hover:to-purple-600 dark:hover:from-orange-600 dark:hover:to-amber-600 transition-all shadow-sm whitespace-nowrap"
            >
              <Bot size={16} />
              <span className="hidden sm:inline">Ask AI</span>
            </button>

            <button
              onClick={() => setShowColumnModal(true)}
              className="hidden md:flex items-center gap-2 px-3 py-1.5 text-sm text-slate-600 dark:text-neutral-300 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-neutral-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus size={16} />
              Add Column
            </button>
          </div>

          {selectMode && !showTrash && (
            <BulkBar
              selectedCount={selectedIds.size}
              shownCount={shownTaskIds.length}
              onSelectAll={() => setSelectedIds(new Set(shownTaskIds))}
              onClear={() => setSelectedIds(new Set())}
              onApply={handleBulkApply}
              onExit={exitSelectMode}
              busy={bulkBusy}
            />
          )}

          <SuggestionsPanel state={suggestionsState} tasks={tasks} onEditTask={(task) => setEditingTask(task)} />

          {/* Column index (UX-17): every column one click away, with its count. */}
          <nav aria-label="Columns" className="hidden md:flex shrink-0 items-center gap-1.5 mb-3 overflow-x-auto pb-1">
            {[...columns].sort((a, b) => a.order - b.order).map(column => {
              const count = shownTaskIdsByColumn[column.id] || 0;
              const folded = collapsedColumns.includes(column.id);
              return (
                <button
                  key={column.id}
                  onClick={() => jumpToColumn(column.id)}
                  title={folded ? `Expand and go to ${column.label}` : `Go to ${column.label}`}
                  className={`shrink-0 flex items-center gap-1.5 pl-2 pr-2.5 py-1 rounded-full text-xs border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 dark:focus-visible:ring-orange-500 ${
                    folded
                      ? 'border-dashed border-slate-300 dark:border-neutral-700 text-slate-500 dark:text-neutral-400 hover:bg-slate-100 dark:hover:bg-neutral-800'
                      : 'border-slate-200 dark:border-neutral-800 bg-white dark:bg-neutral-900 text-slate-700 dark:text-neutral-200 hover:border-slate-300 dark:hover:border-neutral-600'
                  }`}
                >
                  <span aria-hidden="true" className={`w-2 h-2 rounded-full ${(COLUMN_COLORS[column.color] || COLUMN_COLORS.slate).header}`} />
                  <span className="whitespace-nowrap">{column.label}</span>
                  <span className="tabular-nums text-slate-500 dark:text-neutral-400">{count}</span>
                </button>
              );
            })}
          </nav>

          {/* Kanban Board */}
          <h2 className="sr-only">Board</h2>
          <div className="flex gap-3 md:gap-4 flex-1 min-h-0 overflow-x-auto snap-x snap-mandatory md:snap-none pt-3 -mt-3 pb-2 -mx-3 px-3 md:mx-0 md:pl-0 md:pr-3">
            {columns.sort((a, b) => a.order - b.order).map(column => (
              <div key={column.id} id={`board-column-${column.id}`} className={`relative group snap-start scroll-ml-3 ${collapsedColumns.includes(column.id) ? 'shrink-0' : 'w-[85vw] md:w-auto'}`}>
                <Column
                  column={column}
                  tasks={filteredTasks}
                  meetings={meetings}
                  onDrop={handleDrop}
                  onDeleteTask={handleDeleteTask}
                  onEditTask={(task) => setEditingTask(task)}
                  onAddTask={(columnId) => setAddingToColumn(columnId)}
                  onColumnDragStart={(columnId) => setDraggingColumn(columnId)}
                  onColumnDragEnd={() => setDraggingColumn(null)}
                  onColumnDrop={handleColumnDrop}
                  isDraggingColumn={draggingColumn === column.id}
                  showSkeletons={processingInBackground}
                  isTrashView={showTrash}
                  onRestoreTask={handleRestoreTask}
                  onPermanentDelete={handlePermanentDelete}
                  onPinTask={handlePinTask}
                  onUpdateDueDate={handleUpdateDueDate}
                  viewDensity={viewDensity}
                  onSortColumn={handleSortColumn}
                  currentUser={currentUser}
                  showOnlyMyTasks={column.id === 'uncategorized' ? showOnlyMyTasksInUncategorized : false}
                  onToggleMyTasksFilter={column.id === 'uncategorized' ? () => setShowOnlyMyTasksInUncategorized(!showOnlyMyTasksInUncategorized) : null}
                  selectMode={selectMode && !showTrash}
                  selectedIds={selectedIds}
                  onToggleSelect={toggleSelected}
                  collapsed={collapsedColumns.includes(column.id)}
                  activeTaskId={drawerTask?.id}
                  onToggleCollapse={() => setColumnCollapsed(column.id, !collapsedColumns.includes(column.id))}
                />
                {/* Delete for a custom column: a round badge hanging off the column's top-right corner, so it
                    reads as an action on the whole column and covers nothing in the header. Shown on hover or
                    keyboard focus; the board row has top padding so it is not clipped. */}
                {column.custom && !collapsedColumns.includes(column.id) && (
                  <button
                    onClick={() => handleDeleteColumn(column.id)}
                    className="absolute -top-2.5 -right-2.5 z-10 w-7 h-7 rounded-full flex items-center justify-center bg-white dark:bg-neutral-800 border border-slate-200 dark:border-neutral-600 shadow-md text-rose-600 dark:text-rose-400 hover:bg-rose-600 hover:text-white hover:border-rose-600 dark:hover:bg-rose-600 dark:hover:text-white opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-500"
                    title={`Delete the ${column.label} column`}
                    aria-label={`Delete column ${column.label}`}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            ))}
          </div>

          {error && (
            <div className="mt-4 p-3 bg-rose-50 dark:bg-rose-900/20 border border-rose-200 dark:border-rose-800 rounded-lg text-rose-700 dark:text-rose-400 text-sm">
              {error}
            </div>
          )}
          </>
          )}
        </main>

        {/* Task drawer (UX-16): beside the board on wide screens, over its right edge on narrower ones. */}
        <TaskDrawer
          isOpen={!!drawerTask}
          task={drawerTask}
          meeting={drawerTask ? meetings.find(m => m.id === drawerTask.meetingId) : null}
          columns={columns}
          currentUser={currentUser}
          onClose={() => setEditingTaskState(null)}
          onSave={handleEditTask}
          onAddComment={handleAddComment}
          onSelectMeeting={(meetingId) => setSelectedMeeting(meetingId)}
          onDirtyChange={(dirty) => { drawerDirty.current = dirty; }}
          githubStatus={githubStatus}
          onRefreshGithubStatus={fetchGithubStatus}
        />
      </div>

      {/* Modals */}
      <PasteModal
        isOpen={showPasteModal}
        onClose={() => setShowPasteModal(false)}
        onSubmit={handlePasteSubmit}
        onBulkSubmit={handleBulkSubmit}
        isProcessing={isProcessing}
        onProcessInBackground={handleProcessInBackground}
        canNotify={canNotify}
        meetings={meetings}
      />

      <AddColumnModal
        isOpen={showColumnModal}
        onClose={() => setShowColumnModal(false)}
        onSubmit={handleAddColumn}
      />

      <ConfirmModal
        isOpen={confirmModal.isOpen}
        title={confirmModal.title}
        message={confirmModal.message}
        onConfirm={confirmModal.onConfirm}
        onCancel={confirmModal.onCancel}
      />

      <EditMeetingModal
        isOpen={!!editingMeeting}
        meeting={editingMeeting}
        onClose={() => setEditingMeeting(null)}
        onSave={handleUpdateMeeting}
      />

      <TranscriptModal
        isOpen={!!viewingTranscript}
        meeting={viewingTranscript}
        onClose={() => {
          setViewingTranscript(null);
          if (returnToAskAI) { setReturnToAskAI(false); setShowAskAI(true); }
        }}
      />

      <ImportHistoryModal
        isOpen={showImportHistory}
        onClose={() => setShowImportHistory(false)}
        meetings={meetings}
        onSelectMeeting={(meetingId) => {
          setSelectedMeeting(meetingId);
          setMobileMenuOpen(false);
        }}
      />

      {/* PeopleGlossaryModal removed — replaced by /contacts page */}

      <AddTaskModal
        isOpen={!!addingToColumn}
        columnId={addingToColumn}
        columns={columns}
        onClose={() => setAddingToColumn(null)}
        onSave={handleAddTask}
        currentUser={currentUser}
      />

      {/* Mobile Filter Sheet */}
      <MobileFilterSheet
        isOpen={mobileFiltersOpen}
        onClose={() => setMobileFiltersOpen(false)}
        view={view}
        setView={setView}
        dueDateFilter={dueDateFilter}
        setDueDateFilter={setDueDateFilter}
        tagFilter={tagFilter}
        setTagFilter={setTagFilter}
        stats={stats}
        tags={availableTags}
      />

      {/* What's New Modal */}
      <WhatsNewModal
        isOpen={showWhatsNew}
        onClose={handleWhatsNewDismiss}
        features={newFeatures}
        showAll={showAllFeatures}
      />

      {/* AI Assistant Modal */}
      <AskAIModal
        isOpen={showAskAI}
        onClose={() => setShowAskAI(false)}
        onEditTask={(task) => setEditingTask(task)}
        onOpenMeeting={(meeting) => {
          // The transcript opens in place of the assistant, which comes back when the transcript closes.
          setShowAskAI(false);
          setReturnToAskAI(true);
          setViewingTranscript(meeting);
        }}
        tasks={tasks}
        meetings={meetings}
      />

      <UndoToast toast={undoToast} onUndo={handleUndo} onDismiss={dismissUndoToast} />
    </div>
  );
}
