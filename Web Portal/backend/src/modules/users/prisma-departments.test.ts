import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { cleanDepartmentName, createPrismaDepartments, DEPARTMENT_NAME_MAX } from './prisma-departments';

type Row = { id: string; name: string; scopeKey: string; active: boolean };
/** A stand-in for prisma.department: names compared ignoring case (the database's collation), where filters applied. */
function fakePrisma(opts: { raceOnce?: boolean; rows?: Row[] } = {}) {
  const rows: Row[] = [...(opts.rows ?? [])];
  let race = opts.raceOnce ?? false;
  const match = (r: Row, where: Partial<Row> = {}) =>
    (where.name === undefined || r.name.toLowerCase() === where.name.toLowerCase()) && (where.scopeKey === undefined || r.scopeKey === where.scopeKey) && (where.active === undefined || r.active === where.active);
  const department = {
    async findMany({ where }: { where?: Partial<Row> } = {}) {
      return rows.filter((r) => match(r, where)).sort((a, b) => a.name.localeCompare(b.name)).map(({ id, name }) => ({ id, name }));
    },
    async findFirst({ where }: { where: Partial<Row> }) {
      return rows.find((r) => match(r, where)) ?? null;
    },
    async create({ data }: { data: { name: string } }) {
      if (race) {
        // Someone else made it a moment ago (another request): the unique index refuses this one.
        race = false;
        rows.push({ id: 'theirs', name: data.name.toUpperCase(), scopeKey: 'shared', active: true });
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', { code: 'P2002', clientVersion: 'x' });
      }
      const row = { id: `d${rows.length + 1}`, name: data.name, scopeKey: 'shared', active: true };
      rows.push(row);
      return { id: row.id, name: row.name };
    },
  };
  return { prisma: { department } as never, rows };
}

describe('Departments (User Management’s Department field)', () => {
  it('a name is trimmed, spaces folded; empty is no department', () => {
    expect(cleanDepartmentName('  Site   works ')).toBe('Site works');
    expect(cleanDepartmentName('   ')).toBeNull();
    expect(cleanDepartmentName(null)).toBeNull();
    expect(DEPARTMENT_NAME_MAX).toBe(80);
  });

  it('finds a department by name ignoring case, else makes it; lists them A–Z', async () => {
    const { prisma } = fakePrisma();
    const d = createPrismaDepartments(prisma);
    const sales = await d.findOrCreate(' Sales ');
    expect(sales).toEqual({ id: 'd1', name: 'Sales' });
    expect(await d.findOrCreate('SALES')).toEqual(sales);
    await d.findOrCreate('Engineering');
    expect((await d.list()).map((x) => x.name)).toEqual(['Engineering', 'Sales']);
  });

  it('made by someone else at the same moment: the one already there is used', async () => {
    const { prisma } = fakePrisma({ raceOnce: true });
    expect(await createPrismaDepartments(prisma).findOrCreate('Finance')).toMatchObject({ id: 'theirs', name: 'FINANCE' });
  });

  it('refuses an empty or too long name', async () => {
    const d = createPrismaDepartments(fakePrisma().prisma);
    await expect(d.findOrCreate('  ')).rejects.toMatchObject({ status: 400 });
    await expect(d.findOrCreate('x'.repeat(81))).rejects.toMatchObject({ status: 400 });
  });
});

describe('Departments: shared and active only (Department Management, design §8)', () => {
  const rows = (): Row[] => [
    { id: 's1', name: 'Engineering', scopeKey: 'shared', active: true },
    { id: 's2', name: 'Archive Team', scopeKey: 'shared', active: false },
    { id: 'c1', name: 'Site Works', scopeKey: 'co-contoso', active: true },
  ];
  it('GET /users/departments lists shared, active departments only, A–Z, as { id, name }', async () => {
    expect(await createPrismaDepartments(fakePrisma({ rows: rows() }).prisma).list()).toEqual([{ id: 's1', name: 'Engineering' }]);
  });
  it('a typed name never attaches anyone to a company-only department, or brings back an inactive one', async () => {
    const d = createPrismaDepartments(fakePrisma({ rows: rows() }).prisma);
    await expect(d.findOrCreate('site works')).rejects.toMatchObject({ status: 409, code: 'NAME_TAKEN' });
    await expect(d.findOrCreate('Archive team')).rejects.toMatchObject({ status: 409, code: 'DEPARTMENT_INACTIVE' });
    expect(await d.findOrCreate('ENGINEERING')).toEqual({ id: 's1', name: 'Engineering' });
    expect((await d.findOrCreate('Logistics')).name).toBe('Logistics');
  });
});
