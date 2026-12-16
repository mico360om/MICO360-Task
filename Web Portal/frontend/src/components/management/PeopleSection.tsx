import type { PersonRow } from '../../api/management';
import { Avatar } from '../ui/Avatar';
import { EmptyState } from '../ui/EmptyState';
import { shortDay } from '../../lib/management';
import { NumberButton, Section, type OpenList } from './parts';
import { currentLang, plural, t } from '../../lib/i18n';

/**
 * People and workload: who has late work, who is over the Workload page's daily limit on a working day
 * this week (the number counts days), and open meeting action items with the overdue ones — in the
 * projects shown here. Every number opens its own list.
 */
export function PeopleSection({ people, week, limit, onOpen }: { people: PersonRow[]; week: string; limit: number; onOpen: OpenList }) {
  const late = (p: PersonRow) => <NumberButton value={p.lateTasks} label={plural(p.lateTasks, { one: '{name}: {count} late task', other: '{name}: {count} late tasks' }, { name: p.name })} query={{ metric: 'late-tasks', personId: p.id }} onOpen={onOpen} tone="overdue" />;
  const over = (p: PersonRow) => (
    <NumberButton value={p.overloadedDays.length} label={plural(p.overloadedDays.length, { one: '{name}: {count} day over the limit this week', other: '{name}: {count} days over the limit this week' }, { name: p.name })} query={{ metric: 'person-overloaded', personId: p.id }} onOpen={onOpen} tone="danger" />
  );
  const days = (p: PersonRow) =>
    p.overloadedDays.length ? <span className="text-xs text-ink-2">{p.overloadedDays.map((d) => t('{day} ({count})', { day: shortDay(d.date), count: d.count })).join(currentLang() === 'ar' ? '، ' : ', ')}</span> : null;
  const actions = (p: PersonRow) => (
    <NumberButton value={p.openActions} label={plural(p.openActions, { one: '{name}: {count} open action item', other: '{name}: {count} open action items' }, { name: p.name })} query={{ metric: 'person-actions', personId: p.id }} onOpen={onOpen} />
  );
  const overdue = (p: PersonRow) =>
    p.overdueActions ? (
      <NumberButton
        value={p.overdueActions}
        display={plural(p.overdueActions, { other: '{count} overdue' })}
        label={plural(p.overdueActions, { one: '{name}: {count} overdue action item', other: '{name}: {count} overdue action items' }, { name: p.name })}
        query={{ metric: 'overdue-actions', personId: p.id }}
        onOpen={onOpen}
        tone="danger"
      />
    ) : null;
  const who = (p: PersonRow) => (
    <span className="flex min-w-0 items-center gap-2">
      <Avatar name={p.name} src={p.avatarUrl} size="sm" />
      <span className="min-w-0 truncate font-medium text-ink" title={p.name}>
        <bdi>{p.name}</bdi>
      </span>
    </span>
  );

  return (
    <Section id="mgmt-people" now title={t('People and workload')} note={t('This week from {day}. Overloaded: more than {limit} open tasks due on a working day (the Workload limit).', { day: shortDay(week), limit })}>
      {people.length === 0 ? (
        <EmptyState bare title={t('Nobody is behind')} description={t('Nobody has late work, an overloaded day or open action items in these projects.')} />
      ) : (
        <>
          <div className="hidden table-scroll overflow-x-auto lg:block">
            <table className="w-full text-sm">
              <caption className="sr-only">{t('People with late work, overloaded days or open action items')}</caption>
              <thead>
                <tr className="border-b border-line text-xs font-semibold uppercase tracking-wide text-ink-3">
                  <th scope="col" className="px-2 py-2 text-start">{t('Person')}</th>
                  <th scope="col" className="px-2 py-2 text-center">{t('Late tasks')}</th>
                  <th scope="col" className="px-2 py-2 text-start">{t('Overloaded days')}</th>
                  <th scope="col" className="px-2 py-2 text-start">{t('Open action items')}</th>
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.id} className="border-b border-line last:border-0">
                    <td className="max-w-[16rem] px-2 py-2">{who(p)}</td>
                    <td className="px-2 py-1.5 text-center">{late(p)}</td>
                    <td className="px-2 py-1.5">
                      <span className="flex flex-wrap items-center gap-x-2 whitespace-nowrap">{over(p)}{days(p)}</span>
                    </td>
                    <td className="px-2 py-1.5">
                      <span className="flex flex-wrap items-center gap-x-1 whitespace-nowrap">{actions(p)}{overdue(p)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2 md:grid-cols-1 lg:hidden" aria-label={t('People')}>
            {people.map((p) => (
              <li key={p.id} className="min-w-0 rounded-xl border border-line p-3">
                {who(p)}
                <dl className="mt-2 grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <dt className="text-xs text-ink-3">{t('Late tasks')}</dt>
                    <dd className="-ms-2">{late(p)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-3">{t('Overloaded days')}</dt>
                    <dd className="-ms-2">{over(p)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-3">{t('Action items')}</dt>
                    <dd className="-ms-2">{actions(p)}</dd>
                  </div>
                </dl>
                {days(p) || overdue(p) ? <div className="mt-1 flex flex-wrap items-center gap-x-2">{days(p)}{overdue(p)}</div> : null}
              </li>
            ))}
          </ul>
        </>
      )}
    </Section>
  );
}
