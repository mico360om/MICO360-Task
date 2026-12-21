import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { departmentsApi, type PersonCard as Card } from '../../api/departments';
import { Avatar } from '../ui/Avatar';
import { t } from '../../lib/i18n';
import { birthdayText } from '../../lib/birthday';

/** Birthdays (20 Dec 2026): the day and month the server adds (the year only for the person and administrators). */
function birthdayOf(card: Card): { month: number; day: number; year?: number | null } | null {
  const b = (card.extra as { birthday?: { month?: unknown; day?: unknown; year?: unknown } } | undefined)?.birthday;
  return b && typeof b.month === 'number' && typeof b.day === 'number' ? { month: b.month, day: b.day, year: typeof b.year === 'number' ? b.year : null } : null;
}

/**
 * The read-only person card (Department Management, shared with Birthdays): name, job title and department, as every
 * staff member may see them (never clients or guests: the server answers 404). `extra` is a slot for other features'
 * lines (Birthdays adds the day and month) — given the card so it can read `card.extra`.
 */
export function PersonCard({ userId, extra }: { userId: string; extra?: (card: Card) => ReactNode }) {
  const q = useQuery({ queryKey: ['people', userId, 'card'], queryFn: () => departmentsApi(apiClient).personCard(userId), staleTime: 60_000 });
  if (q.isLoading) return <div className="skeleton h-16 w-full rounded-xl" aria-hidden="true" />;
  const card = q.data;
  if (!card) return null;
  return (
    <section data-person-card aria-label={t('About {name}', { name: card.name })} className="flex items-start gap-3 rounded-xl border border-line bg-surface p-3">
      <Avatar name={card.name} src={card.avatarUrl} size="md" />
      <dl className="min-w-0 flex-1 text-sm">
        <dt className="sr-only">{t('Name')}</dt>
        <dd className="truncate font-semibold text-ink"><bdi>{card.name}</bdi></dd>
        <dt className="sr-only">{t('Designation')}</dt>
        <dd className="truncate text-ink-2">{card.jobTitle ? <bdi>{card.jobTitle}</bdi> : t('No designation')}</dd>
        <dt className="sr-only">{t('Department')}</dt>
        <dd className="truncate text-ink-2">
          {card.department ? (
            <Link to={`/departments/${encodeURIComponent(card.department.id)}`} className="text-brand hover:underline">
              <bdi>{card.department.active ? card.department.name : t('{name} (inactive)', { name: card.department.name })}</bdi>
            </Link>
          ) : (
            t('No department')
          )}
        </dd>
        {birthdayOf(card) ? (
          <>
            <dt className="sr-only">{t('Birthday')}</dt>
            <dd data-card-birthday className="truncate text-ink-2">
              <span aria-hidden="true">🎂 </span>
              {birthdayText(birthdayOf(card), true)}
            </dd>
          </>
        ) : null}
        {extra ? extra(card) : null}
      </dl>
    </section>
  );
}
