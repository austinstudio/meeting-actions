// lib/alerts-rules.mjs
// Pure rules behind lib/alerts.js: what kind of failure this is, how to word it, and how long to stay quiet about
// repeats. Kept dependency-free so tests can drive them with an in-memory KV.
//
// Why (Nov 2026): the Oct 16–30 Gemini outage was one cause — prepaid credits ran out — but it produced three
// pushes per recording (Applaud retries each failed webhook 5 s, 30 s and 2 min later), dozens in all, none of
// which said "billing". One push per outage that names the fix is the goal; everything else is deduped per
// failure so a retry storm is one message.

export const BILLING_QUIET_SECONDS = 12 * 60 * 60;   // one "Gemini billing" push per 12 h while it keeps failing
export const REPEAT_QUIET_SECONDS = 10 * 60;         // the same failure again within 10 min is not a new alert

const BILLING = /\b402\b|payment required|credits? (?:are|is|have been) depleted|prepayment|billing|insufficient (?:funds|credit)/i;
const QUOTA = /\b429\b|resource_exhausted|quota exceeded|rate limit/i;

/** @returns {{ kind: 'gemini-billing' | 'gemini-quota' | 'other', message: string }} */
export function classifyIngestFailure(error) {
  const message = (error instanceof Error ? error.message : String(error ?? '')).trim();
  if (BILLING.test(message)) return { kind: 'gemini-billing', message };
  if (QUOTA.test(message)) return { kind: 'gemini-quota', message };
  return { kind: 'other', message };
}

/** Title + body + ntfy headers for a classified failure. */
export function composeIngestAlert(source, classified, detail = {}) {
  const lines = [];
  if (classified.kind === 'gemini-billing') {
    lines.push('Gemini is rejecting requests because the prepaid credits are depleted.');
    lines.push('Nothing imports until credits are topped up. Applaud keeps the recordings and resends on its own once Gemini works again.');
    lines.push(`First seen from: ${source}`);
  } else if (classified.kind === 'gemini-quota') {
    lines.push('Gemini is rate-limiting or out of quota. Imports will retry; if this persists, check the plan limits.');
    lines.push(`First seen from: ${source}`);
  } else {
    lines.push(classified.message.slice(0, 400));
  }
  for (const [k, v] of Object.entries(detail)) {
    if (v !== undefined && v !== null && v !== '') lines.push(`${k}: ${String(v).slice(0, 160)}`);
  }
  const title = classified.kind === 'gemini-billing' ? 'Meeting Actions: Gemini billing'
    : classified.kind === 'gemini-quota' ? 'Meeting Actions: Gemini quota'
    : `Meeting Actions: ${source} ingest failed`;
  const tags = classified.kind === 'other' ? 'warning,rotating_light' : 'warning,credit_card';
  return { title, body: lines.join('\n'), tags, priority: classified.kind === 'other' ? '4' : '5' };
}

/** Small stable hash for a message, so identical errors share a dedupe key without storing the text. */
export function fingerprint(text) {
  let h = 2166136261;
  for (const ch of String(text)) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

/** The dedupe key and quiet window for this failure. Billing/quota collapse to one key regardless of source. */
export function dedupePlan(source, classified, detail = {}) {
  if (classified.kind !== 'other') return { key: `alerts:${classified.kind}`, quietSeconds: BILLING_QUIET_SECONDS };
  const anchor = detail.recordingId || detail.subject || detail.title || fingerprint(classified.message);
  return { key: `alerts:ingest:${source}:${fingerprint(anchor)}`, quietSeconds: REPEAT_QUIET_SECONDS };
}

/**
 * Decide, record and send. `kv.set(key, value, { nx: true, ex })` returns 'OK' when the key was free; any other
 * result means an identical alert went out inside the quiet window. A KV error fails open (the alert is sent):
 * noise beats silence, which is the whole point of this module.
 * @returns {Promise<'sent' | 'suppressed'>}
 */
export async function sendIngestAlert({ source, error, detail = {}, kv, send, now = () => Date.now() }) {
  const classified = classifyIngestFailure(error);
  const { key, quietSeconds } = dedupePlan(source, classified, detail);
  let fresh = true;
  try {
    const result = await kv.set(key, now(), { nx: true, ex: quietSeconds });
    fresh = result === 'OK' || result === true;
  } catch (e) {
    console.error('alert dedupe unavailable, sending anyway:', e instanceof Error ? e.message : e);
  }
  if (!fresh) return 'suppressed';
  await send(composeIngestAlert(source, classified, detail));
  return 'sent';
}
