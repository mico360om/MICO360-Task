import type { StarterCourse, StarterLesson, StarterModule } from './starter-types';
import { grown, multiple, order, quiz, right, single, trueFalse, video, wrong } from './starter-helpers';
import * as rev11 from './starter-rev11';
import * as rev21 from './starter-rev21';

/**
 * The starter courses (owner answer 3, ruling R17; simplified 12 Nov; one course 13 Nov). Since 1.23.30 (revision 3)
 * the staff have ONE built-in course, "MICO360 Tasks User Training": a module for each part of the site, in the
 * owner's order (Getting started first, Reports and Admin settings for administrators), built from the eleven short
 * courses of 1.23.27 with the duplicates removed (the coverage table is in the lane ledger). Each module opens with its
 * training video (a lesson hidden from learners until an administrator pastes the owner's YouTube / Vimeo link — R2,
 * R4), then step-by-step guides with screenshots of the real website, then a short single-choice quiz. Clients keep
 * their own guide, "Client portal basics", which now gives a certificate too (D1, C3).
 * Loaded once by training-starter.ts and brought up to date there for courses nobody has edited (R1); a site that
 * loaded the short courses gets the one course from the one-course conversion. Every lesson keeps its 1.23.27 title,
 * so a lesson moved into its module keeps its id (and everyone's progress). The pictures are in
 * backend/assets/training/starter (the capture script is in the lane ledger). Keys never change once shipped; a
 * lesson's earlier titles are kept in `was`. No downloads: the old how-to slide PDFs are gone (1.23.25).
 */

/**
 * Raised whenever this content changes, so sites update the starter courses nobody edited (R1). 4 (1.23.33): the
 * pictures retaken with sample names only, and the words checked against the site of 1.23.32.
 * 5 (1.23.36): pictures for the steps that had none (where a real screen exists).
 * 6 (1.24.5): "Change the columns" retaken on the compact Manage columns table (1.23.37).
 * 7 (Learning Hub review, Dec 2026, after 1.31.0): the words and pictures checked against the site of 1.31.0, and
 * short lessons for what came since — meeting rooms (a new module for all staff and one for administrators, both
 * hidden while rooms are turned off), bookmarks, Excel/CSV import, phone notices, the calendar link and Your devices,
 * working on a meeting together (co-organizers, history, Import from previous MOM), appreciations and two-step
 * sign-in. Every lesson that was there keeps its title, so everyone's progress stays.
 * 8 (Manager role, 10 Dec 2026): the people lessons name the new Manager role.
 * 9 (12 Dec 2026): two-step sign-in is for admins and Managers (the sign-in and admin lessons say so).
 * 10 (21 Dec 2026): the side menu in its new groups, and the new AI Management page (words and pictures).
 * 11 (23 Dec 2026, the Learning Hub video plan): a lesson slot for each of the 43 planned training videos (the 13
 * there keep their titles), eleven new modules (Templates and inspections, People, Running projects, Monthly reports,
 * For Managers, Room approvals, Appreciations, Managing the Learning Hub and three more for administrators), a guide
 * for every feature that had no lesson (starter-rev11.ts; words only, no pictures yet) and a quiz for each new module.
 * Company Managers now see the Reports module. Every lesson that was there keeps its title, so everyone's progress and
 * certificates stay; the Appreciations guide moves from Admin settings into the new Appreciations module.
 * 12 (24 Dec 2026): the Management reports video is two — reading it stays where it was, and building and sending it is
 * a lesson of its own for administrators.
 * 13 (25 Dec 2026): the install steps name the new install card (words only).
 * 14 (25 Dec 2026): the names on the site: End now at a room's door, See today's birthdays on the Dashboard (words only).
 * 15 (25 Dec 2026): Make a task from a comment (a sentence in “Write a comment”).
 * 16 (26 Dec 2026): the complete course: a picture for every step, the older pictures checked and retaken where the site
 * looks different, every sentence and quiz answer checked against 1.56.0, and a few new steps for what 1.53–1.56 brought.
 * 17 (26 Dec 2026): the 44 videos (starter-videos.ts); this one time an edited course is brought up to date too
 * (ADOPT_REVISION in training-starter.ts, approved by the owner).
 * 18 (26 Dec 2026): the eleven lessons that kept an older pasted link show the new videos too (NEW_VIDEOS_REVISION).
 * 19 (27 Dec 2026): company Managers build and send management reports (words only).
 * 20 (30 Dec 2026): the board's Excel menu in “Import from Excel or CSV”.
 * 21 (1 Jan 2027): five short guides (the learning goal, project photos, the Decisions list, the project chat window,
 * course tracking) with a question each, and four video lessons (starter-rev21.ts), hidden until their link is pasted.
 * 22 (1 Jan 2027): the videos of those four lessons (starter-videos.ts).
 */
export const STARTER_REVISION = 22;

/** 1.23.30: the one staff course, "MICO360 Tasks User Training" (its starter key). */
export const USER_TRAINING_KEY = 'starter:user-training';

/** The client guide, "Client portal basics" (its starter key; 1.23.34 offers it as the portal's Up next). */
export const CLIENT_GUIDE_KEY = 'starter:portal';
/** The client course's video for people with only a project link; the shared page's "How to use this page" opens it. */
export const SHARED_LINK_VIDEO_TITLE = 'Video: A project shared by link';

/** The starter keys 1.23.24 loaded (revision 1): a site that ran it has them, or an administrator deleted them. */
export const LEGACY_STARTER_KEYS: readonly string[] = [
  'starter:tasks',
  'starter:board',
  'starter:meetings',
  'starter:calendar',
  'starter:projects',
  'starter:reports',
  'starter:chat',
  'starter:mico-ai',
  'starter:admin',
  'starter:portal',
  'starter:video-tasks',
  'starter:video-meetings',
  'starter:video-minutes',
];

/**
 * R4: the 1.23.24 draft video courses. Their link (if one was added) goes into the module course's video lesson;
 * the course itself is removed when it has no link, was never edited and never published — and only when its
 * module course was brought up to date (else the video would have nowhere to go). Meetings gets one video.
 */
export const RETIRED_VIDEO_COURSES: readonly { key: string; into: string }[] = [
  { key: 'starter:video-tasks', into: 'starter:tasks' },
  { key: 'starter:video-meetings', into: 'starter:meetings' },
  { key: 'starter:video-minutes', into: 'starter:meetings' },
];

// 13 Nov: no starter downloads. The two how-to slide decks are retired (the training videos replace them); the
// 1.23.25 hotfix removes them from sites that have them, and the starter update here never needs them.

// ── Module: Getting started ───────────────────────────────────────────────────────────────────

const gettingStarted: StarterLesson[] = [
  video('Video: Getting started', 2),
  {
    kind: 'GUIDE',
    title: 'Find your way around',
    minutes: 5,
    steps: [
      {
        title: 'Sign in',
        body: '<p>Type your email or username and password, then click <strong>Sign in</strong>. The first time, you may get a 6-digit code by email and choose your own password.</p><p>Admins and Managers get a code by email when they sign in on a new browser. <strong>Trust this browser for 30 days</strong> skips it.</p>',
        image: 'start-sign-in.webp',
        alt: 'The sign-in page: the Email or username and Password boxes and the Sign in button.',
      },
      {
        title: 'Forgot your password?',
        body: '<p>On the sign-in page, click <strong>Forgot password?</strong>. Type your email or username and click <strong>Send reset link</strong>. The link comes by email. After 5 wrong passwords, sign-in from your internet connection waits 15 minutes.</p>',
        image: 'start-forgot.webp',
        alt: 'The page that opens from Forgot password? on the sign-in page: one box for your email or username and the button that sends the reset link.',
      },
      {
        title: 'Your Dashboard',
        body: '<p>You start on the <strong>Dashboard</strong>. <strong>My Priorities Today</strong> lists what needs you first, in groups: Today, Overdue, Approvals, Blocked and Upcoming. The <strong>⋯</strong> beside a task has quick actions. <strong>Customize dashboard</strong> chooses what the page shows.</p>',
        image: 'start-dashboard.webp',
        alt: 'The Dashboard’s My Priorities Today: the Today and Overdue groups, each task with its project, when it is due, its people and a ⋯ menu, and Move all to today.',
      },
      {
        title: 'The side menu',
        body: '<p>The menu on the left has the main parts of the site, in groups: <strong>Workspace</strong> for your own work, <strong>Projects</strong>, <strong>Meetings</strong>, <strong>People</strong> and <strong>Communication</strong>. If you manage projects or reports, you also see <strong>Manage</strong>; administrators see <strong>Admin</strong>. On a phone, open it with the ☰ button.</p>',
        image: 'start-menu.webp',
        alt: 'The side menu in its groups: Workspace, Projects, Meetings, People and Communication, with Dashboard open.',
      },
      {
        title: 'Search',
        body: '<p>Click the search box at the top, or press <strong>Ctrl+K</strong>, and type a few letters to find a task, a meeting, a project, a file or a person. Type a page’s name to go there. <strong>See all results and ask AI</strong> opens the full results.</p>',
        image: 'start-search.webp',
        alt: 'The search box at the top with a word typed, and the tasks and meetings that match it listed below.',
      },
      {
        title: 'Notifications',
        body: '<p>The bell at the top shows new notices: tasks given to you, mentions, reminders and answers. Click one to open what it is about.</p>',
        image: 'start-notifications.webp',
        alt: 'The notifications list open under the bell: a task given to you, a colleague’s birthday, a new comment on your task and your daily digest.',
      },
      {
        title: 'Your settings',
        body: '<p>Click your picture at the top right. <strong>Your profile</strong> has your details and your password. <strong>Settings</strong> has your notifications, emails and how the site looks; under <strong>Calendar &amp; time</strong> you choose the day your week starts on and your time zone. <strong>My appreciations</strong> keeps your thank-yous.</p>',
        image: 'start-settings.webp',
        alt: 'The account menu open under the person’s picture, with Your profile, Settings, My appreciations, Give appreciation, Keyboard shortcuts, Tour of the site, About and version history and Log out.',
      },
      {
        title: 'The Learning Hub',
        body: '<p>The <strong>Learning Hub</strong> has <strong>MICO360 Tasks User Training</strong> and any other courses your company adds. You see the modules for your role; <strong>Continue</strong> picks up where you stopped. Finish them all for a certificate with a QR code. <strong>Tour of the site</strong>, in the account menu, shows you around again.</p>',
        image: 'start-learning-hub.webp',
        alt: 'My learning in the Learning Hub: Up next with the Continue button, your modules with what is done, how many modules are done and what is left for the certificate.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Notices, your calendar and your devices',
    minutes: 4,
    body: '<p>Three settings of your own, all in <strong>Settings</strong> (click your picture at the top right).</p>',
    steps: [
      {
        title: 'Notices on your phone',
        body: '<p>Under <strong>Notifications</strong>, turn on <strong>Phone notices on this device</strong>. Notices from the <strong>Phone</strong> column then come here, even when the site is closed. On a phone, install the website first (<strong>Install App</strong> in the account menu).</p>',
        image: 'start-notices.webp',
        alt: 'Settings → Notifications: the Notices on this device card with the Phone notices on this device switch.',
      },
      {
        title: 'Choose how much you hear',
        body: '<p>Under <strong>Notifications</strong>, pick one ready choice. <strong>Everything</strong> also sends to your phone and email. <strong>Important only</strong> sends your tasks, deadlines, approvals, mentions and meetings to your phone. <strong>Quiet</strong> keeps notices in the app, except what your company requires.</p>',
        image: 'start-notice-presets.webp',
        alt: 'Settings → Notifications: the three ready choices Everything, Important only and Quiet, each with a line that says what it sends.',
      },
      {
        title: 'Pause or quiet hours',
        body: '<p>Under <strong>Notifications</strong>, <strong>Pause phone notices and emails</strong> stops them for an hour, the rest of the day or longer.</p><p><strong>Quiet hours</strong> hold them until the quiet hours end: your company’s hours, your own, or none. The bell still fills.</p>',
        image: 'start-quiet-hours.webp',
        alt: 'Settings → Notifications → Quiet hours: when they start next, what still comes through, and the choice between your company’s hours, your own hours or none.',
      },
      {
        title: 'Your daily email',
        body: '<p>In Settings, click <strong>Emails</strong>. <strong>Send me the daily email</strong> brings one email each morning with your overdue tasks, today’s tasks and your meetings. Pick the time under <strong>Send it at</strong>, and turn off the parts you don’t need.</p>',
        image: 'start-daily-email.webp',
        alt: 'Settings → Emails: the Daily email switch, the time it is sent, and the first of the parts that can be turned on or off.',
      },
      {
        title: 'Your own calendar app',
        body: '<p>Under <strong>Calendar &amp; time</strong>, click <strong>Make my calendar link</strong>, then <strong>Copy link</strong>. Add it to Outlook, Google Calendar or your phone to see your due tasks and meetings. Keep the link private; <strong>Reset link</strong> makes a new one.</p>',
        image: 'start-calendar-link.webp',
        alt: 'Settings → Calendar & time → Calendar feed: your calendar link (greyed out here) with Copy link, the warning to keep it to yourself, and Reset link and Turn off.',
      },
      {
        title: 'Your devices',
        body: '<p>Under <strong>Sign-in &amp; security</strong>, <strong>Your devices</strong> lists where you are signed in. Lost a phone, or used a shared computer? Click <strong>Sign out</strong> beside it, or <strong>Sign out all other devices</strong>. It takes effect at once.</p>',
        image: 'start-devices.webp',
        alt: 'Settings → Sign-in & security → Your devices: this device and a phone, each with when it was signed in and last used, a Sign out button beside the phone, and Sign out all other devices.',
      },
    ],
  },
  quiz(
    'Quiz: Getting started',
    [
      single(
        'Where do you find the main parts of the site?',
        [
          right('The side menu on the left', 'Yes — on a phone, open it with the ☰ button.'),
          wrong('The Dashboard', 'The Dashboard shows what to do first; the menu has the parts of the site.'),
          wrong('Settings', 'Settings are your own preferences.'),
          wrong('The bell', 'The bell shows your notices.'),
        ],
        'The side menu lists the main parts of the site, in groups.',
      ),
      single(
        'How do you open the search from any page?',
        [
          right('Press Ctrl+K', 'Yes — or click the search box at the top.'),
          wrong('Press Escape', 'Escape closes things.'),
          wrong('Open Settings', 'Settings don’t search.'),
          wrong('Open Chat', 'Chat searches only conversations.'),
        ],
        'Ctrl+K (or the search box at the top) finds tasks, projects and people.',
      ),
      single(
        'Where do your new notices show?',
        [
          right('Under the bell at the top', 'Yes — click one to open what it is about.'),
          wrong('In Chat', 'Chat is for messages; notices are under the bell.'),
          wrong('In Settings', 'Settings choose what you are told about; the notices are under the bell.'),
          wrong('Only in your email', 'They show under the bell at the top.'),
        ],
        'Tasks given to you, mentions, reminders and answers arrive under the bell.',
      ),
      // Moved here from the Calendar quiz (13 Nov): it is a setting of your own, taught in Your settings.
      single(
        'Where do you choose the day your week starts on?',
        [
          right('Settings → Calendar & time', 'Yes — it is a setting of your own.'),
          wrong('The Kanban Board', 'The board doesn’t change your week.'),
          wrong('Chat', 'Chat has no calendar settings.'),
          wrong('My Tasks', 'Look in Settings → Calendar & time.'),
        ],
        'Your week start and time zone are in Settings → Calendar & time.',
      ),
      single(
        'You think you left yourself signed in on a shared computer. What do you do?',
        [
          right('Settings → Sign-in & security → Your devices, then Sign out beside it', 'Yes — it takes effect at once.'),
          wrong('Change your profile picture', 'That doesn’t sign anyone out.'),
          wrong('Nothing: it signs out by itself the same minute', 'Sign it out yourself in Your devices.'),
          wrong('Turn off your calendar link', 'The calendar link is something else. Use Your devices.'),
        ],
        'Your devices, in Settings → Sign-in & security, signs out one device or all the others at once.',
      ),
    ],
  ),
];

// ── Module: Tasks ─────────────────────────────────────────────────────────────────────────────

const tasks: StarterLesson[] = [
  video('Video: Tasks', 2),
  {
    kind: 'GUIDE',
    title: 'Find and add tasks',
    minutes: 5,
    body: '<p>Everything you need to do is a task. In this lesson you find your tasks and add a new one.</p>',
    steps: [
      {
        title: 'Open My Tasks',
        body: '<p>In the side menu, click <strong>My Tasks</strong>. You see every task assigned to you.</p><p>The chips <strong>All</strong>, <strong>Open</strong>, <strong>Overdue</strong>, <strong>Due today</strong> and <strong>Completed</strong> show how many tasks are in each group. Click one to show only those.</p>',
        image: 'tasks-my-tasks.webp',
        alt: 'The My Tasks page: the All, Open, Overdue, Due today and Completed chips, the filter boxes, and task cards with their project, status, due date and people.',
      },
      {
        title: 'Filter and sort the list',
        body: '<p>Use the boxes under the chips to show one project, a status, a priority, a person or a due date. <strong>Sort</strong> puts the list in order, for example by due date.</p><p>The small buttons on the right switch between the grid, list and table views.</p>',
        image: 'tasks-filters.webp',
        alt: 'My Tasks with the Sort list open (Due date, Priority, Progress, Title), beside the boxes for project, status, priority, person and due date and the grid, list and table buttons.',
      },
      {
        title: 'Start a new task',
        body: '<p>Click <strong>New Task</strong> at the top of any page (or press <strong>N</strong> on most pages). The <strong>New task</strong> window opens.</p>',
        image: 'tasks-new-task.webp',
        alt: 'The New task window with the Project, Status and Task title fields on the left, and Priority, Due date, Repeat and Assignees on the right.',
      },
      {
        title: 'Fill in the details',
        body: '<p>The <strong>Project</strong> and its <strong>Status</strong> are filled in for you (change them if you like). Type a <strong>Task title</strong> — the only thing you must type. Add a <strong>Due date</strong>, a <strong>Priority</strong> and the <strong>Assignees</strong> if you like.</p>',
        image: 'tasks-fill-in.webp',
        alt: 'The New task form filled in: the project, the title “Check the cable trays on level 2”, High priority, a due date and one person.',
      },
      {
        title: 'Save it',
        body: '<p>Click <strong>Create task</strong> (or press <strong>Ctrl+Enter</strong>). The task goes on the project’s board and into My Tasks for the people it is assigned to.</p>',
        image: 'tasks-created.webp',
        alt: 'My Tasks just after saving: the new task’s card is in the list, and a notice says the task was created, with Open.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Work on a task',
    minutes: 5,
    body: '<p>Keep each task up to date, so your team always knows where things stand.</p>',
    steps: [
      {
        title: 'Open a task',
        body: '<p>Click a task’s title. Its details open in a panel on the right: the description, checklists, comments and everything that happened to it.</p>',
        image: 'tasks-drawer.webp',
        alt: 'A task’s details panel: the title, description, a checklist with three steps, a comment from a colleague, and the Details box with status, priority, due date and assignees.',
      },
      {
        title: 'Change the status, priority or date',
        body: '<p>In <strong>Details</strong>, pick a new <strong>Status</strong> as the work moves on — for example from To Do to In Progress. You can also change the <strong>Priority</strong>, the <strong>Due date</strong>, the <strong>Repeat</strong> and the people under <strong>Assigned</strong>.</p>',
        image: 'tasks-details.webp',
        alt: 'The Details box of a task: Status In Progress, Priority High, a due date, Repeat “Does not repeat”, two assignees and Send reminder.',
      },
      {
        title: 'Tick off checklist steps',
        body: '<p>Under <strong>Checklists</strong>, tick each step when it is done. The task’s progress follows the steps you tick.</p>',
        image: 'tasks-checklist.webp',
        alt: 'A task’s Checklists: the first of three steps ticked and crossed out, “1/3 completed” and the progress bar, with Add an item and Add checklist below.',
      },
      {
        title: 'Write a comment',
        body: '<p>Type in the comment box and click <strong>Comment</strong> (or press <strong>Ctrl+Enter</strong>). Type <strong>@</strong> and a name to mention a colleague.</p><p>When a comment asks for something to be done, click <strong>Make a task</strong> under it: the New task form opens with the comment’s words filled in, ready to check and save.</p>',
        image: 'tasks-comment.webp',
        alt: 'The Comments box with a comment being typed, the Comment button, and a colleague’s earlier comment below it with Reply, Bookmark and Make a task.',
      },
      {
        title: 'Finish the task',
        body: '<p>When the work is done, set the <strong>Status</strong> to the project’s last column — <strong>Completed</strong> or <strong>Done</strong>, depending on the project. A task marked <strong>Needs approval</strong> waits for a project manager to approve it before it counts as done.</p>',
        image: 'tasks-finish.webp',
        alt: 'The top of a task’s panel with its Status set to Completed and marked Saved.',
      },
      {
        title: 'Bookmark it',
        body: '<p>To come back to a task later, click <strong>Bookmark</strong> at the top of its details; under a comment, click <strong>Bookmark</strong> beside Reply. Only you see your bookmarks.</p>',
        image: 'tasks-bookmark.webp',
        alt: 'The top of a task’s details panel with the Bookmarked button highlighted.',
      },
      {
        title: 'Find your bookmarks',
        body: '<p>Click <strong>Bookmarks</strong> in the side menu and click one to open it. <strong>Edit note</strong> adds a short note to remind you why you saved it; <strong>Remove</strong> takes it off the list.</p>',
        image: 'tasks-bookmarks-page.webp',
        alt: 'The Bookmarks page: the search box, the filters for type and status, and two bookmarked tasks, one with a note, Edit note and Remove.',
      },
    ],
  },
  quiz('Quiz: Tasks', [
    single(
      'Where do you see every task assigned to you, across all your projects?',
      [
        right('My Tasks', 'Yes — My Tasks lists your tasks from every project.'),
        wrong('Activity', 'Activity shows what changed recently, not your task list.'),
        wrong('Templates', 'Templates are ready-made tasks and projects, not your work.'),
        wrong('Notifications', 'Notifications tell you about changes; your tasks are in My Tasks.'),
      ],
      'My Tasks, in the side menu, shows everything assigned to you.',
    ),
    single(
      'When you add a task, what must you type in?',
      [
        right('Only the task title', 'Yes — the project and status are filled in for you; everything else is optional.'),
        wrong('The due date', 'A due date is optional.'),
        wrong('The assignees', 'People are optional; you can add them later.'),
        wrong('The description', 'A description is optional.'),
      ],
      'Only the Task title must be typed. The project and status are filled in for you; the description, due date, priority and people are optional.',
    ),
    single(
      'What can you do in a task’s details panel?',
      [
        right('Change its status, tick checklist steps and write a comment', 'Yes — all three are in the panel.'),
        wrong('Only read it', 'You can change it there too: its status, checklists and comments.'),
        wrong('Change your own password', 'Your password is changed in Your profile, not in a task.'),
        wrong('Start a new project', 'Projects are started on the Projects page.'),
      ],
      'The details panel holds the status, checklists and comments of the task.',
    ),
    single(
      'How do you mention a colleague in a comment?',
      [
        right('Type @ and then their name', 'Yes — type @ and pick the person.'),
        wrong('Write their name in capitals', 'Capitals don’t mention anyone. Type @ and the name.'),
        wrong('Add them under Assignees', 'That gives them the task; it doesn’t mention them in a comment.'),
        wrong('Send them a chat message', 'Chat is separate. In a comment, type @ and the name.'),
      ],
      'Type @ followed by the person’s name in the comment box.',
    ),
    single(
      'Who sees the tasks and comments you bookmark?',
      [
        right('Only you', 'Yes — your Bookmarks page is yours alone.'),
        wrong('Everyone on the project', 'Bookmarks are private to you.'),
        wrong('Your manager', 'Bookmarks are private to you.'),
        wrong('Administrators', 'Bookmarks are private to you.'),
      ],
      'Bookmarks are personal: only you see them, on the Bookmarks page.',
    ),
  ]),
];

// ── Module: Kanban board ──────────────────────────────────────────────────────────────────────

const board: StarterLesson[] = [
  video('Video: Kanban board', 2),
  {
    kind: 'GUIDE',
    title: 'Read the board',
    minutes: 5,
    body: '<p>The board shows a project’s tasks as cards. Each column is a stage of the work.</p>',
    steps: [
      {
        title: 'Open the board',
        body: '<p>Click <strong>Kanban Board</strong> in the side menu. Each column is a stage, such as To Do, In Progress and Review, and each card is a task.</p><p>If you work on more than one project, pick one at the top — or choose <strong>All projects</strong> to see them together.</p>',
        image: 'board-day.webp',
        alt: 'The Kanban Board with six columns — Backlog, To Do, In Progress, Waiting / Blocked, Review and Completed — and task cards in each.',
      },
      {
        title: 'One day at a time',
        body: '<p>The board opens on today. Each night, unfinished tasks from earlier days move on to today by themselves, unless the project has this switched off. Use the arrows or the date box to look at another day.</p>',
        image: 'board-day-arrows.webp',
        alt: 'The buttons Day and Month, and the date box between two arrows.',
      },
      {
        title: 'Read a card',
        body: '<p>A card shows the task number, title, priority, due date, checklist and comment counts, progress and the people on it. A red <strong>Overdue</strong> badge means the task is late. Click a card to open the task.</p>',
        image: 'board-card.webp',
        alt: 'One card on the board: the task number NET-3, High priority, its title, the due date (today), 1 of 3 checklist steps, three comments, its progress and the two people on it.',
      },
      {
        title: 'See the whole month',
        body: '<p>Click <strong>Month</strong> to see the month’s tasks by their start, due and finish dates. Click <strong>Day</strong> to go back to one day.</p>',
        image: 'board-month.webp',
        alt: 'The board in Month view: the month and year picker at the top, and cards that show their start and due dates.',
      },
      {
        title: 'Switch to a table',
        body: '<p>Click <strong>Table</strong> to see the same tasks as rows you can filter and sort. Click <strong>Board</strong> to see the cards again.</p>',
        image: 'board-table.webp',
        alt: 'The board as a table: one row per task with its number, title, assignees, priority, due date and status.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Move and add cards',
    minutes: 4,
    steps: [
      {
        title: 'Drag a card to the next stage',
        body: '<p>Drag a card to another column to change its status. Dropping it in the last column (<strong>Completed</strong> or <strong>Done</strong>) completes the task.</p>',
        image: 'board-drag.webp',
        alt: 'A card being dragged from the To Do column towards the In Progress column.',
      },
      {
        title: 'Use the keyboard',
        body: '<p>No mouse? Press <strong>Tab</strong> to reach a card, <strong>Space</strong> to pick it up, the arrow keys to move it and <strong>Space</strong> again to drop it. <strong>Escape</strong> cancels.</p>',
        image: 'board-keyboard.webp',
        alt: 'A card picked up with the keyboard and moved from To Do to In Progress.',
      },
      {
        title: 'Add a task to a column',
        body: '<p>Click <strong>+</strong> at the top of a column to add a task straight into it.</p>',
        image: 'board-add.webp',
        alt: 'The New task window opened from + on the To Do column: the project is HQ Network Upgrade and the Status is already To Do; a task title is typed.',
      },
      {
        title: 'Change the columns',
        body: '<p>Project managers and administrators see <strong>Manage columns</strong>. There you can rename, reorder, hide or add columns, and choose the status each column stands for. Click <strong>Done</strong> when you finish.</p>',
        image: 'board-columns.webp',
        alt: 'The Columns table: each column’s name, its status, how many tasks it holds, a Visible switch and order arrows, and the Add a column box (a name and a status) below.',
      },
    ],
  },
  quiz('Quiz: Kanban board', [
    single(
      'What happens when you drag a card to another column?',
      [
        right('The task’s status changes to that column', 'Yes — the column is the task’s stage.'),
        wrong('The task is copied', 'Nothing is copied; the same task moves.'),
        wrong('The task moves to another project', 'Moving between columns keeps it in the same project.'),
        wrong('The task is deleted', 'Dragging never deletes a task.'),
      ],
      'Each column is a status. Dropping a card in a column gives the task that status.',
    ),
    single(
      'By default, what happens to unfinished tasks from earlier days?',
      [
        right('They move on to today’s board by themselves', 'Yes — so nothing gets lost on an old day.'),
        wrong('They are deleted', 'Nothing is deleted; unfinished tasks move on to today.'),
        wrong('They stay on their old day', 'Unfinished tasks move on to today’s board.'),
        wrong('They are marked as done', 'They stay unfinished and move on to today.'),
      ],
      'Unfinished work is carried forward to today, so it never gets lost on an old day.',
    ),
    single(
      'How do you see the whole month’s tasks on the board?',
      [
        right('Click Month', 'Yes — Day goes back to one day.'),
        wrong('Click Table', 'Table shows the same tasks as rows.'),
        wrong('Open Settings', 'The board’s views are at its top.'),
        wrong('You can’t', 'Click Month.'),
      ],
      'Month shows the month’s tasks by their start, due and finish dates.',
    ),
    single(
      'Which of these does a card show?',
      [
        right('The due date, the priority and the people on the task', 'Yes — a red Overdue badge means it is late.'),
        wrong('The project’s budget', 'Cards don’t show money.'),
        wrong('Every comment in full', 'A card counts the comments; open the task to read them.'),
        wrong('Only the task’s title', 'A card shows much more: number, priority, due date, counts, progress and people.'),
      ],
      'A card shows the task number, title, priority, due date, counts, progress and people.',
    ),
    single(
      'Who can use Manage columns?',
      [
        right('Project managers and administrators', 'Yes — they can rename, reorder, hide and add columns.'),
        wrong('Everyone on the project', 'Only project managers and administrators see Manage columns.'),
        wrong('Clients', 'Clients never see the board.'),
        wrong('Nobody', 'Project managers and administrators can.'),
      ],
      'Manage columns is for project managers and administrators.',
    ),
  ]),
];

// ── Module: Meetings & minutes (as 1.23.24 has them: vlhub/meetings-1.23.24-facts.md) ─────────────

const meetings: StarterLesson[] = [
  // One video for Meetings: start to finish (owner, 12 Nov) — no separate minutes video.
  video('Video: Meetings start to finish', 10),
  {
    kind: 'GUIDE',
    title: 'Plan a meeting',
    minutes: 5,
    steps: [
      {
        title: 'Open Meetings',
        body: '<p>Click <strong>Meetings</strong> in the side menu. <strong>Up next</strong> shows your next meeting, and the list groups meetings into Today, Next 7 days, Later, Drafts and Past.</p>',
        image: 'meetings-list.webp',
        alt: 'The Meetings page: the four counts, the Up next card for the next meeting, and meeting cards for today and the next 7 days.',
      },
      {
        title: 'Schedule a meeting',
        body: '<p>Click <strong>+ New meeting</strong>. In <strong>Schedule a meeting</strong>, type a <strong>Title</strong>, pick when it <strong>Starts</strong> and <strong>Ends</strong> (in company time), the <strong>Project</strong>, and the <strong>Location</strong> or an <strong>Online link</strong>. Pick a free <strong>Room</strong> to book it too. <strong>Repeat</strong> makes it a series.</p>',
        image: 'meetings-new.webp',
        alt: 'The Schedule a meeting window: Title, Starts, Ends, Repeat, Project, Location and Status on the left; Describe the meeting, Free times, People and Agenda on the right.',
      },
      {
        title: 'Add people and an agenda',
        body: '<p>Under <strong>People</strong>, add team members, or a guest by email. Mark a team member as <strong>Co-organizer</strong> to run the meeting with you. Under <strong>Agenda</strong>, add the topics. <strong>Free times</strong> suggests times that suit everyone. Then click <strong>Schedule meeting</strong>.</p>',
        image: 'meetings-people.webp',
        alt: 'The People and Agenda parts of the Schedule a meeting window: two team members added (one as co-organizer), the boxes for a guest, and two agenda topics, with Add item and Draft agenda.',
      },
      {
        title: 'Send the invitations',
        body: '<p>The meeting’s page opens. Nothing is sent until you click <strong>Send invitations</strong>, then <strong>Send to … people</strong>. Each person gets an email with a calendar file. Team members answer Accept, Maybe or Decline on the meeting’s page or in the Calendar.</p>',
        image: 'meetings-page.webp',
        alt: 'The top of a scheduled meeting’s page: Invitations not sent yet, the Send invitations button, the date, time and room, and the Agenda with three topics.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Run the meeting and send the minutes',
    minutes: 6,
    body: '<p>Everyone invited (who hasn’t declined) can add notes, agenda topics and action items, and help with the Final MOM draft. The organizer and co-organizers, the project manager and administrators send the invitations and the minutes.</p>',
    steps: [
      {
        title: 'Take notes as you go',
        body: '<p>Click <strong>Start meeting</strong>. Under <strong>Live notes</strong>, pick the kind of note — Discussion, Decision, Action Item, Issue, Question or Information — write it and click <strong>Add note</strong>. Tick <strong>Mark as a key point</strong> for the important ones.</p>',
        image: 'meetings-notes.webp',
        alt: 'The Live notes section: the note kinds, the writing box with Add note, and four notes — a discussion, a decision marked as a key point, an action item and an issue.',
      },
      {
        title: 'Turn actions into tasks',
        body: '<p>On an Action Item note, <strong>Make it a task</strong> opens <strong>Create task from note</strong>: pick the project, due date and assignee, then click <strong>Create task</strong>. The task is listed under <strong>Action items</strong>, linked to the meeting. Each person sees theirs in <strong>My Action Items</strong>.</p>',
        image: 'meetings-actions.webp',
        alt: 'The Action items section: three items, each with an owner, due date, priority and status, and the box to add another.',
      },
      {
        title: 'End the meeting',
        body: '<p>Click <strong>End meeting</strong> when you finish. A meeting whose end time has passed is completed by itself.</p>',
        image: 'meetings-end.webp',
        alt: 'The top of a meeting going on now: In progress and Live, the date, time and place, and the End meeting button on the right.',
      },
      {
        title: 'Write the final minutes',
        body: '<p>Under <strong>Final MOM</strong>, click <strong>Start from the notes</strong>, or <strong>Draft with AI</strong> (the bell tells you when the draft is ready). Check the summary, discussion, decisions, risks and next steps, click <strong>Save draft</strong>, then <strong>Mark as final</strong>.</p>',
        image: 'meetings-final-mom.webp',
        alt: 'The Final MOM section with the steps Notes, Final MOM, Approved and Emailed, and the Summary, Discussion, Decisions, Risks & open issues and Next steps boxes above the Mark as final button.',
      },
      {
        title: 'Email the minutes',
        body: '<p>Click <strong>Email minutes…</strong>. The meeting’s people are under <strong>To</strong>; add others to To or <strong>Cc</strong>, check the preview and click <strong>Send to … people</strong>. Everyone gets the minutes as one PDF, and <strong>Sent</strong> shows who got them.</p>',
        image: 'meetings-email.webp',
        alt: 'The Email the minutes window: four people ticked under To, boxes to add more people or Cc, and the subject and PDF attachment shown before the Send to 4 people button.',
      },
      {
        title: 'Follow up',
        body: '<p>A task made in the meeting shows <strong>From meeting</strong> in its details. When the task is done, its action item closes too.</p>',
        image: 'meetings-follow-up.webp',
        alt: 'The top of a task’s details panel with the link “From meeting: Cabling review”: the task was made in that meeting.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Work on a meeting together',
    minutes: 4,
    steps: [
      {
        title: 'Co-organizers',
        body: '<p>A co-organizer runs the meeting with the organizer: they can invite people, email the minutes and mark them final. In the meeting form, click <strong>Co-organizer</strong> beside a team member; on the meeting’s page, open the <strong>⋯</strong> menu beside them under People and choose <strong>Make co-organizer</strong>.</p>',
        image: 'meetings-co-organizer.webp',
        alt: 'The People card of a meeting with the ⋯ menu open beside a person: Make optional and Make co-organizer.',
      },
      {
        title: 'More meeting actions',
        body: '<p>The <strong>⋯</strong> button at the top of a meeting’s page has more: <strong>Edit details</strong>, <strong>Duplicate</strong> (a copy of the meeting, to plan the next one) and <strong>Import from previous MOM…</strong>.</p>',
        image: 'meetings-more.webp',
        alt: 'The meeting’s More meeting actions menu open: Edit details, Export minutes (PDF), Duplicate, Import from previous MOM and more.',
      },
      {
        title: 'Import from a previous meeting',
        body: '<p><strong>Import from previous MOM…</strong> finds an earlier meeting. Tick what to bring in — its people, agenda, discussion points, decisions and open action items — then click <strong>Import</strong>. You can change everything afterwards; the earlier meeting stays as it was.</p>',
        image: 'meetings-import.webp',
        alt: 'Import from previous MOM, from Site handover meeting: people, agenda items, open action items, a discussion point and a decision ticked, and the Import 8 items button.',
      },
      {
        title: 'See who changed what',
        body: '<p>At the bottom of a meeting’s page, click <strong>Show history</strong> to see every change to the meeting — who made it and when.</p>',
        image: 'meetings-history.webp',
        alt: 'The meeting’s History: Saif Al Hosni added an agenda topic, made Maha Al Jabri a co-organizer, changed the place and created the meeting, each with the date and time.',
      },
    ],
  },
  quiz('Quiz: Meetings & minutes', [
    single(
      'When are the meeting invitations sent?',
      [
        right('When you click Send invitations on the meeting’s page and send them', 'Yes — nothing is sent before that.'),
        wrong('As soon as you click Schedule meeting', 'Scheduling saves the meeting; the invitations wait for Send invitations.'),
        wrong('The day before the meeting', 'They are sent when you click Send invitations.'),
        wrong('Never — people have to check the calendar', 'You send them from the meeting’s page.'),
      ],
      'Invitations go out only when you send them from the meeting’s page.',
    ),
    order(
      'Put the steps of a meeting in order.',
      ['Schedule the meeting', 'Send the invitations', 'Take live notes', 'Mark the minutes as final', 'Email the minutes'],
      'Plan and invite first, take notes during the meeting, then finish and send the minutes.',
    ),
    single(
      'How do the final minutes reach people?',
      [
        right('One email, with the minutes attached as a PDF', 'Yes — everyone on To and Cc gets the minutes as a PDF.'),
        wrong('A chat message in the project channel', 'The minutes are emailed, with a PDF.'),
        wrong('One email for each section of the minutes', 'Everyone gets one email with one PDF.'),
        wrong('They don’t: people read them on the meeting’s page only', 'Email minutes… sends them to the people you choose.'),
      ],
      'Everyone on the To and Cc lists gets an email with the minutes attached as a PDF.',
    ),
    single(
      'What does “Make it a task” do on an Action Item note?',
      [
        right('It makes a task, listed under Action items and linked to the meeting', 'Yes — the task stays linked to the meeting.'),
        wrong('It deletes the note', 'The note stays.'),
        wrong('It emails the note to everyone', 'Emails go out with the minutes, not from a note.'),
        wrong('It marks the note as a key point', 'That is the Mark as a key point box.'),
      ],
      'Make it a task turns the action into a real task, linked to the meeting.',
    ),
    single(
      'What can a co-organizer do?',
      [
        right('Run the meeting with the organizer: invite people and send the minutes', 'Yes — they have the organizer’s rights for that meeting.'),
        wrong('Only read the minutes', 'Everyone invited can do more than read; a co-organizer runs the meeting.'),
        wrong('Delete the project', 'A co-organizer’s rights are for the meeting only.'),
        wrong('Change other people’s passwords', 'A co-organizer’s rights are for the meeting only.'),
      ],
      'A co-organizer runs the meeting with the organizer.',
    ),
  ]),
];

// ── Module: Calendar ──────────────────────────────────────────────────────────────────────────

const calendar: StarterLesson[] = [
  video('Video: Calendar', 2),
  {
    kind: 'GUIDE',
    title: 'Use the calendar',
    minutes: 5,
    steps: [
      {
        title: 'Open the calendar',
        body: '<p>Click <strong>Calendar</strong> in the side menu. A task shows on its due date, or as a bar from its start to its due date (⚑) when it has a start date. Meetings show at their start time. Switch between <strong>Month</strong>, <strong>Week</strong>, <strong>Day</strong> and <strong>Agenda</strong>; <strong>Today</strong> goes back to today.</p>',
        image: 'calendar-month.webp',
        alt: 'The Calendar in Month view with My tasks on: tasks and meetings on their days, the Month, Week, Day and Agenda buttons and the filters at the top.',
      },
      {
        title: 'Look at a task',
        body: '<p>Click a task to see its status, due date, project and people. Click <strong>Open task</strong> for all its details, or <strong>Change dates</strong> to give it new dates. Click a meeting to open its page.</p>',
        image: 'calendar-preview.webp',
        alt: 'A task’s summary over the calendar: its status, due date, project, assignee and priority, with the Change dates and Open task buttons.',
      },
      {
        title: 'Move a task to another day',
        body: '<p>Drag a task to another day to move it: a bar moves its start and due dates together, and dragging its ⚑ changes only the due date. A message lets you <strong>Undo</strong> it. Finished tasks can’t be moved.</p>',
        image: 'calendar-move.webp',
        alt: 'A task moved to Tuesday 19 on the Calendar, and the message with Undo.',
      },
      {
        title: 'Add a task on a day',
        body: '<p>Click a day’s number to see everything on that day, then click <strong>+ Task</strong> at the top. The new task gets that day as its due date.</p>',
        image: 'calendar-day.webp',
        alt: 'A day beside the calendar (Monday 4 January): + Task and Plan time at the top, a room booking, a meeting with Accept, Maybe and Decline, and the tasks due today and overdue.',
      },
      {
        title: 'Choose what you see',
        body: '<p>Use <strong>All projects</strong>, <strong>Everyone</strong> and <strong>My tasks</strong> to narrow the calendar. <strong>More filters</strong> picks statuses and priorities and shows or hides completed tasks. <strong>Show</strong> chooses whether tasks, meetings, planned time and your reminders appear. <strong>Legend</strong> explains the colours.</p>',
        image: 'calendar-filters.webp',
        alt: 'The More filters panel with Status and Priority boxes, and Include options such as Show completed tasks and Show tasks of archived projects.',
      },
    ],
  },
  quiz('Quiz: Calendar', [
    single(
      'On which day does a task show on the calendar?',
      [
        right('On its due date', 'Yes — and a task with a start date is a bar from its start to its due date (⚑).'),
        wrong('On the day it was created', 'It shows on its due date.'),
        wrong('On the first day of the month', 'It shows on its due date.'),
        wrong('Only on today', 'Every task with a due date shows on that day.'),
      ],
      'A task shows on its due date, or as a bar from its start to its due date when it has a start date; meetings show at their start time.',
    ),
    single(
      'What happens when you drag a task to another day?',
      [
        right('Its dates move to that day', 'Yes — and a message lets you Undo it.'),
        wrong('A copy of the task is made on that day', 'Nothing is copied; the same task moves.'),
        wrong('The task is deleted', 'Dragging never deletes a task.'),
        wrong('Nothing: the calendar is only for looking', 'Dragging a task moves its dates.'),
      ],
      'Dragging a task to another day moves its dates (a bar’s start and due together); a message lets you Undo the move.',
    ),
    single(
      'Which views does the calendar have?',
      [
        right('Month, Week, Day and Agenda', 'Yes — Today takes you back to today.'),
        wrong('Only Month', 'There are four: Month, Week, Day and Agenda.'),
        wrong('Year and Month', 'There is no Year view.'),
        wrong('Board and Table', 'Those are the Kanban board’s views.'),
      ],
      'You can switch between Month, Week, Day and Agenda.',
    ),
    single(
      'How do you add a task due on a particular day?',
      [
        right('Click the day’s number, then + Task', 'Yes — that day becomes its due date.'),
        wrong('Drag an empty box onto the day', 'Click the day’s number first.'),
        wrong('Open Settings → Calendar & time', 'That is for your week start and time zone.'),
        wrong('Ask an administrator', 'Anyone can add a task on a day.'),
      ],
      'The day you clicked becomes the task’s due date.',
    ),
  ]),
];

// ── Module: Projects ──────────────────────────────────────────────────────────────────────────

const projects: StarterLesson[] = [
  video('Video: Projects', 2),
  {
    kind: 'GUIDE',
    title: 'Find your projects',
    minutes: 4,
    steps: [
      {
        title: 'Open Projects',
        body: '<p>Click <strong>Projects</strong> in the side menu to see the projects you are part of. The tabs at the top show them by status: <strong>All</strong>, <strong>Active</strong>, <strong>Planning</strong>, <strong>On hold</strong>, <strong>Completed</strong> and <strong>Archived</strong>. <strong>All</strong> shows every project except the archived ones.</p>',
        image: 'projects-list.webp',
        alt: 'The Projects page with status tabs, a search box and three project cards showing progress, open and overdue tasks, the next due date and the manager.',
      },
      {
        title: 'Show only your projects',
        body: '<p>Administrators and Managers see many projects. To see only the ones you own, manage or work on, click <strong>Only my projects</strong> on the Projects page, or turn on <strong>Show my projects only</strong> in Settings, under <strong>Projects &amp; apps</strong>. It works in every list.</p>',
        image: 'projects-mine-only.webp',
        alt: 'Settings → Projects & apps for a Manager: the Show my projects only switch, with a line that says what the lists show when it is on.',
      },
      {
        title: 'Read a project card',
        body: '<p>Each card shows the progress, how many tasks are open and overdue, the next due date, the team and the target date. The word Green, Amber or Red is the project’s health — click it to see why.</p>',
        image: 'projects-card.webp',
        alt: 'One project card: HQ Network Upgrade, Active, health Amber, its client and department, 37% done, 17 open, 4 overdue, next due Today, the team, the manager and the target date.',
      },
      {
        title: 'Open a project',
        body: '<p>Click a project’s name. Its page has the tabs <strong>Overview</strong>, <strong>Board</strong>, <strong>Tasks</strong>, <strong>Meetings</strong>, <strong>Inspections</strong>, <strong>KPIs</strong> and <strong>Team</strong>.</p>',
        image: 'projects-overview.webp',
        alt: 'A project’s page: the totals at the top, the tabs Overview, Board, Tasks, Meetings, Inspections, KPIs and Team, and the project details below.',
      },
      {
        title: 'See the team',
        body: '<p>The <strong>Team</strong> tab shows who works on the project. The project’s owner, its managers and administrators can add people with <strong>Add a member</strong> and make someone a manager with <strong>Make manager</strong>.</p>',
        image: 'projects-team.webp',
        alt: 'The Team tab: the team members, each with Performance and Make manager links, and the Add a member box below.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Start a new project',
    minutes: 4,
    steps: [
      {
        title: 'Click New project',
        body: '<p>On the Projects page, click <strong>+ New project</strong>. Anyone can start a project.</p>',
        image: 'projects-new.webp',
        alt: 'The New project window: Name and Code on the left, Status, Priority, Owner, Team and the task settings on the right, and the Create project button.',
      },
      {
        title: 'Name it',
        body: '<p>Type the <strong>Name</strong>. A short <strong>Code</strong> is suggested from the name. Task numbers use it (for example HOM-12), so it can’t be changed later.</p>',
        image: 'projects-new-name.webp',
        alt: 'The New project form with a name typed and a free code suggested from it.',
      },
      {
        title: 'Choose the status, owner and team',
        body: '<p>Pick the <strong>Status</strong> and <strong>Priority</strong>, the <strong>Owner</strong> — new tasks go to the owner unless you pick someone else — and the people for the <strong>Team</strong>.</p>',
        image: 'projects-new-people.webp',
        alt: 'The status, priority and owner of a new project, and two people chosen for the team.',
      },
      {
        title: 'Create it',
        body: '<p>Click <strong>Create project</strong>. If you aren’t an administrator, you join the team as a manager, so you can keep running it.</p>',
        image: 'projects-new-create.webp',
        alt: 'The button Create project, and the line that says you join the team as a manager.',
      },
      {
        title: 'Plan it with AI',
        body: '<p>Not sure where to start? On the Projects page, click <strong>Plan with AI</strong>, describe the project in a sentence and click <strong>Draft the plan</strong>. Check the tasks and dates, change or untick any, then click <strong>Create the project</strong>. Nothing is saved before that.</p>',
        image: 'projects-plan-ai.webp',
        alt: 'Plan a project with AI: a sentence about an office fit-out, and the drafted plan under it with a name, a code and rows of tasks with start and due dates.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Import from Excel or CSV',
    minutes: 4,
    body: '<p>Add many tasks at once from a spreadsheet. Everyone on a project can import tasks into it from its board; administrators can also import projects, users and guest contacts.</p>',
    steps: [
      {
        title: 'From the project’s board',
        body: '<p>On the <strong>Kanban Board</strong>, open one project and click <strong>Excel</strong>. <strong>Download the template</strong>, fill it in, then <strong>Import tasks</strong>: you see each task’s column before anything is saved. <strong>Export all tasks</strong> saves the project’s tasks; tick some to export only those.</p>',
        image: 'projects-import-board.webp',
        alt: 'The Kanban Board of one project with the Excel menu open: Import tasks, Download the template and Export all tasks.',
      },
      {
        title: 'Start the import',
        body: '<p>On a project’s page, click <strong>Import tasks</strong>. (Administrators: <strong>Import projects</strong> is on the Projects page, <strong>Import users</strong> in User Management and <strong>Import guests</strong> in Guest contacts.) Choose your file, or start from the <strong>Excel template</strong> or <strong>CSV template</strong>.</p>',
        image: 'projects-import-start.webp',
        alt: 'The Import tasks page with the project, the file box and the two templates.',
      },
      {
        title: 'Match the columns',
        body: '<p>Under <strong>Match the columns</strong>, check what each column of your file <strong>Imports as</strong>. Pick <strong>Don’t import</strong> for a column you don’t need, then click <strong>Preview</strong>.</p>',
        image: 'projects-import-match.webp',
        alt: 'Match the columns: each column of the file (Title, Due date, Priority, Assignee) with its first value and what it imports as, and the Preview button.',
      },
      {
        title: 'Check the preview and import',
        body: '<p>The preview shows the rows that are <strong>Ready</strong>, the ones <strong>Already here</strong> (they are skipped, never doubled) and the rows with problems, each with the reason. <strong>Download the rows with problems</strong> to fix them. Then click the <strong>Import</strong> button (for example <strong>Import 2 tasks</strong>).</p>',
        image: 'projects-import.webp',
        alt: 'The import preview: how many rows are ready, already here or have problems, the list of rows with the result of each, and the Import button.',
      },
      {
        title: 'Changed your mind?',
        body: '<p><strong>Undo this import</strong> removes what it added, for 24 hours. <strong>Recent imports</strong>, at the bottom of the page, lists your imports of the last 30 days.</p>',
        image: 'projects-import-undo.webp',
        alt: 'Recent imports with one file of 2 tasks and the button Undo this import.',
      },
    ],
  },
  quiz('Quiz: Projects', [
    single(
      'Which of these does a project card show?',
      [
        right('Its open and overdue tasks, the next due date and its health', 'Yes — and its progress, team and target date.'),
        wrong('Everyone’s chat messages', 'Chat isn’t shown on project cards.'),
        wrong('The minutes of its meetings', 'Minutes are on each meeting’s page.'),
        wrong('Only the project’s name', 'A card shows much more: progress, open and overdue tasks, the next due date and the health.'),
      ],
      'A card shows progress, open and overdue tasks, the next due date, the health, the team and the target date.',
    ),
    single(
      'Who can start a new project?',
      [
        right('Anyone, with + New project', 'Yes — on the Projects page.'),
        wrong('Only administrators', 'Anyone can start a project.'),
        wrong('Only project managers', 'Anyone can start a project.'),
        wrong('Only the project’s client', 'Projects are started by your team, with + New project.'),
      ],
      'Anyone can start a project with + New project.',
    ),
    single(
      'Why can’t a project’s code be changed after it is created?',
      [
        right('Task numbers use it, such as HOM-12', 'Yes — changing it would break every task number.'),
        wrong('It is the client’s password', 'The code is just the short name used in task numbers.'),
        wrong('It is set by the server each night', 'You choose it when you create the project.'),
        wrong('It can be changed at any time', 'Task numbers use it, so it is fixed.'),
      ],
      'Task numbers are made from the code, so it stays the same.',
    ),
    single(
      'Where do you add someone to a project’s team?',
      [
        right('The project’s Team tab', 'Yes — use Add a member.'),
        wrong('Chat', 'Chat channels follow the team; you add people on the Team tab.'),
        wrong('My Tasks', 'Assigning a task doesn’t add someone to the team.'),
        wrong('Calendar', 'Use the project’s Team tab.'),
      ],
      'The owner, managers and administrators add people on the Team tab.',
    ),
    single(
      'You imported tasks from a spreadsheet by mistake. What can you do?',
      [
        right('Click Undo this import, within 24 hours', 'Yes — it removes what the import added.'),
        wrong('Nothing: an import can’t be undone', 'Undo this import works for 24 hours.'),
        wrong('Import the same file again', 'Rows already there are skipped; it doesn’t undo anything.'),
        wrong('Delete the project', 'There’s no need: Undo this import removes what it added.'),
      ],
      'Undo this import removes what an import added, for 24 hours.',
    ),
  ]),
];

// ── Module: Reports (administrators) ──────────────────────────────────────────────────────────

const reports: StarterLesson[] = [
  video('Video: Reports and KPIs', 2),
  {
    kind: 'GUIDE',
    title: 'Read and export reports',
    minutes: 5,
    steps: [
      {
        title: 'Open Reports',
        body: '<p>Click <strong>Reports</strong> in the side menu (only administrators and Managers see it). The tiles show the total tasks, how many are completed and overdue, the on-time rate and the activity. Below them are the tasks by status and the on-time delivery.</p>',
        image: 'reports-page.webp',
        alt: 'The Reports page: the Export choice with Excel, PDF and CSV buttons, the Period and Filter bar, five tiles and the Tasks by status and On-time delivery charts.',
      },
      {
        title: 'Filter by project or person',
        body: '<p>Under <strong>Filter</strong>, pick a project in <strong>All projects</strong>, a person in <strong>All team</strong> or a department in <strong>All departments</strong>. The tiles, charts and exports follow the filter. <strong>Clear</strong> shows every project and person again.</p>',
        image: 'reports-filter.webp',
        alt: 'Reports, under Filter: the All team list open with the people to choose from, beside All projects and Include archived.',
      },
      {
        title: 'Pick a period',
        body: '<p>Beside <strong>Period</strong>, at the top, click <strong>This month</strong>, <strong>Last month</strong>, <strong>This quarter</strong>, <strong>This year</strong> or <strong>Last 30 days</strong>, or <strong>Custom</strong> for your own dates. Every tile, chart, table and export follows the period.</p>',
        image: 'reports-period.webp',
        alt: 'The Period buttons at the top of Reports: This month, Last month, This quarter, This year, Last 30 days and Custom, with Custom chosen and its two date boxes.',
      },
      {
        title: 'Compare projects',
        body: '<p><strong>Project progress</strong> lists each project with its total, completed, pending and overdue tasks.</p>',
        image: 'reports-tables.webp',
        alt: 'The Project progress table: each project with its total, completed, pending and overdue tasks and its completion.',
      },
      {
        title: 'See each person’s workload',
        body: '<p><strong>Employee workload</strong> shows how many tasks each person has, how many they completed and how many are overdue.</p>',
        image: 'reports-workload.webp',
        alt: 'The Employee workload section: a bar for each person’s assigned tasks and a table of assigned, completed and overdue tasks.',
      },
      {
        title: 'Export',
        body: '<p>At the top, choose what to export under <strong>Export</strong> — the full report or one section — and click <strong>Excel</strong>, <strong>PDF</strong> or <strong>CSV</strong>. CSV works for one section at a time.</p>',
        image: 'reports-export.webp',
        alt: 'The top of Reports with the Export list open (the full report or one section) beside the Excel, PDF and CSV buttons.',
      },
      {
        title: 'Meeting room reports',
        body: '<p>When meeting rooms are in use, click <strong>Show room reports</strong> at the bottom of Reports: <strong>Room usage</strong>, <strong>No-shows and releases</strong>, the <strong>Bookings list</strong> and <strong>Door screen health</strong>, by building and room.</p>',
        image: 'reports-rooms.webp',
        alt: 'Reports → Meeting rooms: the Report, Building and Room choices, PDF and Excel, and room usage for three rooms.',
      },
    ],
  },
  quiz('Quiz: Reports', [
    single(
      'Who can open Reports?',
      [
        right('Administrators and Managers', 'Yes — a Manager sees the projects of their own companies.'),
        wrong('Everyone', 'Only administrators and Managers see Reports.'),
        wrong('Clients', 'Clients never see Reports.'),
        wrong('Anyone on a project', 'Only administrators and Managers see Reports.'),
      ],
      'Reports is in the side menu for administrators and Managers.',
    ),
    single(
      'Which formats can you export a report to?',
      [
        right('Excel, PDF or CSV', 'Yes — CSV for one section at a time.'),
        wrong('Only PDF', 'Excel and CSV work too.'),
        wrong('PowerPoint', 'Reports export to Excel, PDF or CSV.'),
        wrong('Word', 'Reports export to Excel, PDF or CSV.'),
      ],
      'Use the Excel, PDF or CSV buttons at the top of the page.',
    ),
    single(
      'Where do you see how many tasks each person has?',
      [
        right('Employee workload', 'Yes — assigned, completed and overdue for each person.'),
        wrong('Project progress', 'That compares projects, not people.'),
        wrong('On-time delivery', 'That shows on-time and late tasks.'),
        wrong('Audit Logs', 'Audit Logs show who did what, not workload.'),
      ],
      'Employee workload lists every person’s tasks.',
    ),
    single(
      'What does the CSV export work for?',
      [
        right('One section at a time', 'Yes — pick a single section under Export first.'),
        wrong('Only the full report', 'For the full report use Excel or PDF.'),
        wrong('Only charts', 'CSV is for one section’s figures.'),
        wrong('Nothing — it is switched off', 'It works for one section at a time.'),
      ],
      'Choose one section under Export to use CSV.',
    ),
    single(
      'You want one project’s report in Excel. What do you do first?',
      [
        right('Pick the project under Filter', 'Yes — the export follows the filter.'),
        wrong('Click CSV', 'CSV is for one section; pick the project first.'),
        wrong('Open the project’s Team tab', 'Reports has its own filter.'),
        wrong('Ask the project manager', 'Pick the project under Filter, then click Excel.'),
      ],
      'The export follows the filter, so pick the project first.',
    ),
  ]),
];

// ── Module: Chat ──────────────────────────────────────────────────────────────────────────────

const chat: StarterLesson[] = [
  video('Video: Chat', 2),
  {
    kind: 'GUIDE',
    title: 'Talk with your team',
    minutes: 5,
    steps: [
      {
        title: 'Open Chat',
        body: '<p>Click <strong>Chat</strong> in the side menu. A red number on it means you have unread messages. Every project has its own channel under <strong>Project channels</strong>; one-to-one talks are under <strong>Direct messages</strong>.</p>',
        image: 'chat-channel.webp',
        alt: 'Chat with a project channel open: messages from three colleagues and one of yours, the Project channels and Direct messages lists, and the message box at the bottom.',
      },
      {
        title: 'Send a message',
        body: '<p>Click a channel or a person, type in the box at the bottom and press <strong>Enter</strong> to send. <strong>Shift+Enter</strong> starts a new line and <strong>@</strong> mentions someone. The paperclip attaches files (up to 10 MB each).</p>',
        image: 'chat-send.webp',
        alt: 'A message being written in the box at the bottom of the chat: @ and the start of a name show the people to mention, with the paperclip and the Send button beside the box.',
      },
      {
        title: 'Reply to a message',
        body: '<p>Point at a message and click the reply arrow. The message you are answering shows above the box. Type your reply and send it.</p>',
        image: 'chat-reply.webp',
        alt: 'A reply being written: “Replying to Hassan Ali” above the message box, under the message it answers.',
      },
      {
        title: 'Start a direct message',
        body: '<p>Click <strong>+</strong> (<strong>New message</strong>) next to Chat, then pick the person under <strong>Search people…</strong>. Type part of a name to find them.</p>',
        image: 'chat-direct.webp',
        alt: 'Chat with New message open: the Search people… box and a list of colleagues’ names and usernames to pick from.',
      },
      {
        title: 'Edit, delete or mute',
        body: '<p>Under <strong>More actions</strong> (⋯) on your own message you can <strong>Edit</strong> or <strong>Delete</strong> it. The ⋯ next to a conversation lets you add it to favorites, mute its notifications or archive it.</p>',
        image: 'chat-actions.webp',
        alt: 'A chat channel with More actions (⋯) open on your own message: Copy text, Edit and Delete.',
      },
    ],
  },
  quiz('Quiz: Chat', [
    single(
      'How do you start a new line without sending the message?',
      [
        right('Press Shift+Enter', 'Yes — Enter on its own sends.'),
        wrong('Press Enter', 'Enter sends the message.'),
        wrong('Press Tab', 'Tab moves to the next button.'),
        wrong('Press Escape', 'Escape doesn’t add a line.'),
      ],
      'Enter sends; Shift+Enter starts a new line.',
    ),
    single(
      'Where is each project’s chat?',
      [
        right('Its own channel, under Project channels', 'Yes — every project has one.'),
        wrong('Under Direct messages', 'Direct messages are one-to-one talks.'),
        wrong('In the project’s Team tab', 'Project chats are in Chat, under Project channels.'),
        wrong('Projects have no chat', 'Every project has its own channel.'),
      ],
      'Every project has its own channel, listed under Project channels.',
    ),
    single(
      'What can you do with a message you sent?',
      [
        right('Edit or delete it, under More actions (⋯)', 'Yes — on your own messages.'),
        wrong('Change who sent it', 'A message always shows who sent it.'),
        wrong('Nothing: a sent message can’t be changed', 'Use More actions (⋯) to edit or delete it.'),
        wrong('Move it into another project’s channel', 'You can edit or delete it; it stays in its conversation.'),
      ],
      'Use More actions (⋯) to edit or delete your own message.',
    ),
    single(
      'How do you start a direct message?',
      [
        right('Click + (New message) next to Chat and pick the person', 'Yes — then type and press Enter.'),
        wrong('Write @ and their name in a project channel', 'That mentions them in the channel.'),
        wrong('Open their profile in Settings', 'Use + (New message) next to Chat.'),
        wrong('Ask an administrator to add you', 'Anyone can start one with New message.'),
      ],
      'Click + (New message) next to Chat, pick the person under Search people…, then write and send.',
    ),
    single(
      'What does the red number on Chat in the side menu mean?',
      [
        right('You have unread messages', 'Yes — muted and archived conversations aren’t counted.'),
        wrong('Your tasks are overdue', 'Overdue tasks show in My Tasks.'),
        wrong('Chat is switched off', 'It counts unread messages.'),
        wrong('The number of projects you have', 'It counts unread messages.'),
      ],
      'The badge counts your unread messages.',
    ),
  ]),
];

// ── Module: MICO AI ───────────────────────────────────────────────────────────────────────────

const micoAi: StarterLesson[] = [
  video('Video: MICO AI', 2),
  {
    kind: 'GUIDE',
    title: 'Ask MICO AI',
    minutes: 4,
    steps: [
      {
        title: 'Open MICO AI',
        body: '<p>Click <strong>MICO AI</strong> in the side menu. It answers from your tasks, projects, meetings, reports and team chat — only from what you are allowed to see. Your chats are private to you.</p>',
        image: 'mico-ai-page.webp',
        alt: 'The MICO AI page: “How can I help?” with the person’s name, four suggested questions, and the question box at the bottom.',
      },
      {
        title: 'Ask a question',
        body: '<p>Type your question in the box at the bottom and press <strong>Enter</strong>, or click one of the suggested questions. You can also compare two periods, for example “What got worse since last month, and why?”</p>',
        image: 'mico-ai-ask.webp',
        alt: 'A question typed in the MICO AI box: “Which of my tasks are due this week?”, with the send button.',
      },
      {
        title: 'Check the answer',
        body: '<p>Click a source under the answer to open the record it came from. Check important figures before you share them. You can download a <strong>PDF report</strong>, <strong>Copy</strong> or <strong>Retry</strong>. Thumbs up or down says if it helped.</p>',
        image: 'mico-ai-answer.webp',
        alt: 'A MICO AI answer with its source and the buttons PDF report, Copy and Retry.',
      },
      {
        title: 'Ask about a file',
        body: '<p>MICO AI also reads the PDFs and photos attached to tasks you can see. Ask, for example: “What is the amount on the Fabrikam invoice?” The answer names the file it came from.</p>',
        image: 'mico-ai-file.webp',
        alt: 'An answer about the amount on an invoice, with the file it came from.',
      },
      {
        title: 'Changes only when you confirm',
        body: '<p>MICO AI can suggest changes, such as new tasks or a meeting. Nothing changes until you click <strong>Confirm</strong>, and you can undo for 15 minutes.</p>',
        image: 'mico-ai-confirm.webp',
        alt: 'A new task suggested by MICO AI, with the buttons Confirm and Cancel.',
      },
      {
        title: 'Find your chats again',
        body: '<p>Your earlier chats are listed on the left. Use <strong>Search chats</strong> to find one, or <strong>New chat</strong> to start again. If the page says MICO AI isn’t set up yet, ask an administrator to add the AI service in AI Management.</p>',
        image: 'mico-ai-chats.webp',
        alt: 'The list of chats with New chat, Search chats and two earlier chats.',
      },
    ],
  },
  quiz('Quiz: MICO AI', [
    single(
      'What does MICO AI answer from?',
      [
        right('Only the MICO360 data you are allowed to see', 'Yes — it never shows you records you can’t open yourself.'),
        wrong('Everything on the site, whoever asks', 'It only answers from what you are allowed to see.'),
        wrong('Websites on the internet', 'It answers from your tasks, projects, meetings, reports and team chat.'),
        wrong('Only your own chats with it', 'It answers from your tasks, projects, meetings, reports and team chat.'),
      ],
      'MICO AI answers from your tasks, projects, meetings, reports and team chat — only from what you are allowed to see.',
    ),
    single(
      'MICO AI suggests three new tasks. When are they created?',
      [
        right('Only after you click Confirm', 'Yes — and you can undo for 15 minutes.'),
        wrong('Straight away', 'Nothing changes until you confirm.'),
        wrong('The next morning', 'They are created when you click Confirm.'),
        wrong('When an administrator approves them', 'You confirm them yourself.'),
      ],
      'Suggested changes wait for your Confirm.',
    ),
    single(
      'What can you do under an answer?',
      [
        right('Download a PDF report, Copy it or Retry', 'Yes — all three are under each answer.'),
        wrong('Publish it on a public website', 'Answers stay inside MICO360; your chats are private.'),
        wrong('Send it to everyone in your projects', 'Your chats are private to you.'),
        wrong('Nothing', 'Each answer has PDF report, Copy and Retry.'),
      ],
      'Each answer has PDF report, Copy and Retry.',
    ),
    single(
      'Who can read your MICO AI chats?',
      [
        right('Only you', 'Yes — your chats are private to you.'),
        wrong('Everyone in your projects', 'Your chats are private.'),
        wrong('Your clients', 'Clients never see MICO AI chats.'),
        wrong('Anyone who searches for them', 'Only you can see them.'),
      ],
      'MICO AI chats are private to the person who asked.',
    ),
    single(
      'What do you do before you share an important figure from an answer?',
      [
        right('Open its source and check it', 'Yes — answers link to the records they come from.'),
        wrong('Ask the same question again', 'Check the source instead.'),
        wrong('Nothing: answers are always right', 'Check important figures first.'),
        wrong('Download the PDF report', 'The PDF has the same answer; check the source.'),
      ],
      'Answers link to their sources: check important figures before you share them.',
    ),
  ]),
];

// ── Module: Admin settings (administrators) ───────────────────────────────────────────────────

const admin: StarterLesson[] = [
  video('Video: Admin setup', 3),
  {
    kind: 'GUIDE',
    title: 'Manage people',
    minutes: 5,
    body: '<p>Administrators see an <strong>Admin</strong> group at the bottom of the side menu.</p>',
    steps: [
      {
        title: 'Open User Management',
        body: '<p>Click <strong>User Management</strong> in the Admin group. You see every account with its role, status and last sign-in.</p>',
        image: 'admin-users.webp',
        alt: 'The User & Profile Management page: a list of accounts with their email, role, status and last sign-in, and buttons for each account.',
      },
      {
        title: 'Add a person',
        body: '<p>Click <strong>+ New user</strong>. Type the first and last name, a <strong>Username</strong>, an <strong>Email</strong> and a <strong>Designation</strong>, and pick the <strong>Role</strong>: Employee, Manager, Administrator or Client. A <strong>Manager</strong> runs every project of their companies, with Management and Reports, but not the admin pages.</p>',
        image: 'admin-new-user.webp',
        alt: 'The New user window: First name, Last name, Username and Email, the “How will they get in?” choice, and the Role.',
      },
      {
        title: 'Choose how they get in',
        body: '<p>Under <strong>How will they get in?</strong>, email them an invitation link (recommended) or give them a temporary password yourself. Either way they choose their own password at their first sign-in. Click <strong>Create user</strong>.</p>',
        image: 'admin-get-in.webp',
        alt: 'How will they get in?: Email an invitation link is chosen, or give them a temporary password yourself; the link works for 3 days.',
      },
      {
        title: 'Change an account',
        body: '<p>Click <strong>Edit</strong> on a person’s row. Under <strong>Roles &amp; permissions</strong> tick Administrator, Manager or Employee, and under <strong>Account status</strong> choose Active, Inactive or Suspended. Under <strong>Training</strong>, <strong>Training manager</strong> lets someone run the Learning Hub without other administrator powers. Click <strong>Save changes</strong>.</p>',
        image: 'admin-edit-user.webp',
        alt: 'The Manage account window, right side: Account status, Roles & permissions (Administrator, Manager, Employee) and Training with the Training manager and Appreciation manager switches.',
      },
      {
        title: 'When someone leaves',
        body: '<p>Make the account <strong>Inactive</strong>. The person is signed out everywhere at once; their tasks, comments and history stay.</p>',
        image: 'admin-deactivate.webp',
        alt: 'Choosing Inactive asks first: “Deactivate Imran Siddiq?”, what happens (signed out everywhere; tasks and history stay), an optional reason and Deactivate.',
      },
      {
        title: 'Two-step sign-in',
        body: '<p>When email is set up: Admins and Managers get a code by email when they sign in on a new browser. A trusted browser asks again after 30 days. Lost a laptop? <strong>Settings → Sign-in &amp; security → Forget all trusted browsers</strong>.</p>',
        image: 'admin-two-step.webp',
        alt: 'Settings → Sign-in & security for an administrator: Two-step sign-in is on (code by email), with how many browsers are trusted; a trusted browser asks again after 30 days.',
      },
      {
        title: 'Sign someone out',
        body: '<p>Click <strong>Edit</strong> on a person’s row: <strong>Devices</strong> lists where they are signed in. Sign out one device, or all of them.</p>',
        image: 'admin-devices.webp',
        alt: 'The Devices card of an account: Chrome on Android and Chrome on Windows, each with Sign out, and Sign out of every device above.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Company settings',
    minutes: 4,
    steps: [
      {
        title: 'System Settings',
        body: '<p>Click <strong>System Settings</strong> in the Admin group. Its cards are in groups: <strong>Company &amp; people</strong>, <strong>Work</strong>, <strong>Meetings &amp; rooms</strong>, <strong>Notifications</strong>, <strong>Security &amp; sign-in</strong>, <strong>AI</strong>, <strong>Data &amp; backups</strong>, <strong>Logs</strong> and <strong>Learning</strong>. Use <strong>Find a setting</strong> to search.</p>',
        image: 'admin-settings.webp',
        alt: 'The System Settings page: the groups at the top (Company & people, Work, Meetings & rooms and more), Find a setting, and the Companies, User Management, Accounts, Import and Weather cards.',
      },
      {
        title: 'Third Party and Companies',
        body: '<p><strong>Third Party</strong>, in the Admin group, has two pages. <strong>Clients</strong> is where you make client accounts and choose the projects each client sees. <strong>Guest contacts</strong> are people outside the company named on tasks. <strong>Companies</strong> is inside System Settings: click <strong>Open Companies</strong>.</p>',
        image: 'admin-clients.webp',
        alt: 'The New client window (Third Party → Clients): the client’s name, email and organisation, how they get in, and Project access with one project and what they may do there.',
      },
      {
        title: 'AI Management',
        body: '<p>In <strong>AI Management</strong> you connect an AI provider (<strong>Providers</strong>), choose the models (<strong>Models</strong>) and the ones used first (<strong>Defaults</strong>), and turn AI features on or off (<strong>Features</strong>). <strong>Usage</strong>, <strong>Feedback</strong> and <strong>Quality check</strong> show how well they work.</p>',
        image: 'admin-ai.webp',
        alt: 'The top of AI Management: four cards (providers, models, the chat model now and features on) and the tabs Providers, Models, Defaults, Features, Usage, Feedback and Quality check.',
      },
      {
        title: 'Check what happened',
        body: '<p>Click your picture at the top right: the account menu under your name has <strong>Audit Logs</strong>, who did what and when; <strong>Error Log</strong>, problems in people’s browsers and on the server, kept for 30 days; and the <strong>Recycle Bin</strong>, deleted tasks kept for 60 days, which you can restore.</p>',
        image: 'admin-logs.webp',
        alt: 'The administrator’s account menu under their picture: Your profile, Settings, Recycle Bin, Error Log, Audit Logs and more.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'Appreciations',
    minutes: 4,
    body: '<p>Thank people on a day you choose. Administrators and people with the <strong>Appreciation manager</strong> permission use this page. Everyone can thank a colleague with <strong>Give appreciation</strong> in the account menu.</p>',
    steps: [
      {
        title: 'Open Appreciations',
        body: '<p>Administrators: open <strong>Admin</strong>, <strong>Celebrations</strong>, <strong>Appreciations</strong>. Appreciation managers: open <strong>Manage</strong>, <strong>Appreciations</strong>. <strong>Send</strong> makes a new one. <strong>Scheduled &amp; history</strong> lists the waiting and the sent ones. <strong>Templates</strong> keeps your ready-made messages and looks.</p>',
        image: 'admin-appreciations.webp',
        alt: 'The Appreciations page: the Send, Scheduled & history and Templates tabs, step 1 People with the list of people, and the Preview on the right.',
      },
      {
        title: 'Send one in three steps',
        body: '<p><strong>1. People</strong>: choose who to thank. <strong>2. Template</strong>: pick a look. <strong>3. Message &amp; day</strong>: write the message and pick the day. Check the <strong>Preview</strong>, then send it.</p>',
        image: 'appreciations-steps.webp',
        alt: 'Step 2, Template, with a look chosen from the cards, and beside it the Preview of the appreciation as the person will see it.',
      },
      {
        title: 'Appreciation managers',
        body: '<p>To let someone else send appreciations, open User Management, click <strong>Edit</strong> on their row and turn on <strong>Appreciation manager</strong>, under Training. It gives no other administrator powers.</p>',
        image: 'appreciations-manager.webp',
        alt: 'Two switches when editing a user: Training manager, off, and Appreciation manager, on, each with what it allows.',
      },
      {
        title: 'What the person sees',
        body: '<p>On the day, it opens by itself on the person’s screen and shows on their Dashboard. They click <strong>Accept appreciation</strong>, with a note if they like. It stays in <strong>My appreciations</strong>, in their account menu. Only they see the special-day look.</p>',
        image: 'appreciations-popup.webp',
        alt: 'An appreciation as the person sees it: the message, who it is from, a box for a note, and the Accept appreciation button.',
      },
    ],
  },
  quiz('Quiz: Admin settings', [
    single(
      'Which roles can you give a new user?',
      [
        right('Employee, Manager, Administrator or Client', 'Yes — pick the Role in the New user window.'),
        wrong('Only Employee', 'You can also make a Manager, an Administrator or a Client.'),
        wrong('Visitor', 'The roles are Employee, Manager, Administrator and Client.'),
        wrong('Owner or Guest', 'The roles are Employee, Manager, Administrator and Client.'),
      ],
      'Pick the Role in the New user window.',
    ),
    single(
      'You make someone’s account Inactive. What happens to their tasks?',
      [
        right('They stay, with their comments and history', 'Yes — the person just can’t sign in.'),
        wrong('They are deleted', 'Nothing is deleted; they just can’t sign in.'),
        wrong('They go to the Recycle Bin', 'Nothing is deleted, so nothing goes to the Recycle Bin.'),
        wrong('They move to you', 'They stay as they are.'),
      ],
      'Their tasks, comments and history stay; they just can’t sign in.',
    ),
    order(
      'Put the steps for adding a person in order.',
      ['Click + New user', 'Type the name, username and email', 'Choose how they get in', 'Click Create user'],
      'Fill in who they are, choose invitation link or temporary password, then create the account.',
    ),
    single(
      'Where can you see who did what, and when?',
      [
        right('Audit Logs, in the account menu under your name', 'Yes — every security-relevant change.'),
        wrong('Error Log', 'Error Log shows problems, not people’s actions.'),
        wrong('Third Party', 'Third Party holds Clients and Guest contacts.'),
        wrong('My Tasks', 'Look in Audit Logs, in the account menu.'),
      ],
      'Audit Logs, in the account menu under your name, list who did what, from where, and what changed.',
    ),
    single(
      'Who can schedule appreciations on the Appreciations page?',
      [
        right('Administrators and people with the Appreciation manager permission', 'Yes — give the permission in User Management → Edit.'),
        wrong('Everyone', 'Only administrators and Appreciation managers open this page.'),
        wrong('Only the person’s project manager', 'Only administrators and Appreciation managers open this page.'),
        wrong('Clients', 'Only administrators and Appreciation managers open this page.'),
      ],
      'Administrators find Appreciations in Admin → Celebrations, Appreciation managers under Manage.',
    ),
  ]),
];

// ── Module: Meeting rooms (all staff; hidden while rooms are turned off) ─────────────────────────

const rooms: StarterLesson[] = [
  video('Video: Meeting rooms', 2),
  {
    kind: 'GUIDE',
    title: 'Book a meeting room',
    minutes: 4,
    steps: [
      {
        title: 'Open Rooms',
        body: '<p>Click <strong>Rooms</strong> in the side menu. <strong>Find a room</strong> shows each room’s day on a timeline: the free times and the bookings (yours in colour). The arrows and <strong>Today</strong> change the day.</p>',
        image: 'rooms-find.webp',
        alt: 'The Rooms page on Find a room: the day’s timeline for three rooms with their bookings, a Book button beside each room, and the Book a room button at the top.',
      },
      {
        title: 'Book it',
        body: '<p>Click a free time on the timeline, or <strong>Book a room</strong>. Pick the <strong>Room</strong>, type a <strong>Title</strong>, the <strong>Date</strong> and <strong>Start time</strong>, choose how long, and click <strong>Book</strong>. Turn on <strong>Private</strong> and the room’s door screen shows only “Booked”.</p>',
        image: 'rooms-book.webp',
        alt: 'The Book a room window: Room, Title, Date, Start time, the lengths from 15 min to 1 h 30 min, the free time on a small timeline, the Private switch, the approval notice and the Book button.',
      },
      {
        title: 'Find a room in your own words',
        body: '<p>In the <strong>Find a room</strong> box, type what you need, for example “Room for 8 people tomorrow afternoon with a screen”, and click <strong>Find</strong>. Check the day, time and number of people, then click <strong>Book</strong> beside a room that fits.</p>',
        image: 'rooms-find-words.webp',
        alt: 'Find a room: “Room for 8 people tomorrow afternoon with a screen” typed in the box, what the page understood from it, and the rooms that fit, each with a Book button.',
      },
      {
        title: 'A room for a meeting',
        body: '<p>When you schedule a meeting, pick its <strong>Room</strong> in the meeting form: the room is booked with the meeting and moves with it.</p>',
        image: 'rooms-meeting.webp',
        alt: 'The meeting form with a room chosen: Room says it is free, and below it the room’s picture and seats and the Private box.',
      },
      {
        title: 'My bookings',
        body: '<p><strong>My bookings</strong> lists your bookings, each with <strong>Change</strong>, <strong>Make it a meeting</strong> and <strong>Cancel booking</strong>.</p><p>Some rooms need a manager’s or administrator’s approval: your booking says <strong>Waiting for approval</strong> and holds the room until then. One still waiting at its start is declined.</p>',
        image: 'rooms-mine.webp',
        alt: 'My bookings by day: three bookings, one marked Waiting for approval, each with Change, Make it a meeting and Cancel booking.',
      },
    ],
  },
  {
    kind: 'GUIDE',
    title: 'At the room’s door',
    minutes: 3,
    body: '<p>Many rooms have a tablet at the door — the door screen — showing who has the room and when it is free.</p>',
    steps: [
      {
        title: 'Your room PIN',
        body: '<p>On the Rooms page, set <strong>Your room PIN</strong>: type a <strong>New PIN</strong>, type it again and click <strong>Save PIN</strong>. At a door screen you tap your name, then type this PIN.</p>',
        image: 'rooms-pin.webp',
        alt: 'The Your room PIN boxes: New PIN and Type it again, Show the digits and the Save PIN button.',
      },
      {
        title: 'Check in',
        body: '<p>When your booking starts, check in at the door screen. If nobody checks in soon after the start, the room is released so others can use it.</p>',
        image: 'rooms-door.webp',
        alt: 'A room’s door screen: In use, Design review by Saif Al Hosni from 9:00 to 11:00, how long is left, the Extend and End now buttons, and today’s bookings on the right.',
      },
      {
        title: 'End early or extend',
        body: '<p>Finished early? Tap <strong>End now</strong> to free the room. Need more time? If the room is free after you, tap <strong>Extend +15</strong> or <strong>Extend +30</strong> (minutes). Tap your name and type your PIN.</p>',
        image: 'rooms-door-extend.webp',
        alt: 'The door screen of a room in use, with the buttons Extend +15, Extend +30 and End now.',
      },
      {
        title: 'Book at the door',
        body: '<p>A free room can be booked at its door. Under <strong>Book this room now</strong>, tap how long you need, for example 30 minutes or 1 hour. Then tap your name and type your PIN. Which buttons a door screen shows depends on the room.</p>',
        image: 'rooms-door-book.webp',
        alt: 'The door screen of a free room: under Book this room now, buttons from 15 minutes to 2 hours.',
      },
    ],
  },
  quiz('Quiz: Meeting rooms', [
    single(
      'How do you book a meeting room on its own (without a meeting)?',
      [
        right('On the Rooms page: click a free time, or Book a room', 'Yes — then pick the room, the time and the length.'),
        wrong('Send a chat message to an administrator', 'Book it yourself on the Rooms page.'),
        wrong('Add a task with the room’s name', 'Tasks don’t book rooms.'),
        wrong('Only from the Calendar', 'Use the Rooms page, or pick a Room in a meeting form.'),
      ],
      'Rooms → click a free time or Book a room.',
    ),
    single(
      'What happens if nobody checks in at the door screen after the booking starts?',
      [
        right('The room is released so others can use it', 'Yes — check in when you arrive.'),
        wrong('The meeting is cancelled for everyone', 'Only the room is freed.'),
        wrong('Nothing', 'An empty room is released.'),
        wrong('You are charged for the room', 'The room is simply released.'),
      ],
      'In a room with check-in, a booking nobody checks in to is released.',
    ),
    single(
      'You booked a room that needs approval. What does your booking say until a manager or administrator approves it?',
      [
        right('Waiting for approval — it holds the room until then', 'Yes — one still waiting at its start is declined.'),
        wrong('Cancelled', 'It waits for approval and holds the room.'),
        wrong('Private', 'Private only changes what the door screen shows.'),
        wrong('Checked in', 'You check in at the door when the booking starts.'),
      ],
      'A booking that needs approval says Waiting for approval and holds the room.',
    ),
    single(
      'What does Private do on a booking?',
      [
        right('The room’s door screen shows only “Booked”', 'Yes — the title and the name are not shown.'),
        wrong('It hides the room from everyone', 'Others still see the room is taken.'),
        wrong('It locks the door', 'It only changes what the door screen shows.'),
        wrong('It removes the booking from My bookings', 'It stays in your bookings.'),
      ],
      'A private booking shows only “Booked” on the door screen.',
    ),
  ]),
];

// ── Module: Meeting rooms for administrators (admins; hidden while rooms are turned off) ──────────

const roomsAdmin: StarterLesson[] = [
  video('Video: Meeting rooms for administrators', 2),
  {
    kind: 'GUIDE',
    title: 'Set up meeting rooms',
    minutes: 5,
    steps: [
      {
        title: 'Buildings and rooms',
        body: '<p>In the Admin group, open <strong>Meeting rooms</strong>, then <strong>Manage rooms</strong>. <strong>Add building</strong> first (and the companies that use it), then <strong>Add room</strong>: its name, floor, seats, equipment and photos, and its rules — for example whether bookings need approval. Each room has <strong>Edit</strong>, <strong>Archive</strong> and <strong>Delete</strong>.</p>',
        image: 'rooms-admin.webp',
        alt: 'Manage rooms: Add building and Add room, the counts, and the building Contoso HQ with three room cards, each with Edit, Door screens, View tablet screen, Archive and Delete.',
      },
      {
        title: 'Approve bookings',
        body: '<p>Bookings of a room that needs approval wait in <strong>Room approvals</strong>, in the Admin group under <strong>Meeting rooms</strong>. Click <strong>Approve</strong> or <strong>Decline</strong>. A waiting booking holds the room; one still waiting at its start is declined.</p>',
        image: 'rooms-approvals.webp',
        alt: 'Room approvals: two waiting bookings of the Boardroom, “Client visit” and “Quarterly review with Northwind”, each with Approve, Decline and Room details, and Approve all at the top.',
      },
      {
        title: 'Door screens',
        body: '<p>On a room’s card, click <strong>Door screens</strong>, type a name for the tablet and click <strong>Add and get a code</strong>. Open the website’s <strong>/door</strong> page on the tablet and type the code within 15 minutes. <strong>View tablet screen</strong> shows what the door shows.</p>',
        image: 'rooms-admin-door.webp',
        alt: 'The Door screens window of the Boardroom: the pairing code for Lobby door (hidden here), the New door screen box with Add and get a code, and Lobby door waiting to be paired.',
      },
      {
        title: 'How the door screens look',
        body: '<p>In <strong>System Settings</strong>, open <strong>Door screens</strong> to choose a template for every room, or one room at a time. The door screens change within seconds.</p>',
        image: 'rooms-door-look.webp',
        alt: 'The Door screens page: two of the templates, Split and Full colour, shown with a sample room, each with Show the weather and Use for all rooms.',
      },
      {
        title: 'Reports and the on/off switch',
        body: '<p><strong>Reports → Show room reports</strong> shows room usage, no-shows and releases, every booking and door screen health. Not using rooms? In System Settings, turn <strong>Meeting rooms</strong> off: Rooms is hidden for everyone (these lessons too) and nothing is deleted.</p>',
        image: 'rooms-usage-report.webp',
        alt: 'The Meeting rooms report on the Reports page: room usage for each room with bookings, hours, occupancy and no-shows, and PDF and Excel buttons.',
      },
    ],
  },
  quiz('Quiz: Meeting rooms for administrators', [
    single(
      'Where do you approve a booking of a room that needs approval?',
      [
        right('Room approvals, in the Admin group', 'Yes — click Approve or Decline.'),
        wrong('In Chat', 'Use Room approvals.'),
        wrong('On the door screen', 'Approvals are given in Room approvals.'),
        wrong('In Audit Logs', 'Audit Logs only list what happened.'),
      ],
      'Room approvals, in the Admin group, lists the waiting bookings.',
    ),
    single(
      'How do you connect a tablet as a room’s door screen?',
      [
        right('Door screens on the room’s card → Add and get a code, then type the code on the tablet’s /door page', 'Yes — the code works for 15 minutes.'),
        wrong('Sign in on the tablet with your own password', 'Never: a door screen uses a one-time code.'),
        wrong('Email the room’s name to the tablet', 'Use Add and get a code.'),
        wrong('Turn on Meeting rooms twice', 'Use Door screens on the room’s card.'),
      ],
      'Add and get a code gives a one-time code to type on the tablet’s /door page.',
    ),
    single(
      'What happens when you turn Meeting rooms off in System Settings?',
      [
        right('Rooms is hidden for everyone, and nothing is deleted', 'Yes — turn it on again and everything is as it was.'),
        wrong('Every room and booking is deleted', 'Nothing is deleted.'),
        wrong('Only employees stop seeing Rooms', 'It is hidden for everyone, administrators too.'),
        wrong('Meetings can’t be scheduled', 'Meetings carry on; only rooms are hidden.'),
      ],
      'Off hides Rooms for everyone; nothing is deleted.',
    ),
  ]),
];

// ── The client guide: Client portal (clients) ────────────────────────────────────────────────────
// 12 Nov: no sign-in lesson (a client who reads it is signed in already); the project pages come first.

const portal: StarterCourse = {
  key: CLIENT_GUIDE_KEY,
  title: 'Client portal basics',
  summary: 'Follow your projects, sign off finished work, and read the meeting minutes shared with you.',
  moduleKey: 'portal',
  audience: 'CLIENTS',
  difficulty: 'BEGINNER',
  status: 'PUBLISHED',
  completionRule: 'ALL_LESSONS',
  // 1.23.30 (D1, C3): the client guide gives its own certificate.
  certificateOn: true,
  certificateMonths: null,
  lessons: [
    video('Video: Client portal', 2),
    // Revision 11: a project shared by a link in an email (no account).
    video(SHARED_LINK_VIDEO_TITLE, 1),
    {
      kind: 'GUIDE',
      title: 'Your project, tasks and minutes',
      was: ['Tasks, sign-off and minutes'],
      minutes: 5,
      body: '<p>What you can do depends on the access the project team gave you.</p>',
      steps: [
        {
          title: 'Your projects',
          body: '<p><strong>Your projects</strong> shows the projects the team has shared with you and how far along each one is. Click a project to open it.</p>',
          image: 'portal-home.webp',
          alt: 'The Client portal home page, Your projects, with one project card showing its progress.',
        },
        {
          title: 'Follow the progress',
          body: '<p><strong>Progress &amp; tasks</strong> shows how much is done, the timeline from start to target, the milestones and the tasks shared with you. <strong>Download task list (PDF)</strong> keeps a copy.</p>',
          image: 'portal-project.webp',
          alt: 'A project in the Client portal: the Progress & tasks and Meetings & minutes tabs, the progress, the timeline and the milestones.',
        },
        {
          title: 'Open a task',
          body: '<p>In the task list, click a task to see its due date, status and description. <strong>Waiting for your sign-off</strong> means the team has finished it and needs your answer.</p>',
          image: 'portal-tasks.webp',
          alt: 'The Tasks list in the Client portal, with one finished task marked Waiting for your sign-off.',
        },
        {
          title: 'Sign it off',
          body: '<p>Under <strong>Sign off</strong>, click <strong>Accept</strong> if the work is done the way you need it, or <strong>Send back</strong> and say why.</p>',
          image: 'portal-task.webp',
          alt: 'A finished task in the Client portal with the Sign off box and its Accept and Send back buttons.',
        },
        {
          title: 'Ask a question or share a file',
          body: '<p>Under <strong>Comments</strong>, write a question or a note for the project team and click <strong>Send comment</strong>. Under <strong>Files</strong> you can download documents, and upload one when your access allows it.</p>',
          image: 'portal-comment.webp',
          alt: 'A task in the Client portal: Files with a document to download and Upload a document, and Comments with a question typed and Send comment.',
        },
        {
          title: 'Read the minutes',
          body: '<p>Open <strong>Meetings &amp; minutes</strong> to see the project’s meetings. Open a meeting to see its details, answer its invitation if you were invited, and download the minutes as a PDF once they are shared with you.</p>',
          image: 'portal-meetings.webp',
          alt: 'The Meetings & minutes tab with a held meeting that has minutes.',
        },
        {
          title: 'Notices and your password',
          body: '<p>The bell at the top shows your notices. <strong>Notification settings</strong>, at the bottom of the page, chooses what you are told about. <strong>Change password</strong> is at the top.</p>',
          image: 'portal-notices.webp',
          alt: 'The Client portal’s Notifications page: a task ready for your sign-off, Notification settings, and the bell and Change password at the top.',
        },
      ],
    },
    ...rev11.portalLinkGuides,
    quiz('Quiz: Client portal', [
      single(
        'A task says “Waiting for your sign-off”. What does it mean?',
        [
          right('The team has finished it and needs your answer', 'Yes — Accept it or Send it back.'),
          wrong('It hasn’t started yet', 'It is finished and waiting for you.'),
          wrong('It was deleted', 'It is finished and waiting for you.'),
          wrong('You must pay for it', 'Sign-off is about the work, not payment.'),
        ],
        'Sign-off asks whether the finished work is what you need.',
      ),
      trueFalse('If you send a task back, you must say why.', true, 'The team needs your reason to put it right.'),
      multiple(
        'What can you find on a project’s page in the Client portal?',
        [right('Its progress'), right('The tasks shared with you'), right('Meetings & minutes'), wrong('The team’s private chat', 'The team’s chat is never shown in the Client portal.')],
        'You see the progress, timeline, milestones, the shared tasks and the shared minutes.',
      ),
      single(
        'Where do you see how much of your project is done?',
        [
          right('Progress & tasks, on the project’s page', 'Yes — with the timeline and milestones.'),
          wrong('Change password', 'That only changes your password.'),
          wrong('Notification settings', 'That chooses what you are told about.'),
          wrong('The bell', 'The bell shows your notices.'),
        ],
        'Open your project: Progress & tasks shows how much is done.',
      ),
      single(
        'Where do you choose what you are told about?',
        [
          right('Notification settings, at the bottom of the page', 'Yes.'),
          wrong('Change password', 'That only changes your password.'),
          wrong('Download task list (PDF)', 'That downloads the task list.'),
          wrong('Sign off', 'Sign off is for finished tasks.'),
        ],
        'Notification settings is linked at the bottom of every portal page.',
      ),
      ...rev11.portalLinkQuiz,
    ]),
  ],
};

// ── MICO360 Tasks User Training (1.23.30): the modules, in the owner's order ────────────────────────────

/**
 * Who sees a module (training-access): 'general' modules are for all staff unless roleKeys narrows them; Reports
 * follows its page (administrators and company Managers); Running projects follows the Management page (people who
 * run a project, Managers, administrators); the admin modules are for administrators. The three Meeting rooms
 * modules are hidden while an administrator has turned rooms off.
 * Revision 11: a module's audience is one for all its lessons, so what was planned as "Appreciations and the Learning
 * Hub" is two modules (Appreciation managers / Training managers), and room approvals have their own small module (so
 * it hides with rooms) while their video (with birthdays) stays in For Managers.
 */
const MODULES: StarterModule[] = [
  { key: 'module:getting-started', title: 'Getting started', moduleKey: 'general', from: 'starter:getting-started' },
  { key: 'module:tasks', title: 'Tasks', moduleKey: 'tasks', from: 'starter:tasks' },
  { key: 'module:board', title: 'Kanban board', moduleKey: 'board', from: 'starter:board' },
  { key: 'module:projects', title: 'Projects', moduleKey: 'projects', from: 'starter:projects' },
  { key: 'module:templates-inspections', title: 'Templates and inspections', moduleKey: 'projects' },
  { key: 'module:calendar', title: 'Calendar', moduleKey: 'calendar', from: 'starter:calendar' },
  { key: 'module:meetings', title: 'Meetings & minutes', moduleKey: 'meetings', from: 'starter:meetings' },
  // Revision 7 (Dec 2026): new modules, no short course before them.
  { key: 'module:rooms', title: 'Meeting rooms', moduleKey: 'rooms' },
  { key: 'module:chat', title: 'Chat', moduleKey: 'chat', from: 'starter:chat' },
  { key: 'module:mico-ai', title: 'MICO AI', moduleKey: 'mico-ai', from: 'starter:mico-ai' },
  { key: 'module:people', title: 'People', moduleKey: 'general' },
  { key: 'module:running-projects', title: 'Running projects', moduleKey: 'management' },
  { key: 'module:monthly-reports', title: 'Monthly reports', moduleKey: 'general', roleKeys: ['monthly-report-people', 'admins'] },
  // Revision 11: no roleKeys any more — the 'reports' module key lets administrators and company Managers in.
  { key: 'module:reports', title: 'Reports', moduleKey: 'reports', from: 'starter:reports' },
  { key: 'module:for-managers', title: 'For Managers', moduleKey: 'general', roleKeys: ['managers', 'admins'] },
  { key: 'module:room-approvals', title: 'Room approvals', moduleKey: 'rooms', roleKeys: ['managers', 'admins'] },
  { key: 'module:appreciations', title: 'Appreciations', moduleKey: 'general', roleKeys: ['appreciation-managers', 'admins'] },
  { key: 'module:learning-hub', title: 'Managing the Learning Hub', moduleKey: 'training', roleKeys: ['training-managers', 'admins'] },
  { key: 'module:admin', title: 'Admin settings', moduleKey: 'admin', roleKeys: ['admins'], from: 'starter:admin' },
  { key: 'module:admin-notices', title: 'Admin: notices and messages', moduleKey: 'admin', roleKeys: ['admins'] },
  { key: 'module:admin-reports-ai', title: 'Admin: monthly reports and AI', moduleKey: 'admin', roleKeys: ['admins'] },
  { key: 'module:admin-logs-backups', title: 'Admin: logs, space and backups', moduleKey: 'admin', roleKeys: ['admins'] },
  { key: 'module:rooms-admin', title: 'Meeting rooms for administrators', moduleKey: 'rooms', roleKeys: ['admins'] },
];

/** The Appreciations guide was in Admin settings until revision 11; it keeps its title, so it keeps everyone's progress. */
const APPRECIATIONS_GUIDE = 'Appreciations';
const appreciationsGuide = admin.filter((l) => l.kind === 'GUIDE' && l.title === APPRECIATIONS_GUIDE);

// Revision 11: the video slots follow the approved plan of 43 videos ("Video: <the plan's title>", minutes rounded up).
const LESSONS_OF: Readonly<Record<string, StarterLesson[]>> = {
  'module:getting-started': grown(gettingStarted, {
    videos: [
      video('Video: Your Dashboard and My Priorities Today', 2),
      video('Video: Your settings and notices', 2),
      video('Video: Install the app and work without internet', 2),
      video('Video: Activity and Notifications', 2),
      video('Video: Learning goals and Ask about this course', 2),
    ],
    guides: [...rev11.gettingStartedGuides, ...rev21.learningGoalGuides],
    questions: [...rev11.gettingStartedQuiz, ...rev21.learningGoalQuiz],
  }),
  'module:tasks': grown(tasks, {
    videos: [
      video('Video: Tasks: checklists, blockers and reminders', 2),
      video('Video: Tasks: tidy up', 2),
      video('Video: Find things: search, Bookmarks and Starred', 2),
      video('Video: Tasks from Excel and from comments', 2),
    ],
    guides: [...rev11.tasksGuides, ...rev11.tasksFindGuides],
    questions: [...rev11.tasksQuiz, ...rev11.tasksFindQuiz],
  }),
  'module:board': board,
  'module:projects': grown(projects, {
    videos: [video('Video: Timeline and Workload', 2), video('Video: Project photos and decisions', 2)],
    guides: [...rev11.projectsGuides, ...rev21.projectPhotosGuides],
    questions: [...rev11.projectsQuiz, ...rev21.projectPhotosQuiz],
  }),
  'module:templates-inspections': [
    video('Video: Templates', 2),
    video('Video: Inspections', 2),
    ...rev11.templatesGuides,
    quiz('Quiz: Templates and inspections', rev11.templatesQuiz),
  ],
  'module:calendar': grown(calendar, { guides: rev11.calendarGuides, questions: rev11.calendarQuiz }),
  'module:meetings': grown(meetings, { guides: rev21.decisionsGuides, questions: rev21.decisionsQuiz }),
  'module:rooms': rooms,
  'module:chat': grown(chat, {
    videos: [video('Video: Project chat beside your work', 2)],
    guides: rev21.projectChatGuides,
    questions: rev21.projectChatQuiz,
  }),
  'module:mico-ai': grown(micoAi, {
    videos: [video('Video: AI helpers around the site', 2)],
    guides: rev11.micoAiGuides,
    questions: rev11.micoAiQuiz,
  }),
  'module:people': [
    video('Video: People: Departments, My performance, Birthdays, Appreciations', 2),
    ...rev11.peopleGuides,
    quiz('Quiz: People', rev11.peopleQuiz),
  ],
  'module:running-projects': [
    video('Video: Run a project', 2),
    video('Video: The Management page', 2),
    ...rev11.runningGuides,
    quiz('Quiz: Running projects', rev11.runningQuiz),
  ],
  'module:monthly-reports': [
    video('Video: Monthly reports: write and submit', 2),
    video('Video: Monthly reports: review and approve', 2),
    video('Video: Management reports', 1),
    ...rev11.monthlyGuides,
    quiz('Quiz: Monthly reports', rev11.monthlyQuiz),
  ],
  'module:reports': reports,
  'module:for-managers': [
    video('Video: Automatic rules', 2),
    video('Video: Manager’s desk: room approvals and birthdays', 2),
    ...rev11.managersGuides,
    quiz('Quiz: For Managers', rev11.managersQuiz),
  ],
  'module:room-approvals': [...rev11.roomApprovalsGuides, quiz('Quiz: Room approvals', rev11.roomApprovalsQuiz)],
  'module:appreciations': [
    video('Video: Appreciations: send and schedule', 2),
    ...appreciationsGuide,
    ...rev11.appreciationsGuides,
    quiz('Quiz: Appreciations', rev11.appreciationsQuiz),
  ],
  'module:learning-hub': [
    video('Video: Manage the Learning Hub', 3),
    ...rev11.lhManageGuides,
    ...rev21.trackingGuides,
    quiz('Quiz: Managing the Learning Hub', [...rev11.lhManageQuiz, ...rev21.trackingQuiz]),
  ],
  'module:admin': grown(admin.filter((l) => !appreciationsGuide.includes(l)), {
    videos: [video('Video: Admin: companies, clients and guests', 2), video('Video: System Settings tour', 2)],
    guides: rev11.adminGuides,
    questions: rev11.adminQuiz,
  }),
  'module:admin-notices': [
    video('Video: Notification & Scheduling centre', 2),
    video('Video: SMS, WhatsApp, Weather and the email log', 2),
    ...rev11.adminNotifyGuides,
    ...rev11.adminMessagesGuides,
    quiz('Quiz: Admin: notices and messages', [...rev11.adminNotifyQuiz, ...rev11.adminMessagesQuiz]),
  ],
  'module:admin-reports-ai': [
    video('Video: Monthly reports setup', 3),
    video('Video: Build and send the management report', 2),
    video('Video: AI Management', 2),
    ...rev11.adminMonthlyGuides,
    ...rev11.adminAiGuides,
    quiz('Quiz: Admin: monthly reports and AI', [...rev11.adminMonthlyQuiz, ...rev11.adminAiQuiz]),
  ],
  'module:admin-logs-backups': [
    video('Video: Logs and space: Error Log, Audit Logs, System Usage', 2),
    video('Video: Backups and restore', 2),
    ...rev11.adminLogsGuides,
    quiz('Quiz: Admin: logs, space and backups', rev11.adminLogsQuiz),
  ],
  'module:rooms-admin': roomsAdmin,
};

/** Revision 2's short courses, in the old order: their key → the module key (the one-course conversion's map). */
export const SHORT_COURSE_MODULES: readonly { courseKey: string; module: string }[] = [
  'starter:getting-started',
  'starter:tasks',
  'starter:board',
  'starter:meetings',
  'starter:calendar',
  'starter:projects',
  'starter:reports',
  'starter:chat',
  'starter:mico-ai',
  'starter:admin',
].map((courseKey) => ({ courseKey, module: MODULES.find((m) => m.from === courseKey)!.key }));

const userTraining: StarterCourse = {
  key: USER_TRAINING_KEY,
  // Printed on the certificates (D5).
  title: 'MICO360 Tasks User Training',
  summary: 'Everything you need to use MICO360 Tasks, one part at a time. You see the parts for your role; finish them all for your certificate.',
  moduleKey: 'general',
  audience: 'STAFF',
  difficulty: 'BEGINNER',
  status: 'PUBLISHED',
  position: -1,
  completionRule: 'ALL_LESSONS',
  certificateOn: true,
  certificateMonths: null,
  modules: MODULES,
  lessons: MODULES.flatMap((m) => (LESSONS_OF[m.key] ?? []).map((l) => ({ ...l, module: m.key }))),
};

/** The starter courses, in catalogue order: the one staff course first (its position is -1), then the client guide. */
export const STARTER_COURSES: StarterCourse[] = [userTraining, portal];
