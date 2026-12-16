import { useId, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AssignmentRow } from '../../../api/training';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { EmptyState } from '../../ui/EmptyState';
import { LoadError } from '../../ui/LoadError';
import { fieldClass } from '../../ui/Field';
import { useCompanyTimeZone } from '../../../lib/useCompanyTimeZone';
import { FilterField, Glyph, Notice, TARGET_KIND_LABELS, dayWords, instantWords, peopleCount, problemText } from './manage-ui';
import { MANAGE_KEY, REPORTS_KEY, manageKeys, tc, useManageCourses } from './manage-queries';
import { AssignDialog } from './AssignDialog';
import { plural, t } from '../../../lib/i18n';

/** "Due 1 Dec", "Due 14 days after assigned", "No due date". */
export function dueText(a: Pick<AssignmentRow, 'dueDay' | 'dueDays'>): string {
  if (a.dueDay) return t('Due {day}', { day: dayWords(a.dueDay) });
  if (a.dueDays) return plural(a.dueDays, { one: 'Due {count} day after assigned', other: 'Due {count} days after assigned' });
  return t('No due date');
}

/** A New staff only rule's due: "Due 10 days after they join", "No due date". */
export const newStaffDueText = (a: Pick<AssignmentRow, 'dueDays'>): string => (a.dueDays ? plural(a.dueDays, { one: 'Due {count} day after they join', other: 'Due {count} days after they join' }) : t('No due date'));

/** "12 people · 5 finished · 2 overdue". */
const peopleText = (n: { people: number; completed: number; overdue: number }) =>
  t('{people} · {completed} finished · {overdue} overdue', { people: peopleCount(n.people), completed: n.completed.toLocaleString('en-US'), overdue: n.overdue.toLocaleString('en-US') });

type NewStaffLine = { kind: 'newStaff'; ruleId: string; rows: AssignmentRow[]; courseTitles: string[]; on: boolean; people: number; completed: number; overdue: number };

/**
 * One line of the Assigned list: an assignment, or a New staff only rule (owner answer 2, 12 Nov) — its
 * assignments (one per course) shown as one row, switched off or on for all its courses at once.
 */
export type AssignedLine = { kind: 'assignment'; row: AssignmentRow } | NewStaffLine;

/** The list's lines, in the server's order (a rule where its first course is). */
export function assignedLines(rows: readonly AssignmentRow[]): AssignedLine[] {
  const out: AssignedLine[] = [];
  const rules = new Map<string, NewStaffLine>();
  for (const row of rows) {
    if (!row.ruleId) {
      out.push({ kind: 'assignment', row });
      continue;
    }
    const line = rules.get(row.ruleId);
    if (line) {
      line.rows.push(row);
      if (!line.courseTitles.includes(row.courseTitle)) line.courseTitles.push(row.courseTitle);
      line.on = line.on && !row.frozen;
      line.people += row.people;
      line.completed += row.completed;
      line.overdue += row.overdue;
    } else {
      const fresh: NewStaffLine = { kind: 'newStaff', ruleId: row.ruleId, rows: [row], courseTitles: [row.courseTitle], on: !row.frozen, people: row.people, completed: row.completed, overdue: row.overdue };
      rules.set(row.ruleId, fresh);
      out.push(fresh);
    }
  }
  return out;
}

const rowButton = '!min-h-[40px] touch-wide:!min-h-11';
/** What a Withdraw confirmation is about: one assignment, one person of a group of people, or all of them. */
type Withdrawing = { courseTitle: string; text: string; run: () => Promise<unknown> };


/**
 * Manage → Assigned: every assignment (a Training manager counts only the people in her companies), filtered by
 * course; "Assign a course" (with a live preview) and Withdraw (finished courses are kept, unfinished ones
 * withdrawn). New staff only rows are switched off (nobody new gets it, nobody loses anything) — never deleted here.
 */
export function AssignmentsTab() {
  const qc = useQueryClient();
  const timeZone = useCompanyTimeZone();
  const filterId = useId();
  const [params, setParams] = useSearchParams();
  const [courseId, setCourseId] = useState(params.get('course') ?? '');
  const [assigning, setAssigning] = useState(params.get('assign') === '1');
  const [done, setDone] = useState<string | null>(null);
  const [withdrawing, setWithdrawing] = useState<Withdrawing | null>(null);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const [switchingOff, setSwitchingOff] = useState<NewStaffLine | null>(null);
  const [switchProblem, setSwitchProblem] = useState<string | null>(null);
  const coursesQ = useManageCourses();
  const listQ = useQuery({ queryKey: manageKeys.assignments(courseId), queryFn: () => tc().assignments(courseId || undefined) });
  const lines = assignedLines(listQ.data?.assignments ?? []);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: MANAGE_KEY });
    void qc.invalidateQueries({ queryKey: REPORTS_KEY });
  };

  const withdraw = useMutation({
    mutationFn: (w: Withdrawing) => w.run(),
    onSuccess: () => {
      setWithdrawing(null);
      setDone(t('Withdrawn. Finished courses are kept.'));
      refresh();
    },
  });
  const switchRule = useMutation({
    mutationFn: ({ ruleId, on }: { ruleId: string; on: boolean }) => tc().updateRule(ruleId, { active: on }),
    onMutate: () => setSwitchProblem(null),
    onSuccess: (_r, v) => {
      setSwitchingOff(null);
      setDone(v.on ? t('Switched on. Everyone who joined since it was set up gets it, and people who join later.') : t('Switched off. Nobody new gets it; nobody loses anything.'));
      refresh();
    },
    onError: (err, v) => {
      if (v.on) setSwitchProblem(t('Couldn’t switch it on. {problem}', { problem: problemText(err) }));
    },
  });

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <FilterField label={t('Course')} htmlFor={filterId} className="min-w-[12rem] max-w-md flex-1">
          <select id={filterId} value={courseId} onChange={(e) => setCourseId(e.target.value)} className={fieldClass(false, 'w-full')}>
            <option value="">{t('All courses')}</option>
            {(coursesQ.data?.courses ?? []).map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
          </select>
        </FilterField>
        <Button
          onClick={() => {
            setDone(null);
            setAssigning(true);
          }}
          className="!min-h-[44px]"
        >
          {Glyph.plus}
          {t('Assign a course')}
        </Button>
      </div>
      {done ? <Notice tone="ok">{done}</Notice> : null}
      {switchProblem ? <Notice>{switchProblem}</Notice> : null}

      {listQ.isError ? (
        <LoadError what={t('the assigned courses')} onRetry={() => void listQ.refetch()} />
      ) : listQ.isLoading ? (
        <div className="skeleton h-48 rounded-2xl" role="status" aria-label={t('Loading the assigned courses')} />
      ) : lines.length === 0 ? (
        <EmptyState title={t('Nothing assigned yet')} description={t('Assign a published course to a person, a group, a department, a company or a project’s team.')} />
      ) : (
        <ul aria-label={t('Assigned')} className="card divide-y divide-line overflow-hidden">
          {lines.map((line) => {
            if (line.kind === 'assignment') {
              const a = line.row;
              const isPeople = a.targetKind === 'PEOPLE';
              const shown = isPeople && open.has(a.id);
              const membersId = `members-${a.id}`;
              return (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
                  <div className="min-w-0 flex-[1_1_18rem]">
                    <div className="flex flex-wrap items-center gap-2">
                      <span dir="auto" className="font-semibold text-ink [overflow-wrap:anywhere]">{a.courseTitle}</span>
                      <Badge tone={a.mandatory ? 'brand' : 'neutral'}>{a.mandatory ? t('Mandatory') : t('Optional')}</Badge>
                    </div>
                    {isPeople ? (
                      <p dir="auto" className="mt-0.5 text-sm text-ink [overflow-wrap:anywhere]">{a.targetLabel}</p>
                    ) : (
                      <p dir="auto" className="mt-0.5 text-sm text-ink [overflow-wrap:anywhere]">{`${TARGET_KIND_LABELS[a.targetKind]}: ${a.targetLabel}`}</p>
                    )}
                    <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-2">
                      <span>{dueText(a)}</span>
                      <span>{peopleText(a)}</span>
                      <span>{a.createdByName ? t('By {name} · {day}', { name: a.createdByName, day: instantWords(a.createdAt, timeZone) }) : t('Added {day}', { day: instantWords(a.createdAt, timeZone) })}</span>
                    </p>
                    {isPeople ? (
                      <>
                        <button
                          type="button"
                          aria-expanded={shown}
                          aria-controls={membersId}
                          onClick={() => setOpen((cur) => {
                            const next = new Set(cur);
                            if (!next.delete(a.id)) next.add(a.id);
                            return next;
                          })}
                          className="mt-1 inline-flex min-h-[32px] items-center rounded-md text-xs font-semibold text-brand underline-offset-2 hover:underline touch-wide:!min-h-11"
                        >
                          {shown ? t('Hide people') : t('Show people')}
                        </button>
                        {shown ? (
                          <ul id={membersId} aria-label={t('People in {course}', { course: a.courseTitle })} className="mt-1 divide-y divide-line rounded-lg border border-line">
                            {a.members.map((m) => (
                              <li key={m.assignmentId} className="flex items-center justify-between gap-3 px-3 py-1">
                                <span dir="auto" className="min-w-0 text-sm text-ink [overflow-wrap:anywhere]">{m.name}</span>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  aria-label={t('Withdraw {name}', { name: m.name })}
                                  onClick={() => {
                                    withdraw.reset();
                                    setWithdrawing({ courseTitle: a.courseTitle, text: t('“{course}” for {target}.', { course: a.courseTitle, target: m.name }), run: () => tc().withdraw(m.assignmentId) });
                                  }}
                                  className={rowButton}
                                >
                                  {t('Withdraw')}</Button>
                              </li>
                            ))}
                          </ul>
                        ) : null}
                      </>
                    ) : null}
                  </div>
                  {isPeople && !a.batchId ? null : (
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        withdraw.reset();
                        setWithdrawing(
                          isPeople
                            ? { courseTitle: a.courseTitle, text: t('“{course}” for {target}.', { course: a.courseTitle, target: a.targetLabel }), run: () => tc().withdrawBatch(a.batchId!) }
                            : { courseTitle: a.courseTitle, text: t('“{course}” for {kind} {target}.', { course: a.courseTitle, kind: TARGET_KIND_LABELS[a.targetKind].toLowerCase(), target: a.targetLabel }), run: () => tc().withdraw(a.id) },
                        );
                      }}
                      className={rowButton}
                    >
                      {isPeople ? t('Withdraw all') : t('Withdraw')}
                    </Button>
                  )}
                </li>
              );
            }
            const first = line.rows[0]!;
            return (
              <li key={`rule-${line.ruleId}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-2.5">
                <div className="min-w-0 flex-[1_1_18rem]">
                  <div className="flex flex-wrap items-center gap-2">
                    <span dir="auto" className="font-semibold text-ink [overflow-wrap:anywhere]">{line.courseTitles.join(', ')}</span>
                    <Badge tone="info">{t('New staff only')}</Badge>
                    <Badge tone={first.mandatory ? 'brand' : 'neutral'}>{first.mandatory ? t('Mandatory') : t('Optional')}</Badge>
                    {line.on ? null : <Badge tone="neutral">{t('Switched off')}</Badge>}
                  </div>
                  <p dir="auto" className="mt-0.5 text-sm text-ink [overflow-wrap:anywhere]">{`${TARGET_KIND_LABELS[first.targetKind]}: ${first.targetLabel}`}</p>
                  <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-ink-2">
                    <span>{newStaffDueText(first)}</span>
                    <span>{peopleText(line)}</span>
                  </p>
                </div>
                {line.on ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      switchRule.reset();
                      setSwitchingOff(line);
                    }}
                    className={rowButton}
                  >
                    {t('Switch off')}</Button>
                ) : (
                  <Button variant="secondary" size="sm" loading={switchRule.isPending && switchRule.variables?.ruleId === line.ruleId} onClick={() => switchRule.mutate({ ruleId: line.ruleId, on: true })} className={rowButton}>
                    {t('Switch on')}</Button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {assigning ? (
        <AssignDialog
          initialCourseIds={courseId ? [courseId] : []}
          onClose={() => {
            setAssigning(false);
            if (params.get('assign')) {
              const next = new URLSearchParams(params);
              next.delete('assign');
              setParams(next, { replace: true });
            }
          }}
          onAssigned={(reach, newStaff) => setDone(newStaff ? t('Done. People who join from now on get it.') : reach === null ? t('Assigned.') : t('Assigned. It reaches {people}.', { people: peopleCount(reach) }))}
        />
      ) : null}
      {withdrawing ? (
        <ConfirmDialog
          title={t('Withdraw this assignment?')}
          confirmLabel={t('Withdraw')}
          keepLabel={t('Keep it')}
          busy={withdraw.isPending}
          error={withdraw.isError ? t('Couldn’t withdraw it. {problem}', { problem: problemText(withdraw.error) }) : null}
          onConfirm={() => withdraw.mutate(withdrawing)}
          onClose={() => setWithdrawing(null)}
        >
          <p dir="auto">{withdrawing.text}</p>
          <p className="mt-2">{t('Finished courses are kept. Unfinished courses from it are withdrawn, unless the person has the course another way.')}</p>
        </ConfirmDialog>
      ) : null}
      {switchingOff ? (
        <ConfirmDialog
          title={t('Switch off New staff only?')}
          confirmLabel={t('Switch off')}
          keepLabel={t('Keep it on')}
          busy={switchRule.isPending}
          error={switchRule.isError ? t('Couldn’t switch it off. {problem}', { problem: problemText(switchRule.error) }) : null}
          onConfirm={() => switchRule.mutate({ ruleId: switchingOff.ruleId, on: false })}
          onClose={() => setSwitchingOff(null)}
        >
          <p dir="auto">{t('{course} for {kind} {target}.', { course: switchingOff.courseTitles.join(t(', ')), kind: TARGET_KIND_LABELS[switchingOff.rows[0]!.targetKind].toLowerCase(), target: switchingOff.rows[0]!.targetLabel })}</p>
          <p className="mt-2">
            {switchingOff.courseTitles.length === 1
              ? t('Nobody new gets it from now on. Nobody loses anything: people who have it keep it. You can switch it on again.')
              : t('Nobody new gets them from now on. Nobody loses anything: people who have them keep them. You can switch it on again.')}
          </p>
        </ConfirmDialog>
      ) : null}
    </div>
  );
}
