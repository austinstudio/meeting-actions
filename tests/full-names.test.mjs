import test from 'node:test';
import assert from 'node:assert/strict';
import { buildNameIndex, displayName, expandTaskNames, planFullNames, resolveFullName, teamsRoster } from '../lib/full-names.mjs';
import { applyPlan, ownerAliases } from '../lib/reextract.mjs';

const aliases = ownerAliases({ OWNER_ALIASES: "Corey;Corey O'Brien" });
const meetings = [
  { id: 'm1', meetingSource: 'teams', participants: ['Szarka, Mark', 'Utsav Haldar', 'David Glenn', "O'Brien, Corey"] },
  { id: 'm2', meetingSource: 'teams', participants: ['Mark Szarka', 'David Pate', 'John Gruenbacher'] },
  { id: 'm3', meetingSource: null, participants: ['Mark', 'Lauren Moore'] },
];
const roster = teamsRoster(meetings, aliases);
const contacts = [{ name: 'Meera Madhaven', aliases: ['Mira'] }, { name: 'Lauren Lynch', aliases: [] }];
const index = (local = []) => buildNameIndex({ local, contacts, roster, aliases });
const full = (name, local) => resolveFullName(name, index(local))?.name ?? null;

test('roster: full Teams names only, the owner left out, "Last, First" turned round', () => {
  assert.equal(displayName('Szarka, Mark'), 'Mark Szarka');
  assert.deepEqual(roster.map(r => [r.name, r.meetings]).sort(), [['David Glenn', 1], ['David Pate', 1], ['John Gruenbacher', 1], ['Mark Szarka', 2], ['Utsav Haldar', 1]]);
});

test('a short or misspelt name becomes the full name when exactly one person fits', () => {
  assert.equal(full('Mark'), 'Mark Szarka');
  assert.equal(full('Utsab'), null);                          // a misheard first name is not guessed from the roster
  assert.equal(full('Utsab', ['Utsav Haldar']), 'Utsav Haldar'); // only among the meeting's own people
  assert.equal(full('John Grumbacher'), 'John Gruenbacher');  // misspelt surname
  assert.equal(full('Mira'), 'Meera Madhaven');               // contact alias
  assert.equal(full('Mark Szarka'), null);                    // already right
  assert.equal(full('mark szarka'), null);                    // capitals alone are not a rename
});

test('ambiguous, unknown, groups, labels and the owner are left alone', () => {
  assert.equal(full('David'), null);                          // two Davids in the roster
  assert.equal(full('David', ['David Pate', 'Mark Szarka']), 'David Pate'); // the meeting decides
  assert.equal(full('David', ['David Pate', 'David Glenn']), null);
  assert.equal(full('Zack'), null);
  // Exact fits anywhere beat near fits: Martin is Martin Eberle in the roster, not the contact Marlin.
  const withMartin = buildNameIndex({ contacts: [{ name: 'Marlin Metzger', aliases: [] }], roster: [{ name: 'Martin Eberle', meetings: 2 }], aliases });
  assert.equal(resolveFullName('Martin', withMartin)?.name, 'Martin Eberle');
  // A roster-only fit is dropped when another full name in use shares the first name (but not a misspelling of the same person).
  const others = (list) => buildNameIndex({ roster: [{ name: 'John Gruenbacher', meetings: 5 }], others: list, aliases });
  assert.equal(resolveFullName('John', others(['John Gill']))?.name ?? null, null);
  assert.equal(resolveFullName('John', others(['John Grumbacher']))?.name, 'John Gruenbacher');
  assert.equal(full('Lauren'), 'Lauren Lynch');               // contacts; the dry run shows the tier for review
  for (const n of ['Me', 'Unassigned', 'Corey', 'Speaker A', 'BTC team', 'Carson and Alex', 'All POs', 'JP', '']) assert.equal(full(n), null, n);
  assert.equal(resolveFullName('Mark', buildNameIndex({ roster, minRosterMeetings: 3, aliases })), null);
});

test('new task records and existing tasks are expanded; renames reach closed tasks and are logged', () => {
  const fresh = expandTaskNames([{ id: 'n', owner: 'Mark', person: 'Utsav' }, { id: 'o', owner: 'Me', person: null }], index());
  assert.deepEqual(fresh.map(t => [t.owner, t.person]), [['Mark Szarka', 'Utsav Haldar'], ['Me', null]]);

  const tasks = [
    { id: 'a', userId: 'u', meetingId: 'm2', task: 'x', owner: 'David', status: 'todo' },
    { id: 'b', userId: 'u', meetingId: 'm3', task: 'y', owner: 'Mark', person: 'Utsav', status: 'done', archived: true },
    { id: 'c', userId: 'u', meetingId: 'm1', task: 'z', owner: 'David', status: 'todo', deleted: true },
    { id: 'd', userId: 'u', meetingId: null, task: 'w', owner: 'David', status: 'todo' },
  ];
  const changes = planFullNames(tasks, meetings, { contacts, aliases });
  assert.deepEqual(changes.map(c => [c.id, c.field, c.to, c.tier]), [['a', 'owner', 'David Pate', 'meeting'], ['b', 'owner', 'Mark Szarka', 'roster'], ['b', 'person', 'Utsav Haldar', 'roster']]);
  const r = applyPlan(tasks, { userId: 'u', changes });
  assert.equal(r.applied, 3);
  const b = r.tasks.find(t => t.id === 'b');
  assert.deepEqual([b.owner, b.person, b.activity.length], ['Mark Szarka', 'Utsav Haldar', 2]);
  assert.deepEqual(planFullNames(r.tasks, meetings, { contacts, aliases }), []);
});
