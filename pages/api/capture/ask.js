// pages/api/capture/ask.js
// The Ask AI endpoint under a path the bearer token may reach (middleware only lets tokens into
// /api/capture/ and a few others), so a failing question can be reproduced from a script.
//   POST { message, history }  -> exactly what /api/ask-ai returns
//   GET                        -> how large the context sent with every question is (no model call)

import { requireAuth } from '../../../lib/auth';
import { getMeetings, getTasks } from '../../../lib/meeting-store';
import { calendarDate } from '../../../lib/calendar-date.mjs';
import { buildAskContext } from '../../../lib/ask-ai-context.mjs';
import askAi from '../ask-ai';

export const config = { maxDuration: 300 };

export default async function handler(req, res) {
  if (req.method !== 'GET') return askAi(req, res);
  const userId = await requireAuth(req, res);
  if (!userId) return;
  const [tasks, meetings] = await Promise.all([getTasks(), getMeetings()]);
  const mine = tasks.filter(t => t.userId === userId), myMeetings = meetings.filter(m => m.userId === userId);
  const { context, tasks: shownTasks, meetings: shownMeetings } = buildAskContext(mine, myMeetings, { today: calendarDate() });
  const section = (from, to) => { const a = context.indexOf(from), b = to ? context.indexOf(to) : context.length; return a < 0 ? 0 : (b < 0 ? context.length : b) - a; };
  return res.status(200).json({
    contextChars: context.length,
    approxTokens: Math.round(context.length / 4),
    openTasksChars: section('OPEN TASKS', 'COMPLETED AND ARCHIVED TASKS'),
    closedTasksChars: section('COMPLETED AND ARCHIVED TASKS', '\nMEETINGS ('),
    meetingsChars: section('\nMEETINGS ('),
    tasksShown: shownTasks.length, tasksTotal: mine.filter(t => !t.deleted).length,
    meetingsShown: shownMeetings.length, meetingsTotal: myMeetings.length,
  });
}
