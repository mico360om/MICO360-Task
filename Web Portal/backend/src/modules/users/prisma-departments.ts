import { Prisma, type PrismaClient } from '@prisma/client';
import { ConflictError, ValidationError } from '../../lib/http-errors';

/**
 * Training Center (R16): departments on the server (users.departmentId) get a field in User Management —
 * pick one or type a new name — so training can be assigned to a department. A name is found ignoring
 * case (the database's collation; the name is unique), else made.
 */
export interface Departments {
  /** Every department, A–Z. */
  list(): Promise<{ id: string; name: string }[]>;
  /** The department with this name (any case), made when there is none. */
  findOrCreate(name: string): Promise<{ id: string; name: string }>;
}

/** The longest department name the API takes (the column is wider; MariaDB non-strict would cut silently). */
export const DEPARTMENT_NAME_MAX = 80;

/** Trimmed, inner spaces folded; null when nothing is left. */
export function cleanDepartmentName(raw: string | null | undefined): string | null {
  const name = String(raw ?? '').replace(/\s+/g, ' ').trim();
  return name || null;
}

/**
 * Department Management (20 Dec 2026, design §8): User Management lists and finds SHARED, ACTIVE departments only — a
 * typed name never attaches anyone to a company-only department. A new name makes a shared department; a name a
 * company-only department already has is refused (409, as the Departments page would), and an inactive shared one
 * with that name is refused too (re-activate it on the Departments page). `lock` runs the find-or-make one at a time
 * with every other department name change.
 */
export function createPrismaDepartments(
  prisma: Pick<PrismaClient, 'department'>,
  opts: { lock?: <T>(work: (db: Pick<PrismaClient, 'department'>) => Promise<T>) => Promise<T> } = {},
): Departments {
  const select = { id: true, name: true } as const;
  const shared = { scopeKey: 'shared' } as const;
  const lock = opts.lock ?? (<T,>(work: (db: Pick<PrismaClient, 'department'>) => Promise<T>) => work(prisma));
  return {
    async list() {
      return prisma.department.findMany({ where: { ...shared, active: true }, select, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
    },
    async findOrCreate(raw) {
      const name = cleanDepartmentName(raw);
      if (!name) throw new ValidationError('A department needs a name.', { field: 'departmentName' });
      if ([...name].length > DEPARTMENT_NAME_MAX) throw new ValidationError(`A department name has at most ${DEPARTMENT_NAME_MAX} characters.`, { field: 'departmentName' });
      const settle = async (db: Pick<PrismaClient, 'department'>) => {
        const found = await db.department.findFirst({ where: { name, ...shared }, select: { ...select, active: true } });
        if (found && found.active) return { id: found.id, name: found.name };
        if (found) throw new ConflictError('That department is inactive. Re-activate it on the Departments page, or choose another.', 'DEPARTMENT_INACTIVE');
        if (await db.department.findFirst({ where: { name }, select: { id: true } })) throw new ConflictError('That name is taken by a company’s department. Choose another name.', 'NAME_TAKEN');
        return null;
      };
      try {
        return await lock(async (db) => (await settle(db)) ?? (await db.department.create({ data: { name }, select })));
      } catch (err) {
        // Made by another request at the same moment: the one now there is it.
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          const again = await settle(prisma);
          if (again) return again;
        }
        throw err;
      }
    },
  };
}
