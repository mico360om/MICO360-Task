# Better AI (owner, 24 Dec 2026: "Implement all below", items 1-8)

Not included: speaking instead of typing (item 9 was not in the owner's list).

1. Quality check. An administrator picks one or more chat models and presses Run. 30 fixed questions (English and
   Arabic) go through the REAL MICO AI loop and the real Describe-a-task / priority prompts, over made-up sample data
   with a fixed "today". Each answer is marked by rules, not by another AI: right, wrong, slow (right after 30 s),
   failed. Runs in the background one question at a time, can be stopped, last 20 runs kept. No company data is sent.
2. Feedback. Thumbs up/down with an optional reason on MICO AI answers, Catch me up and the Team update. Chats are
   private, administrators included: the page shows rating, reason, feature, model; the question and answer only
   when the person ticks "Share".
3. Usage by feature. Every AI call counts in ai_feature_days (day, feature, model): calls, failures, slow, time.
   No names, no text. 90 days.
4. A model per job. Quick / Writing / MICO AI; "same as Chat" until chosen. Kept in the AI config JSON.
5. Files. MICO AI tool read_files over the text already read for search and the "Found in this file" facts, for
   files on tasks the person may open. Follows the "Read files with AI" switch.
6. Meaning. search_tasks adds tasks near in meaning (existing vectors; marked). Chat is NOT turned into vectors
   (that would send everyone's private messages to the provider in the background): MICO AI searches it with other
   words for the same thing.
7. Compare. Tool compare_periods: figures counted by the server for two periods, with the late tasks behind them.
8. "Ask MICO AI" on a task, project and meeting: opens MICO AI already knowing which one.

Data: three new tables, nothing existing changed. The previous version never reads them (rollback safe).
