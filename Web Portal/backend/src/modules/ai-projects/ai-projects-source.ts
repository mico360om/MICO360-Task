import type { WarningTask } from './early-warnings';

export type Lang = 'en' | 'ar';

/** One project's open work as early warnings and workload suggestions read it. */
export interface ProjectFacts {
  id: string;
  name: string;
  code: string;
  status: string;
  /** Days since anything in it changed. */
  idleDays: number;
  /** Who runs it: the named manager and MANAGER members, else the owner. */
  managerIds: string[];
  /** Its owner, named manager and active members. */
  teamIds: string[];
  /** Open tasks, not waiting for approval. */
  tasks: (WarningTask & { version: number; due: string | null; daysLate: number })[];
}

export interface AiProjectsSource {
  project(projectId: string, now: Date, timeZone: string): Promise<ProjectFacts | null>;
  /** Active staff: their names and language (User.locale). */
  people(ids: string[]): Promise<{ id: string; name: string; lang: Lang }[]>;
  /** Per person, their open tasks due in [from, to) in every live project. */
  openDueCounts(userIds: string[], from: Date, to: Date): Promise<Map<string, number>>;
  /** Tasks of the project finished since then, newest first. */
  doneLately(projectId: string, since: Date): Promise<{ key: string; title: string }[]>;
  /** Active, live projects (the weekly notice). */
  liveProjectIds(): Promise<string[]>;
}
