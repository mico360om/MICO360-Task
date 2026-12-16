/**
 * Arabic version, stage E: writes sample emails (Arabic and English) as HTML files for a visual check in a browser.
 *   npx tsx e2e/arabic-email-samples.ts <out folder>
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { passwordResetEmail, genericNotificationEmail, meetingInviteEmail, taskAssignedEmail, welcomeEmail } from '../src/modules/email/email-templates';
import { dailyEmail, type DailyEmailInput, type DailyProject, type DailyTask } from '../src/modules/daily-emails/daily-email-content';
import { DEFAULT_DAILY_EMAILS } from '../src/modules/notifications/notification-preferences';

const out = process.argv[2] ?? '.';
mkdirSync(out, { recursive: true });
const RIG: DailyProject = { id: 'p-rig', code: 'RIG', name: 'Rig Inspection', number: '2026-014', clientName: 'Contoso Drilling', managerName: null, status: 'ACTIVE', color: '#3A6EA5', imageUrl: null, targetDate: null };
const day = (key: string) => new Date(`${key}T00:00:00.000Z`);
const task = (key: string, extra: Partial<DailyTask> = {}): DailyTask => ({ id: key, key, title: `Check the pump at site ${key}`, project: RIG, priority: 'NORMAL', dueDate: null, statusLabel: 'To Do', statusKind: 'TODO', completedAt: null, ...extra });
const daily: DailyEmailInput = {
  name: 'Noor',
  timeZone: 'Asia/Muscat',
  now: new Date('2026-11-04T02:00:00Z'),
  appUrl: 'https://task.example',
  time: '06:00',
  weekStart: 0,
  parts: { ...DEFAULT_DAILY_EMAILS },
  tasks: [task('RIG-1', { dueDate: day('2026-11-01'), priority: 'URGENT' }), task('RIG-2', { dueDate: day('2026-11-04'), statusLabel: 'In Progress', statusKind: 'IN_PROGRESS' }), task('RIG-3', { dueDate: day('2026-11-06') })],
  meetings: [{ id: 'm1', title: 'Site walk', startAt: new Date('2026-11-04T05:00:00Z'), endAt: new Date('2026-11-04T06:00:00Z'), location: null, online: true, projectName: null, organizer: true, response: null, status: 'SCHEDULED' }],
  completed: [],
  completedSince: new Date('2026-11-03T02:00:00Z'),
  awaitingApproval: 2,
  managed: [],
  week: { due: [], completions: [new Date('2026-11-02T08:00:00Z')] },
  projects: [],
} as DailyEmailInput;

for (const locale of ['ar', 'en'] as const) {
  const o = { locale };
  const samples: Record<string, { html: string } | null> = {
    'password-reset': passwordResetEmail('https://task.example/reset?t=x', o),
    'task-assigned': taskAssignedEmail('Check the pump at site RIG-4', 'RIG-4', { ...o, link: 'https://task.example/tasks/rig-4' }),
    notice: genericNotificationEmail({ heading: 'A task was restored from the Recycle Bin', message: 'These need your attention:', items: ['RIG-1 · Check the pump', 'RIG-2 · Order spare parts'], actionLabel: 'Open', actionLink: 'https://task.example/notifications' }, o),
    'meeting-invite': meetingInviteEmail({ title: 'Weekly site review', whenLabel: 'Wed 4 Nov 2026, 09:00–10:00', location: 'Room 2', organizerName: 'Hana', projectName: 'Rig Inspection', link: 'https://task.example/meetings/m1' }, o),
    welcome: (() => {
      try {
        return welcomeEmail({ name: 'Noor', username: 'noor', link: 'https://task.example/welcome?t=x' } as never, o);
      } catch {
        return null;
      }
    })(),
    daily: dailyEmail(daily, o),
  };
  for (const [name, c] of Object.entries(samples)) if (c) writeFileSync(join(out, `${name}-${locale}.html`), c.html, 'utf8');
}
console.log('written to', out);
