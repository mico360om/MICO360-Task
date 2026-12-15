import { describe, it, expect } from 'vitest';
import { reportSheets, type ReportBundle, type ReportMeta } from './report-export';
import { exportFieldColumns } from './report-fields';

// Custom task fields (15 Dec 2026): the task list export has one column per field of the exported tasks' projects.
const meta: ReportMeta = { title: 'Tasks report', generatedAt: new Date('2026-12-15T06:00:00Z'), timeZone: 'Asia/Muscat', generatedBy: 'Ada', projectName: null, memberName: null, from: '2026-12-01', to: '2026-12-15' };
const row = (key: string, fields: NonNullable<ReportBundle['tasks'][number]['fields']>) => ({
  key, title: key, projectName: 'Contoso Tower', status: 'To do', category: 'TODO', priority: 'NORMAL', assignees: [], dueDate: null, completedAt: null, done: false, overdue: false, fields,
});
const site = { name: 'Site', type: 'TEXT', currency: null, position: 0 };
const cost = { name: 'Cost', type: 'MONEY', currency: 'OMR', position: 1 };
const when = { name: 'Delivered', type: 'DATE', currency: null, position: 2 };
const ok = { name: 'Paid', type: 'YES_NO', currency: null, position: 3 };

describe('task fields in the task list export', () => {
  it('names one column per field (money with its currency), in field order, the same name and kind once', () => {
    const cols = exportFieldColumns([
      row('A-1', [{ ...cost, value: '150.000' }]),
      row('B-1', [{ ...site, value: 'Rig 3' }, { ...cost, currency: 'USD', value: '12.50' }]),
    ]);
    expect(cols.map((c) => c.header)).toEqual(['Site', 'Cost (OMR)', 'Cost (USD)']);
  });

  it('adds the columns to the Tasks sheet: numbers as numbers, dates as dates, yes/no in words', () => {
    const bundle = { completion: { total: 0, completed: 0, onTime: 0, late: 0, unclassified: 0, onTimeRate: 0 }, status: {}, projects: [], workload: [], series: { from: '2026-12-01', to: '2026-12-15', points: [], velocity: [], velocityPerWeek: 0 }, tasks: [row('A-1', [{ ...site, value: 'Rig 3' }, { ...cost, value: '150.000' }, { ...when, value: '2026-12-15' }, { ...ok, value: 'yes' }]), row('A-2', [])] } as unknown as ReportBundle;
    const sheet = reportSheets(bundle, meta, ['tasks'])[0]!;
    const headers = sheet.columns.map((c) => c.header);
    expect(headers.slice(-4)).toEqual(['Site', 'Cost (OMR)', 'Delivered', 'Paid']);
    expect(sheet.rows[0]!.slice(-4)).toEqual(['Rig 3', 150, { date: '2026-12-15' }, 'Yes']);
    expect(sheet.rows[1]!.slice(-4)).toEqual([null, null, null, null]);
  });
});
