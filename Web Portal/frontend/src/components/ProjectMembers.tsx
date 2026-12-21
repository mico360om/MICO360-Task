import { useState } from 'react';
import { kpiLinkState } from '../lib/kpi-from';
import { Link } from 'react-router-dom';
import { FieldLabel } from './ui/Field';
import { Avatar } from './ui/Avatar';
import { SearchableSelect } from './ui/SearchableSelect';
import { TOUCH_SQUARE, TOUCH_TALL } from '../lib/touch';
import { t } from '../lib/i18n';

export type ProjectMemberRole = 'MEMBER' | 'MANAGER';

export interface MemberRef {
  id: string;
  name: string;
  role: ProjectMemberRole;
  /** Their photo (avatar hotfix; null or left out: initials). */
  avatarUrl?: string | null;
  /** Shown beside the name when adding someone (two people can share a name), and searched too. */
  username?: string;
  /** companies: false when they're in none of the project's companies any more (they can't see it). Missing: they can. */
  hasAccess?: boolean;
}

export interface ProjectMembersProps {
  members: MemberRef[];
  addableUsers: MemberRef[];
  canManage: boolean;
  onAdd: (userId: string) => void;
  onRemove: (userId: string) => void;
  /** Promote/demote a member (per-project manager grant, T2.7). */
  onSetRole?: (userId: string, role: ProjectMemberRole) => void;
  /** Project KPIs: where a member's performance opens (for whoever runs the project); none: no link. */
  performanceHref?: (userId: string) => string;
}

/** Per-project team management with manager grants (T9.3 / T2.7). */
export function ProjectMembers({ members, addableUsers, canManage, onAdd, onRemove, onSetRole, performanceHref }: ProjectMembersProps) {
  const [toAdd, setToAdd] = useState('');
  // Removing takes the person off the project at once: the first press asks, the second removes.
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const memberIds = new Set(members.map((m) => m.id));
  const addable = addableUsers.filter((u) => !memberIds.has(u.id));

  return (
    <div className="flex flex-col gap-3">
      <ul className="flex flex-col gap-1">
        {members.length === 0 ? (
          <li className="text-sm text-ink-2">{t('No members yet.')}</li>
        ) : (
          members.map((m) => (
            <li key={m.id} className="flex min-h-[2.75rem] items-center gap-2 rounded-lg border border-line bg-surface px-3 py-1.5 text-sm">
              <Avatar name={m.name} src={m.avatarUrl} size="sm" decorative />
              <span dir="auto" className="min-w-0 truncate text-ink" title={m.name}>{m.name}</span>
              {m.role === 'MANAGER' ? (
                <span className="rounded-full bg-brand/10 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-brand">{t('Manager')}</span>
              ) : null}
              {m.hasAccess === false ? (
                <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
                  <span className="flex-none rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-warning">{t('No access')}</span>
                  <span className="text-xs text-ink-2">{t('Not in any of this project’s companies any more.')}</span>
                </span>
              ) : null}
              {performanceHref ? (
                <Link to={performanceHref(m.id)} state={kpiLinkState('/projects')} aria-label={t('{name}: performance', { name: m.name })} className={`ms-auto flex-none rounded px-1.5 text-xs font-medium text-ink-2 hover:bg-ground hover:text-brand ${TOUCH_TALL}`}>
                  {t('Performance')}
                </Link>
              ) : null}
              {canManage && onSetRole ? (
                m.role === 'MANAGER' ? (
                  <button onClick={() => onSetRole(m.id, 'MEMBER')} aria-label={t('Make {name} a member', { name: m.name })} className={`${performanceHref ? '' : 'ms-auto '}flex-none rounded px-1.5 text-xs font-medium text-ink-2 hover:bg-ground hover:text-brand ${TOUCH_TALL}`}>
                    {t('Make member')}
                  </button>
                ) : (
                  <button onClick={() => onSetRole(m.id, 'MANAGER')} aria-label={t('Make {name} a manager', { name: m.name })} className={`${performanceHref ? '' : 'ms-auto '}flex-none rounded px-1.5 text-xs font-medium text-ink-2 hover:bg-ground hover:text-brand ${TOUCH_TALL}`}>
                    {t('Make manager')}
                  </button>
                )
              ) : null}
              {canManage ? (
                confirmRemove === m.id ? (
                  <span className={`${(canManage && onSetRole) || performanceHref ? '' : 'ms-auto'} flex flex-none items-center gap-1.5 text-xs`}>
                    <span className="text-ink-2">{t('Remove?')}</span>
                    <button onClick={() => { setConfirmRemove(null); onRemove(m.id); }} className={`rounded px-1.5 py-0.5 font-semibold text-danger hover:bg-danger-soft ${TOUCH_TALL}`}>{t('Yes, remove')}</button>
                    <button onClick={() => setConfirmRemove(null)} className={`rounded px-1.5 py-0.5 text-ink-2 hover:bg-ground ${TOUCH_TALL}`}>{t('Keep')}</button>
                  </span>
                ) : (
                  <button
                    onClick={() => setConfirmRemove(m.id)}
                    aria-label={t('Remove {name}', { name: m.name })}
                    className={`${(canManage && onSetRole) || performanceHref ? '' : 'ms-auto'} grid h-7 w-7 flex-none place-items-center rounded text-base text-ink-2 hover:bg-ground hover:text-danger ${TOUCH_SQUARE}`}
                  >
                    ×
                  </button>
                )
              ) : null}
            </li>
          ))
        )}
      </ul>

      {canManage && addable.length > 0 ? (
        <div className="flex flex-col gap-1">
          <FieldLabel htmlFor="add-member-select" required>
            {t('Add a member')}
          </FieldLabel>
          <div className="flex items-center gap-2">
            {/* Searched by name or username; the same box as every other people list (keyboard, phone, right to left). */}
            <SearchableSelect
              id="add-member-select"
              ariaLabel={t('Add a member')}
              placeholder={t('Select a teammate…')}
              options={addable.map((u) => ({ value: u.id, label: u.name, hint: u.username, icon: <Avatar name={u.name} src={u.avatarUrl} size="sm" decorative /> }))}
              value={toAdd}
              onChange={setToAdd}
              className="min-w-0 flex-1"
            />
            <button
              onClick={() => { if (toAdd) { onAdd(toAdd); setToAdd(''); } }}
              disabled={!toAdd}
              className="h-10 flex-none rounded-lg border border-line px-4 text-sm font-semibold text-brand hover:border-brand disabled:opacity-50 touch-wide:!h-11"
            >
              {t('Add')}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
