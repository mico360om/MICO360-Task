import { describe, it, expect } from 'vitest';
import { taskSheets, taskPdf, describeActivity, type TaskExportData } from './task-export';
import { inspectPdf } from '../../lib/pdf-inspect';

// Custom task fields (15 Dec 2026): a task's filled fields in its Excel and PDF, and their history lines.
const ctx = { generatedAt: new Date('2026-12-15T06:00:00Z'), timeZone: 'Asia/Muscat', generatedBy: 'Ada' };
const task = (over: Partial<TaskExportData> = {}): TaskExportData => ({
  key: 'MICO-42',
  title: 'مراجعة تقرير المبيعات الشهري — monthly sales review',
  description: 'Gather the figures from finance.\nCompare with last month and flag anything over 10%.',
  projectName: 'MICO360 Platform',
  projectCode: 'MICO',
  projectNumber: 'NWT-2026-014',
  projectColor: '#1E5A8B',
  projectIcon: null,
  status: 'In progress',
  category: 'IN_PROGRESS',
  priority: 'HIGH',
  startDate: new Date('2026-09-28T05:00:00Z'),
  dueDate: new Date('2026-10-05T00:00:00Z'),
  completedAt: null,
  createdAt: new Date('2026-09-28T05:00:00Z'),
  updatedAt: new Date('2026-09-30T10:00:00Z'),
  progress: 40,
  estimatedHours: 6,
  actualHours: 2.5,
  createdBy: 'Aisha Khan',
  assignees: ['Omar Ahmed', 'Sara Ahmed'],
  watchers: ['Bilal Ahmed'],
  tags: ['finance', 'monthly'],
  repeat: 'Repeats every month on the last Friday',
  overdue: false,
  isMilestone: false,
  meeting: null,
  externalContacts: [
    { name: 'Ahmed Al Said', company: 'Acme', designation: 'Site lead', email: 'ahmed@acme.com', phone: '+968 9912 3456', remarks: 'Call before 10 am' },
    { name: 'سالم الهنائي', company: null, designation: null, email: null, phone: null, remarks: null },
  ],
  checklist: [
    { text: 'Collect figures', done: true },
    { text: 'Write the summary', done: false },
  ],
  blockedBy: [{ id: 't40', key: 'MICO-40', title: 'Close the books', status: 'Done' }],
  blocks: [],
  attachments: [],
  comments: [{ id: 'c1', parentId: null, author: 'Omar Ahmed', at: new Date('2026-09-29T08:20:00Z'), body: 'Figures attached. أرقام سبتمبر جاهزة.', edited: false }],
  mentionable: ['omar', 'aisha', 'sara'],
  activity: [
    { at: new Date('2026-09-28T05:00:00Z'), who: 'Aisha Khan', action: 'CREATED', meta: { title: 'x' } },
    { at: new Date('2026-09-29T07:00:00Z'), who: 'Aisha Khan', action: 'ASSIGNED', meta: { assignee: 'Omar Ahmed' } },
    { at: new Date('2026-09-30T10:00:00Z'), who: 'Omar Ahmed', action: 'MOVED', meta: { from: 'To do', to: 'In progress' } },
  ],
  ...over,
});

const fields: [string, string][] = [
  ['Site', 'Rig 3'],
  ['Cost', '150.000 OMR'],
];

describe('task fields in a task’s export', () => {
  it('lists the filled fields in the Excel details', () => {
    const details = taskSheets(task({ fields }), ctx)[0]!;
    expect(details.rows).toContainEqual(['Site', 'Rig 3']);
    expect(details.rows).toContainEqual(['Cost', '150.000 OMR']);
  });

  it('prints a Task fields section in the PDF, only when there is something in it', () => {
    const text = inspectPdf(taskPdf(task({ fields }), ctx)).pages.flat();
    expect(text).toContain('Task fields');
    expect(text.some((l) => l.includes('Rig 3'))).toBe(true);
    expect(text.some((l) => l.includes('150.000 OMR'))).toBe(true);
    expect(inspectPdf(taskPdf(task(), ctx)).pages.flat()).not.toContain('Task fields');
  });

  it('words a field change as it was saved', () => {
    expect(describeActivity('FIELD_CHANGED', { text: 'changed Cost from 120.000 OMR to 150.000 OMR' })).toBe('Changed Cost from 120.000 OMR to 150.000 OMR');
  });
});
