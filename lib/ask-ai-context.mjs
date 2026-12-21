// lib/ask-ai-context.mjs
// What Ask AI can see. Pure (no KV, no model) so it is testable.
//
// Before Dec 2026 Ask AI used lib/ai-context.js, which dropped every archived task, listed at most 30
// tasks per column and showed 10 meetings with no summary, so it could not answer anything about
// completed work or about what was said in a meeting. Here every task that is not deleted and every
// meeting is reachable: a small standing context, plus findTasks / findMeetings / transcripts on request.

/**
 * Hard caps. The first version sent every task and every meeting summary with every question:
 * 240,000 tokens per model call by Dec 2026 (2,100 tasks, 875 meetings), which is slow and costs
 * real money per question. Now the model gets a small standing picture (the owner's own open tasks,
 * recent completions, recent meetings, counts) and looks everything else up with tools.
 */
export const ASK_LIMITS = {
  maxMyOpenTasks: 300,
  recentDoneDays: 30,
  maxRecentDone: 80,
  maxRecentMeetings: 40,
  summaryChars: 220,
  /** Results returned by one find_tasks / find_meetings call. */
  maxFoundTasks: 80,
  maxFoundMeetings: 40,
  foundSummaryChars: 500,
  /** Transcripts the model may load while answering one question. */
  maxTranscripts: 6,
  /** Characters kept per transcript (about 30k tokens). */
  transcriptChars: 120_000,
  /** Rounds of tool requests per question. */
  maxToolRounds: 4,
  historyMessages: 12,
  historyChars: 4000,
};

const day = (iso) => (typeof iso === 'string' && iso.length >= 10 ? iso.slice(0, 10) : null);

/** The day a task was finished: the last move to done in its activity log, else the day it was archived. */
export function completedOn(task) {
  let latest = null;
  for (const a of Array.isArray(task?.activity) ? task.activity : []) {
    if (a && a.field === 'status' && a.newValue === 'done' && typeof a.timestamp === 'string') {
      if (!latest || a.timestamp > latest) latest = a.timestamp;
    }
  }
  return day(latest) || day(task?.archivedAt) || null;
}

const isClosed = (t) => t.archived || t.status === 'done';
const oneLine = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

function taskLine(t, meetingTitle) {
  let line = `- [ID:${t.id}] "${oneLine(t.task)}" | Owner: ${t.owner || 'Unassigned'} | Status: ${t.status}`;
  if (t.archived) line += ' (archived)';
  const done = isClosed(t) ? completedOn(t) : null;
  if (done) line += ` | Completed: ${done}`;
  if (t.dueDate) line += ` | Due: ${t.dueDate}`;
  if (t.priority) line += ` | Priority: ${t.priority}`;
  if (t.type === 'follow-up' && t.person) line += ` | Follow-up with: ${t.person}`;
  if (t.meetingId) line += ` | Meeting: [ID:${t.meetingId}]${meetingTitle ? ` ${oneLine(meetingTitle)}` : ''}`;
  if (t.tags?.length) line += ` | Tags: ${t.tags.join(', ')}`;
  return line;
}

const meetingLine = (m, summaryChars) => {
  let line = `- [ID:${m.id}] ${m.date || 'no date'} "${oneLine(m.title)}"`;
  if (m.participants?.length) line += ` | Participants: ${m.participants.slice(0, 25).join(', ')}${m.participants.length > 25 ? ', …' : ''}`;
  if (m.hasTranscript) line += ' | transcript';
  const sum = oneLine(m.summary);
  if (sum) line += ` | Summary: ${sum.length > summaryChars ? sum.slice(0, summaryChars) + '…' : sum}`;
  return line;
};
const byDateDesc = (a, b) => String(b.date || '').localeCompare(String(a.date || ''));

/**
 * The standing context sent with every question: counts, the owner's own open tasks, what was
 * finished recently, and the most recent meetings. Everything else is reached with findTasks /
 * findMeetings. `today` is a YYYY-MM-DD string in the owner's zone.
 */
export function buildAskContext(allTasks, allMeetings, { today, limits = ASK_LIMITS } = {}) {
  const tasks = (allTasks || []).filter(t => t && !t.deleted);
  const meetings = [...(allMeetings || [])].sort(byDateDesc);
  const titleOf = new Map(meetings.map(m => [m.id, m.title]));
  const open = tasks.filter(t => !isClosed(t));
  const closed = tasks.filter(isClosed);

  const mine = open.filter(t => t.owner === 'Me');
  const shownMine = mine.slice(0, limits.maxMyOpenTasks);
  const cutoff = today ? new Date(Date.parse(today) - limits.recentDoneDays * 86_400_000).toISOString().slice(0, 10) : '';
  const recentDone = closed.map(t => ({ t, d: completedOn(t) || '' })).filter(x => x.d && x.d >= cutoff)
    .sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0)).map(x => x.t);
  const shownDone = recentDone.slice(0, limits.maxRecentDone);
  const shownMeetings = meetings.slice(0, limits.maxRecentMeetings);

  const owners = new Map();
  for (const t of open) owners.set(t.owner || 'Unassigned', (owners.get(t.owner || 'Unassigned') || 0) + 1);
  const topOwners = [...owners].sort((a, b) => b[1] - a[1]).slice(0, 40);
  const overdue = today ? mine.filter(t => t.dueDate && t.dueDate < today).length : 0;
  const dates = meetings.map(m => m.date).filter(Boolean);

  let c = `TODAY'S DATE: ${today || 'unknown'}\n\n`;
  c += `WHAT EXISTS (use find_tasks and find_meetings to see anything not listed below):\n`;
  c += `- Open tasks: ${open.length} (${mine.length} owned by Me, ${overdue} of those overdue)\n- Completed or archived tasks: ${closed.length}\n`;
  c += `- Meetings: ${meetings.length}${dates.length ? `, from ${dates[dates.length - 1]} to ${dates[0]}` : ''}\n`;
  c += `- Open tasks by owner: ${topOwners.map(([n, k]) => `${n} ${k}`).join(', ')}${owners.size > topOwners.length ? ', …' : ''}\n\n`;

  c += `MY OPEN TASKS (${mine.length}):\n`;
  for (const t of shownMine) c += taskLine(t, titleOf.get(t.meetingId)) + '\n';
  if (mine.length > shownMine.length) c += `  ... ${mine.length - shownMine.length} more; use find_tasks\n`;

  c += `\nFINISHED IN THE LAST ${limits.recentDoneDays} DAYS (${recentDone.length}, newest first):\n`;
  for (const t of shownDone) c += taskLine(t, titleOf.get(t.meetingId)) + '\n';
  if (recentDone.length > shownDone.length) c += `  ... ${recentDone.length - shownDone.length} more; use find_tasks\n`;

  c += `\nMOST RECENT MEETINGS (${shownMeetings.length} of ${meetings.length}). "transcript" means get_meeting_transcripts can load the full text:\n`;
  for (const m of shownMeetings) c += meetingLine(m, limits.summaryChars) + '\n';

  return { context: c, tasks, meetings };
}

const words = (text) => String(text ?? '').toLowerCase().split(/[^\p{L}\p{N}']+/u).filter(w => w.length > 1);
const hasAll = (haystack, needles) => { const h = haystack.toLowerCase(); return needles.every(n => h.includes(n)); };
const inRange = (d, from, to) => (!from || (d && d >= from)) && (!to || (d && d <= to));
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * find_tasks: tasks matching every given filter. `text` words must all appear in the task, its
 * context, owner, follow-up person or meeting title; `person` matches owner or follow-up person;
 * `state` is open | done | all; `from`/`to` bound the completion date for done tasks and the
 * creation date otherwise. Returns { total, shown, tasks: [lines] }.
 */
export function findTasks(allTasks, allMeetings, args = {}, limits = ASK_LIMITS) {
  const titleOf = new Map((allMeetings || []).map(m => [m.id, m.title]));
  const text = words(args.text), person = words(args.person);
  const state = ['open', 'done', 'all'].includes(args.state) ? args.state : 'all';
  const from = isDay(args.from) ? args.from : null, to = isDay(args.to) ? args.to : null;
  const hits = (allTasks || []).filter(t => {
    if (!t || t.deleted) return false;
    if (state === 'open' && isClosed(t)) return false;
    if (state === 'done' && !isClosed(t)) return false;
    if (args.meetingId && t.meetingId !== args.meetingId) return false;
    if (person.length && !hasAll(`${t.owner || ''} | ${t.person || ''}`, person)) return false;
    if (text.length && !hasAll(`${t.task || ''} ${t.context || ''} ${t.owner || ''} ${t.person || ''} ${titleOf.get(t.meetingId) || ''} ${(t.tags || []).join(' ')}`, text)) return false;
    if (from || to) { const d = (isClosed(t) ? completedOn(t) : null) || day(t.createdAt); if (!inRange(d, from, to)) return false; }
    return true;
  });
  const shown = hits.slice(0, limits.maxFoundTasks);
  return { total: hits.length, shown: shown.length, tasks: shown.map(t => taskLine(t, titleOf.get(t.meetingId))) };
}

/**
 * find_meetings: meetings matching every given filter, newest first. `text` words must all appear in
 * the title or summary; `participant` in the participant list; `from`/`to` bound the meeting date.
 * Returns { total, shown, meetings: [lines] } with longer summaries than the standing context.
 */
export function findMeetings(allMeetings, args = {}, limits = ASK_LIMITS) {
  const text = words(args.text), participant = words(args.participant);
  const from = isDay(args.from) ? args.from : null, to = isDay(args.to) ? args.to : null;
  const hits = [...(allMeetings || [])].sort(byDateDesc).filter(m => {
    if (participant.length && !hasAll((m.participants || []).join(' | '), participant)) return false;
    if (text.length && !hasAll(`${m.title || ''} ${m.summary || ''}`, text)) return false;
    return inRange(m.date, from, to);
  });
  const shown = hits.slice(0, limits.maxFoundMeetings);
  return { total: hits.length, shown: shown.length, meetings: shown.map(m => meetingLine(m, limits.foundSummaryChars)) };
}

/** Which of the requested meeting ids may be loaded: the user's own, with a transcript, not yet loaded, within the cap. */
export function selectTranscriptIds(requested, meetings, alreadyLoaded, limits = ASK_LIMITS) {
  const byId = new Map((meetings || []).map(m => [m.id, m]));
  const allowed = [];
  const skipped = [];
  const seen = new Set(alreadyLoaded);
  for (const raw of Array.isArray(requested) ? requested : []) {
    const id = String(raw ?? '').replace(/^\[?ID:/i, '').replace(/\]$/, '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const m = byId.get(id);
    if (!m) skipped.push({ meeting_id: id, reason: 'unknown meeting id' });
    else if (!m.hasTranscript) skipped.push({ meeting_id: id, reason: 'this meeting has no transcript' });
    else if (alreadyLoaded.size + allowed.length >= limits.maxTranscripts) skipped.push({ meeting_id: id, reason: `limit of ${limits.maxTranscripts} transcripts per question reached` });
    else allowed.push(id);
  }
  return { allowed, skipped };
}

export function clipTranscript(text, limits = ASK_LIMITS) {
  const t = String(text ?? '');
  if (t.length <= limits.transcriptChars) return { text: t, truncated: false };
  return { text: t.slice(0, limits.transcriptChars), truncated: true };
}

/** Ids cited in an answer: [[TASK:id]] and [[MEETING:id]] or [[MEETING:id@12:34]]. */
export function parseCitations(text) {
  const taskIds = new Set();
  const meetingIds = new Set();
  for (const m of String(text ?? '').matchAll(/\[\[TASK:([\w-]+)\]\]/g)) taskIds.add(m[1]);
  for (const m of String(text ?? '').matchAll(/\[\[MEETING:([\w-]+)(?:@[\d:]+)?\]\]/g)) meetingIds.add(m[1]);
  return { taskIds: [...taskIds], meetingIds: [...meetingIds] };
}

/** Chat history in the shape the model accepts: alternating roles, starting with the user, bounded. */
export function cleanHistory(history, limits = ASK_LIMITS) {
  const out = [];
  for (const msg of (Array.isArray(history) ? history : []).slice(-limits.historyMessages)) {
    const text = typeof msg?.content === 'string' ? msg.content.slice(0, limits.historyChars) : '';
    if (!text.trim()) continue;
    const role = msg.role === 'user' ? 'user' : 'model';
    const last = out[out.length - 1];
    if (last && last.role === role) last.parts[0].text += '\n\n' + text;
    else out.push({ role, parts: [{ text }] });
  }
  while (out.length && out[0].role !== 'user') out.shift();
  // The next message is the user's, so the history must end on the model's turn.
  while (out.length && out[out.length - 1].role !== 'model') out.pop();
  return out;
}
