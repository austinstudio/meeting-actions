// pages/api/applaud-webhook.js
// Contract: docs/applaud-webhook-contract.md (events, fields, responses).
//
// Receives transcript_ready webhooks from the owner's local Applaud instance and
// extracts action items with Gemini (lib/extract.js) — same pipeline as inbound-email.js.
// PRD-15 (Oct 2026): the payload may carry Teams `participants` + `meeting_source`, which are stored on the
// meeting in place of Gemini's guessed list; a later `transcript_updated` event swaps the stored transcript and
// participants of the existing meeting (matched on plaudRecordingId) without re-running extraction.
//
// Auth: HMAC-SHA256 on the raw request body via X-Applaud-Signature header.
// Set APPLAUD_WEBHOOK_SECRET in Vercel to the same value you set in
// Applaud's Settings → Webhook → Signing secret.
//
// Required env vars:
//   GEMINI_API_KEY           — Google Gemini API key
//   INBOUND_EMAIL_USER_ID    — next-auth user ID to attribute tasks to
//   APPLAUD_WEBHOOK_SECRET   — (optional but recommended) shared HMAC secret
//   APPLAUD_ACCEPT_AFTER     — (optional) ISO date; recordings that started before it are skipped
//
// Sep 2026: the Gemini + meeting-building block was accidentally dropped in the v5.8 commit, so every
// transcript 500'd with "meeting is not defined". It now lives in lib/extract.js + lib/applaud-ingest.mjs.

import crypto from 'node:crypto';
import { kv } from '@vercel/kv';
import { addMeetingWithTasks, findMatchingMeeting, getMeetings, getTasks, getTranscript, saveTranscript, updateMeetings } from '../../lib/meeting-store';
import { updateTasks } from '../../lib/task-store.mjs';
import { buildNameIndex, expandTaskNamesWithReport, fullNamesInUse, teamsRoster } from '../../lib/full-names.mjs';
import { learnContacts } from '../../lib/contacts-learn.mjs';
import { extractWithGemini, getKnownPeople, buildTaskRecords, reattributeWithGemini } from '../../lib/extract';
import { applaudMeetingDate, applaudMeetingRecord, applaudTranscriptUpdate, findApplaudDuplicate, hasNamedSpeakerGain, reattributionCandidates, allowedAttributionNames, applyReattribution, applaudParticipants, namedSpeakers } from '../../lib/applaud-ingest.mjs';
import { recordMeetingSignals } from '../../lib/relationships-store.mjs';
import { withIngestAlert, notifyIngestFailure } from '../../lib/alerts';

export const config = {
  api: {
    bodyParser: {
      sizeLimit: '10mb',
    },
  },
};

// Untitled pocket/accidental recordings produce a few words of transcript. There is nothing to
// extract, and asking Gemini for JSON on them fails (500 + alert noise), so acknowledge and skip.
const MIN_TRANSCRIPT_CHARS = 120;

// A long recording with next to no transcript is not a pocket recording: the recorder captured
// silence (a missing audio permission, a stalled tap). It is still acknowledged with 200, because a
// retry cannot help, but the owner hears about it. Applaud counts any 2xx as delivered, so without
// this a silent meeting disappears without a trace.
const SILENT_RECORDING_MIN_MS = 5 * 60_000;

async function alertIfSilentRecording(recording, chars) {
  const durationMs = Number(recording?.duration_ms) || 0;
  if (durationMs < SILENT_RECORDING_MIN_MS) return;
  const minutes = Math.round(durationMs / 60_000);
  const when = applaudMeetingDate(Number(recording?.start_time_ms) || null);
  // No title in the alert: it goes through a third-party push service.
  await notifyIngestFailure(
    'applaud-webhook',
    new Error(`Silent recording: ${minutes} min on ${when} arrived with a ${chars}-character transcript. Check the recorder's audio.`),
    { recordingId: recording?.id || null },
  );
}

function verifySignature(rawBody, signature, secret) {
  if (!secret) return true; // No secret configured — allow through
  if (!signature) return false;
  const expected = 'sha256=' + crypto
    .createHmac('sha256', secret)
    .update(rawBody)
    .digest('hex');
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function skipped(res, reason, extra = {}) {
  return res.status(200).json({ ok: true, skipped: true, reason, ...extra });
}

async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Applaud-Signature, X-Applaud-Event');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  // Verify HMAC signature
  const secret = (process.env.APPLAUD_WEBHOOK_SECRET || '').trim();
  const signature = req.headers['x-applaud-signature'] || '';
  const rawBody = JSON.stringify(req.body);
  if (!verifySignature(rawBody, signature, secret)) {
    console.error('Applaud webhook: invalid signature');
    return res.status(401).json({ error: 'Invalid signature' });
  }

  const { event, recording, content, participants, meeting_source: meetingSource } = req.body || {};

  // transcript_updated: a Teams drop file arrived after the transcript_ready send (PRD-15 R17).
  // Same signature; refreshes the stored transcript + participants, then re-attributes the existing
  // tasks' owners when the new transcript names speakers the old one did not. Never creates tasks.
  if (event === 'transcript_updated') return handleTranscriptUpdated(req, res, { recording, content, participants, meetingSource, forceReattribute: req.body?.reattribute === true });

  // Only process transcript_ready events — audio_ready has no transcript yet
  if (event !== 'transcript_ready') return skipped(res, `event=${event}`);

  const transcriptText = typeof content?.transcript_text === 'string' ? content.transcript_text.trim() : '';
  if (!transcriptText) {
    await alertIfSilentRecording(recording, 0);
    return skipped(res, 'no transcript_text');
  }
  if (transcriptText.length < MIN_TRANSCRIPT_CHARS) {
    console.log(`Applaud webhook: skipping "${recording?.filename}" (${transcriptText.length} chars, too short)`);
    await alertIfSilentRecording(recording, transcriptText.length);
    return skipped(res, 'transcript too short', { chars: transcriptText.length });
  }

  const userId = (process.env.INBOUND_EMAIL_USER_ID || '').trim();
  if (!userId) {
    console.error('INBOUND_EMAIL_USER_ID env var not set');
    return res.status(500).json({ error: 'Server not configured' });
  }

  const title = recording?.filename || 'Untitled Recording';
  const startTimeMs = Number(recording?.start_time_ms) || null;
  const durationMs = Number(recording?.duration_ms) || null;
  const meetingDate = applaudMeetingDate(startTimeMs);
  const plaudRecordingId = recording?.id || null;
  const sourceLabel = `Applaud: ${title}`;

  // Recovery guard (Sept 2026): Plaud AutoFlow emails already created meetings for
  // everything up to APPLAUD_ACCEPT_AFTER, so when Applaud replays its backlog we only
  // accept recordings after that date. Unset the env var to accept everything again.
  const acceptAfter = Date.parse(process.env.APPLAUD_ACCEPT_AFTER || '');
  if (!Number.isNaN(acceptAfter) && startTimeMs && startTimeMs < acceptAfter) {
    console.log(`Applaud webhook: skipping "${title}" (${meetingDate} is before APPLAUD_ACCEPT_AFTER)`);
    return skipped(res, 'before APPLAUD_ACCEPT_AFTER', { meetingDate });
  }

  // Idempotency: the same recording must never create two meetings.
  //  1. Same Plaud recording id or start time (Applaud replays / restarts, local-cache → cloud id).
  //  2. Same day + same title as a meeting the Plaud AutoFlow email already created
  //     (email subjects are "[Plaud-AutoFlow] MM-DD <recording title>").
  const allMeetings = await getMeetings();
  const existing = findApplaudDuplicate(allMeetings, { plaudRecordingId, startTimeMs });
  if (existing) {
    console.log(`Applaud webhook: "${title}" already imported as ${existing.id}`);
    return skipped(res, 'duplicate recording', { meeting: { id: existing.id, title: existing.title } });
  }
  const viaEmail = findMatchingMeeting(allMeetings, { title, date: meetingDate, sources: ['email'] });
  if (viaEmail) {
    console.log(`Applaud webhook: "${title}" matches email meeting ${viaEmail.id} (${viaEmail.date}); skipping`);
    return skipped(res, 'already imported via Plaud email', { meeting: { id: viaEmail.id, title: viaEmail.title } });
  }

  console.log(`Applaud webhook: processing "${title}" (${transcriptText.length} chars)`);
  const people = await getKnownPeople(userId);
  let extracted;
  try {
    // Relative deadlines ("by Friday") are resolved against the day of the meeting, not the day this
    // webhook happens to arrive: a transcript can be delivered hours or weeks late (hold, retry, resend).
    ({ extracted } = await extractWithGemini(transcriptText, { people, today: meetingDate, participants }));
  } catch (err) {
    // 502 so Applaud retries (5 s / 30 s / 2 min); the alert tells the owner if all three fail.
    console.error('Applaud webhook: Gemini extraction failed:', err);
    await notifyIngestFailure('applaud-webhook', err, { title, recordingId: plaudRecordingId });
    return res.status(502).json({ error: 'Extraction failed', details: err instanceof Error ? err.message : String(err) });
  }

  // Re-check right before writing: Gemini takes several seconds, and Applaud's poller and
  // replay endpoint can deliver the same recording concurrently. The early check above
  // catches most duplicates; this one closes the race window.
  const raced = findApplaudDuplicate(await getMeetings(), { plaudRecordingId, startTimeMs });
  if (raced) {
    console.log(`Applaud webhook: "${title}" was imported concurrently as ${raced.id}; skipping`);
    return skipped(res, 'duplicate recording (raced)', { meeting: { id: raced.id, title: raced.title } });
  }

  const meeting = applaudMeetingRecord({ userId, title, extracted, transcriptText, meetingDate, plaudRecordingId, startTimeMs, durationMs, participants, meetingSource });
  // Full names wherever one person fits: this meeting's Teams names and named speakers first, then
  // contacts, then anyone seen in at least two Teams-named meetings (lib/full-names.mjs).
  const nameIndex = buildNameIndex({
    local: [...(applaudParticipants(participants) || []), ...namedSpeakers(transcriptText)],
    contacts: people,
    roster: teamsRoster(allMeetings.filter(m => m.userId === userId)),
    others: fullNamesInUse((await getTasks()).filter(t => t.userId === userId)),
    minRosterMeetings: 2,
  });
  const { tasks: newTasks, corrections } = expandTaskNamesWithReport(buildTaskRecords(extracted?.tasks, { userId, meetingId: meeting.id, sourceLabel, createdAt: meeting.processedAt }), nameIndex);

  // Transcript is stored in its own key; metadata + tasks are appended to the arrays.
  await addMeetingWithTasks(meeting, newTasks);

  // Teams attendee lists carry real names: people on the list who got a task become contacts, and a
  // misspelling corrected to one of them becomes an alias (lib/contacts-learn.mjs). Never fails the import.
  if (meeting.meetingSource === 'teams') {
    const learned = await learnContacts(kv, { userId, participants: meeting.participants, taskNames: newTasks.flatMap(t => [t.owner, t.person]), corrections, meetingTitle: meeting.title });
    if (learned.added.length || learned.aliased.length) console.log(`Applaud webhook: contacts added [${learned.added.join(', ')}], aliases learned for [${learned.aliased.join(', ')}]`);
  }

  console.log(`Applaud webhook: extracted ${newTasks.length} tasks from "${meeting.title}"`);
  return res.status(200).json({
    ok: true,
    meeting: { id: meeting.id, title: meeting.title },
    taskCount: newTasks.length,
  });
}

/**
 * transcript_updated: find the meeting by plaudRecordingId for the configured user, replace its transcript
 * (own KV key) and participants/meetingSource under the meetings CAS, then let Relationships turn any new
 * participants into touches (sourceRef `meeting:<id>` makes repeats no-ops). Idempotent.
 */
async function handleTranscriptUpdated(req, res, { recording, content, participants, meetingSource, forceReattribute = false }) {
  const userId = (process.env.INBOUND_EMAIL_USER_ID || '').trim();
  if (!userId) {
    console.error('INBOUND_EMAIL_USER_ID env var not set');
    return res.status(500).json({ error: 'Server not configured' });
  }
  const plaudRecordingId = recording?.id || null;
  if (!plaudRecordingId) return res.status(400).json({ error: 'missing_recording_id' });

  // Match by recording id, else by start time: Applaud re-identifies a recording when the Plaud cloud copy of a
  // local-cache import arrives (local-<ms> → cloud id), and the meeting here still carries the old id. Same rule as
  // findApplaudDuplicate on transcript_ready; the stored id is moved to the new one below.
  const startTimeMs = Number(recording?.start_time_ms);
  const matchTarget = meetings => {
    const hit = findApplaudDuplicate(meetings, { plaudRecordingId, startTimeMs });
    return hit && hit.userId === userId ? hit : null;
  };
  const existing = matchTarget(await getMeetings());
  if (!existing) {
    console.log(`Applaud webhook: transcript_updated for unknown recording ${plaudRecordingId}`);
    return res.status(404).json({ error: 'unknown_recording' });
  }
  const isTarget = m => m && m.id === existing.id && m.userId === userId;

  const transcriptText = typeof content?.transcript_text === 'string' ? content.transcript_text.trim() : '';
  // Read the stored transcript before replacing it: the re-attribution below only runs when the new text
  // names speakers the old one did not (so a resend of the same file never costs a Gemini call).
  let previousText = null;
  if (transcriptText) {
    try { previousText = await getTranscript(existing.id); } catch (e) { console.error('Applaud webhook: transcript read failed:', e?.message || e); }
  }
  // Transcript first (small, independent key), then the metadata under compare-and-set — same order as
  // addMeetingWithTasks. saveTranscript ignores empty text, so a payload without one keeps the stored transcript.
  await saveTranscript(existing.id, transcriptText);

  let updated = null;
  await updateMeetings(kv, meetings => {
    const idx = meetings.findIndex(isTarget);
    if (idx < 0) return null;
    updated = applaudTranscriptUpdate(meetings[idx], { transcriptText, participants, meetingSource });
    if (updated.plaudRecordingId !== plaudRecordingId) updated = { ...updated, plaudRecordingId };
    const next = meetings.slice();
    next[idx] = updated;
    return { meetings: next };
  });
  if (!updated) return res.status(404).json({ error: 'unknown_recording' });

  // Relationships (PRD-14): newly named roster people get a meeting touch. Never fails the update.
  try { await recordMeetingSignals(kv, updated); } catch (e) { console.error('relationships meeting signal failed:', e?.message || e); }

  console.log(`Applaud webhook: transcript_updated refreshed "${updated.title}" (${updated.id}, ${transcriptText.length} chars, ${updated.participants?.length || 0} participants)`);

  const body = { updated: true, meeting: { id: updated.id, title: updated.title } };
  // `reattribute: true` in the payload (Applaud's resend-webhook route) runs the pass even when the stored
  // transcript already had these names — for meetings whose names landed before this feature existed.
  if (transcriptText && (forceReattribute || hasNamedSpeakerGain(previousText, transcriptText))) {
    body.reattributed = await reattributeMeetingTasks(updated, transcriptText);
  }
  // A Recap that arrives after the recording names the people; those who hold a task become contacts.
  if (updated.meetingSource === 'teams' && updated.userId) {
    const held = (await getTasks()).filter(t => t.meetingId === updated.id && !t.deleted).flatMap(t => [t.owner, t.person]);
    const learned = await learnContacts(kv, { userId: updated.userId, participants: updated.participants, taskNames: held, corrections: [], meetingTitle: updated.title });
    if (learned.added.length) body.contactsAdded = learned.added;
  }
  return res.status(200).json(body);
}

// Hard cap on re-attribution Gemini calls per UTC day (metered service). A resend storm or a bug upstream
// can at most spend this many calls; the counter key expires on its own.
const REATTRIBUTE_DAILY_CAP = 40;
const reattributeCapKey = (now = new Date()) => `applaud:reattribute:${now.toISOString().slice(0, 10)}`;

/**
 * Re-attribute this meeting's tasks against the named transcript. Best-effort: any failure logs and
 * returns 0 — the transcript/participant update above already succeeded and must not be retried for this.
 * Returns the number of tasks whose owner or person changed.
 */
async function reattributeMeetingTasks(meeting, transcriptText) {
  try {
    const candidates = reattributionCandidates(await getTasks(), meeting.id);
    if (candidates.length === 0) return 0;

    const key = reattributeCapKey();
    const used = await kv.incr(key);
    if (used === 1) await kv.expire(key, 2 * 24 * 60 * 60);
    if (used > REATTRIBUTE_DAILY_CAP) {
      console.error(`Applaud webhook: re-attribution daily cap (${REATTRIBUTE_DAILY_CAP}) reached; skipping "${meeting.title}"`);
      return 0;
    }

    const participants = Array.isArray(meeting.participants) ? meeting.participants : [];
    const assignments = await reattributeWithGemini(transcriptText, candidates, { participants, ownerName: process.env.APPLAUD_OWNER_NAME || 'Corey' });
    const allowed = allowedAttributionNames(participants, transcriptText);
    let changed = 0;
    await updateTasks(kv, tasks => {
      const outcome = applyReattribution(tasks, { meetingId: meeting.id, assignments, allowed });
      changed = outcome.changed;
      return changed ? { tasks: outcome.tasks } : null;
    });
    console.log(`Applaud webhook: re-attributed ${changed}/${candidates.length} tasks of "${meeting.title}" (${meeting.id})`);
    return changed;
  } catch (e) {
    console.error('Applaud webhook: re-attribution failed:', e?.message || e);
    return 0;
  }
}

export default withIngestAlert('applaud-webhook', handler);
