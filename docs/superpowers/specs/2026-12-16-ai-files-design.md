# AI lane D: Translate on the spot + Read files (16 Dec 2026)

Owner items 15 and 16. Branch `feat/ai-files` from v1.40.0. Website + server only.

## 15. Translate on the spot

**Who (owner, 16 Dec):** only people whose language (`User.locale`) is Arabic, and only when they press the
button — never automatic. **Where:** a small "Translate" button under a task comment, a task description and a
meeting note (plain or formatted). Chat messages: no (owner). The minutes PDF gets "Also include the Arabic/English translation" as a tick in a
small export window.

**Which language:** Arabic (Modern Standard Arabic, Western digits 0-9). When the text is already mostly Arabic,
English instead. Everyone else gets 403 `TRANSLATE_ARABIC_ONLY` from the API and no button.

**How it shows:** under the original, never instead of it: the translation (`dir="auto"`, so Arabic reads right to
left), a plain note "Translated by AI", and "Show original" (hides it again). The original is never changed.

**Cache:** `ai_translations` — one row per (sha256 of the exact source text, target language). A repeat is answered
from it at once and costs nothing. Rows are content-addressed: someone can only ask for a source they can see (the
server reads the text itself from the comment/task/note/minutes id — the browser never sends the text).

**Slow work:** a translation not in the cache is an AI job (`ai-jobs`, kind `translate`, subject `<hash>:<lang>`), so
two people asking at once share one job and it survives a closed page. The button shows "Translating…" and asks again
every 2 s. Limits: `checkLimits` when asked (ai-limits; 429 in plain words), counted when the job runs. A failure is
logged (Error log) and said plainly ("Couldn't translate this. Try again in a moment.").

**Minutes PDF (Arabic users only):** "Export minutes" opens a small window; the tick asks for the minutes' translation first (the same job and cache: the minutes as plain text —
Final MOM, notes, action items), then downloads `minutes.pdf?translation=ar|en`, which adds a last part
"Arabic translation — Translated by AI" from the cache only (no AI inside a PDF request; not ready → 409).

## 16. Read files

**Where:** on a task's PDF or photo (JPEG/PNG/WebP/GIF): "Read this file" — only when pressed; nothing is read on upload (owner). It opens a small panel "Found in this
file": amount + currency, invoice number, PO number, dates (invoice/due), supplier/company, reference numbers.

**Reading:** the text layer first — the file's search text (`search_file_texts`, already read in the background by
1.23 search) or, when not read yet, our own reader (lib/file-text, off the main thread, 200 000 characters at most).
A scan or a photo goes to the OCR model (`readDocument`: MICO360 AI's whole-document OCR, else page pictures — at most
5 pages / 8 MB, as search does). Files over 20 MB are refused ("too large to read"). Nothing in a file is ever run:
PDFs are parsed by pdf.js-based text reading only, pictures are only decoded.

**Facts:** the chat model answers a strict schema (`FILE_FACTS_SCHEMA` in ai-schemas.ts); the answer is checked again
and cleaned (the short summary in the reader's language: MSA for Arabic users, else English; Western digits;
amount a number, dates YYYY-MM-DD, at most 10 reference numbers). Kept in `ai_file_facts` (one row per
file; "Read again" replaces it). Job kind `read-file`, subject = file id.

**Fill custom fields:** the panel suggests a value only where a field of the task's project matches by name and type
(Money/Number ← amount; Text ← invoice/PO/supplier/reference by name words such as "PO", "invoice", "supplier",
"vendor", "reference"; Date ← invoice/due date by name; Dropdown ← an option whose label equals the found text;
Link/Yes-No never). The person sees "Cost: 1,250.000 OMR (was empty)" rows with ticks (an existing value is unticked),
then "Fill N fields" — one click. Never automatic. Saved through the normal task-field save (history "changed Cost
…") plus an audit row "Filled Cost from invoice.pdf with AI".

## Rules

- **Permissions:** the viewer must see the thing: comment/description/file → canViewTask;
  note/minutes → full meeting view (not the invitee view). Filling fields → may edit the task. Client accounts never
  reach these routes (the guard's client allow-list). Someone who can't see it gets 404.
- **Switches:** System Settings → AI → "AI buttons" card: "Translate with AI" and "Read files with AI" (`aiFeature.translate`,
  `aiFeature.readFiles`, on by default). Off, or no chat model: the buttons don't show; the API says so (409
  `AI_FEATURE_OFF`). Read files also needs nothing more: without an OCR model scans/photos say "No OCR model is set up".
- **Status:** `GET /ai/files/status` → `{ translate, readFiles }` (switch on, a chat model ready; translate also needs an Arabic user).
- **Size:** the website's new parts are one lazy chunk (`components/ai-files/*`); the main chunk gets a tiny context
  and two lazy hooks.
- **Look:** works on a phone, light and dark, 44 px touch targets on coarse pointers.

## API

    GET  /ai/files/status
    POST /ai/translate            { kind: comment|task|note, id, target?: en|ar, retry? } → { status: done, text, target } | { status: working } | 404/409/429
    POST /meetings/:id/minutes/translate { target?, retry? } → as /ai/translate (full meeting view; Arabic users)
    GET  /ai/files/:fileId/facts
    POST /ai/files/:fileId/read   { again?, retry? } → { status: done, facts, suggestions } | { status: working } | { status: failed, message }
    POST /ai/files/:fileId/fill   { fieldIds: [...] } → { fields }   (only suggested fields; audit)
    GET  /meetings/:id/minutes.pdf?translation=ar|en
