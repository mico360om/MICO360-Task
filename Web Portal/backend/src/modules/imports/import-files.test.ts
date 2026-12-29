import { describe, it, expect } from 'vitest';
import { inspectXlsx } from '../../lib/xlsx-inspect';
import { readImportFile } from './import-read';
import { problemRowsFile, templateFile, guardFormula } from './import-files';

describe('import files (3 Dec 2026)', () => {
  it('a template per kind: the columns and one example row, readable by the import itself', () => {
    const t = templateFile('tasks', 'xlsx');
    expect(t.fileName).toBe('MICO360 tasks import template.xlsx');
    const read = readImportFile(t.body, t.fileName);
    expect(read.headers).toEqual(['Title', 'Description', 'Assignees', 'Due date', 'Priority', 'Status', 'Tags', 'Checklist', 'Start date', 'Estimated hours', 'Categories']);
    expect(read.rows).toHaveLength(1);
    expect(read.rows[0]!.cells[0]).toBe('Inspect the Northwind site fence');
    expect(read.rows[0]!.cells[3]).toBe('2026-12-31');
    // A second sheet says what each column takes.
    const { sheets, text } = inspectXlsx(t.body);
    expect(sheets).toEqual(['Tasks', 'How to fill it in']);
    expect(text[1]!.join(' ')).toContain('Low, Normal, High or Urgent');
  });

  it('the users template has First name and Last name, not the Full name alternative; CSV too', () => {
    const t = templateFile('users', 'csv');
    expect(t.fileName).toBe('MICO360 users import template.csv');
    expect(t.contentType).toMatch(/text\/csv/);
    const read = readImportFile(t.body, t.fileName);
    expect(read.headers).toEqual(['First name', 'Last name', 'Email', 'Designation', 'Company', 'Role', 'Department', 'Birthday']);
    expect(read.rows[0]!.cells).toEqual(['Amal', 'Haddad', 'amal.haddad@contoso.com', 'Site Engineer', 'Contoso', 'Employee', 'Engineering', '15 March']);
  });

  it('guards cells a spreadsheet would run as a formula (plain numbers stay)', () => {
    expect(guardFormula('=HYPERLINK("http://x")')).toBe('\'=HYPERLINK("http://x")');
    expect(guardFormula('+1+1')).toBe("'+1+1");
    expect(guardFormula('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(guardFormula('-5')).toBe('-5');
    expect(guardFormula('Fence')).toBe('Fence');
  });

  it('the rows with problems: the file’s own columns, the row number and the problems; guarded; readable again', () => {
    const f = problemRowsFile({
      kind: 'tasks',
      headers: ['Title', 'Due'],
      rows: [
        { rowNumber: 3, cells: ['', '2026-12-31'], problems: ['No title.'] },
        { rowNumber: 7, cells: ['=cmd|calc', '31/02/2026'], problems: ['“31/02/2026” isn’t a real date.', 'Unknown assignee: Sam'] },
      ],
    });
    expect(f.fileName).toBe('MICO360 tasks to fix.xlsx');
    const { text } = inspectXlsx(f.body);
    expect(text[0]).toEqual(expect.arrayContaining(['Title', 'Due', 'Row', 'Problem', "'=cmd|calc", 'No title.', '“31/02/2026” isn’t a real date. Unknown assignee: Sam']));
    const again = readImportFile(f.body, f.fileName);
    expect(again.headers).toEqual(['Title', 'Due', 'Row', 'Problem']);
    expect(again.rows[1]!.cells[0]).toBe('=cmd|calc');
  });
});

// Arabic version (Dec 2026): the template's instructions in Arabic; the column names stay English (the import reads them).
describe('import template in Arabic', () => {
  it('Arabic sheets and instructions, English column names, still readable by the import', async () => {
    const t = templateFile('tasks', 'xlsx', 'ar');
    const x = inspectXlsx(t.body);
    expect(x.sheets).toEqual(['المهام', 'طريقة التعبئة']);
    expect(x.parts.get('xl/worksheets/sheet1.xml')!).toContain('rightToLeft="1"');
    expect(x.text[0]!.slice(0, 3)).toEqual(['Title', 'Description', 'Assignees']);
    expect(x.text[1]!.join(' ')).toContain('ما يجب إدخاله');
    const back = readImportFile(t.body, t.fileName);
    expect(back.headers.slice(0, 3)).toEqual(['Title', 'Description', 'Assignees']);
  });
});
