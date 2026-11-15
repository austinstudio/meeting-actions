// lib/alerts.js
// Push alerts to ntfy (same topic as the daily digest) when an ingest path fails.
// Why: the Aug 2026 KV-limit outage silently dropped every Plaud/email/Applaud
// import for three weeks. Any 5xx or thrown error on an ingest route now pings
// the phone immediately.
// Nov 2026: alerts are classified and deduped (lib/alerts-rules.mjs). A Gemini
// billing/quota failure is one "Gemini billing" push per 12 h however many
// recordings hit it; any other failure repeats at most once per 10 min.

import { kv } from '@vercel/kv';
import { sendIngestAlert } from './alerts-rules.mjs';

const NTFY_TOPIC = process.env.NTFY_TOPIC || 'ma-builds-notify-07211976';
const NTFY_URL = `https://ntfy.sh/${NTFY_TOPIC}`;

async function pushToNtfy({ title, body, tags, priority }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    await fetch(NTFY_URL, {
      method: 'POST',
      headers: { 'Title': title, 'Priority': priority, 'Tags': tags, 'Click': 'https://tasks.usdc.design' },
      body,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fire-and-forget alert. Never throws; never delays the response by more than ~5s.
 * @param {string} source   e.g. 'inbound-email', 'applaud-webhook', 'quick-capture', 'plaud-webhook'
 * @param {unknown} error   Error or message
 * @param {object} [detail] small context object (subject, title, recording id…)
 * @returns {Promise<'sent' | 'suppressed' | 'failed'>}
 */
export async function notifyIngestFailure(source, error, detail = {}) {
  try {
    return await sendIngestAlert({ source, error, detail, kv, send: pushToNtfy });
  } catch (e) {
    console.error('ntfy alert failed:', e instanceof Error ? e.message : e);
    return 'failed';
  }
}

/**
 * Wrap a Pages API handler so an uncaught throw becomes a 500 *and* an alert.
 */
export function withIngestAlert(source, handler) {
  return async function wrapped(req, res) {
    try {
      return await handler(req, res);
    } catch (error) {
      console.error(`${source} error:`, error);
      await notifyIngestFailure(source, error);
      if (!res.headersSent) {
        return res.status(500).json({ error: 'Internal server error', details: error instanceof Error ? error.message : String(error) });
      }
    }
  };
}
