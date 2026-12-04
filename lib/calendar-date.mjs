// lib/calendar-date.mjs
// The owner's calendar date. Vercel runs in UTC, so `new Date().toISOString().split('T')[0]` turns a 7 PM Eastern
// upload into tomorrow's meeting (seen 2026-12-03: transcripts uploaded in the evening were dated Dec 4). Every
// place that stamps "today" or converts an instant to a meeting date goes through here instead.

export const OWNER_TIME_ZONE = process.env.TASKS_TIMEZONE || 'America/New_York';

/** YYYY-MM-DD of `when` (Date, ms, or ISO string; default now) in the owner's zone. Invalid zone → UTC. */
export function calendarDate(when = new Date(), timeZone = OWNER_TIME_ZONE) {
  const d = when instanceof Date ? when : new Date(when);
  if (Number.isNaN(d.getTime())) return calendarDate(new Date(), timeZone);
  try {
    return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
  } catch {
    return d.toISOString().split('T')[0];
  }
}
