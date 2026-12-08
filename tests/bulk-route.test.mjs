// POST /api/tasks/bulk, actions 'update' and 'restore', through the real route code with an in-memory KV
// (same harness idea as tests/inbox-triage.test.mjs). Run with: npm test
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { createContext, SourceTextModule, SyntheticModule } from 'node:vm';
import * as taskStore from '../lib/task-store.mjs';
import * as bulkTasks from '../lib/bulk-tasks.mjs';

class MemoryKV {
  values = new Map();
  writes = 0;
  seed(key, value) { this.values.set(key, JSON.stringify(value)); return this; }
  async get(key) { return this.values.has(key) ? JSON.parse(this.values.get(key)) : null; }
  async eval(script, keys, args) {
    assert.equal(script, taskStore.TASKS_CAS_SCRIPT);
    const [tasksKey, versionKey] = keys, [json, expected] = args;
    const current = this.values.has(versionKey) ? String(JSON.parse(this.values.get(versionKey))) : '0';
    if (current !== expected) return 0;
    this.values.set(tasksKey, json);
    this.values.set(versionKey, String(Number(current) + 1));
    this.writes++;
    return 1;
  }
}

async function harness(kv, { today = '2026-12-07' } = {}) {
  const doneSignals = [];
  const dependencies = {
    '@vercel/kv': { kv },
    auth: {
      requireAuth: async (req, res) => {
        const user = { 'Bearer one': 'user-one', 'Bearer two': 'user-two' }[req.headers?.authorization];
        if (!user) res.status(401).json({ error: 'Authentication required' });
        return user || null;
      },
      getUserName: async () => 'Unknown',   // what a bearer-token client gets
    },
    'task-store.mjs': taskStore,
    'bulk-tasks.mjs': bulkTasks,
    'relationships-store.mjs': { recordTaskDone: async (_kv, task) => { doneSignals.push(task.id); } },
    'calendar-date.mjs': { calendarDate: () => today },
  };
  const context = createContext({ process: { env: {} }, console: { log() {}, error() {} } });
  const source = await readFile(new URL('../pages/api/tasks/bulk.js', import.meta.url), 'utf8');
  const module = new SourceTextModule(source, { context });
  await module.link(specifier => {
    const name = specifier === '@vercel/kv' ? specifier : specifier.split('/').at(-1);
    const exports = dependencies[name];
    assert.ok(exports, `Unexpected route dependency: ${specifier}`);
    return new SyntheticModule(Object.keys(exports), function () {
      for (const [key, value] of Object.entries(exports)) this.setExport(key, value);
    }, { context });
  });
  await module.evaluate();
  const handler = module.namespace.default;
  const post = async (body, auth = 'Bearer one') => {
    const res = {
      statusCode: 200, body: undefined,
      setHeader() {}, status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = JSON.parse(JSON.stringify(payload)); return this; }, end() { return this; },
    };
    await handler({ method: 'POST', headers: auth ? { authorization: auth } : {}, body }, res);
    return res;
  };
  return { post, doneSignals };
}

const task = (id, extra = {}) => ({ id, userId: 'user-one', task: `Task ${id}`, status: 'uncategorized', dueDate: '2026-11-20', ...extra });
const seeded = () => new MemoryKV().seed('tasks', [
  task('inbox-late'),
  task('inbox-late-2', { dueDate: '2026-12-06', owner: 'Someone Else' }),
  task('inbox-today', { dueDate: '2026-12-07' }),
  task('inbox-undated', { dueDate: null }),
  task('board-late', { status: 'todo' }),
  task('theirs', { userId: 'user-two' }),
]);
const stored = async (kv, id) => (await kv.get('tasks')).find(t => t.id === id);

test('the one-time clean-up: clear due dates on overdue inbox tasks in one write, then undo it', async () => {
  const kv = seeded();
  const { post } = await harness(kv);
  const res = await post({ action: 'update', selector: 'overdue-inbox', set: { dueDate: null } });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.count, 2);
  assert.deepEqual(res.body.previous, [{ id: 'inbox-late', dueDate: '2026-11-20' }, { id: 'inbox-late-2', dueDate: '2026-12-06' }]);
  assert.equal(kv.writes, 1, 'one compare-and-set for the whole batch');
  assert.equal((await stored(kv, 'inbox-late')).dueDate, null);
  assert.equal((await stored(kv, 'inbox-late-2')).dueDate, null, "other people's inbox tasks are cleared too");
  assert.equal((await stored(kv, 'inbox-today')).dueDate, '2026-12-07');
  assert.equal((await stored(kv, 'board-late')).dueDate, '2026-11-20', 'board tasks keep their dates');
  assert.equal((await stored(kv, 'theirs')).dueDate, '2026-11-20', "another user's tasks are untouched");

  const again = await post({ action: 'update', selector: 'overdue-inbox', set: { dueDate: null } });
  assert.equal(again.body.count, 0, 'running it twice changes nothing more');

  const undo = await post({ action: 'restore', items: res.body.previous });
  assert.equal(undo.body.count, 2);
  assert.equal((await stored(kv, 'inbox-late')).dueDate, '2026-11-20');
  assert.equal((await stored(kv, 'inbox-late-2')).dueDate, '2026-12-06');
});

test('bulk by ids: reschedule, mark done (signals relationships), and refusals', async () => {
  const kv = seeded();
  const { post, doneSignals } = await harness(kv);
  const moved = await post({ action: 'update', ids: ['board-late', 'inbox-late', 'theirs'], set: { dueDate: '2026-12-14' } });
  assert.equal(moved.body.count, 2);
  assert.equal((await stored(kv, 'board-late')).dueDate, '2026-12-14');
  assert.equal((await stored(kv, 'theirs')).dueDate, '2026-11-20');

  const done = await post({ action: 'update', ids: ['board-late'], set: { status: 'done' } });
  assert.deepEqual(done.body.previous, [{ id: 'board-late', status: 'todo' }]);
  assert.deepEqual(doneSignals, ['board-late']);

  assert.equal((await post({ action: 'update', ids: ['board-late'], set: { dueDate: 'soon' } })).statusCode, 400);
  assert.equal((await post({ action: 'update', set: { dueDate: null } })).statusCode, 400);
  assert.equal((await post({ action: 'restore', items: [] })).statusCode, 400);
  assert.equal((await post({ action: 'update', ids: ['board-late'], set: { dueDate: null } }, null)).statusCode, 401);
  const asOther = await post({ action: 'update', ids: ['board-late'], set: { dueDate: null } }, 'Bearer two');
  assert.equal(asOther.body.count, 0, "a second user cannot edit the first user's tasks");
});
