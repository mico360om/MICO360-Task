import { describe, it, expect } from 'vitest';
import { buildXlsx } from '../../lib/xlsx-writer';
import { zip } from '../../lib/xlsx-writer';
import { parseCsv, readImportFile, ImportFileError, MAX_IMPORT_ROWS } from './import-read';

// Excel/CSV import (3 Dec 2026): a file → its header row and data rows, with the spreadsheet's own row numbers.
describe('parseCsv', () => {
  it('reads quoted cells, doubled quotes, line breaks inside quotes, CRLF and a BOM', () => {
    const text = '﻿Title,Description\r\n"Fix the gate, north side","Say ""now""\nplease"\r\nPaint wall,\r\n';
    expect(parseCsv(text)).toEqual([
      ['Title', 'Description'],
      ['Fix the gate, north side', 'Say "now"\nplease'],
      ['Paint wall', ''],
    ]);
  });

  it('uses semicolons when the header line has them and no commas (Excel in many countries)', () => {
    expect(parseCsv('Name;Email\nAmal;amal@contoso.test\n')).toEqual([
      ['Name', 'Email'],
      ['Amal', 'amal@contoso.test'],
    ]);
  });
});

describe('readImportFile', () => {
  it('reads a CSV: header row, data rows with their row numbers, empty rows skipped', () => {
    const csv = Buffer.from('Title,Priority\nFirst,High\n,\nSecond,Low\n', 'utf8');
    const out = readImportFile(csv, 'tasks.csv');
    expect(out.headers).toEqual(['Title', 'Priority']);
    expect(out.rows).toEqual([
      { rowNumber: 2, cells: ['First', 'High'] },
      { rowNumber: 4, cells: ['Second', 'Low'] },
    ]);
  });

  it('reads an .xlsx: the first sheet, numbers as their text, the header on the first filled row', () => {
    const buf = buildXlsx([{ name: 'Tasks', columns: [{ header: 'Title' }, { header: 'Due date', kind: 'date' }, { header: 'Hours', kind: 'number' }], rows: [['Pour slab', { date: '2026-12-31' }, 4], ['Order steel', null, null]] }]);
    const out = readImportFile(buf, 'tasks.xlsx');
    expect(out.headers).toEqual(['Title', 'Due date', 'Hours']);
    expect(out.rows[0]).toEqual({ rowNumber: 2, cells: ['Pour slab', '46387', '4'] });
    expect(out.rows[1]!.cells[0]).toBe('Order steel');
  });

  it('removes the apostrophe our own problem file puts before = + - @ (and trims cells)', () => {
    const out = readImportFile(Buffer.from("Title\n'=SUM(A1)\n  spaced  \n'plain\n", 'utf8'), 'x.csv');
    expect(out.rows.map((r) => r.cells[0])).toEqual(['=SUM(A1)', 'spaced', "'plain"]);
  });

  it('refuses other file types, empty files, files without data rows and damaged workbooks, in words', () => {
    expect(() => readImportFile(Buffer.from('x'), 'tasks.xls')).toThrow(ImportFileError);
    expect(() => readImportFile(Buffer.from('x'), 'tasks.xls')).toThrow('Choose an Excel (.xlsx) or CSV (.csv) file.');
    expect(() => readImportFile(Buffer.from(''), 'a.csv')).toThrow('The file is empty.');
    expect(() => readImportFile(Buffer.from('Title\n'), 'a.csv')).toThrow('The file has a header row but no rows to import.');
    expect(() => readImportFile(Buffer.from('not a zip'), 'a.xlsx')).toThrow('The file looks damaged');
    const noSheet = zip([{ name: 'hello.txt', data: Buffer.from('hi') }], new Date());
    expect(() => readImportFile(noSheet, 'a.xlsx')).toThrow('The file is empty.');
  });

  it(`refuses more than ${MAX_IMPORT_ROWS} data rows`, () => {
    const lines = ['Title', ...Array.from({ length: MAX_IMPORT_ROWS + 1 }, (_, i) => `Task ${i}`)];
    expect(() => readImportFile(Buffer.from(lines.join('\n')), 'a.csv')).toThrow('The file has 1,001 rows. Import at most 1,000 at a time — split the file.');
    const ok = readImportFile(Buffer.from(lines.slice(0, MAX_IMPORT_ROWS + 1).join('\n')), 'a.csv');
    expect(ok.rows).toHaveLength(MAX_IMPORT_ROWS);
  });

  it('pads short rows to the header width and drops cells past the last header', () => {
    const out = readImportFile(Buffer.from('A,B,C\n1\n1,2,3,4\n'), 'a.csv');
    expect(out.rows.map((r) => r.cells)).toEqual([
      ['1', '', ''],
      ['1', '2', '3'],
    ]);
  });
});
