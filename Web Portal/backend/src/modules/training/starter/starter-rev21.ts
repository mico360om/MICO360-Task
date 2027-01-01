import type { StarterLesson, StarterQuestion } from './starter-types';
import { right, single, wrong } from './starter-helpers';

// Revision 21 (1 Jan 2027): short guides for what 1.57 to 1.61 brought — the learning goal and Ask about this course,
// project photos, the Decisions list, the project chat window and the course tracking page — each with one question.

export const learningGoalGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Your learning goal and reminders',
    minutes: 3,
    steps: [
      {
        title: 'See your goal for today',
        body: '<p>Open <strong>Learning Hub</strong>, then <strong>My learning</strong>. The <strong>Today</strong> card shows your learning minutes, this week’s days and how many working days in a row you learned. The minutes count while a lesson is open and you are using it.</p>',
        image: 'start-goal.webp',
        alt: 'The Today card in My learning: 5 of 10 minutes, the days of the week with a mark on the days learned, 3 working days in a row, and Goal and reminders.',
      },
      {
        title: 'Choose your goal and reminders',
        body: '<p>Click <strong>Goal and reminders</strong>. Choose a <strong>Daily goal</strong> of 10, 15 or 20 minutes, or none. <strong>Remind me</strong> and <strong>Reminder time</strong> set when a reminder may come. You get one message a day at most, and none on days off or in quiet hours.</p>',
        image: 'start-goal-settings.webp',
        alt: 'The Learning reminders card in Settings: Daily goal, Remind me, Reminder time, Well-done messages and a switch for each unfinished course.',
      },
      {
        title: 'Ask about this course',
        body: '<p>Under a lesson, open <strong>Ask about this course</strong>, type <strong>Your question</strong> and click <strong>Ask</strong>. AI answers from this course only and links to the lesson that says so. Check the lesson before you rely on the answer. It isn’t there in quizzes, or when AI is off.</p>',
        image: 'start-ask.webp',
        alt: 'Ask about this course under a lesson: a question, the short answer, and under Where the course says so a link to the lesson and step.',
      },
    ],
  },
];
export const learningGoalQuiz: StarterQuestion[] = [
  single(
    'Where do you change your daily learning goal?',
    [
      right('Goal and reminders, on the Today card in My learning', 'Yes — it opens the Learning reminders card in your Settings.'),
      wrong('Only an administrator can change it', 'The company sets a starting goal; you can choose your own.'),
      wrong('In each lesson', 'A lesson has no goal setting.'),
      wrong('In the quiz', 'A quiz has no goal setting.'),
    ],
    'Goal and reminders on the Today card opens the Learning reminders card, where you choose your own goal.',
  ),
];

export const projectPhotosGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Project photos',
    minutes: 3,
    steps: [
      {
        title: 'See every photo of a project',
        body: '<p>Open a project and click the <strong>Photos</strong> tab. It gathers the pictures from the project’s tasks and meetings, newest day first. Choose <strong>All</strong>, <strong>Tasks</strong> or <strong>Meetings</strong>, or set <strong>From</strong> and <strong>To</strong>.</p>',
        image: 'projects-photos.webp',
        alt: 'The Photos tab of a project: All, Tasks and Meetings, the From and To dates, and pictures under each day with their task and who added them.',
      },
      {
        title: 'Look closer',
        body: '<p>Click a picture to see it large. Use the arrows to go to the next one. <strong>Open task</strong> or <strong>Open meeting</strong> takes you to where it was added. A meeting’s picture shows only to people who can open that meeting.</p>',
        image: 'projects-photos-view.webp',
        alt: 'One project picture shown large, with arrows at both sides, the task’s name at the top and the Open task button.',
      },
      {
        title: 'Choose photos for the client',
        body: '<p>If you run the project, click <strong>PDF for the client</strong>. Tick up to 60 pictures; the ones marked <strong>Show to client</strong> on their task start ticked. Then click <strong>Make the PDF…</strong>.</p>',
        image: 'projects-photos-tick.webp',
        alt: 'Choosing photos for the client: a tick box on each picture, how many are ticked, Untick all, Cancel and Make the PDF….',
      },
      {
        title: 'Save the PDF',
        body: '<p>Check the <strong>Title</strong>. Leave <strong>Show task and meeting names</strong> off if the client should not see them. Click <strong>Make the PDF</strong>. The file is saved on your device. Nothing is sent, so you send it yourself.</p>',
        image: 'projects-photos-pdf.webp',
        alt: 'The PDF for the client window: the Title, the Show task and meeting names box, Cancel and Make the PDF.',
      },
    ],
  },
];
export const projectPhotosQuiz: StarterQuestion[] = [
  single(
    'You click Make the PDF for the client. What happens to the file?',
    [
      right('It is saved on your device, and you send it yourself', 'Yes — nothing is sent to the client by the site.'),
      wrong('It is emailed to the client', 'The site sends nothing.'),
      wrong('It appears in the Client portal', 'It is only saved on your device.'),
      wrong('It is added to a task', 'No task is changed.'),
    ],
    'The PDF is saved on your device. Nothing is sent.',
  ),
];

export const decisionsGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'The Decisions list',
    minutes: 3,
    steps: [
      {
        title: 'Say who decided',
        body: '<p>In a meeting’s notes, choose the kind <strong>Decision</strong> and write what was decided. Click <strong>Decided by (optional)</strong> and tick the people, guests too. Leave it empty if you don’t need it.</p>',
        image: 'decisions-by.webp',
        alt: 'Decided by on a decision: one person chosen, the Find a person box and the meeting’s people with tick boxes.',
      },
      {
        title: 'Open the list',
        body: '<p>In the side menu, under <strong>Meetings</strong>, click <strong>Decisions</strong>. It shows what was decided in the meetings you can open, newest meeting first. Each card has who decided, the meeting, its date and the project. Click the meeting to open it.</p>',
        image: 'decisions-list.webp',
        alt: 'The Decisions page: the search box, the filters, and two decisions with who decided, the meeting, its date and the project.',
      },
      {
        title: 'Find a decision',
        body: '<p>Type a word of the decision in the search box. You can also choose a project, a person, or the dates in <strong>Meeting from</strong> and <strong>Meeting to</strong>. <strong>Clear filters</strong> shows everything again.</p>',
        image: 'decisions-find.webp',
        alt: 'The Decisions page with the word switch typed in the search box: one decision is left, and Clear filters shows.',
      },
      {
        title: 'The decisions of one project',
        body: '<p>Open a project and click its <strong>Meetings</strong> tab. <strong>Decisions</strong> shows the latest ones. <strong>See all decisions</strong> opens the full list for that project.</p>',
        image: 'decisions-project.webp',
        alt: 'The Decisions part of a project’s Meetings tab: two decisions with their meeting and date, and See all decisions.',
      },
    ],
  },
];
export const decisionsQuiz: StarterQuestion[] = [
  single(
    'Which decisions do you see on the Decisions page?',
    [
      right('Those from the meetings you can open', 'Yes — the same people as the meeting itself.'),
      wrong('Every decision in the company', 'You see only the meetings you can open.'),
      wrong('Only the ones you decided', 'You can filter by person, but the list is wider than that.'),
      wrong('Only today’s', 'It lists all dates, newest meeting first.'),
    ],
    'The list has the decisions from every meeting you can open.',
  ),
];

export const projectChatGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Project chat beside your work',
    minutes: 3,
    steps: [
      {
        title: 'Open the project’s chat',
        body: '<p>Open one project, or choose it on the <strong>Kanban Board</strong>, and click <strong>Chat</strong> at the top. A number on the button shows unread messages. With all projects on the board there is no <strong>Chat</strong> button.</p>',
        image: 'chat-window-open.webp',
        alt: 'The top of the Kanban Board with one project chosen: Open project, then the Chat button, then Excel.',
      },
      {
        title: 'Write while you work',
        body: '<p>The chat opens in a small window, and the page behind it still works. It is the project’s own channel: what you write here is also on the <strong>Chat</strong> page. On a phone it fills the screen.</p>',
        image: 'chat-window.webp',
        alt: 'The project chat window in the corner of the Kanban Board: the team’s messages, a line above the unread ones, and a message being typed.',
      },
      {
        title: 'More chat options',
        body: '<p>Click <strong>⋮</strong> at the top of the window to search the conversation, see the members or mute it. <strong>Move to the other side</strong> puts the window in the other corner. The arrow beside it opens the same conversation on the <strong>Chat</strong> page.</p>',
        image: 'chat-window-menu.webp',
        alt: 'The chat window’s menu: Search in conversation, Members, Mute notifications, Add to favorites and Move to the other side.',
      },
      {
        title: 'Make it small',
        body: '<p>Click <strong>Minimise chat</strong> (the line) to shrink the window to a bar. New messages show as a number on it. Click the bar to open the chat again, or <strong>×</strong> to close it.</p>',
        image: 'chat-window-bar.webp',
        alt: 'The chat window made small: a bar with the project’s name and × in the corner of the board.',
      },
    ],
  },
];
export const projectChatQuiz: StarterQuestion[] = [
  single(
    'You write in the chat window on the Kanban Board. Who can read it?',
    [
      right('Everyone in the project’s channel, here or on the Chat page', 'Yes — it is the same conversation in both places.'),
      wrong('Only people who have the board open', 'The Chat page shows it too.'),
      wrong('Only you', 'It is a team conversation.'),
      wrong('Everyone in the company', 'Only the members of the project’s channel.'),
    ],
    'The window and the Chat page show one and the same project channel.',
  ),
];

export const trackingGuides: StarterLesson[] = [
  {
    kind: 'GUIDE',
    title: 'Track courses and send reminders',
    minutes: 4,
    body: '<p>For Training managers and administrators.</p>',
    steps: [
      {
        title: 'Open People and courses',
        body: '<p>In the <strong>Learning Hub</strong>, open <strong>Reports</strong>. <strong>People and courses</strong> has a row for each person and course. Use the filters at the top. Click a total, such as <strong>Overdue</strong>, to see only those rows. The list updates every 30 seconds.</p>',
        image: 'courses-track.webp',
        alt: 'People and courses in the training reports: the filters, and the totals Assigned, Not started, In progress, Completed, Overdue and the completion rate.',
      },
      {
        title: 'Read the list',
        body: '<p>Each row shows the status, the progress, the due date, the last activity and when the person was last reminded. <strong>Sort by</strong> changes the order. <strong>Excel</strong> and <strong>PDF</strong> save the list you see.</p>',
        image: 'courses-track-overdue.webp',
        alt: 'Three overdue rows: the person, the course, the status, the progress, the due date in red, the last activity and Remind.',
      },
      {
        title: 'See one person',
        body: '<p>Click a person’s name to see all their courses, with the lessons done and left. From here you can also remind them or save their list.</p>',
        image: 'courses-track-person.webp',
        alt: 'One person’s courses: the progress of each, its lessons marked Done or Not done, and the Excel, PDF and Remind buttons.',
      },
      {
        title: 'Send a reminder',
        body: '<p>Click <strong>Remind</strong> on a row, or tick several rows and click <strong>Send reminder</strong>. Add a short message if you like, then send. It goes to their notifications and by email at once. A person can get one reminder a day about the same course.</p>',
        image: 'courses-track-remind.webp',
        alt: 'The Send a course reminder window: three people each get one message, Your message filled in, Cancel and Send to 3 people.',
      },
    ],
  },
];
export const trackingQuiz: StarterQuestion[] = [
  single(
    'How do you remind everyone who is late with a course?',
    [
      right('Click the Overdue total, tick the rows and click Send reminder', 'Yes — each person gets one message with their unfinished courses.'),
      wrong('Assign the course again', 'They already have it.'),
      wrong('Publish the course again', 'Publishing reminds nobody.'),
      wrong('You can only remind one person at a time', 'Tick as many rows as you need.'),
    ],
    'The Overdue total shows only late rows. Tick them and send one reminder to all.',
  ),
];
