import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { inspectPdf } from '../../lib/pdf-inspect';
import { buildProjectMeetingsOverview } from '../meetings/project-meetings';
import type { InspectionListItem } from '../inspections/inspection-views';
import { MAX_TASK_ACTIVITY, projectPdf } from './project-export';
import { context, fullTask, project, taskRow } from './project-export.fixture';

const pagesOf = (pdf: Buffer): string[][] => inspectPdf(pdf).pages;
const textOf = (pdf: Buffer): string[] => pagesOf(pdf).flat();
/** The page (from 1) a text is on, among those after the contents. */
const pageOf = (pages: string[][], text: string, from = 0) => pages.findIndex((p, i) => i >= from && p.includes(text)) + 1;
const at = (day: number, hour = 6) => new Date(Date.UTC(2026, 10, day, hour));

describe('projectPdf: what is in it', () => {
  it('says what the project is, its team, and every task in the list and in full', () => {
    const text = textOf(projectPdf(project(), context()));
    for (const s of ['Contoso cooling plant', 'Project details and tasks', 'Contents', 'Project details', 'Team', 'Task list', 'Tasks in full', 'Project activity']) expect(text, s).toContain(s);
    for (const s of ['Northwind Traders', 'Omar Said', 'Sara Ali', 'Fabrikam', 'Engineering', 'Cost', 'Two chillers and the pump room.', 'Site access before 14:00.', '30 Nov 2026']) expect(text.join(' '), s).toContain(s);
    for (let n = 1; n <= 5; n++) expect(text.filter((x) => x === `Task number ${n}`), `task ${n}`).toHaveLength(2);
    expect(text).toContain('Moved this task: To do → Doing');
    // Nothing was left out, so nothing says so; parts there are none of aren't there.
    for (const s of ['Not everything is in this file', 'Meetings', 'Inspections', 'Project KPIs', 'Milestones']) expect(text, s).not.toContain(s);
  });

  it('prints a task with everything its own PDF has', async () => {
    const picture = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#336699' } }).jpeg().toBuffer();
    const t = fullTask(1, {
      description: 'Get three quotes.',
      categories: ['Civil'],
      fields: [['Cost', '12.000 OMR']],
      externalContacts: [{ name: 'Sam Rivera', company: 'Contoso', designation: null, email: 'sam@contoso.test', phone: null, remarks: null }],
      checklist: [{ text: 'Check the drawing', done: true, list: 'Site', listId: 'l1', depth: 0, leaf: true }],
      comments: [{ id: 'c1', parentId: null, author: 'Sara Ali', at: at(4), body: 'Quote received', edited: false }],
      attachments: [
        { filename: 'site.jpg', mimeType: 'image/jpeg', sizeBytes: 900, storageKey: 'k', uploadedBy: 'Sara Ali', uploadedAt: at(4), picture },
        { filename: 'plan.xlsx', mimeType: 'x', sizeBytes: 900, storageKey: 'k', uploadedBy: 'Sara Ali', uploadedAt: at(4) },
      ],
      blockedBy: [{ id: 'x', key: 'CNT-9', title: 'Close the road', status: 'To do' }],
      meeting: { id: 'm', title: null, startAt: null },
    });
    const pdf = projectPdf(project({ tasks: [t], taskRows: [taskRow(1)], taskTotal: 1 }), context());
    const text = textOf(pdf);
    for (const s of ['Get three quotes.', 'Task fields', 'Guests', 'Check the drawing', 'Quote received', 'site.jpg', 'plan.xlsx', 'Other files', 'Close the road', 'Created this task']) expect(text, s).toContain(s);
    expect(text.join(' ')).toContain('A meeting you’re not part of');
    expect(pdf.toString('latin1')).toContain('/Subtype /Image');
    // One task: no contents list, and it follows on the same page.
    expect(text).not.toContain('Contents');
  });

  it('marks archived tasks in the list and on the task', () => {
    const text = textOf(projectPdf(project({ taskRows: [taskRow(1), taskRow(2, { status: 'Done', category: 'DONE', archivedAt: at(10) })], taskTotal: 2, tasks: [fullTask(1), fullTask(2, { archivedAt: at(10) })] }), context()));
    expect(text.join(' ')).toContain('Done · Archived');
    expect(text).toContain('Archived on 10 Nov 2026');
    expect(text).toContain('Archived tasks');
  });

  it('shows meetings, decisions, action items and inspections', () => {
    const overview = buildProjectMeetingsOverview(
      {
        meetings: [{ id: 'm1', title: 'Weekly progress', status: 'COMPLETED', startAt: at(5), endAt: at(5, 7), timeZone: null, location: null, onlineLink: null, recurrenceRule: null, recurrenceParentId: null, organizerId: 'u1' }],
        seriesRoots: [],
        attendees: ['Omar Said', 'Sara Ali', 'Aisha Khan'].map((name, i) => ({ meetingId: 'm1', userId: `u${i}`, name })),
        decisions: [{ id: 'd1', meetingId: 'm1', body: 'Use the north wall', createdAt: at(5) }],
        noteCounts: { m1: 2 },
        minutes: [{ meetingId: 'm1', status: 'APPROVED' }],
        actionItems: [{ id: 'a1', meetingId: 'm1', description: 'Send the drawing', status: 'OPEN', priority: 'HIGH', dueDate: at(6), assigneeId: 'u1', assigneeName: 'Sara Ali', completedAt: null }],
      },
      at(24),
      'Asia/Muscat',
    );
    const inspection = { id: 'i1', projectId: 'p1', title: 'Pump room check', status: 'FINISHED', place: 'Level 1', startedAt: at(7).toISOString(), finishedAt: at(7).toISOString(), inspector: { id: 'u1', name: 'Sara Ali' }, counts: { total: 4, answered: 4, passed: 2, failed: 2, na: 0 }, result: '2 failed', clientVisible: false, task: null } as unknown as InspectionListItem;
    const text = textOf(projectPdf(project({ meetings: { overview, totals: { meetings: 1, decisions: 1, actionItems: 1 } }, inspections: [inspection] }), context()));
    for (const s of ['Weekly progress', 'Final', 'Use the north wall', 'Send the drawing', 'Pump room check', '2 failed']) expect(text, s).toContain(s);
    expect(text.join(' ')).toContain('Omar Said, Sara Ali, Aisha Khan');
  });
});

describe('projectPdf: page numbers', () => {
  it('the contents and the task list name the page each thing is really on', () => {
    const n = 60;
    const ids = Array.from({ length: n }, (_, i) => i + 1);
    const long = 'The road must be clear before the crane comes. '.repeat(30);
    const pdf = projectPdf(project({ taskRows: ids.map((i) => taskRow(i)), taskTotal: n, tasks: ids.map((i) => fullTask(i, i % 3 ? {} : { description: long })) }), context());
    const pages = pagesOf(pdf);
    const fullFrom = pages.findIndex((p) => p[0] === 'Tasks in full' || p.includes('Tasks in full') && !p.includes('Contents'));
    expect(fullFrom).toBeGreaterThan(0);
    const listed = pages.slice(0, fullFrom).flat();
    for (const i of [1, 2, 17, 38, 60]) {
      const real = pageOf(pages, `Task number ${i}`, fullFrom);
      const row = listed.lastIndexOf(`CNT-${i}`);
      const cells = listed.slice(row, row + 9);
      expect(cells, `task ${i}`).toContain(String(real));
    }
    const first = pages[0]!;
    const where = first.indexOf('Project activity');
    expect(first.slice(where, where + 3)).toContain(String(pageOf(pages, 'Project activity', 1)));
    // Bookmarks: the main sections, and each task under "Tasks in full".
    expect(pdf.toString('latin1')).toContain('/Outlines');
  });
});

describe('projectPdf: limits are said in the file', () => {
  it('names every limit it met', () => {
    const busy = fullTask(1, { activity: Array.from({ length: MAX_TASK_ACTIVITY }, () => ({ at: at(2), who: 'Omar Said', action: 'COMMENTED', meta: null })), activityTotal: 45 });
    const text = textOf(projectPdf(project({ taskTotal: 900, tasks: [busy, fullTask(2)], picturesLeftOut: 7, activityTotal: 400, unreadable: ['Project KPIs'] }), context())).join(' ');
    expect(text).toContain('Not everything is in this file');
    expect(text).toContain('The task list has the first 5 of 900 tasks.');
    expect(text).toContain('The first 2 of 900 tasks are printed in full.');
    expect(text).toContain('1 task has more than 20 changes: its latest 20 are shown.');
    expect(text).toContain('7 attached pictures are listed by name instead of shown.');
    expect(text).toContain('The project activity has the latest 1 of 400 changes.');
    expect(text).toContain('“Project KPIs” couldn’t be read this time.');
    expect(text).toContain('25 earlier changes not shown');
    expect(text).toContain('399 earlier changes not shown');
  });
});

describe('projectPdf: Arabic and empty', () => {
  it('is in Arabic, right to left, with the data as it was written', () => {
    const text = textOf(projectPdf(project({ taskTotal: 9 }), context({ lang: 'ar' })));
    for (const s of ['تفاصيل المشروع ومهامه', 'المحتويات', 'قائمة المهام', 'المهام بالتفصيل', 'الفريق', 'نشاط المشروع', 'لا يحتوي هذا الملف على كل شيء']) expect(text, s).toContain(s);
    expect(text).toContain('Task number 1');
    for (const s of ['Project details', 'Task list', 'Contents', 'Team', 'Page', 'Done %']) expect(text, s).not.toContain(s);
  });

  it('a project with nothing in it is still a file', () => {
    const d = project({ taskRows: [], tasks: [], taskTotal: 0, team: [], activity: [], activityTotal: 0, statuses: [] });
    d.project = { ...d.project, description: null, notes: null, owner: null, targetDate: null };
    const pdf = projectPdf(d, context());
    expect(textOf(pdf)).toContain('No tasks yet.');
    expect(pagesOf(pdf)).toHaveLength(1);
  });
});
