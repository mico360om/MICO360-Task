# Project chat window — design (approved by the owner, 31 Dec 2026)

**Why:** the team should be able to talk about a project without leaving the Kanban Board or the project page.

**Rules (approved)**
- The same conversation as the main Chat page: same history, read marks, drafts, unsent messages, files, reactions, mentions.
- Who: everyone who can open the project (the server's existing rule). Clients have no chat. No database or server change.
- A **Chat** button on both pages with the project's unread count.
- Desktop and tablet: a floating window in the bottom corner that never blocks the page. Buttons: open in Chat, minimise, close.
- Phone (under 48em): fills the screen; closing returns to the same place.
- Changing the board's project switches the window to that project. All projects: no button.
- MICO360 theme, English and Arabic.

**Approaches:** (1, picked) the existing `ChatPage` shown in the window, held to one project; (2) a new small chat: quicker, but it would drift from the main one; (3) an iframe of /chat: a second app and a second connection.

**My calls**
- "Move to the other side" (in the ⋮ menu) puts the window in the other bottom corner, beside the side menu; remembered per person on that device.
- Minimised keeps the chat mounted but hidden, so an upload goes on; new messages stay unread until it is opened again.
- Muted conversations show no count (the Chat menu's rule).
- Search, members, mute and favorite sit behind one ⋮ menu: the window is narrow.
- Messaging one member stays on the Chat page (it would swap the window to another conversation).
- Layer: over the page and the phone's tab bar, under the task drawer and dialogs.
