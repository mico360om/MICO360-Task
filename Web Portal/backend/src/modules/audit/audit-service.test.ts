import { describe, it, expect } from 'vitest';
import { createAuditService, redactSecrets, REDACTED } from './audit-service';
import { createMemoryAuditRepository } from './audit-repository';

describe('AuditService', () => {
  it('records an audit entry and lists it (newest first)', async () => {
    let t = Date.parse('2026-09-26T08:00:00Z');
    const svc = createAuditService({ audit: createMemoryAuditRepository(() => new Date((t += 1000))) });
    await svc.record({ userId: 'admin', action: 'USER_CREATED', module: 'users', entityId: 'u9' });
    await svc.record({ userId: 'admin', action: 'PROJECT_CREATED', module: 'projects', entityId: 'p1' });
    const list = await svc.list();
    expect(list).toHaveLength(2);
    expect(list[0]!.action).toBe('PROJECT_CREATED');
  });

  it('masks secrets before storing and again when listing', async () => {
    const repo = createMemoryAuditRepository();
    const svc = createAuditService({ audit: repo });
    await svc.record({ action: 'x', module: 'm', newValue: { name: 'OpenAI', apiKey: 'sk-live-1' } });
    expect(JSON.stringify(repo.rows)).not.toContain('sk-live-1');
    // An entry written before masking existed is still masked on the way out.
    repo.rows.push({ ...repo.rows[0]!, id: 'legacy', newValue: { password: 'hunter2', nested: [{ refreshToken: 'rt' }] } });
    expect(JSON.stringify(await svc.list())).not.toMatch(/hunter2|"rt"/);
  });
});

describe('AuditService: a task’s entries name the task (1.22.3)', () => {
  it('adds the task’s current number and title to entries about a task (one lookup per page); none for anything else', async () => {
    const repo = createMemoryAuditRepository();
    const asked: string[][] = [];
    const svc = createAuditService({
      audit: repo,
      tasks: async (ids) => {
        asked.push([...ids]);
        return [{ id: 't1', key: 'MICO-142', title: 'Fix the pump' }];
      },
    });
    await svc.record({ action: 'task.approve', module: 'tasks', entityId: 't1', newValue: { key: 'RIG-4' } });
    await svc.record({ action: 'client-view.task.shown', module: 'client-view', entityId: 't1' });
    await svc.record({ action: 'USER_CREATED', module: 'users', entityId: 'u9' });
    await svc.record({ action: 'settings.change', module: 'settings' });
    const list = await svc.list();
    expect(asked).toEqual([['u9', 't1']]);
    expect(list.map((r) => [r.action, r.task])).toEqual([
      ['settings.change', null],
      ['USER_CREATED', null],
      ['client-view.task.shown', { key: 'MICO-142', title: 'Fix the pump' }],
      ['task.approve', { key: 'MICO-142', title: 'Fix the pump' }],
    ]);
  });

  it('without the lookup (older wiring) every entry’s task is null', async () => {
    const svc = createAuditService({ audit: createMemoryAuditRepository() });
    await svc.record({ action: 'task.approve', module: 'tasks', entityId: 't1' });
    expect((await svc.list())[0]!.task).toBeNull();
  });
});

describe('AuditService: who did it, by name (go-live QA)', () => {
  it('names each entry’s person, also a deleted account or a client the directory leaves out (one lookup per page)', async () => {
    const repo = createMemoryAuditRepository();
    const lookups: string[][] = [];
    const svc = createAuditService({
      audit: repo,
      people: async (ids) => {
        lookups.push([...ids]);
        return [{ id: 'gone', firstName: 'Faisal', lastName: 'Former', username: 'faisal~deleted-x' }, { id: 'nameless', firstName: '', lastName: '', username: 'client1' }];
      },
    });
    await svc.record({ userId: 'gone', action: 'USER.PASSWORD.FIRST_CHANGE', module: 'users' });
    await svc.record({ userId: 'nameless', action: 'x', module: 'm' });
    await svc.record({ userId: 'gone', action: 'y', module: 'm' });
    await svc.record({ action: 'SYSTEM', module: 'm' });
    const list = await svc.list();
    expect(lookups).toEqual([['gone', 'nameless']]);
    expect(list.map((e) => e.userName)).toEqual([null, 'Faisal Former', 'client1', 'Faisal Former']);
  });

  it('without the lookup (older wiring) every entry’s name is null', async () => {
    const svc = createAuditService({ audit: createMemoryAuditRepository() });
    await svc.record({ userId: 'u1', action: 'x', module: 'm' });
    expect((await svc.list())[0]!.userName).toBeNull();
  });
});

describe('AuditService: the Entity column by name (go-live, owner 3 Dec)', () => {
  it('names an entry about a person, a project or a meeting; a task keeps its own field; anything else null', async () => {
    const repo = createMemoryAuditRepository();
    const peopleLookups: string[][] = [];
    const svc = createAuditService({
      audit: repo,
      tasks: async () => [{ id: 't1', key: 'MICO-7', title: 'Fix the pump' }],
      people: async (ids) => {
        peopleLookups.push([...ids]);
        return [
          { id: 'u1', firstName: 'Amal', lastName: 'Admin', username: 'amal' },
          { id: 'u9', firstName: 'Omar', lastName: 'Nasser', username: 'omar' },
          { id: 'gone', firstName: '', lastName: '', username: 'sara~deleted-abc' },
        ];
      },
      projects: async () => [{ id: 'p1', name: 'Contoso Tower' }],
      meetings: async () => [{ id: 'm1', title: 'Weekly site meeting' }],
    });
    await svc.record({ userId: 'u1', action: 'user.update', module: 'users', entityId: 'u9' });
    await svc.record({ userId: 'u1', action: 'member.add', module: 'members', entityId: 'p1' });
    await svc.record({ userId: 'u1', action: 'minutes.sent', module: 'meetings', entityId: 'm1' });
    await svc.record({ userId: 'u1', action: 'task.approve', module: 'tasks', entityId: 't1' });
    await svc.record({ userId: 'u1', action: 'user.delete', module: 'users', entityId: 'gone' });
    await svc.record({ userId: 'u1', action: 'setting.update', module: 'settings', entityId: 'timeZone' });
    const byAction = new Map((await svc.list()).map((e) => [e.action, e]));
    expect(byAction.get('user.update')!.entity).toEqual({ kind: 'user', name: 'Omar Nasser' });
    expect(byAction.get('member.add')!.entity).toEqual({ kind: 'project', name: 'Contoso Tower' });
    expect(byAction.get('minutes.sent')!.entity).toEqual({ kind: 'meeting', name: 'Weekly site meeting' });
    expect(byAction.get('task.approve')!.entity).toBeNull();
    expect(byAction.get('task.approve')!.task).toEqual({ key: 'MICO-7', title: 'Fix the pump' });
    expect(byAction.get('user.delete')!.entity).toEqual({ kind: 'user', name: 'sara' });
    expect(byAction.get('setting.update')!.entity).toBeNull();
    // Still one people lookup a page: who did it and the people the entries are about.
    expect(peopleLookups).toHaveLength(1);
    expect(peopleLookups[0]).toEqual(expect.arrayContaining(['u1', 'u9', 'gone']));
  });

  it('without the lookups (older wiring) every entity is null', async () => {
    const svc = createAuditService({ audit: createMemoryAuditRepository() });
    await svc.record({ userId: 'u1', action: 'x', module: 'm', entityId: 'p1' });
    expect((await svc.list())[0]!.entity).toBeNull();
  });
});

describe('redactSecrets', () => {
  it('masks credential fields at any depth and leaves the rest', () => {
    expect(
      redactSecrets({ email: 'a@x.co', password: 'p', apiKey: 'k', api_key: 'k', secretKey: 's', key: 'k', token: 't', modelKey: 'gpt-4o', list: [{ accessToken: 'a' }] }),
    ).toEqual({ email: 'a@x.co', password: REDACTED, apiKey: REDACTED, api_key: REDACTED, secretKey: REDACTED, key: REDACTED, token: REDACTED, modelKey: 'gpt-4o', list: [{ accessToken: REDACTED }] });
  });

  it('passes through primitives and empty values', () => {
    expect(redactSecrets(true)).toBe(true);
    expect(redactSecrets(['TODO'])).toEqual(['TODO']);
    expect(redactSecrets({ apiKey: '' })).toEqual({ apiKey: '' });
    expect(redactSecrets(null)).toBeNull();
  });
});
