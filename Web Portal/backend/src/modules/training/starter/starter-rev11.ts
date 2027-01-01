import type { StarterLesson, StarterQuestion } from './starter-types';
import { right, single, wrong } from './starter-helpers';

/**
 * Revision 11 (23 Dec 2026): the lessons and quiz questions added for the new training videos — a guide for every
 * feature that had no lesson, and a quiz for each new module. starter-courses.ts puts them into their modules (the
 * guides before a module's quiz, the questions at the end of it). Every button, menu and page name here was copied
 * from the website's own words; the pictures came with revision 16. The Arabic is in starter-ar.ts.
 */

export const gettingStartedGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Your profile, language and look',
    minutes: 4,
    body: '<p>For every staff member: fill in your details and make the site look the way you like.</p>',
    steps: [
      {
        title: 'Open the profile guide',
        body: '<p>Click your picture at the top right and choose <strong>Complete your profile</strong>. It shows only while something is missing. The Dashboard has a card with the same name. The guide also opens by itself once, after your first sign-in.</p>',
        image: 'profile-menu.webp',
        alt: 'The account menu, open under your picture: Complete your profile with “1 of 5” at the top, then Your profile, Settings and the other choices.',
      },
      {
        title: 'Five short steps',
        body: '<p>The steps are <strong>Name</strong>, <strong>Designation</strong>, <strong>Mobile number</strong>, <strong>Photo</strong> and <strong>Birthday</strong>. Fill in a step and click <strong>Next</strong>; each step saves by itself. You can type your designation once. After that, only an administrator can change it.</p>',
        image: 'profile-steps.webp',
        alt: 'The profile guide at the Designation step, with “Site Engineer” typed in and the Next button.',
      },
      {
        title: 'Skip, stop or finish',
        body: '<p><strong>Skip this step</strong> leaves a step for another time. <strong>Later</strong> closes the guide at any moment. On the last step, click <strong>Finish</strong>. The guide never blocks anything: everything works while your profile is not complete.</p>',
        image: 'profile-finish.webp',
        alt: 'The last step of the profile guide, Birthday, with a day and month chosen and the Finish button.',
      },
      {
        title: 'The Language and Look buttons',
        body: '<p>At the top, before the bell, are two small buttons. <strong>Language</strong> offers <strong>English</strong> and <strong>العربية</strong>. <strong>Look</strong> offers <strong>Light</strong>, <strong>Dark</strong> and <strong>Auto (follow device)</strong>. Your choices are saved on your account, so they follow you to every device.</p>',
        image: 'profile-look-menu.webp',
        alt: 'The Look button at the top of the page, open: Light, Dark and Auto (follow device).',
      },
      {
        title: 'Look & language in Settings',
        body: '<p>In the account menu, click <strong>Settings</strong>, then <strong>Look &amp; language</strong>. <strong>Theme</strong> and <strong>Language</strong> are there. Under <strong>Layout</strong>, set <strong>Rows</strong> (<strong>Compact</strong>, <strong>Comfortable</strong>, <strong>Detailed</strong>), <strong>Side menu</strong> (<strong>Full</strong>, <strong>Icons only</strong>) and <strong>Column width</strong> (<strong>Narrow</strong>, <strong>Normal</strong>, <strong>Wide</strong>).</p>',
        image: 'profile-look-settings.webp',
        alt: 'Settings → Look & language: the theme, the language, and the layout choices for rows, side menu and column width.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'My Priorities Today and your Dashboard',
    minutes: 5,
    body: '<p>On the Dashboard, this list tells you what to do first, and why.</p>',
    steps: [
      {
        title: 'Read the groups',
        body: '<p><strong>My Priorities Today</strong> sorts your work into <strong>Today</strong>, <strong>Overdue</strong>, <strong>Approvals</strong>, <strong>Blocked</strong> and <strong>Upcoming</strong>. People who run projects also see <strong>Team</strong>.</p><p>Each group shows five rows; click <strong>Show more</strong> for the rest. The chips on top show the counts.</p>',
        image: 'priorities-groups.webp',
        alt: 'My Priorities Today with its groups Today, Overdue, Blocked and Upcoming, and a chip with a count for each group on top.',
      },
      {
        title: 'The reason on each row',
        body: '<p>A row says why it is there: how many days late, the due day, <strong>Blocks 1 task</strong>, or <strong>Blocked by</strong> another task.</p><p>An approval says who finished it. A team task may say <strong>No one assigned</strong>. Badges show <strong>High</strong> and <strong>Urgent</strong>.</p>',
        image: 'priorities-reasons.webp',
        alt: 'My Priorities Today for a project manager: tasks to approve with who finished them, a task 3 days late, one blocked by another task, and one with no one assigned.',
      },
      {
        title: 'Tick an item',
        body: '<p>Click the circle on a row to finish it. This completes a task, marks an action item done, or ticks a checklist item. A notice follows with <strong>Undo</strong>, in case you clicked the wrong row.</p>',
        image: 'priorities-tick.webp',
        alt: 'A task was just ticked in My Priorities Today: the notice “Completed NET-3.” offers Open and Undo.',
      },
      {
        title: 'Quick actions on a row',
        body: '<p>Click ⋯ on a row. <strong>Reschedule…</strong> offers <strong>Today</strong>, <strong>Tomorrow</strong>, <strong>Next week</strong> or <strong>Pick a date…</strong>. <strong>Assign…</strong> gives it to someone. <strong>Open</strong> shows the task.</p><p>Approval rows have an <strong>Approve</strong> button; <strong>Send back</strong> is under ⋯.</p>',
        image: 'priorities-actions.webp',
        alt: 'The ⋯ menu of a row in My Priorities Today, open: Reschedule…, Assign… and Open.',
      },
      {
        title: 'Move overdue work',
        body: '<p>In the <strong>Overdue</strong> group, click <strong>Move all to today</strong>, or <strong>Reschedule all…</strong> to pick another day. Confirm with <strong>Move to today</strong>. Only the items you may change move; the rest stay. You can undo it from the notice that follows.</p>',
        image: 'priorities-move.webp',
        alt: 'The question “Move 2 tasks to today?” over the list, with Cancel and Move to today.',
      },
      {
        title: 'Arrange your Dashboard',
        body: '<p>Click <strong>Customize dashboard</strong>. Drag a widget by its handle, or use the arrows, to move it. The eye hides or shows it. Choose <strong>Small</strong> or <strong>Wide</strong>. Click <strong>Done</strong> to save to your account. <strong>Reset to default</strong> goes back to the default.</p>',
        image: 'priorities-customize.webp',
        alt: 'The Dashboard being arranged: each widget with its handle, arrows, the eye, and Small or Wide, and the Done button.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Install the app and work offline',
    minutes: 5,
    body: '<p>Open the installed app once with internet, so it can make its copy.</p>',
    steps: [
      {
        title: 'Install on this device',
        body: '<p>Open the account menu and click <strong>Install App</strong>. Or wait for the small card <strong>Install MICO360 Tasks</strong> in the corner and click <strong>Install Now</strong>. Your browser’s install window or the steps open. <strong>Remind Me Later</strong> asks again another day; <strong>Dismiss</strong> stops the card.</p>',
        image: 'install-card.webp',
        alt: 'The small Install MICO360 Tasks card with Install Now, Remind Me Later and Dismiss.',
      },
      {
        title: 'On an iPhone or iPad',
        body: '<p>In Safari, open the account menu and tap <strong>Install App</strong>. A guide opens: tap <strong>Share</strong>, scroll down to <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>. Tap <strong>I’ve added it</strong>.</p><p>The app asks you to sign in once.</p>',
        image: 'install-iphone.webp',
        alt: 'The guide on an iPhone in three steps: tap Share, tap Add to Home Screen, tap Add; below are Close and I’ve added it.',
      },
      {
        title: 'Read with no internet',
        body: '<p>The installed app keeps a copy of your tasks, projects and meetings. With no internet you can still open My Tasks, the board, the calendar and Meetings. A browser tab does not work offline. If you don’t see this, ask your administrator.</p>',
        image: 'offline-read.webp',
        alt: 'My Tasks in the installed app with no internet: the tasks are there, and the top bar says Offline with the time of the last sync.',
      },
      {
        title: 'Change things offline',
        body: '<p>Offline, you can add or edit a task, move its status, tick checklist items, comment, and add meeting notes. Changes are sent when you are back online. Chat, MICO AI, Reports and the search page are marked <strong>Needs internet</strong>.</p>',
        image: 'offline-change.webp',
        alt: 'A comment written with no internet: it shows in the task, marked Waiting to send.',
      },
      {
        title: 'The Sync panel',
        body: '<p>Open the account menu and click <strong>Sync</strong>. The panel shows when you last synced, the button <strong>Sync now</strong>, and your changes under <strong>Waiting to send</strong>, <strong>Couldn’t send</strong> and <strong>Sent recently</strong>. On the Arabic site, the words inside this panel stay in English.</p>',
        image: 'offline-sync.webp',
        alt: 'The Sync panel: when it last synced, Sync now, one comment waiting to send and one sent recently.',
      },
      {
        title: 'Review a clash',
        body: '<p>If a colleague changed the same thing while you were offline, your change waits under <strong>Needs your review</strong>. You see your version and theirs. Choose <strong>Keep mine</strong> or <strong>Keep theirs</strong>. With several fields, choose one for each.</p>',
        image: 'offline-clash.webp',
        alt: 'The Sync panel with a change that needs your review: your priority High and theirs Low, with Keep mine and Keep theirs.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'See what happened: the Activity page',
    minutes: 4,
    body: '<p>One page to see what changed in your projects, and who changed it.</p>',
    steps: [
      {
        title: 'Open Activity',
        body: '<p>In the side menu, under <strong>Communication</strong>, click <strong>Activity</strong>. The page shows who did what across your tasks and projects. You see changes made by anyone, but only in the projects you can see.</p>',
        image: 'activity-open.webp',
        alt: 'The side menu with Activity chosen under Communication, and the Activity page with its period, filters and figures.',
      },
      {
        title: 'Choose the period',
        body: '<p>Under <strong>Period</strong>, choose <strong>Today</strong>, <strong>Last 7 days</strong>, <strong>Last 30 days</strong>, <strong>This month</strong> or <strong>Custom</strong>. The page opens on <strong>Last 7 days</strong>. For <strong>Custom</strong>, set the two dates and click <strong>Show these days</strong>. A custom period is at most one year.</p>',
        image: 'activity-period.webp',
        alt: 'The Period buttons with Custom chosen: the From and To dates and Show these days, above the filters.',
      },
      {
        title: 'Read the figures',
        body: '<p>The tiles count <strong>Changes</strong>, <strong>Tasks worked on</strong>, <strong>Created</strong>, <strong>Completed</strong>, <strong>Moved</strong>, <strong>Assigned</strong> and <strong>Overdue</strong>. Click a tile to filter by it.</p><p><strong>Hide trends and breakdowns</strong> closes the charts below; <strong>Show trends and breakdowns</strong> opens them again.</p>',
        image: 'activity-figures.webp',
        alt: 'The seven tiles of the Activity page, from Changes to Overdue, and below them the chart Changes each day.',
      },
      {
        title: 'Filter the changes',
        body: '<p>Type in <strong>Search a task, project or person</strong>, or use the lists <strong>All projects</strong>, <strong>Anyone</strong>, <strong>Every kind</strong>, <strong>Any status</strong> and <strong>All departments</strong>. Chips show the filters in use. <strong>Clear all</strong> removes them.</p>',
        image: 'activity-filters.webp',
        alt: 'The Activity filters in use: a project and Completed are chosen, each shown as a chip, with Clear all.',
      },
      {
        title: 'List, Tasks or Calendar',
        body: '<p><strong>List</strong> shows each change, newest first; <strong>Show older</strong> loads more. <strong>Tasks</strong> shows the tasks that changed in the period. <strong>Calendar</strong> shows a <strong>Month</strong> or a <strong>Week</strong>. The calendar has its own dates; the period is for the figures.</p>',
        image: 'activity-views.webp',
        alt: 'The Activity list for today, newest first: who did what to which task, with the List, Tasks and Calendar buttons above.',
      },
    ],
  },
];

export const gettingStartedQuiz: StarterQuestion[] = [
  single(
    'What happens if you do not finish the “Complete your profile” guide?',
    [
      right('Nothing is blocked; everything keeps working', 'Yes — you can finish it later from the account menu.'),
      wrong('You cannot open your tasks', 'The guide never blocks a page.'),
      wrong('Your account is switched off', 'Your account stays as it is.'),
      wrong('You are signed out', 'Closing the guide does not sign you out.'),
    ],
    'The profile guide never blocks anything; you can skip a step or close it and come back later.',
  ),
  single(
    'In My Priorities Today, what does “Move all to today” move?',
    [
      right('Only the overdue items you are allowed to change', 'Yes — the rest stay, and you can undo it.'),
      wrong('Every overdue task in the company', 'It works only on your own list.'),
      wrong('All your tasks, also those due next week', 'It moves overdue items only.'),
      wrong('Nothing — it only shows a list', 'After you confirm, the dates really change.'),
    ],
    'Only the overdue items you may change move to today; the others stay, and the notice lets you undo.',
  ),
  single(
    'You have no internet. Where can you keep working on your tasks?',
    [
      right('In the installed app', 'Yes — your changes are sent when you are back online.'),
      wrong('In any browser tab', 'A browser tab does not work offline.'),
      wrong('In Chat', 'Chat needs internet.'),
      wrong('On the search page', 'The search page needs internet.'),
    ],
    'Only the installed app works offline, and only while your administrator allows offline use.',
  ),
];

export const tasksFindGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Saved searches and Starred',
    minutes: 5,
    body: '<p>Keep a search you use often, and mark the projects and tasks you return to.</p>',
    steps: [
      {
        title: 'Search in plain words',
        body: '<p>In the top search box, click <strong>See all results</strong>. On the <strong>Search results</strong> page, type plain words such as “overdue tasks assigned to me”. <strong>Understood as:</strong> shows them as filter chips; click × on a chip to remove it.</p>',
        image: 'search-understood.webp',
        alt: 'The search “overdue tasks assigned to me”, understood as the chips Tasks, Overdue and Assigned to me, with the number of results of each type.',
      },
      {
        title: 'Narrow the results',
        body: '<p>Use the filters for project, status, person and dates. Turn on <strong>Only mine</strong> to see only your own items. Turn on <strong>Include archived projects</strong> to search archived projects too. <strong>Clear filters</strong> resets them.</p>',
        image: 'search-narrow.webp',
        alt: 'The search filters: one project, any status and Me, From and To dates, with Only mine turned on and Clear filters.',
      },
      {
        title: 'Keep a search',
        body: '<p>Click <strong>Save this search</strong>, type a name and click <strong>Save</strong>. A saved search is personal. It runs again each time you open it, so the results are always current. You can keep up to 50 saved searches.</p>',
        image: 'search-save.webp',
        alt: 'Saving a search on the Search results page: its name “My late tasks” is typed, with the Save button.',
      },
      {
        title: 'Pin and share',
        body: '<p>Open the card <strong>Saved searches</strong>. Click the pin on a row: the search appears in the side menu under <strong>Saved</strong>. You can pin up to 5.</p><p>The row’s manage button shares it with the team of a project you run. They cannot change it.</p>',
        image: 'search-pin.webp',
        alt: 'The Saved searches card: one search is pinned and its manage part is open, with its name, Share with a team and Delete.',
      },
      {
        title: 'Add a star',
        body: '<p>Click the star on a project card on the <strong>Projects</strong> page, or open a task and click <strong>Star</strong> in its header. It turns to <strong>Starred</strong>. Task cards and rows carry the star too. Click again to remove it. Only you see your stars.</p>',
        image: 'star-add.webp',
        alt: 'A project card on the Projects page with its star turned on.',
      },
      {
        title: 'Starred and Bookmarks',
        body: '<p>Click <strong>Starred</strong> in the side menu. It has two tabs, <strong>Projects</strong> and <strong>Tasks</strong>. On lists such as My Tasks, the <strong>Starred</strong> button shows only what you starred. <strong>Bookmarks</strong> are different: they keep tasks and comments, and can carry a note.</p>',
        image: 'star-page.webp',
        alt: 'The Starred page on its Tasks tab, with three starred tasks and the search box.',
      },
    ],
  },
];

export const tasksFindQuiz: StarterQuestion[] = [
  single(
    'How many saved searches can you pin to the side menu?',
    [
      right('Up to 5', 'Yes — unpin one first to pin another.'),
      wrong('Up to 50', '50 is how many you can keep, not pin.'),
      wrong('Only 1', 'You can pin more than one.'),
      wrong('As many as you like', 'There is a limit.'),
    ],
    'You can keep up to 50 saved searches and pin up to 5 of them under Saved in the side menu.',
  ),
];

export const tasksGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Checklists and sub-items',
    minutes: 4,
    body: '<p>For everyone who works on tasks. Anyone who can open a task can change its checklists.</p>',
    steps: [
      {
        title: 'Add another checklist',
        body: '<p>Open a task. Under <strong>Checklists</strong>, click <strong>+ Add checklist</strong>, type a title and click <strong>Add checklist</strong>. A task can hold several checklists.</p><p>To add an item, type in <strong>Add an item…</strong> and click <strong>Add item</strong>.</p>',
        image: 'checklist-add.webp',
        alt: 'A task’s Checklists: under the first list, the title “After hand-over” is typed for a new one, with Add checklist.',
      },
      {
        title: 'Add a sub-item',
        body: '<p>Click the ⋯ beside an item and choose <strong>Add sub-item</strong>.</p><p>Or, while you type a new item, press Tab to move it one level in, and Shift+Tab to move it out. The same ⋯ menu has <strong>Indent</strong> and <strong>Outdent</strong>.</p>',
        image: 'checklist-sub.webp',
        alt: 'The ⋯ menu of a checklist item, open, with Add sub-item first, then Assign…, Due date…, Duplicate and Indent.',
      },
      {
        title: 'Give an item to someone',
        body: '<p>In the item’s ⋯ menu, choose <strong>Assign…</strong>, type a name and pick a person. Only active members of the project can be chosen.</p><p>For a date, choose <strong>Due date…</strong>, pick a day and click <strong>Save</strong>.</p>',
        image: 'checklist-assign.webp',
        alt: 'Giving a checklist item to someone: “ma” is typed and four people of the project are offered.',
      },
      {
        title: 'The parent follows its sub-items',
        body: '<p>You cannot tick an item that has sub-items. It shows how many sub-items are still open, and it becomes done when all of them are done.</p><p>To open it again, reopen one of its sub-items.</p>',
        image: 'checklist-parent.webp',
        alt: 'An item with two sub-items: one is ticked, so the item shows 1/2 and is still open.',
      },
      {
        title: 'The checklist’s own menu',
        body: '<p>Click the ⋯ beside a checklist’s name for <strong>Rename</strong>, <strong>Duplicate</strong> and <strong>Delete</strong>. A list with sub-items also has <strong>Collapse all</strong> and <strong>Expand all</strong>.</p><p>Deleted by mistake? Click <strong>Undo</strong> straight away.</p>',
        image: 'checklist-menu.webp',
        alt: 'The ⋯ menu of a checklist, open: Rename, Duplicate, Collapse all, Expand all and Delete.',
      },
      {
        title: 'Items given to you',
        body: '<p>Open <strong>My Tasks</strong>. The card <strong>Checklist items for me</strong> lists the steps of other people’s tasks that were given to you. Tick them there, or open the task.</p>',
        image: 'checklist-mine.webp',
        alt: 'The card Checklist items for me on My Tasks, with two items, their task and their due dates.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Blockers, reminders and approvals',
    minutes: 5,
    body: '<p>Three ways to keep work moving: say what a task waits for, remind people, and ask for a check before a task counts as done.</p>',
    steps: [
      {
        title: 'Add a blocker',
        body: '<p>In the task, find <strong>Dependencies</strong>. Click the box <strong>Add a blocker — search by key or title…</strong> and pick the task that must finish first. It appears under <strong>Blocked by</strong>.</p><p>You need the internet for this.</p>',
        image: 'blocker-add.webp',
        alt: 'The Dependencies part of a task: “SDA-1” is typed in the box and the matching tasks are offered with their status.',
      },
      {
        title: 'It only warns',
        body: '<p>The task now shows a <strong>Waiting on</strong> badge. Nothing is locked: start it early and you can click <strong>Start anyway</strong>, which is noted in the task’s activity.</p><p>When the last earlier task is finished, the people assigned get the notice <strong>Ready to start</strong>.</p>',
        image: 'blocker-warn.webp',
        alt: 'The message “Earlier tasks aren’t finished yet” with the task it waits for, and the buttons Cancel and Start anyway.',
      },
      {
        title: 'Send a reminder now',
        body: '<p>Click the task’s ⋯ <strong>More actions</strong> and choose <strong>Send reminder…</strong>. Under <strong>Send by</strong>, tick <strong>Email</strong>, <strong>SMS</strong> or both. Under <strong>Remind</strong>, untick anyone to skip. Add a short note if you like, then click <strong>Send reminder</strong>.</p>',
        image: 'reminder-send.webp',
        alt: 'The Send reminder window: Email ticked, SMS not switched on for this site, one person to remind and a short note.',
      },
      {
        title: 'Who can remind',
        body: '<p>The task’s creator, the people assigned, its watchers, the people who run its project and administrators. It goes at once to the people assigned, even in their quiet hours.</p><p><strong>SMS</strong> can be switched off. If you don’t see this, ask your administrator.</p>',
        image: 'reminder-sent.webp',
        alt: 'After sending: “Reminder sent to 1 person”, with the person’s name and “Email sent”.',
      },
      {
        title: 'Ask for approval',
        body: '<p>In the task’s <strong>Approval</strong> section, switch on <strong>Needs approval</strong>. Anyone who can edit the task can switch it on. Only the people who run the project, or an administrator, can switch it off.</p><p>When finished, the task shows <strong>Waiting for approval</strong>.</p>',
        image: 'approval-ask.webp',
        alt: 'The Approval part of a task with Needs approval switched on, and the line that only the project’s managers can turn it off.',
      },
      {
        title: 'Approve or send back',
        body: '<p>Only the people who run the project decide. They find the task on <strong>My Tasks</strong> under <strong>To approve</strong>.</p><p><strong>Approve</strong> completes it. <strong>Send back</strong> needs a reason: the task returns to In progress and the reason is added as a comment.</p>',
        image: 'approval-decide.webp',
        alt: 'The To approve card on My Tasks: two finished tasks with who finished them, each with Approve and Send back.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Tidy up: copy, move, merge and archive',
    minutes: 5,
    body: '<p>The first four steps use the ⋯ menu at the top of an open task. The last two change many tasks together.</p>',
    steps: [
      {
        title: 'Copy a task',
        body: '<p>Open the task, click ⋯ <strong>More actions</strong> and choose <strong>Duplicate…</strong>. The New task form opens, filled in. Change what you need, keep or untick <strong>Copy files</strong>, and click <strong>Create task</strong>.</p><p>Comments and history are not copied.</p>',
        image: 'tidy-copy.webp',
        alt: 'The window “Duplicate of NET-3”: the form is filled in from the task, with its checklist and Copy files ticked.',
      },
      {
        title: 'Move it to another project',
        body: '<p>Choose <strong>Move to another project…</strong>. Pick the project and the <strong>Column</strong>, read <strong>What will change</strong>, then click <strong>Move task</strong>.</p><p>Administrators can move any task. Anyone else must manage both projects.</p>',
        image: 'tidy-move.webp',
        alt: 'The Move to another project window: the new project and column, a person to add to the team, and What will change.',
      },
      {
        title: 'Merge several tasks',
        body: '<p><strong>Merge with other tasks…</strong> joins 2 to 10 tasks into the main task — the one that stays. Only administrators and people who manage every project involved see it.</p><p>To undo, open the main task’s <strong>Merged from</strong> panel and click <strong>Undo this merge…</strong>.</p>',
        image: 'tidy-merge.webp',
        alt: 'The Merge tasks window: two tasks with the main one chosen, where they differ, and the button Merge 2 tasks.',
      },
      {
        title: 'Archive a task',
        body: '<p>Choose <strong>Archive</strong>. A message with <strong>Undo</strong> stays for 10 seconds. Administrators and the people who run the project can archive.</p><p>Later, open the project and click <strong>Archived tasks</strong>. There, <strong>Unarchive</strong> brings a task back.</p>',
        image: 'tidy-archive.webp',
        alt: 'The ⋯ More actions menu at the top of a finished task, with Archive as the last choice.',
      },
      {
        title: 'Select many tasks',
        body: '<p>On the <strong>Kanban Board</strong>, click <strong>Select</strong> and tick the cards. A bar shows how many are selected, with actions such as <strong>Status</strong>, <strong>Priority</strong>, <strong>Assign</strong> and <strong>Due date</strong>.</p><p>You can change up to 500 tasks at a time.</p>',
        image: 'tidy-select.webp',
        alt: 'The Kanban Board with Select on: two cards are ticked, and the bar below says “2 selected” with Status, Priority, Assign and Due date.',
      },
      {
        title: 'Apply, then undo',
        body: '<p>Click an action, choose the value and click <strong>Continue</strong>. Read how many tasks will change and which are skipped, then click <strong>Apply</strong>.</p><p>A summary appears with an <strong>Undo</strong> button that counts down 15 seconds.</p>',
        image: 'tidy-apply.webp',
        alt: 'The question “Set the priority of 3 tasks to High?”: 2 tasks will change, 1 is skipped, with Back, Cancel and Apply.',
      },
    ],
  },
];

export const tasksQuiz: StarterQuestion[] = [
  single(
    'A task is waiting on an earlier task that is not finished. What happens if you start it?',
    [
      right('You get a warning and can click “Start anyway”', 'Yes — it only warns, and the early start is noted in the task’s activity.'),
      wrong('The site refuses until the earlier task is done', 'Blockers never lock a task. They only warn.'),
      wrong('The blocker is removed', 'The blocker stays until someone removes it.'),
      wrong('The earlier task is marked as done', 'Starting one task never finishes another.'),
    ],
    'A blocker only warns: you can start anyway, and it is noted in the task’s activity.',
  ),
  single(
    'Who can switch “Needs approval” off on a task?',
    [
      right('The people who run the project, or an administrator', 'Yes — anyone who can edit the task can switch it on, but not off.'),
      wrong('Anyone who can edit the task', 'They can switch it on, but not off.'),
      wrong('Only the person who created the task', 'Creating the task does not give this right.'),
      wrong('Nobody: it stays on for good', 'It can be switched off by the people who run the project.'),
    ],
    'Anyone who can edit a task can ask for approval. Only the people who run the project, or an administrator, can take it off.',
  ),
];

export const templatesGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Start from a template',
    minutes: 4,
    body: '<p>A template saves you from typing the same project or task again and again.</p>',
    steps: [
      {
        title: 'The Templates page',
        body: '<p>In the side menu, open <strong>Templates</strong>. It has three tabs: <strong>Projects</strong>, <strong>Tasks</strong> and <strong>Inspection forms</strong>.</p><p>Everyone who is signed in can see and use the templates.</p>',
        image: 'templates-page.webp',
        alt: 'The Templates page with its three tabs Projects, Tasks and Inspection forms, and two project templates with Use template.',
      },
      {
        title: 'A project from a template',
        body: '<p>On the <strong>Projects</strong> tab, click <strong>Use template</strong> on a card. The New project form opens. Set the <strong>Start date</strong>: due dates count from this day. Fill in <strong>Who fills each role</strong>, check <strong>Tasks it will create</strong>, then click <strong>Create project</strong>.</p>',
        image: 'templates-use-project.webp',
        alt: 'The New project form started from a template: the start date, who fills each role, and the tasks it will create with their due dates.',
      },
      {
        title: 'A task from a template',
        body: '<p>On the <strong>Tasks</strong> tab, click <strong>Use template</strong>. The New task form opens, filled in. Change anything before you save.</p><p>You can also do this inside the New task form, under <strong>Start from a template</strong>.</p>',
        image: 'templates-use-task.webp',
        alt: 'The New task form filled in from the “Safety walk” template: title, description and checklist.',
      },
      {
        title: 'Save a project as a template',
        body: '<p>If you run a project, open it and click <strong>Save as template</strong>. Type the <strong>Template name</strong>, choose whether to <strong>Include task descriptions</strong>, and click <strong>Save template</strong>.</p><p>Due dates are kept as days from the project’s start.</p>',
        image: 'templates-save-project.webp',
        alt: 'The Save as template window of a project: the template’s name, what it saves, and Include task descriptions.',
      },
      {
        title: 'Save a task as a template',
        body: '<p>In the task’s ⋯ menu, choose <strong>Save as template…</strong>. Only the people who run the project see it.</p><p>It saves the title, description, priority and checklist. Its dates, people and project are not saved.</p>',
        image: 'templates-save-task.webp',
        alt: 'The Save task as template window: what is saved, who will see it, and the template’s name.',
      },
      {
        title: 'Who can change templates',
        body: '<p>Only administrators create a template from scratch, with <strong>New project template</strong> or <strong>New task template</strong>. A template can be edited or deleted by the person who made it, or by an administrator.</p><p>Deleting it does not change projects already made from it.</p>',
        image: 'templates-admin.webp',
        alt: 'The Templates page for an administrator: New project template, and a template’s ⋯ menu with Edit and Delete.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Do an inspection',
    minutes: 5,
    body: '<p>An inspection is a form you fill in on site, sign, and keep as a PDF report.</p>',
    steps: [
      {
        title: 'Start it from the project',
        body: '<p>Open the project and its <strong>Inspections</strong> tab. Click <strong>Start an inspection</strong>, choose the <strong>Form</strong>, add a place if you like, and click <strong>Start</strong>.</p><p>Anyone who can open the project can start one. You become its inspector.</p>',
        image: 'inspection-start.webp',
        alt: 'The Start an inspection window: a form is chosen and the place “Server room” is typed.',
      },
      {
        title: 'Answer each item',
        body: '<p>For each item, click <strong>Pass</strong>, <strong>Fail</strong> or <strong>N/A</strong>. Some items ask for a number: type it in <strong>Reading</strong>. A reading outside its limits fails.</p><p>Click <strong>+ Note</strong> to add a few words.</p>',
        image: 'inspection-answer.webp',
        alt: 'Three items of an inspection: one passed, one failed with a note, and a temperature reading outside its limits that fails.',
      },
      {
        title: 'Tasks for failed items',
        body: '<p>Failed items are listed together. Choose a person under <strong>Give new tasks to</strong> and create tasks for all failed items with one click.</p><p>Or click <strong>Make a follow-up task</strong> on one item.</p>',
        image: 'inspection-tasks.webp',
        alt: 'The Failed items part: a person is chosen under Give new tasks to, beside the button Create tasks for all failed items.',
      },
      {
        title: 'Sign and finish',
        body: '<p>Under <strong>Finish</strong>, click <strong>Sign and finish</strong>. Draw your signature with your finger or mouse, or type your name. Items you did not answer are listed first.</p><p>Only the inspector can sign. After this, the answers can’t be changed.</p>',
        image: 'inspection-sign.webp',
        alt: 'The Sign and finish window with a drawn signature and the signer’s name.',
      },
      {
        title: 'The report, and reopening',
        body: '<p>On a finished inspection, click <strong>Report (PDF)</strong> to download the report.</p><p>Something was wrong? The people who run the project can click <strong>Reopen</strong>. It takes the signatures off, so the answers can be changed and signed again.</p>',
        image: 'inspection-report.webp',
        alt: 'A finished inspection with its result, and the buttons Report (PDF) and Reopen at the top.',
      },
      {
        title: 'No signal, and scheduled checks',
        body: '<p>With no signal, keep working on an inspection you already opened on that device. It sends when you’re online again.</p><p>A scheduled check arrives as a task on its day. On the <strong>Inspections</strong> tab, under <strong>Due checks</strong>, click <strong>Start</strong>.</p>',
        image: 'inspection-due.webp',
        alt: 'The Due checks card on a project’s Inspections tab: a daily check due today, who does it, and Start.',
      },
    ],
  },
];

export const templatesQuiz: StarterQuestion[] = [
  single(
    'Who can create a template from scratch on the Templates page?',
    [
      right('Administrators only', 'Yes — others can save a project they run, or one of its tasks, as a template.'),
      wrong('Every signed-in person', 'Everyone can see and use templates, but not create them from scratch.'),
      wrong('Anyone assigned to a task', 'Being assigned to a task does not give this right.'),
      wrong('Nobody: templates are only saved from projects', 'Administrators can also create one from scratch.'),
    ],
    'Everyone can use templates. Only administrators create one from scratch; people who run a project can save it as a template.',
  ),
  single(
    'You save a task as a template. What is NOT saved?',
    [
      right('Its dates, people and project', 'Yes — you choose those each time you use the template.'),
      wrong('Its title', 'The title is saved.'),
      wrong('Its checklist', 'The checklist is saved.'),
      wrong('Its priority', 'The priority is saved.'),
    ],
    'A task template keeps the title, description, priority and checklist — not the dates, people or project.',
  ),
  single(
    'In a project template, how are the tasks’ due dates set when you create a project from it?',
    [
      right('They count from the start date you choose', 'Yes — the template keeps them as days from the project’s start.'),
      wrong('They are the same dates as in the old project', 'Old dates would already be past. They move with the new start date.'),
      wrong('All tasks are due today', 'Each task keeps its own distance from the start.'),
      wrong('Templates never have due dates', 'They do: as days from the project’s start.'),
    ],
    'Set the start date in the New project form: due dates count from that day.',
  ),
  single(
    'You are doing an inspection and your device loses its signal. What happens to your answers?',
    [
      right('They are saved on the device you use and sent when you’re back online', 'Yes — for an inspection you already opened on that device.'),
      wrong('They are lost', 'Nothing is lost: the device keeps them.'),
      wrong('The inspection is finished at once', 'It is finished only when the inspector signs.'),
      wrong('You must start a new inspection', 'Keep working on the same one.'),
    ],
    'With no signal, changes are saved on the device you use and sent when you’re back online.',
  ),
  single(
    'An inspection is signed and finished, but one answer is wrong. What can be done?',
    [
      right('The people who run the project click “Reopen”', 'Yes — it takes the signatures off, so it can be corrected and signed again.'),
      wrong('The inspector changes the answer in the finished inspection', 'After signing, the answers can’t be changed.'),
      wrong('Nothing: a signed inspection can never change', 'It can be reopened by the people who run the project.'),
      wrong('Anyone on the project edits the PDF report', 'The report is made from the answers. It is not edited by hand.'),
    ],
    'Signing locks the answers. Reopening, by the people who run the project, lets them be changed and signed again.',
  ),
];

export const projectsGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Timeline and Workload',
    minutes: 5,
    body: '<p>Two pages for every staff member: one shows projects along their dates, the other shows how many tasks each person has due each day.</p>',
    steps: [
      {
        title: 'Open the Timeline',
        body: '<p>In the side menu, under <strong>Projects</strong>, click <strong>Timeline</strong>. Each open project you can see is a bar along its dates. Completed and archived projects are not shown. The <strong>Busy weeks</strong> row shows the tasks due in all shown projects.</p>',
        image: 'timeline-page.webp',
        alt: 'The Timeline: the Busy weeks row, then four projects as bars along their dates, with diamonds for milestones.',
      },
      {
        title: 'Choose the span',
        body: '<p>Choose <strong>Month</strong>, <strong>Quarter</strong> or <strong>Half year</strong>. The page opens on <strong>Quarter</strong>. Click the two arrows to see earlier or later dates. <strong>Today</strong> brings you back.</p>',
        image: 'timeline-span.webp',
        alt: 'The buttons Month, Quarter and Half year, with Quarter chosen, and Today between two arrows.',
      },
      {
        title: 'Summary cards and bars',
        body: '<p>The <strong>Summary</strong> cards count <strong>Open projects</strong>, <strong>Late · target passed</strong>, <strong>At risk</strong>, <strong>Milestones in 30 days</strong> and <strong>Meetings this week</strong>. Click a bar to see its details, with the links <strong>Open project</strong> and <strong>Open board</strong>.</p>',
        image: 'timeline-bar.webp',
        alt: 'The Summary cards above the bars, and the details of one bar with the links Open project and Open board.',
      },
      {
        title: 'Open Workload',
        body: '<p>Under <strong>Projects</strong>, click <strong>Workload</strong>. There is one row per person and one column per day. Each cell is the number of open tasks due that day. Click the two arrows to see another week.</p>',
        image: 'workload-page.webp',
        alt: 'The Workload page: one row per person, one column per day, with the number of tasks due in each cell.',
      },
      {
        title: 'Whose rows you see',
        body: '<p>You see your own row. If you run a project, you also see the people on the projects you manage, and only those projects’ tasks. An administrator sees everyone.</p>',
        image: 'workload-own-row.webp',
        alt: 'The Workload page of a staff member, who sees only their own row.',
      },
      {
        title: 'The daily limit',
        body: '<p>The <strong>Daily limit</strong> is set by an administrator and is the same for everyone. A red “!” on a number means <strong>! over the limit</strong>: too many tasks are due that day. Click a number to see the tasks. Nothing changes until you click.</p>',
        image: 'workload-limit.webp',
        alt: 'A day with 7 tasks and a red mark, above the Daily limit of 5, with the list of its tasks open.',
      },
      {
        title: 'Save the page as a PDF',
        body: '<p>Click <strong>Download PDF</strong> at the top of the Timeline to keep or print what you see. Workload, the Kanban Board, the Calendar and Projects have the same button.</p>',
        image: 'timeline-pdf.webp',
        alt: 'The top of the Timeline with the Download PDF button.',
      },
    ],
  },
];

export const projectsQuiz: StarterQuestion[] = [
  single(
    'Which projects are never shown on the Timeline?',
    [
      right('Completed and archived projects', 'Yes — the Timeline shows open projects only.'),
      wrong('Late projects', 'Late projects are shown and counted in a Summary card.'),
      wrong('Projects at risk', 'Projects at risk are shown and counted in a Summary card.'),
      wrong('Projects with no meeting this week', 'Meetings do not decide which projects are shown.'),
    ],
    'The Timeline shows the open projects you can see; completed and archived projects are left out.',
  ),
  single(
    'You are an employee and you run no project. Whose rows do you see on Workload?',
    [
      right('Only your own row', 'Yes — you see your own tasks.'),
      wrong('Everyone in the company', 'Only an administrator sees everyone.'),
      wrong('Everyone on your projects', 'Only the person who runs a project sees its team.'),
      wrong('Nobody: the page is for administrators', 'Everyone can open Workload.'),
    ],
    'Everyone can open Workload, but only people who run a project and administrators see other people’s rows.',
  ),
];

export const calendarGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Events, planned time and other calendars',
    minutes: 5,
    body: '<p>More things the Calendar can do for you, beyond showing tasks and meetings.</p>',
    steps: [
      {
        title: 'Add an event',
        body: '<p>Administrators, Managers and people who run a project see <strong>New event</strong> on the Calendar. Fill in <strong>Title</strong>, <strong>Type</strong>, <strong>For</strong> and the dates, then click <strong>Add event</strong>. Everyone in that project or company sees it. Events send no reminders or invitations.</p>',
        image: 'calendar-event.webp',
        alt: 'The New event form with Title, Type, For, the dates and the button Add event.',
      },
      {
        title: 'Plan time on the Calendar',
        body: '<p>Click a day, then <strong>Plan time</strong> on a task. Choose <strong>Day</strong>, <strong>Start</strong> and <strong>Length</strong>, then click <strong>Plan time</strong> again. This is time to work on the task. The task’s dates stay as they are.</p>',
        image: 'calendar-plan-time.webp',
        alt: 'The Plan time box for a task, with Day, Start and Length.',
      },
      {
        title: 'Plan time from a task',
        body: '<p>Open the task and find the <strong>Planned time</strong> section. Click <strong>Plan time</strong>. You plan time for yourself when the task is assigned to you. The task’s creator and the person who runs the project can plan time for any assignee.</p>',
        image: 'tasks-planned-time.webp',
        alt: 'The Planned time section of a task, with one hour planned on Thursday and the button Plan time.',
      },
      {
        title: 'Set your own reminder',
        body: '<p>Click the bell <strong>Remind me</strong> on a task in the Calendar, or open the task’s <strong>Reminders</strong> section. Choose a time before the date, or <strong>At a date and time</strong>, then click <strong>Add reminder</strong>. The reminder is for you.</p>',
        image: 'tasks-reminders.webp',
        alt: 'The Reminders section of a task, with the choices under Remind me and the button Add reminder.',
      },
      {
        title: 'Move a repeating task',
        body: '<p>Move a repeating task to another day and the site asks <strong>Which occurrences?</strong> Choose <strong>This occurrence</strong> to move only this copy, or <strong>This and future occurrences</strong> to move the schedule from here on. Then click <strong>Move</strong>.</p>',
        image: 'calendar-repeat-move.webp',
        alt: 'The question Which occurrences? with This occurrence chosen, and the button Move.',
      },
      {
        title: 'Add your other calendars',
        body: '<p>Open <strong>Settings</strong>, <strong>Calendar &amp; time</strong>, <strong>Your other calendars</strong>. Click <strong>Add a calendar</strong>, fill in <strong>Name</strong> and <strong>Private iCal address</strong>, click <strong>Test</strong>, then <strong>Add calendar</strong>. Only you see these events. You can add up to 3.</p>',
        image: 'settings-other-calendars.webp',
        alt: 'The card Your other calendars in Settings, with the form for adding a calendar.',
      },
    ],
  },
];

export const calendarQuiz: StarterQuestion[] = [
  single(
    'You plan time for a task. What happens to the task’s dates?',
    [
      right('They stay as they are', 'Yes — planned time is only time to work on the task.'),
      wrong('The due date moves to the planned day', 'Planning time does not move the due date.'),
      wrong('The start date changes to the planned day', 'Planning time does not change the start date.'),
      wrong('The task starts to repeat', 'Planning time does not make a task repeat.'),
    ],
    'Planned time is time to work on a task; its dates stay as they are.',
  ),
  single(
    'Who sees the events from the calendars you add under “Your other calendars”?',
    [
      right('Only you', 'Yes — not your team and not MICO AI.'),
      wrong('Your team', 'Your team does not see them.'),
      wrong('Everyone in your company', 'That is a company event, added with New event.'),
      wrong('The managers of your projects', 'Managers do not see them either.'),
    ],
    'Events from your other calendars are private to you. You can add up to 3 calendars.',
  ),
];

export const micoAiGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'AI helpers around the site',
    minutes: 5,
    body: '<p>Small AI helpers sit on several pages. An administrator can switch them off. If you don’t see this, ask your administrator.</p>',
    steps: [
      {
        title: 'Your day',
        body: '<p>On the <strong>Dashboard</strong>, the card <strong>Your day</strong> shows <strong>Late</strong>, <strong>Due today</strong>, <strong>Blocked</strong> and <strong>Today’s meetings</strong>. A short sentence written by AI sums it up. After ten minutes you can click <strong>Write again</strong> for a new one.</p>',
        image: 'ai-your-day.webp',
        alt: 'The card Your day: a sentence written by AI, then the late, due today and blocked tasks and today’s meetings.',
      },
      {
        title: 'Catch up on a task',
        body: '<p>Open a task and click <strong>Catch me up</strong>. You get three short parts: <strong>Where we are</strong>, <strong>What’s next</strong> and <strong>Watch out</strong>. It is a summary to read. The task stays as it is.</p>',
        image: 'ai-catch-up.webp',
        alt: 'The summary of a task in three parts: Where we are, What’s next and Watch out.',
      },
      {
        title: 'Ask MICO AI about a task',
        body: '<p>On a task, a project or a meeting, click <strong>Ask MICO AI</strong>. A new chat opens that already knows which one you mean. Click a ready question or type your own.</p>',
        image: 'ai-ask-about.webp',
        alt: 'A new MICO AI chat about one task, with four ready questions and the task’s name above the box.',
      },
      {
        title: 'Get a suggested reply',
        body: '<p>In a comment’s reply box, click <strong>Suggest a reply</strong>. AI fills the box. Check and edit the words, then click <strong>Send reply</strong> yourself. Nothing is sent until you do.</p>',
        image: 'ai-reply.webp',
        alt: 'A reply written by AI in the reply box under a comment, with the button Send reply.',
      },
      {
        title: 'Read an attached file',
        body: '<p>On an attached PDF or photo, click <strong>Read this file</strong>. <strong>Found in this file</strong> shows facts such as the amount, date and invoice number. Check them. If your project has matching task fields, tick the ones to fill.</p>',
        image: 'ai-read-file.webp',
        alt: 'The facts found in an attached invoice: amount, invoice number, PO number, dates, sender and receiver.',
      },
      {
        title: 'Several tasks at once',
        body: '<p>In the New task form, click <strong>Several tasks from an email, chat or photo…</strong> Paste the message or add a photo, then click <strong>Find tasks</strong>. Tick the tasks to create and change anything first. Nothing is saved until you create them.</p>',
        image: 'ai-several-tasks.webp',
        alt: 'Two tasks found in a message, each with a tick box, title, project, date and people, and the button Create 2 tasks.',
      },
      {
        title: 'Suggested checklist steps',
        body: '<p>In a task’s <strong>Checklists</strong>, click <strong>Suggest steps</strong>. AI lists steps and you choose which to add. Only those are added. It is the same for every helper: nothing is saved until you confirm.</p>',
        image: 'ai-steps.webp',
        alt: 'Five checklist steps suggested by AI, each with a tick box, and the button Add 5 steps.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Ask MICO AI about the rules',
    minutes: 4,
    body: '<p>MICO AI can explain the site’s rules to you, and you can keep its answers as files.</p>',
    steps: [
      {
        title: 'Ask why, or who can',
        body: '<p>In <strong>MICO AI</strong>, ask about a rule in your own words. You can ask why you can or can’t do something, and who can. For example: “Why can’t I delete this task?” or “Who can delete a task?”</p>',
        image: 'mico-ai-rule-why.webp',
        alt: 'A question about why a task can’t be deleted, with the answer and a table of what the person can do.',
      },
      {
        title: 'Answers for your level',
        body: '<p>MICO AI answers from the site’s rule guide. It does not guess. You get the rules for your own level only. If a rule is above your level, MICO AI tells you who manages it, and nothing more.</p>',
        image: 'mico-ai-rule-level.webp',
        alt: 'A rule question above the person’s level: MICO AI only says who manages it.',
      },
      {
        title: 'English or Arabic',
        body: '<p>The answer comes in the language you chose for the website, English or Arabic. If you write in the other language, MICO AI answers in that one. A rule answer only explains. It changes nothing on the site.</p>',
        image: 'mico-ai-rule-arabic.webp',
        alt: 'A question and its answer in Arabic about who can delete a task.',
      },
      {
        title: 'Download a table',
        body: '<p>When an answer has a table, the button <strong>Excel</strong> appears under the table once the answer is finished. Click it to download the table as an Excel file.</p>',
        image: 'mico-ai-table.webp',
        alt: 'A table of overdue tasks in an answer, with the button Excel below it.',
      },
      {
        title: 'Download a PDF report',
        body: '<p>Under a finished answer, click <strong>PDF report</strong>. The file holds the answer’s words, every table and its sources.</p>',
        image: 'mico-ai-pdf.webp',
        alt: 'The sources of an answer and the button PDF report below them.',
      },
    ],
  },
];

export const micoAiQuiz: StarterQuestion[] = [
  single(
    'AI suggested a reply to a comment. When is it sent?',
    [
      right('Only when you click Send reply yourself', 'Yes — check and edit it first.'),
      wrong('At once, when AI finishes writing', 'AI only fills the box. It sends nothing.'),
      wrong('After an administrator approves it', 'No approval is needed. You send it.'),
      wrong('When you close the task', 'Closing the task sends nothing.'),
    ],
    'With every AI helper, nothing is saved or sent until you confirm.',
  ),
  single(
    'You ask MICO AI about a rule that is above your level. What does it do?',
    [
      right('It tells you who manages the rule, and nothing more', 'Yes — you can then ask that person.'),
      wrong('It explains the whole rule', 'You get the rules for your own level only.'),
      wrong('It guesses an answer', 'MICO AI answers from the rule guide. It does not guess.'),
      wrong('It changes your access', 'A rule answer changes nothing.'),
    ],
    'Rule answers are for your own level; for a rule above it, MICO AI names who manages it.',
  ),
];

export const peopleGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Departments and My performance',
    minutes: 5,
    body: '<p>Two pages under <strong>People</strong> in the side menu: who works where, and how your own work is going.</p>',
    steps: [
      {
        title: 'Open Departments',
        body: '<p>In the side menu, under <strong>People</strong>, click <strong>Departments</strong>. Type in <strong>Find a department…</strong> to search. Each card shows the name, its company or <strong>Shared by every company</strong>, the number of people and projects, and the heads.</p>',
        image: 'people-departments.webp',
        alt: 'The Departments page: a search box and a card for each department with its people, projects and heads.',
      },
      {
        title: 'A department’s page',
        body: '<p>Click a name. You see four figures: <strong>People</strong>, <strong>Projects</strong>, <strong>Open tasks</strong> and <strong>Overdue</strong>, then the heads, people and projects. Only people and projects you can already see are listed. A head is shown only: it gives no extra access.</p>',
        image: 'people-department.webp',
        alt: 'A department’s page with its four figures, the head, the people and the projects.',
      },
      {
        title: 'Filter by department',
        body: '<p>Other pages, such as the Dashboard, Projects, Kanban Board, Calendar and Workload, have a button <strong>All departments</strong>. Click it and choose a department to see only its work. <strong>Show all departments</strong> brings everything back.</p>',
        image: 'people-department-filter.webp',
        alt: 'The department filter open, with Engineering ticked and the button Show all departments.',
      },
      {
        title: 'Open My performance',
        body: '<p>Under <strong>People</strong>, click <strong>My performance</strong>. Eight tiles show your KPIs: <strong>Tasks completed</strong>, <strong>On-time completion</strong>, <strong>Average days late</strong>, <strong>Overdue now</strong>, <strong>Workload</strong>, <strong>Approval turnaround</strong>, <strong>Update responsiveness</strong> and <strong>Action items closed</strong>.</p>',
        image: 'people-performance.webp',
        alt: 'The eight KPI tiles of My performance.',
      },
      {
        title: 'Lights and period',
        body: '<p>Each tile has a light, always with a word: <strong>On target</strong>, <strong>Close</strong>, <strong>Off target</strong>, <strong>No target</strong> or <strong>No data yet</strong>. Choose the <strong>Period</strong>: <strong>Week</strong>, <strong>Month</strong>, <strong>Quarter</strong> or <strong>Custom</strong>. Click a tile to see the tasks behind it.</p>',
        image: 'people-performance-tile.webp',
        alt: 'Four KPI tiles with their lights, and the buttons Week, Month, Quarter and Custom above them.',
      },
      {
        title: 'Who sees your page',
        body: '<p>Only you, the managers of your projects and administrators see your KPIs. A manager sees your tasks in the projects they run only. Other colleagues cannot open your page.</p>',
        image: 'people-performance-who.webp',
        alt: 'The top of My performance, where a line says who can see the page.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Birthdays and appreciations',
    minutes: 5,
    body: '<p>Share your birthday if you wish, and thank a colleague for good work.</p>',
    steps: [
      {
        title: 'Add your birthday',
        body: '<p>Open <strong>Settings</strong>, <strong>Profile</strong>, <strong>Birthday</strong>. Choose <strong>Day</strong> and <strong>Month</strong>. They are saved by themselves. <strong>Year (optional)</strong> may stay empty: only you and administrators see the year. If you type a year, click <strong>Save birthday</strong>.</p>',
        image: 'people-birthday.webp',
        alt: 'The Birthday card in Settings with a day and a month chosen and the year left empty.',
      },
      {
        title: 'Tell colleagues, or not',
        body: '<p>The switch <strong>Let colleagues know about my birthday</strong> is on at first. On: colleagues get a short notice on the day. Off: only you get a greeting. Your manager, department and project teams are told. Your company may choose to tell everyone.</p>',
        image: 'people-birthday-tell.webp',
        alt: 'The switch Let colleagues know about my birthday, turned on.',
      },
      {
        title: 'Birthdays today',
        body: '<p>On a birthday, the Dashboard card <strong>Birthdays today</strong> lists the names. Click <strong>See today’s birthdays</strong> to open the page <strong>Today’s birthdays</strong>. The link only opens the page: it sends nothing. Only colleagues who share their birthday are listed.</p>',
        image: 'people-birthdays-card.webp',
        alt: 'The Dashboard card Birthdays today with one name and the link See today’s birthdays.',
      },
      {
        title: 'Thank a colleague',
        body: '<p>Click your picture at the top, then <strong>Give appreciation</strong>. Under <strong>Colleagues</strong>, tick up to five people. Under <strong>Start from</strong>, choose a blank appreciation or a template. Fill in <strong>Title</strong> and <strong>Message</strong>.</p>',
        image: 'people-appreciate.webp',
        alt: 'The appreciation form with one colleague ticked, a template, a title and a message.',
      },
      {
        title: 'Preview and send',
        body: '<p>Check the <strong>Preview</strong>, then click <strong>Send appreciation</strong>. It goes straight to your colleague, with no approval. You can send up to 5 in 7 days, and one a day to the same colleague.</p>',
        image: 'people-appreciate-send.webp',
        alt: 'The preview of an appreciation, with the button Send appreciation below it.',
      },
      {
        title: 'What your colleague sees',
        body: '<p>For the rest of that day your colleague has a gold star on their picture, a ribbon reading <strong>Appreciated today</strong>, and confetti. Only they see these. The thank-yous you receive are in <strong>My appreciations</strong>, in the account menu.</p>',
        image: 'people-appreciated.webp',
        alt: 'The Dashboard of the thanked colleague: the ribbon Appreciated today, a star on their picture and the thank-you card.',
      },
    ],
  },
];

export const peopleQuiz: StarterQuestion[] = [
  single(
    'What extra access does a department head get?',
    [
      right('None: a head is shown only', 'Yes — being a head gives no extra access.'),
      wrong('They can see every task in the department', 'A head sees only what they could already see.'),
      wrong('They can delete the department', 'Administrators and Managers manage departments.'),
      wrong('They can open everyone’s performance', 'Performance is for the person, the managers of their projects and administrators.'),
    ],
    'A head is shown on the department only; it gives no extra access.',
  ),
  single(
    'Who can see your My performance page?',
    [
      right('You, the managers of your projects and administrators', 'Yes — nobody else.'),
      wrong('Everyone in your company', 'Other colleagues cannot open your page.'),
      wrong('Everyone in your department', 'Being in the same department is not enough.'),
      wrong('Only you', 'The managers of your projects and administrators see it too.'),
    ],
    'Your KPIs are open to you, the managers of your projects and administrators only.',
  ),
  single(
    'On My performance, how do you see the tasks behind a KPI?',
    [
      right('Click the tile', 'Yes — the tile opens the list.'),
      wrong('Ask an administrator for a report', 'You can see them yourself on the page.'),
      wrong('Open the Departments page', 'Departments shows people and projects, not your KPI tasks.'),
      wrong('Change the Period to Custom', 'The Period changes the dates counted, not what a tile opens.'),
    ],
    'Click a tile on My performance to see the tasks behind it.',
  ),
  single(
    'You add your birthday with the year. Who sees the year?',
    [
      right('Only you and administrators', 'Yes — colleagues see the day and month.'),
      wrong('All your colleagues', 'Colleagues see the day and month only.'),
      wrong('Your department', 'Your department sees the day and month only.'),
      wrong('Nobody, not even you', 'You and administrators can see it.'),
    ],
    'The year is optional, and only you and administrators see it.',
  ),
  single(
    'How many appreciations can you send to colleagues?',
    [
      right('Up to 5 in 7 days, and one a day to the same colleague', 'Yes — and each one goes at once, with no approval.'),
      wrong('As many as you like', 'There is a limit: 5 in 7 days.'),
      wrong('One a month', 'The limit is 5 in 7 days.'),
      wrong('None until a manager approves', 'No approval is needed.'),
    ],
    'You can send up to 5 appreciations in any 7 days, one a day to the same colleague, with no approval.',
  ),
];

export const runningGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Run your project',
    minutes: 5,
    body: '<p>For the people who run a project, company Managers and administrators.</p>',
    steps: [
      {
        title: 'Who runs a project',
        body: '<p>A project is run by its owner, its project manager and any team member made a manager. A company Manager runs every project of their companies. Administrators run all projects. The owner and the project manager are named under the project’s title.</p>',
        image: 'projects-who-runs.webp',
        alt: 'The top of a project, with its owner and project manager named under the title.',
      },
      {
        title: 'Buttons only you see',
        body: '<p>People who run the project see <strong>Share with client</strong>, <strong>Save as template</strong>, <strong>Import tasks</strong>, <strong>Deleted tasks</strong> and <strong>Edit project</strong> at the top. Everyone on the project sees <strong>Ask MICO AI</strong>, <strong>Download PDF</strong> and <strong>Archived tasks</strong>.</p>',
        image: 'projects-buttons.webp',
        alt: 'The buttons at the top of a project, as the people who run it see them.',
      },
      {
        title: 'Download the project as a PDF',
        body: '<p>Click <strong>Download PDF</strong> at the top of the project. The file holds the project’s details, every task in full, the meetings, inspections and KPIs. It holds only what you can see on the site.</p>',
        image: 'projects-pdf.webp',
        alt: 'The top of a project with the button Download PDF.',
      },
      {
        title: 'Change the project’s details',
        body: '<p>Click <strong>Edit project</strong>. You can change the name, <strong>Status</strong>, <strong>Priority</strong>, <strong>Owner</strong>, client, description and task settings, but not the <strong>Code</strong>. Click <strong>Save changes</strong>. The <strong>Overview</strong> tab also lets you change the owner.</p>',
        image: 'projects-edit.webp',
        alt: 'The Edit project form with the name, status, priority, owner and task settings.',
      },
      {
        title: 'Add people and managers',
        body: '<p>Open the <strong>Team</strong> tab. Under <strong>Add a member</strong>, pick a person from <strong>Select a teammate…</strong> and click <strong>Add</strong>. On a person’s row, click <strong>Make manager</strong>: the row shows a <strong>Manager</strong> badge. <strong>Make member</strong> reverses it.</p>',
        image: 'projects-add-people.webp',
        alt: 'The Team tab: people with the button Make manager, and a new person picked under Add a member.',
      },
      {
        title: 'Remove someone',
        body: '<p>Click the × on the person’s row. The row asks <strong>Remove?</strong> Click <strong>Yes, remove</strong>, or <strong>Keep</strong> to change nothing. A removed person who loses access to the project is also taken off its tasks and stops watching them.</p>',
        image: 'projects-remove-person.webp',
        alt: 'A person’s row that asks Remove? with Yes, remove and Keep.',
      },
      {
        title: 'Where the columns are',
        body: '<p>On the project’s board, click <strong>Manage columns</strong>. Only the people who run the project and administrators see it, and not on an archived or completed project. The lesson “Change the columns” shows how to use it.</p>',
        image: 'projects-manage-columns.webp',
        alt: 'The button Manage columns at the top of a project’s board.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Share with a client and clean up',
    minutes: 5,
    body: '<p>For the people who run a project. Sharing needs email to be set up on the server.</p>',
    steps: [
      {
        title: 'Share the project',
        body: '<p>At the top of the project, click <strong>Share with client</strong>. Type the <strong>Client’s name</strong> and <strong>Email address</strong>, then click <strong>Share</strong>. The client gets an invitation by email. An archived project cannot be shared.</p>',
        image: 'projects-share.webp',
        alt: 'The Share with client window with the client’s name and email address filled in.',
      },
      {
        title: 'What the client sees',
        body: '<p>The client gets a private, read-only page. The link opens only with a code emailed to them. They see progress, the timeline and what is marked <strong>Show to client</strong>. They never see the team, comments, files, task descriptions or meeting notes.</p>',
        image: 'projects-client-page.webp',
        alt: 'The client’s page of a shared project: progress, timeline and milestones.',
      },
      {
        title: 'Resend or remove access',
        body: '<p>The same window lists the people under <strong>Clients</strong>. <strong>Resend</strong> emails a new link, and the old link stops working. To end access, click <strong>Remove</strong>, then <strong>Remove access</strong>. Every device of that client is signed out at once.</p>',
        image: 'projects-share-clients.webp',
        alt: 'A client in the Clients list, with the buttons Resend and Remove.',
      },
      {
        title: 'Archive and unarchive tasks',
        body: '<p>In a task’s ⋯ menu, <strong>Archive</strong> hides it from the boards and lists. Only administrators and the people who run the project can do this. <strong>Archived tasks</strong> at the top of the project lists them, read-only. <strong>Unarchive</strong> brings one back.</p>',
        image: 'tasks-archived.webp',
        alt: 'The Archived tasks page with two tasks, each with the button Unarchive.',
      },
      {
        title: 'Bring back a deleted task',
        body: '<p>Click <strong>Deleted tasks</strong> at the top of the project, or <strong>Recycle Bin</strong> in the account menu. Deleted tasks are kept 60 days, then erased. <strong>Restore</strong> brings a task back with everything it had. <strong>Delete forever</strong> is for administrators only.</p>',
        image: 'tasks-deleted.webp',
        alt: 'Two deleted tasks with the days left and the button Restore.',
      },
      {
        title: 'Who may delete a task',
        body: '<p>People who run the project and administrators can delete a task they created, or one assigned to them alone. On other tasks <strong>Delete task</strong> is greyed, with the reason. Nobody else sees it. Only its creator can delete a whole series.</p>',
        image: 'tasks-delete-greyed.webp',
        alt: 'The greyed Delete task button, with the reason written beside it.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'The Management page',
    minutes: 5,
    body: '<p>For administrators, company Managers and anyone who runs at least one project.</p>',
    steps: [
      {
        title: 'Open Management',
        body: '<p>In the side menu, under <strong>Manage</strong>, click <strong>Management</strong>. Some people find it inside <strong>Reporting</strong>. Administrators: <strong>Admin</strong>, <strong>Reporting</strong>, <strong>Management</strong>. Administrators see all projects. Everyone else sees only the projects they run.</p>',
        image: 'management-menu.webp',
        alt: 'The side menu with Manage, Reporting and Management.',
      },
      {
        title: 'Read the tiles',
        body: '<p>The tiles are <strong>Projects</strong>, <strong>In red</strong>, <strong>Late tasks</strong>, <strong>Missing checks</strong>, <strong>Checks done</strong>, <strong>Pass rate</strong>, <strong>Overloaded this week</strong> and <strong>Open follow-ups</strong>. Click a tile to open the list behind it. <strong>Pass rate</strong> is the only one that does not open.</p>',
        image: 'management-tiles.webp',
        alt: 'The eight tiles at the top of the Management page.',
      },
      {
        title: 'The six sections',
        body: '<p>Below the tiles come <strong>Project health</strong>, <strong>Project KPIs</strong>, <strong>Waiting for approval</strong>, <strong>Inspections</strong>, <strong>People and workload</strong> and <strong>Trends</strong>. In <strong>Project health</strong> you can sort the projects, for example <strong>Worst first</strong>.</p>',
        image: 'management-health.webp',
        alt: 'The Project health section, sorted by Worst first, with a colour and the reasons for each project.',
      },
      {
        title: 'Narrow the page',
        body: '<p>Use the filters at the top: the projects, the owner, a period of 4, 12 or 26 weeks, and the <strong>Status</strong> chips. The page starts with 12 weeks. <strong>Clear filters</strong> puts everything back.</p>',
        image: 'management-filters.webp',
        alt: 'The filters of the Management page: projects, owner, 4, 12 or 26 weeks, and the Status chips.',
      },
      {
        title: 'Approvals and downloads',
        body: '<p><strong>Waiting for approval</strong> lists tasks that are finished but not yet approved by whoever runs the project. They don’t count as done until then. The <strong>Project KPIs</strong> table has <strong>Excel</strong> and <strong>PDF</strong> buttons and its own period. <strong>Download PDF</strong> is at the top.</p>',
        image: 'management-kpis.webp',
        alt: 'The Project KPIs table with its own period and the buttons Excel and PDF.',
      },
      {
        title: 'The weekly summary email',
        body: '<p>Everyone who can open Management gets a short summary by email on the first working morning of the week. Turn yours off in <strong>Settings</strong>. An administrator switches it for the company in System Settings: <strong>Send the weekly summary</strong>.</p>',
        image: 'management-weekly.webp',
        alt: 'The Weekly management summary card in System Settings with the switch Send the weekly summary.',
      },
    ],
  },
];

export const runningQuiz: StarterQuestion[] = [
  single(
    'Which projects does a company Manager run?',
    [
      right('Every project of their companies', 'Yes — without being added to each team.'),
      wrong('Only projects they created', 'It does not depend on who created the project.'),
      wrong('Every project of every company', 'That is an administrator.'),
      wrong('None, until an administrator adds them', 'The Manager role already covers their companies.'),
    ],
    'A company Manager runs every project of their own companies.',
  ),
  single(
    'You remove a person from the team and they lose access to the project. What happens to their tasks there?',
    [
      right('They are taken off the project’s tasks', 'Yes — and they stop watching them.'),
      wrong('The tasks are deleted', 'No task is deleted.'),
      wrong('The tasks are archived', 'Removing a person archives nothing.'),
      wrong('They stay assigned and keep working', 'Without access they cannot work on them.'),
    ],
    'A removed member who loses access is also taken off the project’s tasks.',
  ),
  single(
    'What does a client never see on the shared page?',
    [
      right('Comments, files and who is on the team', 'Yes — also task descriptions and meeting notes.'),
      wrong('The project’s progress', 'Progress is shown.'),
      wrong('The timeline', 'The timeline is shown.'),
      wrong('Tasks marked “Show to client”', 'Those are what the client sees.'),
    ],
    'The client page is read-only and never shows the team, comments, files, task descriptions or meeting notes.',
  ),
  single(
    'How long does a deleted task stay in the Recycle Bin?',
    [
      right('60 days', 'Yes — then it is erased.'),
      wrong('24 hours', 'It is kept much longer.'),
      wrong('7 days', 'It is kept longer than a week.'),
      wrong('For ever', 'It is erased after a fixed time.'),
    ],
    'Deleted tasks are kept 60 days, then erased. Restore brings one back.',
  ),
  single(
    'A task is finished but shows under “Waiting for approval”. Does it count as done?',
    [
      right('No, not until whoever runs the project approves it', 'Yes — that is what the section is for.'),
      wrong('Yes, at once', 'It waits for approval first.'),
      wrong('Yes, after 7 days', 'Time alone does not approve it.'),
      wrong('No, it is deleted', 'Nothing is deleted.'),
    ],
    'Tasks waiting for approval don’t count as done until the person who runs the project approves them.',
  ),
];

export const managersGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Automatic rules',
    minutes: 5,
    body: '<p>For company Managers and administrators: when something happens to a task, a rule does something for you.</p>',
    steps: [
      {
        title: 'Open the rules page',
        body: '<p>A company Manager opens <strong>Manage</strong>, then <strong>Automatic rules</strong>, and sees only their own companies. An administrator opens <strong>Admin</strong>, <strong>System Settings</strong>, then <strong>Automatic rules</strong>. With several companies, choose the <strong>Company</strong> first.</p>',
        image: 'rules-page.webp',
        alt: 'The Automatic rules page: the menu under Manage, the New rule button, and a rule’s card with what it does, how often it ran, its On switch, Edit, Run history, Duplicate and Delete.',
      },
      {
        title: 'Start a new rule',
        body: '<p>Click <strong>New rule</strong>. Start from a ready-made rule and change it as you like, for example <strong>Done → tell the manager</strong>. Or choose <strong>Blank rule</strong> to build one yourself.</p>',
        image: 'rules-ready-made.webp',
        alt: 'New rule: the ready-made rules to start from, such as Done → tell the manager, and the Blank rule button.',
      },
      {
        title: 'Fill in the rule',
        body: '<p>Type a <strong>Name</strong>. Under <strong>Projects</strong>, choose all projects of the company or only some. <strong>When</strong> says what starts the rule. <strong>Only if</strong> adds conditions. <strong>Do</strong> says what happens, for example <strong>Notify people</strong>.</p>',
        image: 'rules-form.webp',
        alt: 'The rule form: Name, Company, Projects, then When a task is marked Done, Only if, and Do with Notify people and a message.',
      },
      {
        title: 'Check and test',
        body: '<p>Read <strong>In words</strong> to check it says what you mean. Under <strong>Test on a task</strong>, click <strong>Test</strong>: nothing is changed and no one is notified. Then click <strong>Add rule</strong>. For a whole company, confirm with <strong>Add and turn it on</strong>.</p>',
        image: 'rules-test.webp',
        alt: 'In words says what the rule does; under Test on a task, the result of the test on one task; below, the Add rule button.',
      },
      {
        title: 'Switch, order and history',
        body: '<p>Each rule’s card has a switch to turn it on or off. Rules run top first: use the arrows to change the order. <strong>Run history</strong> shows what the rule did, and <strong>Export to Excel</strong> saves that list.</p>',
        image: 'rules-history.webp',
        alt: 'A rule’s card with its On switch and an arrow to change the order, and its run history open: when, the task, the result and what it did, with Export to Excel.',
      },
      {
        title: 'Limits to know',
        body: '<p>A company can have 50 rules, and a rule up to 8 actions. <strong>Wait first</strong> is at most 7 days. A rule’s own changes never start other rules, and rules never delete anything.</p>',
        image: 'rules-wait.webp',
        alt: 'The Do part of a rule: Wait first is ticked with 7 days, then the action Archive it, and the note that rules never delete anything.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Birthdays in your companies',
    minutes: 4,
    body: '<p>For company Managers and administrators.</p>',
    steps: [
      {
        title: 'Open Birthdays',
        body: '<p>A company Manager opens <strong>Manage</strong>, then <strong>Birthdays</strong>. An administrator opens <strong>Admin</strong>, <strong>Celebrations</strong>, <strong>Birthdays</strong>. A Manager sees the people of their own companies and can only read. Administrators make every change.</p>',
        image: 'birthdays-page.webp',
        alt: 'The Birthdays page opened from the side menu: the number cards, how many birthdays are added, and who is celebrating today.',
      },
      {
        title: 'Number cards and tabs',
        body: '<p>The cards count <strong>Today</strong>, <strong>Next 7 days</strong>, <strong>Next 30 days</strong>, <strong>Greeted this year</strong>, <strong>No birthday yet</strong> and <strong>Kept private</strong>. A Manager has the tabs <strong>Upcoming</strong>, <strong>No birthday yet</strong> and <strong>Greeted</strong>. Administrators also have <strong>Private</strong> and <strong>Settings</strong>.</p>',
        image: 'birthdays-cards.webp',
        alt: 'The six number cards, from Today to Kept private, and below them the tabs Upcoming, No birthday yet and Greeted.',
      },
      {
        title: 'People without a birthday',
        body: '<p>Open the <strong>No birthday yet</strong> tab and click <strong>Download Excel</strong>. A Manager adds each birthday to the list and gives it to an administrator to import. Administrators can also click <strong>Add</strong> or <strong>Ask for it</strong> beside one person, or <strong>Ask everyone</strong>.</p>',
        image: 'birthdays-missing.webp',
        alt: 'The No birthday yet tab: people without a birthday, each with Add and Ask for it, and the buttons Download Excel and Ask everyone at the top.',
      },
      {
        title: 'Who is told',
        body: '<p>Administrators only: open the <strong>Settings</strong> tab. With several companies, pick the <strong>Company</strong> first. Under <strong>Who is told</strong>, choose <strong>Close circle only</strong> (their manager, department and project teams) or <strong>The whole company</strong>. The person always gets their own greeting.</p>',
        image: 'birthdays-who-told.webp',
        alt: 'Who is told, with Close circle only chosen, The whole company below it, and an example of how many colleagues are told.',
      },
      {
        title: 'A department’s own choice',
        body: '<p>Click <strong>A different choice for a department</strong> to open the list. For a department, choose <strong>Same as the company</strong>, <strong>Close circle only</strong> or <strong>The whole company</strong>. The whole company is told quietly: the bell only, never the phone.</p>',
        image: 'birthdays-department.webp',
        alt: 'A different choice for a department: the departments, one with its list open on Same as the company, Close circle only and The whole company.',
      },
      {
        title: 'How it is sent',
        body: '<p>Under <strong>How it is sent</strong>, the <strong>Bell</strong> is always on. Switch <strong>Phone</strong>, <strong>Email</strong> and <strong>Birthday card</strong> on or off. <strong>Preview</strong> shows the greeting with a made-up name. Nothing is sent.</p>',
        image: 'birthdays-channels.webp',
        alt: 'How it is sent: Bell is always on, and Phone, Email and Birthday card each have a switch.',
      },
    ],
  },
];

export const managersQuiz: StarterQuestion[] = [
  single(
    'Where does a company Manager open Automatic rules?',
    [
      right('Side menu: Manage, then Automatic rules', 'Yes — and they see only their own companies.'),
      wrong('Account menu: Recycle Bin', 'That holds deleted tasks.'),
      wrong('The Team tab of a project', 'That tab lists the project’s people.'),
      wrong('The Management page', 'That page shows reports, not rules.'),
    ],
    'A Manager opens Manage, then Automatic rules. An administrator goes through Admin and System Settings.',
  ),
  single(
    'What happens when you click Test under “Test on a task”?',
    [
      right('Nothing is changed and no one is notified', 'Yes — it only shows what the rule would do.'),
      wrong('The rule runs on every task', 'A test touches no task.'),
      wrong('The task is archived', 'A test changes nothing.'),
      wrong('The rule is switched on', 'Testing does not switch the rule on.'),
    ],
    'A test changes nothing and notifies no one.',
  ),
  single(
    'Which of these can an automatic rule never do?',
    [
      right('Delete something', 'Yes — rules never delete anything.'),
      wrong('Notify people', 'A rule can notify people.'),
      wrong('Set the priority', 'A rule can set the priority.'),
      wrong('Archive a Done task', 'A rule can archive Done tasks.'),
    ],
    'Rules never delete anything, and a rule’s own changes never start other rules.',
  ),
  single(
    'How many rules can one company have?',
    [
      right('50 rules', 'Yes — at the limit, New rule is disabled.'),
      wrong('8 rules', '8 is the most actions in one rule.'),
      wrong('7 rules', '7 days is the longest wait.'),
      wrong('As many as you like', 'There is a limit.'),
    ],
    'A company can have 50 rules; each rule up to 8 actions.',
  ),
  single(
    'What can a company Manager do on the Birthdays page?',
    [
      right('Read the lists of their companies and download the Excel list', 'Yes — changes are for administrators.'),
      wrong('Change who is told', 'The Settings tab is for administrators only.'),
      wrong('Open the Private list', 'A Manager sees only its number.'),
      wrong('See people of every company', 'Only their own companies.'),
    ],
    'A Manager reads the birthdays of their own companies; every change is made by an administrator.',
  ),
];

export const roomApprovalsGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Approve room bookings',
    minutes: 3,
    body: '<p>For administrators and company Managers: some rooms need approval before a booking is final.</p>',
    steps: [
      {
        title: 'Open Room approvals',
        body: '<p>An administrator opens <strong>Admin</strong>, <strong>Meeting rooms</strong>, <strong>Room approvals</strong>. A company Manager opens <strong>Manage</strong>, then <strong>Room approvals</strong>. Administrators decide every room. A Manager decides only rooms in buildings of their companies, or of all companies.</p>',
        image: 'approvals-page.webp',
        alt: 'The Room approvals page opened from the side menu, with a waiting booking of the Boardroom and the Approve all button.',
      },
      {
        title: 'Read a booking card',
        body: '<p>Each card shows the room, the title, <strong>When</strong>, <strong>Organizer</strong> and <strong>Asked for</strong>. A meeting with invited people also shows <strong>People</strong>. <strong>Room details</strong> opens the room. A waiting booking holds the room, so nobody else can take that time.</p>',
        image: 'approvals-card.webp',
        alt: 'A booking card: the room with its picture, the meeting title, When, Organizer, People and Asked for, and the buttons Approve, Decline and Room details.',
      },
      {
        title: 'Approve or decline',
        body: '<p>Click <strong>Approve</strong>. Or click <strong>Decline</strong>, type the <strong>Reason (the organizer sees it)</strong>, and click <strong>Decline</strong> again. A reason is required. With two or more waiting, <strong>Approve all</strong> asks you to confirm first and says how many it approves.</p>',
        image: 'approvals-decline.webp',
        alt: 'The Decline the booking window with a reason typed for the organizer and the Decline button.',
      },
      {
        title: 'What happens next',
        body: '<p>The person who booked gets a bell notice and an email: approved, or declined with your reason. A declined meeting is left with no room booked. A booking still waiting at its start time is declined automatically.</p>',
        image: 'approvals-answers.webp',
        alt: 'Two notices as the person who booked sees them: one booking declined with its reason, one approved.',
      },
      {
        title: 'See how rooms are used',
        body: '<p>On the <strong>Rooms</strong> page, open <strong>Insights</strong>. It sums up a month: bookings, booked time and no-shows. Below it are repeating meetings whose rooms are often left empty. <strong>Write with AI</strong> puts the month into words.</p>',
        image: 'rooms-insights.webp',
        alt: 'The Insights tab of the Rooms page: the month’s bookings, booked time and no-shows.',
      },
    ],
  },
];

export const roomApprovalsQuiz: StarterQuestion[] = [
  single(
    'Which room bookings does a company Manager decide?',
    [
      right('Rooms in buildings of their companies, or of all companies', 'Yes — administrators decide every room.'),
      wrong('Every room on the site', 'That is an administrator.'),
      wrong('Only rooms they booked themselves', 'It depends on the building, not on who booked.'),
      wrong('None', 'Managers do decide some rooms.'),
    ],
    'A Manager decides rooms in buildings that belong to their companies or to all companies.',
  ),
  single(
    'What must you give when you decline a booking?',
    [
      right('A reason, which the organizer sees', 'Yes — the reason is required.'),
      wrong('Nothing', 'You cannot decline without a reason.'),
      wrong('Another room', 'The page does not ask for another room.'),
      wrong('A new time', 'The page does not ask for a new time.'),
    ],
    'Declining needs a reason, and the organizer sees it.',
  ),
  single(
    'Nobody decides a booking before the meeting starts. What happens?',
    [
      right('It is declined automatically', 'Yes — at its start time.'),
      wrong('It is approved automatically', 'Waiting never turns into approval.'),
      wrong('It keeps waiting', 'It does not wait past its start.'),
      wrong('The meeting is deleted', 'Only the room booking is declined.'),
    ],
    'A booking still waiting at its start is declined.',
  ),
  single(
    'While a booking waits for approval, can someone else take the room for that time?',
    [
      right('No, a waiting booking holds the room', 'Yes — the room is held until you decide.'),
      wrong('Yes, the first to be approved gets it', 'The waiting booking already holds it.'),
      wrong('Yes, always', 'The room is held while it waits.'),
      wrong('Only an administrator can', 'The room is held for everyone.'),
    ],
    'A waiting booking holds the room.',
  ),
];

export const monthlyGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Write and submit a monthly report',
    minutes: 5,
    body: '<p>For people who write a monthly report for a project or a department.</p>',
    steps: [
      {
        title: 'Find your report',
        body: '<p>In the side menu, open <strong>Manage</strong> (administrators: <strong>Admin</strong>), then <strong>Monthly reports</strong>. It may sit inside <strong>Reporting</strong>. The <strong>To fill in</strong> tab lists your reports with their due dates. Click <strong>Fill in</strong> on a card.</p>',
        image: 'monthly-to-fill-in.webp',
        alt: 'Monthly reports, the To fill in tab: this month’s report is pending with its due date and a Fill in button; the earlier ones are approved.',
      },
      {
        title: 'Fill in the fields',
        body: '<p>Type in each field. A number field shows <strong>Last month: …</strong> so you can compare. A rating is a button from 1 to 5. Use <strong>Attach a file</strong> for up to 10 files, and <strong>Add a row</strong> in a table.</p>',
        image: 'monthly-fields.webp',
        alt: 'Fields of a report: a choice for the project status, two number fields with last month’s value beside them, and a text box.',
      },
      {
        title: 'Figures and saving',
        body: '<p>Figures marked <strong>Filled in by the system: …</strong> come from the site. You cannot change them.</p><p>Your work saves by itself two seconds after you stop typing. The top of the page shows <strong>Saving…</strong> and then the time it was saved.</p>',
        image: 'monthly-figures.webp',
        alt: 'Three grey boxes marked Filled in by the system: milestones, tasks and project health, each figure with last month’s value.',
      },
      {
        title: 'Submit the report',
        body: '<p>Click <strong>Submit</strong>. If a required field is empty, the report is not sent. The page names the field, and the field shows <strong>Required</strong>. Fill it in and submit again. When it is sent, the status is <strong>Submitted</strong> and the reviewers are told.</p>',
        image: 'monthly-submit.webp',
        alt: 'The Submit button, and under it the message that names the fields to fill in before the report can be sent.',
      },
      {
        title: 'Recall or take over',
        body: '<p>Sent too early? Click <strong>Recall</strong>. It works only before the review starts, and the report is a <strong>Draft</strong> again.</p><p>Only one person edits at a time. If a colleague is editing, you can read it, or click <strong>Take over</strong> to edit it yourself.</p>',
        image: 'monthly-recall.webp',
        alt: 'The bottom of a submitted report: the writer can no longer change it, but has the Recall button.',
      },
      {
        title: 'When a report opens',
        body: '<p>Unless your administrator set other days, a month’s report opens on day 20 of that month. It is due on day 5 of the next month, or the next working day. A report sent before the month ends is marked <strong>Part-month</strong>.</p>',
        image: 'monthly-part-month.webp',
        alt: 'The top of a report sent before the month ended: the marks Submitted and Part-month, the due date, and a note that the figures keep updating.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Review and approve a report',
    minutes: 5,
    body: '<p>For reviewers of monthly reports, and for administrators.</p>',
    steps: [
      {
        title: 'Start the review',
        body: '<p>Open <strong>Monthly reports</strong> and click the <strong>To review</strong> tab. Click <strong>Review report</strong> on a card, read the report, then click <strong>Start review</strong>. The status changes to <strong>Under review</strong>.</p>',
        image: 'monthly-review-list.webp',
        alt: 'Monthly reports, the To review tab: a submitted report with the Review report button, then an approved and a pending one.',
      },
      {
        title: 'Comment on the report',
        body: '<p>To ask about one field, click <strong>Comment</strong> beside it, type your comment and click <strong>Send comment</strong>. For the whole report, write in the side panel <strong>Comments on the report</strong>. Writers, reviewers and administrators can all comment.</p>',
        image: 'monthly-comment.webp',
        alt: 'Comments on the field “Actual progress”: a comment typed in the box and the Send comment button.',
      },
      {
        title: 'Approve the report',
        body: '<p>Click <strong>Approve</strong>. Its figures are then final. The button is grey in two cases: you submitted the report yourself (this also applies to administrators), or it is too early. Approval opens on day 2 of the next month.</p>',
        image: 'monthly-approve.webp',
        alt: 'The end of a report under review, with a Comment button beside each field and the buttons Approve and Return for changes.',
      },
      {
        title: 'Return it for changes',
        body: '<p>Something to fix? Click <strong>Return for changes</strong>, type a <strong>Reason</strong> and click <strong>Return</strong>. The writers get it back as <strong>Returned</strong>.</p><p>Only an administrator can <strong>Reopen</strong> an approved report. It also goes back with a reason.</p>',
        image: 'monthly-return.webp',
        alt: 'The Return for changes window with the reason typed and the Return button.',
      },
      {
        title: 'The statuses in order',
        body: '<p>A report moves through these statuses: <strong>Pending</strong>, <strong>Draft</strong>, <strong>Submitted</strong>, <strong>Under review</strong>, then <strong>Approved</strong>. A report sent back for changes shows <strong>Returned</strong>.</p>',
        image: 'monthly-statuses.webp',
        alt: 'The reports of one month with their statuses: Submitted, Under review, Approved, Draft and Pending.',
      },
      {
        title: 'History and Trends',
        body: '<p>A report has three tabs. <strong>History</strong> lists what happened, who did it and when: submitted, commented, returned, approved. <strong>Trends</strong> draws a chart of one number over 12 months. Choose the number under <strong>Show</strong>.</p>',
        image: 'monthly-trends.webp',
        alt: 'The Trends tab of a report: under Show, Actual progress is chosen, and a line chart shows how it grew month by month.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Management reports',
    minutes: 5,
    body: '<p>For people who receive the management report, and for the administrators and Managers who build it.</p>',
    steps: [
      {
        title: 'Who sees them',
        body: '<p>Open <strong>Manage</strong> or <strong>Admin</strong>, then <strong>Reporting</strong>, then <strong>Management reports</strong>. Administrators see every report. A Manager also sees every report of their own companies. Other people see only the approved versions that the report’s list of receivers sends to them. The next steps are for administrators and Managers.</p>',
        image: 'management-list.webp',
        alt: 'The Management reports page of someone who receives them: two sent reports with their month, version, who approved them and how many people got them.',
      },
      {
        title: 'Check and build',
        body: '<p>In <strong>Reporting status</strong>, choose the <strong>Company</strong> and the <strong>Month</strong>. The tiles count the reports that are submitted, pending, overdue and approved. Then click <strong>Build report</strong>. It puts together what is approved now, as a new draft.</p>',
        image: 'management-build.webp',
        alt: 'Reporting status for a company and a month: tiles with the submitted, pending, overdue and approved reports, and the Build report button.',
      },
      {
        title: 'Read the sections',
        body: '<p>The report has twelve numbered sections. It starts with <strong>Executive summary</strong>, goes on to parts like <strong>Project progress</strong>, <strong>Finance</strong> and <strong>Challenges and risks</strong>, and ends with <strong>Plans and priorities for next month</strong>. After them, <strong>What is missing</strong> lists the gaps.</p>',
        image: 'management-sections.webp',
        alt: 'The Contents list of a management report: twelve numbered sections from Executive summary to Plans and priorities for next month, then What is missing.',
      },
      {
        title: 'Summary and notes',
        body: '<p>Click <strong>Edit summary</strong> to write the summary yourself, or, if AI is on, <strong>Write AI summary</strong>. <strong>Write again in Arabic</strong> gives it in the other language.</p><p>Click <strong>Add note and decisions</strong> to add a note and the decisions you ask from management.</p>',
        image: 'management-summary.webp',
        alt: 'A draft report with Add note and decisions and Approve at the top, and the Executive summary with Edit summary, Write AI summary and Write again in Arabic.',
      },
      {
        title: 'Approve and send',
        body: '<p>An administrator clicks <strong>Approve</strong>; a Manager clicks <strong>Ask for approval</strong>. An approved version is locked, and only an approved version can be sent. Then click <strong>Send to management</strong>, check the list of people and click <strong>Send</strong>. Each person gets an email with a link to sign in.</p>',
        image: 'management-send.webp',
        alt: 'The Send to management window: the report and its version, the three people who receive it, and the Send button.',
      },
      {
        title: 'Correct or print',
        body: '<p>Need to correct a locked report? Click <strong>Build a new version</strong>, then <strong>Build</strong>. <strong>Download PDF</strong> and <strong>Print</strong> are at the top. <strong>Versions</strong> and <strong>Distribution history</strong> show what was sent.</p>',
        image: 'management-versions.webp',
        alt: 'The top of a sent report: Download PDF, Print, Build a new version and Send to management, and the note that it is approved and locked.',
      },
    ],
  },
];

export const monthlyQuiz: StarterQuestion[] = [
  single(
    'Unless your administrator set other days, when does a month’s report open and when is it due?',
    [
      right('It opens on day 20 of the month and is due on day 5 of the next month', 'Yes — or the next working day, if day 5 is not a working day.'),
      wrong('It opens on day 1 of the month and is due on the last day', 'It opens later, on day 20, and is due in the next month.'),
      wrong('It opens on day 5 of the next month and is due on day 20', 'It is the other way round.'),
      wrong('It opens when a reviewer clicks Start review', 'Start review comes after you submit.'),
    ],
    'By default a report opens on day 20 and is due on day 5 of the next month.',
  ),
  single(
    'You submitted a report and then saw a mistake. When can you use Recall?',
    [
      right('Only while it is Submitted, before the review starts', 'Yes — it becomes a Draft again.'),
      wrong('At any time, also after it is approved', 'An approved report can only be reopened by an administrator.'),
      wrong('Only after the reviewer has started the review', 'Once the review starts, Recall no longer works.'),
      wrong('Never. A submitted report cannot come back', 'It can, before the review starts.'),
    ],
    'Recall works only while the report is Submitted and not yet under review.',
  ),
  single(
    'You are a reviewer and you also submitted the report. Who approves it?',
    [
      right('Another reviewer or an administrator', 'Yes — nobody approves a report they submitted.'),
      wrong('You, because you are a reviewer', 'The Approve button is grey for the person who submitted.'),
      wrong('You, if you are an administrator', 'The rule applies to administrators too.'),
      wrong('Nobody. It is approved by itself after day 2', 'A person must approve it. Day 2 is only when approval opens.'),
    ],
    'Someone else must approve a report you submitted, even if you are an administrator.',
  ),
  single(
    'Who can reopen a monthly report that is already approved?',
    [
      right('Only an administrator', 'Yes — it goes back to its writers with a reason.'),
      wrong('Any reviewer of the report', 'Reviewers can return a report, but not reopen an approved one.'),
      wrong('The person who wrote it', 'Writers cannot reopen it.'),
      wrong('Anyone who can see the report', 'Seeing a report does not let you reopen it.'),
    ],
    'Only an administrator can reopen an approved report.',
  ),
  single(
    'What must happen before a management report can be sent to management?',
    [
      right('An administrator approves it', 'Yes — approving locks the version, and then it can be sent.'),
      wrong('It is printed', 'Printing is optional.'),
      wrong('AI writes its summary', 'The AI summary is optional.'),
      wrong('Every person who receives it signs in', 'They sign in after they get the email.'),
    ],
    'Only an approved version of a management report can be sent.',
  ),
];

export const appreciationsGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Schedule appreciations and use templates',
    minutes: 4,
    body: '<p>For Appreciation managers and administrators who already know how to send an appreciation.</p>',
    steps: [
      {
        title: 'Where the page is',
        body: '<p>An Appreciation manager opens <strong>Manage</strong>, then <strong>Appreciations</strong>. An administrator opens <strong>Admin</strong>, then <strong>Celebrations</strong>, then <strong>Appreciations</strong>.</p><p>An Appreciation manager reaches only the people of their own companies. An administrator reaches everyone.</p>',
        image: 'appreciations-page.webp',
        alt: 'The Appreciations page as an Appreciation manager sees it: it is in the menu under Manage, with the tabs Send, Scheduled & history and Templates.',
      },
      {
        title: 'Choose the day',
        body: '<p>In step 3, <strong>Message &amp; day</strong>, set the <strong>Day</strong>. If you choose today, the appreciation starts at once. If you choose a later day, it waits for that day. It is shown all that day, in company time.</p>',
        image: 'appreciations-day.webp',
        alt: 'The Day box of an appreciation set to a later day, with the note that it is shown all day in company time and that today starts at once.',
      },
      {
        title: 'Schedule and check',
        body: '<p>The button at the bottom reads <strong>Schedule for … on …</strong>, with the number of people and the day. Read it, then click it.</p><p>The limits: at most 200 people in one send, and a day within the next year.</p>',
        image: 'appreciations-schedule.webp',
        alt: 'The bottom of the page: the chosen day and the button Schedule for 2 people on Mon 11 Jan.',
      },
      {
        title: 'Change, cancel or withdraw',
        body: '<p>Open the <strong>Scheduled &amp; history</strong> tab. A row with the status <strong>Scheduled</strong> has <strong>Edit</strong> and <strong>Cancel</strong>. They work only before its day starts. Use <strong>Withdraw</strong> for a colleague’s appreciation. <strong>Export to Excel</strong> saves the list.</p>',
        image: 'appreciations-history.webp',
        alt: 'The Scheduled & history tab: filters, Export to Excel, two scheduled appreciations with Edit and Cancel, and a colleague’s one with Withdraw.',
      },
      {
        title: 'Work with templates',
        body: '<p>Open the <strong>Templates</strong> tab. Click <strong>New template</strong> to write your own, or <strong>Duplicate</strong> to start from one. <strong>Archive</strong> hides your template; <strong>Restore</strong> brings it back. A built-in template cannot be changed: it saves only with <strong>Save as a copy</strong>.</p>',
        image: 'appreciations-templates.webp',
        alt: 'Template cards: two built-in ones with Open and Duplicate, and your own one with Edit, Duplicate and Archive.',
      },
    ],
  },
];

export const appreciationsQuiz: StarterQuestion[] = [
  single(
    'Who can open the Appreciations page, to send and schedule appreciations for their people?',
    [
      right('Administrators and Appreciation managers', 'Yes — nobody else can open the page.'),
      wrong('Every employee', 'Employees thank a colleague with Give appreciation in the account menu, not on this page.'),
      wrong('Only the person who runs a project', 'Running a project does not give this right.'),
      wrong('Only Training managers', 'A Training manager manages the Learning Hub, not appreciations.'),
    ],
    'Only administrators and Appreciation managers open the Appreciations page. Everyone can thank a colleague with Give appreciation.',
  ),
  single(
    'Who can an Appreciation manager send an appreciation to?',
    [
      right('Active staff in their own companies', 'Yes — an administrator can reach everyone.'),
      wrong('Everyone in every company', 'Only an administrator reaches every company.'),
      wrong('Only people in their own department', 'The limit is the company, not the department.'),
      wrong('Only other Appreciation managers', 'They can appreciate any active staff in their companies.'),
    ],
    'An Appreciation manager reaches only people in their own companies.',
  ),
  single(
    'Until when can you edit or cancel a scheduled appreciation?',
    [
      right('Until its day starts', 'Yes — once it has started it cannot be changed or cancelled.'),
      wrong('Until the person accepts it', 'By then the day has already started.'),
      wrong('Until the end of its day', 'It is too late once the day starts.'),
      wrong('At any time, also afterwards', 'Edit and Cancel stop when the day starts.'),
    ],
    'Edit and Cancel work only before the appreciation’s day starts.',
  ),
  single(
    'You change a built-in template. How is it saved?',
    [
      right('As a copy. The built-in one stays as it was', 'Yes — use Save as a copy.'),
      wrong('It replaces the built-in template for everyone', 'A built-in template cannot be changed.'),
      wrong('It is archived by itself', 'Only your own templates can be archived.'),
      wrong('It cannot be saved at all', 'It can, as a copy.'),
    ],
    'A built-in template saves only as a copy.',
  ),
];

export const lhManageGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Build a course',
    minutes: 5,
    body: '<p>For Training managers and administrators.</p>',
    steps: [
      {
        title: 'Create a draft',
        body: '<p>In the side menu, open <strong>People</strong>, then <strong>Learning Hub</strong>, and click the <strong>Manage</strong> tab. Under <strong>Courses</strong>, click <strong>New course</strong>. Type a title, choose who it is for, then click <strong>Create draft</strong>. The course editor opens.</p>',
        image: 'courses-new.webp',
        alt: 'The New course window: Title, Module, Difficulty, For Staff or Clients, and the Create draft button.',
      },
      {
        title: 'Set the Details card',
        body: '<p>In <strong>Details</strong>, choose <strong>Staff</strong> or <strong>Clients</strong> and tick the <strong>Roles</strong>. Under <strong>Finished when</strong>, choose <strong>All lessons are done</strong> or <strong>The quizzes are passed</strong>. Fill in the <strong>Certificate</strong> part, then click <strong>Save details</strong>.</p>',
        image: 'courses-details.webp',
        alt: 'The Details card of a course: who it is for, the roles, Finished when, the certificate, the companies and the Save details button.',
      },
      {
        title: 'Add modules',
        body: '<p>In the <strong>Modules</strong> card, click <strong>Add module</strong> and name it. In a module’s ⋯ menu, <strong>Who sees it</strong> limits it to some people. A module is shown only to people who can already use what it teaches.</p>',
        image: 'courses-modules.webp',
        alt: 'The Modules card with three modules, the Add module button, and a module’s ⋯ menu open: Rename, Who sees it, Switch off and Remove.',
      },
      {
        title: 'Add lessons',
        body: '<p>In the <strong>Lessons</strong> card, click <strong>Add lesson</strong>. Choose its kind: <strong>Video</strong>, <strong>Step-by-step guide</strong>, <strong>Document</strong> or <strong>Quiz</strong>. Then type its title and its length in minutes.</p>',
        image: 'courses-lesson.webp',
        alt: 'The Add lesson window: the kinds Video, Step-by-step guide, Document and Quiz, then the title and the minutes.',
      },
      {
        title: 'Give a video its link',
        body: '<p>Paste the <strong>YouTube or Vimeo link</strong> and click <strong>Save lesson</strong>. A built-in video lesson stays hidden from learners until it has its link. Click <strong>Add the link</strong> beside it. Learners then see it at once. You don’t need to publish.</p>',
        image: 'courses-video.webp',
        alt: 'A video lesson open for editing: its title, minutes, the empty YouTube or Vimeo link box, the introduction and the Save lesson button.',
      },
      {
        title: 'Guide steps and quizzes',
        body: '<p>In a guide, click <strong>Add step</strong>. Give each step a title, words and a picture, then click <strong>Save steps</strong>.</p><p>In a quiz, set the <strong>Pass mark (%)</strong> and the <strong>Attempts</strong>, click <strong>Add question</strong>, then <strong>Save quiz</strong>.</p>',
        image: 'courses-steps.webp',
        alt: 'The steps of a guide: step 1 open with its title, words and Add a picture, step 2 closed, and the buttons Add step and Save steps.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Publish, assign and follow up',
    minutes: 5,
    body: '<p>For Training managers and administrators, after the course is built.</p>',
    steps: [
      {
        title: 'Preview and publish',
        body: '<p>Click <strong>Preview as learner</strong> to see the course the way a learner does. When it is ready, click <strong>Publish</strong> in the course editor. People can now find it, and you can assign it. If it cannot be published yet, the page lists why.</p>',
        image: 'courses-publish.webp',
        alt: 'The Publish card of a draft course: it says why it can’t be published yet — a quiz without a question — and the Publish button is grey.',
      },
      {
        title: 'Publish later changes',
        body: '<p>After an edit, click <strong>Publish changes</strong> and choose one. <strong>Small fix — people keep their progress</strong>: completions and certificates stay. <strong>Big change — people take it again</strong>: people who finished go through the changed lessons again. Their certificates stay valid meanwhile.</p>',
        image: 'courses-changes.webp',
        alt: 'What kind of change is this? with Small fix and Big change to choose from, and the Publish button.',
      },
      {
        title: 'Assign the course',
        body: '<p>In a published course’s ⋯ menu, click <strong>Assign</strong>. Set <strong>Who it is for</strong>, choose <strong>Mandatory</strong> or <strong>Optional</strong>, and set <strong>Due</strong>. For a company, you can choose <strong>Only people who join from now on (new staff only)</strong>. Then click <strong>Assign</strong>.</p>',
        image: 'courses-assign.webp',
        alt: 'The Assign a course window: the course, who it is for (a company), Mandatory or Optional, due 14 days after it is assigned, and how many people it reaches.',
      },
      {
        title: 'Assigned and Certificates tabs',
        body: '<p><strong>Assigned</strong> lists every assignment. <strong>Withdraw</strong> removes one; finished courses are kept.</p><p><strong>Certificates</strong> lists the certificates people earned. Each one has <strong>PDF</strong> and <strong>Revoke</strong>. Revoking needs a reason and cannot be undone.</p>',
        image: 'courses-certificates.webp',
        alt: 'The Certificates tab: two certificates with their code and dates, each with PDF and Revoke.',
      },
      {
        title: 'Answer the feedback',
        body: '<p>The <strong>Feedback</strong> tab has three groups. Under <strong>Questions</strong>, write an answer and click <strong>Send answer</strong>. Under <strong>Problems reported</strong>, fix the lesson, then click <strong>Mark fixed</strong>. <strong>Ratings</strong> shows the average rating and the comments.</p>',
        image: 'courses-feedback.webp',
        alt: 'The Feedback tab: a question with an answer box and Send answer, a reported problem with Mark fixed, and the ratings.',
      },
      {
        title: 'Read the training reports',
        body: '<p>Open the <strong>Reports</strong> tab, click <strong>Summary</strong> and choose a <strong>Group by</strong>. A badge shows whose results you see: <strong>All people</strong> for an administrator, <strong>Your companies</strong> for a Training manager, <strong>People in projects you manage</strong> for someone who runs a project.</p>',
        image: 'courses-reports.webp',
        alt: 'The Summary of the training reports, grouped by course: the badge Your companies, four totals, and a table of how many people started and completed each course.',
      },
    ],
  },
];

export const lhManageQuiz: StarterQuestion[] = [
  single(
    'A built-in video lesson has no link yet. What do learners see?',
    [
      right('Nothing. The lesson is hidden until its link is added', 'Yes — and after you add the link they see it at once, with no publishing.'),
      wrong('The lesson with an empty video', 'A video lesson without a link is not shown.'),
      wrong('A message asking them to add the link', 'Only Training managers and administrators add links.'),
      wrong('The whole course is hidden', 'Only that lesson is hidden.'),
    ],
    'A video lesson stays hidden from learners until it has its link.',
  ),
  single(
    'Which video links can a video lesson use?',
    [
      right('YouTube or Vimeo links', 'Yes — unlisted videos are fine too.'),
      wrong('A video file uploaded from your computer', 'A video lesson takes a link, not a file.'),
      wrong('A link to any website', 'Only YouTube and Vimeo are accepted.'),
      wrong('A Google Drive link', 'Google Drive links are not accepted for videos.'),
    ],
    'A video lesson accepts only a YouTube or Vimeo link.',
  ),
  single(
    'You corrected a typo in a published course. Which choice keeps everyone’s progress?',
    [
      right('Small fix — people keep their progress', 'Yes — completions and certificates stay as they are.'),
      wrong('Big change — people take it again', 'This sends people who finished through the changed lessons again.'),
      wrong('Unpublish the course', 'That takes the course away from learners.'),
      wrong('Duplicate the course', 'A copy is a new course with no progress.'),
    ],
    'A small fix keeps completions and certificates; a big change asks people to review the changed lessons.',
  ),
  single(
    'Which courses can you assign to people?',
    [
      right('Only published courses', 'Yes — publish first, then assign.'),
      wrong('Any course, also a draft', 'A draft cannot be assigned.'),
      wrong('Only built-in courses', 'Your own courses can be assigned too, once published.'),
      wrong('Only courses with a certificate', 'A certificate is not needed to assign a course.'),
    ],
    'Only a published course can be assigned.',
  ),
  single(
    'Whose results does a Training manager see in the Reports tab?',
    [
      right('People in their own companies', 'Yes — the badge reads Your companies.'),
      wrong('All people in every company', 'Only an administrator sees all people.'),
      wrong('Only their own results', 'They see their companies’ people, not only themselves.'),
      wrong('Only people in projects they manage', 'That is the scope of someone who runs a project.'),
    ],
    'An administrator sees all people, a Training manager their companies, and a person who runs a project their team.',
  ),
];

export const adminGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Managers, Manager View and Sign in as',
    minutes: 5,
    body: '<p>For administrators: a wider role for trusted staff, and two tools for checking what other people see.</p>',
    steps: [
      {
        title: 'Make someone a Manager',
        body: '<p>In <strong>+ New user</strong>, choose <strong>Manager</strong> under <strong>Role</strong>. For a person you already have, click <strong>Edit</strong> and tick <strong>Manager</strong> under <strong>Roles &amp; permissions</strong>. A Manager must have at least one company.</p>',
        image: 'admin-manager-role.webp',
        alt: 'The Access part of an account: under Roles & permissions, Manager is ticked, between Administrator and Employee.',
      },
      {
        title: 'What a Manager gets',
        body: '<p>A Manager sees and runs every project of their own companies, with Management, Reports and Workload for those companies. A Manager also builds and sends their management reports; an administrator approves them.</p><p>Users, Companies, System Settings, AI, backups, the logs, Clients and Guest contacts stay with administrators only.</p>',
        image: 'admin-manager-sees.webp',
        alt: 'A Manager’s side menu: under Manage are Reporting with Management, Reports and Monthly reports, then Room approvals, Automatic rules and Birthdays; there is no Admin group.',
      },
      {
        title: 'Two smaller switches',
        body: '<p>In <strong>Edit</strong>, the <strong>Training</strong> section has two switches: <strong>Training manager</strong> lets a person create and assign training, and <strong>Appreciation manager</strong> lets them send appreciations in their own companies. Neither gives any other administrator power.</p>',
        image: 'admin-training-switches.webp',
        alt: 'Two switches in Edit: Training manager is on and Appreciation manager is off, each with a line that says what it allows.',
      },
      {
        title: 'Your own Manager View',
        body: '<p>Open your account menu and switch on <strong>Manager View</strong>. A <strong>Manager View</strong> badge shows in the top bar, and the <strong>Admin</strong> menu group and the admin pages are hidden. You still work on tasks, meetings and Reports. Switch it off in the same menu.</p>',
        image: 'admin-manager-view.webp',
        alt: 'Manager View is on: its badge in the top bar, its switch in the account menu, and an admin page that says to turn it off first.',
      },
      {
        title: 'Sign in as a person',
        body: '<p>In <strong>User Management</strong>, click <strong>Sign in as</strong> beside the person. A window asks you to confirm: you will see and do everything as them, for one hour at most. Click <strong>Cancel</strong> to stop here. This works on the website only.</p>',
        image: 'admin-sign-in-as.webp',
        alt: 'The window “Sign in as Rashid Al Farsi?”: everything you do is recorded under your name and it ends after 1 hour, with Cancel and Sign in as Rashid.',
      },
      {
        title: 'The red bar',
        body: '<p>A red bar stays at the top of every page and shows the time left. Click <strong>Back to my account</strong> to stop. After one hour it ends by itself. <strong>Audit Logs</strong> keeps the start and the end under your name. The person is not told.</p>',
        image: 'admin-red-bar.webp',
        alt: 'The red bar at the top of the page: you are signed in as Rashid Al Farsi, 59 min left, with the Back to my account button.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Companies, clients and guests',
    minutes: 5,
    body: '<p>For administrators who look after more than one company, client accounts or the guest list.</p>',
    steps: [
      {
        title: 'Add a company',
        body: '<p>Open <strong>System Settings</strong>, then <strong>Companies</strong>, and click <strong>+ New company</strong>. Type a <strong>Name</strong> and a <strong>Short code</strong> of 2–10 capital letters or digits. Add a <strong>Logo</strong> if you have one. Working days and hours can stay <strong>Same as the site</strong>. Click <strong>Save</strong>.</p>',
        image: 'admin-new-company.webp',
        alt: 'The New company window with the name Contoso Marine, the short code CM, Upload logo, and working days and hours set to Same as the site.',
      },
      {
        title: 'People, projects and Archive',
        body: '<p>Open a company to see its people and its projects. <strong>Add people</strong> puts staff in the company; the project list is only for reading.</p><p><strong>Archive</strong> archives the company’s projects, and people who belong only to it see an empty site. <strong>Unarchive</strong> brings it back.</p>',
        image: 'admin-company-people.webp',
        alt: 'The company Contoso Facilities open on its People tab: three people, the Add people button, and the Details and Projects tabs.',
      },
      {
        title: 'The company picker',
        body: '<p>People with two or more companies see a company picker in the top bar, after the search box. Administrators see every active company there. Pick one company and every list, count and figure is for that company. Pick <strong>All my companies</strong> to see everything again.</p>',
        image: 'admin-company-picker.webp',
        alt: 'The company picker open in the top bar: All my companies is ticked, then Contoso Engineering and Contoso Facilities.',
      },
      {
        title: 'Add a client',
        body: '<p>Open <strong>Admin</strong> → <strong>Third Party</strong> → <strong>Clients</strong> and click <strong>+ New client</strong>. Under <strong>Project access</strong>, use <strong>Add a project…</strong> for each project the client may open. <strong>Preview as client</strong> shows the Client portal as they see it. Nothing there is saved or sent.</p>',
        image: 'admin-client-access.webp',
        alt: 'The New client window: name, username, email and organisation, How will they get in?, and Project access with Add a project… and Preview as client.',
      },
      {
        title: 'Choose a client role',
        body: '<p>Pick one role for each project:</p><ul><li><strong>Viewer</strong> sees tasks and meetings and downloads reports.</li><li><strong>Contributor</strong> also comments, uploads documents and replies to invites.</li><li><strong>Approver</strong> also signs off.</li><li><strong>Custom</strong> gives only the boxes you tick.</li></ul>',
        image: 'admin-client-roles.webp',
        alt: 'Project access: Rig Inspection Portal has the role Approver with every box ticked; Support Desk Revamp has Custom with four boxes ticked.',
      },
      {
        title: 'Tidy the guest list',
        body: '<p>A guest is a person outside the company, named on tasks for the record. Guests never sign in. In <strong>Guest contacts</strong>, <strong>Retire</strong> hides a guest from picking and <strong>Use again</strong> brings them back. Tick guests of one company and click <strong>Merge…</strong> to make them one.</p>',
        image: 'admin-guest-merge.webp',
        alt: 'Guest contacts: two guests with nearly the same name are ticked and the Merge… button shows; each row has Edit and Retire.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Find a setting in System Settings',
    minutes: 4,
    body: '<p>For administrators: one page holds the company-wide settings, grouped by area.</p>',
    steps: [
      {
        title: 'Search for a setting',
        body: '<p>Open <strong>Admin</strong> → <strong>System Settings</strong>. Type a word in <strong>Find a setting…</strong>, in English or Arabic, to see the cards that match. <strong>Clear search</strong> shows all cards again. The cards sit in nine groups. Some cards open a page; others you change in place.</p>',
        image: 'admin-settings-search.webp',
        alt: 'System Settings with “weather” typed in the search box: only the Weather card in Company & people is left.',
      },
      {
        title: 'People, work and meetings',
        body: '<ul><li><strong>Company &amp; people</strong>: <strong>Companies</strong>, <strong>User Management</strong>, <strong>Accounts</strong>, <strong>Import</strong>, <strong>Weather</strong>.</li><li><strong>Work</strong>: <strong>Task carry-forward</strong>, <strong>Weekly management summary</strong>, <strong>KPI targets</strong>, <strong>Appreciations</strong>, <strong>Automatic rules</strong>.</li><li><strong>Meetings &amp; rooms</strong>: <strong>Meeting rooms</strong>, <strong>Manage rooms</strong>, <strong>Door screens</strong>, <strong>Meeting hours</strong>, <strong>Meeting reminders</strong>.</li></ul>',
        image: 'admin-settings-people.webp',
        alt: 'The group Company & people with its cards: Companies, User Management, Accounts, Import and Weather.',
      },
      {
        title: 'Notices, sign-in and AI',
        body: '<ul><li><strong>Notifications</strong>: <strong>Notification &amp; Scheduling</strong>, <strong>SMS</strong>, <strong>WhatsApp</strong>, <strong>Daily email</strong>.</li><li><strong>Security &amp; sign-in</strong>: <strong>Two-step sign-in</strong>.</li><li><strong>AI</strong>: <strong>AI Management</strong>, <strong>AI features</strong>.</li></ul>',
        image: 'admin-settings-notices.webp',
        alt: 'The group Notifications with the cards Notification & Scheduling, SMS and WhatsApp, each with its Open link.',
      },
      {
        title: 'Data, logs and learning',
        body: '<ul><li><strong>Data &amp; backups</strong>: <strong>Backups</strong>, <strong>Installed app</strong>, <strong>Data keeping</strong>, <strong>Current settings</strong>.</li><li><strong>Logs</strong>: <strong>Error log</strong>, <strong>Site alerts</strong>, <strong>Email log</strong>, <strong>SMS log</strong>, <strong>Audit log</strong>.</li><li><strong>Learning</strong>: <strong>Learning Hub</strong>.</li></ul>',
        image: 'admin-settings-data.webp',
        alt: 'The group Data & backups: the Backups card with the last good copy, then Installed app, Data keeping and Current settings.',
      },
    ],
  },
];

export const adminQuiz: StarterQuestion[] = [
  single(
    'You sign in as another person from User Management. How long can it last?',
    [
      right('One hour at most', 'Yes — then you are back in your own account.'),
      wrong('Until the person signs in', 'The person is not told, and their sign-in changes nothing.'),
      wrong('A full working day', 'It is much shorter: one hour.'),
      wrong('Until you close the browser', 'It ends after one hour, or when you click Back to my account.'),
    ],
    'Sign in as ends after one hour, or sooner when you click Back to my account.',
  ),
  single(
    'What happens when you archive a company?',
    [
      right('Its projects become archived', 'Yes — and people who belong only to it see an empty site.'),
      wrong('Its people are deleted', 'Nobody is deleted. They see an empty site until they get another company.'),
      wrong('Its projects move to another company', 'The projects stay with the company and become archived.'),
      wrong('Nothing changes until the next day', 'The projects become archived when you archive the company.'),
    ],
    'Archiving a company archives its projects. Unarchive brings the company back.',
  ),
  single(
    'Where do you open the Companies page?',
    [
      right('In System Settings, in the group Company & people', 'Yes — the Companies card is in the first group.'),
      wrong('In your account menu', 'The account menu holds your own choices, such as Manager View.'),
      wrong('In Third Party', 'Third Party holds Clients and Guest contacts.'),
      wrong('In the company picker in the top bar', 'The picker only chooses which company you see.'),
    ],
    'Companies is a card in System Settings, in the group Company & people.',
  ),
];

export const adminNotifyGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'The Notification & Scheduling centre',
    minutes: 5,
    body: '<p>For administrators: one page sets when and how the company’s reminders and notices go out.</p>',
    steps: [
      {
        title: 'Open the centre',
        body: '<p>Open <strong>System Settings</strong>, go to the group <strong>Notifications</strong> and click <strong>Open Notification &amp; Scheduling</strong>. If the site has two or more companies, choose one in the <strong>Company</strong> drop-down at the top. Each of the eight tabs then sets that company.</p>',
        image: 'admin-notify-centre.webp',
        alt: 'The top of Notification & Scheduling: the Company drop-down, a note about a holiday date to confirm, and the eight tabs.',
      },
      {
        title: 'Working time and Holidays',
        body: '<p>In <strong>Working time</strong>, set <strong>Working days</strong>, <strong>Day starts</strong> and <strong>Day ends</strong>, then click <strong>Save working time</strong>.</p><p>In <strong>Holidays</strong>, use <strong>Add a day off</strong>. Switch on <strong>Every year</strong> for a day that comes back each year.</p>',
        image: 'admin-notify-time.webp',
        alt: 'The Working time tab: Sunday to Thursday are chosen, the day starts at 08:00 and ends at 17:00, and the week starts on Sunday.',
      },
      {
        title: 'Set the reminders',
        body: '<p>In <strong>Reminders</strong>, switch each kind on or off. Under <strong>Required for everyone</strong>, choose the kinds people can’t turn off in the app or on the phone; email stays their choice.</p><p><strong>Reminder schedules</strong> set the working days before and after the due day.</p>',
        image: 'admin-notify-reminders.webp',
        alt: 'The Reminders tab: a switch for each kind of reminder and, below, the ticks under Required for everyone.',
      },
      {
        title: 'Escalations and Inactivity',
        body: '<p><strong>Escalations</strong> sends an overdue task to the project’s managers, then to more people if it is still overdue. Only working days count.</p><p><strong>Inactivity</strong> reminds the assignees of a task with no activity, and later the project’s managers too.</p>',
        image: 'admin-notify-escalations.webp',
        alt: 'The Escalations tab: step 1 after 3 working days, step 2 after 5 more, who step 2 goes to, and approvals waiting too long.',
      },
      {
        title: 'Choose the quiet hours',
        body: '<p>In <strong>Quiet hours</strong>, keep the time outside working hours, or choose <strong>Every night between two times</strong>. In quiet hours the bell still fills; phone pushes and emails wait, then go as one message. Two switches let meeting reminders, @mentions and direct messages come through.</p>',
        image: 'admin-notify-quiet.webp',
        alt: 'The Quiet hours tab: Outside working hours is chosen, and two switches let meeting reminders, @mentions and direct messages come through.',
      },
      {
        title: 'Channels and Preview',
        body: '<p><strong>Channels</strong> sets where each kind of notice goes at first: <strong>In the app</strong>, <strong>Phone</strong>, <strong>Email</strong>. Below it, <strong>Send meeting reminders</strong> and up to 5 <strong>Reminder times</strong> are the same for every company.</p><p>In <strong>Preview</strong>, choose a person to see their next 7 days.</p>',
        image: 'admin-notify-channels.webp',
        alt: 'The Channels tab: a list of notices with switches for In the app, Phone and Email; two kinds are marked Required.',
      },
    ],
  },
];

export const adminNotifyQuiz: StarterQuestion[] = [
  single(
    'A kind of reminder is under “Required for everyone”. What can a person still choose?',
    [
      right('Whether they get it by email', 'Yes — email stays their choice.'),
      wrong('Whether they see it in the app', 'They can’t turn off the notice in the app.'),
      wrong('Whether it comes to their phone', 'They can’t turn off the phone push.'),
      wrong('Nothing at all', 'One thing stays their choice: email.'),
    ],
    'People can’t turn off the in-app notice or the phone push of a required reminder; email stays their choice.',
  ),
  single(
    'Which days count for escalations?',
    [
      right('Working days only', 'Yes — weekends and holidays don’t count.'),
      wrong('Every day of the week', 'Weekends don’t count.'),
      wrong('Working days and holidays', 'Holidays don’t count.'),
      wrong('Only the days the person signed in', 'Signing in does not matter. The company’s working days count.'),
    ],
    'Escalations count working days only, so set Working time and Holidays first.',
  ),
  single(
    'What happens to phone pushes and emails during quiet hours?',
    [
      right('They wait, then go as one message', 'Yes — and the bell still fills meanwhile.'),
      wrong('They are deleted', 'Nothing is lost. They wait.'),
      wrong('They go out as usual', 'Then the hours would not be quiet.'),
      wrong('They go to the person’s manager', 'They stay for the same person and go later.'),
    ],
    'In quiet hours the bell still fills; phone pushes and emails wait and then go as one message.',
  ),
];

export const adminAiGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'AI Management: providers, models and features',
    minutes: 5,
    body: '<p>For administrators. Open <strong>Admin</strong> → <strong>AI Management</strong>. Changes apply at once, and every change is recorded in the audit log.</p>',
    steps: [
      {
        title: 'Tiles and tabs',
        body: '<p>Four tiles at the top show <strong>Providers connected</strong>, <strong>Models people can use</strong>, <strong>Chat model now</strong> and <strong>AI features on</strong>. Problems show under <strong>Needs attention</strong>. Below are seven tabs: <strong>Providers</strong>, <strong>Models</strong>, <strong>Defaults</strong>, <strong>Features</strong>, <strong>Usage</strong>, <strong>Feedback</strong> and <strong>Quality check</strong>.</p>',
        image: 'admin-ai-tiles.webp',
        alt: 'The top of AI Management: four tiles (1 provider working, 3 models, the chat model, 13 of 15 features on) and the seven tabs.',
      },
      {
        title: 'Connect a provider',
        body: '<p>In <strong>Providers</strong>, go to <strong>Connect a provider</strong>. Choose the <strong>Service</strong>, type a <strong>Name</strong> and paste the <strong>API key</strong>. Click <strong>Connect &amp; load models</strong>. The models load by themselves and a recommended one is switched on. The key is stored encrypted and never shown again.</p>',
        image: 'admin-ai-connect.webp',
        alt: 'The Connect a provider form: Service, Name, an empty API key box and the Connect & load models button; the address is covered.',
      },
      {
        title: 'Read the status',
        body: '<p>Each provider card shows one status: <strong>Working</strong>, <strong>Not checked yet</strong>, <strong>Problem</strong> or <strong>Switched off</strong>. <strong>Refresh models</strong> reads the provider’s list of models again. <strong>Replace</strong> puts in a new key. <strong>Connect another</strong> adds one more provider.</p>',
        image: 'admin-ai-status.webp',
        alt: 'A provider card marked Working: 3 models on, last loaded 10 minutes ago, with Replace, Refresh models and Delete; the address and key are covered.',
      },
      {
        title: 'Models and Defaults',
        body: '<p>In <strong>Models</strong>, switch on the models people can use. <strong>Test</strong> checks that one answers.</p><p>In <strong>Defaults</strong>, “Automatic — …” uses the recommended model. <strong>A model for each job</strong> sets others for short answers or reports. With an <strong>Embeddings</strong> model, MICO AI also finds tasks by meaning.</p>',
        image: 'admin-ai-defaults.webp',
        alt: 'The Defaults tab: a model for Chat, OCR, Embeddings, Vision and Document Processing, and below, A model for each job.',
      },
      {
        title: 'Switch the features',
        body: '<p><strong>Features</strong> has five groups: <strong>Daily work</strong>, <strong>Projects</strong>, <strong>Meetings</strong>, <strong>Rooms</strong>, <strong>Language &amp; files</strong>. Changes save at once, for everyone. Only <strong>Weekly early-warning notice</strong> and <strong>Monthly room usage email</strong> start off. Every feature also needs a chat model.</p>',
        image: 'admin-ai-features.webp',
        alt: 'The Features tab: the groups Daily work and Meetings, with a switch for each AI feature and how many are on.',
      },
      {
        title: 'Prep brief by company',
        body: '<p>Under <strong>Meetings</strong>, <strong>Prep brief by company</strong> has a tick for each company. It shows only when <strong>Meeting prep brief</strong> is on and the site has more than one company. It is the only AI switch set per company.</p>',
        image: 'admin-ai-brief.webp',
        alt: 'Prep brief by company: a tick for Contoso Engineering and a tick for Contoso Facilities.',
      },
      {
        title: 'Usage, Feedback and Quality check',
        body: '<p><strong>Usage</strong> shows how often each AI feature is used, fails or is slow. <strong>Feedback</strong> shows which answers people found helpful.</p><p>In <strong>Quality check</strong>, choose up to 3 models and click <strong>Run the quality check</strong> to compare their answers.</p>',
        image: 'admin-ai-usage.webp',
        alt: 'The Usage tab: 20 requests in 30 days, 0% failed, the average time, and tables by feature and by model.',
      },
    ],
  },
];

export const adminAiQuiz: StarterQuestion[] = [
  single(
    'Which two AI features start switched off?',
    [
      right('Weekly early-warning notice and Monthly room usage email', 'Yes — every other feature starts on.'),
      wrong('Morning brief and Catch me up', 'Both start on, in the group Daily work.'),
      wrong('Translate with AI and Read files with AI', 'Both start on, in the group Language & files.'),
      wrong('Smart reply and Smart scheduling', 'Both start on.'),
    ],
    'Only Weekly early-warning notice and Monthly room usage email start off.',
  ),
  single(
    'A feature is switched on in Features, but it does nothing. What else does every AI feature need?',
    [
      right('A chat model', 'Yes — connect a provider and switch on a chat model.'),
      wrong('A tick for each company', 'Only Prep brief by company has ticks per company.'),
      wrong('A restart of the site', 'Changes apply at once, with no restart.'),
      wrong('A second administrator to approve it', 'No approval is needed. Changes save at once.'),
    ],
    'Every AI feature also needs a chat model.',
  ),
  single(
    'Where is the Test button in AI Management?',
    [
      right('On each model, in the Models tab', 'Yes — it checks that the model answers.'),
      wrong('On each provider card', 'A provider card shows a status and Refresh models, not Test.'),
      wrong('In the Defaults tab', 'Defaults only chooses a model for each kind of work.'),
      wrong('In the Features tab', 'Features only switches features on or off.'),
    ],
    'Test is on each model in the Models tab.',
  ),
];

export const adminMonthlyGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Set up monthly reports',
    minutes: 5,
    body: '<p>For administrators: choose the report templates, who writes and reviews each report, and who gets the finished report.</p>',
    steps: [
      {
        title: 'Open the setup page',
        body: '<p>In the side menu, under <strong>Admin</strong> and then <strong>Reporting</strong>, open <strong>Monthly reports setup</strong>. The page has three tabs: <strong>Templates</strong>, <strong>Assignments</strong> and <strong>Settings &amp; distribution</strong>.</p>',
        image: 'admin-monthly-setup.webp',
        alt: 'Monthly reports setup, open from Admin → Reporting: the tabs Templates, Assignments and Settings & distribution, and two templates.',
      },
      {
        title: 'Import a ready-made template',
        body: '<p>On <strong>Templates</strong>, open <strong>Ready-made templates</strong>. Choose the language under <strong>Written in</strong>. Click <strong>Preview</strong> to look at one, then <strong>Import</strong> — or <strong>Import all</strong>. An imported template is published and ready to assign.</p>',
        image: 'admin-monthly-import.webp',
        alt: 'Ready-made templates: English or Arabic, a search box, Import all, and cards such as HR, Finance and IT monthly report with Preview and Import.',
      },
      {
        title: 'Find a ready-made template',
        body: '<p>There are 24 ready-made templates, such as Construction site, Maintenance, Tenders and estimation, and Document control. Type in <strong>Find a template</strong> to search them. Templates you imported before stay as they are; import one again to get its new version.</p>',
        image: 'admin-monthly-find.webp',
        alt: 'The Ready-made templates with “site” typed in Find a template, and the templates that match.',
      },
      {
        title: 'Build your own template',
        body: '<p>Or click <strong>New template</strong>, then <strong>Create template</strong>. In the builder, use <strong>Add section</strong> and <strong>Add field</strong>: <strong>Short text</strong>, <strong>Number</strong>, <strong>Table</strong> and more. <strong>Save draft</strong> keeps your work. <strong>Publish</strong> makes a new version. <strong>Versions</strong> lists the older ones.</p>',
        image: 'admin-monthly-builder.webp',
        alt: 'The template builder: the section “Progress against the plan” with its first field on the left, and the Preview on the right.',
      },
      {
        title: 'Create an assignment',
        body: '<p>On <strong>Assignments</strong>, click <strong>New assignment</strong>. Choose the <strong>Template</strong>, the <strong>Projects</strong> and <strong>Departments</strong>, <strong>Who writes the report</strong> and <strong>Who reviews it</strong>. Set <strong>Opens on day</strong> and <strong>Due on day</strong>, then click <strong>Create assignment</strong>.</p>',
        image: 'admin-monthly-assign.webp',
        alt: 'The New assignment window: the template, the project Warehouse Wi-Fi, two writers, one reviewer, opens on day 20 and due on day 5.',
      },
      {
        title: 'Reviewers and open reports',
        body: '<p>Tick <strong>Also the Managers of the project’s or department’s company</strong> to add them as reviewers. Each assignment card has <strong>Pause</strong> or <strong>Resume</strong>, and lists its open reports. A writer sees <strong>Fill in</strong>, which opens that one report.</p>',
        image: 'admin-monthly-cards.webp',
        alt: 'Two assignment cards with their open reports: one has Open for each report, the other has Fill in; both have Edit and Pause.',
      },
      {
        title: 'Building and sending',
        body: '<p>On <strong>Settings &amp; distribution</strong>, set <strong>Put together on day</strong>, <strong>Build automatically</strong>, <strong>Send automatically</strong>, <strong>Attach PDF</strong> and <strong>Add the AI summary to automatic builds</strong>. Choose the readers under <strong>Who gets it</strong> and <strong>Copies (CC)</strong>. Click <strong>Save settings</strong>.</p>',
        image: 'admin-monthly-send.webp',
        alt: 'Settings & distribution: Put together on day 10, the switches Build automatically, Send automatically and Attach PDF, and the lists Who gets it and Copies (CC).',
      },
    ],
  },
];

export const adminMonthlyQuiz: StarterQuestion[] = [
  single(
    'Where do you choose who writes and who reviews a monthly report?',
    [
      right('In an assignment, on the Assignments tab', 'Yes — New assignment has Who writes the report and Who reviews it.'),
      wrong('In the template builder', 'The builder holds sections and fields, not people.'),
      wrong('On the Settings & distribution tab', 'That tab decides who gets the finished report.'),
      wrong('In each person’s own Settings', 'People don’t choose this themselves.'),
    ],
    'An assignment joins a template to projects or departments, their writers and their reviewers.',
  ),
  single(
    'You created a template but no assignment. What happens?',
    [
      right('Nothing opens: no report, reminder or email', 'Yes — an assignment is needed first.'),
      wrong('Every project gets a report', 'Only projects in an assignment get one.'),
      wrong('Administrators write the reports', 'Writers are chosen in an assignment.'),
      wrong('The template is deleted', 'The template stays; it just isn’t used yet.'),
    ],
    'Nothing opens until there is an assignment.',
  ),
  single(
    'What does the Fill in button on an assignment card do?',
    [
      right('It opens that one report for its writer', 'Yes — each project or department is filled in separately.'),
      wrong('It fills in every report at once', 'Each report is filled in and sent on its own.'),
      wrong('It sends the finished report to the readers', 'Sending is set on Settings & distribution.'),
      wrong('It pauses the assignment', 'Pause does that.'),
    ],
    'Fill in opens one open report; only a writer of that report sees it.',
  ),
];

export const adminMessagesGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'SMS, WhatsApp, Weather and the email log',
    minutes: 5,
    body: '<p>For administrators: the switches for text messages, WhatsApp and the weather, and the list of emails the site sent.</p>',
    steps: [
      {
        title: 'Add an SMS gateway',
        body: '<p>In <strong>System Settings</strong>, under <strong>Notifications</strong>, click <strong>Open SMS</strong>. In <strong>Gateways</strong>, click <strong>Add gateway</strong> and fill in its details. You can have up to five. Then click <strong>Test SMS</strong> on its row and send a test to your phone.</p>',
        image: 'admin-sms-gateway.webp',
        alt: 'The Add gateway window: Name, Server address, Username, Password and the optional Webhook signing key; the server address is covered.',
      },
      {
        title: 'Switch SMS alerts on',
        body: '<p>The <strong>SMS alerts</strong> switch works only after a test was accepted. Under <strong>What sends an SMS</strong>, turn on the kinds you want. In <strong>Allowed countries</strong>, tick the countries and click <strong>Save countries</strong>. <strong>Open SMS log</strong> shows every text sent.</p>',
        image: 'admin-sms-on.webp',
        alt: 'The SMS page: SMS alerts are on, the phone status is online, and the gateway “Office phone” has a Test SMS button.',
      },
      {
        title: 'Set up WhatsApp',
        body: '<p>Under <strong>Notifications</strong>, click <strong>Open WhatsApp</strong>. Follow <strong>Set up WhatsApp, step by step</strong>: each step ticks itself when it is done. After a test message went, turn on <strong>WhatsApp alerts</strong>. Under <strong>Message kinds</strong>, choose what is sent.</p>',
        image: 'admin-whatsapp.webp',
        alt: 'Set up WhatsApp, step by step: seven steps, the first one open with what to do at Meta, and 0 of 6 done.',
      },
      {
        title: 'Each person’s own choice',
        body: '<p>Each person opens <strong>Settings</strong>, then <strong>Notifications</strong>. Under <strong>What reaches you</strong>, on the row <strong>Super Urgent tasks</strong>, they switch on <strong>SMS</strong>, <strong>WhatsApp</strong> or both. These columns show only while the site sends them. A mobile number in the profile is needed.</p>',
        image: 'admin-sms-own.webp',
        alt: 'Settings → Notifications: on the row Super Urgent tasks, the switch in the SMS column is on.',
      },
      {
        title: 'Show the weather',
        body: '<p>In <strong>System Settings</strong>, under <strong>Company &amp; people</strong>, click <strong>Open Weather</strong>. Turn on <strong>Show the weather</strong>. Click <strong>Set city</strong> for each company and building: no city, no weather. It shows on the top bar and on the door screens.</p>',
        image: 'admin-weather.webp',
        alt: 'The Weather page: Show the weather is on, Contoso Engineering has Muscat, and Salalah is found for Contoso Facilities.',
      },
      {
        title: 'Read the email log',
        body: '<p>Under <strong>Logs</strong>, click <strong>Open Email log</strong>. It lists every email of the last 90 days with a status, such as <strong>Sent</strong>, <strong>Delivered</strong>, <strong>Bounced</strong> or <strong>Failed</strong>. On a failed row, click <strong>Send again</strong>.</p>',
        image: 'admin-email-log.webp',
        alt: 'The Email log filtered by Failed: one email of meeting minutes, the reason it failed, and the Send again button.',
      },
    ],
  },
];

export const adminMessagesQuiz: StarterQuestion[] = [
  single(
    'When can the SMS alerts switch be turned on?',
    [
      right('After a gateway is added and a test SMS was accepted', 'Yes — both are needed first.'),
      wrong('At any time', 'Without a gateway and a test it stays off.'),
      wrong('Only after WhatsApp is set up', 'SMS doesn’t need WhatsApp.'),
      wrong('After every person adds a mobile number', 'Numbers matter for each person, not for the switch.'),
    ],
    'SMS stays off until a gateway exists and a test SMS was accepted.',
  ),
  single(
    'A company has no city on the Weather page. What do its people see?',
    [
      right('No weather', 'Yes — no city, no weather.'),
      wrong('The weather of the nearest city', 'The site doesn’t guess a city.'),
      wrong('The weather of another company', 'Each company uses its own city.'),
      wrong('An error message', 'Nothing is shown; it is not an error.'),
    ],
    'An administrator sets a city for each company; without one, no weather is shown.',
  ),
  single(
    'How long does the Email log keep emails?',
    [
      right('90 days', 'Yes — and a failed email can be sent again.'),
      wrong('7 days', 'It keeps them longer: 90 days.'),
      wrong('30 days', '30 days is the Error Log.'),
      wrong('One year', 'One year is the Audit Logs.'),
    ],
    'The Email log shows every email of the last 90 days.',
  ),
];

export const adminLogsGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Error Log and Audit Logs',
    minutes: 4,
    body: '<p>For administrators: two lists that show what went wrong on the site and who changed what.</p>',
    steps: [
      {
        title: 'Open the Error Log',
        body: '<p>Click your picture at the top, then <strong>Error Log</strong>. It lists what went wrong in people’s browsers and on the server, kept 30 days. Choose <strong>Today</strong>, <strong>7 days</strong> or <strong>30 days</strong>, a kind such as <strong>Errors</strong> or <strong>Slow</strong>, or type in the search box.</p>',
        image: 'admin-error-log.webp',
        alt: 'The Error Log: Today, 7 days or 30 days, the kinds with their counts, the search box, and the first errors in the list.',
      },
      {
        title: 'Mark as fixed or delete',
        body: '<p>Open a row to see its details, then click <strong>Mark as fixed</strong>. It is hidden until it happens again in a newer version. To remove rows, tick them and click <strong>Delete</strong>. This can’t be undone.</p>',
        image: 'admin-error-fixed.webp',
        alt: 'One error opened: where it happened, its latest occurrences with who saw it, and the Mark as fixed button.',
      },
      {
        title: 'Export the log',
        body: '<p>Click <strong>Export</strong> at the top right to save the log as a file. Choose all errors of the last 30 days, or only what is shown now with your filters. Each comes as a PDF or as a text file (.md) — useful to send to the person who looks after the site.</p>',
        image: 'admin-error-export.webp',
        alt: 'The Export menu of the Error Log: all errors of 30 days, or only what is shown now, each as .pdf or .md.',
      },
      {
        title: 'Collecting and site alerts',
        body: '<p>In <strong>System Settings</strong>, under <strong>Logs</strong>, the <strong>Error log</strong> card has the switch <strong>Collect browser errors</strong>. Off: pages stop sending; server errors are still kept. On the <strong>Site alerts</strong> card, <strong>Alert when errors pile up</strong> warns administrators by SMS and email.</p>',
        image: 'admin-site-alerts.webp',
        alt: 'The Error log card with the switch Collect browser errors, and the Site alerts card with Alert when errors pile up and its three limits.',
      },
      {
        title: 'Open Audit Logs',
        body: '<p>Click your picture, then <strong>Audit Logs</strong>. The page shows who did what, from where, and what changed. Filter by module (<strong>All modules</strong>), by person (<strong>Anyone</strong>) and by the <strong>From</strong> and <strong>To</strong> dates. <strong>Clear</strong> resets the filters.</p>',
        image: 'admin-audit-filters.webp',
        alt: 'Audit Logs: the filters All modules, Anyone, From and To, and the first entries of the list.',
      },
      {
        title: 'Read the audit list',
        body: '<p>The columns are <strong>When</strong>, <strong>Who</strong>, <strong>Action</strong>, <strong>Module</strong>, <strong>Entity</strong>, <strong>Changes</strong> and <strong>IP address</strong>. At the bottom, click <strong>Load older entries</strong>. Entries are kept for one year. The page has no export button.</p>',
        image: 'admin-audit-list.webp',
        alt: 'The audit list with the columns When, Who, Action, Module, Entity and Changes, for example a room booked and a building created.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'System Usage',
    minutes: 3,
    body: '<p>For administrators: see how much hosting space the site uses and where it goes.</p>',
    steps: [
      {
        title: 'Open System Usage',
        body: '<p>In the side menu, under <strong>Admin</strong>, open <strong>System Usage</strong>. It shows the hosting space this site uses, how it grows and what uses it. It shows storage only, not processor or memory.</p>',
        image: 'admin-usage-page.webp',
        alt: 'System Usage opened from the Admin group: 756 MB used, split into files, database, backups and application.',
      },
      {
        title: 'Type your plan size',
        body: '<p>The server can’t read your hosting plan by itself. Type its storage in <strong>Hosting plan storage (GB)</strong> and click <strong>Save plan size</strong>. The <strong>Hosting space</strong> card then shows how much is used and how much is left.</p>',
        image: 'admin-usage-plan.webp',
        alt: 'The Hosting space card after a plan of 2 GB was saved: 36.9% is used and 1.26 GB is left.',
      },
      {
        title: 'See what uses the space',
        body: '<p><strong>What the space is used by</strong> splits the space into <strong>Files</strong>, <strong>Database</strong>, <strong>Backups</strong> and <strong>Application</strong>. <strong>Growth</strong> shows the change each week. Its chart starts when there are two days of records.</p>',
        image: 'admin-usage-kinds.webp',
        alt: 'The space split into Files, Database, Backups and Application, and the Growth chart of the last six weeks.',
      },
      {
        title: 'Find the biggest users',
        body: '<p>Look at <strong>Space by module</strong>, <strong>Space by company</strong> and <strong>Space by person</strong>. In <strong>Where the space goes</strong>, filter by <strong>Company</strong>, <strong>Person</strong>, <strong>Module</strong>, <strong>From</strong> and <strong>To</strong>; <strong>Clear filters</strong> resets. Click <strong>Refresh</strong> to count again.</p>',
        image: 'admin-usage-who.webp',
        alt: 'Where the space goes: the filters, the space of each module, and the tables Space by company and Space by person.',
      },
      {
        title: 'The 80% and 90% notices',
        body: '<p>After you save the plan size, administrators get a notice and an email when 80% of the space is used, and again at 90%. Then free some space or get a bigger hosting plan.</p>',
        image: 'admin-usage-warning.webp',
        alt: 'The Hosting space card at 82%: the bar has turned orange and the message says to plan ahead.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Backups and restore',
    minutes: 5,
    body: '<p>For administrators: make copies of the whole site, and bring one back if something goes badly wrong.</p>',
    steps: [
      {
        title: 'Make a copy now',
        body: '<p>In the side menu, under <strong>Admin</strong>, open <strong>Backups</strong> and click <strong>Back up now</strong>. It takes a few minutes; you can leave the page. A copy holds the whole database and every uploaded file, but not the server’s settings.</p>',
        image: 'admin-backups-now.webp',
        alt: 'The Backups page: the Back up now button and the Status cards with the last backup, the copies kept and the check of the newest copy.',
      },
      {
        title: 'Automatic copies and Google Drive',
        body: '<p>In <strong>Settings</strong>, turn on <strong>Make backups automatically</strong>. Choose <strong>How often</strong>, from every hour to once a month, and how many copies to keep. Then <strong>Save backup settings</strong>.</p><p>To keep copies outside the server too, click <strong>Connect Google Drive</strong>.</p>',
        image: 'admin-backups-auto.webp',
        alt: 'The backup settings: Make backups automatically is ticked, How often is Every hour, and below are the numbers of copies to keep and Google Drive.',
      },
      {
        title: 'Check or download a copy',
        body: '<p>In <strong>Copies</strong>, each row has <strong>Restore</strong>, <strong>Download</strong>, <strong>Check this copy</strong> and <strong>Delete</strong>. Every new copy is checked by itself. A copy marked <strong>Damaged</strong> can’t be restored. The only good copy can’t be deleted. Downloads are recorded in the audit log.</p>',
        image: 'admin-backups-copies.webp',
        alt: 'The list of copies, each marked Checked, with the buttons Restore, Download, Check this copy and Delete; the first is a safety backup.',
      },
      {
        title: 'Choose what to restore',
        body: '<p>Click <strong>Restore</strong> on a copy. Under <strong>What to restore</strong>, choose <strong>Everything</strong>, <strong>Only the database</strong> or <strong>Only chosen files</strong>.</p><p>With <strong>Only chosen files</strong>, tick the files you need; <strong>Show only files that are missing now</strong> helps to find them. The site stays open and the database is not changed.</p>',
        image: 'admin-backups-files.webp',
        alt: 'Restore this copy? with Only chosen files selected: the search box, Show only files that are missing now, and two files ticked.',
      },
      {
        title: 'What a restore does',
        body: '<p><strong>Restore</strong> opens <strong>Restore this copy?</strong>. Read it with care. With <strong>Everything</strong>, the whole site goes back to the copy’s date. Everything added or changed after that is lost: tasks, comments, files, meetings and people. The site pauses for a few minutes, then everyone signs in again.</p>',
        image: 'admin-backups-restore.webp',
        alt: 'Restore this copy? with Everything selected: the red warning that the whole site goes back, and what is lost.',
      },
      {
        title: 'Confirm, or keep today’s data',
        body: '<p>First a safety backup of today’s data is made. If the restore fails, it is put back. Type RESTORE in capital letters under <strong>Type RESTORE to confirm</strong>, then <strong>Your password</strong>. Click <strong>Restore this copy</strong> — or <strong>Keep today’s data</strong> to cancel.</p>',
        image: 'admin-backups-confirm.webp',
        alt: 'The end of the restore window: RESTORE is typed, the password box is still empty, and the buttons are Keep today’s data and Restore this copy.',
      },
      {
        title: 'During and after a restore',
        body: '<p>While it runs, every page shows <strong>The site is being restored</strong> and opens again by itself. Afterwards, <strong>Restore history</strong> lists each restore: its date, its result such as <strong>Restored</strong> or <strong>Failed and undone</strong>, and who started it.</p>',
        image: 'admin-backups-history.webp',
        alt: 'Restore history with one line: the date, the result Restored, the copy that was used and who started it.',
      },
    ],
  },
];

export const adminLogsQuiz: StarterQuestion[] = [
  single(
    'How long are the Error Log and the Audit Logs kept?',
    [
      right('Error Log 30 days, Audit Logs one year', 'Yes — the audit entries stay much longer.'),
      wrong('Both for 90 days', '90 days is the Email log.'),
      wrong('Error Log one year, Audit Logs 30 days', 'It is the other way round.'),
      wrong('Both for ever', 'Old entries are removed.'),
    ],
    'The Error Log keeps 30 days; the Audit Logs keep one year.',
  ),
  single(
    'You click Mark as fixed on an error. What happens to it?',
    [
      right('It is hidden until it happens again in a newer version', 'Yes — it comes back only if it returns.'),
      wrong('It is deleted for good', 'Delete does that; marking only hides it.'),
      wrong('The site repairs the problem', 'Marking doesn’t repair anything.'),
      wrong('It moves to the Audit Logs', 'The two lists are separate.'),
    ],
    'A row marked as fixed is hidden until the error happens again in a newer version.',
  ),
  single(
    'When do administrators get a notice about hosting space?',
    [
      right('At 80% used, and again at 90%', 'Yes — once the plan size is saved.'),
      wrong('Only when the space is full', 'The notices come earlier.'),
      wrong('Every day', 'There is no daily notice.'),
      wrong('At 50% used', 'The marks are 80% and 90%.'),
    ],
    'With the plan size saved, a notice and an email go out at 80% and at 90%.',
  ),
  single(
    'What does a backup copy hold?',
    [
      right('The whole database and every uploaded file', 'Yes — but not the server’s settings.'),
      wrong('Only the tasks', 'It holds the whole site’s data.'),
      wrong('Only the uploaded files', 'The database is in it too.'),
      wrong('The server’s settings only', 'Those are not in a copy.'),
    ],
    'A copy holds the whole database and every uploaded file.',
  ),
  single(
    'You restore everything from a copy. What happens to work added after the copy was made?',
    [
      right('It is lost: tasks, comments, files, meetings and people', 'Yes — the whole site goes back to the copy’s date.'),
      wrong('It is kept and joined with the copy', 'A restore doesn’t join anything.'),
      wrong('Only files are lost', 'Everything newer is lost, not only files.'),
      wrong('Each person chooses what to keep', 'Nobody chooses; the whole site goes back.'),
    ],
    'Restoring everything puts the whole site back to the copy’s date; newer work is lost.',
  ),
  single(
    'What must you fill in before Restore this copy can be clicked?',
    [
      right('The word RESTORE in capital letters and your password', 'Yes — both, so a restore never starts by mistake.'),
      wrong('Only your password', 'The word RESTORE is needed too.'),
      wrong('The date of the copy', 'The window shows the date; you don’t type it.'),
      wrong('Nothing — one click is enough', 'The button stays off until both are filled in.'),
    ],
    'Restore needs the word RESTORE and the administrator’s own password. Keep today’s data cancels.',
  ),
];

export const portalLinkGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'A project shared by link',
    minutes: 3,
    body: '<p>For clients who get a project link by email instead of an account.</p>',
    steps: [
      {
        title: 'A link in an email',
        body: '<p>Sometimes the team shares a project with you by a link in an email. You need no account and no password. Open the link. Forwarding the email doesn’t give anyone else access.</p>',
        image: 'shared-email.webp',
        alt: 'The email a client gets: who shared which project, the View the project button, and how the page is kept private.',
      },
      {
        title: 'Get your code',
        body: '<p>Type the <strong>Email address</strong> the project was shared with and click <strong>Email me a code</strong>. A 6-digit code arrives; it lasts 10 minutes. Type it and click <strong>Open the project</strong>. This device then stays signed in for 30 days.</p>',
        image: 'shared-code.webp',
        alt: 'View a shared project: the Email address box and the Email me a code button.',
      },
      {
        title: 'What the page shows',
        body: '<p>From top to bottom: <strong>Progress</strong>, <strong>Timeline</strong>, <strong>Milestones</strong>, <strong>Tasks</strong>, <strong>Meeting minutes</strong> and, when there are some, <strong>Inspection reports</strong>. Each minutes item and each inspection report has <strong>Download PDF</strong>.</p>',
        image: 'shared-page.webp',
        alt: 'A shared project’s page: Progress at 30%, the Timeline, the Milestones, and the Tasks with their status and due dates.',
      },
      {
        title: 'Read-only, in your language',
        body: '<p>You can look and download, but not change anything. The language button at the top switches between English and Arabic. If you see <strong>How to use this page (video)</strong>, click it for help. On a shared computer, click <strong>Sign out</strong> at the bottom.</p>',
        image: 'shared-language.webp',
        alt: 'The top of a shared project’s page with the language button open: English and Arabic.',
      },
      {
        title: 'If the link stops working',
        body: '<p>If you see <strong>This link no longer works</strong>, your access was removed or a new link was sent. Ask the person who shared the project with you to send a new one.</p>',
        image: 'shared-stopped.webp',
        alt: 'The message This link no longer works, which says to ask the person who shared the project for a new one.',
      },
    ],
  },
];

export const portalLinkQuiz: StarterQuestion[] = [
  single(
    'How do you open a project that was shared with you by a link?',
    [
      right('Type your email address, then the 6-digit code emailed to you', 'Yes — the code lasts 10 minutes and the device stays signed in 30 days.'),
      wrong('Create an account with a password', 'No account or password is needed.'),
      wrong('Forward the email to a colleague', 'Forwarding gives no one else access.'),
      wrong('Ask for the team’s password', 'The page never asks for a password.'),
    ],
    'A shared project opens with a one-time code sent to the email address it was shared with.',
  ),
];
