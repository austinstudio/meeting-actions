// lib/ask-ai-context.mjs
// What Ask AI can see. Pure (no KV, no model) so it is testable.
//
// Before Dec 2026 Ask AI used lib/ai-context.js, which dropped every archived task, listed at most 30
// tasks per column and showed 10 meetings with no summary, so it could not answer anything about
// completed work or about what was said in a meeting. Here: every task that is not deleted (open,
// done, archived), every meeting with its summary, and transcripts loaded on request by the model.

/** Hard caps: one question never sends more than this to the model. */
export const ASK_LIMITS = {
  maxOpenTasks: 600,
  maxClosedTasks: 1500,
  maxMeetings: 1500,
  summaryChars: 320,
  /** Transcripts the model may load while answering one question. */
  maxTranscripts: 6,
  /** Characters kept per transcript (about 30k tokens). */
  transcriptChars: 120_000,
  /** Rounds of transcript requests per question. */
  maxToolRounds: 2,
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

/**
 * The text the model reads, plus the tasks and meetings it may cite.
 * `today` is a YYYY-MM-DD string in the owner's zone.
 */
export function buildAskContext(allTasks, allMeetings, { today, limits = ASK_LIMITS } = {}) {
  const tasks = (allTasks || []).filter(t => t && !t.deleted);
  const meetings = allMeetings || [];
  const titleOf = new Map(meetings.map(m => [m.id, m.title]));

  const open = tasks.filter(t => !isClosed(t));
  // Newest finished first; tasks with no known date keep their stored (newest-first) order after those.
  const closed = tasks.filter(isClosed)
    .map((t, i) => ({ t, i, d: completedOn(t) || '' }))
    .sort((a, b) => (a.d === b.d ? a.i - b.i : a.d < b.d ? 1 : -1))
    .map(x => x.t);

  const shownOpen = open.slice(0, limits.maxOpenTasks);
  const shownClosed = closed.slice(0, limits.maxClosedTasks);
  const shownMeetings = meetings.slice(0, limits.maxMeetings);

  const overdue = today ? open.filter(t => t.dueDate && t.dueDate < today).length : 0;
  let c = `TODAY'S DATE: ${today || 'unknown'}\n\n`;
  c += `TASK SUMMARY:\n- Open: ${open.length} (overdue: ${overdue})\n- Completed or archived: ${closed.length}\n- Meetings: ${meetings.length}\n\n`;

  c += `OPEN TASKS (${open.length}):\n`;
  for (const t of shownOpen) c += taskLine(t, titleOf.get(t.meetingId)) + '\n';
  if (open.length > shownOpen.length) c += `  ... ${open.length - shownOpen.length} more open tasks not shown\n`;

  c += `\nCOMPLETED AND ARCHIVED TASKS (${closed.length}, most recently finished first):\n`;
  for (const t of shownClosed) c += taskLine(t, titleOf.get(t.meetingId)) + '\n';
  if (closed.length > shownClosed.length) c += `  ... ${closed.length - shownClosed.length} older finished tasks not shown\n`;

  c += `\nMEETINGS (${meetings.length}, newest first). "transcript" means get_meeting_transcripts can load the full text:\n`;
  for (const m of shownMeetings) {
    c += `- [ID:${m.id}] ${m.date || 'no date'} "${oneLine(m.title)}"`;
    if (m.participants?.length) c += ` | Participants: ${m.participants.join(', ')}`;
    if (m.hasTranscript) c += ' | transcript';
    const s = oneLine(m.summary);
    if (s) c += ` | Summary: ${s.length > limits.summaryChars ? s.slice(0, limits.summaryChars) + '…' : s}`;
    c += '\n';
  }
  if (meetings.length > shownMeetings.length) c += `  ... ${meetings.length - shownMeetings.length} older meetings not shown\n`;

  return { context: c, tasks: [...shownOpen, ...shownClosed], meetings: shownMeetings };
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
