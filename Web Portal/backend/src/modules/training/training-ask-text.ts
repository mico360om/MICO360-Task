import { noteText } from '../../lib/rich-text';
import { foldText } from '../search/text-normalize';
import { cutChars, wellFormed } from '../ai/ai-text';
import { starterText } from './starter/starter-locale';

/**
 * Learning Hub helper (owner, 26 Dec 2026): the words of a course's lessons, and which of them a question is about.
 * No index and no embeddings: a course is a few hundred short texts, so they are read and scored as asked. A
 * built-in lesson is matched in English and in its Arabic (what an Arabic learner is shown), whichever is asked in.
 */

/** A lesson as the helper reads it: its introduction and, for a guide, its steps. Never a quiz. */
export interface HelperLesson {
  id: string;
  title: string;
  body: string | null;
  steps: { id: string; title: string | null; body: string | null }[];
}

/** A short part of a lesson: of its introduction (no step) or of one step. A long text is several pieces. */
export interface Piece {
  lesson: number;
  /** The step's place in the lesson; null: the introduction. */
  step: number | null;
  /** Both languages' words, folded, for the scoring. */
  titleWords: string[];
  words: string[];
  /** What the model reads. */
  text: string;
}

const PIECE_MAX = 1_200;
/** At most this much stored text is read per question, shared evenly by the lessons (the built-in course is a tenth of it). */
const READ_MAX = 1_000_000;

/** The question is in Arabic letters. */
export const isArabic = (text: string): boolean => /[\u0600-\u06FF]/.test(text);

const STOP = new Set(
  (
    'a an and are as at be been but by can could did do does for from get had has have how i if in into is it its me my of on or our ' +
    'should so that the their them then there these they this to us was we were what when where which who whom why will with would you your please tell ' +
    'في من على الى إلى عن مع هل ما ماذا كيف متى اين أين لماذا هذا هذه ذلك التي الذي ان أن او أو لا انا أنا هو هي يمكن يمكنني استطيع أستطيع اريد أريد كل قد ثم لي'
  )
    .split(' ')
    .map(foldText),
);

/** A word without its common endings (English) or its joined article and prefixes (Arabic): "tasks" = "task", "المهام" = "مهام". */
function stem(word: string): string {
  if (isArabic(word)) {
    const w = word.replace(/^(?:وال|بال|فال|كال|لل|ال)(?=.{3})/, '');
    return w.length > 4 ? w.replace(/(?:ات|ها|ين|ون|ه)$/, '') : w;
  }
  if (word.length > 5 && word.endsWith('ing')) return word.slice(0, -3).replace(/(.)\1$/, '$1');
  if (word.length > 4 && word.endsWith('ies')) return `${word.slice(0, -3)}y`;
  if (word.length > 4 && word.endsWith('ed')) return word.slice(0, -2).replace(/(.)\1$/, '$1');
  if (word.length > 4 && /(?:ss|sh|ch|x)es$/.test(word)) return word.slice(0, -2);
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}
/** "create" and "creating", "assignee" and "assign" come out alike. */
const trimE = (w: string) => (w.length > 4 && w.endsWith('e') ? w.slice(0, -1) : w);

/** The words a text says that are worth matching. */
export function wordsOf(text: string): string[] {
  return (foldText(text).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 1 && !STOP.has(w)).map((w) => trimE(stem(w)));
}

/** Text for the model: plain, well formed, and unable to close (or open) the fences or pass for one of the list's marks. */
export function asData(text: string): string {
  return wellFormed(text)
    .replace(/<\s*\/?\s*(lessons|question)\s*>/gi, '($1)')
    .replace(/\[(?=\s*L\s*\d)/gi, '(');
}

const plain = (html: string | null) => (html ? noteText({ body: html, bodyFormat: 'RICH' }).trim() : '');

/** A long text in pieces, cut where a line or a sentence ends. */
function split(text: string): string[] {
  const out: string[] = [];
  let rest = text;
  while (rest.length > PIECE_MAX) {
    const head = rest.slice(0, PIECE_MAX);
    const at = Math.max(head.lastIndexOf('\n'), head.lastIndexOf('. '), head.lastIndexOf('؟ '), head.lastIndexOf('? '));
    const part = at > PIECE_MAX / 3 ? rest.slice(0, at + 1) : cutChars(rest, PIECE_MAX);
    out.push(part.trim());
    rest = rest.slice(part.length).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** Every piece of the lessons, in course order; `lang` is the language a built-in text is given to the model in. */
export function piecesOf(lessons: readonly HelperLesson[], lang: 'en' | 'ar'): Piece[] {
  const out: Piece[] = [];
  const share = Math.floor(READ_MAX / Math.max(1, lessons.length));
  let room = share;
  const add = (lesson: number, step: number | null, stored: string | null, html: string | null) => {
    const title = stored ?? '';
    const read = html && html.length > room ? cutChars(html, room) : html;
    room -= read?.length ?? 0;
    const en = plain(read);
    const arHtml = read ? starterText(read, 'ar') : null;
    const ar = arHtml === read ? en : plain(arHtml);
    const arTitle = starterText(title, 'ar');
    const titleWords = [...wordsOf(title), ...(arTitle === title ? [] : wordsOf(arTitle))];
    const shown = split(lang === 'ar' ? ar : en);
    const other = ar === en ? [] : wordsOf(lang === 'ar' ? en : ar);
    // A step that is only a title still says something.
    for (const text of shown.length ? shown : ['']) out.push({ lesson, step, titleWords, words: [...wordsOf(text), ...other], text: asData(text) });
  };
  lessons.forEach((l, i) => {
    room = share;
    add(i, null, l.title, l.body);
    l.steps.forEach((s, k) => add(i, k, s.title, s.body));
  });
  return out;
}

/** The same word, or one that starts with the other (four letters or more in common). */
const same = (a: string, b: string) => a === b || (a.length >= 4 && b.startsWith(a)) || (b.length >= 4 && a.startsWith(b));

/** How well each piece fits the question: rare words count more, words in a title more still. */
export function scorePieces(question: string, pieces: readonly Piece[]): { scores: number[]; matched: number; asked: number } {
  const asked = [...new Set(wordsOf(question))].slice(0, 40);
  const scores = pieces.map(() => 0);
  let matched = 0;
  for (const q of asked) {
    const hits = pieces.map((p) => ({ title: p.titleWords.some((w) => same(w, q)), body: p.words.reduce((n, w) => n + (same(w, q) ? 1 : 0), 0) }));
    const found = hits.filter((h) => h.title || h.body).length;
    if (!found) continue;
    matched += 1;
    const rare = Math.log(1 + pieces.length / found);
    hits.forEach((h, i) => {
      scores[i]! += rare * ((h.title ? 3 : 0) + (h.body ? 1 + Math.log(h.body) : 0));
    });
  }
  return { scores, matched, asked: asked.length };
}

const titleIn = (title: string, lang: 'en' | 'ar') => asData(starterText(title, lang).replace(/\s+/g, ' ').trim());

/** The pieces as the model reads them: "[L3] Lesson: …", then "[L3.2] Step 2: …" — the marks it may name as its source. */
export function listed(lessons: readonly HelperLesson[], pieces: readonly Piece[], lang: 'en' | 'ar'): string {
  const lines: string[] = [];
  let lesson = -1;
  let step: number | null = null;
  for (const p of pieces) {
    const l = lessons[p.lesson]!;
    if (p.lesson !== lesson) {
      lines.push(`${lines.length ? '\n' : ''}[L${p.lesson + 1}] Lesson: ${titleIn(l.title, lang)}`);
      lesson = p.lesson;
      step = null;
    }
    if (p.step !== null && p.step !== step) {
      lines.push(`[L${p.lesson + 1}.${p.step + 1}] Step ${p.step + 1}${l.steps[p.step]!.title ? `: ${titleIn(l.steps[p.step]!.title!, lang)}` : ''}`);
      step = p.step;
    }
    if (p.text) lines.push(p.text);
  }
  return lines.join('\n');
}

/** What a piece costs in the list, its headings included (a little over). */
const costOf = (lessons: readonly HelperLesson[], p: Piece) => p.text.length + 40 + (p.step === null ? 0 : (lessons[p.lesson]!.steps[p.step]!.title?.length ?? 0));

/**
 * The pieces to read within `budget` characters: all of them when they fit; else the lesson the person is on (a
 * part of it), any lessons named in `first` (the model's own pick by title), then the best-scoring lessons, each
 * with its best parts. In course order.
 */
export function choosePieces(o: { lessons: readonly HelperLesson[]; pieces: readonly Piece[]; scores: readonly number[]; current: number; budget: number; first?: readonly number[] }): Piece[] {
  const { lessons, pieces, scores, budget } = o;
  const headings = (i: number) => lessons[i]!.title.length + 40;
  const total = pieces.reduce((n, p) => n + costOf(lessons, p), 0) + lessons.reduce((n, _l, i) => n + headings(i), 0);
  if (total <= budget) return [...pieces];
  const byLesson = new Map<number, number[]>();
  pieces.forEach((p, i) => byLesson.set(p.lesson, [...(byLesson.get(p.lesson) ?? []), i]));
  const best = (l: number) => Math.max(...byLesson.get(l)!.map((i) => scores[i]!));
  const ranked = [...byLesson.keys()].filter((l) => best(l) > 0).sort((a, b) => best(b) - best(a) || a - b);
  const taken = new Set<number>();
  let left = budget;
  const take = (l: number, share: number) => {
    if (!byLesson.has(l)) return;
    let room = Math.min(left, share) - headings(l);
    for (const i of [...byLesson.get(l)!].sort((a, b) => scores[b]! - scores[a]! || a - b)) {
      const cost = costOf(lessons, pieces[i]!);
      if (taken.has(i) || cost > room) continue;
      taken.add(i);
      room -= cost;
      left -= cost;
    }
    left -= headings(l);
  };
  take(o.current, Math.floor(budget / 5));
  for (const l of o.first ?? []) take(l, Math.floor(budget / 4));
  for (const l of ranked) {
    if (left < 400) break;
    take(l, Math.floor(budget / 4));
  }
  return pieces.filter((_p, i) => taken.has(i));
}
