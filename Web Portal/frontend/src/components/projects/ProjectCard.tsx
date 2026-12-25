import { DepartmentChips } from '../departments/DepartmentChips';
import { Fragment, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { projectOrderState } from '../../lib/project-steps';
import type { ProjectOverview, ProjectOverviewWithHealth, ProjectStatus } from '../../api/projects';
import { ProjectAvatar } from '../ProjectAvatar';
import { Avatar } from '../ui/Avatar';
import { ActionMenu, type ActionMenuItem } from '../meeting/ActionMenu';
import { ProjectStatusMenu } from './ProjectStatusMenu';
import { nextDueLabel, progressOf, targetLabel, updatedLabel } from '../../lib/project-list';
import { HealthBadge } from './HealthBadge';
import { StarButton, StarredEdge } from '../stars/StarButton';
import { HEALTH_CLASS, healthClass } from '../../lib/colour-classes';

import { plural, t } from '../../lib/i18n';

export interface ProjectCardProps {
  /** 1.23.5: with its health when the server sends it. */
  project: ProjectOverviewWithHealth;
  /** Today's 'YYYY-MM-DD' in the company time zone. */
  today: string;
  now: Date;
  timeZone: string;
  /** Change the status (people who may); without it the status is a plain label. */
  onChangeStatus?: (project: ProjectOverview, status: ProjectStatus) => void;
  /** Open the project's edit form (people who may). */
  onEdit?: (project: ProjectOverview) => void;
  /** Ask to archive the project (people who may). */
  onArchive?: (project: ProjectOverview) => void;
  /** The list's order as shown, handed on so the project's page steps through it (Previous / Next project). */
  order?: string[];
}

/** How many team faces show before "+N". */
const FACES = 4;

const MORE_BUTTON =
  'grid h-8 w-8 place-items-center rounded-lg border border-line bg-surface text-ink-2 transition-colors hover:border-brand/40 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 touch-wide:-m-1.5 touch-wide:h-11 touch-wide:w-11';

function Figure({ label, children, late, long }: { label: string; children: ReactNode; late?: boolean; long?: boolean }) {
  return (
    // The value shows above its label; the label comes first for screen readers.
    <div className="flex min-w-0 flex-col-reverse px-4 py-2.5">
      <dt className="truncate text-[11px] text-ink-2">{label}</dt>
      <dd data-late={late === undefined ? undefined : String(late)} className={`truncate font-display font-bold tabular-nums ${long ? 'text-sm leading-[1.4rem]' : 'text-lg leading-tight'} ${late ? 'text-danger' : 'text-ink'}`}>
        {children}
      </dd>
    </div>
  );
}

/**
 * A project on the Projects page: its colour, picture and name; under the name its status (a menu
 * for those who may change it) and code · number · client; "⋯"; progress and last update; open, overdue and next
 * due; the team, owner and target date. The title is the card's one link — stretched over the
 * card — and the buttons sit above it, so nothing interactive is nested.
 */
export function ProjectCard({ project: p, today, now, timeZone, onChangeStatus, onEdit, onArchive, order }: ProjectCardProps) {
  const navigate = useNavigate();
  // 1.23.5: completion in the project's own mode (by weight when it counts by weight; the count as before otherwise).
  const byWeight = p.health?.completion.mode === 'WEIGHT' && p.stats.total > 0;
  const counted = progressOf(p.stats);
  const progress = byWeight
    ? { pct: p.health!.completion.pct, text: plural(p.stats.total, { one: '{pct}% by weight · {done} of {count} task', other: '{pct}% by weight · {done} of {count} tasks' }, { pct: p.health!.completion.pct, done: p.stats.done }) }
    : counted;
  const risk = p.health?.topRisk ?? null;
  const accountable = p.health?.accountable ?? null;
  const target = targetLabel(p, today, timeZone);
  const next = nextDueLabel(p.stats.nextDue, today);
  const meta: ReactNode[] = [
    <span key="code" className="rounded bg-ground px-1.5 py-px font-mono text-[11px] text-ink-2">{p.code}</span>,
    ...(p.number ? [<span key="number">{t('No.')} <bdi>{p.number}</bdi></span>] : []),
    ...(p.clientName ? [<bdi key="client">{p.clientName}</bdi>] : []),
  ];
  const faces = p.team.slice(0, FACES);
  const more = Math.max(0, p.teamCount - faces.length);
  const teamText = more
    ? plural(more, { one: 'Team: {names} and {count} more', other: 'Team: {names} and {count} more' }, { names: faces.map((m) => m.name).join(t(', ', undefined, 'list')) })
    : t('Team: {names}', { names: faces.map((m) => m.name).join(t(', ', undefined, 'list')) });

  const actions: ActionMenuItem[] = [];
  if (onEdit) actions.push({ label: t('Edit'), onSelect: () => onEdit(p) });
  actions.push({ label: t('Open board'), onSelect: () => navigate(`/board?project=${encodeURIComponent(p.id)}`) });
  if (onArchive && p.status !== 'ARCHIVED') actions.push({ label: t('Archive…'), danger: true, onSelect: () => onArchive(p) });

  return (
    <article
      data-project-card
      className="relative flex flex-col rounded-2xl border border-line bg-surface shadow-card transition-[border-color,box-shadow] duration-200 hover:border-brand/30 hover:shadow-lift focus-within:z-20"
    >
      {/* The project's colour, cut to the card's round corners (a thin strip with corners of its own sticks out
          of them). Its own layer, so the card itself never clips its menus. */}
      <span aria-hidden="true" data-colour-strip className="pointer-events-none absolute inset-0 overflow-hidden rounded-[calc(1rem-1px)]">
        <span className="absolute inset-x-0 top-0 h-1" style={{ background: p.color }} />
      </span>
      <StarredEdge kind="project" id={p.id} className="rounded-2xl" />

      <div className="flex items-start gap-3 px-4 pb-3 pt-5">
        {/* Initials as large text (19px bold): white then reads at 3:1 or more on every colour the
            project form offers — at the usual 14px, #B7791F falls short of 4.5:1. */}
        <ProjectAvatar project={p} size="lg" className="shadow-soft !text-[1.2rem]" />
        <div className="flex min-w-0 flex-1 flex-col self-stretch">
          <h2 className="font-display text-base font-bold leading-snug">
            <Link
              to={`/projects/${p.id}`}
              state={order ? projectOrderState(order) : undefined}
              title={p.clientName ? `${p.name} · ${p.clientName}` : p.name}
              className="line-clamp-2 text-ink outline-none [overflow-wrap:anywhere] after:absolute after:inset-0 after:rounded-2xl after:content-[''] hover:text-brand focus-visible:after:ring-2 focus-visible:after:ring-brand/60"
            >
              <bdi>{p.name}</bdi>
            </Link>
          </h2>
          {/* The status sits under the name, so a long name keeps the card's width; at the foot of this part, so
              the statuses and codes of a row of cards line up whether a name takes one line or two. */}
          <div className="mt-auto flex pt-1.5 flex-wrap items-center gap-x-2 gap-y-1">
            <span className="relative z-10 flex">
              <ProjectStatusMenu project={p} onChange={onChangeStatus ? (s) => onChangeStatus(p, s) : undefined} />
            </span>
            {p.health ? (
              <span className="relative z-10 flex">
                <HealthBadge rag={p.health.rag} reasons={p.health.reasons} projectName={p.name} />
              </span>
            ) : null}
            {/* Two lines at most, so the client is readable beside the code and number; the card's link covers this
                line, so the whole client name is in the link's tooltip. */}
            <p data-testid="project-meta" className="line-clamp-2 w-full min-w-0 text-xs [overflow-wrap:anywhere] leading-relaxed text-ink-2">
              {meta.map((part, i) => (
                <Fragment key={i}>
                  {i ? <span aria-hidden="true" className="text-ink-3"> · </span> : null}
                  {part}
                </Fragment>
              ))}
            </p>
            {/* Department Management: its departments (each opens its page, above the card's link). */}
            <DepartmentChips departments={p.departments} className="relative z-10 w-full" />
          </div>
        </div>
        <div className="relative z-10 -me-1 flex flex-none items-center gap-1 max-md:gap-3">
          {p.status !== 'ARCHIVED' ? <StarButton kind="project" id={p.id} name={p.name} /> : null}
          <ActionMenu label={t('More actions for {name}', { name: p.name })} items={actions} buttonClassName={MORE_BUTTON} />
        </div>
      </div>

      <div className="px-4 pb-3">
        <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-ground">
          <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${progress.pct}%`, background: p.color }} />
        </div>
        <p className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 text-xs text-ink-2">
          <span data-testid="project-progress">
            {p.stats.total ? <ProgressText text={progress.text} pct={progress.pct} /> : progress.text}
          </span>
          <span>{updatedLabel(p.stats.lastActivityAt, now, timeZone)}</span>
        </p>
        {/* 1.23.5: the worst automatic risk, in one line (the project page lists them all). */}
        {risk ? (
          <p data-testid="project-risk" title={risk.title} className={`mt-1.5 flex min-w-0 items-center gap-1.5 text-xs font-medium ${healthClass(risk.level)?.text ?? HEALTH_CLASS.AT_RISK.text}`}>
            <RiskIcon />
            <span className="sr-only">{t('Top risk:')} </span>
            <bdi className="min-w-0 truncate">{risk.title}</bdi>
            {p.health!.riskCount > 1 ? <span className="flex-none text-ink-2">+{p.health!.riskCount - 1}</span> : null}
          </p>
        ) : null}
      </div>

      <dl className="grid grid-cols-[1fr_1fr_1.5fr] divide-x divide-line border-y border-line rtl:divide-x-reverse">
        <Figure label={t('Open', undefined, 'status')}>{p.stats.open}</Figure>
        <Figure label={t('Overdue')} late={p.stats.overdue > 0}>{p.stats.overdue}</Figure>
        <Figure label={t('Next due')} long={next.short.length > 8}>
          <span aria-hidden="true">{next.short}</span>
          <span className="sr-only">{next.long}</span>
        </Figure>
      </dl>

      {/* Two lines (three on a very narrow card) — the team and the target date, then who is accountable — so they sit in the same place
          on every card, however long a name is. */}
      <div className="mt-auto space-y-2 px-4 py-3 text-xs text-ink-2">
        <div className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1">
          {faces.length ? (
            <span data-testid="project-team" className="flex flex-none items-center">
              <span className="sr-only">{teamText}</span>
              {/* A small overlap, so each face keeps both initials in view. */}
              <span aria-hidden="true" className="flex items-center -space-x-1 rtl:space-x-reverse">
                {faces.map((m) => (
                  <span key={m.id} data-face className="flex rounded-full">
                    <Avatar name={m.name} src={m.avatarUrl} size="sm" />
                  </span>
                ))}
                {more ? (
                  <span className="grid h-6 min-w-6 place-items-center rounded-full border border-surface bg-ground px-1 text-[10px] font-semibold text-ink-2">+{more}</span>
                ) : null}
              </span>
            </span>
          ) : null}
          <span data-late={String(target.late)} className={`ms-auto whitespace-nowrap ${target.late ? `font-semibold ${HEALTH_CLASS.LATE.text}` : ''}`}>
            {target.text}
          </span>
        </div>
        <div data-testid="project-owner" className="flex min-h-6 min-w-0 items-center gap-1.5">
          {accountable ? (
            // 1.23.5: who is accountable — its manager (named, else on its team), else its owner.
            <>
              <Avatar name={accountable.name} src={accountable.avatarUrl} size="sm" />
              <span className="min-w-0 truncate">
                {accountable.role === 'MANAGER' ? t('Manager') : t('Owner')} · <bdi className="font-medium text-ink">{accountable.name}</bdi>
              </span>
            </>
          ) : p.owner ? (
            <span className="min-w-0 truncate">
              {t('Owner')} · <bdi className="font-medium text-ink">{p.owner.name}</bdi>
            </span>
          ) : (
            <span className="text-ink-3">{t('No owner')}</span>
          )}
        </div>
      </div>
    </article>
  );
}

/** "63% done · 25 of 40 tasks" with its first figure in bold (wherever the language puts it). */
function ProgressText({ text, pct }: { text: string; pct: number }) {
  const figure = `${pct}%`;
  const at = text.indexOf(figure);
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <span className="font-semibold text-ink">{figure}</span>
      {text.slice(at + figure.length)}
    </>
  );
}

function RiskIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="flex-none">
      <path d="M12 9v4M12 17h.01" />
      <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
    </svg>
  );
}
