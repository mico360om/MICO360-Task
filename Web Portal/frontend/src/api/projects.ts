import type { DepartmentChip } from './departments';
import type { ApiClient } from '../lib/api-client';
import type { Rag, RagReason } from './management';
import type { Priority } from './tasks';

export type ProjectStatus = 'PLANNING' | 'ACTIVE' | 'ON_HOLD' | 'COMPLETED' | 'ARCHIVED';

export interface ApiProject {
  id: string;
  code: string;
  /** The project's own number (e.g. the client's job or contract number); null when it has none. */
  number?: string | null;
  name: string;
  description: string | null;
  clientName: string | null;
  status: ProjectStatus;
  priority: Priority;
  color: string;
  /** One of the project icons (lib/project-icons), or null for the project's initials. */
  icon?: string | null;
  imageUrl: string | null;
  ownerId: string | null;
  /** The person named as its manager (an administrator's to set; the web form doesn't). */
  managerId?: string | null;
  /** Who created it. */
  createdById?: string;
  startDate: string | null;
  targetDate: string | null;
  /** Each night, its unfinished tasks on past days move to today's board. Missing (older server) = on. */
  carryForward?: boolean;
  /** A task added without a due date gets today's date. Missing (older server) = off. */
  defaultDueToday?: boolean;
  /** "New tasks in this project need approval": the New task form starts ticked. Missing (older server) = off. */
  newTasksNeedApproval?: boolean;
  /** 1.23.5: "Count completion by": the number of tasks (COUNT) or their weight. Missing (older server) = COUNT. */
  completionMode?: CompletionMode;
  /** 1.23.5: a task's weight by priority when it has none of its own (1–10). Missing (older server) = 4/3/2/1. */
  weightUrgent?: number;
  weightHigh?: number;
  weightNormal?: number;
  weightLow?: number;
  /**
   * You may change it — its details, picture, status, owner and team: you are an admin, or its
   * owner, its named manager or a manager on its team (the server decides). Missing from an older server.
   */
  canManage?: boolean;
  createdAt: string;
  updatedAt: string;
  /** Companies: the project's companies, its main company first (its logo and week). Missing from an older server. */
  companies?: ApiProjectCompany[];
  /** Department Management: its departments, A–Z (missing from an older server). */
  departments?: DepartmentChip[];
  /** The main company's id (null: none yet). Missing from an older server. */
  mainCompanyId?: string | null;
  /** It counts as archived: its own status is archived, or all of its companies are. Missing from an older server. */
  archived?: boolean;
}

/** One of a project's companies as its payload shows it. Every company uses the site's time zone. */
export interface ApiProjectCompany {
  id: string;
  name: string;
  code: string;
  logoUrl: string | null;
  isMain: boolean;
  timeZone: string;
  weekStart: 0 | 1 | 6;
}

/** A person on a project card: a face and a name. */
export interface ProjectPerson {
  id: string;
  name: string;
  avatarUrl: string | null;
}

/** A project's card figures, counted by the server for the whole list at once. */
export interface ProjectStats {
  total: number;
  done: number;
  open: number;
  /** Open tasks whose due day is before today (company time zone). */
  overdue: number;
  /** Nearest due day ('YYYY-MM-DD') of an open task, today or later; null when there is none. */
  nextDue: string | null;
  /** The later of the project's own last change and its latest task change (ISO). */
  lastActivityAt: string;
}

/** The Projects page's list. Under ['projects'], so a project saved anywhere refreshes it; task changes refresh it too (lib/task-cache). */
export const PROJECTS_OVERVIEW_KEY = ['projects', 'overview'] as const;

/** A project as the Projects page lists it: only what its card shows (Edit loads the full project). */
export interface ProjectOverview
  extends Pick<ApiProject, 'id' | 'code' | 'number' | 'name' | 'clientName' | 'status' | 'color' | 'icon' | 'imageUrl' | 'ownerId' | 'targetDate'> {
  stats: ProjectStats;
  owner: ProjectPerson | null;
  /** Up to four active members, in the order they joined. */
  team: ProjectPerson[];
  /** How many active members the project has. */
  teamCount: number;
  /** You own it, manage it or are on its team (worked out by the server). */
  mine: boolean;
  /** You may change it (see ApiProject.canManage). */
  canManage?: boolean;
  /** Department Management: its departments, A–Z (missing from an older server). */
  departments?: DepartmentChip[];
}

/**
 * 1.23.5: a Projects page card's project with its health (absent when the server couldn't work it out, or
 * an older server). The website reads it; the Android app's copy of ProjectOverview doesn't.
 */
export type ProjectOverviewWithHealth = ProjectOverview & { health?: ProjectCardHealth };

export type CompletionMode = 'COUNT' | 'WEIGHT';

/** A project's completion: in its own mode (`pct`), and both ways. */
export interface ProjectCompletion {
  mode: CompletionMode;
  pct: number;
  countPct: number;
  weightPct: number;
}

/** 1.23.5: a Projects page card's health — the one rule's mark and reasons, completion, the worst risk, who is accountable. */
export interface ProjectCardHealth {
  rag: Rag;
  reasons: RagReason[];
  completion: ProjectCompletion;
  topRisk: { code: string; level: 'RED' | 'AMBER'; title: string } | null;
  riskCount: number;
  accountable: (ProjectPerson & { role: 'MANAGER' | 'OWNER' }) | null;
}

export interface NewProjectInput {
  code: string;
  name: string;
  /** Up to 40 characters; null (or empty) for none. */
  number?: string | null;
  description?: string;
  clientName?: string;
  status?: ProjectStatus;
  priority?: Priority;
  color?: string;
  icon?: string | null;
  ownerId?: string | null;
  /** Left out: the server starts the project with carry-forward on (and keeps it as is on an update). */
  carryForward?: boolean;
  /** Left out: off for a new project (unchanged on an update). */
  defaultDueToday?: boolean;
  /** Left out: off for a new project (unchanged on an update). */
  newTasksNeedApproval?: boolean;
  /** 1.23.5: left out = by number of tasks for a new project (unchanged on an update); defaults 1–10. */
  completionMode?: CompletionMode;
  weightUrgent?: number;
  weightHigh?: number;
  weightNormal?: number;
  weightLow?: number;
  /** New projects only: people put on its team at once (the creator and the owner join it anyway). */
  memberIds?: string[];
  /**
   * companies: the project's companies, the first its MAIN company (1–20). Left out on a new project:
   * the picked company, else the creator's primary one, else the site's only one. Sent on an update
   * only when they change.
   */
  companyIds?: string[];
}

/** Whether a code can be used for a new project (deleted projects keep theirs). */
export interface CodeCheck {
  code: string;
  valid: boolean;
  available: boolean;
  /** A free variant when the code is taken (MICO → MICO2). */
  suggestion?: string;
}

/** 1.23: a client who may open the project in the Client portal ("Clients with access" on its page). */
export interface ProjectClient {
  id: string;
  name: string;
  /** The client's own photo (null, or left out by an older server: initials). */
  avatarUrl?: string | null;
  organisation: string | null;
  email: string;
  /** ACTIVE, INACTIVE or SUSPENDED. */
  status: string;
  /** 1.23.7: their role on this project (an older server sends none). */
  role?: import('./clients').ClientRole;
  /** What they may do, in plain words (1.23.7: the role first, then "View tasks", "Comment"…). */
  access: string[];
  modules: { progress: boolean; meetings: boolean };
  actions: { comment: boolean; signOff: boolean; respond: boolean; download: boolean; upload?: boolean; notify?: boolean };
}

/** The project's clients, and whether the asker may change them (administrators, on the Clients page). */
export interface ProjectClients {
  clients: ProjectClient[];
  canChange: boolean;
}

export function projectsApi(client: ApiClient) {
  return {
    list: () => client.get<{ data: ApiProject[] }>('/projects').then((r) => r.data),
    /** Every project you may see, with its card figures, owner and team — one request for the list. */
    overview: () => client.get<{ data: ProjectOverview[] }>('/projects/overview').then((r) => r.data),
    get: (id: string) => client.get<{ data: ApiProject }>(`/projects/${id}`).then((r) => r.data),
    /** Is this code well formed and free? (Anyone may ask: anyone may create a project.) */
    checkCode: (code: string) => client.get<{ data: CodeCheck }>(`/projects/code-check?code=${encodeURIComponent(code)}`).then((r) => r.data),
    create: (input: NewProjectInput) => client.post<{ data: ApiProject }>('/projects', input).then((r) => r.data),
    update: (id: string, patch: Partial<NewProjectInput>) => client.put<{ data: ApiProject }>(`/projects/${id}`, patch).then((r) => r.data),
    /** Soft-archive a project (sets status ARCHIVED). */
    archive: (id: string) => client.post<{ data: ApiProject }>(`/projects/${id}/archive`, {}).then((r) => r.data),
    remove: (id: string) => client.del<void>(`/projects/${id}`),
    /** Upload a project image (whoever may change the project; returns it updated). `onProgress` hears 0–1. */
    uploadImage: (id: string, file: File | Blob, opts: { filename?: string; onProgress?: (fraction: number) => void } = {}) => {
      const form = new FormData();
      form.append('file', file, opts.filename ?? (file instanceof File ? file.name : 'project-image'));
      return client.upload<{ data: ApiProject }>(`/projects/${id}/image`, form, opts.onProgress ? { onProgress: opts.onProgress } : undefined).then((r) => r.data);
    },
    removeImage: (id: string) => client.del<{ data: ApiProject }>(`/projects/${id}/image`).then((r) => r.data),
    /** The whole project as one PDF (its details, every task in full, meetings, activity), named by the server. */
    exportPdf: (id: string) => client.getBlob(`/projects/${encodeURIComponent(id)}/export.pdf`),
    /** 1.23: "Clients with access" — anyone who can see the project reads it; only administrators change it. */
    clients: (id: string) => client.get<{ data: ProjectClients }>(`/projects/${encodeURIComponent(id)}/clients`).then((r) => r.data),
  };
}

export const PROJECT_STATUSES: ProjectStatus[] = ['PLANNING', 'ACTIVE', 'ON_HOLD', 'COMPLETED', 'ARCHIVED'];
export const projectStatusLabel = (s: ProjectStatus): string =>
  ({ PLANNING: 'Planning', ACTIVE: 'Active', ON_HOLD: 'On hold', COMPLETED: 'Completed', ARCHIVED: 'Archived' })[s];

export type ProjectsApi = ReturnType<typeof projectsApi>;
