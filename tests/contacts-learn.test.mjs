import test from 'node:test';
import assert from 'node:assert/strict';
import { learnContacts, planContactLearning, MAX_CONTACTS_PER_MEETING } from '../lib/contacts-learn.mjs';
import { buildNameIndex, expandTaskNamesWithReport } from '../lib/full-names.mjs';
import { ownerAliases } from '../lib/reextract.mjs';

const aliases = ownerAliases({ OWNER_ALIASES: "Corey;Corey O'Brien" });
const participants = ['Haldar, Utsav', 'Mark Szarka', 'John Gill', "O'Brien, Corey", 'Quiet Attendee'];
const contacts = [{ id: 'c1', userId: 'u', name: 'Mark Szarka', aliases: [] }];

test('only attendees who hold a task are added, and only misspellings become aliases', () => {
  const index = buildNameIndex({ local: participants, contacts, aliases });
  const { tasks, corrections } = expandTaskNamesWithReport([
    { owner: 'Utsab', person: null }, { owner: 'Me', person: 'Mark' }, { owner: 'John', person: null }, { owner: 'Someone Else', person: 'Mark Szarkka' },
  ], index);
  assert.deepEqual(tasks.map(t => [t.owner, t.person]), [['Utsav Haldar', null], ['Me', 'Mark Szarka'], ['John Gill', null], ['Someone Else', 'Mark Szarka']]);
  const plan = planContactLearning({ contacts, participants, taskNames: tasks.flatMap(t => [t.owner, t.person]), corrections, aliases });
  // Utsav and John hold tasks and are on the list; the quiet attendee and the owner are not added; "Someone Else" is not on the list.
  assert.deepEqual(plan.add, [{ name: 'Utsav Haldar', aliases: ['Utsab'] }, { name: 'John Gill', aliases: [] }]);
  // "Mark" is a first name (not saved); "Mark Szarkka" is a misspelling (saved on the existing contact).
  assert.deepEqual(plan.aliasUpdates, [{ id: 'c1', name: 'Mark Szarka', aliases: ['Mark Szarkka'] }]);
});

test('a correction decided outside the meeting teaches nothing, and the per-meeting cap holds', () => {
  const plan = planContactLearning({ contacts, participants, taskNames: ['Mark Szarka'], corrections: [{ from: 'Marc Szarka', to: 'Mark Szarka', tier: 'roster', kind: 'near' }], aliases });
  assert.deepEqual(plan, { add: [], aliasUpdates: [] });
  const many = Array.from({ length: 30 }, (_, i) => `Person Number${i}`);
  assert.equal(planContactLearning({ contacts: [], participants: many, taskNames: many, aliases }).add.length, MAX_CONTACTS_PER_MEETING);
});

test('learnContacts writes once, is a no-op the second time, and never throws', async () => {
  const store = { contacts: [...contacts, { id: 'x', userId: 'other', name: 'Utsav Haldar', aliases: [] }], sets: 0 };
  const kv = { get: async () => store.contacts, set: async (_k, v) => { store.contacts = v; store.sets++; } };
  const args = { userId: 'u', participants, taskNames: ['Utsav Haldar', 'Mark Szarka'], corrections: [{ from: 'Utsab', to: 'Utsav Haldar', tier: 'meeting', kind: 'near' }], meetingTitle: 'Sync' };
  assert.deepEqual(await learnContacts(kv, args), { added: ['Utsav Haldar'], aliased: [] });
  const added = store.contacts.at(-1);
  assert.deepEqual([added.userId, added.name, added.aliases, added.howWeMet, added.activity[0].user], ['u', 'Utsav Haldar', ['Utsab'], 'Teams meeting: Sync', 'Teams import']);
  assert.deepEqual(await learnContacts(kv, args), { added: [], aliased: [] });
  assert.equal(store.sets, 1);
  assert.deepEqual(await learnContacts({ get: async () => { throw new Error('down'); } }, args), { added: [], aliased: [] });
});
