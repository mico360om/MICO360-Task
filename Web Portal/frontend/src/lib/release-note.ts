import type { HighlightRange } from './search-highlight';

/** A change as people read it: the words without their marks, and which of them are bold. */
export interface ReleaseNote {
  text: string;
  bold: HighlightRange[];
}

/** A line of the changelog, where **words** between double stars are bold. A lone ** stays as typed. */
export function readReleaseNote(source: string): ReleaseNote {
  const bold: HighlightRange[] = [];
  let text = '';
  let from = 0;
  for (const m of source.matchAll(/\*\*([^*\s](?:[^*]*[^*\s])?)\*\*/g)) {
    text += source.slice(from, m.index);
    bold.push({ start: text.length, end: text.length + m[1]!.length });
    text += m[1]!;
    from = m.index + m[0].length;
  }
  return { text: text + source.slice(from), bold };
}

export interface NotePart {
  text: string;
  bold: boolean;
  /** The searched words inside this part, counted from its own start. */
  ranges: HighlightRange[];
}

/** The note cut where bold starts and ends, each part with its share of the searched words. */
export function noteParts(note: ReleaseNote, ranges: HighlightRange[] = []): NotePart[] {
  const parts: NotePart[] = [];
  const add = (start: number, end: number, bold: boolean) => {
    if (end <= start) return;
    parts.push({
      text: note.text.slice(start, end),
      bold,
      ranges: ranges.filter((r) => r.start < end && r.end > start).map((r) => ({ start: Math.max(r.start, start) - start, end: Math.min(r.end, end) - start })),
    });
  };
  let at = 0;
  for (const b of note.bold) {
    add(at, b.start, false);
    add(b.start, b.end, true);
    at = b.end;
  }
  add(at, note.text.length, false);
  return parts;
}
