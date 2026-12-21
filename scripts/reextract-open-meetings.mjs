// scripts/reextract-open-meetings.mjs
// Re-run extraction on meetings that still have open tasks, through /api/capture/reextract.
//
//   node --env-file=.env.quicknotes.local scripts/reextract-open-meetings.mjs scope
//   node --env-file=.env.quicknotes.local scripts/reextract-open-meetings.mjs plan  <plan.json> [maxMeetings]
//   node --env-file=.env.quicknotes.local scripts/reextract-open-meetings.mjs apply <plan.json>
//   node --env-file=.env.quicknotes.local scripts/reextract-open-meetings.mjs names <out.json>     (read-only)
//   node --env-file=.env.quicknotes.local scripts/reextract-open-meetings.mjs rename <names.json>
//
// `plan` is metered (one model call per meeting) and writes nothing to the site; it is resumable
// (meetings already in the plan file are skipped). `apply` makes no model calls and applies exactly
// what the plan file holds. Hard caps: 300 meetings per run, 280 s per request, stop after 3
// failures in a row.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const BASE = process.env.TASKS_BASE_URL || 'https://tasks.usdc.design';
const TOKEN = process.env.QUICKNOTES_BEARER_TOKEN;
const HARD_CAP = 300;
const TIMEOUT_MS = 280_000;
if (!TOKEN) { console.error('QUICKNOTES_BEARER_TOKEN is not set'); process.exit(1); }

async function call(method, body) {
  const res = await fetch(`${BASE}/api/capture/reextract`, {
    method,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

const [mode, file, maxArg] = process.argv.slice(2);

if (mode === 'scope') {
  const s = await call('GET');
  console.log(JSON.stringify({ model: s.model, meetingsInScope: s.meetings.length, openTasksInScope: s.meetings.reduce((n, m) => n + m.openTasks, 0),
    transcriptChars: s.meetings.reduce((n, m) => n + (m.transcriptLength || 0), 0), notInScope: s.notInScope,
    ownerRelabel: s.ownerRelabel.length, relabelFrom: [...new Set(s.ownerRelabel.map(c => c.from))], openOwners: s.openOwners,
    oldest: s.meetings.at(-1)?.date, newest: s.meetings[0]?.date }, null, 1));
} else if (mode === 'plan' && file) {
  const max = Math.min(Math.max(parseInt(maxArg, 10) || HARD_CAP, 1), HARD_CAP);
  const scope = await call('GET');
  const report = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { startedAt: new Date().toISOString(), model: scope.model, ownerRelabel: scope.ownerRelabel, meetings: [] };
  const done = new Set(report.meetings.map(m => m.meetingId));
  let failures = 0, ran = 0;
  for (const m of scope.meetings) {
    if (done.has(m.id)) continue;
    if (ran >= max) break;
    ran++;
    try {
      const r = await call('POST', { action: 'plan', meetingId: m.id });
      failures = 0;
      report.meetings.push(r);
      writeFileSync(file, JSON.stringify(report, null, 1));
      const owners = r.plan.changes.filter(c => c.field === 'owner').length, titles = r.plan.changes.filter(c => c.field === 'task').length;
      console.log(`${m.date} ${String(m.title).slice(0, 48).padEnd(48)} open ${r.open} | +${r.plan.additions.length} new, ${owners} owner, ${titles} title, ${r.plan.unmatched.length} unmatched (${Math.round(r.ms / 1000)} s)`);
    } catch (err) {
      failures++;
      console.log(`${m.date} ${String(m.title).slice(0, 48)} FAILED ${err.message.slice(0, 160)}`);
      if (failures >= 3) { console.error('3 failures in a row; stopping.'); break; }
    }
  }
  console.log(`Planned ${report.meetings.length} of ${scope.meetings.length} meetings -> ${file}`);
} else if (mode === 'apply' && file) {
  const report = JSON.parse(readFileSync(file, 'utf8'));
  let applied = 0, added = 0, skipped = 0, failures = 0;
  const log = [];
  if (report.ownerRelabel?.length) {
    const r = await call('POST', { action: 'relabel', changes: report.ownerRelabel });
    console.log(`owner relabel: ${r.applied} applied, ${r.skipped.length} skipped`);
    log.push({ relabel: r });
  }
  for (const m of report.meetings.slice(0, HARD_CAP)) {
    if (m.plan.changes.length === 0 && m.plan.additions.length === 0) continue;
    try {
      const r = await call('POST', { action: 'apply', meetingId: m.meetingId, changes: m.plan.changes, additions: m.plan.additions });
      failures = 0; applied += r.applied; added += r.added; skipped += r.skipped.length;
      log.push(r);
    } catch (err) {
      failures++;
      console.log(`${m.title} FAILED ${err.message.slice(0, 160)}`);
      log.push({ meetingId: m.meetingId, error: err.message });
      if (failures >= 3) { console.error('3 failures in a row; stopping.'); break; }
    }
    writeFileSync(file.replace(/\.json$/, '') + '.applied.json', JSON.stringify(log, null, 1));
  }
  console.log(`Applied ${applied} changes, added ${added} tasks, skipped ${skipped}.`);
} else if (mode === 'names' && file) {
  // Read-only: every owner label with counts, and the full-name renames the site would propose.
  const s = await call('GET');
  writeFileSync(file, JSON.stringify({ at: new Date().toISOString(), owners: s.owners, nameProposals: s.nameProposals }, null, 1));
  console.log(`${s.owners.length} owner labels, ${s.nameProposals.length} proposed renames -> ${file}`);
} else if (mode === 'rename' && file) {
  // Applies the renames in the file (optionally trimmed by hand). No model calls; one request.
  const { nameProposals = [], pairs = [] } = JSON.parse(readFileSync(file, 'utf8'));
  const r = await call('POST', { action: 'rename', changes: nameProposals.slice(0, 5000), pairs });
  console.log(`renames: ${r.applied} applied, ${r.skipped.length} skipped`);
} else {
  console.error('usage: scope | plan <plan.json> [max] | apply <plan.json> | names <out.json> | rename <names.json>');
  process.exit(1);
}
