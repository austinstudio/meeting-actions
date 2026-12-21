import test from 'node:test';
import assert from 'node:assert/strict';
import { applyPlan, canonicalOwner, ownerAliases, planOwnerRelabel, planReextraction, sanitizePlan, REEXTRACT_USER } from '../lib/reextract.mjs';

const aliases = ownerAliases({ OWNER_ALIASES: "Corey;Corey O'Brien;O'Brien, Corey" });
const hand = (field) => ({ type: 'update', field, user: 'Corey', timestamp: '2026-12-01T00:00:00Z' });
const existing = [
  { id: 'a', userId: 'u', meetingId: 'm', task: 'Follow up with Brian on GPS', owner: 'Me', status: 'todo' },
  { id: 'b', userId: 'u', meetingId: 'm', task: 'Send the deck', owner: 'Corey', status: 'todo' },
  { id: 'c', userId: 'u', meetingId: 'm', task: 'Book the room', owner: 'Sam Roe', status: 'done' },
  { id: 'd', userId: 'u', meetingId: 'm', task: 'Old idea', owner: 'Me', status: 'todo', deleted: true },
  { id: 'e', userId: 'u', meetingId: 'm', task: 'Review PRD', owner: 'Me', status: 'todo', activity: [hand('owner'), hand('task')] },
  { id: 'f', userId: 'u', meetingId: 'm', task: 'Nobody mentions this', owner: 'Me', status: 'todo' },
];

test('one label for the owner', () => {
  assert.equal(canonicalOwner('Corey', aliases), 'Me');
  assert.equal(canonicalOwner(" corey o'brien ", aliases), 'Me');
  assert.equal(canonicalOwner("O'Brien, Corey", aliases), 'Me');
  assert.equal(canonicalOwner('Caroline Truong Yeater', aliases), 'Caroline Truong Yeater');
  assert.equal(canonicalOwner('', aliases), null);
  const relabel = planOwnerRelabel([...existing, { id: 'x', owner: "Corey O'Brien", status: 'done', archived: true }], aliases);
  assert.deepEqual(relabel.map(c => c.id), ['b', 'x']);
});

test('plan: matched tasks change by id, closed ones are left alone, only unmatched items are added', () => {
  const plan = planReextraction(existing, [
    { existingId: 'a', task: 'Follow up with Brian on GPS', owner: 'Caroline Truong Yeater' },          // not mine after all
    { existingId: 'b', task: 'Send the deck', owner: 'Corey' },                                           // same person, one label
    { existingId: 'c', task: 'Book the conference room', owner: 'Me', titleInaccurate: true },            // done: untouched
    { existingId: 'd', task: 'Old idea', owner: 'Me' },                                                   // deleted: not re-added
    { existingId: 'e', task: 'Review the PRD and sign off', owner: 'Sam Roe', titleInaccurate: true },    // hand-edited
    { existingId: null, task: 'Recruit more participants', owner: "Corey O'Brien", type: 'action', priority: 'high' },
    { existingId: null, task: 'recruit more participants', owner: 'Me' },                                 // same item twice
    { existingId: 'zzz', task: 'Made-up id', owner: 'Sam Roe' },
    { existingId: 'a', task: 'Follow up again', owner: 'Me' },                                            // second claim on a
  ], { aliases });
  assert.deepEqual(plan.changes, [
    { id: 'a', field: 'owner', from: 'Me', to: 'Caroline Truong Yeater' },
    { id: 'b', field: 'owner', from: 'Corey', to: 'Me', why: 'one label for the owner' },
  ]);
  assert.deepEqual(plan.additions.map(a => [a.task, a.owner, a.priority]), [['Recruit more participants', 'Me', 'high'], ['Made-up id', 'Sam Roe', 'medium']]);
  assert.deepEqual(plan.unmatched.map(t => t.id), ['f']);
  assert.deepEqual(plan.skipped.map(s => s.reason).sort(), ['owner edited by hand', 'title edited by hand', 'unknown existing id']);
});

test('plan: a title changes only when flagged inaccurate', () => {
  const plan = planReextraction(existing.slice(0, 1), [{ existingId: 'a', task: 'Nicer wording', owner: 'Me' }], { aliases });
  assert.deepEqual(plan.changes, []);
  const flagged = planReextraction(existing.slice(0, 1), [{ existingId: 'a', task: 'Follow up with Brian Breit on GPS in squads', owner: 'Me', titleInaccurate: true }], { aliases });
  assert.deepEqual(flagged.changes.map(c => c.field), ['task']);
});

test('apply: only what the plan saw, logged, and no duplicates on a second run', () => {
  const now = new Date('2026-12-21T12:00:00Z');
  const plan = {
    changes: [
      { id: 'a', field: 'owner', from: 'Me', to: 'Caroline Truong Yeater' },
      { id: 'b', field: 'owner', from: 'Someone else', to: 'Me' },                 // changed since the plan
      { id: 'c', field: 'owner', from: 'Sam Roe', to: 'Me' },                      // done: refused
      { id: 'other', field: 'owner', from: 'Me', to: 'X' },                        // another user's task
    ],
    additions: [{ task: 'Recruit more participants', owner: 'Me', priority: 'high' }, { task: 'send the deck', owner: 'Me' }],
  };
  const all = [...existing, { id: 'other', userId: 'someone', meetingId: 'm', task: 't', owner: 'Me', status: 'todo' }];
  const r = applyPlan(all, { userId: 'u', meetingId: 'm', ...plan, now });
  assert.equal(r.applied, 1);
  assert.equal(r.added, 1);
  const a = r.tasks.find(t => t.id === 'a');
  assert.equal(a.owner, 'Caroline Truong Yeater');
  assert.deepEqual([a.activity.at(-1).oldValue, a.activity.at(-1).user], ['Me', REEXTRACT_USER]);
  assert.equal(r.tasks.find(t => t.id === 'other').owner, 'Me');
  assert.equal(r.tasks[0].task, 'Recruit more participants');
  assert.equal(r.tasks[0].status, 'uncategorized');
  assert.deepEqual(r.skipped.map(s => s.reason).sort(), ['already present', 'changed since the plan was made', 'no longer open', 'not this user or meeting']);

  const again = applyPlan(r.tasks, { userId: 'u', meetingId: 'm', ...plan, now });
  assert.deepEqual([again.applied, again.added], [0, 0]);
  assert.equal(again.tasks, r.tasks);
});

test('plan: an owner never becomes a speaker label or Unassigned, and a title never names a label', () => {
  const tasks = ['a', 'b', 'c', 'd'].map(id => ({ id, userId: 'u', meetingId: 'm', task: `task ${id}`, owner: 'Me', status: 'todo' }));
  const plan = planReextraction(tasks, [
    { existingId: 'a', task: 'task a', owner: 'Speaker 2' },
    { existingId: 'b', task: 'task b', owner: 'Unassigned' },
    { existingId: 'c', task: 'Follow up with Speaker A about tickets', owner: 'Me', titleInaccurate: true },
    { existingId: 'd', task: 'task d', owner: 'Caroline Truong Yeater' },
    { existingId: null, task: 'New thing', owner: 'Speaker B' },
  ], { aliases });
  assert.deepEqual(plan.changes, [{ id: 'd', field: 'owner', from: 'Me', to: 'Caroline Truong Yeater' }]);
  assert.equal(plan.additions[0].owner, 'Unassigned');
  assert.equal(plan.skipped.length, 3);
  assert.deepEqual(sanitizePlan(plan).changes, plan.changes);
});
