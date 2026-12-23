import { describe, expect, it } from 'vitest';
import { breakdown, percentUsed, spaceLevel, warningStep, weeklyGrowth, type FileSum, type UsagePerson } from './usage-rules';

const people: UsagePerson[] = [
  { id: 'u1', name: 'Hana Test', companyId: 'c1', companyName: 'Contoso' },
  { id: 'u2', name: 'Omar Test', companyId: 'c2', companyName: 'Fabrikam' },
  { id: 'u3', name: 'Mariam Test', companyId: null, companyName: null },
];
const sums: FileSum[] = [
  { module: 'tasks', userId: 'u1', bytes: 600, files: 3 },
  { module: 'chat', userId: 'u1', bytes: 100, files: 1 },
  { module: 'tasks', userId: 'u2', bytes: 200, files: 2 },
  { module: 'meetings', userId: 'u3', bytes: 50, files: 1 },
  { module: 'training', userId: null, bytes: 40, files: 1 },
  { module: 'tasks', userId: 'gone', bytes: 10, files: 1 },
];

describe('hosting space level', () => {
  it('has no level without a plan size', () => {
    expect(percentUsed(500, null)).toBeNull();
    expect(spaceLevel(500, null)).toBe('none');
    expect(spaceLevel(500, 0)).toBe('none');
  });
  it('is ok below 80%, warn from 80%, full from 90%', () => {
    expect(spaceLevel(799, 1000)).toBe('ok');
    expect(spaceLevel(800, 1000)).toBe('warn');
    expect(spaceLevel(899, 1000)).toBe('warn');
    expect(spaceLevel(900, 1000)).toBe('full');
    expect(percentUsed(1500, 1000)).toBe(150);
    expect(percentUsed(333, 1000)).toBe(33.3);
  });
});

describe('warnings to admins', () => {
  it('sends once when 80% is crossed, again at 90%, and not while it stays there', () => {
    expect(warningStep(0, 79.9)).toEqual({ level: 0, send: null });
    expect(warningStep(0, 80)).toEqual({ level: 80, send: 80 });
    expect(warningStep(80, 85)).toEqual({ level: 80, send: null });
    expect(warningStep(80, 91)).toEqual({ level: 90, send: 90 });
    expect(warningStep(90, 99)).toEqual({ level: 90, send: null });
    expect(warningStep(0, 95)).toEqual({ level: 90, send: 90 });
  });
  it('is ready to warn again after the space drops back', () => {
    expect(warningStep(90, 85)).toEqual({ level: 80, send: null });
    expect(warningStep(80, 70)).toEqual({ level: 0, send: null });
    expect(warningStep(0, null)).toEqual({ level: 0, send: null });
    expect(warningStep(90, null)).toEqual({ level: 0, send: null });
  });
});

describe('where the space goes', () => {
  it('adds up by module, company and person, largest first', () => {
    const b = breakdown(sums, people, {});
    expect(b.totalBytes).toBe(1000);
    expect(b.totalFiles).toBe(9);
    expect(b.modules.map((m) => [m.module, m.bytes, m.files])).toEqual([['tasks', 810, 6], ['chat', 100, 1], ['meetings', 50, 1], ['training', 40, 1]]);
    expect(b.companies.map((c) => [c.id, c.name, c.bytes])).toEqual([['c1', 'Contoso', 700], ['c2', 'Fabrikam', 200], [null, null, 100]]);
    expect(b.users.map((u) => [u.id, u.bytes, u.files])).toEqual([['u1', 700, 4], ['u2', 200, 2], ['u3', 50, 1], [null, 50, 2]]);
    expect(b.users[0]).toMatchObject({ name: 'Hana Test', companyName: 'Contoso' });
  });
  it('filters by company, by "no company", by person and by module', () => {
    expect(breakdown(sums, people, { companyId: 'c1' }).totalBytes).toBe(700);
    expect(breakdown(sums, people, { companyId: 'none' }).totalBytes).toBe(100);
    expect(breakdown(sums, people, { userId: 'u2' }).totalBytes).toBe(200);
    expect(breakdown(sums, people, { userId: 'unknown' }).totalBytes).toBe(50);
    const m = breakdown(sums, people, { module: 'tasks', companyId: 'c1' });
    expect(m.totalBytes).toBe(600);
    expect(m.modules).toHaveLength(1);
  });
  it('is empty for no files', () => {
    expect(breakdown([], people, {})).toEqual({ totalBytes: 0, totalFiles: 0, modules: [], companies: [], users: [] });
  });
});

describe('growth per week', () => {
  it('needs two days, and uses the first and last of the days given', () => {
    expect(weeklyGrowth([])).toBeNull();
    expect(weeklyGrowth([{ day: '2026-12-01', totalBytes: 100 }])).toBeNull();
    expect(weeklyGrowth([{ day: '2026-12-01', totalBytes: 100 }, { day: '2026-12-15', totalBytes: 300 }])).toBe(100);
    expect(weeklyGrowth([{ day: '2026-12-01', totalBytes: 500 }, { day: '2026-12-08', totalBytes: 400 }])).toBe(-100);
  });
});
