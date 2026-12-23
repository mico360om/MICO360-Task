import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { meetingsApi, seriesIdOf, MEETING_STATUS_LABELS, type Meeting, type MeetingPatch, type MeetingStatus, type NewMeetingInput, type RecurrenceRule, type SeriesScope } from '../api/meetings';
import { useProjectsWith } from '../lib/useProjectsWith';
import { ApiError } from '../lib/api-client';
import { fromLocalInputValue, nextHourInputValue, normalizeMeetingLink, toLocalInputValue } from '../lib/meetingFormat';
import { firstMeetingDay, meetingRepeatText, repeatProblem } from '../lib/meeting-repeat';
import { dayLabel } from './calendar/calendar-ui';
import { recurrenceSummary } from '../lib/recurrence-summary';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { Button } from './ui/Button';
import { FieldLabel, fieldClass } from './ui/Field';
import { SearchableSelect } from './ui/SearchableSelect';
import { ConfirmDialog } from './ui/ConfirmDialog';
import { useDialog } from '../hooks/useDialog';
import { ModalPortal } from './ui/ModalPortal';
import { dialogLayer, dialogPanel, useTwoColumns } from './ui/dialog-size';
import { useAiDailyStatus } from './ai-daily/useAiDailyStatus';
import { useIsPhone } from '../lib/phone';
import { projectOption } from './project-option';
import { RecurrenceEditor, REPEAT_FREQUENCIES, REPEAT_LABEL, withFrequency } from './RecurrenceEditor';
import { SeriesScopeChoice } from './meeting/series-scope';
import { PeopleField, type MeetingPerson } from './meeting-form/PeopleField';
import { AgendaField, newAgendaKey, type AgendaDraft } from './meeting-form/AgendaField';
import { FreeTimes } from './meeting-form/FreeTimes';
import { DescribeMeeting, type DescribedMeetingPatch } from './meeting-form/DescribeMeeting';
import { WriteDescription } from './meeting-form/WriteDescription';
import { aiApi } from '../api/ai';
import { todayKey } from '../lib/due-date';
import { usersApi } from '../api/users';
import { useAuthStore } from '../stores/auth-store';
import { useMyCompanies } from '../hooks/useMyCompanies';
import { COMPANY_GONE_CODE } from '../lib/companies';
import { DateTimeField } from './ui/DateTimeField';
import { useDateSettings } from '../lib/useDatePrefs';
import { meetingSeriesApi, type SeriesPrefill } from '../api/meeting-series';
import { TeamsLinkField } from './meeting-form/TeamsLinkField';
import { TeamsSaveProblem } from './meeting-form/TeamsSaveProblem';
import { useMicrosoftTeams } from '../lib/useMicrosoftTeams';
import { useRoomsEnabled } from '../lib/rooms-enabled';
import type { TeamsNotice } from '../api/microsoft';
import { ROOMS_KEY, type RoomClashInfo } from '../api/rooms';
import { RoomPicker } from './meeting/RoomPicker';
import { RoomClashes } from './meeting-form/RoomClashes';
import { NeedsInternet, NeedsInternetArea } from './offline/NeedsInternet';
import { MeetingScheduleFinder, type SchedulePick } from './meeting-ai/lazy';
import { NEEDS_INTERNET, useNeedsInternet } from '../lib/offline/online-only';
import { msg, t as tx } from '../lib/i18n';
import { zoneName } from '../lib/time-zone-name';

export interface MeetingFormModalProps {
  /** When provided, the modal edits this meeting; otherwise it creates a new one. */
  meeting?: Meeting;
  /** A new meeting's project (e.g. scheduled from the project's dashboard). */
  defaultProjectId?: string;
  /** 1.23 "New meeting in this series": the form starts from the series' latest meeting, and the meeting joins it. */
  prefill?: SeriesPrefill;
  /** 1.23: a new meeting starts with "Create a Teams link" ticked (e.g. the next meeting of a series whose link Teams made). */
  defaultTeamsLink?: boolean;
  /** Calendar scheduling: a new meeting at this time (an hour long) — "New meeting at 10:00" from an hour of the calendar. */
  defaultStart?: string;
  onClose: () => void;
  onSaved?: (id: string) => void;
  /** 1.28 "Make it a meeting": a room booked on its own — its title, room and time fill the form; the meeting takes the booking over. */
  fromBooking?: { id: string; roomId: string; title: string; startAt: string; endAt: string };
}

const CREATE_STATUS: MeetingStatus[] = ['DRAFT', 'SCHEDULED', 'IN_PROGRESS'];
const ALL_STATUS: MeetingStatus[] = ['DRAFT', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'];
const REPEAT_OPTIONS = [{ value: 'NONE', label: msg('Does not repeat') }, ...REPEAT_FREQUENCIES.map((f) => ({ value: f, label: REPEAT_LABEL[f] }))];
const sameRule = (a: RecurrenceRule | null, b: RecurrenceRule | null) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Describe's "not yours" baseline: every field empty. */
const UNSET = { title: '', description: '', start: '', end: '', rule: null, projectId: '', location: '', onlineLink: '' };

const RepeatIcon = () => (
  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="mt-0.5 flex-none text-brand">
    <path d="M17 2l4 4-4 4" /><path d="M3 11V9a3 3 0 0 1 3-3h15" /><path d="M7 22l-4-4 4-4" /><path d="M21 13v2a3 3 0 0 1-3 3H3" />
  </svg>
);

/**
 * Create or edit a meeting. Project is optional — blank means a standalone meeting.
 * Start/end are entered and shown in the company time zone (not the device's), and the zone is
 * sent with the meeting so invitations, reminders and minutes print the right local time.
 * A meeting can repeat (daily, weekly on chosen days, monthly…, ending never, after a number of
 * meetings or on a date); editing a meeting of a series asks whether the change is for this
 * meeting only or for all its upcoming meetings.
 */
export function MeetingFormModal({ meeting, defaultProjectId, prefill, defaultTeamsLink = false, defaultStart: askedStart, onClose, onSaved, fromBooking }: MeetingFormModalProps) {
  const defaultStart = askedStart ?? fromBooking?.startAt;
  const qc = useQueryClient();
  const dialogRef = useDialog(onClose);
  // Offline app (Task 15): scheduling or changing a meeting (and Describe) needs the server.
  const needsInternet = useNeedsInternet();
  const timeZone = useCompanyTimeZone();
  // The calendar's week starts on the person's (or company's) week start; today in company time.
  const { weekStart } = useDateSettings();
  const today = todayKey(timeZone);
  const twoColumns = useTwoColumns();
  const editing = !!meeting;
  // Speed pass (Dec 2026, audit fix 9): Describe the meeting only when AI is set up (no dead end); on a phone a small
  // "Describe with AI" link below the title.
  const aiReady = useAiDailyStatus()?.aiReady === true;
  const phone = useIsPhone();
  const [describeOpen, setDescribeOpen] = useState(false);
  // 1.26: someone invited updates the details; the project, repeat, Teams link and cancelling are the organizers'.
  const limited = editing && meeting!.canManage === false;
  const seriesId = meeting ? seriesIdOf(meeting) : null;
  // The meeting as the form opened it: a series change sends only what was changed from this, even
  // if someone else changes the meeting (and the page refreshes it) while the form is open.
  const [opened] = useState(meeting);
  const fill = !meeting ? prefill : undefined;
  const [title, setTitle] = useState(meeting?.title ?? fill?.title ?? fromBooking?.title ?? '');
  const [start, setStart] = useState(() => (meeting ? toLocalInputValue(meeting.startAt, timeZone) : defaultStart ? toLocalInputValue(defaultStart, timeZone) : nextHourInputValue(timeZone)));
  // "New meeting in this series": the latest meeting's length (the person picks the day).
  const [end, setEnd] = useState(() =>
    meeting
      ? toLocalInputValue(meeting.endAt, timeZone)
      : fromBooking
        ? toLocalInputValue(fromBooking.endAt, timeZone)
      : defaultStart
        ? endAfter(toLocalInputValue(defaultStart, timeZone), fill?.durationMinutes ?? 60, timeZone)
        : fill?.durationMinutes
          ? endAfter(nextHourInputValue(timeZone), fill.durationMinutes, timeZone)
          : '',
  );
  const [location, setLocation] = useState(meeting?.location ?? fill?.location ?? '');
  // 1.28 Meeting rooms: the room (organizers pick it; picking fills the place and an end time).
  const [roomId, setRoomId] = useState<string | null>(meeting?.roomId ?? fromBooking?.roomId ?? null);
  // 1.28 stage 1b: "Private" (offered when the room allows it).
  const [roomPrivate, setRoomPrivate] = useState<boolean>(meeting?.roomPrivate ?? false);
  const [privateAllowed, setPrivateAllowed] = useState<boolean>(meeting?.room?.privateAllowed ?? true);
  // Saved, but some dates' room was taken: those dates take the form's place (each opens to pick another room).
  const [roomClashes, setRoomClashes] = useState<{ id: string; list: RoomClashInfo[]; notice?: TeamsNotice } | null>(null);
  const [onlineLink, setOnlineLink] = useState(meeting?.onlineLink ?? fill?.onlineLink ?? '');
  // 1.23 "Create a Teams link": ticked for a meeting whose link Teams made (or is to make).
  const hadTeams = meeting?.onlineMeetingProvider === 'TEAMS';
  const teamsPending = hadTeams && meeting?.teamsLinkPending === true;
  const [teamsLink, setTeamsLink] = useState(editing ? hadTeams : defaultTeamsLink);
  const { available: teamsAvailable, status: teamsStatus } = useMicrosoftTeams();
  // Dec 2026: meeting rooms turned off (System Settings) — no Room here; a meeting's room is left as it is.
  // Until /config has answered, no Room either (it would ask for rooms that may be off).
  const roomsOn = useRoomsEnabled(false);
  // Saved, but Teams couldn't make the link: the notice and Make Teams link take the form's place.
  const [teamsProblem, setTeamsProblem] = useState<{ id: string; notice: TeamsNotice } | null>(null);
  const changeTeamsLink = (on: boolean) => {
    setTeamsLink(on);
    if (linkError) setLinkError(null);
    // Taking a Teams link away leaves the field empty (a link of your own can be pasted); ticking
    // again brings the meeting's own Teams link back.
    if (hadTeams) setOnlineLink(on ? (meeting?.onlineLink ?? '') : '');
  };
  const [projectId, setProjectId] = useState(meeting?.projectId ?? fill?.projectId ?? defaultProjectId ?? '');
  const [status, setStatus] = useState<MeetingStatus>(meeting?.status ?? 'SCHEDULED');
  const [description, setDescription] = useState(meeting?.description ?? fill?.description ?? '');
  // A new meeting's people and agenda (an existing meeting's are on its page).
  const [people, setPeople] = useState<MeetingPerson[]>(() => fill?.people ?? []);
  const [agenda, setAgenda] = useState<AgendaDraft[]>(() => (fill?.agendaItems ?? []).map((g) => ({ key: newAgendaKey(), title: g.title, ownerId: g.ownerId, minutes: g.expectedMinutes })));
  const organizerId = useAuthStore((s) => s.user?.id ?? null);
  // 1.23: the tick counts only where a Teams link can be had — the meeting has one (or waits for it), or I
  // organize it and my Microsoft account is connected (a pre-ticked form for someone not connected stays a
  // plain form, its Online link usable).
  const organizerIsMe = !editing || meeting?.organizerId === organizerId;
  const teamsOn = teamsAvailable && teamsLink && (hadTeams || (organizerIsMe && teamsStatus?.connected === true));
  // The last sentence given to "Describe the meeting": Draft agenda and Write description use it too.
  const [sentence, setSentence] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  // companies: a meeting without a project belongs to one of my companies — the picked one, else my
  // primary one (a meeting's own when editing). The field shows with two or more to choose from.
  const myCompanies = useMyCompanies();
  const [companyChoice, setCompanyChoice] = useState<string | null>(fill && !fill.projectId ? fill.companyId : null);
  const companyId = companyChoice ?? (editing ? (meeting?.companyId ?? null) : (myCompanies.effective?.id ?? null));
  const companyOptions = [...myCompanies.companies].sort((a, b) => a.name.localeCompare(b.name, 'en'));
  // (A meeting kept in a company that isn't one of mine stays there: no field to move it.)
  const showCompany = !projectId && companyOptions.length >= 2 && (companyId === null || companyOptions.some((c) => c.id === companyId));
  // What the meeting's people and its free times are worked out for: its project, else its company.
  const target = projectId ? { projectId, companyId: null } : { projectId: null, companyId };
  // 1.23 Meeting series: a new meeting joins the series only in its project (company); an edited one
  // moved to another project leaves its series — both said before saving.
  const seriesQ = useQuery({ queryKey: ['meeting', meeting?.id, 'series'], queryFn: () => meetingSeriesApi(apiClient).ofMeeting(meeting!.id), enabled: !!meeting?.seriesId });
  const seriesPlace = fill ? { projectId: fill.projectId, companyId: fill.companyId } : null;
  const joinsSeries = !!fill && (seriesPlace!.projectId ? projectId === seriesPlace!.projectId : !projectId && companyId === seriesPlace!.companyId);
  const movedAway = (projectId || null) !== (opened?.projectId ?? null) || (!projectId && !opened?.projectId && companyId !== (opened?.companyId ?? null));
  const leavesSeries = !!opened?.seriesId && movedAway ? (seriesQ.data?.series.name ?? opened.seriesName ?? tx('its series')) : null;

  // A later meeting of a series doesn't carry the rule — its own record names the series'.
  const ownQ = useQuery({
    queryKey: ['meeting', meeting?.id],
    queryFn: () => meetingsApi(apiClient).get(meeting!.id),
    enabled: !!seriesId && !meeting?.series && !meeting?.recurrenceRule,
  });
  const seriesRule: RecurrenceRule | null = meeting?.series?.rule ?? meeting?.recurrenceRule ?? ownQ.data?.series?.rule ?? null;
  const [rule, setRule] = useState<RecurrenceRule | null>(seriesRule);
  const ruleTouched = useRef(false);
  const seriesKey = JSON.stringify(seriesRule);
  useEffect(() => {
    if (!ruleTouched.current) setRule(seriesRule);
    // The series' rule arrived (or changed) while the repeat was untouched.
  }, [seriesKey]);
  const changeRule = (next: RecurrenceRule | null) => {
    ruleTouched.current = true;
    setRule(next);
  };
  const ruleChanged = !sameRule(rule, seriesRule);
  const [askScope, setAskScope] = useState(false);
  const [scope, setScope] = useState<SeriesScope>('one');

  // If the company zone arrives after the form opened (cold cache), re-show untouched times in it.
  const timesTouched = useRef(false);
  const zoneUsed = useRef(timeZone);
  useEffect(() => {
    if (zoneUsed.current === timeZone) return;
    zoneUsed.current = timeZone;
    if (timesTouched.current) return;
    setStart(meeting ? toLocalInputValue(meeting.startAt, timeZone) : nextHourInputValue(timeZone));
    setEnd(meeting ? toLocalInputValue(meeting.endAt, timeZone) : '');
  }, [timeZone, meeting]);

  // (1.22: also the meeting's own project when an administrator's "Show my projects only" leaves it off the list.)
  const { projects: projectList } = useProjectsWith(meeting?.projectId ?? defaultProjectId);
  const projectOptions = [
    { value: '', label: tx('No project (standalone)') },
    ...projectList.map(projectOption),
  ];
  const statusOptions = (editing ? ALL_STATUS.filter((st) => !limited || st !== 'CANCELLED' || meeting!.status === 'CANCELLED') : CREATE_STATUS).map((s) => ({ value: s, label: tx(MEETING_STATUS_LABELS[s]) }));

  const startDay = start.slice(0, 10);
  const startIso = fromLocalInputValue(start, timeZone);
  // A new series starts on one of the repeat's days: say so when the chosen day isn't one.
  const firstDay = rule && !seriesId ? firstMeetingDay(startDay, rule) : startDay;
  // The end date is checked for a new repeat — against the day the first meeting will really be
  // on; a meeting of a series moved on its own keeps the series'.
  const untilProblem = !seriesId || ruleChanged ? repeatProblem(rule, rule ? firstMeetingDay(startDay, rule) : startDay) : null;
  const summary = rule ? (startIso ? meetingRepeatText(rule, startIso, timeZone) : recurrenceSummary(rule)) : '';

  // The meeting's length (an hour when no end is set), and who may lead an agenda item: the
  // organizer and the team members invited.
  const endIso = fromLocalInputValue(end, timeZone);
  const lengthMinutes = startIso && endIso && endIso > startIso ? Math.round((Date.parse(endIso) - Date.parse(startIso)) / 60_000) : 60;
  const dirQ = useQuery({ queryKey: ['directory'], queryFn: () => usersApi(apiClient).directory(), enabled: !editing });
  const me = (Array.isArray(dirQ.data) ? dirQ.data : []).find((u) => u.id === organizerId);
  const leads = [
    ...(organizerId ? [{ id: organizerId, name: me ? tx('{name} (you)', { name: `${me.firstName} ${me.lastName}`.trim() || me.username }) : tx('You') }] : []),
    ...people.flatMap((p) => (p.kind === 'user' ? [{ id: p.id, name: p.name }] : [])),
  ];
  // Free times are checked for the organizer and the invited team members (an existing meeting's
  // are on its page).
  const attendeesQ = useQuery({ queryKey: ['meeting', meeting?.id, 'attendees'], queryFn: () => meetingsApi(apiClient).listAttendees(meeting!.id), enabled: editing });
  const freeTimeUsers = editing
    ? [meeting!.organizerId, ...(Array.isArray(attendeesQ.data) ? attendeesQ.data : []).flatMap((a) => (a.userId ? [a.userId] : []))]
    : leads.map((l) => l.id);
  /** A suggested time: the start moves there and an end set keeps the meeting's length. */
  const pickTime = (iso: string) => {
    timesTouched.current = true;
    setStart(toLocalInputValue(iso, timeZone));
    if (end && endIso && startIso) setEnd(toLocalInputValue(new Date(Date.parse(iso) + (Date.parse(endIso) - Date.parse(startIso))).toISOString(), timeZone));
  };
  /** Smart scheduling: a found time fills the start, end and room, and adds the people it read (a new meeting's). */
  const pickSchedule = (pick: SchedulePick) => {
    timesTouched.current = true;
    setStart(toLocalInputValue(pick.startAt, timeZone));
    setEnd(toLocalInputValue(pick.endAt, timeZone));
    if (roomsOn && pick.roomId) setRoomId(pick.roomId);
    if (!editing) {
      const have = new Set([organizerId, ...people.flatMap((p) => (p.kind === 'user' ? [p.id] : []))]);
      const add = pick.people.filter((p) => !have.has(p.id)).map((p): MeetingPerson => ({ kind: 'user', id: p.id, name: p.name }));
      if (add.length) changePeople([...people, ...add]);
    }
  };
  const changePeople = (next: MeetingPerson[]) => {
    setPeople(next);
    // Someone taken off the list no longer leads their agenda items.
    const still = new Set([organizerId, ...next.flatMap((p) => (p.kind === 'user' ? [p.id] : []))]);
    setAgenda((items) => items.map((i) => (i.ownerId && !still.has(i.ownerId) ? { ...i, ownerId: null } : i)));
  };

  const repeatText = (r: RecurrenceRule, from: string | null) => (from ? meetingRepeatText(r, from, timeZone) : recurrenceSummary(r));
  /** "Use selected details": the ticked suggestions go into the form (people and agenda points are added). */
  function applyDescribed(patch: DescribedMeetingPatch) {
    if (patch.title !== undefined) setTitle(patch.title);
    if (patch.description !== undefined) setDescription(patch.description);
    if (patch.location !== undefined) setLocation(patch.location);
    if (patch.onlineLink !== undefined) setOnlineLink(patch.onlineLink);
    if (patch.projectId !== undefined) setProjectId(patch.projectId);
    if (patch.rule !== undefined) changeRule(patch.rule);
    if (patch.start !== undefined || patch.minutes !== undefined) {
      timesTouched.current = true;
      const nextStart = patch.start ?? start;
      setStart(nextStart);
      // A length given sets the end; otherwise an end already set keeps the meeting's length.
      const keep = startIso && endIso ? (Date.parse(endIso) - Date.parse(startIso)) / 60_000 : null;
      const length = patch.minutes ?? keep;
      const from = fromLocalInputValue(nextStart, timeZone);
      if (length && from) setEnd(toLocalInputValue(new Date(Date.parse(from) + length * 60_000).toISOString(), timeZone));
    }
    if (patch.people?.length) changePeople([...people, ...patch.people]);
    if (patch.agenda?.length) setAgenda((items) => [...items, ...patch.agenda!.map((t) => ({ key: newAgendaKey(), title: t, ownerId: null, minutes: null }))]);
  }
  const openProjects = projectList.map((p) => ({ id: p.id, name: p.name, code: p.code, number: p.number ?? null }));

  const saveMut = useMutation({
    mutationFn: (as: SeriesScope) => {
      const startAt = fromLocalInputValue(start, timeZone);
      if (!startAt) throw new Error('bad-start');
      // 1.23: with "Create a Teams link" the Teams link fills Online link (the meeting's own, once made).
      const link = teamsOn ? (hadTeams ? (meeting?.onlineLink ?? null) : null) : normalizeMeetingLink(onlineLink);
      const payload: NewMeetingInput = {
        title: title.trim(),
        ...(roomsOn && (roomId || meeting?.roomId) ? { roomId } : {}),
        ...(roomsOn && !limited && roomId && (roomPrivate || meeting?.roomPrivate) ? { roomPrivate: roomPrivate && privateAllowed } : {}),
        ...(roomsOn && !editing && fromBooking && roomId === fromBooking.roomId ? { fromBookingId: fromBooking.id } : {}),
        startAt,
        endAt: fromLocalInputValue(end, timeZone),
        timeZone,
        location: location.trim() || null,
        onlineLink: link ?? null,
        projectId: projectId || null,
        status,
        description: description.trim() || null,
        ...(showCompany && companyId ? { companyId } : {}),
        ...(!editing && joinsSeries ? { seriesId: fill!.seriesId, ...(!projectId && companyId ? { companyId } : {}) } : {}),
        // Sent only where Teams links are set up, and only when it matters (made, kept, or taken away).
        ...(!limited && teamsAvailable && (teamsOn || hadTeams) ? { teamsLink: teamsOn } : {}),
      };
      if (editing && seriesId && as === 'series') {
        // The series' upcoming meetings get only what was changed here, so a meeting changed on its
        // own (another room, say) keeps its other details.
        const was = opened!;
        const same = (a: string | null | undefined, b: string | null | undefined) => (a ?? '').trim() === (b ?? '').trim();
        const changes: MeetingPatch = {};
        if (!same(payload.title, was.title)) changes.title = payload.title;
        if (start !== toLocalInputValue(was.startAt, timeZone) || end !== toLocalInputValue(was.endAt, timeZone)) {
          Object.assign(changes, { startAt: payload.startAt, endAt: payload.endAt, timeZone });
        }
        if (!same(payload.location, was.location)) changes.location = payload.location;
        if (roomsOn && (roomId ?? null) !== (was.roomId ?? null)) changes.roomId = roomId;
        if (payload.roomPrivate !== undefined && payload.roomPrivate !== !!was.roomPrivate) changes.roomPrivate = payload.roomPrivate;
        if (!same(payload.onlineLink, was.onlineLink)) changes.onlineLink = payload.onlineLink;
        if ((payload.projectId ?? null) !== (was.projectId ?? null)) changes.projectId = payload.projectId;
        if (payload.companyId && payload.companyId !== (was.companyId ?? null)) changes.companyId = payload.companyId;
        if (status !== was.status) changes.status = status;
        if (!same(payload.description, was.description)) changes.description = payload.description;
        if (ruleChanged) changes.recurrenceRule = rule;
        // 1.23: a Teams link made (or tried again) or taken away.
        if (payload.teamsLink !== undefined && (payload.teamsLink !== hadTeams || (payload.teamsLink && teamsPending))) changes.teamsLink = payload.teamsLink;
        // Nothing changed: nothing to send (and nobody to email).
        if (Object.keys(changes).length === 0) return Promise.resolve(was);
        return meetingsApi(apiClient).update(was.id, changes, 'series');
      }
      // A new meeting or a one-off given a repeat takes the rule; one meeting of a series keeps the series' repeat.
      if (!seriesId && rule && !limited) payload.recurrenceRule = rule;
      if (!editing) {
        // Saved with the meeting in the same request, so nothing is half-created.
        if (people.length) payload.attendees = people.map((p) => (p.kind === 'user' ? { userId: p.id, ...(p.coOrganizer ? { isOrganizer: true } : {}) } : { externalEmail: p.email, externalName: p.name }));
        const items = agenda.filter((i) => i.title.trim());
        if (items.length) payload.agendaItems = items.map((i) => ({ title: i.title.trim(), ownerId: i.ownerId, expectedMinutes: i.minutes }));
      }
      return editing ? meetingsApi(apiClient).update(meeting!.id, payload, 'one') : meetingsApi(apiClient).create(payload);
    },
    onSuccess: (saved) => {
      void qc.invalidateQueries({ queryKey: ['meetings'] });
      void qc.invalidateQueries({ queryKey: ['meeting'] });
      void qc.invalidateQueries({ queryKey: ['meeting-series'] }); // 1.23: a Series page shows it (or no longer)
      void qc.invalidateQueries({ queryKey: ROOMS_KEY }); // 1.28: its room booking (and Room approvals)
      if (editing) void qc.invalidateQueries({ queryKey: ['meeting', saved.id] });
      // 1.23: saved, but its Teams link couldn't be made — say so, with Make Teams link (Done goes on).
      const notice = (saved as Meeting).teamsNotice;
      const clashes = (saved as Meeting).roomClashes;
      if (clashes?.length) {
        setAskScope(false);
        setRoomClashes({ id: saved.id, list: clashes, ...(notice ? { notice } : {}) });
        return;
      }
      if (notice) {
        setAskScope(false);
        setTeamsProblem({ id: saved.id, notice });
        return;
      }
      onSaved?.(saved.id);
      onClose();
    },
    onError: (err) => {
      setAskScope(false);
      // companies: a company of mine no longer (the server's words; the picker's pick stays as it is).
      if (err instanceof ApiError && err.code === COMPANY_GONE_CODE && err.message) {
        setError(err.message);
        return;
      }
      // 1.28: the room is taken at that time (the server's words: which room, and what to do).
      if (err instanceof ApiError && err.status === 409 && err.code === 'ROOM_TAKEN' && err.message) {
        setError(err.message);
        return;
      }
      if (err instanceof ApiError && err.status === 403) {
        setError(editing ? tx('You don’t have permission to change this meeting.') : tx('You don’t have access to that project.'));
        return;
      }
      if (err instanceof ApiError && err.status === 400 && err.message && !/^Request failed/.test(err.message)) {
        setError(err.message);
        return;
      }
      setError(editing ? tx('Couldn’t save changes. Check the title, times and link.') : tx('Couldn’t create the meeting. Check the title, times and link.'));
    },
  });

  function submit(e: FormEvent) {
    e.preventDefault();
    if (needsInternet) {
      setError(tx(NEEDS_INTERNET));
      return;
    }
    setError(null);
    setLinkError(null);
    if (!title.trim()) {
      setError(tx('A meeting title is required.'));
      titleRef.current?.focus();
      return;
    }
    const startAt = fromLocalInputValue(start, timeZone);
    if (!startAt) {
      setError(tx('Choose when the meeting starts.'));
      return;
    }
    const endAt = fromLocalInputValue(end, timeZone);
    if (roomsOn && roomId && !endAt) {
      setError(tx('A meeting with a room needs an end time.'));
      return;
    }
    if (end && endAt && endAt <= startAt) {
      setError(endAt < startAt ? tx('The end time can’t be before the start time.') : tx('The end time must be after the start time.'));
      return;
    }
    // (With "Create a Teams link" ticked, Teams fills the link: nothing typed to check.)
    const link = teamsOn ? null : normalizeMeetingLink(onlineLink);
    if (link === undefined) {
      setLinkError(tx('Enter a web link that starts with https:// (for example https://meet.google.com/abc-defg-hij).'));
      linkRef.current?.focus();
      return;
    }
    if (untilProblem) {
      setError(tx('Check the repeat schedule below.'));
      return;
    }
    if (link && link !== onlineLink.trim()) setOnlineLink(link); // show what will be saved
    if (editing && seriesId && !limited) {
      setScope(ruleChanged ? 'series' : 'one');
      setAskScope(true);
      return;
    }
    saveMut.mutate('one');
  }

  const describeField = !aiReady ? null : phone && !describeOpen ? (
              <button type="button" onClick={() => setDescribeOpen(true)} className="inline-flex min-h-11 items-center gap-1.5 self-start rounded-lg px-1 text-sm font-semibold text-brand hover:underline">
                <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M12 2l1.6 4.9L18.5 8.5 13.6 10 12 15l-1.6-5L5.5 8.5 10.4 6.9 12 2zM18.5 14l.8 2.4 2.4.8-2.4.8-.8 2.4-.8-2.4-2.4-.8 2.4-.8.8-2.4z" /></svg>
                {tx('Describe with AI')}
              </button>
  ) : (
              <NeedsInternetArea>
              <DescribeMeeting
                autoFocus={phone && describeOpen}
                onParse={(text) => {
                  setSentence(text);
                  return aiApi(apiClient).parseMeeting(text, todayKey(timeZone));
                }}
                current={{ title, description, start, end, rule, projectId, location, onlineLink }}
                // Untouched times aren't the person's own (the start is the next whole hour).
                // What isn't the person's own, so a suggestion may start ticked over it: nothing in
                // an existing meeting (its saved details are theirs), nor a project the page chose;
                // only a new meeting's untouched times (the next whole hour).
                initial={{ ...UNSET, ...(editing || timesTouched.current ? {} : { start, end }) }}
                onApply={applyDescribed}
                withPeopleAndAgenda={!editing}
                projects={openProjects}
                people={people}
                repeatText={repeatText}
              />
              </NeedsInternetArea>
  );
  const titleField = (
              <div className="flex flex-col gap-1.5">
                <FieldLabel htmlFor="mf-title" required>{tx('Title')}</FieldLabel>
                <input id="mf-title" ref={titleRef} dir="auto" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={tx('Weekly project sync')} className={fieldClass(false)} />
              </div>
  );
  // The day and time as the site writes them ("Wed 4 Nov 2026" · "13:00", 24-hour), not the browser's box.
  const whenFields = (
              /* Side by side from sm up; on a phone each date-time takes the row, so its time shows in full.
                 In the two-column dialog the details column is narrower: one each per row there too. */
              <div className={twoColumns ? 'grid gap-3' : 'grid gap-3 sm:grid-cols-2'}>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <FieldLabel id="mf-start-label" required>{tx('Starts')}</FieldLabel>
                  <DateTimeField
                    label={tx('Starts')}
                    labelId="mf-start-label"
                    value={start}
                    describedBy="mf-tz"
                    today={today}
                    weekStart={weekStart}
                    onChange={(v) => { timesTouched.current = true; setStart(v); }}
                  />
                </div>
                <div className="flex min-w-0 flex-col gap-1.5">
                  <FieldLabel id="mf-end-label">{tx('Ends')}</FieldLabel>
                  <DateTimeField
                    label={tx('Ends')}
                    labelId="mf-end-label"
                    value={end}
                    describedBy="mf-tz"
                    today={today}
                    weekStart={weekStart}
                    clearable
                    // An end set from nothing starts an hour after the start.
                    fill={startIso ? toLocalInputValue(new Date(Date.parse(startIso) + 60 * 60_000).toISOString(), timeZone) : undefined}
                    onChange={(v) => { timesTouched.current = true; setEnd(v); }}
                  />
                </div>
                {/* (Spanning two columns would make a second column in the stacked layout.) */}
                <p id="mf-tz" className={`-mt-1 text-xs text-ink-2 ${twoColumns ? '' : 'sm:col-span-2'}`}>{tx('Times are in company time ({zone}).', { zone: zoneName(timeZone).replace(/_/g, ' ') })}</p>
              </div>
  );
  const freeTimesField = (
              <NeedsInternetArea>
              <FreeTimes userIds={freeTimeUsers} startAt={startIso} minutes={lengthMinutes} rule={seriesId ? null : rule} excludeMeetingId={meeting?.id} projectId={target.projectId} companyId={target.companyId} onPick={pickTime} />
              <MeetingScheduleFinder peopleIds={[...new Set([...freeTimeUsers, ...people.flatMap((p) => (p.kind === 'user' ? [p.id] : []))])]} minutes={lengthMinutes} projectId={target.projectId} companyId={target.companyId} excludeMeetingId={meeting?.id} roomsOn={roomsOn} onPick={pickSchedule} />
              </NeedsInternetArea>
  );
  const repeatFields = (
    <>
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{tx('Repeat')}</FieldLabel>
                <SearchableSelect
                  ariaLabel={tx('Repeat')}
                  options={REPEAT_OPTIONS.map((o) => ({ ...o, label: tx(o.label) }))}
                  value={rule?.freq ?? 'NONE'}
                  // Picking the same repeat again keeps its days.
                  onChange={(v) => {
                    if (v !== (rule?.freq ?? 'NONE')) changeRule(withFrequency(rule, v));
                  }}
                />
                {seriesId ? <p className="text-xs text-ink-2">{tx('This meeting repeats.')}</p> : null}
              </div>
              {rule ? (
                <fieldset role="group" aria-label={tx('Repeat schedule')} className="rounded-2xl border border-line bg-ground/50 p-3.5">
                  <p className="mb-3 flex items-start gap-2 text-sm font-semibold text-ink">
                    <RepeatIcon />
                    <span>{summary}</span>
                  </p>
                  <RecurrenceEditor hideFrequency kind="meeting" value={rule} onChange={changeRule} dueDate={startDay || null} />
                  {untilProblem ? <p role="alert" className="mt-2 text-xs font-medium text-danger">{untilProblem}</p> : null}
                  {firstDay !== startDay ? (
                    <p className="mt-2 text-xs font-medium text-ink">
                      {tx('The first meeting will be on {day}, the first day this repeat gives.', { day: dayLabel(firstDay) })}
                    </p>
                  ) : null}
                  <p className="mt-2 text-xs text-ink-2">
                    {seriesId ? tx('A new repeat applies to all its upcoming repeats.') : tx('Each meeting is created for the next three months, and more follow as time goes on.')}
                  </p>
                </fieldset>
              ) : null}
    </>
  );
  const projectFields = (
    <>
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{tx('Project')}</FieldLabel>
                <SearchableSelect ariaLabel={tx('Project')} placeholder={tx('No project (standalone)')} options={projectOptions} value={projectId} onChange={setProjectId} />
                <p className="text-xs text-ink-2">{tx('Optional — leave blank for a standalone meeting.')}</p>
                {leavesSeries ? (
                  <p role="status" className="text-xs font-medium text-warning">
                    {(() => {
                      const [a, b] = tx('This meeting will leave the series “{name}”.', { name: '\u0000' }).split('\u0000');
                      return <>{a}<bdi>{leavesSeries}</bdi>{b}</>;
                    })()}
                  </p>
                ) : null}
              </div>
              {showCompany ? (
                <div className="flex flex-col gap-1.5">
                  <FieldLabel>{tx('Company')}</FieldLabel>
                  {/* The same select as Project, Repeat and Status. */}
                  <SearchableSelect
                    ariaLabel={tx('Company')}
                    placeholder={tx('Choose a company')}
                    options={companyOptions.map((c) => ({ value: c.id, label: c.name }))}
                    value={companyId ?? ''}
                    onChange={(v) => setCompanyChoice(v || null)}
                    describedBy="mf-company-help"
                  />
                  <p id="mf-company-help" className="text-xs text-ink-2">{tx('A meeting without a project belongs to one of your companies.')}</p>
                </div>
              ) : null}
    </>
  );
  const placeFields = (
              <div className="grid gap-3 sm:grid-cols-2">
                {roomsOn ? (
                <div className="sm:col-span-2">
                  <RoomPicker
                    value={roomId}
                    startAt={startIso}
                    endAt={endIso}
                    meetingId={meeting?.id ?? null}
                    bookingId={fromBooking?.id ?? null}
                    attendeeCount={editing ? 0 : people.length + 1}
                    disabled={limited}
                    currentLabel={meeting?.room?.label ?? meeting?.location ?? null}
                    onChange={(id, room) => {
                      setRoomId(id);
                      if (!room) return;
                      setPrivateAllowed(room.privateAllowed !== false);
                      setLocation(room.label);
                      // A booking has an end: the room's usual length when none is set yet.
                      if (!end && startIso) setEnd(endAfter(toLocalInputValue(startIso, timeZone), room.defaultLength, timeZone));
                    }}
                  />
                  {roomId && privateAllowed && !limited ? (
                    <label className="mt-2 flex min-h-10 items-center gap-2 text-sm text-ink touch-wide:min-h-11">
                      <input type="checkbox" checked={roomPrivate} onChange={(e) => setRoomPrivate(e.target.checked)} className="h-4 w-4 accent-brand" />
                      {tx('Private — the room’s door screen shows only “Booked”')}</label>
                  ) : null}
                </div>
                ) : null}
                <div className="flex flex-col gap-1.5">
                  <FieldLabel htmlFor="mf-loc">{tx('Location')}</FieldLabel>
                  <input id="mf-loc" dir="auto" value={location} onChange={(e) => setLocation(e.target.value)} placeholder={tx('Room 2 / Office')} className={fieldClass(false)} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <FieldLabel htmlFor="mf-link">{tx('Online link')}</FieldLabel>
                  <input
                    id="mf-link"
                    ref={linkRef}
                    type="url"
                    inputMode="url"
                    dir="ltr"
                    // 1.23: with "Create a Teams link" ticked, Teams fills this in (the meeting's own link once made).
                    value={teamsOn ? (hadTeams ? (meeting?.onlineLink ?? '') : '') : onlineLink}
                    // 1.26: a Teams meeting's link is its organizers' to change.
                    disabled={teamsOn || (limited && hadTeams)}
                    aria-invalid={linkError ? true : undefined}
                    aria-describedby={linkError ? 'mf-link-error' : undefined}
                    onChange={(e) => { setOnlineLink(e.target.value); if (linkError) setLinkError(null); }}
                    onBlur={() => { const n = normalizeMeetingLink(onlineLink); if (n && n !== onlineLink) setOnlineLink(n); }}
                    placeholder={teamsOn ? tx('The Teams link goes here') : tx('https://…')}
                    className={`${fieldClass(!!linkError)} disabled:cursor-not-allowed disabled:opacity-70`}
                  />
                </div>
                {linkError ? <p id="mf-link-error" role="alert" className="-mt-1 text-xs font-medium text-danger sm:col-span-2">{linkError}</p> : null}
                {limited ? null : <TeamsLinkField
                  checked={teamsLink}
                  onChange={changeTeamsLink}
                  organizerIsMe={organizerIsMe}
                  hadTeams={hadTeams}
                  pending={teamsPending}
                  repeating={!!rule || !!seriesId}
                />}
              </div>
  );
  // 1.26: what someone invited can't change here, said once where those fields would be.
  const organizersOnly = (
              <p className="rounded-xl bg-ground px-3 py-2 text-xs text-ink-2">{tx('Only the meeting’s organizers can change its project, repeat or online meeting (Teams) link, or cancel it.')}</p>
  );
  const statusField = (
              <div className="flex flex-col gap-1.5">
                <FieldLabel>{tx('Status')}</FieldLabel>
                <SearchableSelect ariaLabel={tx('Status')} options={statusOptions} value={status} onChange={(v) => setStatus(v as MeetingStatus)} />
              </div>
  );
  const descriptionField = (
              <div className="flex flex-col gap-1.5">
                <FieldLabel htmlFor="mf-desc">{tx('Description')}</FieldLabel>
                <textarea id="mf-desc" dir="auto" value={description} onChange={(e) => setDescription(e.target.value)} rows={2} placeholder={tx('Optional agenda summary')} className={fieldClass(false)} />
                {aiReady ? <WriteDescription
                  current={description}
                  disabled={!title.trim()}
                  onUse={setDescription}
                  onWrite={() =>
                    aiApi(apiClient).writeMeetingDescription({
                      title: title.trim(),
                      ...(agenda.some((i) => i.title.trim()) ? { agenda: agenda.map((i) => i.title.trim()).filter(Boolean).slice(0, 30) } : {}),
                      ...(sentence.trim() ? { text: sentence.trim() } : {}),
                    })
                  }
                /> : null}
              </div>
  );
  // A new meeting's people and agenda (an existing meeting's are on its page).
  const peopleFields = !editing ? (
                <>
                  <PeopleField value={people} onChange={changePeople} organizerId={organizerId} target={target} />
                  <AgendaField
                    value={agenda}
                    onChange={setAgenda}
                    leads={leads}
                    minutes={lengthMinutes}
                    draftHint={!title.trim() ? tx('Add a title first.') : !startIso ? tx('Choose when it starts first.') : null}
                    onDraft={!aiReady ? undefined : () =>
                      aiApi(apiClient).draftAgenda({
                        title: title.trim(),
                        ...(description.trim() ? { description: description.trim() } : {}),
                        ...(sentence.trim() ? { text: sentence.trim() } : {}),
                        projectId: projectId || null,
                        startAt: startIso!,
                        minutes: Math.min(720, Math.max(5, lengthMinutes)),
                        peopleIds: leads.map((l) => l.id),
                      })
                    }
                  />
                </>
  ) : null;

  return (
    <ModalPortal>
      <div className={dialogLayer('wide')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        {/* A big form on the shared scale: 720px on a tablet, 960px (two columns) from 1024px, full screen on a phone. */}
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={editing ? tx('Edit meeting') : tx('New meeting')} className={`keyboard-flow-cramped card relative flex ${dialogPanel('wide')} animate-scale-in flex-col overflow-hidden`}>
          {/* 1.23: saved, but Teams couldn't make its link — the notice and Make Teams link (never the form again). */}
          {roomClashes ? (
            <RoomClashes
              clashes={roomClashes.list}
              timeZone={timeZone}
              onOpen={onClose}
              onDone={() => {
                // Then the Teams notice, if the link couldn't be made either.
                if (roomClashes.notice) {
                  setTeamsProblem({ id: roomClashes.id, notice: roomClashes.notice });
                  setRoomClashes(null);
                  return;
                }
                onSaved?.(roomClashes.id);
                onClose();
              }}
            />
          ) : teamsProblem ? (
            <TeamsSaveProblem
              meetingId={teamsProblem.id}
              notice={teamsProblem.notice}
              onDone={() => {
                onSaved?.(teamsProblem.id);
                onClose();
              }}
            />
          ) : (
          /* The fields scroll; the buttons stay in view — above a phone's keyboard, too. */
          <form onSubmit={submit} className="keyboard-flow-body flex min-h-0 flex-1 flex-col" noValidate>
            <div className="keyboard-flow-body flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4 sm:p-6">
              <h2 className="mb-1 font-display text-xl font-bold text-ink">{editing ? tx('Edit meeting') : tx('Schedule a meeting')}</h2>
              {fill ? (
                <p className="-mt-1 text-sm text-ink-2">
                  {(() => {
                    const [a, b] = (joinsSeries
                      ? tx('In the series “{name}” — filled in from its latest meeting. Choose the day.', { name: '\u0000' })
                      : tx('This meeting won’t be in the series “{name}”: it is in another project now.', { name: '\u0000' })
                    ).split('\u0000');
                    return <>{a}<bdi className={joinsSeries ? 'font-medium text-ink' : undefined}>{fill.seriesName}</bdi>{b}</>;
                  })()}
                </p>
              ) : null}
              {error ? (
                <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{error}</p>
              ) : null}
              {twoColumns ? (
                // From 1024px: the meeting's details on the left; the helpers (Describe, Free times) and its
                // people and agenda on the right. Each column in reading order (the DOM's, not CSS order).
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] items-start gap-6">
                  <div data-form-column="details" className="flex min-w-0 flex-col gap-3">
                    {titleField}
                    {whenFields}
                    {limited ? organizersOnly : repeatFields}
                    {limited ? null : projectFields}
                    {placeFields}
                    {statusField}
                    {descriptionField}
                  </div>
                  <div data-form-column="helpers" className="flex min-w-0 flex-col gap-3">
                    {describeField}
                    {freeTimesField}
                    {peopleFields}
                  </div>
                </div>
              ) : (
                <>
                  {phone ? null : describeField}
                  {titleField}
                  {/* Speed pass (Dec 2026): on a phone the title comes before the AI helper. */}
                  {phone ? describeField : null}
                  {whenFields}
                  {freeTimesField}
                  {limited ? organizersOnly : repeatFields}
                  {limited ? null : projectFields}
                  {placeFields}
                  {statusField}
                  {descriptionField}
                  {peopleFields}
                </>
              )}
            </div>
            <div className="flex flex-none items-center gap-2 border-t border-line px-4 py-3 sm:px-6">
              <button type="button" title={tx('Cancel (Esc)')} aria-keyshortcuts="Escape" onClick={onClose} className="!min-h-[44px] flex-1 rounded-xl border border-line px-4 text-sm font-semibold text-ink transition-colors hover:bg-ground disabled:opacity-50">
                {tx('Cancel')}</button>
              <NeedsInternet>
              <Button type="submit" shortcut={editing ? 'save' : 'submit'} showShortcut loading={saveMut.isPending} className="!min-h-[44px] flex-[2]">
                {saveMut.isPending ? (editing ? tx('Saving…') : tx('Scheduling…')) : editing ? tx('Save changes') : tx('Schedule meeting')}
              </Button>
              </NeedsInternet>
            </div>
          </form>
          )}
        </div>
      </div>
      {askScope ? (
        <ConfirmDialog
          title={tx('Save changes to a repeating meeting?')}
          confirmLabel={tx('Save')}
          keepLabel={tx('Go back')}
          tone="primary"
          busy={saveMut.isPending}
          onConfirm={() => saveMut.mutate(scope)}
          onClose={() => setAskScope(false)}
        >
          <SeriesScopeChoice
            value={scope}
            onChange={setScope}
            oneDisabled={ruleChanged ? tx('A new repeat changes all its upcoming repeats.') : null}
            one={{ label: tx('This meeting'), hint: tx('Its other repeats stay as they are.') }}
            series={{ label: tx('All upcoming repeats of this meeting'), hint: tx('Meetings already held stay as they were.') }}
            legend={tx('Which meetings?')}
          />
        </ConfirmDialog>
      ) : null}
    </ModalPortal>
  );
}

/** The end, `minutes` after a start given as the form's local date-time ('' when the start is unreadable). */
function endAfter(start: string, minutes: number, timeZone: string): string {
  const from = fromLocalInputValue(start, timeZone);
  return from ? toLocalInputValue(new Date(Date.parse(from) + minutes * 60_000).toISOString(), timeZone) : '';
}
