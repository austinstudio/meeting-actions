// lib/features.js
// Central configuration for features and version tracking

// Current app version - use semantic versioning (major.minor)
// Major: significant new functionality or breaking changes (2.0, 3.0)
// Minor: small features and improvements (1.1, 1.2, 1.3)
export const APP_VERSION = 6.0;

// Whether to show the What's New modal to first-time users (serves as onboarding)
export const SHOW_TO_NEW_USERS = true;

// Feature list with version info
// Add new features at the top with the current APP_VERSION
export const FEATURES = [
  {
    version: 6.0,
    title: 'Ask AI Knows Your Whole History',
    description: 'Ask AI now sees completed and archived tasks, every meeting with its summary, and can read the full transcript of any meeting a question needs. Ask what you finished last week or what was decided in a meeting. Answers cite their source inline: click a meeting chip to open its transcript.',
    icon: 'Sparkles',
    releaseDate: '2026-12-21'
  },
  {
    version: 5.9,
    title: 'Task Drawer',
    description: 'Click any card to open it in a drawer beside the board. It opens on an Overview with the full task text, context and source meeting, and lets you change status, priority and due date in place. Click another card to swap it in, so you can read down a column. Editing, tags, subtasks, comments and activity are all still there, and Escape closes it.',
    icon: 'Sparkles',
    releaseDate: '2026-12-08'
  },
  {
    version: 5.8,
    title: 'Sort Your Meetings',
    description: 'New sort control next to "All Meetings" in the sidebar. Meetings now default to their actual meeting date (newest first) instead of the order they were added, and you can switch to oldest first, recently added, title, most tasks, or needs-triage first. Your choice is remembered.',
    icon: 'ArrowUpDown',
    releaseDate: '2026-09-04'
  },
  {
    version: 5.7,
    title: 'Live Auto-fix Status',
    description: 'Tasks now show a live overlay while their GitHub issue is being auto-implemented, and the kanban refreshes itself in the background. Watch a task slide into Done the moment the bot finishes — no manual refresh needed.',
    icon: 'Sparkles',
    releaseDate: '2026-05-30'
  },
  {
    version: 5.6,
    title: 'Auto-fix Status on the Kanban',
    description: 'Tasks linked to GitHub issues now show a status badge on the card — fixed, failed, needs info, or needs deps. Successful auto-fixes move the task to Done; failures land in your Failures column. The bot also leaves a real summary of what it changed on the issue, not just a generic “done” comment.',
    icon: 'Github',
    releaseDate: '2026-05-30'
  },
  {
    version: 5.5,
    title: 'AI Email Triage',
    description: 'New Follow-ups page uses AI to surface emails that need replies, explains why, and generates draft responses you can copy into Outlook. Works with the Outlook extractor to turn your inbox into a triage queue.',
    icon: 'Mail',
    releaseDate: '2026-04-16'
  },
  {
    version: 5.3,
    title: 'Daily Task Digest',
    description: 'Get a daily summary of your tasks delivered via push notification at 10am — including overdue items, high-priority tasks, follow-ups, and recent activity.',
    icon: 'Bell',
    releaseDate: '2026-03-25'
  },
  {
    version: 5.2,
    title: 'Email-to-Actions Import',
    description: 'Send emails directly to a dedicated address to automatically import them as meetings and action items — no manual upload needed.',
    icon: 'Mail',
    releaseDate: '2026-03-23'
  },
  {
    version: 5.1,
    title: 'Mobile Triage Mode',
    description: 'Quickly sort through unfiled tasks on your phone with a card-based triage view. Plus a cleaner mobile board with tab navigation.',
    icon: 'Smartphone',
    releaseDate: '2026-02-24'
  },
  {
    version: 5.0,
    title: 'Contact Relationship Manager',
    description: 'A dedicated contacts page that replaces the People Glossary. Track contact details, add structured notes, view change history, and see auto-linked meetings and tasks — all in one place.',
    icon: 'Users',
    releaseDate: '2026-02-19'
  },
  {
    version: 4.1,
    title: 'People Glossary',
    description: 'Add known contacts with phonetic aliases so the AI spells names correctly when processing transcripts.',
    icon: 'Users',
    releaseDate: '2026-02-17'
  },
  {
    version: 4.0,
    title: 'Smart AI Suggestions',
    description: 'A floating suggestions bar that analyzes your tasks and surfaces overdue reminders, priority picks, and follow-up nudges — powered by AI.',
    icon: 'Sparkles',
    releaseDate: '2026-02-08'
  },
  {
    version: 3.0,
    title: 'GitHub Integration',
    description: 'Create GitHub issues directly from tasks. Mark tasks as Enhancement or Bug, then link them to your repository with one click.',
    icon: 'Github',
    releaseDate: '2026-02-03'
  },
  {
    version: 2.1,
    title: 'AI Task Cards',
    description: 'AI responses now display tasks as interactive cards. Click any task to view or edit it directly.',
    icon: 'Bot',
    releaseDate: '2026-02-01'
  },
  {
    version: 2.0,
    title: 'AI Assistant',
    description: 'Ask questions about your tasks and meetings. Get summaries, find overdue items, and receive prioritization suggestions.',
    icon: 'Bot',
    releaseDate: '2026-02-01'
  },
  {
    version: 1.5,
    title: 'Release History',
    description: 'View all past features and updates from the user menu. See what\'s changed in each version.',
    icon: 'History',
    releaseDate: '2026-02-01'
  },
  {
    version: 1.4,
    title: 'Account Switching',
    description: 'Easily switch between Google accounts on the redesigned login page, now with dark mode support.',
    icon: 'Users',
    releaseDate: '2026-02-01'
  },
  {
    version: 1.3,
    title: 'Smart AI Extraction',
    description: 'Improved AI that handles multiple content types - meeting transcripts, emails, chat logs, and more.',
    icon: 'Sparkles',
    releaseDate: '2026-01-28'
  },
  {
    version: 1.2,
    title: 'Mobile Responsive',
    description: 'Full support for phone browsers with bottom sheet modals and touch-friendly navigation.',
    icon: 'Smartphone',
    releaseDate: '2026-01-25'
  },
  {
    version: 1.1,
    title: 'Import History',
    description: 'Quickly find and jump to any previously imported meeting with the new history modal.',
    icon: 'History',
    releaseDate: '2026-01-20'
  },
  {
    version: 1.0,
    title: 'Initial Release',
    description: 'AI-powered meeting transcript processing, Kanban board with drag-and-drop, task management with priorities and due dates, dark mode support, and file upload for PDFs and text files.',
    icon: 'Sparkles',
    releaseDate: '2026-01-15'
  }
];

// Get all features (for viewing full history)
export function getAllFeatures() {
  return FEATURES;
}

// Get features newer than the given version
export function getNewFeatures(lastSeenVersion) {
  if (lastSeenVersion === null || lastSeenVersion === undefined) {
    // First-time user - return all features if SHOW_TO_NEW_USERS is true
    return SHOW_TO_NEW_USERS ? FEATURES : [];
  }

  // Handle migration from old integer versioning (1, 2, 3, 4, 5) to semantic versioning (1.0, 1.1, etc.)
  // If lastSeenVersion is greater than APP_VERSION, it's from the old system - show features from 2.0+
  if (lastSeenVersion > APP_VERSION) {
    return FEATURES.filter(feature => feature.version >= 2.0);
  }

  return FEATURES.filter(feature => feature.version > lastSeenVersion);
}

// Check if there are new features since the given version
export function hasNewFeatures(lastSeenVersion) {
  return getNewFeatures(lastSeenVersion).length > 0;
}
