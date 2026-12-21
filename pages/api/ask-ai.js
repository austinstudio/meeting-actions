// pages/api/ask-ai.js
// AI Assistant endpoint for conversational queries about tasks and meetings.
//
// The model sees every task that is not deleted (open, done and archived) and every meeting with its
// summary (lib/ask-ai-context.mjs). Transcripts are too large to send up front, so the model asks for
// the ones a question needs through the get_meeting_transcripts tool; tasks and meetings beyond the
// small standing context are looked up with find_tasks / find_meetings. Bounds per question: at most
// 2 + maxToolRounds model calls, maxTranscripts KV reads, and CALL_TIMEOUT_MS per model call; a failed
// attempt is repeated once on the Flash model.

import { GoogleGenerativeAI, SchemaType } from '@google/generative-ai';
import { GEMINI_MODEL } from '../../lib/extract';
import { requireAuth } from '../../lib/auth';
import { getMeetings, getTasks, getTranscript } from '../../lib/meeting-store';
import { calendarDate } from '../../lib/calendar-date.mjs';
import { ASK_LIMITS, buildAskContext, cleanHistory, clipTranscript, findMeetings, findTasks, parseCitations, selectTranscriptIds } from '../../lib/ask-ai-context.mjs';

// Ask AI uses Gemini 4 Neon (stronger reasoning over long transcripts than the Flash model that
// extracts tasks). Not gemini-pro-latest: that alias still points at the older 3.1 Pro line, because
// the Gemini 4 family dropped the "Pro" name. ASK_AI_MODEL overrides it without a code change.
const ASK_AI_MODEL = process.env.ASK_AI_MODEL || 'gemini-4-neon';

export const config = { maxDuration: 300 };
const CALL_TIMEOUT_MS = 60_000;

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

const str = (description) => ({ type: SchemaType.STRING, description });
const ASK_TOOLS = {
  functionDeclarations: [
    {
      name: 'find_tasks',
      description: `Search ALL of the user's tasks (open, completed, archived). Returns up to ${ASK_LIMITS.maxFoundTasks} matches and the total count. Use it for anything about tasks that is not already in the context: another person's tasks, completed work in a period, tasks from one meeting, a topic.`,
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          text: str('Words that must all appear in the task, its context, owner, or meeting title'),
          person: str('Name (or part of one) of the owner or the person being followed up with'),
          state: str('open, done, or all (default all)'),
          from: { type: SchemaType.STRING, description: 'YYYY-MM-DD' }, to: { type: SchemaType.STRING, description: 'YYYY-MM-DD' },
          meetingId: str('Only tasks from this meeting id'),
        },
      },
    },
    {
      name: 'find_meetings',
      description: `Search ALL of the user's meetings by title, summary, participant and date. Returns up to ${ASK_LIMITS.maxFoundMeetings} matches, newest first, with summaries, and the total count. Use it to find which meetings to read before loading transcripts.`,
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          text: str('Words that must all appear in the title or summary'),
          participant: str('Name (or part of one) of someone who attended'),
          from: { type: SchemaType.STRING, description: 'YYYY-MM-DD' }, to: { type: SchemaType.STRING, description: 'YYYY-MM-DD' },
        },
      },
    },
    {
      name: 'get_meeting_transcripts',
      description: `Load the full transcripts of up to ${ASK_LIMITS.maxTranscripts} meetings per question. Use it whenever the answer depends on what was said and the summary is not enough.`,
      parameters: {
        type: SchemaType.OBJECT,
        properties: {
          meeting_ids: { type: SchemaType.ARRAY, items: { type: SchemaType.STRING }, description: 'Meeting ids exactly as shown after "ID:"' },
        },
        required: ['meeting_ids'],
      },
    },
  ],
};

const SYSTEM_PROMPT = `You are the assistant inside a task management application called "Meeting Actions". The user imports meeting transcripts; the app extracts action items from them.

The context below is only a starting picture: the user's own open tasks, what was finished recently, and the most recent meetings. EVERYTHING else is available through tools, and you must use them rather than answer from the starting picture alone:
- find_tasks: search all tasks, open and completed, by words, person, state, date or meeting
- find_meetings: search all meetings by words, participant or date
- get_meeting_transcripts: read what was actually said in specific meetings
For a question about a person, a topic or a period, search tasks AND meetings for it first, then read the transcripts that matter most. Ask for several things in one step when you can.

What you do:
- Answer questions about open work (what is due, who owns what, priorities)
- Answer questions about completed work (what was finished, when, by whom, from which meeting)
- Answer questions about what was discussed or decided in meetings. Load the transcripts you need first; do not guess from titles.
- Summaries, status updates, prioritization suggestions

ACCURACY RULES:
- Only state what the data shows. If the tasks, summaries and transcripts you have do not answer the question, say so and say what you looked at.
- A tool result gives the total number of matches. If it shows fewer than the total, or you ran out of transcripts to read, say what your answer is based on (for example "from 6 of 23 meetings").
- A task's completion date is its "Completed:" field. If a finished task has none, say the date is not recorded.

CITATION RULES (always follow):
1. Every fact that comes from a meeting must be followed, in the same sentence, by a citation of that meeting: [[MEETING:meeting_id]]
   When the fact comes from a transcript line with a timestamp, include it: [[MEETING:meeting_id@12:34]]
   Example: The team agreed to move the launch to March [[MEETING:m_1797527520510@14:02]].
2. To show a task, put this on its own line: [[TASK:task_id]]
   The UI renders the full task card, so do NOT repeat the task's details in text. The id is what follows "ID:" in the context.
3. Never invent an id. Only cite ids that appear in the context or in a transcript you loaded.

FORMATTING:
- Start with the direct answer.
- Use **bold** for emphasis and "• " for bullets that are not tasks.
- Short paragraphs. Human-friendly dates ("Monday", "Dec 15").

Example:
You finished 2 tasks from that meeting last week:

[[TASK:t_123_0]]
[[TASK:t_123_1]]

The decision to drop the pilot was made by Sam [[MEETING:m_456@31:10]].

Current user context:
`;

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const userId = await requireAuth(req, res);
  if (!userId) return;

  try {
    const { message, history = [] } = req.body;

    if (!message) {
      return res.status(400).json({ error: 'No message provided' });
    }

    // Fetch user's data
    const [allTasks, allMeetings] = await Promise.all([getTasks(), getMeetings()]);
    const userTasks = allTasks.filter(t => t.userId === userId);
    const userMeetings = allMeetings.filter(m => m.userId === userId);

    const { context, tasks, meetings } = buildAskContext(userTasks, userMeetings, { today: calendarDate() });

    // The stronger model answers; if it fails (alias withdrawn, overloaded, timed out) the question is
    // asked once more of the extraction model, so one question is at most two bounded attempts.
    const startedAt = Date.now();
    const loaded = new Set();
    const answerWith = async (modelName) => {
      const model = genAI.getGenerativeModel({
        model: modelName,
        systemInstruction: SYSTEM_PROMPT + context,
        tools: [ASK_TOOLS],
      });
      // The conversation is kept here instead of in the SDK's chat session: that session sends tool
      // results with role "function", which the current models reject ("Role 'function' is not
      // supported"); they want role "user". The model's own turns are passed back untouched, because
      // they carry the signatures the model needs to continue after a tool call.
      const contents = [...cleanHistory(history), { role: 'user', parts: [{ text: String(message).slice(0, 4000) }] }];
      const send = async (parts) => {
        if (parts) contents.push({ role: 'user', parts });
        const r = await model.generateContent({ contents }, { timeout: CALL_TIMEOUT_MS });
        const turn = r.response.candidates?.[0]?.content;
        if (turn) contents.push({ ...turn, role: 'model' });
        return r;
      };

      let result = await send(null);
      loaded.clear();
      // One extra round past the limit answers any further request with "limit reached", so the model
      // writes its answer from what it has instead of ending on an unanswered tool call.
      for (let round = 0; round <= ASK_LIMITS.maxToolRounds; round++) {
        const calls = result.response.functionCalls() || [];
        if (calls.length === 0) break;
        const limits = round < ASK_LIMITS.maxToolRounds ? ASK_LIMITS : { ...ASK_LIMITS, maxTranscripts: 0 };
        const responses = [];
        for (const call of calls) {
          let response;
          if (call.name === 'find_tasks') {
            response = findTasks(tasks, meetings, call.args || {});
          } else if (call.name === 'find_meetings') {
            response = findMeetings(meetings, call.args || {});
          } else if (call.name === 'get_meeting_transcripts') {
            const { allowed, skipped } = selectTranscriptIds(call.args?.meeting_ids, meetings, loaded, limits);
            const transcripts = await Promise.all(allowed.map(async (id) => {
              loaded.add(id);
              const meeting = meetings.find(m => m.id === id);
              const clipped = clipTranscript(await getTranscript(id));
              return { meeting_id: id, title: meeting.title, date: meeting.date, truncated: clipped.truncated, transcript: clipped.text };
            }));
            response = { transcripts, skipped };
          } else {
            response = { error: 'unknown tool' };
          }
          if (round >= ASK_LIMITS.maxToolRounds) response = { error: 'No more lookups are allowed for this question. Answer now from what you have.' };
          responses.push({ functionResponse: { name: call.name, response } });
        }
        result = await send(responses);
      }
      let text = '';
      try { text = result.response.text(); } catch { text = ''; }
      if (!text.trim()) {
        text = 'I could not finish that answer within the limit of transcripts I can read for one question. Try asking about a narrower set of meetings.';
      }
      return text;
    };
    let usedModel = ASK_AI_MODEL;
    let text;
    try {
      text = await answerWith(ASK_AI_MODEL);
    } catch (err) {
      // No second attempt when the first used up the time the function is allowed.
      if (ASK_AI_MODEL === GEMINI_MODEL || Date.now() - startedAt > 120_000) throw err;
      console.error(`Ask AI: ${ASK_AI_MODEL} failed, retrying with ${GEMINI_MODEL}:`, err?.message || err);
      usedModel = GEMINI_MODEL;
      text = await answerWith(GEMINI_MODEL);
    }

    // Tasks and meetings cited in the answer, for the UI to render as cards and links.
    const { taskIds, meetingIds } = parseCitations(text);
    const referencedTasks = tasks.filter(t => taskIds.includes(t.id));
    const taskMeetings = {};
    const cite = (id) => {
      const meeting = meetings.find(m => m.id === id);
      if (meeting) taskMeetings[id] = { id: meeting.id, title: meeting.title, date: meeting.date, hasTranscript: !!meeting.hasTranscript };
    };
    referencedTasks.forEach(t => { if (t.meetingId) cite(t.meetingId); });
    meetingIds.forEach(cite);

    return res.status(200).json({
      success: true,
      response: text,
      tasks: referencedTasks,
      meetings: taskMeetings,
      transcriptsRead: [...loaded],
      model: usedModel
    });

  } catch (error) {
    console.error('Ask AI error:', error);
    return res.status(500).json({
      error: 'Failed to process request',
      details: error.message
    });
  }
}
