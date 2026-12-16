import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import type { HealthRow, HealthRowWeighed, ItemQuery, RagReason } from '../../api/management';
import { ProjectAvatar } from '../ProjectAvatar';
import { EmptyState } from '../ui/EmptyState';
import { STATUS_LABEL, idleText, milestoneText } from '../../lib/management';
import { ListButton, NumberButton, RagMark, Section, type OpenList } from './parts';
import { TaskKey } from '../TaskKey';
import { healthClass } from '../../lib/colour-classes';
import { msg, plural, t } from '../../lib/i18n';

type Sort = 'worst' | 'name' | 'late' | 'done';
const SORTS: { value: Sort; label: string }[] = [
  { value: 'worst', label: msg('Worst first') },
  { value: 'late', label: msg('Most late tasks') },
  { value: 'done', label: msg('Least done') },
  { value: 'name', label: msg('Name') },
];
const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
/** 44px on touch screens (the global rule makes them only 32px). */
const TOUCH = 'touch-wide:!min-h-11';

function sortRows(rows: HealthRow[], sort: Sort): HealthRow[] {
  if (sort === 'worst') return rows; // the server's order: red, amber, green; then most late; then name
  const copy = [...rows];
  if (sort === 'name') return copy.sort((a, b) => collator.compare(a.name, b.name));
  if (sort === 'late') return copy.sort((a, b) => b.late - a.late || collator.compare(a.name, b.name));
  return copy.sort((a, b) => a.completionPct - b.completionPct || collator.compare(a.name, b.name));
}

/** The list a reason is about, if it has one. */
function reasonList(code: RagReason['code'], projectId: string): ItemQuery | null {
  if (code === 'MILESTONE_LATE') return { metric: 'late-milestones', projectId };
  if (code === 'MANY_LATE' || code === 'LATE_TASKS') return { metric: 'late-tasks', projectId };
  if (code === 'MANY_MISSING_CHECKS' || code === 'MISSING_CHECKS') return { metric: 'missing-checks', projectId };
  return null;
}

function Milestone({ row, onOpen, onOpenTask }: { row: HealthRow; onOpen: OpenList; onOpenTask: (id: string) => void }) {
  const m = row.nextMilestone;
  if (!m) return <span className="text-ink-3">—</span>;
  // Waiting for approval: never late while it waits (owner, 30 Oct) — milestoneText says it waits.
  const late = !m.waiting && m.daysLeft !== null && m.daysLeft < 0;
  return (
    <span className="block min-w-0">
      {/* 1.22.3: its number first; the title truncates, the number never does. In a narrow column the
          title moves under the number (wrap) instead of widening the table. */}
      <button type="button" onClick={() => onOpenTask(m.id)} className={`flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 text-start hover:underline ${TOUCH}`}>
        <TaskKey value={m.key} />
        <span className="block min-w-0 truncate font-medium text-ink" title={m.title}>
          <bdi>{m.title}</bdi>
        </span>
      </button>
      {late ? (
        <ListButton label={t('Late milestones in {project}', { project: row.name })} query={{ metric: 'late-milestones', projectId: row.id }} onOpen={onOpen} className="text-xs font-semibold text-danger">
          {milestoneText(m)}
        </ListButton>
      ) : (
        <span className="block text-xs text-ink-2">{milestoneText(m)}</span>
      )}
    </span>
  );
}

function Reasons({ row, onOpen }: { row: HealthRow; onOpen: OpenList }) {
  return (
    <ul className="space-y-0.5 text-xs">
      {row.reasons.map((r) => {
        // 1.23.8: the reasons in the health colours (Red late, Amber at risk), as the health badges.
        const tone = healthClass(r.level)?.text && r.level !== 'GREEN' ? healthClass(r.level)!.text : 'text-ink-2';
        const query = reasonList(r.code, row.id);
        return (
          <li key={r.code + r.text} className={tone}>
            {query ? (
              <ListButton label={r.text} query={query} onOpen={onOpen}>
                <bdi>{r.text}</bdi>
              </ListButton>
            ) : (
              <bdi>{r.text}</bdi>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function DoneBar({ pct, byWeight = false }: { pct: number; byWeight?: boolean }) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <span className="w-9 text-end tabular-nums text-ink">{pct}%</span>
      <span aria-hidden="true" className="h-1.5 w-14 overflow-hidden rounded-full bg-ground">
        <span className="block h-full rounded-full bg-success" style={{ width: `${pct}%` }} />
      </span>
      {/* 1.23.5: a project counting its completion by weight says so. */}
      {byWeight ? <span className="w-full text-[11px] text-ink-2">{t('by weight')}</span> : null}
    </span>
  );
}

/**
 * Project health: every project's mark (a word and a dot) with its reasons, % done, late tasks, the
 * next milestone, missing checks and the last activity — worst first. A table on wide screens (1280 and
 * up, where all eight columns fit beside the menu), cards below that (a phone, a tablet, a laptop, a
 * narrow window). Every count opens the list behind it.
 */
export function HealthSection({
  rows,
  today,
  timeZone,
  onOpen,
  onOpenTask,
  chosenHidden,
  noneAtAll,
}: {
  rows: HealthRow[];
  today: string;
  timeZone: string;
  onOpen: OpenList;
  onOpenTask: (id: string) => void;
  /** Projects were chosen, but the filters leave them out: the owner chosen, or their status. */
  chosenHidden?: 'owner' | 'status' | null;
  /** The company has no project at all (not just none matching the filters). */
  noneAtAll?: boolean;
}) {
  const [sort, setSort] = useState<Sort>('worst');
  const shown = useMemo(() => sortRows(rows, sort), [rows, sort]);
  const late = (r: HealthRow) => (
    <NumberButton value={r.late} label={plural(r.late, { one: '{count} late task in {project}', other: '{count} late tasks in {project}' }, { project: r.name })} query={{ metric: 'late-tasks', projectId: r.id }} onOpen={onOpen} tone="overdue" />
  );
  const missing = (r: HealthRow) => (
    <NumberButton value={r.missingChecks} label={plural(r.missingChecks, { one: '{count} missing check in {project}', other: '{count} missing checks in {project}' }, { project: r.name })} query={{ metric: 'missing-checks', projectId: r.id }} onOpen={onOpen} tone="danger" />
  );
  const name = (r: HealthRow) => (
    <Link to={`/projects/${encodeURIComponent(r.id)}`} className={`flex min-w-0 items-center gap-2 hover:underline ${TOUCH}`}>
      <ProjectAvatar project={r} size="sm" />
      <span className="min-w-0">
        <span className="line-clamp-2 font-semibold text-ink" title={r.name}>
          <bdi>{r.name}</bdi>
        </span>
        <span className="block truncate text-xs text-ink-3">
          {r.code} · {t(STATUS_LABEL[r.status])}
          {r.owner ? <> · <bdi>{r.owner.name}</bdi></> : null}
        </span>
      </span>
    </Link>
  );

  return (
    <Section
      id="mgmt-health"
      now
      title={t('Project health')}
      note={t('Red: a milestone is late, a quarter or more of the open tasks are late (at least 3), or 3 or more checks are missing. Amber: any late task or missing check, or an active project with no change for 14 days.')}
      action={
        rows.length > 1 ? (
          <label className="flex items-center gap-1.5 text-sm text-ink-2">
            {t('Sort')}<select value={sort} onChange={(e) => setSort(e.target.value as Sort)} className={`h-9 rounded-lg border border-line bg-surface px-2 text-sm text-ink ${TOUCH}`}>
              {SORTS.map((s) => (
                <option key={s.value} value={s.value}>{t(s.label)}</option>
              ))}
            </select>
          </label>
        ) : null
      }
    >
      {rows.length === 0 && noneAtAll ? (
        <EmptyState
          bare
          title={t('No projects yet')}
          description={t('Each project’s health shows here once there is one: its late tasks, milestones and checks.')}
          action={
            <Link to="/projects" className={`inline-flex items-center rounded-xl border border-line bg-surface px-4 py-2 text-sm font-semibold text-ink transition-colors hover:border-brand/30 hover:bg-ground ${TOUCH}`}>
              {t('Go to Projects')}</Link>
          }
        />
      ) : rows.length === 0 ? (
        <EmptyState
          bare
          title={t('No projects to show')}
          description={
            chosenHidden === 'owner'
              ? t('The projects you chose have another owner. Choose Owner: Anyone, or clear the filters.')
              : chosenHidden
              ? t('The projects you chose have a status the filter leaves out. Tick their status, or clear the filters.')
              : t('No project matches these filters. Choose other statuses or projects, or clear the filters.')
          }
        />
      ) : (
        <>
          <div className="hidden table-scroll overflow-x-auto xl:block">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('Project health, {sort}', { sort: t(SORTS.find((s) => s.value === sort)!.label).toLowerCase() })}</caption>
              <thead>
                <tr className="border-b border-line text-start text-xs font-semibold uppercase tracking-wide text-ink-3">
                  <th scope="col" className="px-2 py-2 text-start">{t('Mark')}</th>
                  <th scope="col" className="px-2 py-2 text-start">{t('Project')}</th>
                  <th scope="col" className="px-2 py-2 text-end">{t('Done')}</th>
                  <th scope="col" className="px-2 py-2 text-center">{t('Late')}</th>
                  <th scope="col" className="px-2 py-2 text-start">{t('Next milestone')}</th>
                  <th scope="col" className="px-2 py-2 text-center">{t('Missing checks')}</th>
                  <th scope="col" className="px-2 py-2 text-start">{t('Last activity')}</th>
                  <th scope="col" className="px-2 py-2 text-start">{t('Why')}</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((r) => (
                  <tr key={r.id} className="border-b border-line align-top last:border-0">
                    <td className="px-2 py-2.5"><RagMark rag={r.rag} /></td>
                    <td className="max-w-[16rem] px-2 py-2">{name(r)}</td>
                    <td className="px-2 py-2.5"><DoneBar pct={r.completionPct} byWeight={(r as HealthRowWeighed).completionBy === 'WEIGHT'} /></td>
                    <td className="px-2 py-1.5 text-center">{late(r)}</td>
                    <td className="max-w-[12rem] px-2 py-2"><Milestone row={r} onOpen={onOpen} onOpenTask={onOpenTask} /></td>
                    <td className="px-2 py-1.5 text-center">{missing(r)}</td>
                    <td className="whitespace-nowrap px-2 py-2.5 text-ink-2">{idleText(r.lastActivityAt, today, timeZone)}</td>
                    <td className="min-w-[10rem] px-2 py-2.5"><Reasons row={r} onOpen={onOpen} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="grid gap-3 lg:grid-cols-2 xl:hidden" aria-label={t('Projects')}>
            {shown.map((r) => (
              <li key={r.id} className="min-w-0 rounded-xl border border-line p-3">
                <div className="flex items-start justify-between gap-2">
                  {name(r)}
                  <RagMark rag={r.rag} />
                </div>
                <div className="mt-2"><Reasons row={r} onOpen={onOpen} /></div>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
                  <div>
                    <dt className="text-xs text-ink-3">{t('Done')}</dt>
                    <dd><DoneBar pct={r.completionPct} byWeight={(r as HealthRowWeighed).completionBy === 'WEIGHT'} /></dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-3">{t('Last activity')}</dt>
                    <dd className="text-ink-2">{idleText(r.lastActivityAt, today, timeZone)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-3">{t('Late tasks')}</dt>
                    <dd className="-ms-2">{late(r)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-3">{t('Missing checks')}</dt>
                    <dd className="-ms-2">{missing(r)}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-xs text-ink-3">{t('Next milestone')}</dt>
                    <dd><Milestone row={r} onOpen={onOpen} onOpenTask={onOpenTask} /></dd>
                  </div>
                </dl>
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}
