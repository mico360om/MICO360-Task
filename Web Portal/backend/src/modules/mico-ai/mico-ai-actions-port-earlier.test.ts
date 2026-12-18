import { describe, it, expect } from 'vitest';
import { createMicoAiActionsPort } from './mico-ai-actions-port';

// Task dependencies (review, 18 Dec 2026): the card's "still waits on N earlier tasks" — the ones the person can open by
// key, the others only counted.
describe('MICO AI port: earlierOf', () => {
  const earlier = (id: string, key: string) => ({ id, key, title: `Task ${key}`, projectId: 'PA', status: 'To do', category: 'TODO', dueDate: null, assignees: [] });
  const port = createMicoAiActionsPort({
    prisma: {} as never,
    timeZone: 'Asia/Muscat',
    taskService: {} as never,
    assigneeService: {} as never,
    projectAccess: { canViewTask: async (_u: string, _r: string[], taskId: string) => taskId !== 'secret', accessibleProjectIds: async () => ['PA'] },
    meetingService: {} as never,
    attendeeService: {} as never,
    agendaService: {} as never,
    meetingNotify: {} as never,
    finalMinutes: {} as never,
    minutesFacts: async () => '',
    draftMinutesWithAi: async () => ({}),
    workingDays: async () => [0, 1, 2, 3, 4],
    isActiveUser: async () => true,
    broadcast: () => undefined,
    audit: { record: async () => undefined },
    earlierTasks: async (taskId: string) => (taskId === 't1' ? [earlier('t2', 'ACME-2'), earlier('secret', 'ACME-9')] : []),
  } as never);

  it('names the ones the person can open and counts the rest', async () => {
    expect(await port.earlierOf!({ userId: 'ana', roles: ['EMPLOYEE'], pick: null } as never, 't1')).toEqual({ keys: ['ACME-2'], hidden: 1 });
    expect(await port.earlierOf!({ userId: 'ana', roles: ['EMPLOYEE'], pick: null } as never, 't5')).toEqual({ keys: [], hidden: 0 });
  });
});
