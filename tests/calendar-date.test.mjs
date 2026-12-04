import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarDate, OWNER_TIME_ZONE } from '../lib/calendar-date.mjs';

test('calendarDate uses the owner\'s zone, not UTC', () => {
  assert.equal(OWNER_TIME_ZONE, process.env.TASKS_TIMEZONE || 'America/New_York');
  assert.equal(calendarDate(new Date('2026-12-04T00:22:58Z')), '2026-12-03', '7:22 PM Eastern is still Dec 3');
  assert.equal(calendarDate(new Date('2026-12-04T05:30:00Z')), '2026-12-04', '12:30 AM Eastern is Dec 4');
  assert.equal(calendarDate('2026-07-01T03:00:00Z'), '2026-06-30', 'EDT in summer');
  assert.equal(calendarDate(Date.parse('2026-09-08T13:31:10Z')), '2026-09-08');
});

test('calendarDate tolerates bad input and bad zones', () => {
  assert.match(calendarDate('not a date'), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(calendarDate(new Date('2026-12-04T00:22:58Z'), 'Not/AZone'), '2026-12-04', 'invalid zone falls back to UTC');
  assert.equal(calendarDate(new Date('2026-12-04T00:22:58Z'), 'Europe/Berlin'), '2026-12-04');
});
