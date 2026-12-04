// lib/digest-lines.mjs
// Small pure builders for lines of the daily digest, so they can be tested without KV or ntfy.

/** "3h", "2d 4h", "12m" for a span in milliseconds. */
export function shortAge(ms) {
  const minutes = Math.max(0, Math.floor(ms / 60000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h`;
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest ? `${days}d ${rest}h` : `${days}d`;
}

/**
 * The imports line, printed every day. It used to appear only when something had been imported, so a
 * recorder that had stopped working showed up as a missing line, which nobody notices. Now the line
 * always says how old the newest import is.
 * @param {{ processedAt?: string }[]} meetings
 * @param {Date} now
 */
export function importsLine(meetings, now) {
  let newest = 0;
  let recent = 0;
  for (const m of meetings || []) {
    const t = m?.processedAt ? Date.parse(m.processedAt) : NaN;
    if (Number.isNaN(t)) continue;
    if (t > newest) newest = t;
    if (now - t < 86400000) recent++;
  }
  if (!newest) return 'Imports: none yet';
  const age = shortAge(now - newest);
  return recent > 0
    ? `Imports: ${recent} in last 24h (newest ${age} ago)`
    : `Imports: none in last 24h (newest ${age} ago)`;
}
