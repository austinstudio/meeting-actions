// Small pure helpers for the board UI (pages/index.js and components). No React, no I/O, so
// tests/board-helpers.test.mjs can exercise them directly.

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * A task's due date as local midnight, or null when it has none.
 * `new Date('2026-12-06')` is UTC midnight, which is the evening of Dec 5 in US zones: a task due
 * today then reads as overdue. The calendar date is taken as written instead.
 */
export function parseDueDate(value) {
  if (!value) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));
  const date = match ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3])) : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setHours(0, 0, 0, 0);
  return date;
}

/** Whole days past the due date (0 when due today, in the future, or undated). */
export function daysLate(dueDate, now = new Date()) {
  const due = parseDueDate(dueDate);
  if (!due) return 0;
  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  return Math.max(0, Math.round((today.getTime() - due.getTime()) / DAY_MS));
}

/** Open task whose due date has passed. Undated and done tasks are never overdue. */
export function isOverdue(task, now = new Date()) {
  return task?.status !== 'done' && daysLate(task?.dueDate, now) > 0;
}

/** "3d late", "2w late", "4mo late": how late, not just that it is late. */
export function lateLabel(days) {
  if (!(days > 0)) return null;
  if (days < 14) return `${days}d late`;
  if (days < 60) return `${Math.floor(days / 7)}w late`;
  return `${Math.floor(days / 30)}mo late`;
}

/**
 * Tag filter options from the tags the given tasks actually carry: most used first, then A–Z.
 * Tags in `selected` stay listed (count 0) so an active filter can always be switched off.
 */
export function tagOptions(tasks, selected = []) {
  const counts = new Map();
  for (const task of tasks || []) {
    for (const tag of Array.isArray(task?.tags) ? task.tags : []) {
      if (typeof tag === 'string' && tag.trim()) counts.set(tag, (counts.get(tag) || 0) + 1);
    }
  }
  for (const tag of selected || []) if (!counts.has(tag)) counts.set(tag, 0);
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([tag, count]) => ({ id: tag, label: `#${tag}`, count }));
}

export const SYNC_STALE_AFTER_MS = 15 * 60 * 1000;

/** "Synced just now" / "Synced 37 min ago" / "Synced 2 h ago", and whether that is stale. */
export function syncStatus(lastSynced, now = new Date(), staleAfterMs = SYNC_STALE_AFTER_MS) {
  if (!lastSynced) return { label: 'Not synced yet', stale: false };
  const age = Math.max(0, new Date(now).getTime() - new Date(lastSynced).getTime());
  const minutes = Math.floor(age / 60000);
  let label;
  if (minutes < 1) label = 'Synced just now';
  else if (minutes < 60) label = `Synced ${minutes} min ago`;
  else if (minutes < 60 * 24) label = `Synced ${Math.floor(minutes / 60)} h ago`;
  else label = `Synced ${Math.floor(minutes / (60 * 24))} d ago`;
  return { label, stale: age >= staleAfterMs };
}

/** Local calendar date, `days` from `now`, as YYYY-MM-DD (the format a task's dueDate is stored in). */
export function dateFromToday(days, now = new Date()) {
  const d = new Date(now);
  d.setHours(12, 0, 0, 0);   // noon: adding days never slips across a daylight-saving change
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
