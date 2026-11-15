// Ingest alert classification and dedupe (lib/alerts-rules.mjs). Run with: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyIngestFailure, composeIngestAlert, dedupePlan, sendIngestAlert, BILLING_QUIET_SECONDS, REPEAT_QUIET_SECONDS } from '../lib/alerts-rules.mjs';

const GEMINI_402 = new Error('[402 Payment Required] Your prepayment credits are depleted. Please top up your account.');

/** kv.set with nx/ex semantics and a fake clock so expiry can be tested. */
class MemoryKV {
  values = new Map(); now = 0;
  async set(key, value, { nx, ex } = {}) {
    const live = this.values.get(key);
    if (nx && live && live.expiresAt > this.now) return null;
    this.values.set(key, { value, expiresAt: ex ? this.now + ex * 1000 : Infinity });
    return 'OK';
  }
}

test('billing and quota errors are recognised; everything else is "other"', () => {
  assert.equal(classifyIngestFailure(GEMINI_402).kind, 'gemini-billing');
  assert.equal(classifyIngestFailure('Request failed: insufficient credit on the account').kind, 'gemini-billing');
  assert.equal(classifyIngestFailure(new Error('[429 Too Many Requests] RESOURCE_EXHAUSTED')).kind, 'gemini-quota');
  assert.equal(classifyIngestFailure(new Error('No JSON found in response')).kind, 'other');
  assert.equal(classifyIngestFailure(undefined).kind, 'other');
});

test('a billing alert says "Gemini billing" and what to do; other alerts keep the old title and message', () => {
  const billing = composeIngestAlert('applaud-webhook', classifyIngestFailure(GEMINI_402), { title: 'Q4 Planning' });
  assert.equal(billing.title, 'Meeting Actions: Gemini billing');
  assert.match(billing.body, /credits are depleted/);
  assert.match(billing.body, /topped up/);
  assert.match(billing.body, /title: Q4 Planning/);
  assert.equal(billing.priority, '5');

  const other = composeIngestAlert('inbound-email', classifyIngestFailure(new Error('No JSON found in response')), { subject: 'Re: notes' });
  assert.equal(other.title, 'Meeting Actions: inbound-email ingest failed');
  assert.equal(other.body, 'No JSON found in response\nsubject: Re: notes');
});

test('dedupe: billing collapses to one key across sources; other failures key on the recording / subject / message', () => {
  const b1 = dedupePlan('applaud-webhook', classifyIngestFailure(GEMINI_402), { recordingId: 'rec-1' });
  const b2 = dedupePlan('inbound-email', classifyIngestFailure(GEMINI_402), { subject: 'x' });
  assert.equal(b1.key, b2.key);
  assert.equal(b1.quietSeconds, BILLING_QUIET_SECONDS);

  const o1 = dedupePlan('applaud-webhook', classifyIngestFailure(new Error('boom')), { recordingId: 'rec-1' });
  const o2 = dedupePlan('applaud-webhook', classifyIngestFailure(new Error('different')), { recordingId: 'rec-1' });
  const o3 = dedupePlan('applaud-webhook', classifyIngestFailure(new Error('boom')), { recordingId: 'rec-2' });
  assert.equal(o1.key, o2.key, 'same recording retried → same key whatever the message');
  assert.notEqual(o1.key, o3.key);
  assert.equal(o1.quietSeconds, REPEAT_QUIET_SECONDS);
  const m1 = dedupePlan('quick-capture', classifyIngestFailure(new Error('boom')));
  const m2 = dedupePlan('quick-capture', classifyIngestFailure(new Error('boom')));
  assert.equal(m1.key, m2.key, 'no anchor → the message itself');
});

test('an outage of many recordings is one billing push, then one more after the quiet window', async () => {
  const kv = new MemoryKV(); const sent = [];
  const send = async a => { sent.push(a.title); };
  const outcomes = [];
  for (const rec of ['rec-1', 'rec-1', 'rec-1', 'rec-2', 'rec-3']) {
    outcomes.push(await sendIngestAlert({ source: 'applaud-webhook', error: GEMINI_402, detail: { recordingId: rec }, kv, send, now: () => kv.now }));
  }
  assert.deepEqual(outcomes, ['sent', 'suppressed', 'suppressed', 'suppressed', 'suppressed']);
  assert.deepEqual(sent, ['Meeting Actions: Gemini billing']);

  kv.now += (BILLING_QUIET_SECONDS + 1) * 1000;
  assert.equal(await sendIngestAlert({ source: 'inbound-email', error: GEMINI_402, kv, send, now: () => kv.now }), 'sent');
  assert.equal(sent.length, 2);
});

test('other failures: Applaud\'s three retries of one recording are one push; a different recording is another', async () => {
  const kv = new MemoryKV(); const sent = [];
  const send = async a => { sent.push(a.body); };
  const err = new Error('No JSON found in response');
  for (let i = 0; i < 3; i++) await sendIngestAlert({ source: 'applaud-webhook', error: err, detail: { recordingId: 'rec-1', title: 'A' }, kv, send, now: () => kv.now });
  await sendIngestAlert({ source: 'applaud-webhook', error: err, detail: { recordingId: 'rec-2', title: 'B' }, kv, send, now: () => kv.now });
  assert.equal(sent.length, 2);
  kv.now += (REPEAT_QUIET_SECONDS + 1) * 1000;
  assert.equal(await sendIngestAlert({ source: 'applaud-webhook', error: err, detail: { recordingId: 'rec-1' }, kv, send, now: () => kv.now }), 'sent');
});

test('a KV failure fails open: the alert still goes out', async () => {
  const sent = [];
  const kv = { async set() { throw new Error('kv down'); } };
  const errorSpy = console.error; console.error = () => {};
  try {
    assert.equal(await sendIngestAlert({ source: 'quick-capture', error: new Error('boom'), kv, send: async a => { sent.push(a); } }), 'sent');
  } finally { console.error = errorSpy; }
  assert.equal(sent.length, 1);
});
