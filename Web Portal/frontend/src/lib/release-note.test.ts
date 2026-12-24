import { describe, expect, it } from 'vitest';
import { noteParts, readReleaseNote } from './release-note';

describe('release notes', () => {
  it('takes the stars away and remembers what is bold', () => {
    const note = readReleaseNote('**All files:** **Excel** — titles. **CSV** — words.');
    expect(note.text).toBe('All files: Excel — titles. CSV — words.');
    expect(note.bold.map((b) => note.text.slice(b.start, b.end))).toEqual(['All files:', 'Excel', 'CSV']);
  });

  it('leaves a line without marks, and a lone **, as typed', () => {
    expect(readReleaseNote('A plain change.')).toEqual({ text: 'A plain change.', bold: [] });
    expect(readReleaseNote('2 ** 3 is 8').text).toBe('2 ** 3 is 8');
  });

  it('shares a searched word between bold and plain parts', () => {
    const note = readReleaseNote('**Long PDFs:** made faster');
    expect(noteParts(note, [{ start: 5, end: 15 }])).toEqual([
      { text: 'Long PDFs:', bold: true, ranges: [{ start: 5, end: 10 }] },
      { text: ' made faster', bold: false, ranges: [{ start: 0, end: 5 }] },
    ]);
  });
});
