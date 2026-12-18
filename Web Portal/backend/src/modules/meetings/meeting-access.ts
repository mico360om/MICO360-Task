import type { MeetingAccessCore, MeetingMembership, MeetingRepository } from './meeting-repository';
import type { MeetingView } from './invitee-view';

/** Project-scope facts the meeting access layer borrows from the projects module. */
export interface ProjectAccessLike {
  canViewProject(userId: string, roles: string[], projectId: string): Promise<boolean>;
  /** Project ids the user may see; null = admin (no scoping). With a pick (companies): that company's (admins too). */
  accessibleProjectIds(userId: string, roles: string[], pick?: string | null): Promise<string[] | null>;
  /** Does the user manage this project (its manager / owner)? Managers may edit its meetings. */
  canManageProject?(userId: string, roles: string[], projectId: string): Promise<boolean>;
}

export interface MeetingAccessDeps {
  meetings: Pick<MeetingRepository, 'accessCore'> & Partial<Pick<MeetingRepository, 'accessCores'>>;
  projectAccess?: ProjectAccessLike;
  /**
   * companies (CompanyAccess.meetingView): how the meeting's own people (organizer, creator,
   * attendees) see it — 'invitee' when it has a project they share no active company with.
   * Absent: they all have the full view, as before.
   */
  meetingView?: (viewer: { id: string; roles: string[] }, m: MeetingAccessCore) => Promise<'full' | 'invitee' | null>;
  /** 1.26: the person's own attendee rows in many meetings (a list's flags). Absent: nobody is invited. */
  memberships?: (userId: string, meetingIds: readonly string[]) => Promise<Map<string, MeetingMembership>>;
  /** 1.26: meetingView for many meetings at once (company-access meetingViewsOf). Absent: one by one, or 'full'. */
  meetingViews?: (
    viewer: { id: string; roles: string[] },
    metas: Array<{ id: string; projectId: string | null; organizerId: string; createdById: string; attendeeUserIds: string[] }>,
  ) => Promise<Map<string, 'full' | 'invitee' | null>>;
}

/** 1.26: what this person may do with a meeting — update it (edit) and/or run it (manage). */
export interface MeetingRights {
  canEdit: boolean;
  canManage: boolean;
}

const isAdmin = (roles: string[]): boolean => roles.includes('ADMIN');

/**
 * The facts an edit decision needs — a full MeetingRecord or its access core both fit. Without the
 * attendee lists (a plain record) only the organizer-level rule can say yes.
 */
export type MeetingEditFacts = Pick<MeetingAccessCore, 'organizerId' | 'createdById' | 'projectId'> &
  Partial<Pick<MeetingAccessCore, 'coOrganizerIds' | 'activeAttendeeUserIds' | 'attendeeUserIds'>>;

/**
 * Object-level authorization for meetings:
 * - admin sees and edits everything;
 * - the organizer, the creator, and any attendee may view a meeting;
 * - a project meeting is additionally visible to that project's members;
 * - 1.26 (owner, 2 Dec 2026) two levels of change:
 *   MANAGE (`canManageMeeting`) — the organizer, a co-organizer, the creator, the project's manager or an
 *   admin: delete, cancel, invitations, people and co-organizers, send minutes, approve/reopen the Final MOM;
 *   EDIT (`canEditMeeting`) — those, plus an invited employee (on it, not declined, seeing it in full):
 *   details, agenda, action items, the Final MOM draft, anyone's notes.
 * Standalone meetings are visible only to their organizer/creator/attendees.
 *
 * companies (spec §8.8): someone invited (or organizing) from outside the project's companies gets
 * the invitee view of that one meeting (`viewOf` → 'invitee'); `canViewMeeting` is the full view.
 */
export function createMeetingAccess({ meetings, projectAccess, meetingView, memberships, meetingViews }: MeetingAccessDeps) {
  /** How this person sees the meeting: 'full', 'invitee' (invited from another company) or not at all. */
  async function viewOf(userId: string, roles: string[], meetingId: string): Promise<MeetingView> {
    if (isAdmin(roles)) return 'full';
    const core = await meetings.accessCore(meetingId);
    if (!core) return null;
    if (core.organizerId === userId || core.createdById === userId || core.attendeeUserIds.includes(userId)) {
      // companies: 'full', 'invitee', or none at all (all their companies archived).
      return meetingView ? await meetingView({ id: userId, roles }, core) : 'full';
    }
    if (core.projectId && projectAccess) return (await projectAccess.canViewProject(userId, roles, core.projectId)) ? 'full' : null;
    return null;
  }

  /**
   * Speed (Dec 2026): viewOf for many meetings at once — the meetings read together, the companies rule asked
   * together, each project asked once. Same answers as viewOf one by one (unknown meetings: absent, i.e. no access).
   */
  async function viewsOf(userId: string, roles: string[], meetingIds: readonly string[]): Promise<Map<string, MeetingView>> {
    const out = new Map<string, MeetingView>();
    const ids = [...new Set(meetingIds)];
    if (isAdmin(roles)) {
      for (const id of ids) out.set(id, 'full');
      return out;
    }
    if (ids.length === 0) return out;
    const cores = meetings.accessCores
      ? await meetings.accessCores(ids)
      : new Map((await Promise.all(ids.map(async (id) => [id, await meetings.accessCore(id)] as const))).filter((e): e is readonly [string, MeetingAccessCore] => !!e[1]));
    const own: Array<{ id: string; core: MeetingAccessCore }> = [];
    const byProject = new Map<string, Promise<boolean>>();
    const sees = (projectId: string) => {
      let answer = byProject.get(projectId);
      if (!answer) byProject.set(projectId, (answer = projectAccess!.canViewProject(userId, roles, projectId)));
      return answer;
    };
    await Promise.all(
      [...cores].map(async ([id, core]) => {
        if (core.organizerId === userId || core.createdById === userId || core.attendeeUserIds.includes(userId)) own.push({ id, core });
        else out.set(id, core.projectId && projectAccess ? ((await sees(core.projectId)) ? 'full' : null) : null);
      }),
    );
    if (own.length) {
      const views = !meetingView
        ? new Map(own.map((o) => [o.id, 'full' as const]))
        : meetingViews
          ? await meetingViews({ id: userId, roles }, own.map((o) => ({ id: o.id, projectId: o.core.projectId, organizerId: o.core.organizerId, createdById: o.core.createdById, attendeeUserIds: [...o.core.attendeeUserIds] })))
          : new Map(await Promise.all(own.map(async (o) => [o.id, await meetingView({ id: userId, roles }, o.core)] as const)));
      for (const o of own) out.set(o.id, views.get(o.id) ?? null);
    }
    return out;
  }

  /**
   * The minutes email (1.22): how this person would see the meeting if they were one of its people —
   * the companies rule asked as if they were on it ('invitee': another company, their own copy; null:
   * no access). Without the rule: 'full' for anyone (the email is the sender's to address).
   */
  async function recipientViewOf(userId: string, roles: string[], meetingId: string): Promise<MeetingView> {
    if (isAdmin(roles)) return 'full';
    const core = await meetings.accessCore(meetingId);
    if (!core) return null;
    if (!meetingView) return 'full';
    const onIt = core.attendeeUserIds.includes(userId) ? core : { ...core, attendeeUserIds: [...core.attendeeUserIds, userId] };
    return meetingView({ id: userId, roles }, onIt);
  }

  /** The full view: everything of the meeting the person's rights allow (not an invitee's view). */
  async function canViewMeeting(userId: string, roles: string[], meetingId: string): Promise<boolean> {
    return (await viewOf(userId, roles, meetingId)) === 'full';
  }

  /** MANAGE: may this user run a meeting whose facts are already loaded (no extra meeting query)? */
  async function canManageMeetingRecord(meeting: MeetingEditFacts, userId: string, roles: string[]): Promise<boolean> {
    if (isAdmin(roles)) return true;
    if (meeting.organizerId === userId || meeting.createdById === userId) return true;
    if (meeting.coOrganizerIds?.includes(userId)) return true;
    if (meeting.projectId && projectAccess?.canManageProject) {
      return projectAccess.canManageProject(userId, roles, meeting.projectId);
    }
    return false;
  }

  /** EDIT: manage, or an invited employee (not declined) who sees the meeting in full. */
  async function canEditMeetingRecord(meeting: MeetingEditFacts, userId: string, roles: string[]): Promise<boolean> {
    if (await canManageMeetingRecord(meeting, userId, roles)) return true;
    if (!meeting.activeAttendeeUserIds?.includes(userId)) return false;
    if (!meetingView) return true;
    const core: MeetingAccessCore = { ...meeting, attendeeUserIds: meeting.attendeeUserIds ?? [userId] };
    return (await meetingView({ id: userId, roles }, core)) === 'full';
  }

  async function canManageMeeting(userId: string, roles: string[], meetingId: string): Promise<boolean> {
    const core = await meetings.accessCore(meetingId);
    return core ? canManageMeetingRecord(core, userId, roles) : false;
  }

  async function canEditMeeting(userId: string, roles: string[], meetingId: string): Promise<boolean> {
    const core = await meetings.accessCore(meetingId);
    if (!core) return false;
    return canEditMeetingRecord(core, userId, roles);
  }

  /**
   * Both answers for a list of loaded meetings: the person's attendee rows and the company views are
   * read at once, a project manager is asked once per project.
   */
  async function editFlags(userId: string, roles: string[], list: ReadonlyArray<MeetingEditFacts & { id: string }>): Promise<Map<string, MeetingRights>> {
    const out = new Map<string, MeetingRights>();
    if (isAdmin(roles)) {
      for (const m of list) out.set(m.id, { canEdit: true, canManage: true });
      return out;
    }
    const mine = list.length && memberships ? await memberships(userId, list.map((m) => m.id)) : new Map<string, MeetingMembership>();
    const byProject = new Map<string, Promise<boolean>>();
    const manages = (projectId: string) => {
      if (!projectAccess?.canManageProject) return Promise.resolve(false);
      let answer = byProject.get(projectId);
      if (!answer) byProject.set(projectId, (answer = projectAccess.canManageProject(userId, roles, projectId)));
      return answer;
    };
    const onlyInvited: Array<MeetingEditFacts & { id: string }> = [];
    for (const m of list) {
      const me = mine.get(m.id);
      const manage =
        m.organizerId === userId || m.createdById === userId || !!me?.coOrganizer || !!m.coOrganizerIds?.includes(userId) || (m.projectId ? await manages(m.projectId) : false);
      out.set(m.id, { canManage: manage, canEdit: manage });
      if (!manage && me?.invited) onlyInvited.push(m);
    }
    if (onlyInvited.length) {
      const metas = onlyInvited.map((m) => ({ id: m.id, projectId: m.projectId, organizerId: m.organizerId, createdById: m.createdById, attendeeUserIds: [userId] }));
      const views = meetingViews
        ? await meetingViews({ id: userId, roles }, metas)
        : new Map(await Promise.all(metas.map(async (m) => [m.id, meetingView ? await meetingView({ id: userId, roles }, m) : ('full' as const)] as const)));
      for (const m of onlyInvited) if (views.get(m.id) === 'full') out.set(m.id, { canManage: false, canEdit: true });
    }
    return out;
  }

  /**
   * Project ids the user may see (null = admin) — used to scope meeting/search lists. companies:
   * with a picked company, that company's projects they may see (an admin: all of that company's).
   * 1.22: a list (the pick named, even null) asks project access, where an administrator's "Show my
   * projects only" applies; an object check (no pick) is everything for an admin.
   */
  async function accessibleProjectIds(userId: string, roles: string[], pick?: string | null): Promise<string[] | null> {
    if (isAdmin(roles) && (pick === undefined || (!pick && !projectAccess))) return null;
    return projectAccess ? projectAccess.accessibleProjectIds(userId, roles, pick) : [];
  }

  return { canViewMeeting, viewOf, viewsOf, recipientViewOf, canEditMeeting, canEditMeetingRecord, canManageMeeting, canManageMeetingRecord, editFlags, accessibleProjectIds };
}

export type MeetingAccess = ReturnType<typeof createMeetingAccess>;

/** Signature shared by every "may this user change this meeting?" check handed to a service. */
export type CanEditMeeting = (userId: string, roles: string[], meetingId: string) => Promise<boolean>;
