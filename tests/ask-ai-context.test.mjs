import test from 'node:test';
import assert from 'node:assert/strict';
import { ASK_LIMITS, buildAskContext, cleanHistory, clipTranscript, completedOn, parseCitations, selectTranscriptIds } from '../lib/ask-ai-context.mjs';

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

test('completed and archived tasks are in the context; deleted ones are not', () => {
  const { context, tasks: visible, meetings: ms } = buildAskContext(tasks, meetings, { today: '2026-12-21' });
  assert.match(context, /- Open: 1 \(overdue: 1\)/);
  assert.match(context, /- Completed or archived: 3/);
  assert.match(context, /\[ID:t_done\] "Send the deck" \| Owner: Me \| Status: done \| Completed: 2026-12-10/);
  assert.match(context, /\[ID:t_arch\] "Book the room" \| Owner: Sam \| Status: done \(archived\) \| Completed: 2026-11-01/);
  assert.match(context, /\[ID:t_open\].*Meeting: \[ID:m_1\] Kickoff/);
  assert.doesNotMatch(context, /t_gone/);
  // Newest finished first.
  assert.ok(context.indexOf('t_done') < context.indexOf('t_arch'));
  assert.ok(context.indexOf('t_arch"') < 0 && context.indexOf('t_arch]') < context.indexOf('t_arch_open'));
  assert.match(context, /\[ID:m_2\] 2026-12-09 "Launch review" \| Participants: Sam Roe \| transcript \| Summary: Agreed to ship in March\./);
  assert.deepEqual(visible.map(t => t.id), ['t_open', 't_done', 't_arch', 't_arch_open']);
  assert.equal(ms.length, 2);
});

test('caps are applied and announced', () => {
  const many = Array.from({ length: 5 }, (_, i) => ({ id: `t${i}`, task: `x${i}`, status: 'done', archivedAt: `2026-12-0${i + 1}T00:00:00Z` }));
  const limits = { ...ASK_LIMITS, maxClosedTasks: 2, maxMeetings: 1 };
  const { context, tasks: visible, meetings: ms } = buildAskContext(many, meetings, { today: '2026-12-21', limits });
  assert.deepEqual(visible.map(t => t.id), ['t4', 't3']);
  assert.match(context, /\.\.\. 3 older finished tasks not shown/);
  assert.match(context, /\.\.\. 1 older meetings not shown/);
  assert.equal(ms.length, 1);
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
