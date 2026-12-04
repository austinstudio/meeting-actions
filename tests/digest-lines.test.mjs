// The daily digest's imports line (lib/digest-lines.mjs). Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { importsLine, shortAge } from '../lib/digest-lines.mjs';

const NOW = new Date('2026-12-07T15:00:00Z');
const ago = (ms) => ({ processedAt: new Date(NOW - ms).toISOString() });
const H = 3600000;

test('shortAge', () => {
  assert.equal(shortAge(5 * 60000), '5m');
  assert.equal(shortAge(3 * H), '3h');
  assert.equal(shortAge(47 * H), '47h');
  assert.equal(shortAge(52 * H), '2d 4h');
  assert.equal(shortAge(72 * H), '3d');
  assert.equal(shortAge(-1), '0m');
});

test('imports line counts the last 24 hours and names the newest', () => {
  assert.equal(importsLine([ago(2 * H), ago(5 * H), ago(30 * H)], NOW), 'Imports: 2 in last 24h (newest 2h ago)');
});

test('imports line is printed when nothing arrived, with the age of the newest import', () => {
  // The old digest printed nothing here, so a recorder that had stopped looked like a normal quiet day.
  assert.equal(importsLine([ago(52 * H), ago(80 * H)], NOW), 'Imports: none in last 24h (newest 2d 4h ago)');
});

test('imports line copes with no meetings and with meetings that have no processedAt', () => {
  assert.equal(importsLine([], NOW), 'Imports: none yet');
  assert.equal(importsLine([{}, { processedAt: 'not a date' }], NOW), 'Imports: none yet');
  assert.equal(importsLine(undefined, NOW), 'Imports: none yet');
});
