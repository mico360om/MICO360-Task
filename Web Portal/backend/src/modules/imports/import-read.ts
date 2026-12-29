import { PreviewError, readSheetRows } from '../../lib/office-preview';

/**
 * Excel/CSV import (3 Dec 2026): an uploaded file → its header row and its data rows. The first filled row
 * is the header; empty rows are skipped; every row keeps the spreadsheet's own row number (header = 1 in a
 * file that starts at the top) so the preview can say "Row 7: …". Reading never runs anything in the file.
 */

/** The most data rows one import takes (owner's limit). */
export const MAX_IMPORT_ROWS = 1000;
/** The most columns read (the widest template has 8). */
export const MAX_IMPORT_COLUMNS = 40;
/** The largest file accepted. */
export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
/** The longest a cell may be (anything longer is cut; the field checks then refuse what is too long for them). */
const MAX_CELL = 32_767; // the most an Excel cell holds: a long description isn't cut without a word

export interface ImportRow {
  rowNumber: number;
  cells: string[];
}

export interface ImportFile {
  headers: string[];
  rows: ImportRow[];
}

/** Why a file can't be read, in words for the person. */
export class ImportFileError extends Error {}

const nf = new Intl.NumberFormat('en-US');

/** RFC 4180 CSV (quotes, doubled quotes, line breaks in quotes, CRLF or LF, a UTF-8 BOM); `;` when the header line uses it and no commas. */
export function parseCsv(input: string): string[][] {
  const text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  const firstLine = text.slice(0, text.search(/\r?\n|$/));
  const delimiter = !firstLine.includes(',') && firstLine.includes(';') ? ';' : ',';
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
      continue;
    }
    if (ch === '"' && cell === '') quoted = true;
    else if (ch === delimiter) {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

/** A cell as the import reads it: trimmed, cut at the cell limit, and our own formula guard (a leading ' before = + - @) taken off. */
function cleanCell(raw: string | undefined): string {
  let s = (raw ?? '').trim();
  if (/^'[=+\-@]/.test(s)) s = s.slice(1);
  return s.length > MAX_CELL ? s.slice(0, MAX_CELL) : s;
}

/** The file's rows (raw), with their row numbers; `more`: a row past the limit was there. */
function rawRows(buf: Buffer, fileName: string): { rows: ImportRow[]; more: boolean } {
  const ext = (fileName.split('.').pop() ?? '').toLowerCase();
  if (ext !== 'csv' && ext !== 'xlsx') throw new ImportFileError('Choose an Excel (.xlsx) or CSV (.csv) file.');
  if (buf.length === 0) throw new ImportFileError('The file is empty.');
  if (buf.length > MAX_IMPORT_BYTES) throw new ImportFileError('The file is larger than 5 MB. Split it into smaller files.');
  // Header + the limit + one more (to tell "too many" apart).
  const cap = MAX_IMPORT_ROWS + 2;
  if (ext === 'csv') {
    const all = parseCsv(buf.toString('utf8'));
    const rows: ImportRow[] = [];
    let more = false;
    all.forEach((cells, i) => {
      if (!cells.some((c) => c.trim())) return;
      if (rows.length >= cap) {
        more = true;
        return;
      }
      rows.push({ rowNumber: i + 1, cells: cells.slice(0, MAX_IMPORT_COLUMNS) });
    });
    return { rows, more };
  }
  try {
    const out = readSheetRows(buf, { maxRows: cap, maxCols: MAX_IMPORT_COLUMNS });
    return { rows: out.rows, more: out.more };
  } catch (err) {
    if (err instanceof PreviewError) throw new ImportFileError(err.message.replace('can’t be previewed', 'can’t be read').replace('to preview', 'to read'));
    throw new ImportFileError('The file looks damaged and can’t be read. Save it again from Excel and try once more.');
  }
}

/** An uploaded .xlsx or .csv → its headers and data rows (at most 1,000), refused in words when it can't be used. */
export function readImportFile(buf: Buffer, fileName: string): ImportFile {
  const { rows, more } = rawRows(buf, fileName);
  if (rows.length === 0) throw new ImportFileError('The file is empty.');
  const [head, ...data] = rows;
  let width = head!.cells.length;
  while (width > 0 && !head!.cells[width - 1]!.trim()) width--;
  const headers = head!.cells.slice(0, width).map((h) => cleanCell(h));
  if (data.length === 0) throw new ImportFileError('The file has a header row but no rows to import.');
  if (data.length > MAX_IMPORT_ROWS || more) {
    const count = more ? `more than ${nf.format(MAX_IMPORT_ROWS)}` : nf.format(data.length);
    throw new ImportFileError(`The file has ${count} rows. Import at most ${nf.format(MAX_IMPORT_ROWS)} at a time — split the file.`);
  }
  return {
    headers,
    rows: data.map((r) => ({ rowNumber: r.rowNumber, cells: Array.from({ length: width }, (_, i) => cleanCell(r.cells[i])) })),
  };
}
