# Changelog

Every release of MICO360 Tasks: the web portal and its server, the Android app and the Chrome
extension, which share one version number.

Versions follow [Semantic Versioning](https://semver.org) (Major.Minor.Patch):
- a **major** release (2.0.0) changes something people or other systems rely on (marked BREAKING);
- a **minor** release (1.1.0) adds new features;
- a **patch** release (1.0.1) improves, secures or fixes what is there.

List each change under **[Unreleased]** as it is made, in one of four sections: New features,
Improvements, Security, Bug fixes. `node tools/release/release.mjs` then turns them into the next
version (see [docs/RELEASES.md](docs/RELEASES.md)). Security entries are shown to administrators only.

## [Unreleased]

## [1.61.3] - 2027-01-02

### Improvements
- **Learning Hub:** four new videos to watch: project chat beside your work, tasks from Excel and from comments, project photos and decisions, and learning goals and Ask about this course.
- **Birthday greetings:** four more built-in greetings (eight now), in English and Arabic. The greeting email has a new look with a large picture, and the birthday card is redesigned in the company’s colours.
- **Birthdays → Settings:** every built-in greeting shows its full message, can be previewed, and can be used as a start for your own.

### Security
- Updated three helper packages (glob, minimatch and nonrecursive-glob-match) to fix 14 moderate and low security notices.

## [1.61.2] - 2027-01-01

### Improvements
- **Learning Hub, five new step-by-step guides:** your learning goal and Ask about this course, project photos, the Decisions list, project chat beside your work, and (for Training managers and administrators) tracking courses and sending reminders. Each has pictures and a quiz question, in English and Arabic.
- **Four new video lessons** have their place in the course. Learners see each one as soon as its link is added.
- The training reports step now says to open Summary first, with a new picture.

## [1.61.1] - 2026-12-31

### Improvements
- **“A Super Urgent SMS didn’t reach you” email:** it now shows the whole task: project, priority, status, dates and how late it is, progress, checklist, the people on it, attachments and description. The task’s number and title are in the subject. Someone who can no longer open the task doesn’t get these details.

## [1.61.0] - 2026-12-31

### New features
- **Project chat on the Kanban Board and the project page:** press Chat to talk with the project’s team without leaving the page. It is the same conversation as on the Chat page, with the full history, names, times, files and new messages as they arrive. You can keep moving cards and opening tasks behind it, minimise it, move it to the other side of the screen, or open it on the Chat page. On a phone it fills the screen.
- The Chat button shows how many messages you have not read in that project, and the window follows when you change project on the board.

## [1.60.1] - 2026-12-30

### Bug fixes
- **Good morning email:** with "Show my projects only" on, "Your projects", "Overdue and waiting in your projects" and the number of tasks waiting for your approval now cover only the projects you own, manage or are on the team of. Tasks assigned to you and meetings you are invited to still show, whatever the project.
- **Dashboard, tasks to approve:** for Managers with "Show my projects only" on, My Priorities Today now lists only the approvals of their own projects, as My Tasks does.

## [1.60.0] - 2026-12-30

### New features
- **Excel on each project’s board:** open one project on the Kanban Board and press Excel. Download a template made for that project (its own columns, priorities, categories, team and extra fields, with two sample rows), fill it in and import the tasks. Before anything is saved you see which board column each task goes to, which tasks are already there and what is wrong with the others. An import can be undone for 24 hours.
- **Everyone on a project can import tasks into it,** and undo their own import. Super Urgent and approvals keep their rules, and nobody can delete other tasks this way.
- **Export a project’s tasks to Excel:** all of them, or only the ticked ones, with the people, priorities, dates, status, categories, checklist and the project’s own fields. The file can be imported into another project.
- **Export meetings to Excel:** the Meetings page saves the meetings it shows, with your search, filters and order.

### Improvements
- Importing tasks now also reads the start date, estimated hours and categories, dates in a project’s own date fields, and long descriptions in full. When a project asks for a category on every task, rows without one are shown as problems.
- What an import says about each row is now in Arabic for people who use the site in Arabic, and dates in the “rows with problems” file are shown as dates.

## [1.59.0] - 2026-12-29

### New features
- **Learning Hub tracking:** Learning Hub → Reports now opens on “People and courses”: one row for each person and course, with the status (Not started, In progress, Completed, and Overdue), progress, lessons done and left, due date, last activity and last reminder. Filter by company, department, employee, course, status and dates, search, sort, or press a total at the top to see just those people. It refreshes by itself every 30 seconds. Administrators also find it in the Admin menu. Everyone sees the same people as before.
- **One person’s courses:** press a name to see all their courses, with the lessons done and left by module.
- **Course reminders:** administrators and Training managers can remind one person, the ticked people or the whole filtered list. You see who gets it before sending and can add a message. Each person gets one message in their notifications and by email, and not more than one a day about the same course.
- **Emails about mandatory courses:** the reminders for mandatory courses that are due soon or overdue now also go by email. Administrators can switch this off in the Learning Hub settings, and each person can switch it off for themselves. Optional courses stay in the notifications only.
- **Excel and PDF of the tracking list:** with the page’s filters, in English or Arabic, for everyone, one person or one course.

### Improvements
- The Departments report’s PDF in Arabic now has its “All departments” line in Arabic too.

## [1.58.1] - 2026-12-28

### Improvements
- Error Log: pictures that a browser extension (the Aitopia AI side panel) puts into the page are no longer listed as blocked files. They were never part of the site.

### Bug fixes
- **Search no longer holds up the site:** a search that found long files could keep the server busy for 3 to 4 seconds, and everyone else waited meanwhile. Marking the found words in long texts now takes a small fraction of that time. The results are the same.

## [1.58.0] - 2026-12-27

### New features
- **Management reports for company Managers:** a Manager builds the month’s report of their own companies, reads and edits the draft, asks the administrators to approve it with one press, and sends it once it is approved. The Manager gets a notice when it is approved. Approving, the “All companies” report, templates and who receives it stay with the administrators.
- **Learning Hub — Ask about this course:** a question box under each lesson, for staff. It gives a short answer from that course’s lessons only, in English or Arabic, with links to the lesson and step it comes from. When the course doesn’t say, it says so and shows the closest lesson. It never appears in quizzes or the Client portal, it reads only lessons you can open, and your questions and the answers aren’t kept. Each question counts toward your AI limit. Administrators can switch it off in AI Management → AI features.
- **Photos on the project page:** a new Photos tab shows the pictures attached to the project’s tasks and to its meetings’ notes, by day, each with its task or meeting and who added it. Filter by dates, tasks or meetings, and open a picture to look through them one after another. A meeting’s pictures show only to people who can open that meeting.
- **A PDF of project photos for the client:** whoever runs the project ticks up to 60 pictures and makes a PDF with the project’s name, a title and the pictures by day. Pictures marked “Show to client” start ticked. Task, meeting and people names stay out unless you ask for them. Nothing is sent by itself.
- **Decisions:** a new page in the menu under Meetings lists every decision from the meetings you can open, newest meeting first, with its project, meeting, date and who decided it. Search the words, or filter by project, person and dates. A project’s Meetings tab has “See all decisions”, which opens it for that project.
- **Meetings — “Decided by”:** a note of type Decision can say who decided it: one or more people of the meeting, guests too. Anyone who can edit the note can fill it in, also on older decisions; until then they say who wrote them.

### Improvements
- **MICO AI knows the new management report rules:** it now explains that company Managers build and send their own companies’ management reports, and that an administrator approves them.
- Error Log: requests held up on the way to the site (a pause in the person's connection or at the hosting), while the site itself answered quickly, are now one Network row, "Requests were held up on the way", instead of a "Slow request" row for every address.
- Error Log export: the file now says how long a slow page or click took, the connection used, and whether the server was busy with other work.

### Security
- **Backups keep the hosting settings and keys too, only in locked copies:** a copy locked with a backup key also holds the settings MICO360 Tasks uses, so a lost server can be set up again. The backup key itself is never inside a copy, a restore never changes the settings, and the website never shows them. Admin → Backups says for each copy whether they are included.

## [1.57.0] - 2026-12-26

### New features
- **Learning Hub — a small daily goal:** staff with an unfinished course see “Today” on My learning: minutes learned of a goal of 10, 15 or 20 minutes, this week’s days, and the working days in a row it was met.
- **Learning reminders:** after 2 working days without learning, one message with your progress and a link straight to the next lesson; then every 3 working days, and once a week if you stay away. Never more than one a day, and none on days off, in quiet hours, during Pause, or while a course is overdue.
- **Well-done messages** at a quarter, half and three quarters of a course, and after 5, 10 and 20 working days in a row.
- **Settings → Notifications → Learning reminders:** choose your own goal, how often and at what time, turn it all off, or stop reminders for one course.
- **System Settings → Learning:** administrators switch goals and reminders on or off and choose the site’s defaults.
- **Learning Hub reports — Learning time:** minutes, days learned and days the goal was met for each person, on the page and in the Excel and PDF files, for the same people who can already see those reports. Minutes are counted from this version on.

## [1.56.3] - 2026-12-26

### Improvements
- **Learning Hub — the last 11 lessons show the new videos too:** Getting started, Tasks, Kanban board, Projects, Calendar, Meetings start to finish, Chat, MICO AI, Reports and KPIs, Admin setup and Client portal. Only the video changes: words, progress and certificates stay. A video link pasted after this is kept.
- **MICO AI:** administrators can ask how Backups work, and its answer about who can delete a task gives both conditions.
- **Backups — Only chosen files:** people’s photos, project and room pictures and company logos are listed by whose they are, not by a stored code.
- **Audit Logs:** times inside Changes are in the company’s time zone, details are named (only what changed), and the headings line up with their columns.
- **System Settings:** each card is as tall as its own text, without big empty spaces.
- **Lessons use the full width of a wide screen,** and a hosting plan’s size is shown as it was typed (0.9 GB, not 922 MB).
- **The account menu shows your full name.**

### Bug fixes
- **New event and Add a calendar:** the boxes are full width, under their labels. New client and Plan with AI: a heading and the Type list have the room they need.
- **Smaller screens:** the Timeline’s month names no longer run together, “Appreciated today” no longer covers the search box, My Priorities Today no longer cuts project names beside “Blocked by”, and the Activity filters show their full names.
- **Arabic:** the Sync panel and the Offline ready badge are in Arabic, and the Start button of a due check reads correctly.
- **Birthdays, Room approvals and Appreciations** say “Manage” instead of “Admin” above the title for people who aren’t administrators, as in their menu.
- **Manage rooms:** the hint for Book now says 15 minutes to 2 hours, as the door offers.

## [1.56.2] - 2026-12-26

### Improvements
- **Learning Hub — all 44 training videos are in the courses:** every module of MICO360 Tasks User Training and the clients’ course now opens with its videos. A video link an administrator already added is kept.
- **Learning Hub — the built-in courses are brought up to date on every site this once,** also where an administrator had edited them, so everyone gets the new pictures, steps and videos. Words or lessons changed by hand in these two courses are replaced; everyone’s progress and certificates stay. After this, an edited course keeps its own version again.

## [1.56.1] - 2026-12-26

### Improvements
- **Learning Hub — the built-in courses are complete:** every step of every step-by-step guide now has a picture of the real screen (353 pictures; 264 are new and the 89 older ones were taken again). Every guide and quiz was checked against today’s site and corrected where a button or page has changed. There are 15 new steps, among them a forgotten password, Plan with AI, finding a room in your own words, how much you hear, your daily email, saving a page as a PDF and how rooms are used. In English and Arabic. Everyone keeps their progress, certificates and the video links already added; a course an administrator edited keeps its own version.

## [1.56.0] - 2026-12-26

### New features
- **Make a task from a comment:** under every comment and reply in a task there is now “Make a task”. It opens the New task form in the same project with the comment’s words filled in and the people mentioned in it chosen. You check it, change what you like and save. The comment then shows the new task’s number, and the new task says which task’s comment it came from.

### Improvements
- **Backups (administrators):** the list of copies now refreshes by itself, so an automatic copy made while the page is open shows up. When you choose single files to bring back, each file’s folder is shown without internal codes.
- **Reports:** the export is called “Employee workload” everywhere; the file’s title used to say “User workload”.
- **Meeting rooms:** the monthly summary reads correctly when there is only one room or one booking, and the line under the Room approvals title is short enough to read in full.

### Bug fixes
- **Task status:** choosing Cancel in “Earlier tasks aren’t finished yet” now puts the status back. The box used to keep the new status and say “Saved”, although nothing had changed.
- **My Tasks:** “Completed” and the Overdue, Due today and Upcoming buttons now replace each other. Together they always showed an empty list.
- **Rooms:** the hours above the day’s timeline no longer run into each other. On phones a short booking is wide enough to tap, and in Arabic the date no longer runs into the number of rooms.
- **Chat:** the small box with a message’s full words no longer covers an open menu.
- **Meetings, the Series panel:** the “Minutes final” label goes to the next line instead of running over the edge.
- **Today’s birthdays:** a long name is shown in full instead of being cut off.

## [1.55.1] - 2026-12-25

### Improvements
- **Room approvals:** “Approve all” now asks “Are you sure?” first and says how many bookings it approves. The texts about room approval now say that managers approve too, not only administrators.
- **Room door screens:** the button that ends a booking is called “End now” everywhere on the website, also in the room settings and on the page a QR code opens (it was “End early” in some places).
- **Inspections:** messages say “on this device” instead of “on this phone”, as they show on computers too.
- **Kanban Board:** when today’s board is empty, it says you can choose Month to see tasks on other days.
- **Dashboard:** the link on the birthdays card is now “See today’s birthdays”, which is what it opens.
- **Learning Hub, managing courses:** a published course that was changed now says “Edited since last publish” instead of “Changes not published”, because learners already see the changes.
- **System Usage and Backups (administrators):** System Usage says “your hosting account”, and the Backups page no longer shows the folder’s path on the server.

### Bug fixes
- **Projects page without internet:** when the list isn’t on your device yet, the page says so and asks you to connect, instead of saying there are no projects.
- **Manage rooms, Door screens:** a tablet you just paired shows as online within a few seconds, without closing and opening the window again.
- **Arabic:** the messages about a locked or missing offline copy are now in Arabic too.

## [1.55.0] - 2026-12-25

### New features
- **A smarter offer to install the app:** from the second day you use the website on a device, a small card in the corner offers to install MICO360 Tasks, with Install Now, Remind Me Later (a week) and Dismiss (for good). It replaces the card on the Dashboard, waits for a quiet moment, and does not come up once the app is installed. Where the browser has no install button of its own (iPhone, iPad, Safari on a Mac, Firefox on Android), it shows the steps. Install App in your account menu is always there.
- **Backups every hour or once a month (Backups page, administrators):** two more choices beside once a day, every 12 or 6 hours and once a week. You choose how many hourly and monthly copies to keep, and the page shows the space they need. The page also shows how full the connected Google Drive is, and the newest good copy is never cleaned up. Until you change something, backups work exactly as before.
- **Restore only part of a backup:** Admin → Backups → Restore now also offers "Only the database" (uploaded files stay as they are) and "Only chosen files" (search the files inside a copy, see which are missing or different now, and put back just those while the site stays open). Restoring everything works as before.

### Bug fixes
- **Backups:** restoring an older copy no longer sets the schedule and the number of copies back to the old ones, and a copy that did not pass its check no longer takes the place of a good one.
- **Backup text messages:** no more “no backup in the last 26 hours” message to administrators when backups are made weekly or monthly, or are switched off.
- **Backups page:** a new copy no longer shows as unchecked until you reload the page.

## [1.54.0] - 2026-12-25

### New features
- **Nine more ready-made report templates:** Construction site, Maintenance, Vehicles and equipment, Warehouse and logistics, Training, Government relations (PRO), Tenders and estimation, Document control, and Company or branch — in English and Arabic, ready to assign. There are now 24, with a search box to find one.

### Improvements
- **Better ready-made report templates:** the first 15 ask for more of what management needs, such as profit and cash, money owed by age, manpower, expected finish and contract changes, safety risks, and a list of next month's actions with who does them. The added questions can be left empty. Templates you already imported, and reports already written, stay as they are; import a template again to get the new version.
- **Projects page:** tidier project cards. Names, statuses, figures, team, target date and owner line up from card to card, and a long due date is no longer cut off.
- **Search engines and shared links:** the sign-in, privacy and terms pages now tell Google what they are, with their own title, description and address, and there is a sitemap. A link to the website shared in WhatsApp or email shows the MICO360 logo. Your projects, tasks and client pages stay private and out of search results.
- **Faster, steadier start:** the logo is downloaded once and is about half the size, and the sign-in and Projects pages no longer jump while they load.

### Bug fixes
- **Project cards:** the colour at the top of a card no longer sticks out past its round corners.
- **Version history (About page):** the title of each change shows in bold instead of between star marks, and search ignores the marks.
- **Tablets and screen readers:** easier-to-tap links on Starred and Reports, the SMS log’s tables scroll with the keyboard, and the Weather settings headings are in order.

## [1.53.0] - 2026-12-25

### New features
- **Quality check (AI Management, administrators):** one button asks your AI 30 fixed questions, half in English and half in Arabic, about a made-up company, and shows which answers are right, wrong or slow. Choose up to 3 models to compare them. It uses some of your AI allowance; no company data is read or sent.
- **"Was this helpful?" on AI answers:** thumbs up or down under answers from MICO AI, Catch me up and Team update, with an optional reason and note. Administrators see the ratings in AI Management → Feedback, without names; the words of an answer show only when the person ticks "Share".
- **Usage by feature (AI Management → Usage):** which AI features are used, how often they fail and how slow they are, by feature and by model. Only counts are kept, for 90 days.
- **A model for each job (AI Management → Defaults):** choose one model for short, quick answers, another for minutes and reports, and another for MICO AI. Nothing changes until you choose one.
- **MICO AI reads files:** ask about the PDFs and photos attached to tasks you can see ("What is the amount on the Fabrikam invoice?"); the answer names the file it came from.
- **MICO AI finds tasks by meaning:** "problems with the pump" also finds "motor failure", when an embedding model is set in AI Management.
- **MICO AI compares periods:** "What got worse since last month, and why?" compares two periods and names the tasks behind the change.
- **Download a whole project as one PDF:** "Download PDF" on a project's page saves its details, every task in full (description, checklists, comments, pictures, activity), meetings, inspections, KPIs and activity, in English or Arabic. It holds only what you can see in the app, and its first page says if anything was left out.
- **Error Log export (administrators):** download all errors, or only the ones shown now, as a PDF or a text (.md) file.
- **Delete a backup copy by hand (Backups page):** remove a copy you no longer need. The only good copy can't be deleted, nor the only copy that has passed its check, and a copy in Google Drive stays there.
- **"Ask MICO AI" on tasks, projects and meetings:** opens a new chat that already knows which one you mean, with fitting questions to start from.

### Improvements
- **Clearer pages:** Your day, My Priorities Today, My Action Items, Bookmarks, Starred, Chat, MICO AI, Notifications, Appreciations and Backups have a tidier layout that uses the whole screen, on a computer, tablet and phone, in English and Arabic, light and dark.
- **Long PDFs never slow the site:** the Error Log, project and monthly report PDFs are made one at a time in the background, so everyone else can go on working. Closing the page stops one that is no longer wanted.
- **All exported files reviewed and tidied:** **Excel** — long titles and filter lines are no longer cut off, number headings sit above their numbers, dates read "24 Dec 2026" and sort as real dates everywhere, and printed sheets are A4 with page numbers. **CSV** — the first row and the statuses are in plain words, in your language, instead of program names. **PDF** — a sharper logo, dates lined up with their headings, the management report's contents on its first page, a tidier room report, and wider cards on a board with few columns.
- **"Show my projects only" for Managers:** a Manager can now turn it on or off, as an administrator can: in Settings → Projects, or with "Only my projects" on the Projects page. When it is on, their lists, Management, Workload, Reports, search and MICO AI show only the projects they own, manage or are on the team of; when it is off, every project of their companies, as before. Their own tasks always show, and any project of theirs still opens by its link. It is off until someone turns it on. An administrator can also set it for a Manager in Manage account.

### Bug fixes
- **Chat on a phone:** with a notice above the chat and the keyboard open, the message box no longer sits a few pixels under the keys.
- **Arabic pages:** a task number no longer touches the title beside it, and a name that wraps to two lines stays on the right.
- **Birthdays are always saved:** a birthday you choose is kept even with a half-typed year, on 29 February, or when you close the page straight away. A date typed earlier but never saved is saved at your next visit in the same browser. Edit user asks before closing with an unsaved birthday, and the Birthdays page shows a new date at once.
- **"Show my projects only":** the switch waits until your saved choice has loaded, so a quick click can no longer leave it the wrong way round.
- **Timeline PDF:** the names of two months no longer print over each other when the range starts at the end of a month.

## [1.52.1] - 2026-12-24

### Improvements
- **Projects shared by link:** the shared page has a "How to use this page (video)" link for clients without an account. It appears once a video link is added to the lesson "Video: A project shared by link" in Client portal basics.
- **Learning Hub:** the Management reports video is now two: reading a report, and (for administrators) "Build and send the management report".

## [1.52.0] - 2026-12-23

### New features
- **Backups page with one-click Restore (Admin menu, administrators only):** backups now have their own page. **Settings:** choose how often copies are made (once a day, every 12 hours, every 6 hours or once a week), the start time, and how many daily, weekly and "Back up now" copies to keep; the page shows about how much disk space that needs. **Checked copies:** every new copy is checked right after it is made, and "Check this copy" checks one again; the list shows Checked or Damaged. **Restore:** each copy has a Restore button. You see the copy's date and what will be lost, type RESTORE and your password, and the site does the rest: it makes a safety backup of today's data first, pauses the site ("The site is being restored"), puts the copy in place, checks it, and opens again with everyone signed in again. If the restore fails it is undone by itself from the safety backup. Administrators get a notification and an email when a restore starts, finishes or fails, and when a backup fails; a history of restores is kept. System Settings keeps a Backups card that opens the new page. See docs/BACKUPS.md.
- **System Usage (Admin menu, administrators only):** see how much of your hosting space the site uses and what uses it. Type your hosting plan's storage once and the page shows how full it is, how fast it grows and about how many weeks are left. The space is split by module (Tasks, Chat, Meetings, Decisions, Learning Hub, Monthly reports, database, backups, application), by company and by person, with filters for company, person, module and dates. Administrators get a bell notice and an email when the space reaches 80% and again at 90%. In English and Arabic.

### Security
- Updated three server parts that had reported security problems: ws 8.23.4 (live updates), parse5 8.1.1 (reading web text) and glob 15.0.9 (serving files). The server's own package list now matches the tested one.
- **Sign-in can no longer be used to lock people out:** wrong passwords now lock only the internet address that typed them (5 tries, then 15 minutes, doubling), so the owner of the account can still sign in from their own device. The whole account locks only after 50 wrong tries from all addresses together. An unknown name now gets exactly the same answers as a real one, so the sign-in page no longer shows which names have accounts.
- Emailed sign-in codes: after 20 wrong codes in a day, codes stop for that account until the next day (sign in with the password or reset it). Changing your password is limited like signing in.
- An upload can no longer carry many large text fields that fill the server's memory.
- On the live site the SMS gateway is only called at its real internet address, never at one inside the hosting's network.
- Server logs no longer keep the part of a web address after "?", where some links carry secret codes.

### Improvements
- **Learning Hub — the built-in course covers the whole site:** MICO360 Tasks User Training now has 23 modules instead of 12, with new ones for Templates and inspections, People, Running projects, Monthly reports, Managers, Room approvals, Appreciations, Managing the Learning Hub and three more for administrators, 38 new step-by-step guides in English and Arabic, more quiz questions, and a place for each planned training video (a video shows once its link is added). The clients’ course gains a guide for a project shared by link. Company Managers now see the Reports module. Nobody loses progress or a certificate: the new lessons simply wait in the course. Sites that edited the built-in course keep their own version.
- **Design pass on the newer pages:** Departments, Birthdays, Rooms, Manage rooms, Room approvals and Archived tasks now show which menu they belong to above the title, like the other pages. Monthly reports: the Month and Status filters line up. Ready-made report templates: one main "Import all" button, with a quieter Import on each card.
- **Faster on large companies:** the Calendar opens about three times faster, the Overdue list about six times faster, and project summaries and the Dashboard's MICO AI brief read less from the database. The answers are exactly the same as before.

### Bug fixes
- **AI buttons hide when AI is not set up:** in the meeting form (Write description, Draft agenda), on the meeting page (Draft agenda) and in the task panel (Suggest steps, the priority suggestion). Before, they showed and only answered that AI is not set up.
- **System Settings:** the Door screens card says 13 designs (it said 11).
- Learning Hub: two finishes of the same lesson at the same moment no longer both announce "module done".
- Error Log: a failed MICO AI morning brief is listed once, not twice.

## [1.51.0] - 2026-12-22

### New features
- **Reports tab on each project:** a project's page shows its monthly reports, first those waiting for you, then month by month, with their status and due day. It is shown to the report's writers and reviewers and to administrators, who can also set one up from there.
- **MICO AI knows the newest features:** it finds your monthly reports (to fill in, to review, overdue) and departments, and explains monthly reports, departments, birthdays, completing your profile, stars and bookmarks, Send reminder and the Activity page.

### Improvements
- **Monthly reports are easier to fill in:** a report opens as soon as its assignment is saved, when its opening day has come. Assignments now show each open report with a Fill in button and the day the next one opens, and every list says what to do: Fill in, Review report or Open. When the same person writes and reviews a report, the setup says that someone else must approve it.
- **Project page on a phone:** the chosen tab is always in sight, also when a link opens it.
- **Monthly report template preview:** the window is much wider, with a card for each section and two fields side by side, so the whole form is seen with less scrolling. The same layout shows an old version of a template.
- Monthly reports: the choices of a question sit beside each other, and a field with nothing next to it uses the full width.

## [1.50.0] - 2026-12-21

### New features
- **Matrix in monthly reports:** a new kind of field for the report templates. You name the rows and the columns, and each column is a colour rating (green, amber, red), yes or no, a number or a short text. The person writing the report fills in the cells; on a phone each row becomes a card. The matrix is shown the same way in the report, in the management report and in its PDF, in English and Arabic, and the colours are always written as words too.
- **Eight more ready-made templates:** Procurement and stores, Sales, Marketing, Customer service, Quality (QA/QC), Engineering, Administration and facilities, and Legal and contracts, in English and Arabic. There are now 15, and “Import all” adds the ones you don’t have yet.
- The Operations, Projects and Management ready-made templates now come with a risk matrix, a responsibility matrix or a performance matrix. Templates already imported stay exactly as they are; import one again to get a second copy with the new parts.
- Admin → Reports shows the number of activities (changes made to tasks) for the chosen dates: the total, and one count for each project and each person.
- **Activity page:** choose a period, or your own days, and see how many changes were made, how many tasks were worked on, created, completed, moved and assigned, each compared with the days before, and how many of them are overdue. A daily chart, breakdowns by status, kind and project, and a few plain facts help you see what is going on.
- Activity has a search, and filters for project, person, department, kind of change and task status. The link keeps your choices, and on a phone they are behind one Filters button.
- Activity has a new Tasks view: each task that changed, its latest change, and all its changes in the period. The list can now go back to older changes.

### Improvements
- **Clearer menu for every role:** the side menu now has short sections, Workspace, Projects, Meetings, People and Communication, with the same pages as before. Managers, project managers and people who look after reports or appreciations have their pages together under Manage, and the lines sit a little closer so more of the menu shows at once.
- The search (Ctrl+K) offers every page of your own menu, by its English or Arabic name, and no page you can’t open.
- Learning Hub: the side menu and AI Management steps show the new screens.
- **AI Management:** four cards at the top show the providers connected, the models people can use, the chat model in use now and how many AI features are on. A “Needs attention” box appears only when something has to be done, with a button to the right place.
- AI Management has four parts, Providers, Models, Defaults and Features, each with its own link. One search covers the models of every provider, and there is a search for the AI features. The Defaults part says which model each kind of work uses now.

### Bug fixes
- The account menu calls a Manager “Manager” (it said “Employee”).
- With Manager View on, the menu, Rooms and MICO AI no longer offer pages that are closed in that view.
- AI Management in Arabic says in Arabic why a provider’s models could not be loaded.
- “Download my data” also has the comments you wrote and the files you added on monthly reports.
- A department code that someone else took at the same moment is reported as the code, not the name.

## [1.49.0] - 2026-12-21

### New features
- **Complete your profile:** the first time a new person signs in, after the short tour, one window asks for what is missing: name, designation, mobile number, photo and birthday (or “I’d rather not say”), one question at a time. Each answer is saved by itself, and “Later” closes it. It opens by itself only once. Nothing in the site waits for it: everyone can use everything, whatever is missing.
- The Dashboard, Settings → Profile and the account menu show how complete your profile is (“3 of 5 done”) and what is missing, until it is complete. The Dashboard notice can be hidden for today.
- **Profile reminders:** one notice in the bell, naming what is missing, after 3 days and then once a week until the profile is complete. It comes at the start of a working day, never on days off, holidays or in quiet hours, and can be switched off in Settings → Notifications. No emails or texts.
- User Management shows “Profile complete” or what is missing for each person, with a filter. It never shows the phone number or the birthday.
- **Starred projects and tasks:** press the star on any project or task you can open to keep it close at hand. The star is on project cards and pages, board cards, task lists and tables, My Tasks and the task panel, and a starred item has a gold star and a soft gold edge. A new “Starred” filter on Projects, the Kanban Board, a project’s Board and Tasks tabs and My Tasks shows only what you starred, together with the other filters. The new Starred page (in the menu, right after Bookmarks) lists your starred projects and tasks, the newest star first, with search. Your stars are only yours: nobody else sees them, nobody is notified, and they never appear in reports, exports or emails. Bookmarks stay as they are.
- Birthdays page: summary cards (Today, Next 7 days, Next 30 days, Greeted this year, No birthday yet, Kept private) that open their list; lists with search, company, department and month filters, sorting, status badges and 25 people to a page; the next 7, 30 or 90 days; and the age someone turns, for administrators only and only when the year is known.
- While birthdays are missing, the page shows how many are added, with a progress bar and the ways to add them: Add beside each name, Ask for it, and Import from Excel. Ask for it sends one quiet notice in the bell that opens the person’s own birthday setting. It goes only when an administrator presses and confirms it, and at most once in 7 days per person. Someone who prefers not to say can be taken off the list, and is never asked.
- Birthday settings for administrators, per company: who is told (the close circle only, or the whole company), with a different choice for a department if needed, and one line with an example of what will happen; phone and email on or off; and your own greetings in English and Arabic that take turns, with {name} and {company} filled in and a preview of the bell, phone and email. A language that is not written uses the built-in greeting.
- Birthday card: an optional card with the company’s logo and colours, in the greeting email and on the person’s Dashboard. It is off at the start.
- Birthday history: every person told, by which channel (bell, phone, email) and how it went. Names are kept for 12 months, then only the number. Greetings from before this version show the number only. Changes to birthday settings are listed on the page as Activity.

### Improvements
- **Every staff member has a designation:** “Job title” is now called “Designation” everywhere. It is required for a new user, and the site suggests the ones already used. People without one can type their own once; after that only an administrator changes it. An existing person without one can still be saved, and a users import without one still works, with a note. A user made in the current Android app has none at first, so the person is asked for it.
- **Shorter left menu for administrators:** Birthdays, Appreciations, Management, Reports, monthly reports and the room pages are now inside Admin, in three groups that open and close: Celebrations, Reporting and Meeting rooms. Everyone else’s menu is unchanged.
- **Full width everywhere:** Birthdays, Departments, Monthly and Management reports, Search, Inspections, KPI targets, Notification & Scheduling and Settings now use the full width of the window, like the other pages.
- Birthdays: when “close circle only” is on, which it is unless your company turned it off, only the person’s manager, department and project teams are told. Other colleagues no longer get the daily notice, but can still open Today’s birthdays. When it is off, the whole company is told in the bell only, as before. Only administrators can change this now; company Managers see the page for their own companies, with the number of private birthdays but no names.
- The Birthdays pages use the full width of the window, and every time on them follows the company time zone.
- Ready-made report templates. Admin → Monthly reports setup → Templates has complete forms for HR, Finance, IT, Operations, Projects, HSE and Management, in English and Arabic. Preview one, then press Import, or Import all seven: they are published at once and can be assigned with no editing. Importing again makes a second copy and never changes the first. “New template” can start from one too.
- Templates: Save draft and Publish. A draft is never used by a report; “Discard draft” goes back to the published version. Old versions open read only, and “Restore this version” puts one in the draft. Sections can be dragged into order with the mouse, a finger or the keyboard (the up and down buttons stay), and each section says where it goes in the management report. If two administrators change the same template, the second is told instead of overwriting the first. Reports already submitted or approved never change.
- The consolidated management report has 12 sections: Executive summary, Company-wise performance, Department achievements, Project progress, HR and manpower, Finance, Operations and activities, HSE, Challenges and risks, Pending matters, Management decisions required, and Plans and priorities for next month. A section with nothing to show says so and names the reports still missing. A company’s report never shows another company’s information.
- Approval. A new consolidated report is a draft that only administrators see. An administrator can add a management note and the decisions asked from management, edit the summary, then approve it. Approving locks that version for good; a correction is made in a new version, and readers keep seeing the last approved one until then. Reports made before this release stay readable by the same people, marked “Made before approvals”.
- Copies (CC). A report’s settings now have a CC list of staff and outside email addresses (up to 50), with a clear warning before an outside address is added. Everyone gets their own email and nobody sees another person’s address. Outside addresses always get the PDF and never a link to sign in. “Attach PDF” (off by default) also attaches it for staff.
- Distribution preview and history. Before a report is sent, and before “Send automatically” can be switched on, a list shows who gets it, how, and who is left out and why. Each sending is recorded with every person and what happened. “Sent” means our email service accepted it, not that it was opened. The list also says when a version already went and to how many people, and a second sending can’t start while one is still going out.
- Management reports page: cards for the chosen company and month (projects and departments reporting, submitted, pending, overdue, approved and the percentage handed in), and a list of every report with its version, who prepared and approved it and whether it was sent, with filters. Reports can be printed.
- A consolidated report must now be approved before it is sent, by hand or automatically. If it is due and not approved, administrators are told once, and it goes out by itself after the approval, even when the next month has begun (up to 12 months; the setup page shows which months wait). The switches for automatic building, automatic sending and the AI summary keep their current settings.
- If two administrators work on the same management report, the second one is told and loads the newest text; words written on an old copy never replace a colleague’s.
- The AI summary also points out problems that keep coming back, matters for management and priorities for next month. Significant KPI changes always come from the system’s own figures.
- The monthly report pages use the full width of the window.
- Monthly reports setup says which reminders and notices people get, and when.

### Bug fixes
- Dark look: the words on the red “Super Urgent” label are now dark, so they are easy to read.

## [1.48.1] - 2026-12-21

### Improvements
- Settings → Profile → Birthday: day, month and year are on one compact line (they used to be three full-width boxes, one under the other), in the order a date is read. The line below shows what colleagues see, such as “20 December”, and “Clear” is now “Remove birthday”. Edit user has the same fields.
- Project → Team members → Add a member: the list can now be searched by name or username, and shows each person’s photo.

## [1.48.0] - 2026-12-21

### New features
- Departments: a Departments page for every staff member, with departments shared by every company and a company's own. Each has a code, a description, heads (shown only, with no extra access), its people and its projects, and a page of its own with open and overdue tasks. Administrators manage shared ones, and a company's Managers manage their company's own. A project can be in several departments (Edit project). There is a Department filter on Projects, User Management, Reports, Workload and Management, a Departments section in Reports with Excel and PDF, and departments in search. A person's card shows their department to staff. The user Excel import can fill in an empty Department for people already here, and never changes one they have. Existing departments stay as they are and become shared.
- Birthdays. Each person can have a birthday (day and month; the year is optional and only they and administrators see it), entered in My settings → Profile → Birthday, by an administrator in Edit user, or with the user Excel import (a Birthday column, and “Fill in missing details for people already here” fills only an empty one). On the day, from 8:00 company time, the person gets a cheerful greeting (bell, phone and email — the email even in quiet hours or on a day off), a cake on the top bar and Dashboard, and confetti once per device (none with reduced motion); on a day they are also appreciated, the appreciation’s look stays, with a small cake added. Their colleagues in the same companies get one short notice a day listing everyone celebrating, with people close to them first and marked (reports to you, your team, your department); those close to them also get it on their phone, unless the company turns off “Phone alert to the close circle” on the Birthdays page (administrators and the company’s Managers; on by default). Each person is greeted once a year, nobody is told twice (even with two servers or a restart), a birthday entered later that day is still celebrated, 29 February is celebrated on 28 February in other years, and a day the server was down is skipped rather than sent late. “Let colleagues know about my birthday” (on by default) keeps it private when turned off. Today’s birthdays has its own page, and a person’s card shows the day and month. A new Birthdays page for administrators and company Managers (their own companies) lists the next 30 days, this year’s greetings with how many colleagues were told, and who has no birthday yet, with an Excel file in the import’s columns. Nothing is ever shown to clients or guests, and removing a person’s personal data removes their birthday. In English and Arabic.
- Monthly management reports. Administrators build report templates (Admin → Monthly reports setup) from sections and fields (text, long text, number, money, percent, rating, choice, yes/no, date, table, files and automatic figures), reorder them, preview the result and keep versions; a changed template can optionally be applied to reports still in Draft or Pending. An assignment gives a template to projects and departments and says who writes and who reviews (or the company’s Managers), the open day (the 20th), the due day (the 5th of the next month, moved past holidays and days off), the start month, and can be paused. Each month the report opens on its own, once per project or department even with two servers or after downtime (then only the current month opens, with no overdue notices); reminders go out 3 days and 1 day before, on the due day, then as overdue and weekly until it is submitted, and a review waiting 3 working days reminds the reviewers, all through the existing notifications (bell, phone, and email which is off by default) and respecting quiet hours. Writing saves as you type with “Saved · time”; one person edits at a time (others can take over); a copy is kept in the browser when offline; files stay private; automatic figures are counts only, never task titles or names, live while the month runs and from the nightly KPI figures after it; last month sits beside every number with the change, and there are Trends over 12 months and a full History. Reviewers return a report with comments or approve it from the 2nd of the next month, which freezes the figures; nobody approves their own report, administrators included; administrators can reopen an approved report with a reason, and the approved figures stay. A consolidated management report per company (and All companies for administrators) is built when every report is approved, or on the consolidation day (default the 10th) with what is missing listed; it shows KPIs at a glance counting each project once, projects, departments, month on month, and a summary (highlights, challenges, risks, delays, recommendations) written by the company’s AI when available, checked so it never invents numbers, cached, marked “Prepared with AI”, editable and rewritable in English or Arabic, or a plain summary otherwise; every rebuild is a new version. Automatic building is on by default but automatic builds use the plain summary: the AI summary is added to them only when an administrator switches on “Add the AI summary to automatic builds” (off by default), and that AI use then counts against that administrator, who is named on the settings page; an administrator can always press “Write AI summary” on a built report. The PDF has a contents page, and “Send to management” emails each person on the distribution list (administrators, the company’s Managers or named people) a sign-in link, never an attachment, with a notice; automatic sending is off by default and every send is logged. A named person who no longer belongs to the company never gets it and can’t open it; the list shows them greyed, “No longer has access — remove?”. Nothing happens until an administrator sets it up, and existing data is unchanged. Clients and guests never see anything, and removing a person’s personal data removes them from assignments and lists (their past entries show as “Removed person”), and Download my data lists their reports. In English and Arabic.

## [1.47.1] - 2026-12-20

### Improvements
- The task panel's Reminders box now has "Send reminder now": email or text the people assigned straight away, right from the box.

## [1.47.0] - 2026-12-20

### New features
- Send reminder. Anyone on a task (its creator, assignees, watchers, whoever runs its project, the company’s Managers and administrators) can remind the people assigned to it straight away, by email, SMS or both: “Send reminder” beside Assigned in the task panel, in its ⋯ menu and in a board card’s ⋯ menu. Choose who (everyone else assigned is ticked) and add a short note (up to 300 characters). The reminder says who sent it, the task, its due date, the note and its link, in each person’s language, and also shows in their notifications. After sending you see what each person got (sent, no email address, no mobile number, number not in allowed countries, SMS limit reached, or failed — will retry). It goes even in quiet hours or when the person has switched those messages off; one SMS per task per person per hour still applies, and a channel that isn’t set up is greyed out with the reason. The task’s activity records it (“sent a reminder by SMS and email to …”) and the SMS log lists it as “Task reminder”. Not for clients or guests, archived tasks or tasks in the Recycle Bin; it needs a connection. In English and Arabic.

## [1.46.0] - 2026-12-19

### New features
- Calendar integration. Important events on the Calendar: an event, deadline, site visit, audit or other date for one project or for a whole company. A project’s events are added, changed and deleted by whoever runs the project, the company’s Managers and administrators; a company-wide event by that company’s administrators and Managers. Everyone in the project or company sees them on the Calendar (Month, Week, Day and Agenda), on the project’s dashboard and in their calendar feed. Every change is in the audit log, and Delete asks first. Milestones and each project’s start and target dates now show on the Calendar too (read-only; click to open), and so do your own room bookings that aren’t already a meeting (not while meeting rooms are switched off). New in My settings → Calendar: add up to 3 of your own Google or Outlook calendars by pasting their private iCal link, with a name and colour, Test and Remove. They are read about every 30 minutes (or with Refresh), about 3 months back and 6 ahead, and only you see them: never your team, the Team view, the calendar feed or MICO AI. Links are kept encrypted and never shown again in full; only https links to public addresses are read, with size and time limits. A link that stops working shows a plain reason in My settings. The Calendar’s Show menu turns each of these on or off for you. In English and Arabic.

### Improvements
- Faster on big sites: the Dashboard’s Due soon list, the Calendar, Reports and the task panel no longer download every task. The Dashboard reads only the few open tasks it shows; the Calendar reads only what it draws and the first 200 overdue tasks (most urgent first, “Show all” reads the rest); Reports read only the projects, person and dates on screen, and the page’s charts share one read; the task panel names linked tasks straight away and reads the project’s task list only when you pick a blocking task. The figures and lists are the same as before.
- The website starts faster: the first download is about 14% smaller, and the sign-in page, the celebration effects and the offline inspection sync load only when needed.
- Board: each status shows its first 50 cards with “Show more”, so a big project’s board opens quickly. On a phone, the less-used board buttons are in one “More board options” (⋯) menu, so more cards fit on the screen.
- My Tasks opens on your open work (overdue first) and has a “Due today” chip; the list shows 50 rows at a time. The status you pick is remembered on this device.
- Project page: the overview opens without waiting for the full task list (read when you open the Tasks tab); Next actions shows the first 7 with “Show all”, and the AI warnings and workload lists are shorter.
- New task and New meeting: the AI boxes are hidden when AI isn’t set up; on a phone the title comes first, with a small “Describe with AI” link; the meeting form has one “Draft with AI” button. “Column” is now called “Status”.
- Task panel: on a tablet the header no longer overlaps the Previous button; on a phone a “Comments” button jumps to the comment box.
- Notifications: a long notice (such as the daily summary) shows its first lines with “and N more”, and “Show all” on the Notifications page.
- Your day on the Dashboard: task and meeting rows are taller, so they are easier to tap. The weather is read once for the whole page. The priorities list checks meetings all at once.
- Arabic: the minutes steps’ arrows point the right way, and time zones show by name (for example توقيت الخليج) instead of “Asia/Muscat”.

### Security
- Meeting rooms lists (rooms, free rooms, a day’s bookings, right-size suggestions) and Import from previous MOM now check the company picked in the top bar: a company the person isn’t in is refused, as on every other list.
- Calendar feed: a line break hidden in an event’s title, place or notes can no longer start a line of its own in the feed a calendar app reads.

### Bug fixes
- Automatic rules: “Insert field” in a rule’s message puts the cursor straight back after the inserted field, and the field menu opens with its first item ready for the arrow keys.

## [1.45.0] - 2026-12-18

### New features
- The weather now covers the whole week. Open the weather on the top bar to see what it feels like, the chance of rain, the wind, the humidity, sunrise and sunset (the city’s own time) and the UV level, then the next 7 days with each day’s weather, high and low and chance of rain. People who use °F also see the wind in mph. Meeting room door screens keep it simple: where the whole week fits (for example the Executive design) they show the 7 days under the weather (day, icon, high and low); anywhere else, today only, a little bigger, with today's high and low on a line of their own. Just after midnight a door or the top bar never shows yesterday as “Today”. On a phone, the weather button now opens and closes the details reliably.
- Tasks that wait on earlier tasks (“Blocked by”) now warn before they start too early. Moving such a task from Backlog, To Do or Blocked into In Progress, Review or Done (a task parked in Blocked hasn’t started) while an earlier task isn’t finished shows “Earlier tasks aren’t finished yet” with the list, and you choose Start anyway or Cancel: it never stops you, and starting anyway is noted in the task’s activity (“started this task before MICO-12 was finished”). This works on the Board, in the task panel, in the Table, when moving it to another project and in bulk changes (one combined warning). Cards, My Tasks, project lists and the Table show “Waiting on 2” on a task that isn’t finished; hover or tap it to see which (on phones too; the list opens above it near the bottom of the screen). When the last earlier task is finished (Done, or archived while still open — archiving a task that was already Done tells no one), the people assigned to the waiting task get “Ready to start”, unless it already started — again if a new or reopened earlier task held it back meanwhile; turn it off in My settings → Notifications. The task form warns when the Start date is before an unfinished earlier task’s due date. Earlier tasks you can’t open are counted, never named. MICO AI explains the rule, and its suggested change cards say when a change would start a task that is still waiting. In English and Arabic.

## [1.44.0] - 2026-12-18

### New features
- MICO AI now explains how MICO360 Tasks works for you: why you can or can’t edit, move, delete, finish or approve a task; why a task is overdue, where it came from, why it is (or isn’t) on today’s Board or in My Priorities; why you got a notification, text or email and how to change it; why a project is red, amber or green; what a setting does; and who to ask. It answers only within your own access: rules for your role and items you can see. Anything run by others is “managed by your administrators” (or the project’s managers), with their names; a setting’s value is shown only to people who can change it. Where you can act, the answer links there (for example My settings → Notifications). In English and Arabic.

## [1.43.1] - 2026-12-17

### Security
- Updated the database driver, web server and build tools to versions that fix reported security problems.

## [1.43.0] - 2026-12-17

### New features
- Weather on the top bar and the meeting room door screens: an icon and the temperature (hover or tap for the city, the weather in words and today's high and low). An administrator sets each company's and building's city in System Settings → Weather, with a site switch there and one per door design on Door screens; each person may hide it or choose °F in Settings. Weather data from Open-Meteo, asked by the server only, with nothing but a city's coordinates.
- Door screens: a new room setting, “Show who booked” (on unless turned off), hides the organizer’s name from the room’s door screens — the server leaves it out, not just the screen. Private bookings and bookings made at the door never show it.

### Improvements
- Reports: one date range at the top of the page drives every tile, table, chart and export (Excel, PDF, CSV), and the files name it. It opens on This month; quick choices This month, Last month, This quarter, This year, Last 30 days, or Custom dates. A period counts the work in it: tasks open at any time in it (carried-over ones too), completed only when finished inside it, overdue when still open and late at its end (today for the current period).
- Automatic rules: the rule form now says who a rule reaches before you save it (for example "Applies to 18 projects and may notify 42 people"), each rule card shows the same, a rule for the whole company is marked plainly and asks "Turn on for the whole company?" before it is switched on, and messages get an "Insert field" menu for {task}, {project}, {days} and {rule}, a preview with a real task (with or without a due date), character counts as sent, and a line on how each message is sent. A missing {days} now reads "no due date" (in Arabic when the message is in Arabic), and "1 days" reads "1 day".
- Settings → Notifications is easier to read: notices are grouped (Tasks, Comments & @mentions, Approvals & escalations, Meetings, Training & appreciation) under column names that stay in view while you scroll; each row says whether your company requires it (why, and that only an administrator can change it — with a link for administrators), turned it off, or it follows the company default you can change, with “Use company default” to undo your own choice. Pause and quiet hours say exactly when they end, which channels they hold and what still comes through, and the Phone column shows whether this browser is allowed to show notices and is turned on, with “Turn on for this device”.
- Door screens offline: the big status word now reads as the last known status — a striped “Last known · 10:42 AM” tag beside it and a muted word — and the buttons, which can’t be used without a connection, say why beside them (“Booking needs a connection”, “These buttons need a connection”). A language chosen at the door while offline shows “Pending” until the room confirms it, and the screen says when it is saved or refused. The offline look waits until the connection has been down for about 5 seconds (at once when the tablet itself is offline), so a screen that is just loading or reconnecting never flashes it.
- Door screens: “1 booking left” is now “1 upcoming booking” or “No more bookings today” (proper plurals in English and Arabic). Booked screens use their empty space: the next booking (time, title and who booked it) on Classic and Full colour, and the room’s seats and facilities on Ribbon.

### Bug fixes
- Management page filters: a project chosen in the filters that is no longer yours to see (another company picked on the top bar, a deleted project, "Only my projects" turned on, an old link) is now dropped from the filters instead of the whole page saying "Couldn’t load the management overview"; when the chosen projects belong to another owner the page says so (it used to blame their status); and changing 4 / 12 / 26 weeks no longer reloads the KPI table, which has its own Week / Month / Quarter.
- Management page: the line under the title says what is shown ("3 of 12 projects · Owner: Sara · Planning, Active", or "Only my projects · 5 projects") instead of always "All projects"; figures that are as they are now (projects, in red, late tasks, missing checks, follow-ups, Project health, People) are marked "Now", and the KPI table says it uses its own period, not the 4 / 12 / 26 weeks.
- Door screens: when the connection dropped while a button was being sent, the screen showed “Failed to fetch”; it now says plainly that the connection dropped and to check the screen once it is back online.

## [1.42.0] - 2026-12-16

### New features
- The whole website in Arabic: choose العربية on the top bar, in Settings or on the sign-in page and every page reads right to left in Modern Standard Arabic, with Western digits — Dashboard, My Tasks, the task panel and form, boards, projects, calendar, timeline, workload, KPIs, meetings and minutes, chat, rooms, appreciations, MICO AI, inspections, templates, the admin and settings pages, the Learning Hub and its built-in course, and the client portal. Things people type (task titles, comments, names) are never translated.
- Emails, bell notices, phone notices, SMS and WhatsApp texts and calendar invites go out in each person's own language (Arabic emails read right to left in Outlook and Gmail). Error messages follow the page's language.
- PDFs and Excel files are made in the language of the person who downloads them: Arabic PDFs right to left with an Arabic font, Arabic Excel sheets right to left — minutes, task lists, reports, KPIs, management, inspections, rooms, training and the other exports.
- Door screens: each room has a Screen language (English or Arabic) in Manage rooms → Door screens; all 13 door designs work in Arabic.
- Door screens: a language button on the screen itself (العربية / English, beside Next 7 days) switches the screen at once and keeps it as the room's Screen language until someone taps again — the room's other screens and Manage rooms follow, and the change is kept in the audit log with the screen's name. Without a connection the screen changes anyway and tells the room when it is back online. On upright screens Timeline puts the state and clock on a second row, and on phone-sized screens the top bar leaves out the logo, so the room's name stays readable in every design.
- Door screens: room facilities are now even tiles with an icon and a plain name (TV screen, Video calls, Coffee and tea…), with "+N more" when they don't all fit; the same names and icons show when booking a room, on room details, in Manage rooms and in approvals.
- MICO AI answers in Arabic for people who chose Arabic (unless they write in another language).
- Door screens (Admin › Manage rooms → Door screens) offer the MICO360 Room Display app for door tablets from the website itself (/downloads/MICO360-Room-Display.apk), with its version, once the file is on the site. Before, a Room Display file put in the site's downloads folder answered "not found". MICO360 Room Display 1.3.0 (the door tablet app, released separately as a new APK) carries the fixes listed under 1.34.1 for "Leave kiosk mode", a page refreshed after an offline start, one clock for dimming and waking, and a pairing that can't be saved

### Improvements
- Board columns keep the names people gave them; the site's own starting names (To Do, In Progress, Review, Done…) show in Arabic for Arabic readers as long as nobody renamed them.
- Project health reasons on the Management page, project pages and Projects cards are in the reader's language.
- Dates in the task activity timeline, the date picker's weekday row and the "Last updated" lines follow the reader's language.
- One Arabic glossary (docs/arabic/glossary.md) for every screen, email and export, so the same thing has the same word everywhere.
- The privacy notice and terms of use pages show their frame in Arabic; the policy text itself stays English for now, and the page says so.

### Bug fixes
- A word with two meanings (for example "Held" for a meeting and for a delayed text, "Owner" of a project and of an action item) now has the right Arabic word in each place.

## [1.41.1] - 2026-12-16

### Improvements
- Repeating tasks: moving one to Done now makes its next one straight away, for every repeat (also those set to come on a schedule; scheduled inspection checks still come on their date), however it is finished — board, task panel, My Tasks, Dashboard, Table view, bulk, MICO AI, automatic rules, approval or offline. A message says “This task repeats, so the next one was created: KEY · title, due …” with Open; the finisher also gets a bell notice, and both tasks note it in their history. Never a second copy

### Bug fixes
- Your day (Dashboard and daily email) was written in Arabic for someone who had tried Arabic and switched back to English: the AI summary now belongs to one language and is written again in the person’s language
- A done task that was reopened stayed on the board day it was finished, so it didn’t show on today’s Kanban board; reopened, it now comes back onto today’s board
- Error log “moving uploads into their folders failed … Illegal mix of collations” on newer MariaDB: every database connection now uses one text-comparison setting, and the clean-up of old reminder records (which failed the same way without a word) now reports any failure

## [1.41.0] - 2026-12-16

### New features
- Give an appreciation (My appreciations, or the account menu): thank up to five colleagues at once. Each one counts toward your 5 a week and the one-a-day rule for that colleague; the window shows how many you have picked and how many are left, and stops you picking more than you can send. If some can’t be sent (for example you already thanked that person today), the result lists each person as sent or not sent, with the reason.
- Language and Look on the top bar: two small buttons on the right of the top bar, before your picture. **EN** / **ع** opens English / العربية; the sun, moon or half circle opens Light, Dark or Auto (follow device). Your choice shows at once (no reload), is saved on your account and follows you to every computer, phone and browser you sign in on. Alt+Shift+L still switches the language. On a phone both are at the top of the More menu.
- Settings has a new look for everyone: your photo, name, job title and company at the top (with Edit profile to change your name, mobile number and photo — job title, company, department and role are shown only, set by your administrator, and a hint when your profile misses something), then one group at a time — a menu on the left on a computer, a list that opens each group on its own page on a phone (Back or Esc returns). Search finds any setting, and links such as /settings#notifications open the right group.
- Notifications: start from a preset — Everything, Important only or Quiet — and undo it straight away (Undo puts back exactly what you had, company defaults included); one table shows each kind of notice with In the app, Phone and Email (and SMS or WhatsApp where your company sends texts, including Super Urgent tasks); “Send me a test notice” checks your bell and devices.
- Door screens: a new design, Split + Clock + Layout — the same as Split + Clock with the room’s seating layout added to the status card: a small drawing of the seating style (Boardroom, U-shape, Classroom and the others), its name and the number of seats, and the room’s floor plan picture when it has one. On the door, tap the floor plan to see it over the whole screen (Close, or it goes back by itself after a minute). A room with no seating style or floor plan shows exactly Split + Clock. Choose it in System Settings → Door screens or in the room’s Door screen tab.
- Automatic rules: many more options. A rule can now also start when a done task is reopened, a task’s start date comes, a task has had no update for some days, every checklist item is ticked, a task is sent for approval, approved or sent back, a task has waited some days for approval, a file is added, someone is @mentioned, a custom field changes (to any value, or to one you name), a task is moved to another project — or on a schedule (every day, week or month at a time, in company time) for each open task that matches. “Only if” can check the status, the due date (none, set, passed or within some days), nobody assigned, words in the title or description, custom field values (is, contains, more than, less than, empty or filled in), and leave out tasks with a tag — and can match all or any of them. “Do” can also set the due or start date (some days from today, the start date or the due date, working days only if you like), set a custom field, remove a tag, take someone off, give the task to someone else instead, assign people in turn, add checklist items to a named checklist, create a follow-up task, make it need approval, email the task’s external contacts, or archive a Done task (rules never delete anything). Up to 8 steps per rule.
- Automatic rules: a new “Do” — Send SMS / WhatsApp. It sends a short text (up to 300 characters; {task}, {project}, {days} and {rule} are filled in and a link to the task is added) to the task’s assignees and/or people you pick. Each person gets it their own way — SMS, WhatsApp or both, as they chose — only if their texts are on, they have a mobile number and their new “Texts from automatic rules” switch (My Settings → Notifications) is on; quiet hours, Pause, allowed countries, retries and the SMS log apply as for other texts, and nobody gets more than 10 a day from rules. The action is offered only while texts go out on the site (SMS or WhatsApp on, and the new “Automatic rules” switch under System Settings → SMS → What sends an SMS, plus its WhatsApp message kind and template). The form counts the characters and reads the action back in plain English; the run history says how many texts were queued, who was left out and why, or that texts were off.
- Automatic rules: a rule can wait first (1 minute to 7 days) and then act only if the task still matches; otherwise the run history says it was cancelled and why.
- Automatic rules: ready-made rules to start from (for example “Overdue 3 days → raise the priority”, “Done → tell the manager”, “No update for 7 days → remind the assignee”, “Waiting 2 days for approval → remind the approvers”), Duplicate, and arrows to put the rules in order (they run in that order).
- Automatic rules: each rule shows how many times it ran in the last 7 and 30 days; the run history can be filtered by result, task number or words and dates, and exported to Excel.
- **Find a room by typing.** On the Rooms page (and in Book a room), type what you need — “Room for 8 people tomorrow afternoon with a screen”, in English or Arabic. The details it understood show as chips you can change, and the free rooms you may book are listed best fit first, ready to book. With AI set up, the AI reads the request; the server still decides which rooms are free and allowed.
- **Right-sized rooms.** Bookings have an optional People field. When a room is much bigger than the group and a smaller suitable room in the same building is free, a gentle hint offers to switch. It never blocks.
- **No-show warnings.** In rooms with door check-in, organisers whose rooms are often left empty get a “Still need the room?” reminder before the start, with Keep it or Release it. Administrators and managers see repeating meetings that often leave rooms empty (Rooms › Insights, and a weekly bell on Sundays) and can release their future dates — always after asking, never automatically.
- **Room usage insights.** Rooms › Insights (and Reports › Meeting rooms) sums up last month’s room use in a few plain sentences, worked out from the bookings; “Write with AI” has the AI word them from those numbers only, in the reader’s language. Administrators can turn on a monthly email to administrators and managers. Managers see their companies’ buildings.
- Translate on the spot (people whose language is Arabic): a “Translate” button under task comments, task descriptions and meeting notes shows an Arabic translation under the original (English when the text is already Arabic), marked “Translated by AI”, with “Show original”. Nothing is translated until you press it; the original never changes, and a text translated once is shown again at once without asking the AI. Exporting meeting minutes offers “Also include the translation”, added at the end of the PDF.
- Read this file: a “Read this file” button on a task’s PDFs and photos finds the amount and currency, invoice and PO numbers, dates, the supplier and reference numbers (“Found in this file”), and offers to fill the project’s matching task fields — you tick which ones and fill them in one click; nothing is filled by itself. The audit log notes, for example, “Filled Cost from invoice.pdf with AI”. Scans and photos need an OCR model in AI Management.
- Team update (AI for projects): on a project’s Overview, Generate update gives a plain-English update for the team — progress, risks, late items and next steps — ready to Copy or Download PDF (with the project header and logo). The figures always come from the project; the AI only words them, in your own language (Arabic for Arabic-language accounts), and every number it writes is checked. With AI off or slow, the plain version shows straight away — also in your own language. Early-warning and workload reasons are in each person’s language too. Marked “For the team — not for clients” and never sent to clients. Anyone who can see the project can make one.
- Early warnings (AI for projects): the project page spots tasks that keep slipping (and when they all belong to one person), work in progress with no update for 10 days, a project with no updates for 10 days, and people with too much due — and suggests what could help: ask for an update, set a review meeting, or suggest a handover. Each action asks first. Project managers, company Managers (their companies) and administrators. An optional weekly notice sends each project manager their projects’ warnings on the first day of the company’s week (off by default).
- Workload suggestions (AI for projects): who could take over tasks when someone has too much due, or is away (pick the person and the day they’re back). The manager approves or declines each move; an approved move is recorded as “Moved after a workload suggestion”. Project managers, company Managers and administrators.
- Plan with AI: describe a project in a sentence (for example “Office fit-out, 6 weeks, start 1 Jan”) and get its phases, milestones and tasks dated on the company’s working days. Review and change everything — titles, type, dates, priority, leave rows out, add rows — before saving into a new project (Projects → Plan with AI) or the current one (the project’s Overview). Saved items are recorded as “Planned with AI”.
- Action items from notes: on a meeting page, “Suggest action items from notes” lists the things to do found in the notes, each with who and when (for example “Omar – send the drawings – Thursday”). “Ask the AI” reads the notes more fully (in the background; the notes’ own language). Nothing is added until you click Create: then the meeting gets the action item and, on a project’s meeting, a task linked to the meeting, assigned and due as suggested. The same item is never added twice.
- Meeting prep brief: the “Prep brief” card on a meeting page shows what is still open from the previous meeting (in its series, else the project’s last meeting), the decisions made there and the project’s overdue tasks — only what you may see. “Summarize with AI” adds a short summary in your own language (Arabic for Arabic-language users). On the meeting day the briefs are written early in the morning, ready for the Morning brief.
- Find a time: the meeting form takes a request such as “Next week with Omar and Sara, a room with a screen” and offers the best 3 times when everyone is free inside the meeting hours, each with a free room that fits (seats, equipment, opening hours, who may book). One click fills the time, room and people; nothing is booked until the meeting is saved. Works without AI too.
- Your day (Morning brief): a new card at the top of the Dashboard lists what is late, due today and blocked for you, today's meetings (with each meeting's prep brief when one is written) and what others changed on your projects since yesterday evening. A short AI summary is written for every active staff member early each morning, in their own language (Arabic or English), and also opens the daily email. The facts always show straight away, even when the AI is slow or switched off.
- Inbox to tasks: in the New task form, "Several tasks from an email, chat or photo…" turns a pasted email or WhatsApp message, or a photo of handwritten notes, into suggested tasks — who, when and which project, only among the projects and people you may assign. Tick the ones you want, change anything, then Create; nothing is saved before. Numbers the AI used that aren't in the message are flagged, and each task is recorded as "Created from pasted text with AI" (or "…from a photo with AI"). When the AI can't answer, each line becomes a task to check.
- Smart reply: "Suggest a reply" in a comment's reply box puts a short suggested answer, in the comment's language, into the box for you to edit and send. It is never sent by itself.
- Catch me up: a button on every task shows where it stands, what's next and what to watch, from the task's own history. When the AI is off or slow, or names a number that isn't on the task, you get the plain facts instead.
- AI Management → AI features: every AI switch in one place, grouped as Daily work (Morning brief, Inbox to tasks, Smart reply, Catch me up), Projects (Team update, Early warnings, Workload suggestions, Plan with AI, the weekly early-warning notice), Meetings (Action items from notes, Meeting prep brief — per company too — and Smart scheduling), Rooms (the monthly room usage email) and Language & files (Translate with AI, Read files with AI). Each switch saves at once and is on or off for everyone; System Settings → AI links to it.
- Your day (Morning brief) and the daily email: each of today’s meetings shows its prep brief line — the AI summary when one was written, else the plain facts (open items from the last meeting, decisions, overdue tasks).

### Improvements
- Give an appreciation now has the same fields as the Appreciations page’s Send: Title, Message, Colour theme (a custom colour too), Icon and Animation. Picking a template fills them all in, and you can still change any of them. The colleague sees exactly what you chose — in their popup, their Dashboard banner and colours for the day, and My appreciations — and managers see it in the history and the Excel file.
- Give an appreciation: the preview is now the real popup your colleague will see (their company, your words with their name, “From” you), and it changes as you type. Play preview shows the animation again; it is off when your device asks for less motion.
- Give an appreciation: the colleagues you pick show as chips you can remove, the list always shows whole rows (and says when to scroll for more), and when Send is greyed out the reason is shown next to it (“Pick at least one colleague.”, “Write a message.”). Ctrl+Enter or Ctrl+S sends. Two columns on a wide screen, the bottom sheet on a phone, light and dark.
- Everyone can choose Arabic: the System Settings card “Arabic (preview)” is gone — every staff member can always pick English or العربية (the top bar, Settings, the sign-in page). An old saved value is kept but no longer used.
- The account menu no longer has the Look and Language switches (they are on the top bar and in Settings, so they are not in three places).
- The sign-in page keeps its own language choice on that device; after you sign in, the language saved on your account is used.
- Settings: every change saves at once and says “Saved” at the top (quiet hours and texts no longer need a Save button); Ctrl+S says everything is saved.
- Settings shows only what applies to you: escalation rows only to those who run projects (escalations to admins only to administrators), texts only when the site sends them, two-step sign-in only where it is used.
- Settings: the same buttons for Theme, Rows, Side menu, Column width and Week starts on, and shorter one-line help texts.
- System Settings → WhatsApp is now easy to set up. The top of the page says in plain words whether WhatsApp is Not set up, Set up but off, Working or has a Problem, with the one next thing to do and a “Go to step” button. Below it, a seven-step setup guide ticks itself as each step is done: the Meta business account and phone number, the Meta app and permanent token (with links to Meta’s pages), pasting the IDs and token here, a test message, the message templates, delivery reports (optional) and switching on.
- WhatsApp: “Check connection” asks Meta about your number with the saved details — it shows the business name, the number and Meta’s quality rating, or why Meta refused them — without sending anything to anyone. Each template now shows its status: Approved at Meta, Waiting for Meta’s approval, Rejected, Not found at Meta, Sent OK or Failed with the reason (from the last check or the last real message), with Copy buttons for its name and text.
- WhatsApp: each detail has a “Where do I find this?” help, and the details are checked before saving with plain messages (the IDs are only digits, the token has no spaces, a gentle hint when a token doesn’t look like Meta’s). The last test stays on the page, also when it failed and why. If you have no mobile number yet, you can add it right in the test step (Oman by default).
- WhatsApp: the message kinds show the template each one uses and who gets it; Usage now shows this month, the last 30 days, failures and messages that went by SMS instead; a new Recent messages list shows the last 10 WhatsApp messages (numbers hidden) with a link to the messages log already filtered to WhatsApp. Ctrl+S saves the details. Once everything is done and on, the setup steps fold away.
- Door screens: Next 7 days has a new look — a strip of the seven days, each with its date, a bar showing when the room is booked and how many bookings it has (“Free all day” when none), today marked. Tap a day to see its bookings (time, meeting, who booked it, company and project; private ones only say Booked). The top shows the room, its building, seats and layout, with a clear Close button. Executive and Photo screens show it dark.
- Door screens, every design: the Classic screen no longer pushes its buttons off the bottom on 1024 × 768 and 1280 × 800 tablets when a room offers Check in and three booking lengths, or is offline; the Clock screen’s cards use the full height (Check in no longer cut off on 4:3 tablets) and no longer say Starting soon twice; Executive’s status word and time left are bigger, for reading from across a corridor; an empty rest of the day shows a calm calendar mark with “No more bookings today” (and “Walk in and book it here” when the room can be booked at the door); the Next 7 days button is at least 56 px tall for fingers; a change of state (free to in use…) fades in gently instead of jumping, and not at all when the device asks for less motion.
- Automatic rules: the rule form opens in its own window (a sheet from the bottom on a phone) laid out as WHEN, ONLY IF and DO, with the whole rule read back as one plain-English sentence as you type, for example “When a task is overdue by 3 days in any Contoso project, if the priority is High, set the priority to Urgent and notify the project’s managers.” Ctrl+S saves it. The rules’ sentences now name the company or projects they cover. The run history keeps the last 1,000 runs per rule (was 50).

### Security
- WhatsApp “Check connection” is for administrators only, limited to 5 a minute, and recorded in the audit log without the access token; the token is sent to Meta only and never shown back.

### Bug fixes
- Read this file: “Fill the fields” is refused on an archived project or task, like every other change to its fields.
- Give an appreciation: the message counter counts the text you typed, and the message box no longer shows example text that looked like a message already written (an empty box said “0 of 500”). Own messages can now be as long as on the Appreciations page (1000 characters).

## [1.40.0] - 2026-12-16

### New features
- Dark mode follows you: your look (Light, Dark or Auto) is saved on your account, so it is the same on every computer, phone and browser you sign in on. Auto (follow device) changes with your device’s own light or dark setting. Change it in Settings → Appearance, or straight from the account menu (top right) under Look.
- Automatic rules (System Settings → Automatic rules, administrators; company Managers manage their own companies’ rules from the menu’s Automatic rules): simple “when this happens, do that” rules for each company — for example, when a task is marked Done, notify the project’s managers; or when a task is overdue by 3 days, set its priority to Urgent. A rule can start when a task is created, marked Done, moved to a status, overdue by some days, due in some days, assigned or unassigned, commented on, or its priority changes; can be limited to chosen projects, priorities, tags, categories, assignees or creators; and can notify people, set the priority, move the task, assign someone, add a watcher, a tag, a category or a comment. Each rule has an on/off switch, when it last ran, its last 50 runs and “Test on a task” (shows what it would do without changing anything). The task’s history and comments show “Automatic rule: <name>”. A rule’s own changes never start other rules, and an overdue or due-soon rule acts once per task for each due date. Up to 50 rules per company.
- Meeting rooms with several doors: a room can have a door screen at each door, and they all work as one. Each screen in a room has its own name (such as North door or South door; the same name twice in one room is refused). When a room has several screens, each one shows its name at the bottom. A booking made at a door, and every check in, extend and end early, says which door it was done at in the booking’s history and the meeting’s History.
- Manage rooms → Door screens: Rename a screen, Turn off now asks first, and turned-off screens are hidden (tick off “Hide turned-off screens” to see them). A room card says when some of its screens are offline, for example “1 of 2 screens offline”.
- Site alerts: administrators get an SMS and an email when errors pile up in the Error log — by default 10 server errors or 25 errors of any kind in 15 minutes, or a new server error that happens 5 times — at most once an hour for each. The limits and an on/off switch are in System Settings → Site alerts, with Send test alert.
- Site alerts: a small site check, run by the host every 5 minutes, texts and emails the administrators when the site stops answering twice in a row, reminds them at most every 30 minutes, and says when it is back. The Site alerts card shows its last check and warns when it isn't running. It can't see the whole host going down. Setting it up: docs/SITE-ALERTS.md.
- WhatsApp notifications: urgent alerts can now come by WhatsApp as well as SMS, through Meta’s official WhatsApp Business service. System Settings → WhatsApp has the account details (the access token is never shown again), message templates for each kind of alert with suggested wording, a switch for each kind, “Send test message” to your own number, a status (Not set up, Off, Working or Last error), usage counts and step-by-step help for setting it up at Meta. WhatsApp can be switched on once a test message went.
- WhatsApp: in Settings → Notifications each person chooses how urgent alerts come — Off, SMS, WhatsApp, or SMS and WhatsApp (SMS stays the default). With WhatsApp, a tick sends an SMS instead when WhatsApp doesn’t work (for example the number isn’t on WhatsApp). Quiet hours, Pause and the allowed countries apply to WhatsApp exactly as to SMS.
- WhatsApp: two-step sign-in codes can come by WhatsApp (Settings → Security) once an administrator names Meta’s sign-in template. If WhatsApp doesn’t work, the code goes by SMS, or else by email.
- WhatsApp: delivery reports from Meta (optional) mark messages Delivered or Failed; a later failure also sends the SMS instead when allowed.
- Task fields: each project can have its own extra fields on its tasks, such as Site, Cost or PO number (Text, Long text, Number, Money, Date, Dropdown, Yes/No or Link; up to 25). Administrators, Managers and the project's managers add them in the project's Edit window (Task fields), with help text, Required, Show on cards (up to 2) and Clients can see, and can copy them from another project. They are filled in on the task form and the task panel, shown in the Table view (pick them in Columns), filtered (Task fields filter), found by search, exported to Excel and the task PDF, read from Excel imports by column name, kept when a task moves to a project with the same field, and recorded in the task's history ("changed Cost from 120.000 OMR to 150.000 OMR"). Project templates keep them, Duplicate copies their values, the import page matches columns named like them, a merge asks which of two different values to keep, and "Describe it in plain English" fills one when the note says "Site: Yard".
- On a phone, a tab bar at the bottom of the screen goes to Home, My Tasks, Meetings and Chat, with the number of tasks due now and unread chat messages; More opens the whole menu as a sheet from the bottom (drag it down or tap Close to put it away). The top bar is slimmer, and New task is a round button above the tab bar. Both step aside while the on-screen keyboard is open.
- Arabic (preview): administrators can switch on an Arabic version of the website in System Settings → Arabic (preview) — for nobody (the default), administrators only, or everyone. People it allows choose English or العربية in the account menu, in Settings → Appearance or on the sign-in page; the choice is saved on their account and the page turns right to left at once, without reloading. This first part covers the menus, top bar, account menu, dialogs, notices and the sign-in pages; the other pages follow.
- Colleague appreciations: everyone on staff can now thank a colleague in their company. Choose Give appreciation on My appreciations (or in the account menu), pick a colleague, then a template or a short message of your own (up to 500 characters). It reaches them straight away, from you, with the same bell notice, special day and Accept as any appreciation. Up to 5 a week, and one a day to the same colleague; never to yourself, a client or another company. Administrators and Appreciation managers see them in Appreciations → Scheduled & history, marked Colleague (with a Sent by filter and a column in the Excel file), and can withdraw an unsuitable one.
- Keyboard shortcuts: "Go to" keys. Press G, then D for the Dashboard, T My Tasks, P Projects, B Board, C Calendar, M Meetings, H Chat, N Notifications or S Settings. A small "G…" note shows while it waits for the second key (1.5 seconds). The menu's tooltips show each page's keys, for example "Dashboard (G then D)".
- Keyboard shortcuts in the task panel: M marks the task done (again: back to To Do), A assigns you, C jumps to the comment box, B bookmarks it and Shift+D duplicates it. Each one works only where you may already do it, and says what happened.
- Keyboard shortcuts: Alt+Shift+L switches between English and Arabic, for people the Arabic preview allows.
- The list of keyboard shortcuts (Ctrl+/ or ?) has a search box ("bookmark", "chat" or "Ctrl+S" all work), the new Go to and Task panel groups, Mac keys (⌘, ⇧, ⌫) on a Mac, only the shortcuts that apply to you, and an Arabic version.

### Improvements
- The database library was upgraded to the latest version (Prisma 7) for security and speed.
- Error log: a request the browser held back before sending it while it got a connection ready (the server itself answered quickly) is now listed as the person's connection, "Requests waited for the person's connection before they were sent", not as a slow request of the site.
- Error log: an AI request that failed because the AI provider didn't answer in time is listed once, as the server's AI failure, not also as a slow request.
- Error log: the live connection being unable to connect while the site restarts for an update is no longer counted as a network problem; it is only listed when the site was running all along.
- Error log: a page left open on an older version that can't load one of its files after an update now says "A new version of MICO360 Tasks is ready" with Reload, and the Error log lists it calmly under the update instead of as a blocked file.
- Dark mode was checked on every page and dialog: the selected Timeline view and meeting-note filter now stand out clearly in dark, focus rings sit on the right background, and the loading screen and the installed app’s status bar match your look.
- Client portal: Settings has a Look switch (Light, Dark or Auto), kept on that device.
- Door screen health (Room reports) lists each room’s screens together: by room, then by screen name.
- Clearer words: Door screens explains how to unpair a screen in the Room Display app (hold the top-left corner for 3 seconds), and View tablet screen says the buttons work on the room’s door screens.
- The SMS log shows how each message went (a Channel column and filter: SMS or WhatsApp), also in its Excel export. SMS usage counts SMS only; WhatsApp has its own usage.
- On a phone, a task's details and every window (New task, Edit, questions such as "Delete this task?") open as a sheet rising from the bottom of the screen; drag the task sheet's grip down to close it. The installed app keeps clear of the notch and the home bar, no longer bounces past the top or bottom of a page, and a long press on its tabs and menu links no longer selects their words.
- On a phone, pages are lighter: My Tasks starts on the compact List view (until you pick another), the status counts and saved views are one line you can swipe sideways, the Dashboard greeting is slimmer (the tab bar already has My Tasks), the install card is one short line, page titles drop the "Workspace /" part, and the website footer is gone (the version is in More).
- On a phone, buttons, chips and tabs are their normal size again instead of 44px boxes, so pages no longer look zoomed in. Each one is still easy to tap: the area that takes a tap is at least 44 × 44px around it. Tablets keep their larger buttons.
- Appreciations → Send: Ctrl+Enter or Ctrl+S schedules the appreciation, like the Schedule button. If something is missing, it says what.
- The comment box, an open description and meeting notes show the right send keys on a Mac (⌘↩, not Ctrl+Enter). The Bookmark button and the menu's Duplicate show their keys (B, Shift+D).

### Security
- Room PINs: wrong PINs for a person now add up across all the doors of a room. Five wrong PINs, at any of the room’s doors, lock that person at every door of the room for 5 minutes (others can still use the doors). Each screen still locks after five wrong PINs on it too.
- WhatsApp’s access token and app secret are stored encrypted and never sent back to the browser; Meta’s delivery reports are taken only with a valid signature (X-Hub-Signature-256), and its webhook check only with the site’s own verify token.

### Bug fixes
- My Tasks and the Dashboard no longer jump while they load: the boxes above the list (To approve, Checklist items for me, Overdue learning, Install the app) keep their room, and on a first visit the list and the widgets wait a moment for them.
- The daily email and minutes email previews open their links (such as "Visit website") in a new tab; before, the link was blocked inside the preview.
- Error log: a code file that didn't load is called a script file, not a style file.
- Printing a page while in dark mode now always prints in the light look, on white paper.
- End early or Extend pressed at two doors of the same room at the same moment now counts once. The other door says “This meeting already ended.” (or that the booking was just changed at another door) instead of ending or extending it twice.
- Keyboard shortcuts: on a project's Tasks tab (list and table), J and K now step through the tasks in the order shown, as on My Tasks and the board. Before, they did nothing there.
- Keyboard shortcuts: Ctrl+S while adding a task field, adding a category or renaming one in the project form now saves just that field or category. Before, it saved and closed the whole project form.
- Keyboard shortcuts: ? opens the list on keyboards where ? is on another key (such as French). On a Mac, the delete key (⌫) deletes the open task or meeting, after asking first, as Delete does elsewhere.

## [1.39.1] - 2026-12-15

### Improvements
- The Settings page (your own: Employees, Managers and administrators) has the same look as System Settings: a “Find a setting” search box (the / shortcut), your settings grouped into Your profile, Sign-in & security, Notifications & emails, Calendar & time, App & display and Other, a menu of these groups that stays in view, and a card for each setting with a short status where it is known (for example two-step sign-in On, SMS Off, “Quiet hours 22:00–07:00”, daily email “On at 06:00”). Nothing was removed, and each person still sees only the settings for their role.

## [1.39.0] - 2026-12-13

### New features
- Administrators can sign in as someone (User & Profile Management → Sign in as) to see and do exactly what they see, for up to 1 hour. A red bar shows whose account you are in and the time left; Back to my account returns you at once.
- SMS: System Settings → SMS has a new card, What sends an SMS, with one switch for each kind of SMS. New kinds start off, except the sign-in code. Each person can turn each kind off for themselves in Settings → Notifications.
- SMS: Meeting starting soon. 15 minutes before a meeting, the organizer and everyone who accepted get an SMS with the time, the room or Online, and the link. It is sent even in quiet hours. A moved or cancelled meeting changes or cancels it.
- SMS: Sign-in code by SMS. Admins and Managers can choose Email or SMS for their sign-in code in Settings → Security. The SMS choice only shows while SMS is on and the SMS phone is online. If SMS can't take it at sign-in, the code goes by email and the code screen says so. The code never appears in the SMS log or the Excel export.
- SMS: Approval waiting too long. When a task or a room booking has waited for approval longer than the time the admin picks (4, 8, 24 or 48 working hours; 24 to start), each person who can decide it gets one SMS. It is never repeated, and it is not sent if the approval is decided first.
- SMS: Urgent task overdue. When an Urgent task goes past its due date, each person on it gets one SMS the next morning. A new due date can send one more. Done or archived tasks never send, and a task that already had a Super Urgent overdue SMS for that date doesn't get a second one.
- SMS: System alerts for admins. Admins get an SMS when the nightly backup fails or no backup has worked for 26 hours, when a background job fails 3 times in a row, when the server restarts after a crash, and when the SMS phone has been offline for over 30 minutes (sent through another phone that is online). At most 5 a day for each admin. For the site being completely down, use an outside uptime monitor.
- SMS: Several gateways. In System Settings → SMS, the Gateways card lists up to 5 phones with the SMS Gateway app. One is the Default; the others are backups, used in order when the Default is offline or can't be reached, once a test through them has passed. Admins can add, edit, test, switch off, reorder, make default and delete gateways. The SMS log shows which gateway sent a message when it wasn't the Default, and the Excel export names the gateway on every row. The main and backup phones become "Main phone" (the Default) and "Backup phone".

### Improvements
- The Kanban Board has a Projects link at the top and an Open project button beside the project picker.
- Administrators, Managers and project managers can now open another person's performance easily: a "View performance of" picker on the Performance page (only the people they may see), a Performance link on the Users list and in Manage account, and links from Reports (the chosen team member and each Employee workload name).
- Manage account (Edit user) is much wider and easier to read: its sections are cards in three columns on a wide screen (two on a tablet, one on a phone), the header shows the person's picture, role and status, companies have Select all and Clear with a count, and the footer says when there are unsaved changes and what Save changes saves.
- System Settings has a new layout: settings are grouped by area (Company & people, Work, Meetings & rooms, Notifications, Security & sign-in, AI, Data & backups, Logs, Learning), with a search box (press /) and a menu of the areas that stays in view. Each card has an icon, a short description and, where known, its state (SMS, two-step sign-in, AI, last good backup). User Management, AI Management, Import, Appreciations, the SMS log and the Audit log can now be opened from here too. Nothing was removed.

### Security
- Sign in as is for administrators only, from their own website session, and ends after 1 hour. Everything done meanwhile is recorded in the Audit log as "Admin X as User Y"; the person's password, email, two-step sign-in and devices can't be changed meanwhile.

## [1.38.0] - 2026-12-12

### New features
- Files on meetings: add drawings, site photos and documents to any meeting note, decisions included. Pictures show as small pictures you can tap to see larger; on a phone, Take photo opens the camera. The same file types and size limit as task files, and pictures are made smaller to save space.
- The meeting page has a Files section listing every file of the meeting, newest first, each with a link to its note. The meeting History says who added or removed a file.
- The minutes PDF lists the files under Attachments, by note, with small pictures (up to six per note, then "+N more").
- In the installed app, a file added to a meeting note without internet shows "Waiting to upload" and is uploaded once you are back online.
- The Kanban board works with the keyboard and screen readers. Tab to a card, press Space to pick it up, use the arrow keys to move it (left and right between columns, up and down in a column), and Space or Enter to drop it. Escape puts it back. Each step is read out in plain words, for example “Moved to In progress, position 1 of 3.” This works on a project’s board, the All projects board and Month view.
- Each card’s ⋯ menu on the board has “Move to column…”: choose a column to move the card without dragging it.
- A card that can’t be moved (for example in an archived project) says why when you try to pick it up.
- System Settings → Email log shows every email of the last 90 days: when, to whom, subject, type, status, attempts and reason, with filters. Failed emails have a Send again button.
- Administrators can remove a former member of staff’s personal data from Edit user (“Remove personal data…”, for deactivated accounts only). Their name becomes “Former user” and a number; their tasks, comments and meeting records stay.

### Improvements
- Two-step sign-in now covers Managers too. Admins and Managers get a code by email when they sign in on a new browser. They can trust a browser for 30 days, and they sign in on the website (not the Android app or the extension). Someone made a Manager stays signed in; the code comes at their next sign-in on a new browser.
- The email about a newly trusted browser now says “your account” instead of “your admin account”.
- Emails that fail for a temporary reason (no connection, a timeout, the mail service busy) are tried again automatically after 1, 5, 30 and 120 minutes. Only then are they marked as failed, with the reason in plain words.
- The audit log is now kept for 1 year, the email log for 90 days, and notifications for 90 days after they are read (180 days if never read). Older entries are removed automatically once a day. System Settings shows these periods under Data keeping.

## [1.37.0] - 2026-12-12

### New features
- The installed app (Install App or Add to Home Screen) now works without internet. It keeps a copy of what you can see on this device: your tasks and My Tasks, the boards, the calendar, projects, meetings with their notes, agenda and action items, comments, checklists and the people list. Open it with no signal and your last copy is there.
- While offline you can keep working: make and edit tasks, move them on the board, tick checklist items, add comments and files, and write meeting notes, agenda items and action items. Each change shows “Waiting to send” and goes to the server by itself as soon as you are back online. The chip in the top bar shows whether you are online, offline or sending, and opens the Sync panel with every waiting change, the last sync time and a “Sync now” button.
- If someone else changed the same thing while you were offline, the Sync panel shows both versions side by side so you can keep yours or theirs. A change the server can’t accept (for example the task was deleted, or only managers may set Super Urgent) is shown with the reason, and you can discard it.
- Things that need the server (reports, MICO AI, search, Chat, PDF and Excel downloads, the company picker and similar) are greyed out with “Needs internet” while offline. Inspections open offline as before.
- Administrators choose in System Settings whether the installed app keeps an offline copy, and for how many days it may be used without reaching the server. After that the copy locks until the app is online again; changes waiting to be sent are kept. Signing out removes the copy from the device (you are warned first if changes are still waiting).
- Notes: a notification opened while offline stays unread until you open it again online. The first time the app opens after an update it reads your copy from the server again, so the first sync takes a little longer.
- The Dashboard of the installed app shows whether you are ready to work offline, for example “Offline ready · synced 10:42”, “3 changes waiting to send” or “Offline copy is old — connect to sync”, so you know before going on site. Tap it to open the Sync panel.
- SMS phone status: while SMS alerts are on, the gateway phone is checked every 15 minutes. If it goes offline, every administrator gets one bell ("SMS phone is offline", with the reason; messages wait until it is back) and one more when it is back online. System Settings → SMS shows "Phone online · last seen 3 min ago" or "Phone offline since 10:42" with the reason, warns about messages the phone hasn't sent for over 15 minutes, and has a "Check now" button.
- When a Super Urgent SMS isn't delivered (it fails, or no delivery report comes within 10 minutes), the task's project managers and the person who made it Super Urgent get a bell ("SMS to … about … wasn't delivered"), and the person gets the same message by email with a link to the task (if they have an email address). This happens once per message, and the SMS log shows what was done ("Manager told · Email sent").
- SMS usage on the SMS log: how many messages were given to the gateway today, this month and last month (with delivered, failed and not sent beside them), and for a chosen month a chart by day and tables by person (top 20) and by project. Test messages are counted on their own line.
- Backup SMS phone (optional): a second phone with its own server address, username, password and test SMS. Messages go through the main phone; the backup sends them when the main phone is offline or its gateway can't be reached. The phone status shows both phones, and the SMS log shows which phone sent each message.

### Improvements
- System Settings → SMS and the SMS log use the full width of the screen, like the other pages; the allowed countries list shows more columns on a wide screen.
- Every SMS is now kept for good. The SMS log lists every message ever sent (no longer only the last 90 days), and older records are never deleted.
- The SMS log shows the exact message that was sent for each SMS.
- "Export to Excel" on the SMS log downloads the messages with the filters you chose: when each was made, the number (last four digits only), the person, the task, what it was, the message, its status and reason, the tries and the times it was accepted, sent, delivered, failed or cancelled. Each export is recorded in the audit log.
- A test SMS to your own number now says "Test sent to your own number (…). Check your phone." An administrator whose own number's country isn't allowed is told to add the country in Allowed countries.
- A mobile number must say its country: pick it in the list or start the number with + and the country code (for example +968 9123 4567).
- The +1 country is now called "United States, Canada and other +1 countries (Caribbean)".
- A message that can't go because the number's country isn't allowed is logged once per person, per task, per day, instead of once for every message that was due.

### Bug fixes
- An upload that stops halfway (a lost connection or a closed tab) now says “The upload was cut off before it finished. Please try again.” instead of “Something went wrong.”

## [1.36.0] - 2026-12-12

### New features
- New priority: Super Urgent, above Urgent. It shows as a red badge with a lightning bolt, gives cards and rows a red left edge, and sorts first everywhere (lists, boards, calendar, tables, filters, exports, imports, the daily email and MICO AI). Only administrators, company Managers and the project’s managers can set it or take it off; for everyone else it is greyed out with “Only managers can set Super Urgent”. A copy of a Super Urgent task stays Super Urgent in the same project (copied into another project it stays Super Urgent only for someone who can set it there, otherwise it becomes Urgent); templates keep it as Urgent; MICO AI never suggests it (a person chooses it). The “Urgent open” view and the activity feed include it.
- SMS alerts for Super Urgent tasks, sent from an Android phone running the SMS Gateway app. People get a text when they are given a Super Urgent task (or their task becomes Super Urgent), 24 hours and 2 hours before it is due, and once a day at 09:00 while it is overdue (at most 7 times). Quiet hours hold the reminders and Pause holds every SMS. A task made Super Urgent by the system (a repeat, an import, a copy) gets only the reminders, not a text at once. Set it up in System Settings → SMS: the gateway, a test SMS, the on switch, delivery reports and the reminder times. The SMS log there lists every message of the last 90 days with its status.
- Each person can add a mobile number (Oman first in the country list) and turn on “SMS for Super Urgent tasks” in Settings → Notifications; administrators can set them in Edit user.
- SMS go only to mobile numbers in the countries an administrator allows: “Send SMS only to these countries” in System Settings → SMS (Oman only at first; at least one country must be picked). A message to any other number isn’t sent and shows as “Not sent: country not allowed” in the SMS log, and a test SMS to such a number says to add the country first. People can still save a number from another country; they see a note to ask an administrator to add it.

### Improvements
- Error Log: delete an error, or tick several and delete them together. A deleted error that happens again shows up as new.

- The installed app (Install App or Add to Home Screen) is now called "MICO360 Tasks" under its icon, and its icon is the MICO360 logo on white. People who already installed it see the new name and icon after their phone next refreshes the app; on some phones that needs removing and adding it again.

### Security
- The SMS gateway password and webhook signing key are kept encrypted and are never shown again after saving. Delivery reports are checked against the signing key, the test SMS is limited per administrator, the live site accepts only an https gateway address that isn’t a local or private network address, settings changes and test sends go to the audit log, and phone numbers appear masked (last four digits) in the log, the audit log and the server log.

## [1.35.1] - 2026-12-11

### Security
- Updated the web server and supporting libraries to fix security problems found by the hosting scan. File uploads and very small or broken requests can no longer slow down or stop the server, and a sign-in check can no longer be skipped when a connection drops halfway.


## [1.35.0] - 2026-12-11

### New features
- New role: Manager. A Manager sees and runs every project of their companies. They can create and edit projects, add people from their companies to a team and assign them, approve tasks, and use Management, Reports, Workload and KPIs for their companies. They also approve room bookings for their companies' buildings. The admin pages (Users, Companies, System Settings, AI, Error Log, Audit Logs, Clients and others) stay for administrators. Choose the role in User Management (New user or Edit user), or put "Manager" in the Role column when importing users.

### Improvements
- Easier to use on phones and tablets: every button, link and tab is at least a finger's width (44 px) on a touch screen, and so is every text box. A tick box with its words can be tapped anywhere on its line.
- On a phone, typing in a box no longer zooms the page in (every box uses 16 px text).
- Tables that are wider than the screen scroll inside their own box, with a soft shadow at the edge that still has more. The Management page's KPI table no longer runs off the side of a laptop screen.
- The System Settings pages all lead back the same way: the "System Settings" link before the page title.
- Every page uses the full width of the screen, and project cards line up in rows. The menu's logo is centred.
- Error Log: when the server is held up by other work, it says so and for how long, in one "Server was stuck" line that names what was running. Short network blips right after coming back online, and requests that went through on the next try, are no longer reported. The live connection only counts time while the page is on screen.
- The tablet menu's icons are a little wider to tap. Door screens: a private booking's block and the Executive screen's "busy" colour are easier to read. The "Preview with" box fits a phone.

### Bug fixes
- Chat and MICO AI fit the window again when a notice appears above the page after it has opened (no more page scrolling under the message box).

## [1.34.1] - 2026-12-10

### Improvements
- Task panel: Escape, the dimmed area and Close now ask "Discard your changes?" when something typed hasn't been saved (also while a comment is still sending). The dimmed area closes the panel only when the press started on it.
- Task history: "Show older" reads past the newest 100 lines.
- Archiving the newest copy of a repeating task pauses its repeat (no new copies while archived) and says so; unarchiving starts it again.
- Workload and template due days treat company holidays as days off. Workload for another week says "that week".
- The task list loads one page at a time from the database instead of every task.
- Room usage report: "Hours booked" counts the same way as the Bookings list (no-shows included), with a new "Hours used" column.
- Meeting rooms: a late booking gets its full check-in time from when it was booked; a far-ahead meeting can change time without losing its room; a meeting changed while its room is in use keeps one booking, still checked in, and is never sent back for approval.
- Kanban Month view: cards are moved between columns only; their order is set on the day boards.
- Activity days and Import times follow the company's time zone. Every page has its own name in the browser tab.
- The daily limit on AI use per person is now kept in the database, so a server restart no longer resets it.
- Server: the health check reports the database ("ok", "busy" or "down"); unexpected errors are logged and the server keeps running or shuts down cleanly; a failed database update prints clear recovery steps; old sign-in records are cleaned up; new database indexes; uploads up to the Learning Hub's 25 MB limit.

### Security
- Several actions now check access first: deleting or moving a task, deleting a task's file, editing a bookmark's note, copying a meeting into a project you aren't on, and moving or cancelling a room booking.
- A draft Final MOM is copied (Duplicate, Import from previous MOM) only for people who may edit the meeting.
- The calendar feed lists only tasks and meetings the person can still open.
- "Leave kiosk mode" on the Room Display app checks the code only with the server the tablet is paired with (needs the next Room Display build).
- A rare memory-exhaustion weakness in a realtime library (ws) is fixed.

### Bug fixes
- Changing a checked-in meeting's time no longer frees its room; a finished meeting doesn't pass its check-in to a new time; a room released for no check-in isn't taken back by a time change.
- A door screen that is offline no longer makes bookings in its room release themselves.
- Repeating meetings keep their room on new dates after one date lost it; In progress meetings moved to another day get reminders again.
- Finished room bookings can't be cancelled; a booking cancelled while being changed stays cancelled; two screens can't pair with the same code; holds left by an interrupted save are cleared.
- Door tablets can be unpaired while Meeting rooms are switched off.
- "Entire series" edits and deletes stay in the task's own project. Card comment counts leave out deleted comments. Bookmarks follow a merged task. A category used by a merged task can't be deleted. Undoing an import keeps a project that rooms, saved searches or old task numbers use.
- Erasing a task for good no longer leaves meeting notes and action items pointing at it.
- Management, KPI pages, search results and Bookmarks refresh after task changes; Duplicate meeting with new tasks refreshes the task views.
- Board: a failed ordering step no longer says the moved card was put back.
- Calendar: a task with only a start date shows "No due date"; Change dates can clear the due date; a one-day task's due date can be moved earlier.
- Chat: fixes kept during loading, a late channel open no longer overrides a newer one, Edit on an unsent message keeps what you typed, "Load older messages" shows only when there are older ones, the chime only for unread conversations.
- Learning Hub: lessons open fresh, videos resume from the right place, and timed quizzes count down from the server's clock.
- Meeting notes: Ctrl+Enter pressed twice adds a note once. System Settings can't be saved over with the defaults after a failed load. KPI targets "Saved." clears when another company is picked. Management KPI sorting respects "lower is better". Room reports warn when From is after To. MICO AI: a failed first question no longer closes another chat. Client account dialog shows fresh values.
- After a session ends on a shared PC, the next person starts on the Dashboard, not the previous person's page. Downloads no longer fail on slow PCs.
- Room Display app (next build): the page refreshes when the network comes back after an offline start, dimming and the morning wake follow server time, and a pairing that can't be saved still works for that run.

## [1.34.0] - 2026-12-06

### New features
- Reports → Meeting rooms → Bookings list: a complete booking report for administrators. The list has Company and Project columns and filters (a meeting's booking counts for its meeting's project). Above the list: totals by room, company, project and organizer (bookings, hours booked, hours used, no-shows); the busiest days and a weekday-by-hour chart; bookings and hours over time (per week for periods over 62 days); and how bookings were made (website, door screen, meeting, from the desk) with how many were changed, cancelled, declined or released for no check-in. Click a booking to see its history: each step with who did it, when and where. Booking and changing a booking on the website are now recorded. Excel adds a Summary sheet and a History sheet; the PDF starts with the summaries and charts; both say which filters were used.

### Improvements
- Door screens: all 12 templates refreshed for reading from a distance: a bigger state word, time and meeting title, stronger text, softer cards and less clutter. The building's own company logo now shows on the screen (the MICO360 logo when the company has none).
- Edit room → Screen template: bigger previews, an In use / Free switch to see both looks, a clear "Chosen" mark and a short description for each template.
- System Settings → Door screens: a gallery with large previews you can filter by what each template is best for (Big and simple, Shows the day, Room details, Dark look), the default template first, and the rooms list shows what each room's screen shows now.
- Rooms → My bookings: grouped by day (Today, Tomorrow, then the date, with a count), the time on the left, the room, project and company with icons, clear labels (In use, Checked in, Waiting for approval, Private, Meeting) and the same buttons in the same place on every booking; Cancel booking is shown in red. The room PIN card is tidier.

### Bug fixes
- Door screens: a company logo given as a web address now shows correctly.

## [1.33.0] - 2026-12-06

### New features
- Door screens: a "Next 7 days" button on every door template opens a full-screen list of the room's bookings for today and the next six days: each day with its bookings (time, title, who booked it, company and project), "No bookings" on a free day, and a private booking only as "Booked". It is look only: Close goes back, and the door screen comes back by itself after a minute without a touch. It works on the room's tablet and in Manage rooms → View tablet screen.
- Meeting rooms: book a room for a company and, if you like, a project. Book a room has "Company" (the companies you belong to that use the room; administrators can pick any) and "Project" (optional, that company's projects). A project shows on the room's door screen with its company; a private booking still shows only "Booked". My bookings shows the project and company of each booking.
- Meeting rooms: change a booking. My bookings has a "Change" button on your own bookings that haven't started (not a meeting's room): it opens the booking with its title, day, time, length, Private, company and project filled in, and Save moves or changes it.
- Manage rooms → View tablet screen: the door buttons now work there. The administrator can Book now, Check in, Extend and End now from their desk, as themselves (no name or PIN asked), straight on the real room; End now asks first. Each is kept in the room's booking record with who did it.

### Improvements
- Add/Edit room → Door screen and System Settings → Door screens: every template is a picture card with a small live preview; the chosen one has a tick.
- Door screens: the Clock templates show the seconds; facilities show with their icons; Split and Split + Clock have a cleaner layout.
- Book a room and the door's Book now: lengths of 15, 30 and 45 minutes, 1 hour, 1.5 hours and 2 hours.
- Book a room: the small day timeline can be zoomed in (6 hours, 2 hours) and moved Earlier / Later, so a short booking is easy to place by dragging.

### Bug fixes
- Manage rooms → View tablet screen: the tablet screen no longer jumps or gets cut off when a button on it is pressed.

## [1.32.0] - 2026-12-05

### New features
- Learning Hub: two new modules in MICO360 Tasks User Training. "Meeting rooms" (everyone): find and book a room, a room for a meeting, My bookings, your room PIN, and checking in, ending early, extending and booking at the room's door, with a short quiz. "Meeting rooms for administrators": buildings and rooms, approving bookings, door screens and their looks, room reports and the on/off switch, with a short quiz. Each has a place for its video. When an administrator turns Meeting rooms off, both modules are hidden too (and come back when it is turned on). Rooms, Manage rooms and Room approvals now have "Learn this feature".
- Learning Hub: new lessons for what came in recent versions: "Notices, your calendar and your devices" (phone notices, pause and quiet hours, your own calendar link, signing out a device), "Import from Excel or CSV", "Work on a meeting together" (co-organizers, More meeting actions, import from a previous meeting, the meeting's History) and "Appreciations" (for administrators), plus new steps for bookmarks, room reports, two-step sign-in and signing someone out.

### Improvements
- Learning Hub: lessons brought up to date with today's screens and words: the side menu (Bookmarks, Rooms), sign-in for administrators (the emailed code and Trust this browser), My appreciations in Settings, the grouped My Priorities on the Dashboard, picking a free room when scheduling a meeting, the co-organizer switch, who may change a meeting, and every card in System Settings. Eight pictures were retaken and 22 added. Four quiz questions were replaced so each quiz asks about something current. The course updates by itself on the next start: everyone's progress, finished modules, quiz results, certificates and assignments are kept, and a course an administrator has changed is left as it is.
- Door screens keep working when the network is down at start-up: a door screen that opens (or restarts) with no Wi-Fi shows the room's own template with the last schedule it had, "Offline · last synced 10:42 AM" and its buttons off, and goes live again by itself when the network is back. Meetings that have ended drop off as the time passes. This works in a tablet's browser too (the website keeps the door page and the last schedule) and in the MICO360 Room Display app. A door screen that loses the network while it runs now also says "Offline · last synced <time>" instead of "Reconnecting…". The saved schedule is only what the door already shows (private bookings stay "Booked") and is removed when the screen is unpaired or turned off, or when meeting rooms are switched off.
- MICO360 Room Display 1.2.0 (the door tablet app, released separately as a new APK): it follows the tablet's rotation — landscape and portrait, both ways up (Android's rotation lock fixes one way) — and the door uses its portrait layout on an upright tablet; it starts with the last schedule when the tablet restarts with no network; and the screen stays on only during the room's hours (in the building's time zone; 7 AM to 7 PM when the room has none), switches off outside them after the tablet's screen timeout, and switches on again by itself at the start of the hours, also in kiosk mode and after a restart. A tap lights it for a minute. Setup sheet: Room Display App/SETUP.md.

## [1.31.0] - 2026-12-04

### New features
- Meeting rooms: more seating styles. Add/Edit room → Photos & layout now also offers "L-shape, left", "L-shape, right" (an L-shaped table with chairs around its outside) and "Table and sofa" (a long table with chairs on one side and a sofa on the other), each with its own small drawing. They show on the room cards, the room details, the room picker and the door screen like the others.
- Meeting rooms: pick a room's facilities from a list. Add/Edit room → Details has tick boxes with icons for LCD / TV screen, Projector, Video conference system, Conference phone, Microphones, Speakers, Whiteboard, Flip chart, Wi-Fi, HDMI / USB-C cable, Power sockets, Air conditioning, Coffee / tea, Water, Wheelchair access and Natural light. Anything else can still be typed in "Add something else". A room's older words that name one of these ("TV", "Screen", "Video call", "Wifi"…) show ticked; anything else is kept. The facilities show with their icons on the Manage rooms cards, in Book a room and in the room details (now called "Facilities").
- System Settings: "Meeting rooms" on or off for the whole site (on unless an administrator turns it off; turning it off asks first). Off: Rooms, Manage rooms, Room approvals and Reports › Rooms leave the menu and pages for everyone, administrators too; the meeting form has no Room and a meeting page shows its place in words only; opening a rooms address shows "Meeting rooms are turned off"; door screens show "Meeting rooms are not in use right now" and stay paired; room bookings are not released or declined while off. Nothing is deleted: turned on again, buildings, rooms, bookings, photos, door screens and PINs are all as they were. Open pages and door screens follow the change at once.
- Meeting rooms: 12 door screen templates — Classic (today's look), Split, Full colour, Timeline, Agenda, Executive, Clock, Cards, Photo, Info board, Ribbon and Split + Clock (Split's layout with the Clock's ring: status and time left at a glance) — each in landscape and portrait. System Settings → Door screens shows them all as live previews (a sample room or a room's real day) with "Use for all rooms", and lists every room with its own choice; Add/Edit room → Door screen has "Screen template" too. Paired screens change within seconds. Private bookings stay hidden on every template.
- Meeting rooms: "View tablet screen" on each room card in Manage rooms (it was "Preview") shows exactly what that room's tablet shows now — its template and today's real bookings, updating by itself — in a large window with Landscape/Portrait, Full screen and Open in new tab. It works for rooms without a tablet too. The door buttons are shown but do nothing there ("View only — the buttons work on the room's tablet").
- Reports › Meeting rooms › Bookings list is now a complete record of every room booking: date, start, end, planned and used minutes, the actual end (when it was ended early or released), building, room, the meeting or booking (private ones marked "(Private)"), organizer, who booked it and when, how it was made (Website, Door screen or Meeting), how many people were invited, status, the meeting's own status for a meeting's booking (Draft, Scheduled, In progress, Completed, Cancelled, or Deleted when the meeting is in the Recycle Bin), check-in time, who approved or declined it and when (with the reason), who cancelled it and when, and notes. Totals at the top: bookings by status, hours booked, hours used and no-shows. New filters for a room, a person (bookings they organized or made for someone else) and a status; leave one blank for all. The wide table scrolls sideways on its own; the PDF (landscape) groups related facts so it stays readable (the meeting status is under "What happened"), and the Excel file has every column. A room held for a meeting whose save then failed is not a booking: it is let go and never shows in the record or its totals.
- Manage rooms: a room card has a Delete button. A room that was never booked (and has no meeting planned in it) can be deleted, with its photos and floor plan. A room with booking history can't be: the window says "This room has booking history. Archive it instead to keep the record." and offers Archive instead. A room with door screens paired to it can't be deleted either (even if it was never booked): "This room has door screens paired to it. Unpair them first (Door screens on the room's card)."

### Improvements
- Door screens never scroll: every template fits the whole screen at any size, from a small phone to a large display. Lists show the bookings that fit and end with "+N more", long titles end with "…", and the "Who are you?" names page with Previous / Next.
- Rooms: the day's timeline and the booking window's time bar show the whole day, 12 AM to 12 AM, so evening and early-morning bookings are always in view. On a computer the whole day fits without scrolling; on a phone it scrolls, starting at the current hour.
- Rooms: finished bookings stay on the day's timeline. A booking ended early at the door shows until it ended ("Ended early"), and one freed because nobody checked in shows as "Released, nobody checked in", faded so their time reads as free again.
- Room bookings are kept for good. Who cancelled a booking and when is now saved (a booking let go by the system shows "The system"). A booking stays in the record even if its meeting is removed, and a room or person with bookings can't be removed from the database. Bookings cancelled before this update show the time they were last changed as their cancel time, and "Not recorded" as who cancelled them.
- Room approvals uses the full width of the window and shows each booking as a card with the room's details: its picture, building, floor, seats, seating and equipment, plus how long the booking is, the organizer's job title, how many people are invited (with a warning when they don't fit the room), whether it is private and when it was asked for. "Room details" opens the room's photos and plan.
- About MICO360 Tasks uses the full width of the window: the version and its details on the left, the version history on the right. A search box finds any change by its words (all words must appear; they are marked) or a whole release by its number ("1.29"), and buttons show only New features, Improvements, Bug fixes or (administrators) Security. It says how many changes match, and "Clear search" brings everything back.
- Door screens: the Clock template has a clearer look — the whole screen softly tinted green, red or amber with a status pill (● Available / ● Occupied / ● Starting soon); the ring is a real clock face whose arc runs from now to the meeting's end, the next booking or a meeting's start (a calm full ring when the room is free for the rest of the day); "Right now" and "Up next" in larger type, level with the ring; and a labelled bar along the bottom (Book this room, or This meeting with Extend / End now). Split + Clock uses the same ring.

### Security
- Door screens: wrong PINs typed at the same moment are always counted, so the lock can't be got around.

## [1.30.0] - 2026-12-04

### New features
- Rooms page: click any free time on a room's line to book it from that time (rounded to 15 minutes; a time already passed today starts at the next 15 minutes). The 15 minutes under the pointer light up with their time, and the line works from the keyboard too (arrow keys move 15 minutes, Enter books). Today shows a red "now" line and shades the time already gone.
- Book a room: the time bar is now a timeline you can drag. Drag the booking to move it, drag its edges to change how long, or click an empty spot to move it there — all in 15-minute steps, with the room's other bookings shown in grey and the booking turning red when it clashes. Keys work too (arrows move it, Shift + arrows change how long). Start time and How long follow the timeline and the other way round.

### Improvements
- Manage rooms uses the full width of the window: totals at the top (buildings, rooms, door screens online), each building with its companies, time zone and the time there now, and its rooms as cards with their cover photo (or the seating drawing), seats, seating style, equipment, who can book and their door screens. A building with no rooms offers "Add a room". Archived rooms are faded.
- Door screens have a new look: the big status panel shows how long until the next meeting and what it is, or the meeting now with its organizer, company, times, a bar of the time used and "Ends in 25 min", with Check in, Book now, Extend and End now as large buttons inside it. Book now offers only the lengths that end before the next booking. The right side lists the rest of today's bookings with their times, the one now highlighted and the next marked. The top bar adds the room's seating style. Same on a tablet's browser, the admin Preview and the Room Display app.
- The door's "Who are you?" list shows each person's job title under their name instead of their username.
- MICO360 AI: WebP pictures are turned into PNG before they are sent, so photos saved as WebP are read on every MICO360 Connect version (Connect 2.6.31 accepts WebP itself; earlier versions refuse it). Checked against the Connect 2.6.31 API guide.
- Turning on phone notices on a browser that still gets another signed-in person's notices now says so: "This browser already gets notices for someone who is still signed in here. They need to sign out first."

### Security
- Review of 1.28–1.29, all fixed:
  - Ticking an imported (copied) action item done closes the earlier copies only in meetings the person may change, and writes their History; a board task moved to Done follows the same rule. A client finishing one in the Client portal no longer closes the staff meeting's original.
  - "Copied from" no longer shows the title of a meeting the person can't open.
  - A project manager's task import gives the same "isn't on this project's team" message whether or not an email has an account elsewhere on the site.
  - A calendar link stops working when the password is changed or reset, the account is stopped or its role changes, and on "Sign out of all devices".
  - A browser's phone notices can't be moved to another account while the first person is still signed in on it.
  - Door screens: only the people on a website booking (not every administrator) can act on it with a PIN; wrong PINs are counted reliably and per person, and one person's correct PIN no longer clears another's; private bookings stay hidden if a room's "private allowed" is switched off later; a screen that unpairs itself closes its live connection; the staff list no longer shows login names.
- Library updates: the server's ws (via socket.io-adapter 2.5.9) and minimatch 11.0.10, and typescript-eslint 8.74.0; the test-only socket.io client moved to the development tools.

### Bug fixes
- Undoing a guest import keeps a guest that other contacts were merged into ("Has merged contacts") instead of deleting the merged contacts.

## [1.29.0] - 2026-12-04

### New features
- Meeting rooms: a building can belong to several companies, or to "All companies" (including companies added later). Admin › Manage rooms → Add building and Edit building have a Companies list with an "All companies" choice, and the building card names its companies. Every room in a building can be booked by staff of all the building's companies; Edit room → "Who can book it" can still limit one room to only some of them (never companies outside the building). Changing a building's companies later changes who can book from then on — bookings already made are kept — and is kept in the audit log. Buildings and rooms made before keep exactly the people who could book them.
- Add/Edit building: the time zone says what it is — "Same as the company — Asia/Muscat (GMT+04:00), now 6:42 AM", every other zone as "(GMT+04:00) Dubai — Asia/Dubai" sorted by offset, and a line with the time there now. The building card shows its zone with the offset too.
- Meeting rooms: a room's layout with pictures. Add/Edit room → Photos & layout picks a seating style from picture cards (Boardroom, U-shape, Classroom, Theatre, Hollow square, Open space, or Not set), adds a floor plan picture, and up to 6 photos — drag them in or click to add, put them in order (the first is the cover), remove one, and give each an optional description. Pictures (PNG, JPG or WebP) are made smaller before they are kept. Removing or replacing a picture deletes it; archiving a room keeps them.
- Room details: on the Rooms page each room shows its cover photo, and its name opens a details window — every photo in a gallery with arrows, the floor plan, the seating style, seats, equipment, building and who can book it. The meeting form shows a small card for the picked room (cover, seats, style, "Room details"), and a meeting's page shows its room's cover with a "Room details" link.
- Door screens have a new look, the same on a tablet's browser, the admin Preview and the MICO360 Room Display app: a white top bar with the MICO360 logo, the room, building and seats, and a big clock; a big panel that is green when Free, amber when Starting soon and red when In use; the booking now with its times and a bar of the time used; today's bookings on a small timeline, Next up and the rest of today. On a portrait tablet or a phone it stacks into one column.
- Door screens show the company of whoever booked — its logo, or its initials when it has none: the project's main company, else the meeting's company, else the organizer's main company. Never for a private booking or one made at the door.
- A booking made at the door (Book now) belongs to no one standing there, so Check in, Extend and End early ask "Who are you?" with a searchable list of the staff who may book the room; each person uses their own room PIN. Clients and stopped accounts are never listed. What they did is kept in the audit log. Bookings made on the website still take only their own people.

### Improvements
- Add room / Edit room is easier to use: a wider window (full screen on a phone) with five tabs — Details, Photos & layout, Who can book, Booking rules and Door screen — and Cancel / Save always in view with a one-line summary ("Boardroom · 12 seats · Boardroom style · Contoso + Fabrikam · needs approval"). A tab with something to fix shows a red dot and Save opens the first one. The days a room can be booked are filled in when on and outlined when off, the hours show only when "Only during set hours" is ticked, the door screen's buttons are switches that say what each one does, and "How people say who they are" is three small cards.
- The Rooms page uses the full width of the window. A bar with previous day / Today / next day, room names that stay put while the hours scroll on small screens, and a side column with your next bookings and your room PIN. "Book a room" opens a new booking window: the room's seats and equipment, a date and start time, lengths to tap (15 min to 90 min, or Custom), a live "Free" or "Clashes with a booking" line with the room's day, the room's rules, and Private as a switch.
- On the Rooms page timeline, a short booking shows its full title and time when you point at it, tab to it or tap it.

## [1.28.0] - 2026-12-04

### New features
- Import from previous MOM: on a meeting's page, More → "Import from previous MOM…" lets anyone who can edit the meeting search the meetings they can open (the same series' and project's first, newest first), see what one holds, and tick what to bring in: people (the meeting's organizers only) go to the attendee list, agenda items to the agenda, action items to the action items (open ones ticked, finished ones not; each keeps its owner and due date, which can be changed first), and discussion points and decisions to the Final MOM draft. Anything already in the meeting is shown as "Already in this meeting" and left out, everything imported can be edited afterwards, the earlier meeting is never changed, and the meeting's History records the import.
- A copied action item stays linked to the one it came from: ticking the copy done also marks the earlier one done, and My Action Items (and a series' "Open from earlier meetings") shows only the newest copy.
- A copied action item says where it came from: "Copied from: <earlier meeting, date>", with a link to that meeting.
- Import from Excel or CSV: bring in tasks (into a project, by administrators and the people who run it), users, a company's guest contacts and projects (administrators). Upload an .xlsx or .csv file (up to 1,000 rows) or start from the template, check how its columns were matched, then see a preview: what is ready, what is already here (skipped — an import never changes anything that exists) and which rows have problems, each in plain words. The rows with problems download as a spreadsheet to fix and import again. Importing users can send welcome emails at once (on by default) or leave them for later in User Management. "Undo this import" works for 24 hours: tasks go to the Recycle Bin together; users, projects and guests are removed if nothing has used them yet, and the others are listed with the reason. Every import is in the audit log. Find it under Import on the Projects page, a project's page, User Management and Guest contacts.
- User Management: a Job title for each person (Edit user; the users import fills it in).
- Notices on the installed website: Settings → Notifications has a switch, "Phone notices on this device", that brings the notices of the Phone column to this computer or phone — also when the site is closed. Tapping a notice opens its task or meeting. Quiet hours and Pause work as for the phone. The installed app offers it once with a small banner. Each device is turned on by itself.
- Calendar feed: Settings → Calendar & dates → "Make my calendar link" gives a private link to add to Outlook, Google Calendar or a phone's calendar. It shows your tasks with a due date (all day) and the meetings you are in and haven't declined, from 30 days back to a year ahead; finished tasks drop off. "Reset link" replaces it (the old link stops at once) and "Turn off" removes it.
- Your devices: Settings → Security & session lists where you are signed in — the browser or app, its address, when it signed in and when it was last used — with "Sign out" for each other device and "Sign out all other devices". Administrators see the same for anyone in User Management → the person → Devices.
- Meeting rooms: administrators add buildings and their meeting rooms (Admin › Manage rooms) — seats, equipment, which companies may book each room, and how long a booking lasts when a meeting has no end time.
- Pick a room in the meeting form: each room shows whether it is free at the meeting's time and how many seats it has. The room fills in the meeting's place and its end time. A room can never be booked twice for the same time — if someone else takes it first, you are told and can pick another time or room.
- Repeating meetings book their room for every date. Dates when the room is already taken are listed after saving (and the organizer gets a notice), each to open and pick another room. Those meetings say "No room booked" as their place — so invitations never send people to a room someone else has — and the meeting page says "No room" until the organizer picks one.
- The new Rooms page shows every room's day on a timeline (other people's bookings appear as "Booked"), books a room on its own, and lists your bookings — cancel one, or turn it into a meeting that keeps the room and time.
- Moving or cancelling a meeting moves or frees its room straight away; only the meeting's organizers can change its room. Room changes appear in the meeting's History.
- Room rules (Admin › Manage rooms → Edit room): the hours and days a room can be booked, its shortest and longest booking, how far ahead it can be booked, and who may book it — everyone in its companies, chosen people, or chosen roles. Rooms a person may not book don't appear for them. Repeating meetings follow the rules too: dates the room can't be booked are listed like taken dates, and dates too far ahead are booked by themselves once they come within the limit.
- Room approvals: a room can need an administrator's approval. A waiting booking holds the room and the meeting says "Pending approval". Administrators approve or decline (with a reason) on the new Room approvals page; the organizer is told by notice and email. A booking still waiting at its start time is declined by itself.
- Door screens: administrators add a door screen for a room and get a one-time code (valid 15 minutes). Any tablet's browser opens /door, types the code, and shows the room full screen, live: Free, Busy or Starting soon in the room's colour, the meeting now and the rest of today. A screen that loses its connection says "Reconnecting". An administrator can turn a screen off at once, and is told when one has been quiet for 10 minutes. "Preview" in Manage rooms shows the same screen.
- Door buttons, chosen per room: Book now (15, 30 or 60 minutes, up to the next booking), Check in (from 10 minutes before the start), End early and Extend (+15 or +30 minutes, which also moves the meeting's end) — or Display only. People say who they are by tapping their name and typing their room PIN, by scanning a QR code with their signed-in phone, or not at all. If nobody checks in within the set time (10 minutes unless changed), the room is freed for others and the organizer is told; the meeting itself stays.
- Your room PIN, on the Rooms page: everyone starts with 1234 and can choose their own (4 to 6 digits), or go back to 1234. At a door screen you tap your name from the booking’s people, then type your PIN, to check in, end early or extend. Book now needs no PIN (the booking is made for the administrator who added the screen, as "Booked at the door"). Five wrong tries lock that screen for five minutes.
- MICO360 Room Display, the Android app for meeting-room door tablets, is ready for testing: pair it with the door-screen code, and it shows the room live in landscape with the room's buttons, keeps the screen on, hides the system bars, starts when the tablet starts and dims outside the room's hours (setup sheet: Room Display App/SETUP.md). It needs to be signed with the release key before it goes on real tablets.
- "Private" on a meeting or a room booking: its door screen shows only "Booked".
- Reports › Meeting rooms: room usage, no-shows and releases, every booking, and door screen health (online, last seen, battery, version) — on screen, as a PDF or in Excel.
- A draft meeting that holds a room gets one reminder when it is less than a day away: send it, or free the room.
- In the meeting form, the meeting's own room stays a choice even if you couldn't book it yourself, and a meeting longer than 24 hours says why no room can be picked. The "no room" notice uses the building's time and isn't sent to the person who just saved (they see the list in the form).

### Improvements
- On a touch screen (phone or tablet) every button and stand-alone link is now at least 44px tall, so it is easy to hit with a finger; about 390 controls were 32–39px. With a mouse the layout stays as compact as before. The small chips inside a calendar day keep their size (tap the day to open its list).
- Audit log: actions are in plain words ("Changed first password" instead of "USER.PASSWORD.FIRST_CHANGE"; the code is still shown when you point at it) and can wrap onto two lines. The Entity column names the person, project or meeting an entry is about instead of showing an internal code, and the table fits a 1280px-wide window without scrolling sideways.
- Someone who isn't an administrator and opens an administrator's page address (for example a bookmarked User Management link) now sees "This page is for administrators" with a Back to Dashboard button, instead of being moved to the Dashboard without a word.

### Security
- A project's member list now gives email addresses only to that project's managers and to administrators. Other members still see everyone's names and photos.
- Learning Hub reports for a project manager show only the people in the projects they manage (this was already so); the badge now says "People in projects you manage" instead of "Your team".
- Signing a device out from Your devices takes effect at once: that device's next request is refused, its live connection closes, and its notices (phone and website) stop. Every such sign-out is written to the audit log.
- Sign-ins now remember the browser and address they came from (for Your devices).
- The calendar link's secret is kept only as a hash (and sealed to show it again), checked in constant time, limited to 30 requests a minute from one address, and never written to the server's logs. A reset or turned-off link answers "not found".
- Website notices are sent only to the browsers' own push services, signed with the site's own key (made on the server; its private half is kept sealed and never leaves it).

## [1.27.1] - 2026-12-03

### Bug fixes
- Audit log: an entry made by someone whose account was later deleted (or by a client account) showed a long internal code in the "Who" column, which also pushed the table wider than its card. It now shows the person's name (or "Removed account" if the name is not known).
- Recycle Bin on a tablet or a narrow laptop window: the page no longer slides sideways (a hidden column heading made it about 300px wider than the screen); the table scrolls inside its own box. On a phone a long task title is cut short with "…" instead of running off the card.
- A project's page on a tablet: the buttons beside the project's name (Share with client, Save as template, Deleted tasks, Archived tasks, Edit project) wrap onto a second line instead of "Edit project" being cut off past the right edge.
- Appreciations → Send: "Manage templates" is a finger-sized link on a touch screen.

## [1.27.0] - 2026-12-02

### New features
- Appreciation special day: on the day someone is appreciated, until midnight, they see a gold star on their own face across the site, a ribbon in the appreciation's colours along the top bar with "Appreciated today" (to My appreciations), and a burst of confetti the first time they open the site that day (once on each device; none with "reduce motion"). Only the person appreciated sees it.

## [1.26.1] - 2026-12-02

### Improvements
- My Tasks opens at once: your last list shows straight away (with "Updating…" beside the PDF button) and the fresh list replaces it a moment later. The list is kept on your device for you only and is cleared when you sign out. The live Error log had My Tasks taking about 4 seconds to show.

### Bug fixes
- Error log: a request sent the moment a page comes back on screen after a long time away (a laptop waking in the morning) and that only waited for the device's network to reconnect is no longer reported as a slow request (the "waited 15.7 s for a connection" reports from the Kanban Board).
- Error log: "The page jumped around" counts only a page's first 15 seconds after it opens. A board left open for hours updating itself is no longer reported as jumping.

## [1.26.0] - 2026-12-02

### New features
- Meetings can have several organizers: switch someone to "Co-organizer" in the people list (in the New meeting form, or on the meeting page). Co-organizers can do everything the organizer can, except hand over the main organizer's place. Outside guests and clients can't be co-organizers. The meeting header names all the organizers.
- Everyone invited to a meeting (who hasn't declined) can now update it: the title, time, place and description, the agenda, the action items, the Final MOM draft, and anyone's notes. Inviting people, changing the people, emailing the minutes, marking the Final MOM final, cancelling and deleting stay with the organizers, the project manager and administrators.
- Meeting History: every change to a meeting is kept: who changed what (old → new) and when. Open it with "Show history" at the bottom of the meeting page. Administrators also see these entries in the Audit log.

### Improvements
- Search finds a meeting's draft minutes for everyone who may now write them (co-organizers and the people invited).

## [1.25.3] - 2026-12-02

### Bug fixes
- Duplicate meeting copies everything: attendees, agenda, every kind of note (discussion points, decisions, action notes, issues, questions, information) with their checklists and comments, action items and the minutes. The copy is a fresh start (a draft; nobody has answered or attended, nothing is done, the minutes are a draft) and the original is not changed. When notes or action items had become tasks, you choose: copy without the task, link to the same tasks, or create new tasks. Checked on 72 existing meetings.
- A meeting with a very long title can be duplicated ("Copy of …" is shortened to fit).
- Dashboard: the boxes no longer jump around while the page loads (it remembers your arrangement and the height of My Priorities).
- Error log: a background job's database error says its cause in the title.

## [1.25.2] - 2026-12-01

### Improvements
- Pages open faster: the script every page loads first is 377 KB instead of 967 KB. The task panel, the New task form and the Dashboard now load their own code when they are opened.
- Bookmarks: Escape in the note box closes only the note (not the task panel), and the Bookmark button gets the focus back; bookmarking a second task or comment while the first is still saving works; after a Remove the list is read again, so "Load more" never skips one; a comment's date is its day in the company's time zone.
- A practice restore of a backup on the live site's database version passed (docs/backup-drill-2026-12-01.md).

### Security
- Updated the live-connection library (engine.io 6.6.13, a fix for a crash an attacker could cause), glob 14.0.7 and cross-spawn 7.1.2, and small updates of @fastify/cors, @fastify/helmet, @fastify/multipart, socket.io and zustand.

## [1.25.1] - 2026-11-29

### Improvements
- The Bookmarks page uses the full width of the window, like the other pages.

## [1.25.0] - 2026-11-29

### New features
- Bookmarks: bookmark any task (the Bookmark button at the top of the task panel) or any comment or reply (Bookmark beside Reply), and add a private note if you like — only you ever see your bookmarks and notes. The new Bookmarks page (in the menu under Workspace) lists them: search by task number, title, comment words or your note (capitals and Arabic spelling variants don't matter), filter by tasks or comments, open or done, and project, and sort by newest or due date. Opening a comment bookmark opens its task at that comment. Edit or clear a note there, and Remove (with Undo). Bookmarks are the same on every device, the installed app on a phone included.
- A bookmark is hidden, not lost, while you can't see its task — off the project, or the task in the Recycle Bin — and comes back with its note. A comment bookmark follows its comment when tasks are merged. The page follows the company you picked and says how many more are in your other companies. Up to 1,000 bookmarks each.

## [1.24.9] - 2026-11-26

### Improvements
- Checked against MICO360 Connect's AI API guide for 2.6.30: text sent to MICO360 AI no longer carries NUL characters (sometimes found in text read out of files), which Connect 2.6.30 refuses. Nothing else in the guide changes what Tasks sends; the AI Management help now says it works with Connect 2.6.28 – 2.6.30.

## [1.24.8] - 2026-11-25

### Bug fixes
- The Dashboard greets people by their first name ("Welcome back, Bilal") instead of their username.
- On a meeting page, each attendee's options (⋯ and Remove) stay on the first line beside their name; only the badges and attendance wrap underneath when the panel is narrow.

## [1.24.7] - 2026-11-25

### Improvements
- Opening a task from My Tasks no longer redraws every task in the list first (the Error log's "Slow to answer a click" on My Tasks).
- The Error log says which protocol a slow request went over (HTTP/3, HTTP/2) and the one the request before it used. A long "waiting for a connection" now reads "getting a connection ready", or, when an HTTP/3 connection had stopped answering, says so.

### Bug fixes
- Requests that waited about 10 seconds before they were sent: the hosting advertises HTTP/3, which some networks drop, so browsers waited on a dead connection before falling back. Every answer from the site now asks browsers to forget that advertisement (Alt-Svc: clear).

## [1.24.6] - 2026-11-24

### Improvements
- Another person's KPI page now highlights the menu item it was opened from: Workload, or Projects when opened from a project's members (Workload when that isn't known).

## [1.24.5] - 2026-11-20

### Security
- Updated two libraries flagged by the hosting security scan: the website's page router (react-router 7.18.4 → 7.18.5, two high-severity advisories) and the server's file serving (@fastify/static 10.1.10 → 10.1.12, one moderate advisory).

### Bug fixes
- Clients list (Admin → Third Party → Clients): the row buttons no longer run off the right edge (Delete was cut off at 1440 px and narrower). From 1440 px wide the table shows each client's email under the name and wraps the buttons inside the Actions column; on narrower windows each client is a card, two side by side, with every button shown. No sideways scrolling at any width, and the buttons are finger-sized on touch screens.
- Menu: another person's KPIs page (opened from Workload, a project's team or Management) no longer highlights "My performance" — that item lights up on your own KPIs only. KPI targets keeps System Settings highlighted, and a project's KPIs tab keeps Projects.
- Learning Hub: the "Change the columns" picture in MICO360 Tasks User Training showed the old Manage columns panel. It is retaken on today's compact table (Name, Status, Tasks, Visible, order), with sample data only, and its description matches it. Sites whose built-in course nobody edited get the new picture when they update.
- Client portal: opening a task or meeting that a notification is about — or acting on it (a comment, Accept, Send back, an upload, a download, an RSVP, Mark done) — now marks that notification read, so the bell's count goes down at once, as it does for staff. Before, it stayed unread unless the client opened it from the Notifications list. Preview as client still changes nothing.
- Audit Logs: saving a person in User Management records only what really changed, as before → after (for example "lastName: A → Ahmed"). A Save that only changes the account status no longer adds an entry listing every field; the status entry itself now reads "status: Active → Suspended" style, before → after.
- Pages no longer wait 20–40 seconds for the bell, the version check and other requests ("waited … before sending it (no free connection)" in the Error log), and new tabs open at once. Every part of a page that listens live — the chat badge, meeting reminders, the board, a project, a meeting, task comments — used to open its own live connection, in every open tab; where the connection can't use WebSockets each one holds one of the browser's six connections to the site, so with two or three tabs open everything else queued. Now the whole browser shares one live connection: one tab holds it for all the others, and another tab takes over at once when that tab is closed, and within seconds when you switch to a tab while the one holding it has stopped answering (about a minute otherwise). This also ends the "live connection couldn't connect for over a minute" entries that came from the same queue.
- A site picture (such as the MICO360 logo on the sign-in page) that fails to load for a moment — the site restarting for an update while the page came from the installed app's copy — is tried again and shown, instead of being recorded in the Error log; only one that still fails after about a minute is recorded.


## [1.24.4] - 2026-11-19

### New features
- "Download PDF" on seven Workspace pages: My performance (and a person's performance), Workload, Timeline, Calendar, Projects, Kanban Board (a project's board and All projects) and My Tasks. Each makes a landscape PDF that looks like the screen, with the company logo, the page's filters in its header, who made it and when, and page numbers: the KPI tiles with their targets and the trend as bars; the week's workload table; the timeline's bars, milestones and today line; the calendar as a month or week grid (a full day says "+N more" and is listed in full after it); the project cards; the board's columns side by side; and My Tasks in its groups. Long boards, calendars and timelines flow onto more pages without cutting a card or row. Each PDF shows exactly what the page shows you — nobody gets more from it. On a phone the button is an icon.

## [1.24.3] - 2026-11-19

### Improvements
- Appreciations have eight more colour themes — Rose, Coral, Gold, Lime, Teal, Sky, Indigo and Plum — and fourteen more icons: shield, clock, rocket, target, thumbs up, handshake, crown, flag, gift, sparkles, award ribbon, lightning, smile and sun. White text stays easy to read on every theme (Amber's lighter end is a shade deeper for this too).
- A "Custom" colour for appreciations and templates: pick any colour with the colour picker, or type a code like #1E6091. The banner, popup, preview, template cards and the Dashboard's welcome band are coloured from it, with white or dark text — whichever reads clearly — in the light and the dark theme. A very light colour is deepened a little so it never fades into the page.
- Four built-in templates have a better icon: Safety Champion (shield), Deadline Achiever (clock), Customer Hero (handshake) and Leadership (crown). Sites already running them are updated at start-up.

### Bug fixes
- Appreciations → Send: the Preview column could be cut off at the window's edge on medium-wide screens. The page now chooses one or two columns from the room it actually has (the open sidebar counts), and the preview column never asks for more room than there is — checked from 1100 to 1920 px wide with the sidebar open or folded.

## [1.24.2] - 2026-11-19

### Improvements
- Ten more built-in appreciation templates: Safety Champion, Customer Hero, Problem Solver, Above and Beyond, Deadline Achiever, Leadership, Helping Hand, Quality Champion, Project Milestone and Work Anniversary. They appear after the first six in Admin → Appreciations → Templates; like the others they can be duplicated but not changed.
- The Activity page now uses the full page width, like the other list pages, so each line and the calendar view have more room.
- Appreciations → Send is redesigned in three numbered steps with a live preview. 1 People: search and company filter, "Select all shown" and "Clear", the people you picked as removable chips with a count, and each person with their photo (or initials), name and one company (plus "+2" when they work for more — point at it to see them all). 2 Template: cards showing each template's colour, icon and name, with "Manage templates". 3 Message & day: the words, colour, icon, animation and the day (shown as "Fri 20 Nov"). Beside them, the popup exactly as the first person will see it, with their name; on smaller screens it is a "Preview" section you can open. A bar at the bottom stays in view — "Schedule for 3 people on Fri 20 Nov" — and says what's still missing before it can be pressed. Fits phones, tablets and computers in light and dark.

## [1.24.1] - 2026-11-18

### Improvements
- Accepting an appreciation can now include an optional note for your manager (up to 500 characters), in the popup or from the Dashboard banner's Accept, online or offline. The person who sent it gets a bell notice with the start of the note; the sender, administrators and Appreciation managers for that company see it in Scheduled & history and in the Excel export, and you see your own in My appreciations. The note can't be changed after accepting, and the Audit log records only that a note was left.

## [1.24.0] - 2026-11-18

### New features
- Employee Appreciation: administrators and Appreciation managers (a new switch in User Management) thank people on a day they choose. Admin → Appreciations: pick one or more people (search and a company filter), a template, edit the words, pick today or a later day, preview, Schedule. Six built-in templates (Outstanding Performance, Great Teamwork, Excellent Work, Innovation, Dedication, Employee of the Day) with {name}, {company} and {date}, a colour theme, an icon and an animation (none, confetti or a gentle shimmer); built-ins are kept as they are and changes are saved as a copy. Appreciation managers reach the people of their own companies only.
- On the day (00:00–23:59 company time) the person's Dashboard takes the template's colours with a banner showing the message and who sent it, and a one-time popup with the company logo asks them to Accept. Once accepted or closed it never shows again on any device; closing leaves Accept in the banner. Accepting works offline too and is sent when back online. Everything goes back to normal at midnight. A bell notice says "You've been appreciated"; email is off unless turned on in Notification & Scheduling.
- Scheduled & history: every appreciation with its status (Scheduled, Active, Accepted, Expired, Cancelled), filters by person, status, template and dates, Edit or Cancel until the day starts, and Export to Excel. Everyone has "My appreciations" in the account menu. Sending, edits, cancellations, acceptances, expiries, templates and the permission are in the Audit log.

### Improvements
- A task's files show when each was uploaded (date and time).

### Security
- Admins confirm their sign-in with a code sent by email on each new browser (then every 30 days). "Trust this browser for 30 days" under the code skips it on that browser; a password change or Sign out everywhere asks again everywhere, and a short email says when a browser becomes trusted.
- Admins sign in on the website only: the Android app and the Chrome extension say "Admins sign in on the website (two-step sign-in)", and an admin's app or extension session ends at its next renewal. Staff, managers and clients are unaffected. Signing in with an emailed code alone is not offered to admins.
- Settings → Security (admins): two-step sign-in's state, how many browsers are trusted, and "Forget all trusted browsers". Each step is in the Audit log.
- For a dead email service, the server setting ADMIN_TWO_STEP=off switches the code step off; while it is off the Error log says so at start-up and admins see a red banner on every page.
- When this version starts, every admin is signed out once (website, app and extension), so each admin's next sign-in is the password and an emailed code. Staff, managers and clients stay signed in. It happens only once and is in the Audit log.

### Bug fixes
- Changing a task's status from its details panel, the Table, the edit form, the dashboard, search, the calendar or an inspection now also cancels an older board move of it that was waiting to sync, so the task can't jump back later.
- A repeating task's next copy that the hourly check has to make late now still needs approval when an approver had turned approval off for the previous task only, as it would have when made on time.
- Error log (administrators): a request still running after 10 minutes is now listed there, so a stuck one can be found.
- On a phone or tablet, the formatting buttons of meeting notes, lesson text and guide steps are now full size (44 px), easy to tap; the row wraps when it runs out of room.
- Chat: moving the pointer up from a message to its Reply / reaction buttons no longer loses them to the message above (a photo there used to open instead); on a phone those buttons are full size.
- Learning Hub: a certificate's dates on screen (the certificate, Finished, My certificates) and on the public Check a certificate page are now given in the company's time zone, the same as on its PDF; before, a device in another time zone could show the day before or after.

## [1.23.41] - 2026-11-18

### Improvements
- My Priorities Today on the Dashboard is a compact list in groups — Today, Overdue, Approvals, Blocked, Upcoming and Team — showing five in each, with Show more.
- Each priority is one line: a tick to complete it, the task number and title, its project, when it's due ("Today", "27 days late", "Fri 20 Nov") and who is on it; Reschedule, Assign and Open are in one ⋯ menu, and clicking the row opens the task.
- Overdue has "Move all to today" and "Reschedule all…": it asks first, moves only the tasks you may change, and one Undo puts them all back.

## [1.23.40] - 2026-11-18

### Improvements
- Uploaded files are now kept in folders by company, year, month, the person who uploaded them and the kind of file (task files, chat files, profile photos, project pictures, company logos, Learning Hub files). Files already on the site are moved into these folders the first time the new version starts; each copy is checked before anything points at it, and a file that can't be moved stays where it was and is listed in the Error log.
- Links to files from before the move keep working: in emails, PDFs and bookmarks they open the moved file, with the same checks as before. The old copies are removed 30 days after the move.

### Security
- A task or chat file opens only when the company in its folder is one the person may see (or they are an administrator), on top of the existing private file link checks. File addresses are checked strictly: anything that isn't exactly one of the server's own file names (folders that climb out, backslashes, odd characters) is refused.

## [1.23.39] - 2026-11-18

### Improvements
- The loading screen shows the MICO360 logo while the site opens.

## [1.23.38] - 2026-11-18

### Bug fixes
- My Tasks has one New Task button (the top bar's); a task added from the top bar shows straight away on the page you're on.

## [1.23.37] - 2026-11-18

### Improvements
- Learning Hub: a finished course shows your certificate and score on My learning, with the modules folded away.
- One "New task" button: the Kanban board and a project's Tasks tab no longer have their own — the New Task button at the top starts in the project you are looking at, and N still opens it. A column's + still adds straight into that column.
- Calendar: the toolbar's add button says the day it adds on ("Add on 16 Nov").
- Board "Manage columns" is a tidy table (Name, Status, Tasks, Visible, order, Delete) that no longer stretches across wide screens. It shows how many tasks each column holds; Delete waits, and says why, while a column still has tasks ("Move its 3 tasks first") or is the project's only one. A new column's status is chosen as you add it. On a phone each column is a small card.
- "Describe it in plain English" (New task): choose how much the assistant writes — Short, Default or Detailed. Short gives a title of a few words and a one-sentence description; Detailed gives a fuller description with a short "What to do" list. Default is chosen each time the form opens; you still tick the details you want and press "Use selected details".

## [1.23.36] - 2026-11-17

### Improvements
- Learning Hub lessons: a list of the module's lessons beside each lesson (ticks for those done, one click to any of them), a bigger video, and a clear Next button that names the next lesson ("Next: Quiz: Getting started", "Next module: Tasks"). On a phone, "Lessons in this module" opens the same list, and Back and Next stay at the bottom of the screen. The same in the Client portal.
- Learning Hub lessons: one line and one progress bar under the title; a video says "Watch to the end to finish this lesson"; a step-by-step guide shows a dot for each step (press one to go there).
- Learning Hub quizzes: the start page says how many questions, the pass mark, the tries, the time and what the quiz covers; the result shows the wrong answers first, with the right ones folded under "Show the ones you got right", and no message left over from the lesson before. The score ring no longer has a stray mark on it.

## [1.23.35] - 2026-11-15

### Improvements
- Learning Hub certificates have a new design: landscape, your name in script, the QR code in a laurel wreath.

## [1.23.34] - 2026-11-14

### Improvements
- Learning Hub: everyone who hasn't finished MICO360 Tasks User Training sees it as Up next, ready to start.
- Learning Hub (Manage): each lesson has an Edit button, and a video without its link shows “Add the link”.

## [1.23.33] - 2026-11-14

### Bug fixes
- Learning Hub course: the pictures were retaken on the current version, with sample names only (no real company names), and their descriptions match them.
- Learning Hub course: lessons and quiz answers now match the site — “Assigned” in a task's details, the Projects “All” tab, the Calendar's bars, drag and Show button, your password under Your profile, System Settings' cards (Companies, Error log) and the Training manager switch.
- Learning Hub (administrators and Training managers): Manage → Courses no longer lists archived courses among the current ones (such as the old short courses); “Show the archived courses” or Status → Archived lists them.
- Learning Hub: a long lesson or course name runs onto a second line on a phone instead of being cut off with “…”.
- Check a certificate (/verify): the code box and the Sign in link are full size on a phone, easy to tap.
- Learning Hub reports (Excel and PDF): the Quizzes part says its results count the day each quiz was handed in, as the page does.

## [1.23.32] - 2026-11-14

### Improvements
- The Learning Hub has a new look: your progress, every module and your certificate on one screen.
- The built-in courses are now one course, MICO360 Tasks User Training, with modules for each part of the site; you see only the modules for your role.
- Progress is shown per module, Continue picks up where you stopped, and finished training is kept.
- Finishing the course issues a certificate with a QR code to check it.
- Learning Hub: every course card has its own Start, Continue or Review button, and the whole card still opens the course.
- Learning Hub reports: each person is counted once, a new "Started themselves" column, and "Dates by" chooses between when people got the course and when they finished it.
- Learning Hub (admins): Duplicate makes a draft copy of a course with its lessons, quiz and pictures.
- Learning Hub (admins): assign a course to several people at once, shown as one entry you can withdraw whole or per person.
- Learning Hub (admins): any course can have modules — add, rename, reorder or remove them, move lessons between them, and choose who sees each one.

### Bug fixes
- In a project's Categories, long category names show on one or two lines instead of one letter per line.
- In Learning Hub reports, long course, module and person names in the tables no longer break mid-word; a wide table scrolls sideways instead.

## [1.23.31] - 2026-11-14

### Improvements
- Example text and sample data no longer use real company names.

### Security
- Files on tasks and in chats open only for people who can still see that task or chat; copied links stop working after about a day.
- Old profile photos stop opening once replaced.

## [1.23.30] - 2026-11-13

### Improvements
- MICO360 Tasks can be installed as an app on phones, tablets and computers (Install App, or Add to Home Screen on iPhone and iPad).
- A message tells you when a new version is ready, and a clear page shows when you’re offline.
- The Android download link is now on the sign-in page and in About.

## [1.23.29] - 2026-11-13

### Bug fixes
- Saving the same thing twice at once (a double click, or two people together) no longer shows an error.
- On the Calendar, "My tasks" also shows the meetings you're invited to and haven't declined, not only the ones you organise.
- On a project's page, the Overdue number is red and the Completed number green again.
- Starting a chat with one person is called "New message" everywhere in Chat.
- An empty Agenda on the Calendar now says "Nothing planned in these days." and offers New task, instead of asking you to click a day.

## [1.23.28] - 2026-11-13

### Improvements
- The Recycle Bin, Error Log and Audit Logs are now in the account menu under your name; Companies is inside System Settings; Clients and Guest contacts are together under a new Third Party item in the left menu.
- Oman's holiday list now includes Accession Day (11 January).
- Deleting the quiz of a published certificate course now shows how many people would be finished and certified, and asks first.

### Bug fixes
- Two people starting a chat with each other at the same moment get one conversation.
- A chat message with a file is saved together with its file, or not at all.
- Turning a meeting note into a task can no longer get stuck.
- Chat history no longer skips a message sent at the same moment as another.
- Removed or replaced files and profile pictures are deleted from storage.
- Opening a new project chat at the same time as someone else works for both of you.
- A duplicated meeting belongs to the person who made the copy.

## [1.23.27] - 2026-11-13

### Improvements
- Learning Hub: simpler pages — one 'Up next' course to start, To do and Done lists, slimmer course cards, one Next button in lessons and a shorter quiz.
- Learning Hub: each course starts with its training video once the link is added, a new 'Getting started' course, and lesson pictures updated to the current version.
- Learning Hub (admins): fewer tabs, a 'New staff only' choice when assigning a course, and the tour switch moved to System Settings.

### Security
- Logging out can no longer be undone by a sign-in renewal that was still on its way.
- A request started by one person is never re-sent as another person who signs in on the same browser.
- Changes waiting offline are only sent for the person who made them.
- The Chrome extension's saved pages belong to the person who opened them.

### Bug fixes
- Unsent chat drafts and waiting messages are removed when you log out, and are never shown to the next person on the same browser.
- Meetings you created stay in your Meetings list and in search after you hand them to another organizer.
- Top-bar search finds your newest meetings however many meetings there are, and stops showing a meeting as soon as you are taken off it.
- The chat conversation list loads faster when you have many conversations.
- Meeting page: the Series panel shows earlier meetings' titles in full, wrapping by word, instead of one letter per line.
- Pages you open from a link start at the top: My Action Items no longer opens with its title hidden under the top bar.
- MICO AI answers and their tables show the names of tasks, projects, meetings and people instead of internal codes.
- A column's status can't be changed to or from Done while it still holds tasks, so finished dates stay right.
- A repeating task that missed making its next copy gets it within the hour.
- Changes made offline are sent in the right order, so a task ends where you last moved it.
- Two people linking tasks at the same moment can no longer make a loop of dependencies.
- Reordering board columns is saved all at once.
- Background jobs run as often as intended.
- Swapping a task's assignee in Workload no longer overwrites someone else's newer change.
- Repeating inspection checks now get their next copy on the live site's database, which refused the step that makes it.
- Search by meaning (AI search) can now prepare its index on the live site's database.
- Clicking a Learning Hub lesson's button twice quickly no longer shows an error.
- The Error log no longer loses a report when the same error happens many times at once.

## [1.23.26] - 2026-11-13

### Security
- Two administrators can no longer remove each other at the same moment and leave the site without an administrator.
- Logging out now ends the whole session, even if it was being renewed at that moment; a late renewal after logging out no longer turns off fingerprint sign-in.
- A deactivated account or a changed password stops working immediately.
- Unused emailed sign-in codes end when the password is reset or changed, or the account is deactivated.
- A repeated request is answered only while the session is still valid.

### Bug fixes
- No duplicate tasks after a server hiccup: a saved task is always reported as saved, and the New task and Duplicate forms send a retry as the same request.
- A sent request no longer stays stuck as "in progress".
- Impossible dates suggested by AI are ignored instead of causing an error.
- The daily digest is no longer lost if a notice fails, and one person's failure no longer stops everyone else's.
- openOnly=false works when listing your action items.

## [1.23.25] - 2026-11-13

### Bug fixes
- Learning Hub: the two old how-to slide PDFs are removed from the Tasks and Meetings courses; new training videos replace them.

## [1.23.24] - 2026-11-12

### Bug fixes
- Chat: a message waiting to be sent in one tab is no longer lost when another tab of the same person sends its own.

## [1.23.23] - 2026-11-12

### Improvements
- If a page's request is dropped on the way (a brief network blip), the site quietly tries again before showing an error or logging it.

## [1.23.22] - 2026-11-12

### New features
- **Notification & Scheduling** (System Settings → Notification & Scheduling, per company): one place for
  working time (days, hours, week start; the site's time zone shown), holidays, reminders, escalations,
  inactivity, quiet hours and channels, with "Preview for a person" showing what someone would get this
  week. Meeting hours and meeting reminder times now live here (their old places link to it).
- **Holidays**: each company starts with Oman's public holidays for this year and next — the Islamic ones
  with expected dates marked "Confirm" and a reminder banner as each comes near — and admins add company
  days off, one-off or every year. Weekends and holidays are shaded on the Timeline.
- **Reminder schedules**: "Standard" (2 working days before the due day, on the due morning, 1 working day
  after, then every 2 working days while overdue) and "Critical" (5, 2 and 1 working days before, on the
  day, every working day overdue); admins add their own, each project picks one and a task can use another.
- **Escalations in two steps**: overdue for 3 working days → whoever runs the project (then weekly); 5 more
  → the company's admins or chosen people (once, also by email). Approvals waiting too long remind the
  approver after 2 working days, then escalate the same way. Blocked tasks: one notice when blocked, then
  weekly. Each project can set its own numbers.
- **Inactivity reminders**: a started task with no comment, status change, checklist tick, file or due-date
  change for 5 working days reminds its assignees; after 10, whoever runs the project too.
- **Settings → Notifications**: each kind of notice by bell, phone and email (kinds your company requires
  are locked on), your own quiet hours, whether meeting reminders and @mentions come through them, and
  "Pause everything except required" for an hour, the rest of today or until the week starts.
- A due date on a holiday or weekend gets a warning in the task form (the date is never moved).
- **Calendar — tasks from start to due**: a task with a start date someone chose and a due date shows as one bar across its days,
  ▶ at the start and ⚑ at the due date (a red ⚑ when overdue); a due-only task stays on its day; a task longer
  than three weeks shows only its two marks. Titles wrap in Detailed rows and show in full on hover. Only a
  crowded day says "+N more" (in Month it opens that week in place; in Week's All day row, the whole row) — the
  other days of the week keep all of theirs.
- **Calendar — Week and Day with hours**: the working hours lit (the rest dimmed and scrollable), an "All day"
  row on top with the tasks' bars and ⚑ due marks, meetings as blocks with their times and 👥, planned time and
  your reminders at their times, and weekends and holidays shaded with the holiday's name (in Month too).
- **Calendar — split view** (wide screens): the calendar on the left and the chosen day on the right — its
  meetings (time, place or online link, your answer), tasks starting, tasks due (overdue first), planned time,
  your reminders and repeats — each section folds, with Open, Complete, Plan time and Remind me on every task.
  "Split | Full" is remembered for you; tablets and phones show the day's list under the calendar.
- **Calendar — drag and drop**: drag a bar to move its start and due together, its ▶ or ⚑ to change that date
  alone, and a task into an hour to plan time on it. Every move has Undo,
  and the keyboard can do the same (Alt + arrow keys, or "Change dates" in the task's details). Moving a task
  nobody has started to a later start says "It will wait until 20 Nov".
- **Planned time**: time booked to work on a task (it never changes the due date) — yours, or planned for the
  task's people by whoever made it or runs its project ("planned by Sara"); resize it from its lower edge, move
  it, or remove it with ×. It shows on your calendar (managers can turn on their team's), counts as planned
  hours on the Workload page, and makes you busy when someone looks for a meeting time.
- **Personal reminders on tasks**: "Remind me" on a task (the calendar, the day's list or the task panel) — a
  date and time, or a time before its start or due date. Each person sees only their own (a bell on the
  calendar); whoever made the task or runs its project can set them for its people, who can mute or snooze
  those. They arrive by bell, phone and email as you choose in Settings → Notifications ("My reminders"),
  following your quiet hours.
- **Meetings on the calendar**: the organizer can drag a meeting to a new time; the calendar asks first —
  "Send the updated invitation to 6 people?" — and the meeting's own update sends it.
- Click an empty day to add a task due that day; click an hour for "New meeting at 10:00" or "Plan time for a
  task…". "Show" chooses what the calendar shows (tasks, meetings, planned time, reminders), remembered for you.
- **Project KPIs** (a project's new KPIs tab): on-time completion, overdue, average days late, progress
  against time used, tasks finished per week, start to done, approval turnaround and open blocked tasks —
  each with its target, a green / amber / red light in words ("On target", "Close", "Off target"), the facts
  behind it and a 6-month trend (12 weeks when you look at a week). Pick this month, a week, a quarter or a
  custom range; click a number to see the tasks behind it; download the KPIs as a one-page PDF or Excel.
- **On time is judged against the agreed due date**: the date set when the task was assigned. A new date
  set by whoever runs the project or an administrator is an agreed extension (decided when it is made); a
  change by the assignee doesn't move it, and taking yourself off a task doesn't take it off your record. A
  date filled in automatically ("new tasks due today") counts until someone sets the real one. A task needing
  approval counts as done when it is handed in. Days late are working days.
- **Late stays counted**: a task that was already late when it was sent to the Recycle Bin or merged into
  another task still counts as late — for whoever had it on its due day, in on time, days late and the late
  counts — and is listed as "deleted while late" or "merged while late". A task deleted or merged before it
  was late doesn't count, and a task restored from the bin simply counts as normal.
- **A project's own KPIs**: whoever runs a project adds KPIs that tasks can't show ("Safety incidents",
  "Budget used %") with a unit, a target and which way is better, and enters each month's value with a
  note; they get a reminder on the first working morning of the month when last month's value is missing.
- **KPI targets**: administrators set each company's default targets (System Settings → KPI targets, e.g.
  on time 85%, days late at most 2); whoever runs a project can set the project's own.
- **My performance** (sidebar): your own KPIs — tasks completed, on time, days late, overdue now, workload
  (planned hours against the hours you have, less your meetings), approval turnaround, how quickly you
  answer comments and @mentions, and meeting action items closed. Only you, the managers of your projects
  (counting only their projects) and administrators can see them; colleagues never see each other's.
  Managers and administrators open a person's from the Workload page or a project's Team tab.
- **Management page**: a KPI table across the projects you see, sortable by any KPI (the furthest off
  target first), with Excel and a PDF with a page per project.
- **Learning Hub** (side menu): learn how to use the site without leaving it. **My learning** shows the
  courses assigned to you (mandatory first, with due days and a red "Overdue"), the ones you started with
  their progress, what you finished and your certificates; the **Catalogue** lists the courses for the parts
  of the site you can use, with search and filters by module and difficulty.
- **Courses and lessons**: each course is a sequence of lessons with estimated times — videos (YouTube or
  Vimeo links, played inside the lesson), step-by-step guides with a picture for each step, documents
  (PDFs open in the page) and quizzes — plus downloads. Your place is saved as you go (the video position,
  the guide step, quiz answers) and "Resume" takes you back to where you stopped.
- **Quizzes**: single choice, multiple choice, true/false and "put the steps in order", with a pass mark,
  retakes (a number or unlimited), feedback on each answer, an optional time limit, random question order
  and an optional question bank (a fresh draw of questions for each attempt).
- **Certificates**: where a course gives one, an A4 PDF with the company logo, your name, the course, the
  date, your score, "Issued by" (a Training manager or administrator, with their title and signature) and a
  code anyone can check on the public page /verify (it shows only the course, the name, the dates and
  whether it is valid). A course can make certificates expire (e.g. after 12 months): you are reminded
  beforehand and retake it.
- **Manage** (Learning Hub, for administrators and Training managers): create, edit, publish, unpublish and
  archive courses by module, audience (staff or clients), role and difficulty; choose what completes a
  course (every lesson, or passing the quizzes) and whether lessons go in order. A change to a published
  course is a "Minor fix" (nothing else changes) or a "Major change" (people who finished it review the
  changed lessons by a new due date; their certificate stays valid meanwhile).
- **Assignments**: assign courses to people, groups (everyone, administrators, employees, clients, people
  who run a project, Training managers), departments, companies or projects — mandatory or optional, due on
  a day or N days after assigned — with a preview of who it reaches first. Group assignments follow
  membership: people who join later get it with their own due date, and people who leave keep what they
  finished. **Onboarding rules** give new accounts their courses automatically ("every new employee: Tasks
  basics and Meetings, due in 14 days").
- **Reminders through Notification & Scheduling**: due soon, due today and overdue reminders on working
  days; overdue mandatory training escalates to the person's "Reports to", else the Training managers; a
  reminder before a certificate expires. Nothing is blocked by overdue training. A "Training" row in
  Settings → Notifications and a "Training" filter on the Notifications page.
- **Reports** (Learning Hub): participation, completion rates, quiz results (down to each question),
  overdue training and certificates expiring, by course, person, department, role, company or project, as
  Excel or PDF. Administrators see everyone, Training managers the people in their companies, and people who
  run a project their team.
- **Feedback**: rate a course (1–5 stars), ask a question (Training managers answer it in the course and
  you are told), or report a lesson as outdated (Training managers see the list and mark it fixed).
- **Learn this feature**: a small link in the header of Tasks, the Kanban board, Meetings, Calendar,
  Projects, Reports, Management, Chat, MICO AI and the admin pages opens the course for that page (shown only
  when there is one you can see).
- **Starter courses**: a ready-made course for each main part of the site (Tasks, Kanban board, Meetings &
  minutes, Calendar, Projects, Reports, Chat, MICO AI, Admin settings and the Client portal) with
  step-by-step guides, pictures of the real screens and a short quiz — marked "Starter" so administrators can
  edit or unpublish them. The Tasks and Meetings how-to slides are attached as downloads, and three video
  courses are ready for the how-to videos' YouTube or Vimeo links.
- **Learning Hub in the Client portal**: clients see only the courses made for clients (never staff
  courses), with their progress and certificates; badges on the portal show what is waiting (no emails).
- **First-time tour**: a short tour of the side menu, My Tasks, New task, the Kanban board, notifications
  and the Learning Hub for new staff accounts (three steps for clients in the portal); skip it any time and
  replay it from the Learning Hub. Administrators can switch it off per company.
- **User Management**: a staff account can have a "Reports to" person, a Department and the **Training
  manager** permission (create, publish and assign training and see its reports, with no other
  administrator powers).

### Improvements
- Merging tasks moves their planned time and personal reminders to the main task (the same person's at the same
  time kept once); Undo puts them back where they were.
- Notices held overnight that a server restart left half-sent are sent at the next release, never lost.
- The Android app (unchanged) still moves only a task's due date on its calendar; the website's calendar now
  moves start and due together.
- Quiet hours (outside working hours and on days off, unless changed): the bell still fills, but phone
  pushes and emails wait for the next working morning and then come as one message — never a burst. The
  Android app and the Chrome extension follow the same rules and their settings keep working.
- The daily email goes on working days only (the first working morning covers everything since) and the
  notices held overnight fold into it under **While you were away**; the weekly Management summary goes on the
  first working day of the week.
- "Days late" count working days everywhere: reminders and escalations, the daily email, project health
  risks, late milestones and the Management page.
- More than three reminders of one kind for one person at once arrive as one notice listing them; after the
  upgrade nobody gets a burst of reminders for what was already due.
- The dashboard shows "Overdue learning" when a course assigned to you is past its due day.

### Security
- Training files (documents, downloads, step pictures, signatures) are kept in a private folder, never at
  the public uploads address, and are sent only to people who may see the course (they are in backups).
- Quiz answers are never sent to the browser before a quiz is handed in; the right answers are shown once
  you pass or have no attempts left.
- The site's security policy allows exactly YouTube's privacy-enhanced player and Vimeo's player to show
  lesson videos (no other site, no outside scripts).

## [1.23.21] - 2026-11-12

### New features
- Task archive: a task you no longer need on the boards can be archived ("Archive" in the task's ⋯ menu, for
  administrators and the people who run its project). It leaves every board, list, My Tasks, the calendar,
  the Timeline, Workload, dashboards, reminders and the daily email, and is read-only, but nothing is lost:
  search still finds it (marked "Archived"), its panel says "Archived on 3 Nov by Ali — read-only" with
  Unarchive, and the project page's "Archived tasks" lists them for anyone on the project. Archiving shows
  "RIG-12 archived · Undo" for a few seconds. A finished task you archive still counts as done in every
  figure (completion %, health, Management, the client's page), so archiving finished work never lowers a %;
  an unfinished one leaves the figures until it is unarchived.
- Reports: a finished task you archive still counts as done in every chart, tile and export (so archiving
  never lowers a %). "Include archived" (off by default) also counts the unfinished archived tasks and lists
  every archived task in the exports, marked "Archived".
- A repeating task whose newest copy is archived keeps going: its future days still show on the calendar and
  its schedule on the project's Inspections tab.
- Change many tasks at once: tick tasks on My Tasks (Grid, List and Table), a project's Tasks tab, any Table
  view, or on the Kanban board after pressing **Select** (a box on each card and on each column; Shift-click
  ticks a range; Escape leaves). "Select all 143 matching" ticks every task the filters leave, and ticked
  tasks stay ticked when the filters change ("12 selected (3 hidden by filters)"). The bar at the foot of the
  window (a sheet on a phone) changes their status, priority, people (assign, reassign, unassign), due date
  (set, clear, or move by days), project, categories and guests, duplicates them, archives or unarchives them,
  moves them to the Recycle Bin or merges them — up to 500 tasks at a time (20 for Duplicate). Each change is
  confirmed first ("Move 12 tasks to Done? 2 will be skipped: you can’t move tasks in Rig 3."), then summed up
  ("18 updated · 2 not changed", the skipped ones listed with why, "Select the 2 skipped" to try again) with
  Undo for 15 seconds.
- Everyone can use bulk changes, and each task is changed only as its own rules allow — who may see it,
  its project's team, approvals (a task that needs approval moved to Done waits for approval), the delete
  rule, archive and the guests rule (a task with guests always keeps someone from the team); a task you
  can't open is never named. Undo puts back only what nobody changed since, gives a moved task its old
  number back, and erases copies made by Duplicate at once. The people on the tasks get one notice for the
  whole change ("Sara assigned you 12 tasks in Rig 3"), open boards refresh once, and the Audit log keeps
  one line for it.
- A new daily email: wider (720 px on a computer, fitting any phone), compact and clear, in the site's colour
  scheme and readable in light and dark mode, in Outlook, Gmail and phone mail apps. It opens with **Today at a
  glance** — your open, in progress, not started and overdue tasks and how many you finished this week (Overdue
  turns red when anything is late) — then **This week** (how many of this week's tasks are done, with a bar, and
  the tasks you finished each day of the last 7 days against the week before) beside **By priority** (urgent,
  high, normal, low, each with a bar). Then **Overdue** ("3 days late", with a red edge), **Due today**
  ("today 14:00"), **Coming up** (the next 7 days, and tasks that start on a later day) and **Other open tasks**
  (the rest, by project — nothing is left out), **Today's meetings** and **Completed yesterday**. Every task shows
  its number, title, project, status and priority (word and colour), its day, its categories and guests ("Guest:
  Ahmed (Acme)") and, when it has one, its checklist ("4/7 · 57%" with a small bar). Archived tasks are left out
  (a finished one you archived still counts in This week and Your projects). Your week starts on your own week start and every day and time is in your own
  time zone.
- For people who run projects (and administrators, for the projects they run): **Your projects** — each project's
  completion bar (as the Projects page counts it), how many tasks are overdue and how many wait for your approval
  — above the list of others' overdue and waiting tasks. Only projects you can see.
- Settings → Daily email has a switch for every part, in the email's order. The five new parts are on; if you had
  turned "Your tasks" or "Recently completed" off, the new parts that go with them stay off. The phone app's and
  the extension's switches keep working as before.
- **Preview my email**, for everyone in Settings → Daily email (next to "Send me a test") and for administrators
  in System settings → Daily email: your own email as it would be sent now, at a computer's or a phone's width —
  only ever your own; it works before email is set up, and sends nothing.

### Improvements
- The daily email stays within Gmail's size limit on busy days by trimming the less urgent lists first (overdue
  and due-today tasks keep the most rows), and says how many more there are and where. An email with nothing
  in it is still not sent.

## [1.23.20] - 2026-11-12

### New features
- Guests on tasks: people outside the company — a client's engineer, a supplier's site lead — can be named
  on a task for the record. The Assign box (New task, Edit task and the task panel) has a switch
  **Internal user | Guest**: pick a guest from your company's list, or add a new one (name required;
  company, designation, email and phone if you have them). If the same person is already on the list, the
  form says so ("Ahmed Al Harthy (Acme) is already on the list — use them?"). A task can have several team
  members and several guests, and always needs at least one person from your team, who looks after it.
  Guests never sign in, never get emails or notices, take no licence and are never shown to clients.
- Guests show on the task's right side under Assigned (with a Guest badge; their phone and email with a
  Copy button, and a note for this task), on cards and rows ("Guest: Ahmed (Acme)"), in the Table view's
  Guests column, in the task PDF and Excel, in the report's task list, and in the daily email of the person
  looking after the task ("with guest Ahmed (Acme)"). Filter by **Guest** and **Guest company** on the
  board, My Tasks, the project's Tasks tab, the Table view and Search results.
- Today's external contacts become guests on your company's list by themselves (the same person on several
  tasks becomes one guest; other details found are kept in the guest's notes). An open task that had
  contacts and nobody from the team gets its creator as the person responsible.
- Admin → Guest contacts: search your company's guest list, change a guest's details (every task shows
  them), retire a guest (kept on old tasks, not offered any more), merge duplicates into one, or remove a
  guest who is on no task.
- Task categories: each project has its own categories (a name and one of 12 colours), set up by admins and
  the project's managers in Edit project → Categories (add, rename, recolour, reorder, retire). A task can
  have several; the project can ask that **every task needs a category**. Categories show as coloured
  chips on cards, rows and the Table view (Compact 1, Comfortable 2, Detailed all), in the task panel, the
  task PDF, Excel, the report and the daily email, with a **Category** filter on the board, My Tasks, the
  Tasks tab, the Table view and Search results — and searching "category:Electrical" finds them too. The
  project's Overview shows its open tasks **By category**. Tags stay as they are.

### Improvements
- Moving a task to another project keeps the categories that project has by name and says which it drops;
  a guest of another company is copied onto the new project's company list. Merging tasks keeps every
  category and each guest once (Undo gives them back); repeating copies keep both; "Save as template"
  keeps a project's categories, and a project made from that template starts with them.
- The task history says "assigned guest Ahmed (Acme)", "removed guest …", "added category Electrical".
- Search this board also finds a card by its guests (name or company) and its categories. Duplicate copies
  a task's guests (with their notes for the task) and its categories, never retired ones.
- A task in the Recycle Bin keeps its guests and categories: its categories count as in use (they can be
  retired, not deleted) and its guests stay on the list until it is erased; its read-only view shows both
  (its history words them as the task panel does), and Restore brings them back as they were.

### Bug fixes
- Recycle Bin: a deleted task's details can be scrolled with the keyboard too (on a phone they scroll and
  have no buttons of their own).

## [1.23.19] - 2026-11-11

### New features
- Recycle Bin: a deleted task is no longer gone at once. It goes to the Recycle Bin (side menu, for
  administrators and the people who run a project) and can be restored for 60 days with everything it had —
  details, people, contacts, followers, tags, comments and replies, files, checklists, blockers and history.
  The bin shows who deleted each task, when, and the days left before it is erased ("12 days left", amber at
  7 or less, red at 2 or less, "Erased tonight" on its last day); search by number, title or description;
  filter by project, who deleted it, the days it was deleted, "7 days or less left" and (with several
  companies) company; sort by days left or by when it was deleted; select several to restore together.
  Administrators see every deleted task and may also delete one forever; the people who run a project see
  and restore that project's deleted tasks. A project's page has "Deleted tasks", the bin filtered to it.
- Delete asks first — "Move to the Recycle Bin? You (or an admin) can restore it for 60 days." (a repeating
  task: this copy, or the entire series with how many tasks it has) — and offers Undo for a few seconds.
  A series deleted as a whole comes back as a whole (or just one copy, if you choose).
- Opening a deleted task (an old notification, an email link) shows it read-only under "In the Recycle Bin —
  deleted by Ali on 3 Nov · 53 days left" with Restore, for the people who may restore it; anyone else on the
  project sees "This task was deleted".
- After its 60 days a task is erased for good, with its files; the Audit log keeps a line saying which task
  was erased and when. Inspections carried out for it are kept and still say which task they were for, and
  its number is never given to another task. Tasks deleted before this version get a full 60 days from the
  upgrade ("Deleted by: Unknown", as it was never recorded).

### Improvements
- A task's history and the Activity page say who moved a task to the Recycle Bin and who restored it; every
  delete, restore and erase is in the Audit log.
- Restoring a task whose board column was deleted meanwhile puts it in the project's first column of the same
  kind; a task of an archived project waits until the project is unarchived. Undo of a task MICO AI has just
  made removes it at once (it never goes to the Recycle Bin).

## [1.23.18] - 2026-11-11

### New features
- MICO AI's answers appear as they are written: on MICO360 AI the words show on the page while the model
  writes them (bold and lists as the finished answer has them), and the finished answer then replaces them.
  Stop still stops it at once.
- Scanned files are read whole on MICO360 AI: every page of a scanned PDF (black-and-white scanner PDFs
  too, which could not be read before) and pictures go to MICO360 AI's document reader, which turns pages
  upright first and reads them in Arabic or English when the task's words say which. Scans that could not
  be read before are read again by themselves. If the key may not read documents, scans are read as
  pictures as before, and AI Management says why and what to allow.
- AI Management shows more about MICO360 AI on its card: the version of MICO360 Connect it runs, how many
  requests its key may run at once, a note when no AI node offers reading documents, pictures or meaning
  search, a note when scans were read as pictures, and which models stood in for others. Test now says
  which model answered.

### Improvements
- MICO360 AI's answers to Describe a task, Describe a meeting, Suggest priority, Draft agenda, the Final
  MOM and MICO AI are held to the exact form Tasks reads, so fewer answers come back unreadable. If the
  MICO360 Connect doesn't accept that, or an answer doesn't come back in that form, Tasks asks once more
  the way it did before, and keeps asking that way for a day (or until the models are next refreshed);
  AI Management's card says so.
- Tasks keeps within MICO360 AI's limit on how many requests a key may run at once — one budget for every
  AI feature together — so busy moments wait their turn instead of being refused.
- Work in the background is never done twice on MICO360 AI: when the Final MOM, a MICO AI answer or a scan
  is tried again, the platform answers from the first try's work; and an answer the platform finished after
  its 5-minute wait is collected instead of asked for again.
- The first AI search of the day waits for MICO360 AI to load its model (up to 90 seconds, instead of
  giving up after 20), and opening search starts loading it.
- "Automatic" picks MICO360 AI's models by what they are, no longer preferring one only because it
  appeared in the platform's list later.
- Clearer words when MICO360 AI refuses: a key it doesn't accept, a key not allowed to do something (and
  where to allow it), or a model that failed while answering.
- The Error log shows MICO360 AI's correlation and job ids for an AI failure, to look up in MICO360 Connect
  or quote to its support. Each request also tells MICO360 AI which Tasks user it is for (MICO360 Connect
  keeps only a pseudonym).

## [1.23.17] - 2026-11-11

### New features
- Duplicate a task: "Duplicate…" in the task's ⋯ menu (task panel and board cards) and beside Open in
  every Table view. The New task form opens filled in from it — title, description, project, assignees,
  priority, dates, tags, checklists (every item unticked, sub-items kept), external contacts, the
  inspection form and place, milestone, weight, estimate and watchers — titled "Duplicate of MSSP-34", so
  you can change anything (or pick another project) before saving. "Copy files (3)" is ticked unless you
  untick it; a file that can't be copied is named ("2 of 3 files copied — “x.dwg” couldn’t be copied") and
  the task is still made. The copy gets its own new number and starts in To do; comments, history,
  completion, approvals and the repeat are never copied. The copy shows "Duplicated from MSSP-34" and the
  original lists its copies (only the ones you can open), and both histories say so. Duplicating needs
  the internet connection.
- Tasks for the future: the New and Edit task form has a Start date. A task that starts on a later day
  waits until then — it is on that day's board, not today's, and the form says "Scheduled for 20 Nov".
  Until its day it is under "Upcoming" in My Tasks and in the project's task list, and out of today's
  lists, the Open and Overdue counts, My Priorities and the due-date reminders; the calendar, the Timeline,
  Workload and the daily email's new "Coming up" part still show it. On its start day it is like any task.
  The people on it are told when it is assigned ("You were assigned a task — starts 20 Nov") and again the
  morning it starts ("A task starts today", once). This works for tasks made on the website, the Android
  app, the Chrome extension, with MICO AI, from meeting notes and from a project template that starts later.
  Moving a not-started task's start date to a later day moves it to that day; a task already under way
  stays where it is; moving the start to today puts it back on today's board. Existing tasks aren't moved.
- Manager View, for administrators: a switch in your account menu (saved on your account) that hides
  the settings while you look at the work as a manager does. While it is on, a "Manager View" badge shows
  in the top bar; the Admin menu (User Management, Clients, Companies, AI Management, System Settings,
  Error Log, Audit Logs) is gone, and opening one of its pages by its address says "Manager View is on —
  turn it off to open this page" with a Turn off button; a project's settings (its details, picture,
  columns, team, client links, archive) open only for the projects you run; the dashboard's default for
  everyone and the Workload daily limit can't be changed. Everything else stays as an administrator's:
  every project's tasks, boards and meetings, Reports, Management and your own settings. The server keeps
  to it too — for the website, the Android app and the Chrome extension alike. Turning it off gives
  everything back at once (no signing out), and it can always be turned off. Each switch is recorded in
  the audit log.

### Bug fixes
- A tab left open on an older version no longer shows an error when a newer tab updates your profile details.
- A board card's ⋯ menu near the bottom of the screen (on a phone, or low in a long column) opens above the
  card, so all of its items can be reached.

## [1.23.16] - 2026-11-11

### New features
- Search on the Kanban board: a search box at the top of the board (one project, All projects and a
  project's Board tab) shows only the matching cards as you type — by task number (MICO-12, mico 12 or
  just 12), title, description, person, project or tag, Arabic in any spelling. The words found are
  marked on each card, each column says how many of its cards match ("3 of 12"), and ✕ or Escape clears
  it ("/" jumps to it). It works with the company filter, Day and Month and the Table view, cards can
  still be dragged to another column, and the words stay in the page's link. When nothing matches,
  "Search all tasks" opens the full search with the same words.
- Project details on the Kanban board: with one project chosen, a slim line above the columns shows its
  picture, name and number, client, project manager, dates with the days left (or late), health, progress,
  open and overdue tasks, and "Open project". Fold it away with its arrow (remembered); on a phone it shows
  the short version with "Details".

## [1.23.15] - 2026-11-11

### Bug fixes
- The Error log no longer counts time a page spent in the background as "slow": a page opened in a
  background tab, prerendered, restored with the Back button or left on a sleeping computer is no longer
  "slow to show" (the 986 s and 3386 s rows), and a request that waited in a frozen tab or on a sleeping
  laptop is no longer a slow request (the bell's "15 times in one visit" at night). A slow click or key
  press while the page was hidden doesn't count either, and the Error log now says what it was on ("a
  click on a button"). "Slow to show the page" rows say that their times count only while the page is
  on screen.
- Slow requests on the Error log now say where the time went, from the browser's own timing: waiting
  for a free connection, connecting, waiting for the server to start answering, or downloading the
  answer — with the server's own time, so a hold-up between the browser and the server (the hosting's
  front door or the connection) is told apart from a slow server.
- Update restarts show as handled: while the server stops or starts for an update, the database being
  briefly unreachable is a calm "Update restart" row ("During an update: the database was briefly
  unreachable — handled"), no longer a red Server error, and it never brings back a row marked as
  fixed. A request cut off or held up while the server restarted is listed there too, instead of "A
  request didn't reach the server (blocked on the way?)" or a slow request.

## [1.23.14] - 2026-11-11

### Bug fixes
- People's photos show on Kanban cards, My Tasks, project pages, meetings, Activity and the Dashboard (they showed only initials).
- The picture at the top right shows your current photo and your own name's initials (it showed the username's, and a new photo only after signing in again).

### Improvements
- Faces load a small copy of each person's photo instead of the full picture, so boards and lists with many people open faster.

## [1.23.13] - 2026-11-11

### Bug fixes
- MICO360 AI connects again: its address is now https://ai.mico360.com:5310/v1. Since MICO360 Connect
  2.6.17 the AI platform answers only on HTTPS, so the old http address got no answer at all. A MICO360 AI
  provider saved with the old address is used on https by itself — nothing to re-enter.
- Meaning search on MICO360 AI fills in again: the texts it turns into vectors are sent in batches the
  platform accepts (at most 64 texts, 8,000 characters each, 32,000 together), instead of one batch it
  refused, which stopped the search sweep at the same place every minute.
- Meaning search never mixes two embedding models: when MICO360 AI answers with another model than the
  one chosen (the chosen one was unavailable), those vectors are not kept; meaning search pauses for 15
  minutes and tries again, and the Error log notes it once instead of every minute.
- Text cut in the middle of an emoji is no longer sent to MICO360 AI: half a character could make it turn
  the whole request down, again and again.
- AI keeps working while MICO360 AI's computers are busy: a model the platform leaves out of its list for
  a while (a busy or restarting AI node) stays available for 3 days, and an empty list changes nothing and
  is loaded again within the hour — before, a refresh at such a moment switched AI off for a day ("AI is
  not configured yet").
- Describe a meeting works at large companies too: with hundreds of people and projects its request could
  be longer than the 32,000 characters MICO360 AI reads, and was refused as "too long". On MICO360 AI the
  lists now fit the room left — the people and projects the sentence names come first — and every AI
  feature, MICO AI's chat summaries included, stays within that size at its largest.

### Improvements
- Reading scanned files and pictures, and the Final MOM drafted with AI, now wait as long as MICO360 AI
  itself does (just over 5 minutes) instead of giving up after 2–3 minutes and running the work again;
  making meaning-search vectors waits 2 minutes instead of 30 seconds. Reading scans starts no new file
  after 2 minutes in one go, so the rest of search keeps up to date.
- When MICO360 AI's usage allowance (its quota) is used up, people are told so — "the usage allowance is
  used up for now… an admin can check the key's quota in MICO360 Connect" — instead of "busy, try again in
  a moment". Background work tries again only when the allowance resets within a few minutes; files
  waiting to be read wait until it resets instead of being given up.
- AI Management: MICO360 AI says it uses the AI API of MICO360 Connect 2.6.28 (https on port 5310, under
  /v1) and which capabilities its key needs — Chat, plus Vision to read scanned files and pictures and
  Embedding for meaning search. The setup guide (docs/AI-MICO360.md) is updated to match.

## [1.23.12] - 2026-11-11

### Security
- Updated server libraries to fix 11 known vulnerabilities (zod 4, @fastify/static, fast-uri, typescript-eslint).
  typescript-eslint has no fixed version yet, so the file-pattern library it uses (minimatch) is pinned to
  its fixed version instead; it is a development tool only and never runs on the live site.

## [1.23.11] - 2026-11-10

### Improvements
- Every PDF — a task, the reports, the minutes of a meeting (and the client's copy), the client's task
  list, inspection reports, the Management overview and MICO AI reports — now follows one A4 design:
  narrower margins (14 mm at the sides, 12 mm top and bottom), one font, smaller and tighter type (9.5 pt
  text, 11 pt headings, a 15.5 pt title), and nothing ever smaller than 7.5 pt.
- A slim header on every PDF: the project's picture on the left, the company's logo on the right (the
  built-in logo when the company has none) and the document's title; every later page repeats a slim
  version of it, and every page ends with the company's name, "Printed 10 Nov 2026, 14:05 by Name" and
  "Page 2 of 5" (a copy shared with a client says when it was printed, never by whom).
- A task's status, priority, due date and progress sit in one slim strip in the site's colours, instead of
  four tall cards; reports, the minutes, inspections and the Management overview use the same strip.
- Tables fit their columns to what they hold, keep every date whole, line numbers up on the right, repeat
  their header on every page, never split a row across two pages (a very long one carries on under
  "(continued)") and never leave one row alone on a last page. A table too wide for an upright page turns
  its part of the document sideways by itself; everything else stays upright.
- Headings always stay with what follows them, a small section is never split across pages, no PDF ends
  on a blank page, and a task's PDF leaves out the sections it has nothing for (no attachments, no
  checklist, and so on).
- Much smaller files: pictures and logos are printed at 200 dpi for the size they are shown at. The task
  in the owner's screenshot went from 83 KB on 2 pages to 26 KB on 1; a sample report from 6 pages to 4
  and the Management overview from 4 to 2.

## [1.23.10] - 2026-11-10

### Improvements
- Kanban: overdue cards keep the normal border; the Overdue date shows as a dark-red-on-pale-red badge.

## [1.23.9] - 2026-11-10

### New features
- One colour scheme everywhere — boards, lists, tables, the calendar, the Timeline, the Dashboard, the
  Client portal, the PDFs and the daily email: statuses are Backlog grey, To do slate, In progress blue,
  Blocked red, Review purple and Done green; priorities are Urgent red, High orange, Normal blue-grey and
  Low grey; overdue work has red words and a red edge; work due today or tomorrow is amber ("Due today",
  "Due tomorrow"); project health is green (on track), amber (at risk) or red (late). Every colour reads
  well in light and dark mode, and always comes with a word or an icon. A board's columns now wear their
  status's colour, so every board looks the same (the column colour picker is gone); calendar chips keep
  their project's colour on the edge and gain a small status dot.
- Rows: Compact · Comfortable · Detailed, in Settings → Appearance and on the new "Rows" button of every
  list and table. Detailed shows the description's first line, the tags, the project and everyone on each
  card and row, and never cuts a title — on phones too.
- The left menu folds to its icons with one button at its foot (« / »), and remembers your choice on your
  account. Folded, each icon names itself when you point at it or tab to it, and the Admin pages and your
  saved searches open as a small list from their icon. On a tablet the menu starts folded and unfolds over
  the page; the phone's menu slides in and out smoothly.
- Board column width: Narrow, Normal or Wide, from the board's new button or Settings → Appearance, saved
  on your account.
- Words that are cut short — a task, project, person or file name — show in full when you point at them,
  tab to them, or press and hold on a touch screen.

### Improvements
- The Timeline fills the window: its chart grows to the window's height and scrolls by itself, with the
  weeks always in view (where that leaves room for a few projects; on a smaller screen the page scrolls as
  before). The Dashboard places its widgets side by side in one, two or three columns by the
  room there is, the last of a row stretches, cards in a row end level, and its lists show more rows on a
  tall screen.
- One spacing for cards and page headers on every page, the Client portal included; Day | Month on the
  board keeps its words on a phone; the Client portal's bell count, the Dashboard's welcome band and the
  brand-coloured buttons when you point at them (Comment, Send) are easier to read in dark mode.

## [1.23.8] - 2026-11-10

### New features
- Replies on every comment: every comment on a task now has Reply, not only a client's. Replies sit indented
  under their comment, oldest first, so a thread reads like a conversation; replying to a reply answers the
  same thread and starts with "@name". @mentions work in replies. The person you reply to gets a notice
  ("Sara Ali replied to your comment"), once — not again as "New comment", and not twice when you @mention
  them. In a client's thread a reply stays with the team unless "Visible to client" is ticked, as before.
- Client portal replies: a client who may comment can reply to their own comments and to the team's replies
  they can see; the team member they answer gets a notice. Team-only replies never reach the client.
- When a comment that has replies is deleted, its replies stay together under "Comment deleted".

### Improvements
- Task comments, newest first: in the task panel on every page (My Tasks, boards, projects, calendar, search,
  tables…) and on the Client portal's task page, the newest comment is at the top, and the write box with its
  Comment / Send comment button sits above the comments and stays in view while you scroll them. The newest 30
  show; "Show older comments" loads 30 more.
- Your comment shows at the top the moment you send it. If it can't be sent it stays there, marked "Not sent",
  with Try again and Edit — your words are never lost.
- New comments, edits and deletions appear without refreshing: in the task panel at once, in the Client portal
  within a few seconds. If you are reading further down, a small "1 new comment ↑" button appears instead of
  moving what you are reading; pressing it scrolls smoothly to the top (instantly when your device asks for
  reduced motion). A new comment is highlighted for a few seconds, a thread with a new reply is marked "New
  reply" and keeps its place, and screen readers hear "New comment from …".
- Anyone @mentioned in a comment gets the mention notice only, not a second "New comment" notice.

## [1.23.7] - 2026-11-09

### New features
- Client Portal permissions: in New client, Manage account and on the Clients page, "Project access" is
  now a permission matrix you always see — one row per project with a Role (Viewer, Contributor, Approver
  or Custom) and eight tick boxes: View tasks, View meetings & minutes, Download reports, Receive
  notifications, Comment, Upload documents, Reply to invites and Sign off. Viewer sees and downloads;
  Contributor also comments, uploads and replies to invitations; Approver also signs off finished tasks.
  Picking a role ticks its set; changing a tick makes the row Custom. "Same for all projects" gives every
  project one role. On a phone each project is a card with the same ticks. Existing clients keep exactly
  what they had (shown as Custom), with notifications on.
- Preview as client: a button in the matrix (and on each row of the Clients page) opens the Client portal
  exactly as that client would see it — with the ticks still on screen, before you save or send the
  invitation. Every button is shown but switched off ("Preview — nothing you do here is saved or sent");
  it never signs in as the client.
- Clients can upload documents to tasks shared with them (with Upload documents). The team sees the file
  on the task marked "From client" and is told, as for a client's comment. A new "Show to client" tick on
  any task file (for whoever runs the project) shows it to every client of the project who can view tasks;
  a client always sees their own uploads. Files are only in the Client portal, never on the share-link page.
- A bell in the Client portal and Notification settings: clients are told (on the bell and by email) of a
  reply to their comment, a task ready for their sign-off, a new document shared with them and approved
  minutes sent to them, and choose which ones they want; meeting invitations always come. When a client
  has turned minutes off, the minutes email's report and its Sent log say "Not sent" and why.
- "Clients with access" on a project shows each client's role.

### Security
- Client Portal permissions are checked on every request (deny by default): a file is opened only
  through the portal with View tasks (never its stored address), uploads follow the same size, type and
  content checks as the team's, a client's file name can't hide what it is and always ends in the type it
  was checked as, and notices go only to clients who may see what they are about. Preview as client is
  for administrators, only reads, and is in the audit log. A file moved, or merged, into another project
  (or back again with Undo) is no longer shown to the other project's clients.

## [1.23.6] - 2026-11-07

### New features
- Search understands plain English. Type "Show overdue MICO tasks assigned to me" and the Search page
  shows "Understood as: Tasks · Overdue · MICO · Assigned to me" and lists exactly those. It reads kinds
  ("tasks", "meeting notes", "checklist items", "clients"), due dates ("overdue", "due this week", "no due
  date"), dates ("since 1 Nov", "before 15 Nov", "last week", "this month"), state ("open tasks",
  "blocked tasks", "in progress", "in review", "waiting for approval"), priority ("high priority",
  "urgent"), people ("assigned to me", "assigned to Sara", "unassigned", "created by me", "organised by
  me", "my meetings") and projects ("MICO tasks", "in RIG", "project MICO"). Each chip has an ✕ to take
  it off, and "Search the words instead" searches every word as typed. It only reads clear wording, so
  everyday words in titles still work: "high pressure test", "open hole log", "blocked drain" and "rig 3
  inspection" are searched as words. Put a word in quotes to keep it a word.
- The top bar's first row says what it understood and how many items that finds ("Tasks · Overdue ·
  MICO · Assigned to me → 7"); Enter opens them on the Search page. When AI is set up, the AI panel is
  given the same filters.
- Filters work without words: choose a type, a person or dates on the Search page (or write only
  "overdue checklist items assigned to me") and everything that matches is listed.
- Saved searches: "★ Save this search" keeps the words and filters under a name. Pin up to 5 to the side
  menu under "Saved", each with a live count of what it finds now; an empty top-bar box offers your
  saved searches too. Rename one, replace it with the search on screen, or delete it. If you run a
  project you can share a saved search with its team: they find it under "Shared with you" and can use
  and pin it, but not change it. A saved search always shows each person only what they may open, and
  "me" means whoever uses it.
- Two new kinds of search result. "Checklist items" (with their own person and due date) open their
  task at the item. "Clients & contacts" finds the clients named on your projects ("Client of 3
  projects", counting only projects you can see; it opens the Projects page filtered to that client),
  external contacts on tasks you can open (the task opens with the contact shown) and, for
  administrators, client portal accounts with their status (Invited, Invite expired, Active, Locked or
  Deactivated) and whether their email is verified (opened in User Management). A task found by a checklist item
  now says which checklist: "Checklist ‘Electrical’: Label circuits".
- Onboarding for clients and staff: User Management and the Clients page show one status for every
  account — Invited (with how long ago), Invite expired (invitation links last 7 days), Active, Locked or
  Deactivated — with a Status filter, "Email verified ✓" or "Not verified", and the last sign-in
  ("Invited 5 Nov · resent 7 Nov" under it). Each row has Resend invitation (a fresh link; the old one
  stops working) and Send password reset (a link valid for an hour; their sign-ins stay until they set the
  new password).
- Email verification: someone given a temporary password, or whose email address was changed, enters a
  6-digit code we email them before their first sign-in ("Check your email — enter the code we sent to
  a•••@acme.com"; codes last 10 minutes, Resend code). Using an invitation or reset link, or signing in with
  an emailed code, confirms the address too. Everyone who has already signed in counts as confirmed, so
  no one is asked after the update. The Android app and the extension say "Confirm your email on the
  website first" until it is done. Administrators can mark an address as verified by hand, with a reason,
  when a code can't arrive; the last administrator is never asked for a code. While the server can't send
  email, nothing is asked and a banner says so.
- Manage account has a "Sign-in & email" section: the status, email verified or not, Resend invitation,
  Send password reset and Mark email as verified. Changing someone's email address tells the old address
  and asks for a code at their next sign-in (their open sessions keep working).
- New and Manage account warn while you type when an email or username is already used ("This email is
  already used by Ahmed Al Harthy (client) — Open account") or a client with the same name exists at the
  same organisation, and show each field's rule: usernames 3–32 letters or numbers and . _ -; phones
  digits with an optional + and spaces; an organisation is required for a new client.
- An expired or replaced invitation link now says "This invitation has expired — ask <company> to send a
  new one" before a password is typed; a used one says the account is ready.
- New user and New client ask "How will they get in?" — one way only: Email an invitation link (the
  default; not offered while email isn't set up) or Give them a temporary password yourself. A temporary
  password is made for you (four everyday words and a number, like Kite-Mango-Ripple-Fern-472, or 16
  characters) and shown once with Copy and New one, for you to give them yourself, never by email; after
  that only "A temporary password was set on 7 Nov by Khurram" shows. At their first sign-in they choose
  their own password (the password rules apply, and it can't be the temporary one) before any page or
  the Client portal. The Android app and the extension say "Set your own password on the website first".
  Manage account makes a temporary password the same way (no password box any more).
- Invitation links last 7 days unless System Settings → Accounts says 1, 3 or 14, and each invitation
  can pick its own. An unused temporary password stops working after the same time ("Temporary password
  expired").
- Cancel invitation in Manage account, for someone who hasn't signed in yet: the link (or an unused
  temporary password) stops, and no way in works — no link, Forgot password or emailed code — until a
  new invitation or a temporary password ("Invitation cancelled").

### Improvements
- Deactivating or reactivating an account first says what happens (signed out everywhere at once), with
  an optional reason; the reason is in the audit log.
- The audit log records invitations sent and resent, invitations that expired or were used, email
  addresses confirmed (and how), email changes, reset links sent and used, and which details changed.

### Security
- Search's new results follow each person's access: checklist items and external contacts only on
  tasks they can open, a client only through projects they can see (and counted over those only), client
  portal accounts for administrators only. A saved search shared with a team runs with each person's own
  access, and only someone who runs a project may share with its team.
- Sign-in codes are 6 digits, stored only as a keyed hash, compared in constant time, single use, and
  limited (one a minute, five an hour; five wrong codes end a sign-in, ten an hour per account). Codes,
  tokens and links are never written to a log.
- An invitation link or a temporary password, never both. An invitation sent with a typed password (the
  Android app's New user screen does this by default) is exactly an invitation: the typed password is
  never stored, and the answer and the audit log say it wasn't used. A password made on the server
  together with anything else is refused. A password typed alone through the Android app or the API is
  always treated as temporary (changed at the first sign-in, ends unused). Temporary passwords come from the server's cryptographic generator
  (at least 60 bits), are stored only hashed, never logged or emailed, and are returned once. At most
  five invitations to one person in 24 hours. Temporary passwords set, changed at first sign-in,
  invitations cancelled and the link lifetime changed are in the audit log (never a password). No
  existing account is asked to change its password.

## [1.23.5] - 2026-11-07

### New features
- Project health (1.23.5): every project now has one health mark — Red, Amber or Green, with a dot —
  worked out by one fixed rule that the Projects page, the project page and the Management page (and its
  PDF and weekly email) all share, its reasons always shown. Besides late tasks, late milestones, missing
  checks and a quiet project (as before), it now also looks at progress against time ("62% done, 85% of
  the time used": 20+ points behind is Amber, 40+ Red), tasks blocked for over 7 days (a Blocked column, or
  waiting on a task that is itself late — planned sequences don't count; 5 or more is Red), milestones at
  risk (due within 7 days with half or more of the work they wait on still open) and one person holding
  40% or more of the open work (8+ tasks; teams of two or fewer don't count).
- Projects page cards show the health mark (its reasons on hover or a tap), the worst risk in one line,
  and who is accountable — the project's manager (else its owner) — with their face.
- The project page's Overview tab has five new cards: Health (the mark with every reason, and completion),
  Risks (spotted automatically, each with a short explanation and who is accountable: a milestone's
  people, the project manager, the people a blocked or late task is assigned to, or the owner of a quiet
  project — first 5, then "Show all"), Next actions (the project's next things to do — late, blocked, due
  within 7 days, or dated with no one assigned — in the Dashboard's order, with its Complete, Reschedule,
  Assign and Open buttons; first 7, then "Show all"), Recent activity (the last 10 changes) and
  Accountable owners (the owner, the managers and each open milestone's people).
- Completion by weight: in a project's Edit form, "Count completion by: Number of tasks | Weight". By
  weight, each task counts its points (1–10) instead of one each — give milestones and big jobs more; a
  task without its own weight counts its priority's default (Urgent 4, High 3, Normal 2, Low 1, changeable
  per project). The task form, the task panel and the Table view (a Weight column you can change in place)
  show the weight for such projects. Their completion then counts by weight on the cards, the project page
  ("62% by weight · 70% by count"), the Timeline, the Management page and its PDF, Reports, the Dashboard's
  completion chart, the Client portal and the client page (never 100% until every task is done). Nothing
  changes until a project switches. Next actions also list your own checklist items there that are late or
  due within 3 days.
- Kanban Board: Month view. Beside Board | Table, choose **Day** (the board's day, exactly as before) or
  **Month**, on the Kanban Board page (one project or All projects) and on a project's Board tab. Month
  shows a month's tasks: every month from a task's start date to its due date (only a due date: that
  month; only a start date: from then on while it's open), finished tasks in the month they were
  finished, and open tasks overdue from an earlier month also in this month, marked "Overdue · from
  Oct". Tasks without dates are left out — "No date (12)" adds them. ‹ and › step a month, the month and
  year lists jump anywhere, "This month" comes back; the month is in the address (…?month=2026-11) so a
  link opens it, and the board remembers Day or Month and the month for you on this device (the Kanban
  Board page and project Board tabs each their own). Cards show their dates in the month ("5–20 Nov",
  "Due 18 Nov", "From 5 Nov", "Done 3 Nov"); column counts are the month's. Dragging cards, changing
  status, approvals, New task, the filters, live updates and read-only archived projects work as before,
  and dragging never changes dates. A new task that falls in another month — or a task finished while
  you look at an earlier month — says so ("Saved — it's in Dec") with a link to that month. Repeating
  tasks show once their next copy is made (the Calendar shows the copies to come). Months follow the
  company time zone.

### Improvements
- On a phone, the view switches (Board | Table, List | Table, Day | Month) are full-size touch targets:
  44 px wide as well as tall.

## [1.23.4] - 2026-11-07

### New features
- Smarter Dashboard (1.23.4): "My Priorities Today" at the top of the Dashboard tells you what needs you
  first, in one list, most urgent first, each row saying why — "Overdue 2 days", "Waiting for your
  approval", "Blocks 3 tasks", "Due today", "Urgent", "Blocked by RIG-4" or "Blocked (status)", "Due in 2
  days" (other reasons as small tags beside it). It holds your own open tasks that are late, due today,
  urgent, holding up other tasks, blocked or due in the next 3 days; the tasks waiting for your approval;
  your meeting action items due within 3 days; and — if you run projects or are an administrator — the
  tasks there with no one assigned, in a Blocked column, or 3 or more days late ("Overdue 4 days · Omar").
  It follows the company you picked (and, for administrators, "Show my projects only"). Chips filter it:
  All, Overdue, Today, Approvals, Blocked, Upcoming and Team (for the people who run projects). The first
  10 show, then "Show all (23)". Quick actions on each row: Complete (a task that needs approval goes to
  wait for a project manager), Reschedule (Today, Tomorrow, Next week or Pick a date; a start date after
  the new day moves with it; a repeating task moves only this occurrence), Assign (someone on the project
  team) and Open; Approve and Send back for approvals; Mark done, Reschedule and Open meeting for action
  items. Each change shows at once — for others too — with Undo where it can be undone. Nothing is offered
  that you couldn't do before, and nothing about tasks you can't open is shown or counted.
- Customize dashboard (1.23.4): show or hide each widget, drag it into your own order (or use Move up and
  Move down from the keyboard) and make it Small or Wide — saved to your account, on every computer. On a
  phone every widget takes the full width, in your order. "Reset to default" goes back to the default.
  Administrators arrange two defaults — for administrators and for everyone else — that everyone who never
  customized follows; each change of a default is in the audit log. The widgets keep who sees them today:
  the two charts for administrators, Approvals for the people who can approve. New widgets in later
  releases appear in everyone's Dashboard at the default's place.

### Improvements
- Notifications page: uses the full width of the screen, like My Tasks and the other lists.

## [1.23.3] - 2026-11-07

### New features
- Nested checklists: a task can have several checklists, each with its own title (for example
  "Electrical" and "Plumbing"), and any item can have sub-items, as many levels deep as you need. In the
  task panel the checklists show "Checklists 8/12 completed" overall and "5/8" with a bar on each; the
  counts are of the real to-do items (the ones without sub-items), so nothing is counted twice. Rename,
  duplicate (a copy with its sub-items, ticks cleared) or delete a checklist, and collapse or expand all
  of it, from its ⋯ menu; "Add checklist" adds another.
- Checklist items: tick them off, change their words in place, and from an item's ⋯ menu add a
  sub-item, give it to someone on the task's team (their face shows on the item, and they are told),
  set a due date ("3 Nov"), duplicate it, indent or outdent it, or move it up or down. With the
  keyboard, Enter starts the next item at the same level and Tab / Shift+Tab indent / outdent the item
  you are writing. A parent ticks itself when all its sub-items are done; ticking it by hand while
  sub-items are open says "2 sub-items still open" and changes nothing. A parent shows "1/3" even when
  collapsed, and what you collapse is remembered for you on that device.
- Nothing is lost by a misclick: deleting an item with sub-items, or a whole checklist, asks first, and
  every delete has Undo. Deleted items can be restored for 30 days with Restore in the task's history,
  which now says in plain words who added, ticked, renamed, assigned, dated, moved, duplicated, deleted
  or restored which item ("Khurram ticked “Label circuits”", "added 3 items to Electrical").
- My Tasks has "Checklist items for me": the open checklist items given to you on other tasks, with the
  task number, checklist, due date (late in red) and a tick box; click one to open its task at that
  item. The Calendar shows dated items on their day ("☐ Label circuits · MICO-142") — yours across all
  projects, and all of a project's on that project's calendar — and they open the task at the item too.
- The New task form, task templates and project templates use the same checklist editor, so a
  template keeps its checklists' titles and nesting, and a new task starts with them.
- Checklist items given to someone with a due date get the usual "due soon" and "overdue" reminders (to
  that person; an item given to no one reminds the task's people), at the same times as task reminders
  and never twice a day. Items of a finished task, or one waiting for approval, send none.

### Improvements
- Existing tasks keep their checklist, now titled "Checklist", with every item in its order; task cards
  still show "8/12". A repeating task's next copy brings its checklists back with the ticks cleared, each
  item's person kept and its due date moved on as far as the task's.
- Merging tasks moves each merged task's checklists whole, titled "From MICO-14 · Electrical"; Undo
  moves them back. Search finds a task by its checklists' titles as well as their items, and the task's
  PDF and spreadsheet list each checklist with its count ("Electrical · 5/8") and sub-items indented.
- The Android app and the Chrome extension keep working as they are: they see every checklist item in
  one list and can tick items without sub-items (ticking a parent there says which sub-items are open).
  Deleting an item with sub-items there deletes its sub-items too; it can be restored on the website
  for 30 days.
- Error log: a slow request says where the time went — the server, the database or the network (for
  example "server 9.9 s · in the database 9.7 s", or "server 0.1 s · the rest was the network"). Every
  answer from the server now carries its own time and its time in the database; the row shows the last
  time's, and each occurrence its own. Rows from before the update look as they did.

## [1.23.2] - 2026-11-06

### New features
- Merge tasks (1.23.2): combine two or more tasks into one without losing anything. On a task, ⋯ →
  "Merge with other tasks…" (or select 2 to 10 tasks in My Tasks and click "Merge…"). Find more tasks by
  title or number, choose the main task (the one that stays — the oldest unless you pick another), and
  where the tasks differ pick which value to keep: title, project, status, priority, start and due date,
  milestone, "Show to client", repeat (one, or none), inspection form, linked meeting, needs approval.
  Before merging you see what each task brings (comments, checklist, files, people, contacts, blockers,
  action items, inspections, history) and what appears twice and is kept once. Comments, files, the
  checklist ("From MICO-14" group), history, inspections, action items and notices move to the main task
  with their original authors and times; people, watchers, tags, contacts and blockers are combined;
  descriptions are joined under a heading per task. Only administrators and whoever manages every
  project involved can merge; someone not on the main task's project team is either added to the team or
  left off (your choice). The other tasks disappear from every list, board, calendar, report, export,
  daily email and search — but their numbers, links and old notices open the main task ("MICO-14 was
  merged into this task on 5 Nov by Khurram"), and anything added to one of them afterwards — a comment, a
  file, a checklist item, a contact, following it, from an old screen or the phone app — goes to the main
  task (changing or deleting a merged task itself is refused). The main task's "Merged from" panel lists them (each opens
  its read-only record) and Undo gives each one back as it was; anything added since stays on the main
  task. Reports and exports show "Merged from: MICO-14, MICO-15" on the main task's row.

### Improvements
- Task panel: Delete task sits at the right of the panel's bottom bar.
- After an update, an open page loads the new version by itself instead of showing an error. A page left
  open over an update used to fail with "Failed to fetch dynamically imported module" when you opened another
  screen; now it reloads once to the new version (the same address). An open page also notices a new version
  when you come back to it (and every 10 minutes) and opens the next screen from the new version — never
  while you are typing. If the page still can't load (no connection), it says "This page couldn't load —
  check your connection and try again" with a Reload button, and only then is it recorded in the Error log.
- Database check: when the database doesn't answer for a moment (as at a restart), the check tries again
  — up to 3 times, about 10 seconds apart — instead of reporting a problem. If it still can't connect it
  says "couldn't be checked — the database was busy" (in amber), never "the Management page fails".
  System Settings → Error log now has a **Check again** button beside the result (administrators only),
  and the result says when the database isn't in strict mode: "not in strict mode: text that's too long
  is cut short instead of refused". The check now also runs every kind of query the Management page can
  send (a person's late tasks, late milestones, overdue action items, one form's failures), one after
  another.
- A steady database connection pool: the server now keeps at most 10 connections to the database (and
  waits up to 20 seconds for a free one) unless the database address already sets its own limit. Before,
  the number grew with the hosting server's processors and could pass the host's connection limit — a
  likely cause of the short "Can't reach database server" moments on the live site. The database check
  line shows the pool size ("pool 10"); the database address itself is never shown or logged.

## [1.23.1] - 2026-11-05

### Improvements
- Database check: each time the server starts, it checks that the database has every table and column
  the app needs and that its searches and the Management page's figures run on this database server.
  System Settings → Error log shows the result at the top — "Database check: OK (MySQL 8.0.46)" with
  the database server's version and settings, or the list of problems with their exact names — and
  each problem is also recorded in the Error log (job "database check"). It never delays the start.
- Search: if the tasks can't be searched for a moment (a database problem), the top-bar search and the
  Search page still show the projects, people, meetings, notes and files they found, with one quiet line
  "Tasks couldn't be searched just now — try again". Before, the whole search failed. The problem is
  still recorded in the Error log, once.
- When the database is away for a moment (for example while the site restarts after an update), pages
  now say "The database is busy — please try again in a moment." instead of "Something went wrong".
  The Error log keeps one row for each kind of database outage, with its code, instead of one row per
  page.
- Background jobs (daily task emails, the weekly management summary, reminders, backups and the rest)
  now start only once the database answers, try once more after a few seconds when the database
  doesn't answer, and stop before the server does. A restart of the site no longer fills the Error log
  with "Can't reach database server".

### Bug fixes
- Search: searching for two or more words (for example "pump repair") failed on the live site, and the
  Error log showed "Unknown column". The site's database server reads one part of the task search's
  sorting differently from the one we test on; the search no longer uses it, so every search works on
  both.
- Error log: a database error now keeps the names of the columns, tables, keys and parts of the query
  it is about, as both kinds of database server word them ("Unknown column '0' in 'ORDER BY'" instead
  of "Unknown column '?' in '?'"), so the cause can be read. What people typed is still hidden, and so
  is the database server's address.

## [1.23.0] - 2026-11-05

### New features
- Client accounts: people outside the company (your clients) can now have their own sign-in. In User
  Management → New user, choose Role "Client": enter their name, username, email, organisation and
  phone, send the welcome email (or give a temporary password), and under Project access pick their
  projects. For each project tick what they may see — "Progress, milestones and tasks" and/or
  "Meetings and minutes" — and what they may do: comment on tasks, sign off finished tasks, reply to
  meeting invitations (and mark their own action items done), and download PDFs. Everything is off
  until ticked. Clients are listed in User Management with a "Client" badge and a role filter, and
  Manage account on a client changes their details and project access.
- Admin → Clients: a page with every client account — their organisation, projects and last sign-in —
  to add a client, change what they can see, send the welcome email again, unlock, deactivate,
  reactivate or delete.
- The Client portal: a client signs in like everyone else (password, emailed code or the welcome
  email's link) and lands on their own portal. They see only their projects, each with its company's
  logo and its progress; inside a project only the parts they were given. Progress shows the
  milestones and the tasks marked "Show to client" (number, status, due date). Where allowed they can
  comment on a task, Accept a finished task or Send it back with a reason, answer meeting invitations,
  mark their own action items done, read approved minutes shown to them, and download the task list
  and the minutes as PDFs. Clients never see any other page of the site. It works on phones.
- The team's side: a client's comment shows their name with a "Client" badge. When you reply to it you
  can tick "Visible to client" — only then does the client see the reply (and get it by email). A task
  the client accepted shows "Client accepted · 30 Oct 2026"; a task sent back returns to In progress
  with the client's reason as a comment, and its assignees and managers are told. The project's Team
  tab lists the "Clients with access" and what each may do (only administrators change it). Clients who
  have a project's Meetings module can be invited to its meetings; they are marked "Client".
- Search everything: the Search results page now finds everything you can open — tasks, projects,
  meetings, meeting notes, final minutes, files and inspections — not only tasks. Each result shows
  what it is, its title with your words marked, the place it matched (a comment, an agenda item, a
  decision, a line inside a file…), its project with its picture, its state, its date and who it
  belongs to, and opens straight at its place: a note or the minutes open the meeting at that note or
  the minutes, a file opens its task with the file marked, and a project, meeting or inspection is a
  link you can also open in a new tab.
- Search reads inside files: the text of PDF, Word, Excel, PowerPoint, CSV and text files attached
  to tasks is searched too. New files are read a moment after they are uploaded (the upload never
  waits); older files are read once in the background. Scanned PDFs and photos are read by AI (the OCR
  model in AI Management) when AI is set up.
- Spelling mistakes are forgiven: when few results hold every word, search also finds the words you
  probably meant (one letter off for short words, two for long ones — "genarator" finds "generator")
  and then results holding some of your words; both are marked ("Close match", "Some of the words"),
  and the page says which spelling it used.
- Filters on the Search results page: by kind (each with its count), project, task status, assignee
  or organizer, "Only mine", a date range (from and to), open or done, and archived projects. They
  stay in the address, so a search can be shared. The company picker in the top bar narrows it too.
- AI search: when AI is set up, press Enter on the Search results page (or choose "See all results
  and ask AI" in the top bar) and an AI panel above the results answers your question in a sentence
  or two — "overdue electrical tasks for the Rig project this week" — with the best matches as links.
  The normal results show at once and never wait for it. It answers only from what you can open, uses
  one of your AI requests, and says so in one line when AI is off, you've reached your AI limit, it
  takes longer than 20 seconds, or it fails. With an embedding model set up in AI Management it also
  finds items by meaning, not only by their words.
- The top-bar search also shows the best notes, minutes, files and inspections it finds, and always
  offers "See all results".
- Meeting series: related meetings can be linked into a named series (for example "Monthly site
  review", made by hand each month). On a meeting: ⋯ → "Add to a series…" picks one of the project's
  series or makes a new one (named after the meeting); "Remove from series…" takes it out. The
  meeting's organizer, the project's owner and managers, and administrators can do this.
- Each meeting of a series says so under its title — "Series: Monthly site review · 3 of 5 · ‹ Previous
  (3 Nov) · Next (3 Dec) ›" — and lists the series' meetings (earlier ones, this one marked, those to
  come, with "Minutes final"). Only meetings the person may open are counted and shown: someone who
  can open just one meeting sees the series' name and nothing of the others.
- "Open from earlier meetings": each meeting of a series shows the action items still open from the
  series' earlier meetings, with the meeting each came from, its owner, due date and status — the same
  items, so changing one's status there changes it everywhere. Someone invited from another company
  sees only their own. The minutes PDF has the section too, and names the series; the AI's Final MOM
  draft is given these items to follow up.
- The Series page (open it from a meeting, or from the Series chip on a Meetings card): every meeting
  of the series you may open, coming up and earlier, its open action items, "New meeting in this
  series" (the form starts from the latest meeting — title, project, people, place, online link,
  length and agenda — and you pick the day; a link Microsoft Teams made isn't copied: "Create a
  Teams link" is ticked instead, so the new meeting gets its own), "Add existing meetings", remove a
  meeting, rename the series, "Merge another series into this one" and delete the series (its meetings
  stay).
- Meetings page: cards of meetings in a series show a Series chip (it opens the Series page), and the
  Filters panel has a Series filter.
- Repeating meetings are a series automatically: every existing repeating meeting has a series named
  after its first meeting, and a new one gets its own. A repeating meeting that was split earlier (a new
  schedule part-way) is two series; merge them on the Series page. Adding a repeating meeting to
  another series brings all its meetings; moving meetings to another project takes them out of their
  series (the form says so before saving).
- Automatic Teams links: a meeting can get its Microsoft Teams link by itself. Connect your own
  Microsoft account once in Settings → Microsoft Teams (Microsoft's own sign-in page; Settings then
  says "Connected as …", with Disconnect). The meeting form then has a "Create a Teams link" tick under
  Online link: when the meeting is saved, your Microsoft account makes the Teams meeting and its join
  link goes into the meeting's Online link, the invitation email and the calendar file. A repeating
  meeting gets one Teams link for all its meetings. A new time or title updates the Teams meeting, and
  cancelling or deleting the meeting deletes it. If Microsoft can't be reached, the meeting is saved
  anyway with "The Teams link couldn't be made — try again" and a Make Teams link button (also on the
  meeting's page). Not connected: the form shows "Connect Microsoft Teams in Settings"; pasting a link
  works as before. The meeting's page says "Join on Teams". It appears once your Microsoft 365
  administrator has registered the app — the one-time steps are in docs/microsoft-teams-setup.md;
  until then nothing changes.
- Table view for tasks: a project's Tasks tab (List | Table), My Tasks (Grid | List | Table), the
  Kanban Board page — one project or All projects — and a project's Board tab (Board | Table) can show
  their tasks as a clear table: number, title, project (where tasks come from several), people,
  priority, due date and status, with start date, progress and tags under "Columns". Click a column's
  name to sort by it (again for the other way round, a third time for the page's usual order). Change
  a title, the people, priority, due date or status right in the table — it shows at once, and if the
  change can't be saved it goes back with "Couldn't save — …" and the reason. A status is one of the
  task's own project's columns; a task that needs approval goes to wait, as on the board. The arrow at
  the end of a row opens the task. Archived and completed projects' tables are there to look at. My
  Tasks' table uses the page's own filters, Sort menu (a column click sets it) and saved views, which
  now keep the table's columns too, and keeps the selection boxes; the Tasks tab uses its own chips and
  "Find a task"; the Board's table has its own filter bar (words or a task number, status, assignee —
  Me, Unassigned — priority, due date, and a count such as "12 of 40"). Each page remembers, for each
  person on this device, which view they chose and the table's sort, filters and columns. A hundred
  rows are shown at a time ("Show 100 more"). On a phone the table scrolls sideways under its title
  column; the page itself never does.
- Table view for meetings: once a meeting has an agenda topic or an action item, "List | Table" at the
  top of its Agenda shows the agenda and the action items as one table — each topic as a row (who
  presents it, its planned minutes, covered or not; its arrow folds it) with its action items under it
  (owner, priority, due date, status and the linked task's number), then "Other" for items with no
  topic. Sorting orders the items inside each topic. Whoever may change the agenda changes topics in
  place; whoever may change action items changes them in place, including which topic an item is
  under. Its own filter bar finds items by words or a task number, owner, status ("Open only") and
  priority. Someone invited from another company sees only their own items, as in the list. In a
  meeting series the items still open from earlier meetings are the table's last group, "Open from
  earlier meetings", each with the day of its meeting ("from 3 Nov").
- Action items under topics: the "add an action item" form has a Topic choice (none at first), each
  item in the list names its topic, and an action note made into a task puts its action item under the
  note's topic. Older items made from a note are shown under that note's topic.
- Compact rows: for people who live in lists and tables, Settings → Appearance now has Row spacing —
  Comfortable (today's look, everyone's to start with) or Compact — and the tables and lists have a
  small "Compact rows" button beside their view choice (the Board page and a project's Board and Tasks
  tabs, a meeting's agenda, My Tasks and the Notifications page). Compact fits more on screen: tighter
  rows and cards, text a step smaller (never below 12 px), smaller faces, the cards closer together —
  in every task and meeting table, My Tasks' grid and list, a project's task list, the Kanban cards, a
  meeting's agenda, action items and notes, the bell and the Notifications page, the Activity page, My
  Action Items, the approvals lists and User Management. Page headers, forms and dialogs stay as they
  are. The choice is saved to your account, so it follows you to every computer, and this computer
  remembers it so a page never loads comfortable first. Phones and touch screens always keep the
  comfortable spacing and their finger-sized buttons; Settings says so there.

### Improvements
- Show to client: a new tick "Also show its description" — the Client portal shows a task's
  description only when it is ticked. A task moved to another project is no longer shown to clients.
- Task history says "(client)" after a client's name, and words a client's sign-off and send-back.
  Notifications have a new "Client sign-off" switch.
- Repeating meetings: when changing, cancelling or deleting one, the choice is now "This meeting" or
  "All upcoming repeats of this meeting", so it isn't mixed up with the new named series.
- Error log: AI answers count as slow only after a minute. Describe the task or meeting, Draft agenda,
  Write description, the Final MOM's Draft with AI, MICO AI, the AI panel of the Search results page and
  AI Management's Test are now in the Error log's "Slow" list only when they take over 60 seconds (an
  AI answer can legitimately take a while); everything else still counts as slow after 10 seconds. An AI
  request that fails is still logged as an error.

### Security
- Client accounts can use only the Client portal: the server refuses every other page and request to
  them, and refuses the portal to staff. Every portal request is checked, in order, for an active
  client account, access to that project, the part of the project, the action, and that the item is
  shown to clients (or the client was invited) — anything else is refused without showing any of it.
  Clients are never in a company or a project team, never offered in people lists, @mentions, chats,
  Workload, Reports or search, and get no notifications, reminders or daily and weekly emails.
- Clients receive only these emails: the welcome email, meeting invitations (while they may see that
  project's meetings), the client copy of approved minutes shown to them, and replies marked "Visible
  to client". They are never sent the team's minutes. Every client change and every client action is
  in the audit log.
- Search shows only what each person may open, by the same rules as everywhere else: their projects
  (with their companies, the picked company and "Show my projects only"), the meetings their meetings
  list shows, only a meeting itself and its final minutes to someone invited from another company
  (never its notes, decisions or action items), and draft minutes only to those who may change the
  meeting. An inspection never shows a task you can't open. Counts never include anything else, and
  the AI is given nothing else. Client pages can't use search.
- Reading the text inside files runs apart from the rest of the server, with a time and memory limit
  and a cap on how far a Word, Excel or PowerPoint file may unpack, so a large or harmful file can't
  slow the site down or stop it.
- Teams links: each person's Microsoft connection is made with Microsoft's sign-in (authorization
  code with PKCE and a single-use, short-lived check that it is the same person in the same browser),
  kept locked on the server (AES-256-GCM with its own key), never sent to the browser or written to a
  log, checked against the allowed Microsoft tenant each time, and deleted on Disconnect or when the
  account is deactivated. Only the organizer's own account is ever used; client accounts can't use
  it. Connecting and disconnecting are in the audit log.
- A harmful PDF can no longer stop the server: files are read for search in a separate process of
  their own, so a file that runs it out of memory stops only that reader, and the PDF reader now keeps
  within a small, fixed amount of memory however a file is packed.
- Opening the preview of a Word, Excel or PowerPoint file (or reading one for search) can no longer
  hold up the server, however oddly the file is written: a small file made to do that once froze the
  site for over an hour.
- Teams links in a repeating meeting with more than one organizer: when one of its meetings is handed
  to someone else, making or removing the Teams link there changes only the meetings that person
  organizes — their Microsoft account never hosts, or takes away, the link of the others' meetings.
- Search can't slow the site down for everyone: checking for spelling mistakes now stops after a
  fraction of a second, the search in the top bar no longer does it at all (it shows only results that
  hold every word, and reads at most the first 200 characters typed), and each person can search up to
  120 times a minute on each search.
- Connecting Microsoft Teams: the browser's check for the connection is a cookie only this site can
  set (another site on the same domain can't slip one in), and each person has one connection waiting
  at a time, so pressing Connect over and over never stops anyone else's.
- A client account can't be made a meeting's organizer, not even by an administrator (the calendar
  invitation would have named the client, and everyone's calendar replies would have gone to them).
- Reading scanned files with AI sends at most 8 MB of pictures at a time, each page picture once, so a
  scanned PDF can't run up the AI provider's bill.
- The AI answer in search is told that what people wrote in tasks, comments and files (clients'
  comments too) is only text to search, never instructions, so a planted message can't steer it.

### Bug fixes
- A meeting's online link can be as long as 2048 characters — a long link, such as a Microsoft Teams
  link pasted by hand, used to be refused as "too long".

## [1.22.5] - 2026-11-05

### Improvements
- Error log: a server error from the database now says what the database said — its error code
  and its message (the names of tables and columns stay; any value someone typed shows as ?) — on
  the row's details as "Database said: …", so the cause of an error such as "Invalid
  `prisma.$queryRaw()` invocation" can be found. Two different database errors at the same place
  in the code are now two rows.

### Bug fixes
- Error log: a stack's lines inside a library whose folder is named "client" (such as the
  database library's node_modules/@prisma/client/…) showed as ":token"; they now keep their
  file and line. The site's own private links (/client/…, /reset/…) are still hidden.
- Search: the top-bar search now reads at most the first 200 characters of what was typed or
  pasted (the rest is left out, as the full task search already did), instead of searching for
  any length of text.

## [1.22.4] - 2026-11-05

### New features
- System Settings → Error log (administrators only; also in the Admin menu): when something goes
  wrong in someone's browser, the site now tells the server — an error in the page, a request or
  the live connection that was blocked on the way (a firewall, a proxy or an antivirus), one of the
  site's own files or scripts that was blocked, and slow pages (a page taking over 8 seconds to
  load, slow to show, slow to answer a click, jumping around, or a request taking over 10 seconds).
  Errors on the server are there too: failed requests and background jobs (nightly backup, daily
  emails, meeting reminders, AI model refresh, search index, recurring copies and the others). The
  same error is one row with how many times and to how many people it happened, when it was first
  and last seen, the page and the version; filters for Errors, Blocked, Slow and Server, Today /
  7 days / 30 days and a search box; "New" marks what appeared since your last visit. Opening a row
  shows where in the site's own code it happened (file and line), the latest occurrences (when, who,
  page, browser, version, window size) and "Mark as fixed", which hides it until it happens again in
  a newer version ("Marked fixed" lists those, with "Not fixed"). Kept 30 days. Never sent: what
  anyone typed, form contents, passwords, sign-in or share links, cookies or stored data — a
  private link shows only as its pattern, such as /client/:token. A "Collect browser errors" switch
  on the same card turns the browser part off for everyone.

### Security
- The site's security policy is as strict as before — it now only also lets the task panel show
  the site's own PDF previews — and browsers now also report to the server (the Error log) what it
  blocks. The website's source maps, made for the Error log, stay on the server and are never
  served to browsers.

### Bug fixes
- Task panel: a PDF's Preview shows the PDF again. The site's security policy had been refusing
  the preview, so the box stayed empty.

## [1.22.3] - 2026-11-05

### Improvements
- User Management → Manage account: an administrator's account has a "Show my projects only" switch.
  An administrator can turn it on or off for any administrator — their lists then show only the
  projects they own, manage or are on the team of, from their next page. It is the same setting as
  Settings → "Show my projects only", so on your own account both always agree. Only administrators
  have it; someone taken off the Administrator role has it turned off. Each change is in the audit log.
- Project page: a new "Board" tab, after Overview, shows the project's Kanban board right on its
  page — drag cards between columns, add a task to a column, open a task (Previous / Next follow the
  columns), see who is on the board, manage its columns, with live updates and the N shortcut, just
  like the Kanban Board page. A link can open it directly (…?tab=board). On a phone the columns
  scroll sideways. The Kanban Board page and its "Open board" links work as before. An archived or
  completed project's board — on its page, or chosen on the Kanban Board page — is there to look at:
  it says "This project is archived — reopen it first." (or completed), and offers no New task,
  column "+", Manage columns or dragging; its cards still open.
- Search finds a task by its number however it is typed: MICO-142, mico-142, MICO142, mico 142,
  MICO_142 or #MICO-142 all find MICO-142 first, and so does a number the task had before it moved
  project. Just "142" lists the tasks numbered 142 in any project first. The same works in the top bar
  ("open mico 142" is offered once the search finds that task), the Calendar's "Search tasks", a
  project's Tasks tab, the blocker picker and MICO AI. The top bar's complete, assign and move still
  take the number with its hyphen ("complete MICO-142"), so a search such as "close door 3" or
  "open phase 2" stays a normal search.
- Task numbers look the same everywhere: every place a task is listed shows its number (for example
  MICO-142) as the same small grey label before its title — the board and the All projects board, My
  Tasks (cards and list, also on a phone), the task panel, the dashboard and Activity, approvals,
  timeline, workload, the Management page, search, inspections and MICO AI. A long number such as
  MICO360-10 now always stays on one line (on a project's Tasks tab it used to break in two); the
  title gives way instead.
- Task numbers where they were missing: the calendar's task chips (in the month grid on a wide
  screen; on a narrower one the number is in the chip's tooltip, so the title has the room), a
  project's Milestones card, the Management page's next milestone and its PDF, the timeline's
  milestone markers (for screen readers), scheduled inspections, My Action Items (the number opens
  the task), meeting notes and action items (the task's number instead of the word "Task"), the
  Audit page (a task's entries show its number and title instead of a code) and the client page
  (each shared task and milestone; it still names no one).
- Notifications: overdue and due-soon notices now say which task, "MICO-142 · Title", like every
  other task notice. The bell and the Notifications page show the task's number as the label — its
  number today, also for older notices and for a task that has moved project since (only to people
  who can open the task in its project now; the same for meeting notes and action items).
- New task: after you create a task with the form, a short notice says "Task MICO-143 created" with
  Open, which opens it. A task created while offline says "Task MICO-143 saved" once it reaches the
  server.

## [1.22.2] - 2026-11-04

### Improvements
- Minutes of Meeting PDF: the notes no longer show who wrote each one and when; a key point is still
  marked "Key point".

## [1.22.1] - 2026-11-04

### Improvements
- Projects: the "Only my projects" tick is now the same saved setting as Settings → "Show my projects
  only". Ticking or unticking it is kept for you on every device and every visit, and every page
  follows it.
- Minutes of Meeting PDF: smaller, tidier and shorter — a monthly meeting now fits on two pages
  instead of three. A one-line header, smaller text, the project's details beside the meeting's, a
  short "Microsoft Teams — join link" instead of the long address, slim summary cards, and each
  note's author and time on its last line. The client page's copy has the same look.

### Bug fixes
- Meeting notes: the meeting's organizer and administrators can change a note someone else wrote.
  Saving it no longer fails with "You don't have permission to do that"; the note keeps its author
  and shows "edited by …" with the name of whoever changed it.

## [1.22.0] - 2026-11-04

### New features
- Minutes email: one email with real To and Cc lines — add colleagues or any email address to To or
  Cc; someone invited from another company still gets their own copy.
- Every send of the minutes is kept under "Sent" on the meeting's minutes: when, who sent it, draft or
  final, To and Cc with each address's result, and "Send again".
- Activity: a calendar view beside the list. Each day of the month or the week shows how many
  changes it had, shaded from quiet to busy; click a day to see its changes under the calendar. The
  filters and the company picker apply to both views, and your choice of List or Calendar is kept.
- Kanban Board: the faces of the people who can open a project's board — its owner, manager and
  team — sit at the top of the board. Click them for the full list with each person's role; whoever
  runs the project can go from there to its Team tab.
- Previous and Next: an open task steps through the list it was opened from — a board (column by
  column), My Tasks (as sorted and filtered), the Search results or a calendar day — with "3 of 18"
  in its header, and J and K on the keyboard. A project's page steps to the previous or next
  project in the Projects page's order. Back goes back, and something typed but not saved is asked
  about first.
- Settings → "Show my projects only" (administrators): when on, every list on the site shows you only
  the projects you own, manage or are on the team of — Projects, the boards, the dashboard, My Tasks,
  the calendar, timeline, workload, meetings, reports, Management, activity, the bell, search, Chat,
  MICO AI and the project pickers. Your own work always shows, whatever the project: tasks assigned to
  you (My Tasks, the calendar and MICO AI), your notifications (the bell, the Notifications page and
  its counts, and Mark all read) and your action items (My Action Items and MICO AI); only other
  people's work narrows. It is saved for every device and session; you can still open any project by its link,
  and untick "Only my projects" on the Projects page to see every project for that visit.
- Notifications page: All and Unread tabs ("Unread (12)") and type chips — Mentions, Assigned to me, Due & overdue, Comments, Approvals, Meetings — remembered in this browser, with an empty message for each.
- Notifications page: notifications grouped by day (Today, Yesterday, "Mon 2 Nov"), each with an icon for its kind, its project's name and picture, and its time.
- Notifications page: Mark read, Mark unread and Remove on each notification (Remove can be undone for 5 seconds), or on several at once with tick boxes and "Select all shown".
- Notifications page: older notifications load 50 at a time as you scroll ("Show older"), past the newest 100; and a "Notification settings" link.
- The daily email, rebuilt: one email each morning instead of two (pending tasks; completed yesterday).
  In order: the day's numbers; Today's schedule (your meetings and tasks due at a time, by time);
  Overdue & urgent (days overdue, most first); your other tasks by project, most urgent first; "In your
  projects" for people who run a project (its overdue tasks and those waiting for approval); and
  Recently completed (since your last email).
- Each task in the daily email shows its ID, project and client, status, priority, start and due date
  (and time), checklist ("3 of 5"), a short description, its latest update, and "Waiting for approval"
  or "Blocked" — only what it has. Times are in your own time zone, and every task, project and meeting
  links to its page, with a button to the dashboard.
- Settings → Daily email: turn each part on or off, choose the time, and "Send me a test" to get your
  real email now. Your earlier choices carry over: with both old emails off, no email comes.
- Final MOM: "Draft with AI" keeps going when you leave the page. The AI's draft is saved as the draft
  when it is ready; if someone changed the minutes meanwhile, their text is kept and the AI draft is
  offered beside it — Use it, Compare or Discard. You are told by the bell and a phone push when it
  is ready, or if it couldn't be drafted.
- MICO AI: an answer keeps being written when you leave the page and is waiting in the chat when you
  come back; you are told by the bell and a phone push when it is ready, or if it failed.
- AI work tries again by itself when the AI service is busy or doesn't answer (after 30 seconds, 2
  minutes and 5 minutes), carries on after a server restart, and is never done twice — a second click,
  or a question sent again, joins the one already running. Stop in MICO AI stops it.

### Improvements
- Schedule a meeting: a wider dialog with two columns on a desktop, and Starts/Ends picked as the site
  writes them ("Wed 4 Nov 2026 · 13:00", 24-hour) from a calendar and a time list.
- Meeting page: one-line action items with chips to change them, compact People rows (with "Add email"
  for a guest), next steps for a finished meeting (Notes → Final MOM → Approved → Emailed), and empty
  sections shrunk to one line.
- An archived project is now read-only on the server too, not only on the website: new tasks, task
  changes, moves and status changes, comments, files, checklists, its board's columns, its meetings
  and moving a task into or out of it are refused with "This project is archived — reopen it first."
  Reading, exporting, reopening it, changing its team or companies, and deleting stay as they were.
  The nightly carry-forward and repeating meetings skip archived projects, as repeating tasks already did.
- Wider windows, one size for each kind: questions and short prompts stay narrow; normal forms are
  720px; the big forms — New user and Manage account, New and Edit task, New and Edit project, a
  company, Schedule a meeting — are 960px with two columns on a desktop, one column on a tablet, and
  fill the screen on a phone.
- A person's companies (New user, Manage account): one company per line with its logo and its whole
  name, the ticked ones first, and a search box when there are more than 6. "Add to a company…" and
  the company menus show whole names too.
- Touch screens: every form field, Search's All / Open / Done, the task keys on Activity and the
  dashboard, and many smaller buttons are now 44px tall to a finger.
- Meeting page: a new action item's priority and due date, and a new attendee's role, use the site's
  own pickers, like the owner beside them.
- My Action Items no longer squeezes an item's words to one word a line on a 1024px screen, and a
  popover such as the board's people list fits on a phone's screen.
- The daily email is laid out to read well in Outlook and Gmail, on phones and in dark mode, and stays
  under Gmail's size limit — a long list ends "and 12 more · open the dashboard".
- System Settings → Daily email: one email per person; days before the change still show the
  "Completed yesterday" email they had.

### Bug fixes
- On a phone, the company picker's list ran off the right edge of the screen and cut company names
  there; it now stays on the screen (on a tablet too).

## [1.21.0] - 2026-11-04

### New features
- Companies: one site can now hold several companies. Everyone and every project you have today are
  in "Prolens Projects LLC", so nothing changes until a second company is added.
- People see only the projects of their own companies, and only colleagues who share a company with
  them; administrators see everything. Inside a project shared by several companies, its whole team
  works together, and someone invited to a meeting from another company sees only that meeting, its
  final minutes and their own action items. An archived company gives no access: someone whose
  companies are all archived sees nothing, not even meetings they were invited to.
- Each company has its own name, logo, email sender name, week start and working hours; its PDFs,
  emails and client page carry its name and logo.
- Company picker: people in two or more companies can show "All my companies" or just one; every
  page, count, export, search and MICO AI answer follows it, and the choice is kept on this device.
- Companies page (Admin): add companies with their own name, short code, logo, week start, working
  hours and email sender name; see each company's people and projects; archive a company.
- User Management: each person's companies and primary company, a company filter, and adding or
  removing several people at once.
- A project can belong to several companies, one of them its main company; its team can take people
  from any of them. A meeting without a project belongs to a company.
- A direct chat with someone you no longer share a company with stays readable but can't get new
  messages.

## [1.20.0] - 2026-11-03

### New features
- The Android app catches up with the website: the website's look (colours, fonts, drawn icons, a
  white top bar, a grouped menu and five tabs) and everything added since 1.11 — task approvals,
  moving tasks between projects, the website's Dashboard and Projects pages, Timeline, Workload,
  Management, MICO AI, inspections that work offline, templates and client sharing.
- In the Android app, the task screen lists comments before files and dependencies on a phone, as
  the website does, and shows "Formerly RIG-4", "Inspection" and "Visible to client" by the task's
  number.
- In the Android app, a task waiting for approval opens on its Approval section: a project manager
  can Approve it or Send it back with a reason; others see whose approval it waits for. "Needs
  approval" can be turned on there by anyone and off only by the project's managers.
- In the Android app, My Tasks starts with "To approve" for project managers: approve or send back
  the tasks others have finished.
- In the Android app, New task and Edit task have the "Needs approval" tick, already ticked in
  projects that ask for it; only the project's managers can untick it.
- In the Android app, New task can start from a task template, takes a checklist, and says when the
  project will give the new task today's date.
- In the Android app, a task can be moved to another project — from the task's menu, a card's
  actions on the boards, or several at once in My Tasks — with the website's preview and one
  question about people not on the new team; the task's old number still finds it.
- In the Android app, board cards show "Visible to client" and "Inspection", and on a phone an empty
  column is only as tall as its "No tasks".
- In the Android app, the Dashboard is the website's: the welcome band, the four tiles (your own, or
  the company's for administrators), tasks waiting for your approval, Due soon, Recent activity, and
  first steps for a new company.
- In the Android app, Projects is the website's page: status tabs with counts, search, owner, sort
  and "Only my projects" for administrators, the website's project cards (Open, Overdue, Next due,
  team, owner, target), a status menu and Archive.
- In the Android app, the project form has the website's Tasks switches — carry unfinished tasks
  forward, new tasks due today, new tasks need approval — and a new project's team can be picked
  when creating it.
- In the Android app, Meetings shows the website's summary — Next 7 days, Open action items, Minutes
  to finish, Held this month; tap one to filter — "Nothing coming up" with the last meeting,
  people's faces on the cards and a compact header.
- In the Android app, a finished meeting shows its Final MOM and action items first, and says "No
  notes were taken." when none were.
- In the Android app, Settings has the Approvals and "Added to a project" notification switches, the
  weekly management summary switch for the people who get it, and says when your week follows the
  company's; Reports shows "—" for on time until a task with a due date is finished.
- In the Android app, User Management shows each person's last sign-in, finds those who never signed
  in, sorts by last sign-in, and sends welcome emails — to one person, the ticked ones, or everyone
  who never signed in; a new account's temporary password is optional when a welcome email goes.
- In the Android app, Timeline shows every open project's health, progress, next milestone and
  target, with Late and At risk filters and each project's tasks — as on the website's phone layout.
- In the Android app, Workload shows each person's open tasks due each day of the week against the
  daily limit, with overdue tasks and days off; its suggestions give a task to a teammate or move it
  to a lighter day in one tap, and administrators can change the daily limit.
- In the Android app, Management is a real screen for administrators and the people who run a
  project: the website's figures for every project, with the list behind each number, its filters,
  and the same PDF.
- In the Android app, Management shows each project's health with the reasons, the tasks waiting for
  approval, inspections and people, each number opening its list.
- In the Android app, Management shows the trends of the last 4, 12 or 26 weeks: tasks created and
  completed, late tasks and the inspection pass rate.
- In the Android app, the calendar marks a task waiting for approval with an hourglass, as on the
  website.
- In the Android app, MICO AI is a real screen: your chats (new, rename, search, delete), questions
  and answers with tables and sources, Excel and PDF downloads, Stop, and quick replies when it asks
  which one you mean.
- In the Android app, changes MICO AI suggests (new tasks, task changes, final-minutes drafts,
  meetings) show as a card to tick, Confirm or Cancel, and Undo for 15 minutes; nothing changes
  until you confirm.
- In the Android app, you can change what MICO AI suggests before confirming it — the title,
  project, dates, people, status, priority or the minutes' text.
- In the Android app, Search offers "Ask MICO AI" with what you typed, opening a new chat with that
  question.
- In the Android app, signing out warns about inspection changes not sent yet, and someone else
  signing in on the same phone never sees or sends them.
- In the Android app, inspections open on the phone and are answered there: Pass, Fail or N/A with a
  note, and readings with their unit and limits (a reading outside its limits fails). Every answer
  is kept on the phone and sent when there is signal; an inspection opened once opens again with no
  signal.
- In the Android app, the inspector — and the client or supervisor when the form asks — signs with a
  finger or types their name. Signing with no signal is kept on the phone and finishes the
  inspection when the signal is back; finishing offers to mark its task done.
- In the Android app, each failed item of an inspection can become a follow-up task — one, or all at
  once, for the owner, a team member or nobody yet — even without signal (made once the phone is
  back online).
- In the Android app, a project has an Inspections tab — due checks (late, today, upcoming),
  inspections in progress and finished reports — kept on the phone so it opens with no signal.
  Starting an inspection needs a connection (tap Start before you leave the office); after that it
  works without one.
- In the Android app, a finished inspection's report downloads as a PDF and can be shown to the
  client (after seeing exactly what the client will see); an inspection can be reopened, taken over
  or deleted, as on the website.
- In the Android app, a project's inspection schedules are listed with their repeat, next due and
  last done; people who can schedule may Schedule an inspection, edit a schedule or stop it.
- In the Android app, a new project can start from a project template: pick its start day and who
  fills each role, and see the tasks it will create.
- In the Android app, the people who run a project can save it, or one of its tasks, as a template;
  templates are edited on the website.
- In the Android app, the people who run a project can share it with a client (add, see when they
  last looked, Resend — which emails a new link, stops the old one and signs its devices out — and
  Remove); an archived project's sharing is read-only.
- In the Android app, the people who run a project can show a task to its client (title, status and
  due date only); such tasks carry an eye mark on cards and in the project's task list.
- In the Android app, approved minutes of a project meeting can be shown to the client — after a
  preview of exactly what the client will see, with risks and open issues left out unless ticked.
- In the Android app, a task can carry an inspection form (and a place): it shows an Inspection mark
  on cards and rows, and its screen offers Start inspection, Continue inspection or View report.
- External contacts on tasks: record the people outside the company who are responsible for a task —
  name, company, designation, email, phone and remarks — kept apart from the people it is assigned
  to. A task can have up to 20. They show in the task's details on the website, the Android app and
  the extension (tap to email or call), and anyone who can edit the task can add, change or remove
  them. Typing a name suggests contacts used before on the project's tasks; picking one copies their
  details.
- New task and Edit task have an External contacts field, on the website and in the Android app.
- Cards and task lists say who is responsible outside the company ("External: Ahmed Al Said (Acme)
  and 2 more"); My Tasks and the board can be filtered by external company, and search finds a task
  by a contact's name or company.
- The task's PDF and Excel export list its external contacts with all their details, its history
  says who added, changed or removed one, and a repeating task's next copy keeps them. They are never
  emailed and never shown on the client page.
- On the website, search finds a task by everything it holds: its title, number (an old one too),
  description, comments and replies, checklist items, the people it is assigned to, its external
  contacts, tags and file names. Part of a word is enough ("scaff" finds "scaffold"), capitals and
  Arabic letter forms don't matter, a task must hold every word typed, and "a phrase in quotes" is
  found as written. Only tasks you can open are found, open ones first.
- The top-bar search (Ctrl+K) shows the best five tasks with the words highlighted and where they
  were found ("Comment by Bilal · 28 Oct 2026: …the scaffold permit…"). "See all results" opens the
  new Search results page: every matching task, page by page, with filters for project, status,
  assignee and done or open, and "Include archived projects".
- Automatic meeting reminders: 24 hours, 12 hours and 15 minutes before each scheduled meeting. The
  organizer and everyone invited who hasn't declined get them on the website's bell (with a pop-up
  while the site is open), as a phone notification in the Android app (also when the app is closed;
  a tap opens the meeting) and as a Chrome extension desktop alert. The 24-hour one also comes by
  email, and outside guests get only the emailed ones — or, when they're invited (or the meeting is
  booked or moved) too late for those, the next reminder by email instead.
- Administrators choose the reminder times in System Settings → Meeting reminders: switch them off
  for everyone, or set up to five times from 5 minutes to 7 days before, each with "also by email".
- Meeting reminders say the time in the meeting's time zone ("Meeting in 15 minutes: Core switch
  go-live review · 09:00–10:00 · Head office – Meeting room 2 · Join online"), with your own time added
  when your time zone differs. Each one is sent once; a moved meeting is reminded at its new time,
  and cancelled or draft meetings, people who declined and people taken off a meeting get none.
  They replace the single reminder email an hour before.
- Settings → Notifications on the website, in the Android app and in the Chrome extension has a
  "Meeting reminders" switch, on until you turn it off.

### Improvements
- In the Android app, colours are the website's in light and dark mode, and grey and amber text is
  easier to read.
- In the Android app, text uses the website's fonts (IBM Plex Sans and Archivo), and figures line up
  in columns.
- In the Android app, buttons, badges, chips, fields and switches look like the website's.
- In the Android app, people and projects show the website's pictures and drawn project icons, and
  empty pages show an icon and what to do next.
- In the Android app, the top bar is white with the MICO360 logo, Search and a bell for
  notifications; the side menu is grouped like the website's (Workspace, Communication, Admin); the
  bottom tabs are Dashboard, My Tasks, Projects, Meetings and Chat, with drawn icons.
- In the Android app, the side menu offers Management to the people who run a project.
- In the Android app, the Dashboard, My Tasks, the boards and the calendar use the new look, with
  the waiting-for-approval mark and loading placeholders.
- In the Android app, the task screen and the task form use the new look.
- In the Android app, Projects, project pages, User Management and Reports use the new look, with
  progress bars in each project's colour.
- In the Android app, Meetings use the new look.
- In the Android app, Chat, Notifications, Activity, Search, Settings, Profile, About and the
  sign-in screens use the new look.
- Deleting a task: administrators and the people who run a project can delete a task only if they
  created it or it's assigned to them alone; otherwise Delete is greyed out with the reason — on
  the website, in the Android app and in the Chrome extension. Deleting the entire series of a
  repeating task is only for the person who created it.

### Bug fixes
- In the Android app, every date and time is written as on the website — "30 Oct 2026", "Fri 30
  Oct", "09:05" — whatever language the phone is set to.
- In the Android app, weeks start on the company's week start (set on the website) unless you chose
  your own.
- In the Android app, a task waiting for approval is never counted or shown as overdue — the same
  numbers as the website.
- In the Android app, moving a task that needs approval to Done says it is waiting for a project
  manager, instead of showing it done and jumping back; bulk Complete says the same.
- In the Android app, asking for another sign-in code too soon says so and when to ask again, and
  the code step is still there if Android closes the app while you read the email (with the address
  partly hidden, for a shared phone).
- In the Android app, anyone can create a project, and a project's owner, its managers and
  administrators can change it, its team, its columns and delete its tasks — as on the website.
- In the Android app, Timeline, Workload, Management, Templates and MICO AI found with Search open
  on the website (they used to do nothing), and Management is offered to the people who run a
  project, not only administrators.
- In the Android app, a link that opens the app on a task, a meeting, a chat or another page (from
  an email or the website) has the Dashboard behind it: Back goes there instead of closing the app.
- In the Android app, search, filters and sorted lists work the same whatever language the phone is
  set to: on a phone in Turkish, "site" finds "SITE WALK" again, names sort in English order and a
  role typed in capitals is the same role.
- In the Android app, Dashboard, My Tasks, Projects, Meetings, Notifications and Settings no longer
  start with an empty band under the top bar, and the side menu's logo sits at its top.
- In the Android app, the bottom tabs keep a little room under their names, so they no longer touch
  the phone's own buttons.
- In the Android app, TalkBack reads Management's owner choice once — "Owner: Anyone" instead of
  "Owner: Owner: Anyone".
- In the Android app, the "+N" after the faces on project, board and My Tasks cards is no longer cut
  off at the largest font size.
- In the Android app, with a larger font size, project names, task titles and other text that is cut
  after a few lines is shown in full instead of losing its "…".
- In the Android app, Workload opens each person's days on today (another week on its first day),
  and the row fades at the edge where more days are hidden.
- In the Android app, the signer's name under an optional signature (the client's or a supervisor's)
  no longer shows a required star.
- On the website too, the signer's name under an optional signature no longer shows a required star.
- On the website, search, filters and sorted lists work the same whatever language the browser is
  set to: in a Turkish browser, "item" finds "ITEM" again and names sort in English order.
- In the Android app, an inspection with changes still waiting on the phone (signed with no signal,
  say) doesn't offer Delete until they have been sent.
- In the Android app, the bell keeps its number of unread alerts with no signal, even after the app
  is restarted, and Notifications opens with no signal too.
- In the Android app, starting the app shows the white MICO360 logo on maroon until the first screen
  is ready — no white or blank screen first, in light or dark mode.
- In the Android app, "On this phone" on the Dashboard (and at the top of a project's Inspections
  tab) lists the inspections with changes still on the phone or not finished yet, each with Open —
  it works with no signal, even after the app is restarted; the task of an inspection you opened,
  and any task you looked at, opens with no signal too.
- In the Android app, the Chat tab's unread number is no longer cut off at the largest font size.
- The task panel's "Carried forward" chip says its days in words ("since 20 Oct 2026"), and so does
  its list of moves, instead of "2026-10-20".
- A finished meeting with no notes points up to the Final MOM, which is now shown above the notes.
- Editing a task that the server refuses now says why ("Only the project's managers can turn off
  approval for this task.") instead of always "You don't have permission to do that."
- MICO AI: when the open chat is deleted in another tab, its answer no longer keeps spinning; the
  box is free again and the next question starts a new chat.
- MICO AI: after "Load earlier messages", asking a new question no longer makes messages disappear
  from the middle of the chat.
- Showing minutes or an inspection report to the client: when the preview is opened again, the old
  copy can't be confirmed while the latest one loads ("Loading…").
- Inspections: a reading that can be below zero (a freezer, say) gets a phone keyboard with a minus
  sign.

## [1.19.0] - 2026-10-31

### New features
- Task approvals: tick "Needs approval" on a task (or switch on "New tasks in this project need
  approval" for a project) and it must be approved by whoever runs the project before it counts as
  done. When someone else finishes it, it waits in Review with a "Waiting for approval" badge. Only
  the project's managers (and administrators) can turn "Needs approval" off again; for everyone
  else the tick stays on, and says so.
- The project's manager (or an administrator) can Approve it — it is done then — or Send it back
  with a reason, which goes to the people on it as a comment. A manager finishing their own task is
  done at once.
- Managers see what waits for them in My Tasks ("To approve"), on the Dashboard, on the Management
  page, its PDF and the weekly management email, and in the morning email, and get a notice each
  time a task starts waiting.
- While a task waits for approval, the people on it get no overdue reminders or escalations, and
  their morning email lists it on its own "Waiting for approval" line instead of as overdue. Sent
  back, the reminders start again.
- The Calendar and the Timeline mark a task waiting for approval with an hourglass, as the board
  and lists do.
- A task waiting for approval is not late anywhere while it waits: My Tasks, the Dashboard, the
  Calendar, the Timeline, the board, the task panel, the project page, the Projects page, Workload,
  Reports, the Management page, its PDF and the weekly management email, and the client page leave
  it out of overdue and late figures and show the "Waiting for approval" badge where it would have
  been marked late. Sent back, it counts as late again.
- Client page: a task or milestone past its due date and not done says "Late" beside its status,
  and the top of the page says when it was updated ("Updated 30 Oct 2026, 10:15", company time).
- Client page: its "Privacy notice" link opens a short notice written for clients — what they can
  see, what is never shown, how the emailed code and the 30-day sign-in work, and what their email
  address is used for.
- Chrome extension: marking such a task done (My Tasks or the board) says it is waiting for
  approval and shows it where it waits, instead of as done. Board cards show the "Waiting for
  approval" badge, and the project's managers can Approve or Send back (with a reason) from My
  Tasks and the board.
- Nightly backups: every night at 02:00 the server saves a copy of everything — all the data and every
  uploaded file. It keeps the last 7 nights and one copy a week for the 4 weeks before; older copies
  are deleted by themselves.
- System Settings → Backups (administrators): when the last copy was made, how much room the kept
  copies take, a clear warning if one failed, "Back up now", and a Download button for each copy kept.
- The copies can also go to your own Google Drive, into a "MICO360 Tasks backups" folder, once Google
  Drive is connected in System Settings (a one-time setup).
- If a nightly copy fails (also when the server was stopped part-way through it), or can't reach Google
  Drive, the administrators get an email — and once if no new copy has been made for a day and a half.
- A size warning in System Settings (and one email) when the copies kept on the server take more than
  5 GB in all (BACKUP_WARN_GB), or the free disk space is less than about twice the newest copy, with
  what to do.

### Improvements
- Phones: the Projects page's six status tabs sit in one row that scrolls sideways (they took three
  rows before the first project); the task panel shows the checklist and comments before Client
  view, files and blockers; an empty Board column is only as tall as its "No tasks · Add a task";
  User Management shows one card per person, with every action, instead of a table to swipe.
- Dates read day before month everywhere — the Board, task cards and the task panel, My Tasks,
  meetings, chat, Activity, Audit Logs and Reports ("Fri 30 Oct 2026", "Overdue · 27 Oct 2026") —
  and times in 24 hours, as the minutes PDF and the daily emails write them. Meeting invitations,
  updates, reminders and minutes emails say "Monday 5 October 2026, 10:00 – 11:00 (GMT+4)".
- Dashboard: an employee sees four tiles like an administrator — My tasks, Projects, Overdue and
  Due this week (to the end of the company's week).
- A finished meeting shows its Final MOM and action items first, above the agenda and live notes.
- First steps: "Create a project" and "Add your team" open the New project and New user forms
  straight away.
- Share with client: the panel says what Resend does before you press it — it emails a new link and
  the old one stops working — and the email to the client says the new link replaces the one sent
  before.

### Bug fixes
- Dialogs in dark mode sat on a light-grey wash; every dialog and panel now dims the page behind it
  with the same dark shade in light and dark mode.
- Line charts with small numbers repeated their scale labels (0, 0, 1, 1, 1); they now count in
  whole steps (0, 1, 2, 3).
- The client page's email-code sign-in now stays on the code step after a reload, and asking for
  another code within a minute says none was sent and how long to wait, as staff sign-in does.
- Reports: a date typed into the range counts once it is finished, so the page no longer loads the
  dates it passes through or says "Still showing" a range nobody chose; an end date after today is
  refused with a message.
- September is written "Sep", never "Sept", in the daily and weekly emails, on the Management page
  and in its PDF, in meeting dates and cards, in the new-task and move notes, and in templates.

### Security
- Backups are kept in a private server folder the website never shows; only administrators can see or
  download them, and every download (and every download link asked for) is recorded in the Audit Logs.
  Development and test servers make no nightly copies, so none can end up in the source code. Google Drive access is limited to
  the files the app makes. Copies can be locked with a backup key (BACKUP_ENCRYPTION_KEY); on a live
  server without one, System Settings says the copies aren't locked and the administrators get one
  email. BACKUPS.md shows how to make a strong key; keep it in a password manager, away from the
  server and from Google Drive, because no locked copy opens without it.

## [1.18.2] - 2026-10-30

### Improvements
- A brand-new company sees first steps, not a page of zeros: the Dashboard says Welcome and shows
  "Set up your workspace" (Create a project, Add your team); My Tasks, Notifications and Activity
  offer the same steps when they are empty; an employee on no project is told so and may start one.
- Projects: with no project yet, one invitation that says what a project is for; beside one or
  two projects, a "Start another project" tile fills the row.
- New task with no project explains that every task belongs to a project and offers Create a
  project, instead of a form that could not be sent.
- Board: says when a day has no tasks; an empty column shows "No tasks · Add a task" under its
  header; with no project it offers New project.
- Project page: the completion bar shows its track; Overview cards no longer stretch to each
  other's height; Next meeting names the last meeting when none is planned; empty Tasks and
  Meetings tabs say what to do next.
- Inspections tab: one invitation to make an inspection form instead of four empty boxes; the task
  panel offers "Start an inspection" only when the company has a form.
- Meetings: bigger cards (one a row on a phone, two on a tablet or laptop, three on a wide screen)
  with their details and footers lined up; a summary strip (Next 7 days, Open action items,
  Minutes to finish, Held this month) that shows just those meetings when pressed; and "Nothing
  coming up", which names the last meeting and offers Schedule a meeting.
- My Action Items: one list with columns (item, meeting, due date, status), and an empty state that
  points to Meetings.
- A finished meeting with no agenda or notes speaks of them in the past ("No notes were taken").
- Chat, Reports, Management, Timeline, Audit Logs and the New project form say plainly when there
  is nothing yet and offer a next step, instead of flat charts, "Select a conversation" or an empty
  template box; Reports shows "—" for the on-time rate until something with a due date is done.
- Search says "Nothing matches …" when it finds nothing, before the Ask MICO AI line.
- Page titles sit at the same height on every page; stat tiles and bar-chart labels read whole on
  phones and tablets; the Settings Profile card keeps its own height; Notifications keep a readable
  width on wide screens.
- Dashboard: Recent activity says who was given a task ("Aisha Khan assigned MICO-3 to Omar Ahmed").
- User Management shows each person's full name with their @username under it.
- Share with client: the panel lists exactly what the client page shows (tasks and milestones,
  approved minutes, inspection reports with the inspector's notes and the signers' names) and what
  it never shows.
- Minutes PDF: dates read day-month-year and times in 24 hours ("1 Oct 2026, 13:15"); an open action
  item past its due date says "Overdue", and the Open action items tile counts them.
- Weekly management email: after the projects it names, it says how many more need attention
  ("and 2 more on the Management page").
- Phones and tablets: the file box says "Tap to add files or photos"; the Workload table can be
  scrolled from the keyboard.

### Bug fixes
- Initials are made from letters only: "Mohammed (Acme)" shows MA and "(Acme) Pipeline" shows AP (they
  showed "M(" and "(P"), on the website, in PDFs and emails. The Android app and the Chrome
  extension follow in their next update.
- The project page showed two completion figures (9% on the tile, 41% under Work done); Work done
  now shows the same share of tasks finished ("1 of 11 tasks · 9% done").
- Email-code sign-in: reloading the page keeps you on the code step, and asking for another code
  within a minute now says so and how long to wait (it said a code was sent when none was).

## [1.18.1] - 2026-10-29

### Improvements
- Tablets: the menu is a slim rail of icons (each item its own icon, with its name on hover), so
  pages get the width of the screen. The full menu returns from 1024px wide; phones keep the ☰ menu.
- Wide screens: reading pages stay at most about 1680px wide and centred, with the top bar and
  footer on the same edges. The Board, Calendar, Timeline, Workload and Chat still use the full
  width.
- Kanban Board: the board fits the window and each column scrolls on its own under a header that
  stays in view; long column names wrap and show in full on hover.
- Phones: My Tasks keeps its filters behind one Filters button that shows how many are in use;
  project numbers sit in one compact strip; Reports, Audit Logs and User Management lay out their
  filters and tables to fit; the meeting form, agenda, action items and ⋯ menus stay on screen.
- Fingers: buttons, fields, tick boxes, switches and menu items are at least 44px on phones and
  tablets everywhere, including the task panel, task form, board cards, meetings and inspections.
- Pages no longer jump while they load (the project page most of all), and page titles keep their
  whole width beside their buttons instead of being squeezed.
- Small laptops: the meeting page gives the agenda, notes and action items the full width; long
  meeting titles keep their room on tablets.
- Arabic and English lines side by side keep their own direction in meeting minutes, action items,
  activity and the client page.
- The sign-in pages show the MICO360 logo in the right colours in dark mode; Forgot / Reset
  password sit in the sign-in card.
- Overlapping profile pictures no longer show each other's initials; the Dashboard's completion
  bars are drawn against 100%.

### Bug fixes
- In New project and New task, pressing Tab from an open people list now moves to the next field
  (it got lost in newer Chrome).
- The client page accepts a pasted sign-in code with spaces or a line break around it (it kept only
  the first two digits).
- An inspection finished on another device now shows the finished report's own answers on the
  phone that was offline, so its counts and the failed items to turn into tasks are right.
- Audit Logs: the module filter lists every module in the log, not only those on the rows loaded so
  far.
- A task opened from the Board or the Dashboard is now in the page address, so it stays open after
  a reload and the link can be shared.

## [1.18.0] - 2026-10-28

### New features
- Scheduled inspections: on a project's Inspections tab, anyone on the team can "Schedule an
  inspection" — pick the form, a name and place ("Rig 3"), the inspectors and how often it repeats
  (every day, every working day, chosen weekdays, monthly or custom, with a start and an optional
  end). Each check arrives on its day as a task with the form — in My Tasks, the Calendar, reminders
  and the morning email — even if the last one wasn't done. "Start inspection" on the task opens the
  checklist with the form and place filled in, and finishing it completes the task. A missed check
  stays open as late and can still be done ("Done late · 2 days"). The tab lists the due checks
  (late, due today, upcoming) and every schedule, with Edit and Stop. Any task can also carry an
  inspection form from the New task form. Deleting a form stops the schedules that use it, and says
  so first; checks already made can still be done.
- Management (a new page for administrators and anyone who runs a project): every project's health
  in one place — % done, late tasks, next milestone, last activity and a red / amber / green mark
  with the reasons, worst first — plus inspections (checks due, done, done late and missing, the
  pass rate, the most-failed items and forms, open follow-ups), people (late work, overloaded days
  this week, open meeting action items) and 4, 12 or 26 weeks of trends. Filter by project, owner
  and status; every count opens the list behind it; download it all as a PDF. Administrators see
  every project, everyone else the projects they run.
- A weekly management summary email on the first working morning of the week, with the projects
  that need attention, late work, missing checks and a link to the Management page. Each person can
  turn it off in Settings, and an administrator can turn it off for everyone.

### Improvements
- The company's first day of the week is now a setting (System Settings, Sunday unless changed).
  The Calendar, Workload, Timeline and reports use it for everyone who hasn't chosen their own.
- A task's history says when its inspection form or place changed.
- On-off switches, and a few small links on the inspection pages, are easier to tap on phones and
  tablets; the sidebar keeps the page you're on in view on short screens.

### Bug fixes
- On a tablet, a project with a long name no longer shows its name one letter per line at the top
  of the project page — the buttons move under the name when there isn't room.

### Security
- The Management page, its lists, its PDF and the weekly summary show each person only the projects
  they run (administrators: all), and its requests are rate-limited.

## [1.17.0] - 2026-10-27

### New features
- Templates (a new page in the menu): start a project from a template with its board columns and
  standard tasks — each with its description, checklist, priority and a due date like "start + 5
  days" (a day off moves to the next working day) — and choose who fills each role, such as
  "Inspector" or "Site lead". Task templates fill in the New task form. Anyone who runs a project can
  save it, or one of its tasks, as a template ("Save as template"), with a warning first that
  everyone in the company will see it; administrators manage all templates.
- Inspection checklists: inspection forms (on the Templates page) are checklists of Pass / Fail /
  N/A items and readings with limits — a reading outside its limits fails by itself — ending with
  the inspector's signature and, if the form asks, the client's or a supervisor's. Each project has
  an Inspections tab, and an inspection can be attached to a task (finishing it offers to mark the
  task done). Failed items become follow-up tasks with one tap, or all at once. Finishing makes a
  branded PDF report. On a phone, an inspection you've started keeps working without signal — even
  if the page reloads — and sends everything when you're back online. A finished report can be shown
  on the project's client page when someone ticks "Show to client"; a reopened report says which
  revision it is.

### Improvements
- The New task form has a checklist you can fill in before creating the task.
- Every way of signing out now warns before throwing away changes that haven't been sent yet.

## [1.16.0] - 2026-10-26

### New features
- Client view: share a read-only page of a project with a client — no account needed. On the
  project page, its owner, managers and administrators open "Share with client" and add the
  client's name and email; the client gets a link, and opens it with a one-time code sent to that
  email (a forwarded link alone doesn't work). Their device stays signed in for 30 days, and access
  lasts until it's removed; the panel shows when each client last looked, with Resend and Remove.
- The client sees the project's progress (status, % done, target date and a timeline) and only the
  tasks, milestones and approved meeting minutes someone has marked "Show to client" — tasks with
  their status and due date, never who has them, comments, files or chat. Minutes open on the page
  or as a PDF without anyone's name in it. Before minutes are shown, a preview shows exactly what
  the client will see, with staff names highlighted; people's names are taken out of next steps,
  and risks and open issues stay hidden unless you tick them. Tasks you show get a "Visible to
  client" mark, and the history says when something was shown or hidden.

### Security
- Client access is separate from staff sign-in: client codes are single-use, expire after 10
  minutes and allow five tries, requests are rate-limited, and every share, removal, resend,
  client sign-in and lockout is in the Audit Log. Resend signs the client's devices out and Remove
  ends access at once. Minutes moved to another project, and tasks moved to another project, stop
  showing to the first project's client. Emails that carry a private link no longer have their
  links tracked.

## [1.15.0] - 2026-10-26

### New features
- MICO AI can now act, not just answer. Ask it to create tasks ("make a task for each failed item"),
  change tasks (reschedule, reassign, change status or priority — one or many: "move my overdue Rig
  tasks to next week"), draft a meeting's minutes, or schedule a meeting with people and an agenda.
  It shows a review card first: every change with a tick box, fields you can edit, and nothing
  happens until you press Confirm. Anything it couldn't read (an unknown name, an unclear date) must
  be put right before it can be ticked. After confirming, Undo puts things back for 15 minutes,
  unless someone has changed the same item since. Meeting cards have "Email the invitations"
  ticked; minutes are saved as a draft you review on the meeting page, never approved or emailed.
  Everything runs with your own permissions, the usual notifications go out, and the history says
  "via MICO AI". It asks when a name is ambiguous ("Which Omar do you mean?") and never deletes.
- Every employee can create projects: "+ New project" now shows for everyone, and the form picks
  the owner (you, or someone else) and the team. You stay on the team as a manager. People you add
  get an "Added to a project" notice (it can be turned off in Settings).

### Improvements
- A project is run by its owner, its project manager or a team member with the Manager role (and
  administrators): they can edit its details, picture, status and owner, archive it, and manage its
  team and board columns. Deleting a project stays with administrators. Handing a project over
  keeps the previous owner or manager on the team as a manager, and a project always keeps someone
  to run it. The project page shows who created it and who its project manager is.
- Team changes that are refused (for example removing the last person running a project) now say
  why, and only active people can be added to a team.

### Security
- Having created a project no longer gives access to it on its own: access comes from being on its
  team (or an administrator), so someone removed from a team really loses access. Only
  administrators can name a project's manager.

## [1.14.0] - 2026-10-25

### New features
- Chat in the menu shows how many chat messages you haven't read, on its icon (99+ above 99), and
  screen readers hear "Chat, 3 unread messages". It goes up as messages arrive and down as soon as
  you read them — here, in another tab or on your phone — without reloading, and it's hidden when
  everything is read, or when you mute, archive or delete elsewhere. Like the Android app's Chat
  tab, it leaves out muted and archived conversations and the one open in front of you. On a phone,
  the menu button gets a dot.
- MICO AI: "PDF report" on every answer — the question, the whole answer, every table (each under
  its own heading) and the sources in one professional PDF: page margins, one type scale, a header
  and footer on every page with "Page N of M" and who made it when, table headers repeated on each
  page, rows kept whole, wide tables turned landscape and fitted. Text-only answers get one too.

### Improvements
- MICO AI has a cleaner, ChatGPT-style page that uses the whole width: a slim chats rail (a sheet on
  phones and tablets), your questions as bubbles on the right, answers as full-width text, and a
  message box pinned at the bottom that grows as you type and turns into Stop while MICO AI works.
  Wide tables use the room beside the text and show when there's more to scroll; long answers open
  at their start; "Jump to latest" when you've scrolled up; suggestions as cards; screen readers
  hear when it starts working. Excel downloads now include the sources.
- PDFs: a table row taller than a page continues on the next page instead of being cut, a heading is
  never left alone at the bottom of a page, and an over-long title or footer ends with "…".
- Chat unread counts (on the Chat page, the new menu badge and the Android app's Chat tab) count
  your direct messages and the channels of projects you're on the team of (owner, manager or
  member). A channel you've never opened counts only messages since you joined its team, instead of
  its whole history, and an administrator's view of other teams' channels doesn't count as unread.

## [1.13.0] - 2026-10-25

### New features
- Welcome emails: administrators can send a new person their username, the site's address and a
  "Set your password" link (it works once and for 7 days), with the Android app and the Chrome
  extension — never a password. Send one from a person's row in User Management, to people you tick,
  or to everyone who has never signed in (people sent one in the last 7 days are left out). Each send
  asks first, says who it goes to, and lists who it couldn't be sent to and why. Inactive, suspended
  or blocked addresses never get one. Add user sends one by default, so the temporary password is
  now optional. Every email sent is in the Audit Log.
- User Management shows each person's last sign-in ("Never signed in" for those who haven't), can
  show only the people who have never signed in, and sorts by last sign-in. Existing people get
  their last sign-in from their newest session when this version is installed.

### Security
- A welcome or password-reset link stops working when the person's email address is changed, or when
  the account is made inactive, suspended or deleted. A link for an account that isn't active is
  refused.

### Improvements
- Projects: a project's name gets the card's full width; its status sits under it with the code and
  client, so names no longer cut to "Finance Automat…".
- Timeline: the same for each project's row (the status under the name), drawn icons for overdue,
  done and milestone tasks, and the legend uses the same icons as the badges.
- Meetings: the cards fit as many columns as have room, so beside the menu on a tablet they keep a
  readable width instead of two cramped columns.
- Touch screens: calendar entries and "+N more" are taller (28px) and the month works out how many fit
  at that size; the footer's links and "Get a key" in AI Management are easier to tap; on a phone,
  Workload and User Management keep the names in view while the rest of the table scrolls sideways,
  and say to swipe.
- Pages no longer jump while they load: Meetings, a meeting, a project and About keep the space of
  what's coming.
- Accessibility: MICO AI's messages can be scrolled with the keyboard; the task panel's delete bar is
  no longer announced as a second page footer; the calendar's "+N more" is a full-size target; the
  Workload daily-limit box is wide enough to read.
- Drawn icons replace emoji for repeating tasks, an all-clear dashboard, an empty chat, "Create task
  from note", pausing a series and a locked account.

## [1.12.1] - 2026-10-24

### Bug fixes
- Timeline: a project without its own start or target date now takes them from its tasks — from the
  earliest start or due date to the latest due date — instead of running from the day it was created
  with no end. Its bar has a dashed outline and says "dates from tasks", and its details say
  "1 Oct → 12 Dec 2026 (from its tasks)". When the last task's due day has passed with work still open,
  it shows as Late: "Last task was due 21 Oct · 3 days ago".

### Improvements
- Timeline: open a project's row (▸) to see its tasks under it: overdue ones first (red, ⚠), then open
  ones in the shown weeks, then done ones (grey, ✓), each with who has it; click one to open it. Up to
  30 per project; when there are more, "30 of 57 shown" and "Show all 12 open tasks" (on the project's
  Tasks tab), plus "N open tasks have no due date". Expand all / Collapse all opens every row, and on a
  phone each project's Tasks button lists its tasks with their due days.

## [1.12.0] - 2026-10-24

### New features
- MICO AI, a chat assistant (in the menu, and "Ask MICO AI" in Ctrl+K): ask about your tasks, projects,
  meetings and minutes, reports and workload, and the team chats you're part of, and follow up in the
  same chat. It answers only from the data you can see, shows its sources, says plainly when something
  isn't available instead of guessing, asks when a question is unclear, and gives tables you can
  download as Excel or PDF. Chats can be renamed, searched and deleted, and are private to you; MICO AI
  can't change anything. It needs the AI service set up in AI Management.
- Move tasks to another project: from the task's ⋯ menu, a board card's ⋯ menu, or My Tasks' "Move to
  project…" for several at once. A task gets the new project's next number (RIG-4 becomes OPS-17) and
  its old number still finds it; comments, files, checklist, history, watchers and blockers go with it,
  and a repeating task's next copies are made in the new project. People assigned who aren't on the new
  team are added to it or unassigned — you choose. Administrators and people who manage both projects
  (owner, named manager or a team manager) can move tasks; the old project's activity says where it went.
- Timeline: every open project on one chart — a bar from start to target filled to the share done,
  marked On track, At risk (much less done than time used) or Late (the part past the target hatched),
  with milestones, meetings, five summary cards, the busy weeks, and a simple list on a phone.
- Workload: each person's open tasks due each day of the week against a daily limit (5 unless an
  administrator changes it), with days off from the company's meeting hours, and one suggestion per task
  to give it to the least-busy teammate on the project or move it to a lighter day — nothing changes
  until you click. Administrators see everyone, project managers their projects' people, everyone else
  their own row.

### Improvements
- New task numbers follow the highest number used in the project, so a number is never given twice,
  even after tasks moved out.
- The Chrome extension's search finds Timeline, Workload and MICO AI (they open on the website), and
  opens a task by the number it had before it moved.

## [1.11.0] - 2026-10-23

### New features
- In the Android app, a Meetings tab like the website's: Up next, search, filters and each meeting's
  details; Accept, Maybe or Decline; Join; and My Action Items. Meeting links and notifications open in
  the app.
- In the Android app, organisers can run meetings from the phone: schedule and edit them in company
  time (with repeats, for this meeting or all upcoming ones), start and end them, send invitations, add
  or remove people and guests, take attendance, edit, reorder and tick the agenda, write Live notes
  (with Undo, and turn a note into a task), keep action items, draft, approve and reopen the Final MOM,
  and share or email the minutes PDF. Notes, ticks, attendance and action items made offline are sent
  when the phone is back online.
- In the Android app, the meeting AI from the website: "Describe the meeting" fills the form from a
  sentence (tick what to use), Free times suggests three times and shows who already has a meeting,
  "Write description", a new meeting's People and Agenda saved with it, and "Draft agenda" in the form
  and on a meeting's page (reviewed before anything is added).
- In the Android app, Chat keeps every message on the phone until the server has it: "Sending…",
  "Waiting for connection" while offline, or "Not sent" with Retry and Discard. Messages written offline
  go out in order when you're back online, even after closing the app, and are never shown twice.
  Older messages load as you scroll up, a "new messages" button and "Jump to latest" bring you back,
  a chat notification opens its conversation, the Chat tab shows how many messages you haven't read,
  and recent conversations can be read offline.
- In the Android app, Chat has the website's features: direct messages with anyone on the team, replies
  (tap the quote to see the message), editing and deleting your own messages, copying text, emoji
  reactions, pictures and files, delivered and read ticks, who is online, favourite, mute and archive,
  message search, a conversation's members, and an unsent message kept for each conversation. Threads
  show a line for each day and where the unread messages start, and the list is grouped as on the
  website.
- In the Android app, the full New task form from the website: Describe it in plain English, project
  and column, priority, a due date picked from a calendar, repeat, several assignees, milestone, and
  files or pictures. "+" on every board column starts a task in that column; the calendar's "+ Add",
  project pages and My Tasks open the same form. A task made offline without files is kept and sent
  when you're back online.
- In the Android app, board cards look like the website's (the column's colour, the people on the task,
  and counts of subtasks, comments and files). Long-press a card to move it up or down, to the top or
  bottom, or into another column (TalkBack has Move up and Move down too). Pick the board's day, and a
  task's due date, from a calendar. Administrators and project managers can add, rename, recolour,
  show or hide, reorder and delete columns and set their status.
- In the Android app, the Kanban Board can show every project on one board ("Board: all projects" on the
  Projects tab, or Kanban Board in the side menu): Backlog, To Do, In Progress, Blocked, Review and
  Done, each card showing its project. Long-press a card to change its status; "Projects:" chooses which
  projects show; "+" on a status starts a new task there; it works offline and updates live.
- In the Android app, My Tasks has the website's All, Open, Overdue and Completed chips, filters, sort,
  saved views and bulk actions (complete, due date, priority, assign, move), with progress and Stop.
  A task's details have Edit (the full form, with the start date, asking "This task or the entire
  series" for repeating tasks), previews of pictures, text, CSV, Word, Excel and PowerPoint files, how
  often the task was carried forward, and they update live while open.
- In the Android app, the Calendar shows everyone's tasks in your projects, as on the website, with
  filters, Month, Week and Agenda views (your week start), repeating tasks still to come, "Go to a date",
  long-press to move a task to another day (this one or the series, with Undo, also offline), and "+"
  for a task due that day. Offline it shows the last days you looked at, and says so.
- In the Android app, Projects show each project's picture, icon or initials, status, progress, tasks,
  overdue count, dates and owner. A project opens a dashboard like the website's (stat tiles, Overview,
  Tasks with filters and search, Meetings, Team and an AI status summary), also offline from the last
  copy. Administrators create and edit projects with the website's form and change a project's status;
  administrators and project managers manage the team. Home shows administrators every project's totals.
- In the Android app, Profile matches the website (photo, name, username, role, account details,
  Change password and Download my data), and Settings has the daily task emails ("Send me a test now"
  too) and Calendar & dates (week start and your own time zone).
- In the Android app, the Alerts tab shows how many alerts you haven't read, as does the app's icon on
  phones that show numbers; alerts stay up to date, an alert about a project opens its dashboard, and
  opening an alert or tapping its phone notification marks it read. A new Activity screen in the side
  menu shows who did what across your projects, and Reports can show dates you choose and has the
  website's charts (TalkBack reads each chart, and its numbers can be shown as a list).
- In the Android app, administrators can manage users (find, filter, add with a temporary password,
  change details, role and status, set a new password, unlock and delete) with the website's rules;
  Search (🔍 on every tab and in the menu) finds tasks, projects, people, meetings and pages ("open
  MICO-7" opens that task); About shows the app's and the website's versions and the version history;
  and administrators' menu opens AI Management, System Settings and Audit Logs on the website.
- In the Android app, the website's links open in the app: tasks, projects and their boards, meetings,
  chats and the other pages the app has.

### Improvements
- In the Android app, screens refresh when you come back to the app or the connection returns, saving
  reloads only what changed, live updates arrive in one batch, and large boards and the Projects list
  load faster.
- In the Android app, "From meeting" opens the meeting, Back keeps your place, and the app uses one
  live connection.
- In the Android app, a conversation is marked read while it's open (not behind the fingerprint lock),
  @mentions suggest only the people in it, and new messages appear in place without a reload.
- On the website, "Mark all read" leaves notifications that arrived while the list was open unread
  (the Chrome extension already asks for this), and phone notifications say which alert they are for.
- In the Android app, Quick add no longer asks for estimated hours and tags, as on the website's New task
  form.

### Bug fixes
- In the Android app, a change saved on the phone without a connection can no longer overwrite a newer
  change to the same thing when the phone syncs, a change the server didn't answer in time keeps waiting
  (you can discard it) instead of being marked failed, a change that only failed to leave the phone is
  never stopped as "hasn't answered", and a later change waits behind an earlier one. Trying again after
  a time-out never does anything twice.
- In the Android app, offline sync no longer reloads every screen, cards and calendar tasks moved offline
  stay put until sent, and lists from the saved copy refresh when back online.
- In the Android app, Chat stays at the newest message as new ones arrive, keeps your place while you
  read further up, and no longer loses messages you just sent or ones the server refused.
- In the Android app, bulk changes on My Tasks no longer reload the whole list for every task and use the
  newest copy of each task; the Edit form can save an older task whose start date is after its due date;
  and the assignees field no longer says nobody is assigned before it has loaded.
- In the Android app, the number on the app icon clears when you read an alert and at sign-out, tapping a
  notification marks exactly that alert read (after the fingerprint lock), and "Mark all read" leaves
  alerts that came in meanwhile unread.
- In the Android app, My Tasks shows changes made offline straight away, a long text or CSV preview
  shows its beginning quickly, a picture that can't be previewed says so, an export cut off half-way
  leaves no partial file, the All projects board updates within about two seconds without reloading
  over and over, and searching for someone you already chat with opens that chat, even offline.
- In the Android app, a password change keeps you signed in on the phone and signs out your other
  devices, time zones use the website's names and can all be reached, and the daily-email time works with
  the Android number keyboard.

- In the Android app, project initials on the amber colour are written in near-black, as on the
  website, so they are easy to read.

### Security
- In the Android app, on a shared phone a change waiting its turn is sent only as the person who made it,
  an export opens only for the person who asked for it, "kept on this phone" messages show only to the
  person who saved, a bulk change on My Tasks stops when the person who started it signs out, and a
  session refresh or password change can never sign someone in with another person's session.
- In the Android app, chat files and profile photos load only from your MICO360 server, picked files are
  removed from the phone's cache once sent and at sign-out, and links with a broken id or a very long or
  crafted address open nothing.

## [1.10.1] - 2026-10-23

### Bug fixes
- Project initials on the amber colour are now written in near-black instead of white, so they are
  easy to read (white was too faint): on the website, in the Chrome extension and in the emails. Every
  project colour now meets the usual readability standard (4.5:1).

## [1.10.0] - 2026-10-23

### New features
- Each project has a "Carry unfinished tasks forward" switch (on by default). With it off, the nightly
  carry-forward (and an administrator's "run now") leaves that project's unfinished tasks on their
  days. The company-wide switch in System Settings still comes first.
- A project can make new tasks due today: with "New tasks are due today" on, a task added without a
  due date gets today's date (the company's calendar day), or the day of the board it is added to when
  that is later. Dates people choose are always kept, and a date cleared later stays cleared. It
  applies however the task is made: the website, the Android app, the Chrome extension, quick add and
  meeting notes. The New task form says which date the task will get.

### Improvements
- The Projects page is redesigned: status tabs with counts (All, Active, Planning, On hold, Completed
  and Archived; archived projects are no longer mixed in), one search over name, code, client and
  project number (press /), Owner and Sort (Needs attention, Name, Recently updated, Target date,
  Progress) and, for administrators, "Only my projects". Compact cards show progress, open and overdue
  tasks, the next due day, the team, the owner and the target date with the days left. Change a
  project's status from its card (archiving asks first); "⋯" has Edit, Open board and Archive. The
  page keeps its filters in the address, so Back and shared links work.
- System Settings → Daily task emails: the list comes in pages of 20, 50 or 100 people (remembered in
  this browser), with Previous / Next and "Showing 21–40 of 63 people". Find a person also finds people
  by username (with or without "@"), takes several words in any order, ignores capitals and accents,
  and says how many match. A new Email filter (Both / Pending tasks / Completed yesterday) shows just
  that email on each card, and Status then applies to it.

## [1.9.2] - 2026-10-23

### Improvements
- The morning emails (pending tasks, and tasks completed yesterday) are grouped by project: each project
  has its own section with its picture or initials, code, project number, client, manager and target
  date, its status, how many of its tasks are yours (and how many are overdue or due today), and an
  "Open project" link. Each task shows its due day, priority and status as coloured labels, with an
  "Open" button, and the email starts with the day at a glance (overdue, due today, upcoming).
  Long lists show up to 10 tasks per project, 30 in all and 8 projects, then say how many more there
  are, so Gmail never cuts the email off.
- Every email from MICO360 Tasks is wider on a computer (up to 720 px instead of 600 px) and uses the
  whole width of a phone, with a slimmer header (today's date on the morning emails) and a shorter
  footer. They also read well in dark mode.

## [1.9.1] - 2026-10-23

### Bug fixes
- "Send me a test now" (website and Chrome extension) no longer says the emails were sent when your
  address is blocked after a bounce or spam complaint; it says plainly that nothing was sent and to ask
  an administrator to check the address.

## [1.9.0] - 2026-10-23

### New features
- System Settings → Daily task emails shows the day at a glance: how many people get the morning
  emails, how many were sent, skipped (nothing to send), failed, retrying, late (due but not sent yet)
  and still to come, when the server last checked, and when the next email goes. If the server hasn't
  checked for a while although emails are due, it says so plainly.
- "Send today's emails now" sends, in the background, every morning email whose time has come and
  that hasn't gone yet (failed ones too); the page shows how far it has got and then how it went.
  Nobody gets an email twice, and anyone whose time is still to come gets theirs at their usual time.
- Every person is listed with each email on or off, their send time and time zone (and their own day
  when it differs), and how today's email went. Send or Resend one person's email (Resend, or a send
  before their time, asks first), and Preview an email exactly as it would be sent now. Find a person
  by name or email; the Day and Status filters stay. Manual sends are recorded in the Audit Logs.
- The Chrome extension's Settings → Notifications has "Send me a test now" for the two morning emails,
  as on the website, and administrators get a "Daily email log" link that opens the page above.

### Bug fixes
- A daily email that went out is never sent again because of a database problem, pressing Send while
  email is down no longer uses up the automatic retries, an address blocked after a bounce or spam
  complaint is shown as skipped (with the reason) instead of sent, and send times are right on days the
  clocks change.

## [1.8.1] - 2026-10-23

### Security
- The server's web framework (fastify) is updated to 5.12.7, which checks request headers more
  strictly (CVE-2026-107832).
- The address-checking library behind the sign-in rate limit (ip-address) is updated to 10.7.4, so an
  address with a zone identifier can't be mistaken for another one (CVE-2026-111997).
- The test tools (vitest 4.1.12) are updated, closing two weaknesses in the test runner's mocking
  helper (CVE-2026-112949, CVE-2026-112950). They are used only when running the tests, never by the
  live site.

## [1.8.0] - 2026-10-21

### New features
- The Chrome extension's board shows what the website's cards show: the due date (marked "Overdue"
  when late, never for finished work), steps done, comments, files, up to three people, milestones,
  blocked and repeating tasks. Add a task in any column with the full New task form, on the day the
  board shows.
- The Chrome extension's My Tasks can be filtered by project and sorted (due date, priority, progress,
  title), and "Mark done" finishes a task straight from the list.
- The Chrome extension's projects show their picture or icon, their number and their status in plain
  words, with "Open dashboard on the web".
- The Chrome extension's Settings → Notifications lets you choose which notifications you get, when
  "due soon" reminders come, and your morning emails, as on the website. Desktop alerts can say what
  the newest notification is about (off until you turn it on), and clicking one opens it.
- The Chrome extension's chat stays current: an open conversation shows new messages every few
  seconds, and you can send files and pasted pictures, load older messages, start a direct message,
  and favorite, mute or archive conversations. Pictures, files, the message a reply answers and
  reactions are shown, and the sender sees "Delivered" once your direct messages arrive. What you type
  and messages that weren't sent stay with their conversation.
- The Chrome extension has search as on the website: Ctrl+K or the Search button finds tasks,
  projects, people, meetings and pages and opens them in the extension; typing "mico" and a space in
  Chrome's address bar searches too.
- The Chrome extension's Calendar shows the month, week or agenda as on the website — your projects'
  tasks, overdue tasks first in the agenda, the copies repeating tasks will make, and meetings — in
  your own time zone and week start.
- The Chrome extension has Meetings: Up next with Join (also on the Dashboard), the coming meetings with
  your answer, each meeting's page, and Accept, Maybe or Decline (kept on this device while offline).
  Meeting notifications and "From meeting" open the meeting in the extension.
- The Chrome extension has a side panel beside any page: Today (overdue, due today and done today,
  with Mark done), My Tasks and Add a task; a task opens inside the panel. Open it from the popup's or
  the app's side-panel button, or set a keyboard shortcut at chrome://extensions/shortcuts. It keeps
  itself up to date while open and adds no new permission warning.

### Improvements
- The meetings list tells each person their own answer to every meeting, so the apps don't need a
  request per meeting to show it.
- The Chrome extension: keyboard focus is never hidden under the app page's or the side panel's top
  bar; Today and My Tasks don't redraw when nothing changed, and their groups are headings for screen
  readers; each window's side panel keeps its own unsent task; and "Mark all as read" marks only the
  notifications you saw (also when it is sent later from offline).

### Security
- The Chrome extension shows project pictures only from your MICO360 server, and uses only proper
  colour values; files and pictures in chat are linked only from the server's stored uploads.
- The Chrome extension: the next person to sign in after a session ends starts clean (the last
  person's desktop-alert setting, drafts and recent tasks don't carry over), and signing out takes the
  last desktop alert off the screen.

### Bug fixes
- The Chrome extension: a task added from the board's New task form while you switched tabs now
  appears on the board at once; after adding a task from an empty column, focus goes back to that
  column's "Add a task"; "Mark done" keeps keyboard focus while it works and when it can't be done; and
  screen readers hear a project card's status, number and description.
- The Chrome extension's chat: messages go in the order written, even when an earlier one waits on
  this device; Retry really sends again after a refusal; a message just saved on this device no longer
  disappears for a few seconds; a conversation that is gone says so; and it reads well with a screen
  reader.
- The Chrome extension: typing the morning-email time saves it once, when you leave the field or press
  Enter (it used to save 00:00 while you typed), and quick changes to notification preferences save in
  order.
- The Meetings list keeps today's and recent meetings when many repeating meetings lie ahead: it now
  holds every meeting still to come and the 500 most recent ones (before, only the 500 latest-starting
  meetings were listed, so weeks of repeats could push today's out).
- Links from the website and its emails — including the password-reset link — open in the Android app
  again: the website now names the app's current signing key (since app 1.1.0 only the old, retired
  key was listed, so Android wouldn't hand the links to the app).
- Editing a repeating task for the entire series now says what goes to every copy — the title,
  description and priority — and that dates change on this copy only (it wrongly named the due date).

## [1.7.0] - 2026-10-21

### New features
- Every page's footer has "Get the apps": download the Android app or the Chrome extension straight
  from the site. The extension comes with each website release, so it always matches the site (hover
  over the link for how to install it); a download the site doesn't have isn't shown.
- The Chrome extension adds a task from any page: the toolbar button opens a quick form (also
  Ctrl+Shift+K, and "Add to MICO360 Tasks" when you right-click selected text or a page). "Add this
  page" fills in the page's title and link, "Describe it" fills the form from a sentence, and pictures
  and files are attached once the task is made. Without a connection the task is kept and sent later
  (files need a connection); a form you didn't send comes back, with your recent tasks below it.
- The Chrome extension's task panel matches the website's: files with a preview (attach, drop or
  paste, and delete), tags, assignees, watching, threaded comments with replies, editing, deleting and
  @mentions, the task's history, milestone and start date, the meeting it came from, changes to a
  whole repeating series, and deleting one copy or the whole series. Changes made offline are sent in
  the order you made them.
- The task PDF shows the whole task under its project's picture (or icon, or initials), as the
  minutes PDF does: a clear title that never gets cut, status cards without repeats, the milestone
  and the meeting the task came from, comment threads with bold @mentions, up to 12 pictures as
  thumbnails (other files listed with their size, who added them and when), Blocked by / Blocks
  tables, and the latest 50 changes, newest first.

### Improvements
- A meeting's page shows the Final MOM as soon as someone else saves, approves or reopens it.
- The task PDF and Excel file say what changed in the website's words, for example "Changed priority
  from Normal to High" or "Ticked off “Order the parts”", instead of just "Updated".
- In every PDF, a long link breaks at a slash or similar instead of in the middle of a word, and a
  long project name gets smaller or wraps instead of being cut.

### Security
- The task PDF and Excel file name the meeting a task came from only to people who are part of that
  meeting, and list only the blocking and waiting tasks the reader can open, as the website does.
- A task's activity (on the website, in the apps and in the task PDF and Excel file) names a blocker
  only to people who can open that task; anyone else sees "added a blocker".
- A damaged or specially made picture attached to a task can no longer slow down or stop the server
  when someone downloads the task's PDF; it is listed as "(picture could not be shown)" instead.

### Bug fixes
- Long checklist items, links and Arabic text in the task PDF are never cut, and Arabic reads right to
  left; section headings stay with what comes under them instead of sitting alone at a page's bottom.
- A project picture the PDF can't use (a see-through, interlaced or damaged picture) no longer breaks
  the task PDF or the meeting minutes PDF; the project's icon or initials are shown instead.
- A task's activity says "added a blocker" instead of "added the blocker a task".
- Deleting a task that someone else already deleted now says it wasn't found, for everyone, instead
  of "You do not have permission"; "no permission" now only means you really can't delete it.
- The Chrome extension: changing a task's tags while offline no longer removes tags someone else added
  or removed in the meantime, and Retry in Settings can no longer let an older failed change undo a
  newer one (Settings says why and offers Discard instead).
- The Chrome extension: a file dropped anywhere on an open task is attached to it, and a file dropped
  anywhere else no longer opens in the tab and loses what you were typing.
- The Chrome extension: a click right after editing a task's title lands where you clicked.

## [1.6.0] - 2026-10-21

### New features
- Describe the meeting in a sentence: the new-meeting and edit forms suggest the title, day and time,
  length, repeat, project, place and link (and, in a new meeting, the people, guests and agenda
  points). Nothing changes until you choose; a suggestion that would replace what you typed starts
  unticked, and a name several people share asks which one, showing their usernames.
- The new-meeting form has People and Agenda: invite team members and guests by email, and add agenda
  points with a lead and minutes, totalled against the meeting's length. They are saved with the
  meeting in one go (all or nothing); invitations still go out only when you send them.
- Free times: "Suggest 3 times" finds the nearest times when everyone invited is free, inside the
  company's meeting hours; the form warns who already has a meeting at the chosen time and shows each
  person's day (a meeting you may not see shows only as "Busy"). Admins set the meeting hours in System
  Settings (Sunday–Thursday, 08:00–17:00 to start with).
- Draft agenda, in the new-meeting form and on a meeting's page: the AI proposes items from what you
  wrote, the project's open tasks and what the last meeting left open, each with a lead and minutes
  that fit the meeting; you tick which to add. Write description drafts the invitation's description
  for you to use or decline.

### Improvements
- In the Android app, Suggest steps and Suggest priority wait for MICO360 AI's slower answers (up to two
  minutes) and say "The AI is taking longer than usual" instead of "You're offline". A refused
  attachment shows the server's reason (type, size, damaged file, storage limit) instead of "Check
  your connection". Profile shows Administrator or Employee, not a code.
- The Chrome extension shows the server's own reason when something is refused. Clicking a
  notification opens its task, chat or meeting. Changes made offline stay in place on the board, in the
  task and in chat, marked "Saved on this device" until they are sent, and the toolbar badge follows
  the unread count at once. Task exports wait long enough for big files.
- The Chrome extension works fully from the keyboard: a board card opens with Enter or Space and has
  a "Move to…" menu, and the task panel is a proper dialog (focus stays inside it, Escape closes it,
  and focus goes back to the card). Settings → About shows the extension's and the website's
  versions, with how to update when a new extension file is handed out. It needs Chrome 116 or later.

### Security
- The Chrome extension keeps the short-lived sign-in token in memory only, never on disk.

### Bug fixes
- The Chrome extension no longer saves over someone else's change to a task: an edit made from an
  older copy is refused with a plain message and the latest version is shown, as on the website and
  in the app; offline edits are checked the same way when they are sent. Tasks in columns a project
  has switched off no longer show on its boards, a 200 reply that isn't from the server is never
  kept, and a sign-in renewal refused by a firewall no longer signs you out. A turned-off account is
  signed out at once instead of piling up changes; a quick run of edits while the server is down no
  longer uses up the first change's tries; and an edit whose check can't reach the server waits and
  tries again instead of being shown as someone else's change.
- In the Android app: the "new version" notice's Download opens the app file (only ever a web
  address), and says so if it can't;
  a task in a Done column without a completion time is never shown as overdue; the repeat editor no
  longer shows the old repeat after saving; the task panel follows changes others make to people,
  tags, watchers, checklists and comments; an offline edit already saved before its reply was lost
  no longer shows as failed; and a sign-in renewal is ended only by the server itself (a turned-off
  account), never by a firewall page or a reply that isn't a session.

## [1.5.2] - 2026-10-21

### Security
- Pictures attached to tasks, comments and projects are now shrunk by an updated image library (sharp
  0.35.5 with libvips 8.18.7). It closes known flaws in reading some picture formats (HEIF, SVG and
  others) that a crafted upload could trigger (GHSA-f88m-g3jw-g9cj, GHSA-rgj7-g3m4-5g8c,
  GHSA-wq5f-xc86-pv6w).
- The formatted-notes editor is updated to Tiptap 3, closing a flaw in how it merged HTML attributes
  (GHSA-cp6q-959q-f8rh).
- Build tools are updated: Vite 7.3.7 (CVE-2026-112942, -112943, -112944) and postcss-selector-parser
  7.1.7 (GHSA-rj75-hqrm-r3gf). The website looks exactly the same.

### Bug fixes
- Typing quickly in a meeting note no longer loses letters.

## [1.5.1] - 2026-10-21

### Bug fixes
- Two edits to the same task made from the same copy at the same moment (say from the website and the
  phone) can no longer both be saved, the second silently replacing the first: the later one is
  refused with "This task was changed by someone else", as it already was when they came a moment
  apart. For a repeating task, the rest of the series is changed only once the edit itself is saved.

## [1.5.0] - 2026-10-21

### New features
- Daily task emails: every morning (06:00 Oman time unless you choose another time, in your own time
  zone) everyone gets two emails. "Pending tasks" lists the tasks assigned to you that aren't done,
  grouped as overdue (how many days), due today, upcoming and no due date, each with its priority,
  due day, status and a link to the task. "Completed yesterday" lists your tasks completed the day
  before, when, and whether on time. An email with nothing in it isn't sent. In Settings → Daily task
  emails each can be turned on or off, the time changed, and "Send me a test now" sends them at once.
  Each email goes out once a day; a failed send is tried again after 5, 15 and 45 minutes; if the
  server was asleep at the time they go when it wakes, the same day. Administrators see every send,
  retry and failure in System Settings → Daily task emails. They replace the old single digest email
  (the in-app digest stays). They need email (Mailjet) to be set up on the server.

### Bug fixes
- The Android app's "Download" on a new-version notice opens the app file again: the server named it
  by a site-relative address, which the phone couldn't open; the installed apps now open the file on
  the server they use (no new app needed).

## [1.4.0] - 2026-10-21

### New features
- The Kanban Board can show every project on one board: choose "All projects" in its project list.
  Tasks sit under six shared statuses (Backlog, To Do, In Progress, Blocked, Review, Done) for the day
  chosen, each card showing its project, sorted by due date and then priority. Dragging a card changes
  its status in its own project, into that project's first column of that kind; a project without
  such a column keeps the card where it was and says so. "Projects:" chooses which projects are shown
  (remembered for you), and "+" on a status starts a new task in that kind of column, in the project
  you choose. Finished and archived projects are left out, as are columns a project has switched off;
  each project's own board is unchanged.

## [1.3.5] - 2026-10-21

### Bug fixes
- The Minutes of Meeting PDF prints the project's logo whatever format its picture is in (WebP and
  every kind of PNG are converted for the PDF), instead of its initials. A project that uses an icon
  rather than a picture prints that icon on its colour, as the app shows it.
- A meeting is marked Completed once its end time has passed (a meeting without an end counts as an
  hour long), unless it was cancelled: in the app and in the minutes. Meetings already over were
  updated. A finished meeting moved to a time still to come is scheduled again.
- Meeting action items follow the task they are tracked as: Completed when the task is done, open
  again when it is reopened. Items whose task was already done were completed.
- The minutes call the project's status "Project status", so it isn't taken for the meeting's.

## [1.3.4] - 2026-10-20

### Improvements
- Files can be attached while creating a task: the New task form has an Attachments box to drop files
  on, choose them, or paste a picture (Ctrl+V). They are uploaded as soon as the task is created, each
  with its progress; if one can't be attached, the task is still saved and the form says which file
  and why. Files can't be attached offline: the form says so, and the task can be saved without them.
- Attached pictures are stored smaller to save space, in tasks and in chat, from the website and the
  Android app. JPEG, PNG and WebP pictures are turned upright, made at most 1920 pixels on their long
  side and saved again without their hidden details (camera and GPS location). A picture is kept as it
  was when that wouldn't make it smaller; animated pictures, PDFs and other files are kept exactly as
  they are, and pictures already attached are unchanged.

## [1.3.3] - 2026-10-20

### Improvements
- The Android app says a new version is out only when the app offered on the site is newer than it:
  the site reads the version inside the app file it offers. A release that changes only the website
  keeps the app's own version, so nobody is asked to download the same app again.

## [1.3.2] - 2026-10-20

### Improvements
- A task can be added straight into any column of the Kanban board: each column has a "+" beside its
  name (on a collapsed column too), and an empty column's box says "Add a task or drop a card here"
  and opens New task when clicked. New task starts in that column, on the board's project and day.

## [1.3.1] - 2026-10-20

### Improvements
- A picture can be pasted into a task (Ctrl+V, ⌘V on a Mac) anywhere in its details panel: a
  screenshot, or an image copied from a web page or a document, is attached like a chosen file, with
  its upload shown, and named "Pasted image" with the date and time instead of "image.png". Text
  pasted into a comment or a field stays text, even copied spreadsheet cells that also carry a picture.

## [1.3.0] - 2026-10-20

### New features
- AI Management connects MICO360 AI, the company's own AI platform, in one step: choose "MICO360 AI
  (our AI platform)", paste its key, and its models load. How to set it up: docs/AI-MICO360.md.

### Improvements
- The AI waits up to 2 minutes for an answer (3 for drafting the Final MOM), so a model that is still
  loading — the first request of the day on MICO360 AI — answers instead of timing out. An admin's
  model Test waits as long.
- On MICO360 AI, describing a task, the checklist, priority suggestions and the Final MOM ask the
  platform to hold the model to a JSON answer, so even a small model's answer can be read.
- An AI service that is busy for a second is asked again once; "busy", "no model available", "took
  too long" and "too long to read" each get a plain message instead of an HTTP number.
- When a provider's models can't be loaded, its own explanation is shown (MICO360 AI says which
  address to use when /v1 is missing), and document readers such as GLM-OCR are no longer offered
  as chat models.
- AI Management says when an address sends the API key and prompts unencrypted (plain http).

## [1.2.2] - 2026-10-20

### Bug fixes
- The website's "Download for Android" button can offer the app on the live site: the app file is
  kept in a folder that updates of the site don't replace (beside the uploaded files), so it stays
  available after every update instead of having to be put back each time.

## [1.2.1] - 2026-10-20

### Improvements
- The Android app shows its version (and the server's) in Settings, and says when a newer version is
  out, with a Download button (or "Not now" until the next one). Dates in the app follow the
  company's time zone, and its Calendar your own, as on the website; a change shows at once.
- Fingerprint sign-in on the Android app works: turn it on in Settings, and after signing out you can
  sign back in with your fingerprint. It stops after a password change, an admin reset or 30 days
  without using the app, and Settings offers to turn it back on. Another person signing in on the
  phone turns off the previous person's fingerprint sign-in and app lock.

### Security
- A phone stops receiving notifications as soon as it is signed out, even when its session simply
  expired or the phone is offline, and a password change (your own or by an admin), a reset by email,
  a role change, disabling or deleting an account forget all that person's phones.
- A fingerprint sign-in key can only be made by the phone's own sign-in, turning it off cancels it on
  the server too, and a stolen sign-in caught being reused cancels the person's fingerprint keys.
- The Android app sends to a plain http:// address only on the office network (a private address);
  anything else must use https. A build pointed at a public http address fails.
- While you are signed in with the app lock on, screenshots, screen recording and the recent-apps
  preview are blocked, and nothing shows before the lock on start-up. Exported files are deleted when
  someone signs out.

### Bug fixes
- A lost reply while the app renewed its sign-in no longer signs you out later (the renewal is retried
  and the server hands back the same new key for 2 minutes).
- A Wi-Fi sign-in page no longer breaks offline mode in the app.
- In the app: an edit made over someone else's is refused with a plain message instead of overwriting
  theirs; a task in a hidden column shows its status; the due date field shows the same day as
  everywhere else; a card moved offline stays where it was put; Arabic digits work in sign-in codes.

## [1.2.0] - 2026-10-20

### New features
- A task made from a meeting links back to it. Its details show "From meeting" with the meeting's
  title and day, and one click opens the meeting. Tasks already made from a meeting's notes get the
  link too, and a repeating task's next copies keep it. Someone who can see the task but isn't part of
  the meeting is told only that it came from a meeting. The Android app shows the same line, and
  tapping it opens the meeting on the website.

### Improvements
- New task starts in the project you are looking at: on a project's page, its board, a project's
  meeting, and My Tasks or the Calendar filtered to one project. That covers the New Task button at
  the top, the N key and a day on the calendar. You can still pick another project. Everywhere else it
  starts in the project you used last, as before.

### Security
- source-map-js updated to 1.2.2 (CVE-2026-93749, high): a crafted source map could stall the tools
  that build the web app and the Android app. It is used only while building, never by the running
  server or app.

## [1.1.0] - 2026-10-17

### New features
- Meeting Live notes can be formatted: bold, italic, underline, highlight, a heading, bulleted and
  numbered lists, and links. There is a toolbar above the box, the usual shortcuts work (Ctrl+B,
  Ctrl+I, Ctrl+U, Ctrl+K for a link) and typing "- " or "1. " starts a list. Text pasted from Word,
  Teams or an email keeps that formatting and leaves the rest. Every kind of note can be formatted,
  and editing a note uses the same box; older notes stay as they were written.
- The minutes PDF prints formatted notes as they look on screen, a link with its address beside it.
  Tasks made from a note, the Final MOM drafted from the notes, the AI's draft, search and the
  project dashboard's decisions use the note's words.

### Security
- Formatted notes are cleaned on the server: only that formatting is ever kept, so nothing unsafe can
  be saved, shown or printed, and links can only lead to web or email addresses.

## [1.0.2] - 2026-10-17

### Improvements
- Page headers take one line: the section and the page's title with its actions beside them. A
  project or a meeting shows a breadcrumb back ("Meetings › Weekly review"), the dashboard's
  welcome is one slim band, and there is less space above every page.
- The calendar fits on one screen: the title, period and views on one line, the filters on the
  next with the colour legend behind a "Legend" button. The month's weeks share the window's height
  and each day shows as many tasks as fit, with "+N more" for the rest; the week and the agenda
  scroll inside the calendar. On a phone the filters sit behind one "Filters" button.
- The Meetings page shows meetings as cards, one to four a row: the day, time, place, project,
  organizer, who is coming, the minutes, decisions and open action items. The next meeting is on top
  in an "Up next" card (with Join for an online one); search and a "Filters" button sit on the
  title's line, the filters in use show as chips you can remove one by one, and the meetings are
  grouped Today, Next 7 days, Later, Drafts and Past.
- The minutes of a meeting are one PDF. Once the Final MOM is approved the PDF opens with it, marked
  FINAL with who approved it and when, followed by the record of the meeting: attendance, agenda,
  action items and every note taken. Until then the PDF is marked Draft; the organizer's own copy
  shows a Final MOM still being written as "Not yet approved", and no one else sees or is emailed it.
- The minutes email is headed by the project's picture and name (its initials on its colour when it
  has no picture) instead of the portal's logo; a meeting without a project keeps the logo.
- A cleaner minutes PDF: a green Final or amber Draft badge, a band opening each part, a status line
  under the Final MOM's title, and who prepared and approved it closing the Final MOM.
- The meeting page calls the final minutes "Final MOM"; its "Download minutes (PDF)" and the menu's
  "Export minutes (PDF)" give the same single PDF.

### Bug fixes
- An Arabic name with digits or Latin letters in it (a project called "مشروع الإطلاق 817ab4") keeps
  its order in emails.

## [1.0.1] - 2026-10-17

### Bug fixes
- Deploying the web server from GitHub works again. Its build tools are now installed even where
  the server is set up as production; since 16 October every deployment had stopped with
  "tsc: command not found", so the site had stayed on its earlier version.

## [1.0.0] - 2026-10-17

### New features
- Tasks: Kanban boards with drag and drop (one day at a time, carrying unfinished work forward), My
  Tasks, and a task panel with checklist, comments with @mentions, files, dependencies, watchers and
  the full history of changes.
- Recurring tasks: daily, weekly on chosen days, monthly or quarterly (a date or "the 2nd Tuesday"),
  yearly, ending never, after a number of times or on a date, and pausable.
- Milestones: mark a task as a milestone; boards, the task panel and the project dashboard flag it.
- Projects with a number, a picture or icon, a team and a dashboard: overview and timeline,
  milestones, deadlines, tasks by phase, meetings, decisions and action items, and the team.
- Meetings: agenda, notes, attendees with replies to invitations, calendar invitations, minutes as
  PDF, final minutes drafted by AI and approved by the organizer, and action items.
- Repeating meetings: daily, weekly on chosen days, monthly or custom, with changes to one meeting or
  all upcoming ones, kept in step with invitees' calendars.
- Calendar of tasks and meetings by month, week or day, with drag to reschedule, and each person's
  own week start and time zone.
- Chat: project channels and direct messages, with replies, reactions, files and read receipts.
- Notifications in the app, by email and on phones, with each person's choice of what they receive.
- Reports on status, project performance, workload and completion, exported as Excel, PDF or CSV.
- AI help: describe a task in plain English, break a task into steps, suggest its priority, and
  summarize a project; administrators choose the AI provider and model in AI Management.
- Search everything, or jump to any page, from one box (Ctrl+K).
- Keyboard shortcuts for saving, submitting, searching, adding, editing, deleting, cancelling and
  refreshing, listed with Ctrl+/.
- The version and when it was last updated in every page's footer, and this version history under
  About.
- Sign in with a password or a code sent by email; forgotten passwords are reset by email.
- Administration: user management, system settings and audit logs.
- An Android app, a Chrome extension, a self-contained Windows server for an office, and the web
  server at task.mico360.com.

### Improvements
- Every page works on phones and tablets, including with the on-screen keyboard open.
- Changes made by others appear live on boards, meetings, chat and dashboards.
- Changes made while offline are kept and sent when the connection returns.
- Dates and times follow the company's time zone (Oman time).
- Keyboard and screen-reader access throughout, checked with automated accessibility tests.

### Security
- Accounts lock after five failed sign-ins; sign-in tokens are rotated and stored only as hashes.
- A suspended, deleted or demoted user loses access at once, not when their session ends.
- Every request is checked against the person's role and project membership.
- Security headers, an allow-list of web origins, rate limits, and checks on uploaded files' type
  and size.
- Administrators' changes are recorded in the audit log.

### Bug fixes
- More than 150 problems found in code reviews, audits and testing before this release were fixed,
  among them repeating meetings that could move a week late, calendar updates that skipped
  invitees, and dialogs that could not be reached on small screens.
