// lib/full-names.mjs
// One person, one full name. Task owners arrive as "Mark", "Utsav", "Utsab" or "Mark Szarka" depending
// on what the transcript and the model offered; this resolves a short or misspelt form to the full
// name when exactly one person fits. Pure (no KV, no model).
//
// Where full names come from, most trusted first:
//   1. local    the meeting's own participants (Teams display names) and named speakers
//   2. contacts the owner's contacts, with their aliases
//   3. roster   everyone who was a participant of any Teams-named meeting
// A tier with more than one fit is ambiguous and ends the search: "David" stays "David" when the
// meeting had two Davids. A tier with no fit hands over to the next.

import { canonicalOwner, isAnonymousLabel, ownerAliases } from './reextract.mjs';

const tokens = (name) => String(name ?? '').trim().split(/\s+/).filter(Boolean);
const key = (name) => tokens(name).join(' ').toLowerCase();

/** "Last, First" (Teams) -> "First Last"; anything else trimmed. */
export function displayName(name) {
  const m = /^([^,]+),\s*(.+)$/.exec(String(name ?? '').trim());
  return m ? `${m[2].trim()} ${m[1].trim()}` : String(name ?? '').trim();
}

/** A group, not a person: "BTC team", "All POs", "Carson and Alex". Never expanded. */
export function isGroupLabel(name) {
  return /\b(team|teams|leads|owners|group|leadership)\b/i.test(name) || /\b(and|&)\b/i.test(name) || /^all\s/i.test(name) || /^[A-Z]{2,5}$/.test(String(name).trim());
}

function editDistance(a, b) {
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let last = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const keep = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, last + (a[i - 1] === b[j - 1] ? 0 : 1));
      last = keep;
    }
  }
  return prev[b.length];
}

/** Full names (two words or more) seen as participants of Teams-named meetings, with how many meetings. */
export function teamsRoster(meetings, aliases = ownerAliases()) {
  const seen = new Map();
  for (const m of meetings || []) {
    if (m?.meetingSource !== 'teams' || !Array.isArray(m.participants)) continue;
    for (const raw of m.participants) {
      const name = displayName(raw);
      if (tokens(name).length < 2 || aliases.has(key(name)) || isAnonymousLabel(name)) continue;
      const k = key(name);
      const e = seen.get(k) || { name, meetings: 0 };
      e.meetings++;
      seen.set(k, e);
    }
  }
  return [...seen.values()];
}

/**
 * Index for resolveFullName.
 *   local:    names known for this meeting (participants, named speakers)
 *   contacts: [{ name, aliases }]
 *   roster:   [{ name, meetings }] from teamsRoster; entries seen in fewer than `minRosterMeetings` are ignored
 *   others:   full names in use on tasks (fullNamesInUse), which make a roster-only first-name fit ambiguous
 */
export function buildNameIndex({ local = [], contacts = [], roster = [], others = [], minRosterMeetings = 1, aliases = ownerAliases() } = {}) {
  const full = (list) => {
    const out = new Map();
    for (const raw of list) {
      const name = displayName(raw);
      if (tokens(name).length >= 2 && !aliases.has(key(name)) && !isAnonymousLabel(name) && !isGroupLabel(name)) out.set(key(name), name);
    }
    return [...out.values()];
  };
  const contactAliases = new Map();
  for (const c of contacts) {
    if (!c?.name || tokens(c.name).length < 2) continue;
    for (const a of c.aliases || []) if (String(a).trim()) contactAliases.set(key(a), c.name.trim());
  }
  return {
    aliases,
    others,
    tiers: [
      { tier: 'meeting', names: full(local) },
      { tier: 'contacts', names: full(contacts.map(c => c?.name)), aliasOf: contactAliases },
      { tier: 'roster', names: full(roster.filter(r => (r.meetings || 0) >= minRosterMeetings).map(r => r.name)) },
    ],
  };
}

const sameSurname = (a, b) => {
  const x = tokens(a).map(t => t.toLowerCase()), y = tokens(b).map(t => t.toLowerCase());
  return x[0] === y[0] && editDistance(x[x.length - 1], y[y.length - 1]) <= 2;
};

/** Exact fits: the same name (any casing), a contact alias, or a first name. */
function exactFits(tier, name) {
  const k = key(name);
  const parts = tokens(name).map(t => t.toLowerCase());
  const same = tier.names.filter(n => key(n) === k);
  if (same.length) return same;
  if (tier.aliasOf?.has(k)) return [tier.aliasOf.get(k)];
  return parts.length === 1 ? tier.names.filter(n => tokens(n)[0].toLowerCase() === parts[0]) : [];
}

/** Near fits. A misspelt surname is safe anywhere; a misheard first name only among the meeting's own people. */
function nearFits(tier, name) {
  const parts = tokens(name).map(t => t.toLowerCase());
  if (parts.length === 1) {
    if (tier.tier !== 'meeting' || parts[0].length < 5) return [];
    return tier.names.filter(n => { const f = tokens(n)[0].toLowerCase(); return f.length >= 5 && editDistance(f, parts[0]) === 1; });
  }
  return tier.names.filter(n => sameSurname(n, name) && tokens(n).at(-1).length >= 5);
}

/**
 * The full name `name` stands for, with the tier that decided it, or null when it should stay as it is
 * (already right, ambiguous, unknown, a group, a speaker label, "Me", "Unassigned").
 *
 * Exact fits are tried through every tier before any near fit, so "Martin" finds Martin Eberle in the
 * roster instead of being "corrected" to a contact called Marlin. A roster fit is also dropped when
 * another full name in use on tasks shares the first name (John Gruenbacher is not every "John" while
 * a John Gill exists). A difference of capitals alone is not a rename.
 */
export function resolveFullName(name, index) {
  const given = String(name ?? '').trim();
  if (!given || given === 'Me' || given === 'Unassigned') return null;
  if (isAnonymousLabel(given) || isGroupLabel(given) || canonicalOwner(given, index.aliases) === 'Me') return null;
  for (const fitsOf of [exactFits, nearFits]) {
    for (const tier of index.tiers) {
      const fits = [...new Set(fitsOf(tier, given))];
      if (fits.length === 0) continue;
      if (fits.length > 1) return null;
      const fit = fits[0];
      if (key(fit) === key(given)) return null;
      if (tier.tier === 'roster' && tokens(given).length === 1) {
        const first = tokens(given)[0].toLowerCase();
        if ((index.others || []).some(o => tokens(o)[0].toLowerCase() === first && !sameSurname(o, fit))) return null;
      }
      return { name: fit, tier: tier.tier, kind: fitsOf === exactFits ? 'exact' : 'near' };
    }
  }
  return null;
}

/** Full names (two words or more, not groups or labels) in use as owner or person on tasks. */
export function fullNamesInUse(tasks, aliases = ownerAliases()) {
  const out = new Map();
  for (const t of tasks || []) {
    if (!t || t.deleted) continue;
    for (const n of [t.owner, t.person]) {
      if (typeof n !== 'string' || tokens(n).length < 2 || isGroupLabel(n) || isAnonymousLabel(n) || aliases.has(key(n))) continue;
      out.set(key(n), n.trim());
    }
  }
  return [...out.values()];
}

/**
 * Owner / person of freshly built task records, expanded in place of the short forms.
 * Returns { tasks, corrections }: corrections are the distinct { from, to, tier, kind } that were made,
 * so the caller can learn a misspelling as an alias (lib/contacts-learn.mjs).
 */
export function expandTaskNamesWithReport(tasks, index) {
  const corrections = new Map();
  const note = (from, r) => corrections.set(`${from}|${r.name}`, { from, to: r.name, tier: r.tier, kind: r.kind });
  const next = (tasks || []).map(t => {
    const owner = resolveFullName(t.owner, index);
    const person = t.person ? resolveFullName(t.person, index) : null;
    if (owner) note(t.owner, owner);
    if (person) note(t.person, person);
    return owner || person ? { ...t, ...(owner ? { owner: owner.name } : {}), ...(person ? { person: person.name } : {}) } : t;
  });
  return { tasks: next, corrections: [...corrections.values()] };
}

export function expandTaskNames(tasks, index) {
  return expandTaskNamesWithReport(tasks, index).tasks;
}

/**
 * Renames for existing tasks: every non-deleted task whose owner or person resolves to a different
 * full name, each judged against its own meeting's names first. Returns plan changes for applyPlan.
 */
export function planFullNames(tasks, meetings, { contacts = [], namesByMeeting = new Map(), aliases = ownerAliases() } = {}) {
  const roster = teamsRoster(meetings, aliases);
  const others = fullNamesInUse(tasks, aliases);
  const byMeeting = new Map((meetings || []).map(m => [m.id, m]));
  const indexFor = new Map();
  const changes = [];
  for (const t of tasks || []) {
    if (!t || t.deleted) continue;
    if (!indexFor.has(t.meetingId)) {
      const m = byMeeting.get(t.meetingId);
      const local = [...(Array.isArray(m?.participants) ? m.participants : []), ...(namesByMeeting.get(t.meetingId) || [])];
      indexFor.set(t.meetingId, buildNameIndex({ local, contacts, roster, others, aliases }));
    }
    for (const field of ['owner', 'person']) {
      const r = t[field] ? resolveFullName(t[field], indexFor.get(t.meetingId)) : null;
      if (r) changes.push({ id: t.id, field, from: t[field], to: r.name, why: 'full name', tier: r.tier });
    }
  }
  return changes;
}
