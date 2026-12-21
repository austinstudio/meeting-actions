// pages/api/capture/extraction-preview.js
// Dry run of task extraction with a chosen model, to compare models before switching or re-running
// old meetings. Nothing is written: no meeting, task or transcript changes.
//
//   GET  ?limit=10            -> the newest meetings that have a transcript, with their stored tasks
//   POST { meetingId, models } -> each model's extraction of that meeting's transcript
//
// Bounds (each call is a metered model request): at most 3 models per POST, from a fixed list, one
// transcript read, and no retries. Auth: Authorization: Bearer <token>.

import { requireAuth } from '../../../lib/auth';
import { getMeetings, getTasks, getTranscript } from '../../../lib/meeting-store';
import { extractWithGemini, getKnownPeople, GEMINI_MODEL, EXTRACTION_MODEL } from '../../../lib/extract';

export const config = { maxDuration: 300 };

const ALLOWED_MODELS = new Set([GEMINI_MODEL, EXTRACTION_MODEL, 'gemini-helium', 'gemini-4-helium', 'gemini-4-neon']);
const MAX_MODELS = 3;
const MAX_LIST = 25;

const taskView = (t) => ({ task: t.task, owner: t.owner, type: t.type, priority: t.priority, person: t.person ?? null, dueDate: t.dueDate ?? null });

export default async function handler(req, res) {
  const userId = await requireAuth(req, res);
  if (!userId) return;

  const meetings = (await getMeetings()).filter(m => m.userId === userId && m.hasTranscript);

  if (req.method === 'GET') {
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 10, 1), MAX_LIST);
    // Whole meetings only: the per-day "quick captures" meetings are many short notes, not one transcript.
    const newest = meetings
      .filter(m => m.source === 'applaud' || (m.transcriptLength || 0) > 3000)
      .sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')) || String(b.processedAt || '').localeCompare(String(a.processedAt || '')))
      .slice(0, limit);
    const ids = new Set(newest.map(m => m.id));
    const tasks = (await getTasks()).filter(t => t.userId === userId && ids.has(t.meetingId));
    return res.status(200).json({
      defaults: { extraction: EXTRACTION_MODEL, previous: GEMINI_MODEL },
      meetings: newest.map(m => ({
        id: m.id, title: m.title, date: m.date, source: m.source, transcriptLength: m.transcriptLength || null,
        tasks: tasks.filter(t => t.meetingId === m.id).map(t => ({ ...taskView(t), status: t.status, archived: !!t.archived, deleted: !!t.deleted })),
      })),
    });
  }

  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { meetingId, models } = req.body || {};
  const meeting = meetings.find(m => m.id === meetingId);
  if (!meeting) return res.status(404).json({ error: 'unknown_meeting' });
  const wanted = [...new Set(Array.isArray(models) ? models : [])].filter(m => ALLOWED_MODELS.has(m)).slice(0, MAX_MODELS);
  if (wanted.length === 0) return res.status(400).json({ error: 'no_allowed_model', allowed: [...ALLOWED_MODELS] });

  const transcript = await getTranscript(meeting.id);
  if (!transcript) return res.status(404).json({ error: 'no_transcript' });
  const people = await getKnownPeople(userId);

  const results = await Promise.all(wanted.map(async (model) => {
    const started = Date.now();
    try {
      const { extracted } = await extractWithGemini(transcript, { people, today: meeting.date, model });
      return { model, ok: true, ms: Date.now() - started, title: extracted?.meeting?.title ?? null, tasks: (extracted?.tasks || []).map(taskView) };
    } catch (err) {
      return { model, ok: false, ms: Date.now() - started, error: err instanceof Error ? err.message : String(err) };
    }
  }));

  return res.status(200).json({ meetingId: meeting.id, title: meeting.title, date: meeting.date, transcriptChars: transcript.length, results });
}
