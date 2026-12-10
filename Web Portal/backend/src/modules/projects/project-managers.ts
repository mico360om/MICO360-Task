import type { Prisma } from '@prisma/client';
import { sharedCompanyWhere } from '../companies/company-access';
import { ledByCompanyManagerWhere } from '../auth/company-manager';

/**
 * Who manages a project: its owner, its named manager, or a MANAGER member of its team.
 * Administrators manage every project (callers check that first). One definition for every place
 * that needs it — moving tasks between projects, managing a project's meetings — so they agree.
 */
export interface ProjectManagers {
  ownerId: string | null;
  managerId: string | null;
  members: { userId: string; role: string }[];
}

export function managesProject(project: ProjectManagers, userId: string): boolean {
  return project.ownerId === userId || project.managerId === userId || project.members.some((m) => m.userId === userId && m.role === 'MANAGER');
}

/**
 * The same rule as a Prisma filter on projects — plus (Manager role, 10 Dec 2026) a company Manager runs every
 * project of their active companies (auth/company-manager.ts). That leg is read from the database, so the in-memory
 * managesProject above can't know it: access checks use this filter.
 */
export function managedProjectsWhere(userId: string): Prisma.ProjectWhereInput {
  return { OR: [{ ownerId: userId }, { managerId: userId }, { members: { some: { userId, role: 'MANAGER' as const } } }, ledByCompanyManagerWhere(userId)] };
}

/**
 * Projects this person runs AND can see (companies: one of the project's active companies is theirs).
 * Running a project in a company you no longer belong to gives nothing: every manage check uses this.
 */
export function managedVisibleWhere(userId: string): Prisma.ProjectWhereInput {
  return { AND: [managedProjectsWhere(userId), sharedCompanyWhere(userId)] };
}
