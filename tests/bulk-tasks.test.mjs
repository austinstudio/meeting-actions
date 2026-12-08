import test from 'node:test';
import assert from 'node:assert/strict';
import { applyBulkUpdate, restoreBulk, isOverdueOn, BulkError, MAX_BULK_IDS } from '../lib/bulk-tasks.mjs';

const NOW = new Date('2026-12-07T15:00:00Z');
const TODAY = '2026-12-07';
const task = (id, extra = {}) => ({ id, userId: 'u1', task: `Task ${id}`, status: 'todo', dueDate: '2026-11-20', ...extra });
const board = () => [
  task('a'),
  task('b', { status: 'uncategorized', dueDate: '2026-12-01' }),
  task('c', { status: 'uncategorized', dueDate: '2026-12-07' }),          // due today: not overdue
  task('d', { status: 'uncategorized', dueDate: null }),
  task('e', { status: 'uncategorized', dueDate: '2026-10-01', deleted: true }),
  task('f', { status: 'uncategorized', dueDate: '2026-10-01', archived: true }),
  task('g', { status: 'done', dueDate: '2026-10-01' }),
  task('h', { userId: 'someone-else', status: 'uncategorized', dueDate: '2026-10-01' }),
];
const get = (tasks, id) => tasks.find(t => t.id === id);

test('isOverdueOn: open, live, dated before today', () => {
  assert.equal(isOverdueOn(task('x'), TODAY), true);
  assert.equal(isOverdueOn(task('x', { dueDate: TODAY }), TODAY), false);
  assert.equal(isOverdueOn(task('x', { dueDate: null }), TODAY), false);
  assert.equal(isOverdueOn(task('x', { status: 'done' }), TODAY), false);
  assert.equal(isOverdueOn(task('x', { archived: true }), TODAY), false);
  assert.equal(isOverdueOn(task('x', { dueDate: '2026-11-20T00:00:00.000Z' }), TODAY), true);
});

test('reschedule by ids changes only the named tasks of this user and reports what they held', () => {
  const before = board();
  const out = applyBulkUpdate(before, 'u1', { ids: ['a', 'b', 'h', 'missing'], set: { dueDate: '2026-12-14' }, user: 'Corey', now: NOW });
  assert.equal(out.count, 2);
  assert.deepEqual(out.previous, [{ id: 'a', dueDate: '2026-11-20' }, { id: 'b', dueDate: '2026-12-01' }]);
  assert.equal(get(out.tasks, 'a').dueDate, '2026-12-14');
  assert.equal(get(out.tasks, 'h').dueDate, '2026-10-01', "another user's task is untouched");
  assert.equal(get(before, 'a').dueDate, '2026-11-20', 'input array is not mutated');
  const entry = get(out.tasks, 'a').activity.at(-1);
  assert.deepEqual([entry.field, entry.oldValue, entry.newValue, entry.user, entry.bulk], ['dueDate', '2026-11-20', '2026-12-14', 'Corey', true]);
  assert.equal(get(out.tasks, 'a').updatedAt, NOW.toISOString());
});

test('the overdue-inbox selector clears dates only on never-triaged overdue tasks', () => {
  const out = applyBulkUpdate(board(), 'u1', { selector: 'overdue-inbox', set: { dueDate: null }, today: TODAY, now: NOW });
  assert.deepEqual(out.previous, [{ id: 'b', dueDate: '2026-12-01' }]);
  assert.equal(get(out.tasks, 'b').dueDate, null);
  assert.equal(get(out.tasks, 'a').dueDate, '2026-11-20', 'board task keeps its date');
  assert.equal(get(out.tasks, 'c').dueDate, '2026-12-07', 'due today is not overdue');
  for (const id of ['e', 'f', 'g', 'h']) assert.equal(get(out.tasks, id).dueDate, '2026-10-01', id);
});

test('mark done and archive report the tasks that became done; a no-op changes nothing', () => {
  const out = applyBulkUpdate(board(), 'u1', { ids: ['a', 'g'], set: { status: 'done', archived: true }, now: NOW });
  assert.deepEqual(out.becameDone.map(t => t.id), ['a']);
  assert.deepEqual(out.previous, [{ id: 'a', status: 'todo', archived: null }, { id: 'g', archived: null }]);
  assert.equal(get(out.tasks, 'a').archivedAt, NOW.toISOString());
  const noop = applyBulkUpdate(board(), 'u1', { ids: ['a'], set: { status: 'todo' }, now: NOW });
  assert.equal(noop.count, 0);
  assert.equal(get(noop.tasks, 'a').activity, undefined);
});

test('restore puts back exactly what an update changed', () => {
  const start = board();
  const out = applyBulkUpdate(start, 'u1', { ids: ['a', 'b'], set: { dueDate: null, status: 'done', archived: true }, now: NOW });
  const back = restoreBulk(out.tasks, 'u1', { items: out.previous, now: NOW });
  assert.equal(back.count, 2);
  for (const id of ['a', 'b']) {
    const [was, is] = [get(start, id), get(back.tasks, id)];
    assert.deepEqual([is.dueDate, is.status, is.archived ?? false], [was.dueDate, was.status, false], id);
    assert.equal(is.archivedAt, null);
  }
  const foreign = restoreBulk(out.tasks, 'u1', { items: [{ id: 'h', dueDate: null }], now: NOW });
  assert.equal(foreign.count, 0);
});

test('bad requests are refused before anything is written', () => {
  const bad = (args, pattern) => assert.throws(() => applyBulkUpdate(board(), 'u1', { now: NOW, ...args }), e => e instanceof BulkError && pattern.test(e.message));
  bad({ ids: ['a'], set: {} }, /set must include/);
  bad({ ids: ['a'], set: { dueDate: 'tomorrow' } }, /YYYY-MM-DD/);
  bad({ ids: ['a'], set: { archived: 'yes' } }, /true or false/);
  bad({ ids: [], set: { dueDate: null } }, /ids or selector/);
  bad({ ids: Array.from({ length: MAX_BULK_IDS + 1 }, (_, i) => `t${i}`), set: { dueDate: null } }, /At most/);
  bad({ selector: 'everything', set: { dueDate: null }, today: TODAY }, /Unknown selector/);
  bad({ selector: 'overdue-inbox', set: { dueDate: null } }, /today/);
  assert.throws(() => restoreBulk(board(), 'u1', { items: [] }), BulkError);
});
