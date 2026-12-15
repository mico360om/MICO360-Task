import { dayFromWords, foldedWords, matchPerson, splitTrailingDay, type NamedPerson } from './meeting-ai-words';

/**
 * AI for meetings — action items from notes (owner item 9, 16 Dec 2026). Suggestions only: nothing is made until a
 * person clicks Create. Two readers of the same notes:
 * - the rules (instant, no AI): "Omar – send the drawings – Thursday", "Action: …", "@Omar …", "Omar to …",
 *   an action-type note without a task, and the Arabic forms ("إجراء: …");
 * - the AI (a background job): its answer is held to ACTION_ITEMS_SCHEMA and checked again here — owners must be
 *   people of the meeting, days must be real days, repeats and items already on the meeting are dropped.
 */

export interface SuggestionNote {
  id: string;
  /** The note's words (a formatted note's plain text). */
  text: string;
  type: string;
  /** A task was already made from it. */
  taskId: string | null;
}

export interface SuggestionInput {
  /** The meeting's day (YYYY-MM-DD, its own time zone): "Thursday" is the next Thursday after it. */
  meetingDay: string;
  /** Who may own an action item: the organizer and the invited staff (id and display name). */
  people: NamedPerson[];
  notes: SuggestionNote[];
  /** The meeting's action items already there (their words). */
  existing: string[];
  /** For the AI's prompt. */
  title?: string;
  agenda?: string[];
  weekStart?: number;
}

export interface ActionSuggestion {
  /** Stable for the same words from the same note (the page's list key; Create's "already made" check). */
  key: string;
  text: string;
  ownerId: string | null;
  ownerName: string | null;
  /** YYYY-MM-DD or null. */
  due: string | null;
  noteId: string | null;
  source: 'rules' | 'ai';
}

export const MAX_SUGGESTIONS = 15;
const MAX_TEXT = 300;
/** The notes sent to the AI: at most this many characters each and in all (the provider's conversation limit). */
const NOTE_CHARS = 1500;
const NOTES_CHARS = 12_000;

const BULLET = /^\s*(?:[-*•·▪►]|\d{1,2}[.)])\s+/;
const PREFIX = /^(?:action(?:\s+item)?s?|todo|to do|ai|إجراء|اجراء|مهمة|مهمه)\s*[:：\-–—]\s*/i;
const DASH = /\s+[–—-]\s+/;
const TO_DO = /^(.{1,40}?)\s+(?:to|will|should|must|needs to|has to|shall)\s+(.+)$/i;
const MENTION = /^@(\S+)(?:\s+(\S+))?\s+(.+)$/;

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const isDay = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T12:00:00Z`).toISOString().slice(0, 10) === v;
/** "send the drawings" → "Send the drawings" (Latin only; Arabic has no capitals). */
const sentence = (s: string) => {
  const t = s.trim().replace(/\s+/g, ' ').replace(/[.;,،]+$/, '').slice(0, MAX_TEXT);
  return t ? t.charAt(0).toLocaleUpperCase('en') + t.slice(1) : t;
};

interface Found {
  text: string;
  owner: NamedPerson | null;
  due: string | null;
}

/** One line of a note read by the rules: an action, or null. */
function readLine(raw: string, input: SuggestionInput, actionNote: boolean): Found | null {
  const opts = { weekStart: input.weekStart };
  let line = raw.replace(BULLET, '').trim();
  if (line.length < 3) return null;
  let strong = actionNote;
  if (PREFIX.test(line)) {
    strong = true;
    line = line.replace(PREFIX, '').trim();
  }
  let owner: NamedPerson | null = null;
  let due: string | null = null;
  let text: string | null = null;

  const parts = line.split(DASH).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const who = matchPerson(parts[0]!, input.people);
    const dayLast = dayFromWords(parts[parts.length - 1]!, input.meetingDay, opts);
    // "Layla – call the client – tomorrow": three parts, the first a short name nobody here has — the owner is left empty.
    const unknownName = !who && !!dayLast && parts.length >= 3 && parts[0]!.split(/\s+/).length <= 3;
    const rest = who || unknownName ? parts.slice(1) : parts;
    const last = rest.length > 1 ? dayLast : null;
    // "Someone – does a thing – when", or "Omar – does a thing": a known person first, or a day last.
    if (who || (last && parts.length >= 3) || strong) {
      owner = who;
      due = last;
      text = (last ? rest.slice(0, -1) : rest).join(' – ');
      if (!who && !last && !strong) text = null;
    }
  }
  if (text === null) {
    const m = MENTION.exec(line);
    if (m) {
      const two = m[2] ? matchPerson(`${m[1]} ${m[2]}`, input.people) : null;
      const one = matchPerson(m[1]!, input.people);
      if (two) [owner, text] = [two, m[3]!];
      else if (one) [owner, text] = [one, `${m[2] ? `${m[2]} ` : ''}${m[3]}`];
    }
  }
  if (text === null) {
    const m = TO_DO.exec(line);
    const who = m ? matchPerson(m[1]!, input.people) : null;
    if (who) [owner, text] = [who, m![2]!];
  }
  if (text === null && strong) text = line;
  if (text === null) return null;
  if (!due) {
    const split = splitTrailingDay(text, input.meetingDay, opts);
    text = split.text;
    due = split.day;
  }
  text = sentence(text);
  return text.length >= 3 ? { text, owner, due } : null;
}

/** A suggestion's key: its note and its words (folded). */
const keyOf = (noteId: string | null, text: string) => `${noteId ?? '-'}:${foldedWords(text)}`;

/** Drop repeats (the same words) and what the meeting already has; at most MAX_SUGGESTIONS. */
function settle(list: ActionSuggestion[], existing: string[]): ActionSuggestion[] {
  const seen = new Set(existing.map(foldedWords));
  const out: ActionSuggestion[] = [];
  for (const s of list) {
    const words = foldedWords(s.text);
    if (!words || seen.has(words)) continue;
    seen.add(words);
    out.push(s);
    if (out.length >= MAX_SUGGESTIONS) break;
  }
  return out;
}

/** The rules' suggestions, in note order. */
export function ruleSuggestions(input: SuggestionInput): ActionSuggestion[] {
  const found: ActionSuggestion[] = [];
  for (const note of input.notes) {
    if (note.taskId) continue;
    const lines = note.text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    const action = note.type === 'ACTION';
    lines.forEach((line, i) => {
      // An action-type note: its first line is the action even without a pattern.
      const f = readLine(line, input, action && i === 0);
      if (f) found.push({ key: keyOf(note.id, f.text), text: f.text, ownerId: f.owner?.id ?? null, ownerName: f.owner?.name ?? null, due: f.due, noteId: note.id, source: 'rules' });
    });
  }
  return settle(found, input.existing);
}

/** The AI's answer (ACTION_ITEMS_SCHEMA), checked: owners from the list, real days, its note by number. */
export function readAiSuggestions(answer: unknown, input: SuggestionInput): ActionSuggestion[] {
  const items = answer && typeof answer === 'object' ? (answer as { items?: unknown }).items : null;
  if (!Array.isArray(items)) return [];
  const byId = new Map(input.people.map((p) => [p.id, p]));
  const list: ActionSuggestion[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const v = raw as Record<string, unknown>;
    const text = typeof v.text === 'string' ? sentence(v.text) : '';
    if (text.length < 3) continue;
    const owner = typeof v.ownerId === 'string' ? (byId.get(v.ownerId) ?? null) : null;
    const n = typeof v.noteNumber === 'number' && Number.isInteger(v.noteNumber) ? v.noteNumber : null;
    const noteId = n !== null && n >= 1 && n <= input.notes.length ? input.notes[n - 1]!.id : null;
    list.push({ key: keyOf(noteId, text), text, ownerId: owner?.id ?? null, ownerName: owner?.name ?? null, due: isDay(v.due) ? v.due : null, noteId, source: 'ai' });
  }
  return settle(list, input.existing);
}

/** The AI's instructions and the meeting's facts (nothing else is sent). */
export function actionSuggestionPrompt(input: SuggestionInput): { system: string; prompt: string } {
  const system = [
    'You find the action items in a business meeting’s notes: something a person has to do, with who and by when when the notes say so.',
    'Use only what the notes say: never invent people, tasks, dates or numbers. Leave out what is only discussion or information.',
    'Write each action as a short instruction (under 15 words), in the language of the note it comes from (Arabic or English).',
    'ownerId: the id of a person from the people list, only when the note names that person; otherwise null.',
    'due: YYYY-MM-DD when the note says when (count weekdays and "tomorrow" from the meeting day); otherwise null.',
    'noteNumber: the number of the note it comes from.',
    `At most ${MAX_SUGGESTIONS} items. Leave out anything listed under "Already action items".`,
    'Reply with ONLY JSON: {"items": [{"text": string, "ownerId": string or null, "due": string or null, "noteNumber": number or null}]}.',
  ].join('\n');
  let room = NOTES_CHARS;
  const notes: string[] = [];
  input.notes.forEach((n, i) => {
    if (room <= 0) return;
    const text = n.text.replace(/\s+\n/g, '\n').trim().slice(0, Math.min(NOTE_CHARS, room));
    room -= text.length;
    notes.push(`${i + 1}. ${text}`);
  });
  const weekday = WEEKDAY_NAMES[new Date(`${input.meetingDay}T12:00:00Z`).getUTCDay()];
  const prompt = [
    input.title ? `Meeting: ${input.title.slice(0, 300)}` : '',
    `Meeting day: ${input.meetingDay} (${weekday})`,
    input.agenda?.length ? `Agenda:\n${input.agenda.slice(0, 30).map((a) => `- ${a.slice(0, 200)}`).join('\n')}` : '',
    `People (id | name):\n${input.people.slice(0, 100).map((p) => `${p.id} | ${p.name.slice(0, 80)}`).join('\n') || 'none'}`,
    input.existing.length ? `Already action items:\n${input.existing.slice(0, 50).map((e) => `- ${e.slice(0, 200)}`).join('\n')}` : '',
    `Notes:\n${notes.join('\n') || 'none'}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return { system, prompt };
}
