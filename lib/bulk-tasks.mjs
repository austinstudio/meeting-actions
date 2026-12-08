// Bulk edits for the board (POST /api/tasks/bulk, actions 'update' and 'restore'). Pure: the route wraps
// these in lib/task-store.mjs `updateTasks`, so a bulk edit is ONE compare-and-set write of the tasks
// array however many tasks it touches.

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export const MAX_BULK_IDS = 1000;
/** Fields a bulk edit may set, and the only fields `restore` puts back. */
export const BULK_FIELDS = ['dueDate', 'status', 'archived'];

export class BulkError extends Error {
  constructor(message) { super(message); this.name = 'BulkError'; }
}

/** Open, live task whose due date is a calendar day before `today` (YYYY-MM-DD in the owner's zone). */
export function isOverdueOn(task, today) {
  return task.status !== 'done' && !task.archived && !task.deleted
    && typeof task.dueDate === 'string' && ISO_DATE.test(task.dueDate.slice(0, 10)) && task.dueDate.slice(0, 10) < today;
}

/** Named sets of tasks, so a large clean-up does not need its ids listed by the client. */
export const SELECTORS = {
  // Never-triaged tasks whose (mostly guessed) due date has passed.
  'overdue-inbox': (task, { today }) => task.status === 'uncategorized' && isOverdueOn(task, today),
};

function validateSet(set) {
  if (!set || typeof set !== 'object') throw new BulkError('set is required');
  const clean = {};
  if ('dueDate' in set) {
    if (set.dueDate !== null && !(typeof set.dueDate === 'string' && ISO_DATE.test(set.dueDate))) {
      throw new BulkError('dueDate must be YYYY-MM-DD or null');
    }
    clean.dueDate = set.dueDate;
  }
  if ('status' in set) {
    if (typeof set.status !== 'string' || !set.status.trim() || set.status.length > 60) throw new BulkError('status must be a column id');
    clean.status = set.status;
  }
  if ('archived' in set) {
    if (typeof set.archived !== 'boolean') throw new BulkError('archived must be true or false');
    clean.archived = set.archived;
  }
  if (Object.keys(clean).length === 0) throw new BulkError(`set must include one of: ${BULK_FIELDS.join(', ')}`);
  return clean;
}

function activity(field, oldValue, newValue, user, now, n) {
  return { id: `act_${now.getTime()}_bulk_${n}`, type: 'update', field, oldValue, newValue, user, timestamp: now.toISOString(), bulk: true };
}

function applyFields(task, fields, { user, now, counter }) {
  const before = {};
  const entries = [];
  for (const field of BULK_FIELDS) {
    if (!(field in fields)) continue;
    const current = task[field] ?? (field === 'archived' ? false : null);
    const next = fields[field];
    if (current === next) continue;
    before[field] = task[field] ?? null;
    entries.push(activity(field, current, next, user, now, counter.n++));
    task[field] = next;
    if (field === 'archived') task.archivedAt = next ? now.toISOString() : null;
  }
  if (entries.length === 0) return null;
  task.activity = [...(Array.isArray(task.activity) ? task.activity : []), ...entries].slice(-50);
  task.updatedAt = now.toISOString();
  return before;
}

/**
 * Sets `set` on the user's tasks named by `ids` or by a `selector`. Returns the new array, how many tasks
 * changed, `previous` (what each changed field held before, for Undo via `restoreBulk`) and the tasks
 * that became done (the route records those for relationships, as a single PATCH does).
 */
export function applyBulkUpdate(tasks, userId, { ids, selector, set, today, user = 'Unknown', now = new Date() }) {
  const fields = validateSet(set);
  let wanted;
  if (selector !== undefined) {
    const match = SELECTORS[selector];
    if (!match) throw new BulkError(`Unknown selector: ${selector}`);
    if (!today || !ISO_DATE.test(today)) throw new BulkError('today (YYYY-MM-DD) is required with a selector');
    wanted = task => match(task, { today });
  } else {
    if (!Array.isArray(ids) || ids.length === 0) throw new BulkError('ids or selector is required');
    if (ids.length > MAX_BULK_IDS) throw new BulkError(`At most ${MAX_BULK_IDS} ids per request`);
    const idSet = new Set(ids.filter(id => typeof id === 'string'));
    wanted = task => idSet.has(task.id);
  }

  const counter = { n: 0 };
  const previous = [];
  const becameDone = [];
  const next = tasks.map(task => {
    if (task.userId !== userId || task.deleted || !wanted(task)) return task;
    const copy = { ...task };
    const wasDone = copy.status === 'done';
    const before = applyFields(copy, fields, { user, now, counter });
    if (!before) return task;
    previous.push({ id: copy.id, ...before });
    if (!wasDone && copy.status === 'done') becameDone.push(copy);
    return copy;
  });
  return { tasks: next, count: previous.length, previous, becameDone };
}

/** Undo of `applyBulkUpdate`: puts back exactly the fields listed in each `previous` item. */
export function restoreBulk(tasks, userId, { items, user = 'Unknown', now = new Date() }) {
  if (!Array.isArray(items) || items.length === 0) throw new BulkError('items is required');
  if (items.length > MAX_BULK_IDS) throw new BulkError(`At most ${MAX_BULK_IDS} items per request`);
  const byId = new Map();
  for (const item of items) {
    if (!item || typeof item.id !== 'string') throw new BulkError('each item needs an id');
    const fields = {};
    for (const field of BULK_FIELDS) if (field in item) fields[field] = item[field];
    if ('dueDate' in fields && fields.dueDate !== null && typeof fields.dueDate !== 'string') throw new BulkError('bad dueDate in items');
    if ('status' in fields && typeof fields.status !== 'string') throw new BulkError('bad status in items');
    if ('archived' in fields) fields.archived = fields.archived === true;
    byId.set(item.id, fields);
  }
  const counter = { n: 0 };
  let count = 0;
  const next = tasks.map(task => {
    const fields = byId.get(task.id);
    if (!fields || task.userId !== userId) return task;
    const copy = { ...task };
    if (!applyFields(copy, fields, { user, now, counter })) return task;
    count++;
    return copy;
  });
  return { tasks: next, count };
}
