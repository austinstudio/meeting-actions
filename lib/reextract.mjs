// lib/reextract.mjs
// Re-extraction of an existing meeting with a newer model: plan first, apply only what was planned.
// Pure (no KV, no model) so it is testable.
//
// The model is given the transcript AND the meeting's existing tasks, and for every action item it
// finds it says which existing task (if any) is the same commitment. That is what prevents
// duplicates: a re-found task is matched by id, never compared by wording. The plan is a list of
// field changes (each with the value it expects to replace) and additions; applying it later needs
// no second model call, and a change whose expected value no longer matches is skipped.

export const REEXTRACT_USER = 'Re-extraction';
export const MAX_ADDITIONS_PER_MEETING = 15;

const VALID_PRIORITY = new Set(['high', 'medium', 'low']);
const VALID_TYPE = new Set(['action', 'follow-up', 'enhancement', 'bug']);
const clean = (v, max) => (typeof v === 'string' && v.trim() ? v.replace(/\s+/g, ' ').trim().slice(0, max) : null);

/** Owner names that mean the site's owner, lower-cased. OWNER_ALIASES is ";"-separated ("Last, First" has a comma). */
export function ownerAliases(env = process.env) {
  const raw = env.OWNER_ALIASES || `${env.APPLAUD_OWNER_NAME || 'Corey'};Corey O'Brien;O'Brien, Corey;Corey OBrien`;
  const out = new Set(['me']);
  for (const a of String(raw).split(';')) if (a.trim()) out.add(a.trim().toLowerCase());
  return out;
}

/** One label for the site's owner: any alias becomes "Me". Other names pass through trimmed. */
export function canonicalOwner(name, aliases = ownerAliases()) {
  const n = clean(name, 80);
  if (!n) return null;
  return aliases.has(n.toLowerCase()) ? 'Me' : n;
}

/** "Speaker 2", "Speaker A", "Unknown speaker": a diarisation label, not a person. */
export function isAnonymousLabel(name) {
  return /^(speaker|unknown|participant)\b/i.test(String(name ?? '').trim());
}

/**
 * Drop the changes a plan must never make (found on the first full dry run, 2026-12-21):
 *   - an owner replaced by a diarisation label or by "Unassigned": in a transcript without real
 *     names the model cannot tell which speaker the user is, so "Me -> Speaker A" loses a real owner
 *   - a title rewritten to mention a diarisation label
 * Additions owned by a label become "Unassigned". Dropped changes are listed in `skipped`.
 */
export function sanitizePlan(plan) {
  const skipped = [...(plan.skipped || [])];
  const changes = (plan.changes || []).filter(c => {
    if (c.field === 'owner' && c.why !== 'one label for the owner' && (isAnonymousLabel(c.to) || c.to === 'Unassigned')) {
      skipped.push({ reason: 'owner would become a speaker label or Unassigned', id: c.id, from: c.from, to: c.to });
      return false;
    }
    if (c.field === 'task' && /\bspeaker\s+[a-z0-9]{1,2}\b/i.test(c.to)) {
      skipped.push({ reason: 'title would mention a speaker label', id: c.id });
      return false;
    }
    return true;
  });
  const additions = (plan.additions || []).map(a => (isAnonymousLabel(a.owner) ? { ...a, owner: 'Unassigned' } : a));
  return { ...plan, changes, additions, skipped };
}

/** The owner or the wording was changed by a person on the website (anything but an automated pass). */
export function editedByHand(task, field, automatedUsers) {
  return Array.isArray(task?.activity)
    && task.activity.some(a => a && a.type === 'update' && a.field === field && !automatedUsers.has(a.user));
}

/** What the model sees of an existing task. Closed and deleted ones are listed so they are matched, not re-added. */
export function existingTaskView(t) {
  const state = t.deleted ? 'deleted' : t.archived ? 'archived' : t.status === 'done' ? 'done' : 'open';
  return { id: t.id, task: t.task, owner: t.owner, person: t.person ?? null, type: t.type, state };
}

/**
 * Turn the model's items into a plan for one meeting.
 *   existing: every task of the meeting (open, done, archived, deleted)
 *   items:    [{ existingId|null, task, owner, person, type, priority, dueDate, context, titleInaccurate }]
 * Rules:
 *   - open tasks only are changed; done / archived / deleted ones are matched and left alone
 *   - an owner or title the user edited by hand is never overwritten
 *   - a title changes only when the model says the stored one is inaccurate
 *   - an item matching no existing task becomes an addition (capped)
 *   - open tasks no item matched are reported as `unmatched`, never removed
 */
export function planReextraction(existing, items, { aliases = ownerAliases(), automatedUsers = new Set([REEXTRACT_USER]) } = {}) {
  const byId = new Map((existing || []).map(t => [t.id, t]));
  const matched = new Set();
  const changes = [];
  const additions = [];
  const skipped = [];
  const seenNew = new Set();

  for (const item of Array.isArray(items) ? items : []) {
    const title = clean(item?.task, 300);
    if (!title) continue;
    const owner = canonicalOwner(item.owner, aliases) || 'Unassigned';
    const type = VALID_TYPE.has(item.type) ? item.type : (item.type === 'followUp' ? 'follow-up' : 'action');
    const person = type === 'follow-up' ? canonicalOwner(item.person, aliases) : null;
    const id = typeof item.existingId === 'string' ? item.existingId.trim() : '';
    const task = id ? byId.get(id) : null;

    if (!task) {
      if (id) skipped.push({ reason: 'unknown existing id', id, task: title });
      const key = title.toLowerCase();
      if (seenNew.has(key)) continue;
      seenNew.add(key);
      if (additions.length >= MAX_ADDITIONS_PER_MEETING) { skipped.push({ reason: 'addition cap reached', task: title }); continue; }
      additions.push({
        task: title, owner, type, person: person && person !== 'Me' ? person : null,
        priority: VALID_PRIORITY.has(item.priority) ? item.priority : 'medium',
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(item.dueDate || '') ? item.dueDate : null,
        context: clean(item.context, 500),
      });
      continue;
    }

    if (matched.has(task.id)) continue; // a second item claiming the same task changes nothing more
    matched.add(task.id);
    if (task.deleted || task.archived || task.status === 'done') continue;

    const currentOwner = canonicalOwner(task.owner, aliases) || 'Unassigned';
    if (owner !== task.owner) {
      // Same person under another label (Corey -> Me) is always applied; a different person only when not hand-edited.
      if (owner === currentOwner) changes.push({ id: task.id, field: 'owner', from: task.owner, to: owner, why: 'one label for the owner' });
      else if (editedByHand(task, 'owner', automatedUsers)) skipped.push({ reason: 'owner edited by hand', id: task.id, task: task.task });
      else changes.push({ id: task.id, field: 'owner', from: task.owner, to: owner });
    }
    if (item.titleInaccurate === true && title !== task.task) {
      if (editedByHand(task, 'task', automatedUsers)) skipped.push({ reason: 'title edited by hand', id: task.id, task: task.task });
      else changes.push({ id: task.id, field: 'task', from: task.task, to: title });
    }
  }

  const unmatched = (existing || [])
    .filter(t => !t.deleted && !t.archived && t.status !== 'done' && !matched.has(t.id))
    .map(t => ({ id: t.id, task: t.task, owner: t.owner }));
  return sanitizePlan({ changes, additions, unmatched, skipped });
}

/** Open tasks anywhere whose owner is an alias of the site's owner: relabel to "Me". No model involved. */
export function planOwnerRelabel(tasks, aliases = ownerAliases()) {
  return (tasks || [])
    .filter(t => t && !t.deleted && typeof t.owner === 'string' && t.owner !== 'Me' && aliases.has(t.owner.trim().toLowerCase()))
    .map(t => ({ id: t.id, field: 'owner', from: t.owner, to: 'Me', why: 'one label for the owner' }));
}

/**
 * Apply planned changes and additions to the tasks array. A change is applied only when the task
 * still belongs to the user, is still open (owner relabels excepted), and still holds the value the
 * plan saw. Returns { tasks, applied, skipped, added }.
 */
export function applyPlan(tasks, { userId, meetingId = null, changes = [], additions = [], sourceLabel = REEXTRACT_USER, now = new Date() }) {
  const stamp = now.toISOString();
  const wanted = new Map();
  for (const c of changes) {
    if (!c || typeof c.id !== 'string' || !['owner', 'task', 'person'].includes(c.field) || typeof c.to !== 'string' || !c.to.trim()) continue;
    if (!wanted.has(c.id)) wanted.set(c.id, []);
    wanted.get(c.id).push(c);
  }
  let applied = 0;
  const skipped = [];
  const next = tasks.map(task => {
    const list = task && wanted.get(task.id);
    if (!list) return task;
    if (task.userId !== userId || (meetingId && task.meetingId !== meetingId)) { skipped.push({ id: task.id, reason: 'not this user or meeting' }); return task; }
    const copy = { ...task, activity: Array.isArray(task.activity) ? [...task.activity] : [] };
    let touched = false;
    for (const c of list) {
      // The same person under a better label: allowed on closed tasks too, so history reads consistently.
      const relabel = (c.field === 'owner' && c.to === 'Me' && c.why === 'one label for the owner') || (c.field !== 'task' && c.why === 'full name');
      if (task.deleted || ((task.archived || task.status === 'done') && !relabel)) { skipped.push({ id: task.id, field: c.field, reason: 'no longer open' }); continue; }
      if (copy[c.field] !== c.from) { skipped.push({ id: task.id, field: c.field, reason: 'changed since the plan was made' }); continue; }
      copy[c.field] = c.to.trim().slice(0, c.field === 'task' ? 300 : 80);
      copy.activity.push({ id: `act_${now.getTime()}_${c.field}_${copy.activity.length}`, type: 'update', field: c.field, oldValue: c.from, newValue: copy[c.field], user: REEXTRACT_USER, timestamp: stamp });
      touched = true;
      applied++;
    }
    if (!touched) return task;
    if (copy.activity.length > 50) copy.activity = copy.activity.slice(-50);
    copy.updatedAt = stamp;
    return copy;
  });

  const existingTitles = new Set(tasks.filter(t => t && t.meetingId === meetingId).map(t => String(t.task).trim().toLowerCase()));
  const fresh = [];
  for (const a of meetingId ? additions.slice(0, MAX_ADDITIONS_PER_MEETING) : []) {
    const title = clean(a?.task, 300);
    if (!title || existingTitles.has(title.toLowerCase())) { skipped.push({ task: title, reason: 'already present' }); continue; }
    existingTitles.add(title.toLowerCase());
    const index = fresh.length;
    fresh.push({
      id: `t_${now.getTime()}_r${index}`,
      userId, meetingId, tags: [],
      task: title,
      owner: clean(a.owner, 80) || 'Unassigned',
      dueDate: /^\d{4}-\d{2}-\d{2}$/.test(a.dueDate || '') ? a.dueDate : null,
      status: 'uncategorized',
      type: VALID_TYPE.has(a.type) ? a.type : 'action',
      priority: VALID_PRIORITY.has(a.priority) ? a.priority : 'medium',
      person: clean(a.person, 80),
      context: clean(a.context, 500),
      createdAt: stamp,
      activity: [{ id: `act_${now.getTime()}_r${index}`, type: 'created', source: sourceLabel, meetingId, timestamp: stamp }],
    });
  }
  const changed = applied > 0 || fresh.length > 0;
  return { tasks: changed ? [...fresh, ...next] : tasks, applied, added: fresh.length, skipped };
}
