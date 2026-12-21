import test from 'node:test';
import assert from 'node:assert/strict';
import { ASK_LIMITS, buildAskContext, cleanHistory, clipTranscript, completedOn, findMeetings, findTasks, parseCitations, selectTranscriptIds } from '../lib/ask-ai-context.mjs';

const done = (ts) => ({ type: 'update', field: 'status', oldValue: 'doing', newValue: 'done', timestamp: ts });
const tasks = [
  { id: 't_open', task: 'Write the brief', owner: 'Me', status: 'todo', dueDate: '2026-12-01', meetingId: 'm_1' },
  { id: 't_done', task: 'Send the deck', owner: 'Me', status: 'done', activity: [done('2026-12-10T15:00:00Z')] },
  { id: 't_arch', task: 'Book the room', owner: 'Sam', status: 'done', archived: true, archivedAt: '2026-11-02T10:00:00Z', activity: [done('2026-11-01T09:00:00Z')] },
  { id: 't_arch_open', task: 'Dropped idea', owner: 'Me', status: 'todo', archived: true, archivedAt: '2026-10-05T10:00:00Z' },
  { id: 't_gone', task: 'Deleted', owner: 'Me', status: 'todo', deleted: true },
];
const meetings = [
  { id: 'm_2', title: 'Launch review', date: '2026-12-09', participants: ['Sam Roe'], summary: 'Agreed to ship in March.', hasTranscript: true },
  { id: 'm_1', title: 'Kickoff', date: '2026-11-01', summary: '', hasTranscript: false },
];

test('completion date: last move to done, else the archive date', () => {
  assert.equal(completedOn(tasks[1]), '2026-12-10');
  assert.equal(completedOn(tasks[2]), '2026-11-01');
  assert.equal(completedOn(tasks[3]), '2026-10-05');
  assert.equal(completedOn({ status: 'done' }), null);
});

test('the standing context is small: my open tasks, recent completions, recent meetings, counts', () => {
  const { context, tasks: all, meetings: ms } = buildAskContext(tasks, meetings, { today: '2026-12-21' });
  assert.match(context, /- Open tasks: 1 \(1 owned by Me, 1 of those overdue\)/);
  assert.match(context, /- Completed or archived tasks: 3/);
  assert.match(context, /- Meetings: 2, from 2026-11-01 to 2026-12-09/);
  assert.match(context, /\[ID:t_open\].*Meeting: \[ID:m_1\] Kickoff/);
  // Finished within 30 days is listed; older completions are not, but stay reachable.
  assert.match(context, /\[ID:t_done\] "Send the deck" \| Owner: Me \| Status: done \| Completed: 2026-12-10/);
  assert.doesNotMatch(context, /t_arch|t_gone/);
  assert.match(context, /\[ID:m_2\] 2026-12-09 "Launch review" \| Participants: Sam Roe \| transcript \| Summary: Agreed to ship in March\./);
  assert.deepEqual(all.map(t => t.id), ['t_open', 't_done', 't_arch', 't_arch_open']);
  assert.equal(ms.length, 2);
});

test('caps hold however much data there is', () => {
  const many = Array.from({ length: 900 }, (_, i) => ({ id: `t${i}`, task: `task ${i}`, owner: i % 3 ? 'Sam Roe' : 'Me', status: 'todo' }));
  const lots = Array.from({ length: 500 }, (_, i) => ({ id: `m${i}`, title: `Meeting ${i}`, date: `2026-${String(1 + (i % 12)).padStart(2, '0')}-10`, summary: 'x'.repeat(900) }));
  const { context } = buildAskContext(many, lots, { today: '2026-12-21' });
  assert.ok(context.length < 60_000, `context is ${context.length} chars`);
  assert.equal((context.match(/^- \[ID:t/gm) || []).length, ASK_LIMITS.maxMyOpenTasks);
  assert.equal((context.match(/^- \[ID:m/gm) || []).length, ASK_LIMITS.maxRecentMeetings);
  assert.doesNotMatch(context, /Owner: Sam Roe/);
});

test('find_tasks reaches every task: by person, words, state, dates and meeting', () => {
  const lines = (args) => findTasks(tasks, meetings, args).tasks.map(l => /ID:(\w+)/.exec(l)[1]);
  assert.deepEqual(lines({ person: 'sam' }), ['t_arch']);
  assert.deepEqual(lines({ state: 'done' }), ['t_done', 't_arch', 't_arch_open']);
  assert.deepEqual(lines({ state: 'open' }), ['t_open']);
  assert.deepEqual(lines({ text: 'deck send' }), ['t_done']);
  assert.deepEqual(lines({ text: 'kickoff' }), ['t_open']);           // meeting title
  assert.deepEqual(lines({ state: 'done', from: '2026-11-01', to: '2026-11-30' }), ['t_arch']);
  assert.deepEqual(lines({ meetingId: 'm_1' }), ['t_open']);
  assert.deepEqual(lines({ text: 'deleted' }), []);
  const capped = findTasks(Array.from({ length: 200 }, (_, i) => ({ id: `x${i}`, task: 'same', owner: 'Me', status: 'todo' })), [], { text: 'same' });
  assert.deepEqual([capped.total, capped.shown], [200, ASK_LIMITS.maxFoundTasks]);
});

test('find_meetings reaches every meeting: by words, participant and date, newest first', () => {
  const ids = (args) => findMeetings(meetings, args).meetings.map(l => /ID:(\w+)/.exec(l)[1]);
  assert.deepEqual(ids({}), ['m_2', 'm_1']);
  assert.deepEqual(ids({ participant: 'roe' }), ['m_2']);
  assert.deepEqual(ids({ text: 'march' }), ['m_2']);
  assert.deepEqual(ids({ to: '2026-11-30' }), ['m_1']);
  assert.deepEqual(ids({ text: 'nothing here' }), []);
});

test('transcript requests: own meetings with a transcript, each once, within the cap', () => {
  const ms = Array.from({ length: 9 }, (_, i) => ({ id: `m${i}`, hasTranscript: i !== 8 }));
  const first = selectTranscriptIds(['m0', 'ID:m1', '[ID:m2]', 'm0', 'nope', 'm8'], ms, new Set());
  assert.deepEqual(first.allowed, ['m0', 'm1', 'm2']);
  assert.deepEqual(first.skipped.map(s => s.meeting_id), ['nope', 'm8']);
  const second = selectTranscriptIds(['m0', 'm3', 'm4', 'm5', 'm6'], ms, new Set(first.allowed));
  assert.deepEqual(second.allowed, ['m3', 'm4', 'm5']);
  assert.match(second.skipped[0].reason, /limit of 6/);
  assert.deepEqual(selectTranscriptIds('m0', ms, new Set()).allowed, []);
  assert.deepEqual(selectTranscriptIds(['m7'], ms, new Set(), { ...ASK_LIMITS, maxTranscripts: 0 }).allowed, []);
});

test('transcripts are clipped, citations parsed, history made well-formed', () => {
  assert.deepEqual(clipTranscript('abc'), { text: 'abc', truncated: false });
  assert.equal(clipTranscript('x'.repeat(ASK_LIMITS.transcriptChars + 5)).text.length, ASK_LIMITS.transcriptChars);
  assert.equal(clipTranscript(null).text, '');

  const cites = parseCitations('Shipped [[MEETING:m_2@14:02]] and [[MEETING:m_1]].\n[[TASK:t_done]]\n[[TASK:t_done]] [[MEETING:m_2]]');
  assert.deepEqual(cites, { taskIds: ['t_done'], meetingIds: ['m_2', 'm_1'] });

  const h = cleanHistory([
    { role: 'assistant', content: 'stray' },
    { role: 'user', content: 'one' },
    { role: 'user', content: 'two' },
    { role: 'assistant', content: 'answer' },
    { role: 'user', content: 'unanswered' },
  ]);
  assert.deepEqual(h, [{ role: 'user', parts: [{ text: 'one\n\ntwo' }] }, { role: 'model', parts: [{ text: 'answer' }] }]);
  assert.deepEqual(cleanHistory(undefined), []);
});
