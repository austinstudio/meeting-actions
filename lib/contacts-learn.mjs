// lib/contacts-learn.mjs
// Contacts that keep themselves up to date from Teams-named meetings. Teams attendee lists carry the
// real names from the company directory, so they are the only source trusted here.
//
//   - A person is added as a contact when they own a task (or are the person to follow up with) AND
//     are on that meeting's Teams attendee list. Attendees with no task are not added: one large
//     meeting would otherwise add everyone in it.
//   - A misspelling is saved as an alias when it was corrected to someone on that same attendee list
//     ("Utsab" -> Utsav Haldar). A plain first name is never saved: first names already resolve, and
//     as an alias "John" would point every John at one person.
//
// planContactLearning is pure; learnContacts reads and writes the `contacts` key once.

import { canonicalOwner, isAnonymousLabel, ownerAliases } from './reextract.mjs';
import { displayName, isGroupLabel } from './full-names.mjs';

export const LEARN_SOURCE = 'Teams import';
export const MAX_CONTACTS_PER_MEETING = 10;
export const MAX_ALIASES_PER_CONTACT = 12;

const key = (n) => String(n ?? '').trim().split(/\s+/).filter(Boolean).join(' ').toLowerCase();

/**
 *   contacts:     the user's live contacts [{ id, name, aliases }]
 *   participants: the meeting's Teams attendee list (any form)
 *   taskNames:    owner and person values on the meeting's tasks, after full-name expansion
 *   corrections:  [{ from, to, tier, kind }] from expandTaskNamesWithReport
 * Returns { add: [{ name, aliases }], aliasUpdates: [{ id, name, aliases }] }.
 */
export function planContactLearning({ contacts = [], participants = [], taskNames = [], corrections = [], aliases = ownerAliases() }) {
  const attendees = new Map();
  for (const p of participants) {
    const name = displayName(p);
    if (name.split(/\s+/).length < 2 || isAnonymousLabel(name) || isGroupLabel(name) || canonicalOwner(name, aliases) === 'Me') continue;
    attendees.set(key(name), name);
  }
  const byName = new Map(contacts.map(c => [key(c.name), c]));

  // Misspellings corrected to an attendee of this meeting; never a bare first name.
  const learned = new Map();
  for (const c of corrections) {
    if (c?.tier !== 'meeting' || c.kind !== 'near') continue;
    const to = attendees.get(key(c.to));
    const from = String(c.from ?? '').trim();
    if (!to || !from || key(from) === key(to) || key(from) === key(to).split(' ')[0]) continue;
    if (!learned.has(key(to))) learned.set(key(to), []);
    learned.get(key(to)).push(from);
  }

  const add = [];
  const seen = new Set();
  for (const n of taskNames) {
    const k = key(n);
    if (!attendees.has(k) || byName.has(k) || seen.has(k)) continue;
    seen.add(k);
    if (add.length >= MAX_CONTACTS_PER_MEETING) break;
    add.push({ name: attendees.get(k), aliases: [...new Set(learned.get(k) || [])] });
  }

  const aliasUpdates = [];
  for (const [k, forms] of learned) {
    const c = byName.get(k);
    if (!c) continue;
    const have = new Set((c.aliases || []).map(key));
    const fresh = [...new Set(forms)].filter(f => !have.has(key(f)));
    if (fresh.length === 0 || (c.aliases || []).length >= MAX_ALIASES_PER_CONTACT) continue;
    aliasUpdates.push({ id: c.id, name: c.name, aliases: [...(c.aliases || []), ...fresh].slice(0, MAX_ALIASES_PER_CONTACT) });
  }
  return { add, aliasUpdates };
}

/** A contact record in the shape pages/api/contacts creates. */
export function learnedContactRecord({ userId, name, aliases = [], meetingTitle = '', now = new Date(), index = 0 }) {
  const stamp = now.toISOString();
  return {
    id: `c_${now.getTime()}_t${index}`,
    userId, name, aliases,
    email: '', phone: '', company: '', role: '', team: '', linkedInUrl: '',
    tags: [], projects: [],
    howWeMet: meetingTitle ? `Teams meeting: ${meetingTitle}`.slice(0, 200) : '',
    relationshipContext: '',
    notes: [],
    activity: [{ id: `act_${now.getTime()}_t${index}`, type: 'create', field: null, oldValue: null, newValue: null, user: LEARN_SOURCE, timestamp: stamp }],
    createdAt: stamp, updatedAt: stamp, deleted: false, deletedAt: null, migratedFromGlossaryId: null,
  };
}

/**
 * Add the contacts and aliases a Teams-named meeting teaches. One read and at most one write of
 * `contacts`. Never throws: an import must not fail because of this. Returns { added, aliased }.
 */
export async function learnContacts(kv, { userId, participants, taskNames, corrections, meetingTitle, now = new Date() }) {
  try {
    const all = (await kv.get('contacts')) || [];
    const mine = all.filter(c => c && c.userId === userId && !c.deleted);
    const plan = planContactLearning({ contacts: mine, participants, taskNames, corrections });
    if (plan.add.length === 0 && plan.aliasUpdates.length === 0) return { added: [], aliased: [] };
    const stamp = now.toISOString();
    const updates = new Map(plan.aliasUpdates.map(u => [u.id, u]));
    const next = all.map(c => {
      const u = c && updates.get(c.id);
      if (!u) return c;
      const activity = [...(c.activity || []), { id: `act_${now.getTime()}_a${c.id}`, type: 'update', field: 'aliases', oldValue: (c.aliases || []).join(', '), newValue: u.aliases.join(', '), user: LEARN_SOURCE, timestamp: stamp }];
      return { ...c, aliases: u.aliases, activity, updatedAt: stamp };
    });
    plan.add.forEach((a, index) => next.push(learnedContactRecord({ userId, name: a.name, aliases: a.aliases, meetingTitle, now, index })));
    await kv.set('contacts', next);
    return { added: plan.add.map(a => a.name), aliased: plan.aliasUpdates.map(u => u.name) };
  } catch (e) {
    console.error('contact learning failed:', e?.message || e);
    return { added: [], aliased: [] };
  }
}
