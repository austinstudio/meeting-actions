import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDueDate, daysLate, isOverdue, lateLabel, tagOptions, syncStatus, dateFromToday } from '../lib/board-helpers.mjs';

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h);
const iso = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

test('parseDueDate reads the calendar date as written, in the local zone', () => {
  const due = parseDueDate('2026-12-06');
  assert.equal(due.getFullYear(), 2026);
  assert.equal(due.getMonth(), 11);
  assert.equal(due.getDate(), 6);
  assert.equal(due.getHours(), 0);
  assert.equal(parseDueDate(null), null);
  assert.equal(parseDueDate(''), null);
  assert.equal(parseDueDate('not a date'), null);
});

test('a task due today is not late at any hour; yesterday is one day late', () => {
  const now = at(2026, 12, 6, 23);
  assert.equal(daysLate('2026-12-06', now), 0);
  assert.equal(daysLate('2026-12-06', at(2026, 12, 6, 0)), 0);
  assert.equal(daysLate('2026-12-05', now), 1);
  assert.equal(daysLate('2026-12-07', now), 0);
  assert.equal(daysLate('2026-11-06', now), 30);
  assert.equal(daysLate(null, now), 0, 'no due date is never late');
});

test('isOverdue ignores done and undated tasks', () => {
  const now = at(2026, 12, 6);
  assert.equal(isOverdue({ status: 'todo', dueDate: '2026-12-01' }, now), true);
  assert.equal(isOverdue({ status: 'done', dueDate: '2026-12-01' }, now), false);
  assert.equal(isOverdue({ status: 'todo', dueDate: null }, now), false);
  assert.equal(isOverdue({ status: 'todo', dueDate: iso(now) }, now), false);
});

test('lateLabel scales from days to weeks to months', () => {
  assert.equal(lateLabel(0), null);
  assert.equal(lateLabel(1), '1d late');
  assert.equal(lateLabel(13), '13d late');
  assert.equal(lateLabel(14), '2w late');
  assert.equal(lateLabel(59), '8w late');
  assert.equal(lateLabel(60), '2mo late');
  assert.equal(lateLabel(400), '13mo late');
});

test('tagOptions lists the tags in use, most used first, and keeps selected ones', () => {
  const tasks = [
    { tags: ['watch'] }, { tags: ['watch', 'glimpse'] }, { tags: ['pebble'] }, { tags: ['watch'] },
    { tags: ['glimpse'] }, { tags: [] }, {}, { tags: null }, { tags: ['', 7] },
  ];
  assert.deepEqual(tagOptions(tasks), [
    { id: 'watch', label: '#watch', count: 3 },
    { id: 'glimpse', label: '#glimpse', count: 2 },
    { id: 'pebble', label: '#pebble', count: 1 },
  ]);
  assert.deepEqual(tagOptions([], []), []);
  assert.deepEqual(tagOptions([{ tags: ['watch'] }], ['urgent']).map(o => [o.id, o.count]), [['watch', 1], ['urgent', 0]]);
});

test('syncStatus is relative and goes stale after 15 minutes', () => {
  const synced = at(2026, 12, 6, 12);
  const plus = (ms) => new Date(synced.getTime() + ms);
  assert.deepEqual(syncStatus(null), { label: 'Not synced yet', stale: false });
  assert.deepEqual(syncStatus(synced, plus(20_000)), { label: 'Synced just now', stale: false });
  assert.deepEqual(syncStatus(synced, plus(14 * 60_000)), { label: 'Synced 14 min ago', stale: false });
  assert.deepEqual(syncStatus(synced, plus(37 * 60_000)), { label: 'Synced 37 min ago', stale: true });
  assert.deepEqual(syncStatus(synced, plus(125 * 60_000)), { label: 'Synced 2 h ago', stale: true });
  assert.deepEqual(syncStatus(synced, plus(49 * 3600_000)), { label: 'Synced 2 d ago', stale: true });
});

test('dateFromToday counts calendar days in the local zone', () => {
  assert.equal(dateFromToday(1, at(2026, 12, 7, 23)), '2026-12-08');
  assert.equal(dateFromToday(7, at(2026, 12, 28, 0)), '2027-01-04');
  assert.equal(dateFromToday(0, at(2026, 3, 8, 1)), '2026-03-08');
  assert.equal(dateFromToday(1, at(2026, 3, 7, 23)), '2026-03-08', 'across the spring clock change');
  assert.equal(daysLate(dateFromToday(1, at(2026, 12, 7)), at(2026, 12, 7)), 0);
});
