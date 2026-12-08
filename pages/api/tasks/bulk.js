// pages/api/tasks/bulk.js
// Bulk operations on tasks (archive all done, reschedule or clear many due dates, etc.)

import { kv } from '@vercel/kv';
import { updateTasks } from '../../../lib/task-store.mjs';
import { requireAuth, getUserName } from '../../../lib/auth';
import { applyBulkUpdate, restoreBulk, BulkError } from '../../../lib/bulk-tasks.mjs';
import { recordTaskDone } from '../../../lib/relationships-store.mjs';
import { calendarDate } from '../../../lib/calendar-date.mjs';

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method === 'POST') {
    const userId = await requireAuth(req, res);
    if (!userId) return;

    try {
      const { action } = req.body;

      // Every action is a compare-and-set update of the shared array (lib/task-store.mjs).
      if (action === 'archive-done') {
        const { count } = await updateTasks(kv, tasks => {
          let count = 0;
          const next = tasks.map(t => {
            if (t.userId === userId && t.status === 'done' && !t.archived) {
              count++;
              return { ...t, archived: true, archivedAt: new Date().toISOString() };
            }
            return t;
          });
          return { tasks: next, count };
        });

        return res.status(200).json({
          success: true,
          archivedCount: count,
          message: `Archived ${count} completed tasks`
        });
      }

      if (action === 'unarchive-all') {
        const { count } = await updateTasks(kv, tasks => {
          let count = 0;
          const next = tasks.map(t => {
            if (t.userId === userId && t.archived) {
              count++;
              return { ...t, archived: false, archivedAt: null };
            }
            return t;
          });
          return { tasks: next, count };
        });

        return res.status(200).json({
          success: true,
          unarchivedCount: count,
          message: `Unarchived ${count} tasks`
        });
      }

      if (action === 'delete-archived') {
        const { count } = await updateTasks(kv, tasks => ({
          tasks: tasks.filter(t => !(t.userId === userId && t.archived)),
          count: tasks.filter(t => t.userId === userId && t.archived).length,
        }));

        return res.status(200).json({
          success: true,
          deletedCount: count,
          message: `Permanently deleted ${count} archived tasks`
        });
      }

      if (action === 'reorder') {
        // Bulk reorder tasks within a column (only user's tasks)
        const { updates } = req.body; // Array of { id, order }
        if (!Array.isArray(updates)) {
          return res.status(400).json({ error: 'Updates array required' });
        }

        await updateTasks(kv, tasks => {
          updates.forEach(({ id, order }) => {
            const taskIndex = tasks.findIndex(t => t.id === id && t.userId === userId);
            if (taskIndex !== -1) tasks[taskIndex].order = order;
          });
          return { tasks };
        });

        return res.status(200).json({
          success: true,
          message: `Reordered ${updates.length} tasks`
        });
      }

      // Set dueDate / status / archived on many tasks at once, by ids or by a named selector
      // (lib/bulk-tasks.mjs). One compare-and-set write; `previous` is what Undo sends back.
      if (action === 'update') {
        const { ids, selector, set, today } = req.body;
        const user = await getUserName(req, res);
        const outcome = await updateTasks(kv, tasks => applyBulkUpdate(tasks, userId, { ids, selector, set, today: today || calendarDate(), user }));
        for (const task of outcome.becameDone.slice(0, 50)) {
          try { await recordTaskDone(kv, task, { userId, tasks: outcome.tasks }); }
          catch (e) { console.error('relationships task signal failed:', e?.message || e); }
        }
        return res.status(200).json({ success: true, count: outcome.count, previous: outcome.previous });
      }

      // Undo of 'update': put back the fields listed in `items` (the `previous` of that response).
      if (action === 'restore') {
        const user = await getUserName(req, res);
        const outcome = await updateTasks(kv, tasks => restoreBulk(tasks, userId, { items: req.body.items, user }));
        return res.status(200).json({ success: true, count: outcome.count });
      }

      return res.status(400).json({ error: 'Unknown action' });

    } catch (error) {
      if (error instanceof BulkError) return res.status(400).json({ error: error.message });
      console.error('Bulk action error:', error);
      return res.status(500).json({ error: 'Failed to perform bulk action' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
