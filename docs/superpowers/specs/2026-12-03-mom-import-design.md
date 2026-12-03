# Import from previous MOM — design (3 Dec 2026)

## The request (owner, 2 Dec 2026)
"Add an 'Import from Previous MOM' option when creating or editing Minutes of Meeting. Allow users to
search and select an existing MOM, preview its contents, and choose which details to import, such as
attendees, agenda items, discussion points, decisions, and action items. Imported data should remain
editable, avoid duplicates, and keep the original MOM unchanged."

## Owner answers (3 Dec 2026)
1. Imports land in the meeting itself: people → attendee list; agenda items → agenda; action items →
   action items; discussion points and decisions → the Final MOM draft. Everything stays editable.
2. Action items: open ones are shown ticked, finished ones unticked; each keeps its owner and due
   date, both editable.
3. Duplicates: a copied action item is linked to the original (`actionItems.copiedFromId`); My Action
   Items shows only the newest copy of a linked chain; ticking the new one done marks the old one done
   too; the old minutes' text is never changed.
4. Pickable meetings: any meeting the person can open (the Meetings page's rules). The same project's
   and the same series' meetings come first, newest first. With search.
5. Who: anyone who can edit the meeting (`canEditMeeting`, 1.26). Adding attendees stays
   organizers-only (`canManageMeeting`): a non-organizer gets no People part.
6. (My call, confirmed) Exact duplicates are skipped — the same person, or an agenda title already
   there ignoring case and spaces — and the preview says "Already in this meeting".

## Approach
A new server part `modules/meetings/mom-import*.ts`:

- `mom-import.ts` — pure rules (unit-tested): normalising titles, building the preview from the
  source's contents and the target's state (with "already" flags), checking a selection against the
  preview, merging discussion points and decisions into a Final MOM draft.
- `prisma-mom-import.ts` — the store: candidate meetings, a meeting's contents, the target's state,
  and `apply()` which writes the whole import in **one transaction** (all or nothing), re-checking
  duplicates inside it (a double click imports once).
- `mom-import-routes.ts` — three routes:
  - `GET /meetings/:id/import-sources?q=` (list) — meetings the person may open, scoped exactly as
    `GET /meetings` (`meetingListScope`, the picked company); the meeting itself left out; related
    ones (same named series, same repeat family, same project) first, then the rest, each newest
    first; up to 30; `q` matches the title (and the project's name).
  - `GET /meetings/:id/import-sources/:sourceId` (object) — the preview.
  - `POST /meetings/:id/import` (object; refused in an archived project) — `{ sourceId,
    attendeeIds, agendaItemIds, actionItems: [{ id, assigneeId?, dueDate? }], discussion: [index],
    decisions: [index] }` → counts.
- Access: the target needs the full view and `canEditMeeting`; the source needs the full view
  (`canViewMeeting`), else 404 — an invitee's own view of another company's meeting is never a source.
  Attendees need `canManageMeeting` (403 otherwise) and pass the companies' invite rule
  (`invitees.assertInvitable`).
- History: one `meeting.imported` entry on the target — "imported from “Weekly site review” of
  1 Dec 2026: 3 action items, 2 agenda items…". The source gets nothing (it is only read).
- Action item chain: `copiedFromId` (self relation, `ON DELETE SET NULL`). `setStatus(COMPLETED)`
  walks up the chain and completes every ancestor still open. My Action Items and the series'
  "Open from earlier meetings" hide an item that has a copy in a meeting that isn't deleted.
- Website: "Import from previous MOM…" in the meeting page's menu (anyone who may edit, not a
  cancelled meeting) opens `MomImportDialog`: step 1 search + pick, step 2 preview with ticks per part,
  owner and due date editable per action item, "Already in this meeting" rows greyed out and unticked.

## Rulings
Each: what — why — cost if wrong.

1. **Where the button is** — the meeting page's menu (and so after "New meeting" saves, on the page it
   opens), not inside the New meeting form — an import writes into a saved meeting in one transaction;
   the form has no meeting yet — cost: one extra click after creating; a form step can be added later.
2. **Source of discussion points and decisions** — the old meeting's Final MOM when it has any;
   otherwise its notes (discussion/information notes one per point under their agenda topic or
   "Other points"; decision notes) — many meetings never get a Final MOM, and the notes are the same
   facts — cost: a team wanting only approved text would see note text; easy to restrict.
3. **Final MOM approved on the target** — discussion/decisions are refused (409, the preview shows
   "Reopen the Final MOM to add to it") — approved minutes must not change silently — cost: one reopen.
4. **Merging into the Final MOM draft** — a discussion point under a topic already there is added to
   that topic's text; a point whose text is already under that topic, and a decision already listed
   (ignoring case and spaces), are "Already in this meeting"; the section limits of the Final MOM still
   apply — keeps one entry per topic — cost: someone wanting separate entries splits them by hand.
5. **Status of a copied finished action item** — it keeps its status (a completed one stays completed,
   with its completion time and progress) — copying it as open would bring finished work back to
   people's lists — cost: someone re-opens it by hand.
6. **Board task link** — a copy keeps the original's board task — it is the same piece of work, and
   both then follow the task — cost: none known.
7. **Agenda link of a copied action item** — linked to the target's topic with the same title (imported
   now or already there), else none — keeps items under their topic — cost: none.
8. **Copied people** — ordinary attendees (never co-organizers), "invited" with no answer, no
   invitation email sent, this meeting only (not the later meetings of its repeat) — co-organizer rights
   and emails are the organizer's choice; Duplicate also sends nothing — cost: the organizer ticks
   co-organizer or sends invitations as usual. The meeting's organizer counts as already in it.
9. **People who can't be invited here** (companies rule) — listed, unticked, "Can't be invited to
   this meeting" — the server refuses them anyway — cost: none.
10. **Which items count as already in** — an action item is already in when the target has a copy of
    it, it is a copy of one of the target's items, or both are copies of the same item — a chain is one
    piece of work — cost: none.
11. **Hiding older copies** — "has a copy in a meeting that isn't deleted", whoever owns the copy: if
    the copy is given to someone else, the old owner's list drops it too — the work moved on — cost: the
    old owner no longer sees it in My Action Items (it is still on the old meeting).
12. **Done only flows backwards** — ticking the copy done completes the older ones; reopening the copy,
    or ticking the old one, changes nothing else — the owner asked for one direction; the newest copy
    is the one that counts — cost: small; can be widened.
13. **The old meeting's History** — not written when its item is completed through a copy — the item
    itself shows Completed — cost: its History doesn't say why.
14. **Cancelled target** — refused (400) and the menu item hidden — a cancelled meeting takes no edits
    elsewhere either — cost: none.
15. **Sources** — any meeting the person sees in full, of any status (cancelled ones too), never the
    meeting itself; up to 30 shown, search narrows — cost: a very old meeting needs a search word.
16. **Owner of a copied action item** — anyone (as "Add action item" already allows); a blank owner is
    unassigned — consistent with today's add — cost: none new.
17. **No visible "copied from" label** in this release — the link drives done-sync and My Action Items
    — cost: people can't see the link; a small follow-up.

## Testing
- Unit: `mom-import.test.ts` (rules), `mom-import-routes.test.ts` (access, 403/404/409, history),
  `action-item-service` chain completion, front-end dialog test.
- DB: `tests/integration/mom-import.test.ts` on MySQL 3306 and MariaDB 3307 (transaction, duplicates
  skipped on a second import, original unchanged, chain completion, My Action Items newest copy).
- E2E: `D:/mico-release/audit-tools/mom-import-e2e.mjs` against a local server on port 4814.
