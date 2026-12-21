// scripts/compare-extraction-models.mjs
// Dry-run comparison of extraction models over the newest meetings, through the deployed
// /api/capture/extraction-preview route (which writes nothing).
//
//   node --env-file=.env.quicknotes.local scripts/compare-extraction-models.mjs [limit] [out.json]
//
// Metered: every meeting is one request per model. Hard caps: 10 meetings, 3 models, 280 s per
// request, and the run stops at the first meeting where every model fails.

import { writeFileSync } from 'node:fs';

const BASE = process.env.TASKS_BASE_URL || 'https://tasks.usdc.design';
const TOKEN = process.env.QUICKNOTES_BEARER_TOKEN;
const MODELS = ['gemini-flash-latest', 'gemini-helium', 'gemini-4-neon'];
const MAX_MEETINGS = 10;
const TIMEOUT_MS = 280_000;

if (!TOKEN) { console.error('QUICKNOTES_BEARER_TOKEN is not set'); process.exit(1); }
const limit = Math.min(Math.max(parseInt(process.argv[2], 10) || MAX_MEETINGS, 1), MAX_MEETINGS);
const out = process.argv[3] || '/tmp/extraction-compare.json';

async function call(path, init = {}) {
  const res = await fetch(BASE + path, {
    ...init,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path} -> HTTP ${res.status}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

const list = await call(`/api/capture/extraction-preview?limit=${limit}`);
const report = { ranAt: new Date().toISOString(), models: MODELS, meetings: [] };
for (const m of list.meetings.slice(0, limit)) {
  const started = Date.now();
  let preview;
  try {
    preview = await call('/api/capture/extraction-preview', { method: 'POST', body: JSON.stringify({ meetingId: m.id, models: MODELS }) });
  } catch (err) {
    preview = { results: [], error: err.message };
  }
  report.meetings.push({ ...m, preview });
  writeFileSync(out, JSON.stringify(report, null, 2));
  const line = (preview.results || []).map(r => `${r.model}: ${r.ok ? `${r.tasks.length} tasks` : `FAILED ${String(r.error).slice(0, 80)}`}`).join(' | ');
  console.log(`${m.date} ${m.title.slice(0, 50)} | stored: ${m.tasks.length} | ${line || preview.error} (${Math.round((Date.now() - started) / 1000)} s)`);
  if (!(preview.results || []).some(r => r.ok)) { console.error('Every model failed for this meeting; stopping.'); break; }
}
console.log(`Saved ${report.meetings.length} meetings to ${out}`);
