import { foldText, normalizeForSearch } from './text-normalize';

/**
 * The text side of task search: the one normalised document a task is indexed under, and — for the
 * results — where the words are in a field's text as shown, with a ~140-character snippet around
 * them. The same normaliser (text-normalize) runs on both sides, so what the index finds the
 * highlighter finds too.
 */

/**
 * Bump when what goes into the document (or how it is normalised) changes: every task is re-indexed.
 * 2 (1.23): the description is also kept on its own (`lead`).
 */
export const SEARCH_INDEX_VERSION = 2;

/** A very long task (thousands of comments) is indexed up to this many characters. */
export const MAX_DOC_CHARS = 2_000_000;

export interface SearchContact {
  name: string;
  company: string | null;
  designation: string | null;
  email: string | null;
  phone: string | null;
  remarks: string | null;
}

/** Everything a task can be found by (live comments only — never deleted ones). */
export interface TaskSearchSource {
  key: string;
  /** Keys it had before it moved to another project. */
  formerKeys: string[];
  title: string;
  description: string | null;
  /** Comments and replies that are not deleted. */
  comments: { body: string }[];
  /** Checklist items (a task's "subtasks"), live ones only. */
  checklist: { text: string }[];
  /** 1.23.3: its checklists' titles (live ones). */
  lists?: { title: string }[];
  assignees: { firstName: string; lastName: string; username: string }[];
  contacts: SearchContact[];
  tags: { name: string }[];
  files: { filename: string }[];
  /** Custom task fields (15 Dec 2026): its filled fields (live ones), the value as people read it. */
  fields?: { name: string; value: string; raw?: string }[];
}

/** A field as search reads it: "Cost: 98,765.000 OMR (98765.000)" — the stored form too when it reads differently. */
export function fieldSearchText(f: { name: string; value: string; raw?: string }): string {
  return `${f.name}: ${f.value}${f.raw && f.raw !== f.value ? ` (${f.raw})` : ""}`;
}

export interface SearchDocument {
  /** "\n" + each key on its own line + "\n" + the title: a key equal to the query is "\n<key>\n". */
  head: string;
  /** The head, then every other field, one item per line (so a phrase never runs from one into the next). */
  doc: string;
  /** 1.23: the description alone (a match there ranks above one in a comment). */
  lead: string;
}

const personName = (p: { firstName: string; lastName: string }) => `${p.firstName ?? ''} ${p.lastName ?? ''}`;

/** The searchable text of a task, normalised (case, Arabic letter forms, diacritics, spaces). */
export function buildSearchDocument(src: TaskSearchSource): SearchDocument {
  const keys = [src.key, ...src.formerKeys].map(normalizeForSearch).filter(Boolean);
  const head = `\n${keys.join('\n')}\n${normalizeForSearch(src.title)}`;
  const items: (string | null | undefined)[] = [
    src.description,
    ...src.comments.map((c) => c.body),
    ...(src.lists ?? []).map((l) => l.title),
    ...src.checklist.map((i) => i.text),
    ...src.assignees.flatMap((a) => [personName(a), a.username]),
    ...src.contacts.flatMap((c) => [c.name, c.company, c.designation, c.email, c.phone, c.remarks]),
    ...src.tags.map((t) => t.name),
    ...src.files.map((f) => f.filename),
    ...(src.fields ?? []).map(fieldSearchText),
  ];
  const body = items.map(normalizeForSearch).filter(Boolean).join('\n');
  const doc = body ? `${head}\n${body}` : head;
  return { head, doc: doc.length > MAX_DOC_CHARS ? doc.slice(0, MAX_DOC_CHARS) : doc, lead: normalizeForSearch(src.description) };
}

/** A field's text as the results show it: on one line, spaces collapsed. */
export function displayText(raw: string | null | undefined): string {
  return String(raw ?? '').replace(/\s+/g, ' ').trim();
}

/** [start, end) in a string's UTF-16 positions — what the apps highlight. */
export interface TextRange {
  start: number;
  end: number;
}

/**
 * The shown text folded as the index folds it, with where each folded character came from: a letter
 * and the marks on it fold together, so a match can be mapped back onto the text as shown.
 *
 * 1.58.1 (live Error log, 27 Dec 2026): its time grows with the text's length, never faster. The folded
 * text was read back after every letter, which copied all of it each time: one long file held the server
 * for most of a second, a search that found a few of them for 3–4 s. Each different letter is folded once.
 */
function foldWithMap(shown: string): { text: string; from: number[]; to: number[] } {
  const parts: string[] = [];
  const from: number[] = [];
  const to: number[] = [];
  const foldedAs = new Map<string, string[]>();
  let afterSpace = true; // nothing yet, or the last folded character is a space: another one is left out
  let at = 0;
  for (const [cluster] of shown.matchAll(/\P{M}\p{M}*|\p{M}+/gsu)) {
    const end = at + cluster.length;
    let folded = foldedAs.get(cluster);
    if (!folded) {
      folded = [...foldText(cluster)].map((ch) => (/\s/.test(ch) ? ' ' : ch));
      foldedAs.set(cluster, folded);
    }
    for (const c of folded) {
      if (c === ' ' && afterSpace) continue;
      for (let k = 0; k < c.length; k++) {
        from.push(at);
        to.push(end);
      }
      parts.push(c);
      afterSpace = c === ' ';
    }
    at = end;
  }
  return { text: parts.join(''), from, to };
}

/** Every place each (normalised) term appears in the shown text, sorted, overlapping ones merged. */
export function findRanges(shown: string, terms: string[]): TextRange[] {
  if (!shown) return [];
  const folded = foldWithMap(shown);
  const found: TextRange[] = [];
  for (const term of terms) {
    if (!term) continue;
    for (let i = folded.text.indexOf(term); i >= 0; i = folded.text.indexOf(term, i + 1)) {
      found.push({ start: folded.from[i]!, end: folded.to[i + term.length - 1]! });
    }
  }
  found.sort((a, b) => a.start - b.start || a.end - b.end);
  const merged: TextRange[] = [];
  for (const r of found) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

/** True when every term is in the text (normalised as the index is). */
export function hasAllTerms(text: string | null | undefined, terms: string[]): boolean {
  const n = normalizeForSearch(text);
  return terms.every((t) => n.includes(t));
}

const isLowSurrogate = (s: string, i: number) => {
  const c = s.charCodeAt(i);
  return c >= 0xdc00 && c <= 0xdfff;
};
const isMark = (s: string, i: number) => /\p{M}/u.test(s[i] ?? '');

/** How close to a word's end a cut may move to avoid splitting it. */
const WORD_SLACK = 16;

/**
 * About `width` characters of the shown text around its first match ("…" where it is cut, at a
 * space where one is near), and the matches inside it in the snippet's own positions.
 */
export function snippetAround(shown: string, ranges: TextRange[], width = 140): { snippet: string; ranges: TextRange[] } {
  if (shown.length <= width) return { snippet: shown, ranges: ranges.map((r) => ({ ...r })) };
  const first = ranges[0];
  let start = 0;
  if (first) {
    const room = Math.max(0, width - (first.end - first.start));
    start = Math.max(0, Math.min(first.start - Math.floor(room / 3), shown.length - width));
  }
  let end = Math.min(shown.length, start + width);
  if (start > 0) {
    const space = shown.indexOf(' ', start);
    if (space >= 0 && space - start < WORD_SLACK && (!first || space < first.start)) start = space + 1;
  }
  if (end < shown.length) {
    const space = shown.lastIndexOf(' ', end);
    if (space > start && end - space < WORD_SLACK && (!first || space >= first.end)) end = space;
  }
  // Never cut a character in two: not inside an emoji's pair of halves, not between a letter and its marks.
  while (start > 0 && start < end && (isLowSurrogate(shown, start) || isMark(shown, start))) start += 1;
  while (end < shown.length && end > start && (isLowSurrogate(shown, end) || isMark(shown, end))) end -= 1;
  const lead = start > 0 ? '…' : '';
  const snippet = `${lead}${shown.slice(start, end).trim()}${end < shown.length ? '…' : ''}`;
  const trimmedLead = shown.slice(start, end).length - shown.slice(start, end).trimStart().length;
  const shift = lead.length - start - trimmedLead;
  const inside: TextRange[] = [];
  const bodyEnd = snippet.length - (end < shown.length ? 1 : 0);
  for (const r of ranges) {
    const s = Math.max(r.start + shift, lead.length);
    const e = Math.min(r.end + shift, bodyEnd);
    if (e > s) inside.push({ start: s, end: e });
  }
  return { snippet, ranges: inside };
}
