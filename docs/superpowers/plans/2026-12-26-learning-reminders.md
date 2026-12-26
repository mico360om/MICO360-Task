# Learning goals and reminders — implementation plan

> For agentic workers: executed inline (superpowers:executing-plans). Spec: docs/superpowers/specs/2026-12-26-learning-reminders-design.md

**Goal:** daily learning goal, counted learning time, one-a-day smart reminders and well-done messages for staff.
**Architecture:** new folder `backend/src/modules/learning/` beside training; pure rules + store + service + sweep; new notice kind `learning`; website card, heartbeat hook, settings, report section.

## Global constraints
- Goals 10 / 15 / 20 minutes or off; default 10. Frequencies SMART (default), DAILY, WEEKLY, OFF. Default time 10:00.
- Staff only; assigned, or self-started with 1 finished lesson or 300 seconds. Clients never recorded.
- One learning notice a day; none on days off, in quiet hours, during Pause, when overdue, when due notice that day, when goal met.
- Existing training notices, reports and settings unchanged. Migration only adds tables, safe to run twice, MySQL 8 + MariaDB.
- `learning` never "required". Bell + push on, email off.
- English + Arabic. Main JS chunk ≤ 460,800 bytes. Never write to D:.

## Data
- `learning_days` (userId, day) seconds, goalMinutes?, lessons, goalMetAt?
- `learning_course_days` (userId, day, courseId) seconds
- `learning_people` userId, goalMinutes?, goalOff, frequency?, remindAt?, wellDone, mutedCourses JSON, lastBeatAt?, lastReminderDay?, unanswered, lastNoticeDay?
- `learning_milestones` (userId, scope, step) state PENDING | SENT | DROPPED | RECORDED (scope = course id or `streak:<first day>`)
- system_settings `training.learning` (on, goalMinutes, frequency, remindAt), `training.learningSince` (day)

## Tasks (each: failing test, code, pass, commit)
1. `learning-rules.ts` pure: creditSeconds, streakOf, reminderDue, pickCourse, milestonesReached, reminder words. Unit tests by date incl. weekends, holidays, launch day, 3 unanswered then weekly.
2. Migration + Prisma models + `prisma-learning-store.ts`; DB tests on MariaDB and MySQL (two beats at once credit once).
3. `learning-service.ts` + routes: GET /training/goal, PUT /training/goal, PUT /training/courses/:id/reminders, POST /training/lessons/:id/time, GET/PUT /training/goal/settings (administrators). Clients 403/ignored.
4. Notice kind `learning` (policy, never required, link `training-lesson`, website lists, MICO AI rule words) .
5. `learning-sweep.ts` every 15 minutes under a job lock; first run records day and milestones, sends nothing.
6. Report: GET /training/reports/time + section in Excel and PDF.
7. Website: Today card, heartbeat in LessonPlayer, personal settings, administrator settings, report section, Arabic.
8. Whole checks: unit, MariaDB + MySQL, website, translations, size, update rehearsal from the live version, pictures 390/768/1440/2000 EN + AR, axe, fresh final review.

## Review focus
- Two tabs or devices at once; midnight between two reports; clock going back.
- Person finishes, is withdrawn, or changes company between plan and send.
- Goal changed or turned off in the middle of a streak.
- Course muted while it is the only unfinished one.
- Lesson open but hidden; phone returning from a PDF tab.
