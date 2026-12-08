// pages/api/tasks/index.js
// Create new tasks manually (not from transcript)

import { kv } from '@vercel/kv';
import { updateTasks } from '../../../lib/task-store.mjs';
import { requireAuth } from '../../../lib/auth';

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
      const { task, owner, person, dueDate, priority, type, context, status } = req.body;

      if (!task) {
        return res.status(400).json({ error: 'Task description is required' });
      }

      // Create new task
      const newTask = {
        id: `t_${Date.now()}`,
        userId,
        meetingId: null, // Manual task, not from a meeting
        task: task,
        owner: owner || 'Me',
        dueDate: /^\d{4}-\d{2}-\d{2}$/.test(dueDate || '') ? dueDate : null,   // no invented default: undated unless the user picked a date
        status: status || 'todo',
        type: type || 'action',
        priority: priority || 'medium',
        person: person || null,
        context: context || null,
        createdAt: new Date().toISOString(),
        manual: true // Flag to indicate this was manually created
      };
      
      // Prepend under compare-and-set (lib/task-store.mjs). No hard cap — a previous
      // slice(0,500) silently deleted the oldest tasks once the blob exceeded 500 records.
      await updateTasks(kv, tasks => ({ tasks: [newTask, ...tasks] }));
      
      return res.status(200).json({ 
        success: true, 
        task: newTask
      });
    } catch (error) {
      console.error('Create task error:', error);
      return res.status(500).json({ error: 'Failed to create task' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
