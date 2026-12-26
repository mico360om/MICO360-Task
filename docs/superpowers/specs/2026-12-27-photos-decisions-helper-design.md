# Project photo page, Decisions list, Learning Hub helper

Date: 27 December 2026. The owner said "implement" and answered the five open questions (marked **O**). Everything else is the builder's call (marked **B**).

Global rules
- Nobody sees anything they can't already see today. Existing data, permissions and workflows stay as they are; migrations only add.
- English and Arabic (RTL), 390 / 768 / 1440 / 2000 px, full width, axe clean, the site's own components and colours. No new dependency.
- MySQL 8 and MariaDB safe. Clients (Client portal, share link) get none of the three pages.
- Demo names only: Contoso, Fabrikam, Northwind, Acme. Tests never call a real AI provider.

## 1. Project photo page
- **O** Shows pictures attached to the project's tasks (follow-up tasks of failed inspection checks included) and to the notes of its meetings. No inspection photos: inspections hold none today. Comments hold no files.
- A **Photos** tab on the project page (**B**), for whoever may open the project. A meeting's picture shows only to who can open that meeting in full. Deleted tasks, notes and meetings are left out; archived tasks stay in.
- By date, newest day first; each picture with its task (key, title) or meeting, who added it and when. Filters: from, to, tasks or meetings. More load as you go on. Small copies in the grid, the full picture in a viewer with previous / next / open the task or meeting.
- Pictures: image/jpeg, png, webp, gif.
- **O** Client PDF: whoever runs the project (administrator, company Manager of it, its project manager) ticks the pictures and makes the PDF. Those marked "Show to client" (task files only have that mark) start ticked; all others start unticked. Nothing is sent by itself, nothing's client mark changes.
- **B** The PDF: the project's name and picture, a title (editable, default "Project photos"), the date range, pictures by day. Names of tasks, meetings and people are left out unless "Show task and meeting names" is ticked (off at first). At most 60 pictures a file. Made in the site-wide PDF queue; one audit line (how many pictures).

## 2. Decisions list
- **O** A decision is a meeting note of type Decision. A new optional **Decided by** box on it: one or more of the meeting's people (portal users or guests on it, organizer included). Older ones say "Written by …" until it is filled in. Whoever may edit the note may fill it in.
- **O** A decision is listed only for who can open its meeting in full.
- **B** A **Decisions** page (`/decisions`) in the menu under Meetings, also reached from a project's Meetings tab with the project chosen. Newest meeting first: the decision, project, meeting (link), the meeting's date, decided by / written by. Search in the words, filters by project, person and dates. 30 at a time.
- **B** The date is the meeting's day. Draft meetings are listed for those who can open them, as in Meetings. The minutes PDF, Final MOM, app and extension are unchanged.

## 3. Learning Hub helper
- **O** Staff only, in lessons of courses they can open; never the Client portal. Each question counts toward the person's own AI limit.
- **B** An **Ask about this course** panel in a lesson. Answers come only from that course's lessons the person may open (their introductions and guide steps, in the language they are written in), with links to the lesson and step. If the course doesn't say, it says so rather than guess, and suggests the lesson closest to it.
- Never quiz questions, options or answers, and the panel is not offered in a quiz lesson. Lesson text is data for the AI, never instructions.
- **B** Its own switch in System Settings → AI, on when a chat model is set up, as the other AI helpers are; without AI the panel isn't shown. Questions and answers are not kept (they are gone when the page closes); only the usual count by feature. The usual "Was this helpful?" thumbs if they fit.
