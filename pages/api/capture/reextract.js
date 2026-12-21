// pages/api/capture/reextract.js
// Re-run task extraction on meetings that already have tasks, with the current extraction model.
// Two steps so nothing changes unseen: `plan` (one model call, writes nothing) and `apply` (no model
// call; applies exactly the changes sent, each only if the task still holds the value the plan saw).
//
//   GET                                         -> meetings in scope + owner labels to unify
//   POST { action: 'plan',  meetingId }         -> { plan } for that meeting
//   POST { action: 'apply', meetingId, changes, additions } -> what was applied
//   POST { action: 'relabel', changes }         -> apply owner relabels (any meeting; "Corey" -> "Me")
//   POST { action: 'rename',  changes, pairs }  -> apply full-name renames ("Mark" -> "Mark Szarka") from GET's nameProposals,
//                                                plus owner-confirmed { from, to } pairs applied to every task labelled `from`
//
// In scope: the user's meetings with a transcript and at least one task that is neither done,
// archived nor deleted; the per-day quick-capture meetings are left out (short notes parsed on the phone).
// Bounds: one meeting and one model call per `plan` request; rules in lib/reextract.mjs.
// Auth: Authorization: Bearer <token> or the session cookie.

import { kv } from '@vercel/kv';
import { requireAuth } from '../../../lib/auth';
import { getMeetings, getTasks, getTranscript } from '../../../lib/meeting-store';
import { updateTasks } from '../../../lib/task-store.mjs';
import { getKnownPeople, reextractWithGemini, EXTRACTION_MODEL } from '../../../lib/extract';
import { applyPlan, planOwnerRelabel, planReextraction, REEXTRACT_USER } from '../../../lib/reextract.mjs';
import { REATTRIBUTION_USER } from '../../../lib/applaud-ingest.mjs';
import { planFullNames } from '../../../lib/full-names.mjs';

export const config = { maxDuration: 300 };

/** The user's contacts, for full names and aliases. */
async function userContacts(userId) {
  const all = (await kv.get('contacts')) || [];
  return all.filter(c => c && c.userId === userId && !c.deleted).map(c => ({ name: c.name, aliases: c.aliases || [] }));
}

/** Every owner / person label on the user's live tasks, with counts, most used first. */
function ownerCounts(tasks) {
  const by = new Map();
  const bump = (name, k) => { if (!name) return; const e = by.get(name) || { name, open: 0, closed: 0, asPerson: 0 }; e[k]++; by.set(name, e); };
  for (const t of tasks) {
    if (t.deleted) continue;
    bump(t.owner, isOpen(t) ? 'open' : 'closed');
    bump(t.person, 'asPerson');
  }
  return [...by.values()].sort((a, b) => (b.open + b.closed) - (a.open + a.closed) || a.name.localeCompare(b.name));
}

const isOpen = (t) => !t.deleted && !t.archived && t.status !== 'done';
// Owner changes made by these are not the user's own edits and may be corrected again.
const AUTOMATED_USERS = new Set([REEXTRACT_USER, REATTRIBUTION_USER]);

export default async function handler(req, res) {
  const userId = await requireAuth(req, res);
  if (!userId) return;

  const tasks = (await getTasks()).filter(t => t.userId === userId);
  const meetings = (await getMeetings()).filter(m => m.userId === userId);

  if (req.method === 'GET') {
    const openByMeeting = new Map();
    const totalByMeeting = new Map();
    for (const t of tasks) {
      if (!t.meetingId || t.deleted) continue;
      totalByMeeting.set(t.meetingId, (totalByMeeting.get(t.meetingId) || 0) + 1);
      if (isOpen(t)) openByMeeting.set(t.meetingId, (openByMeeting.get(t.meetingId) || 0) + 1);
    }
    const inScope = meetings
      .filter(m => m.hasTranscript && m.source !== 'quick-capture' && openByMeeting.has(m.id))
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')))
      .map(m => ({ id: m.id, title: m.title, date: m.date, source: m.source, transcriptLength: m.transcriptLength || null, openTasks: openByMeeting.get(m.id), totalTasks: totalByMeeting.get(m.id) }));
    const skippedNoTranscript = meetings.filter(m => !m.hasTranscript && openByMeeting.has(m.id)).length;
    const quickCapture = meetings.filter(m => m.source === 'quick-capture' && openByMeeting.has(m.id)).length;
    return res.status(200).json({
      model: EXTRACTION_MODEL,
      meetings: inScope,
      notInScope: { openTasksButNoTranscript: skippedNoTranscript, quickCaptureDays: quickCapture, openTasksWithoutMeeting: tasks.filter(t => isOpen(t) && !t.meetingId).length },
      ownerRelabel: planOwnerRelabel(tasks),
      owners: ownerCounts(tasks),
      nameProposals: planFullNames(tasks, meetings, { contacts: await userContacts(userId) }),
      openOwners: Object.entries(tasks.filter(isOpen).reduce((acc, t) => { acc[t.owner] = (acc[t.owner] || 0) + 1; return acc; }, {})).sort((a, b) => b[1] - a[1]).slice(0, 40),
    });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const body = req.body || {};

  if (body.action === 'relabel') {
    // Only relabels to "Me" of tasks that currently carry one of the owner's aliases are accepted.
    const allowed = new Map(planOwnerRelabel(tasks).map(c => [c.id, c]));
    const changes = (Array.isArray(body.changes) ? body.changes : []).map(c => allowed.get(c?.id)).filter(Boolean);
    let r = null;
    await updateTasks(kv, current => {
      r = applyPlan(current, { userId, changes });
      return r.applied ? { tasks: r.tasks } : null;
    });
    return res.status(200).json({ ok: true, applied: r.applied, skipped: r.skipped });
  }

  if (body.action === 'rename') {
    // Only renames this server would itself propose right now are accepted, matched on task, field and target.
    const proposed = new Map(planFullNames(tasks, meetings, { contacts: await userContacts(userId) }).map(c => [`${c.id}|${c.field}|${c.to}`, c]));
    const changes = (Array.isArray(body.changes) ? body.changes : []).map(c => proposed.get(`${c?.id}|${c?.field}|${c?.to}`)).filter(Boolean);
    // Pairs the owner confirmed by hand ("Utsab" is Utsav Haldar): every live task carrying exactly `from`.
    const clean = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, 80) : '');
    for (const pair of (Array.isArray(body.pairs) ? body.pairs : []).slice(0, 200)) {
      const from = clean(pair?.from), to = clean(pair?.to);
      if (!from || !to || from === to || from === 'Me' || from === 'Unassigned') continue;
      for (const t of tasks) {
        if (t.deleted) continue;
        for (const field of ['owner', 'person']) if (t[field] === from) changes.push({ id: t.id, field, from, to, why: 'full name' });
      }
    }
    let r = null;
    await updateTasks(kv, current => {
      r = applyPlan(current, { userId, changes });
      return r.applied ? { tasks: r.tasks } : null;
    });
    return res.status(200).json({ ok: true, applied: r.applied, skipped: r.skipped });
  }

  const meeting = meetings.find(m => m.id === body.meetingId);
  if (!meeting) return res.status(404).json({ error: 'unknown_meeting' });
  const meetingTasks = tasks.filter(t => t.meetingId === meeting.id);

  if (body.action === 'plan') {
    if (!meeting.hasTranscript) return res.status(409).json({ error: 'no_transcript' });
    const transcript = await getTranscript(meeting.id);
    if (!transcript) return res.status(409).json({ error: 'no_transcript' });
    const started = Date.now();
    let items;
    try {
      items = await reextractWithGemini(transcript, meetingTasks, { people: await getKnownPeople(userId), today: meeting.date });
    } catch (err) {
      return res.status(502).json({ error: 'extraction_failed', details: err instanceof Error ? err.message : String(err) });
    }
    const plan = planReextraction(meetingTasks, items, { automatedUsers: AUTOMATED_USERS });
    return res.status(200).json({
      meetingId: meeting.id, title: meeting.title, date: meeting.date, model: EXTRACTION_MODEL, ms: Date.now() - started,
      itemsFound: items.length, existing: meetingTasks.filter(t => !t.deleted).length, open: meetingTasks.filter(isOpen).length, plan,
    });
  }

  if (body.action === 'apply') {
    const changes = Array.isArray(body.changes) ? body.changes.slice(0, 200) : [];
    const additions = Array.isArray(body.additions) ? body.additions : [];
    let r = null;
    await updateTasks(kv, current => {
      r = applyPlan(current, { userId, meetingId: meeting.id, changes, additions, sourceLabel: `${REEXTRACT_USER} (${EXTRACTION_MODEL})` });
      return r.applied || r.added ? { tasks: r.tasks } : null;
    });
    return res.status(200).json({ ok: true, meetingId: meeting.id, applied: r.applied, added: r.added, skipped: r.skipped });
  }

  return res.status(400).json({ error: 'unknown_action' });
}
