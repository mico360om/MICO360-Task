import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient, assetUrl } from '../../api/client';
import { BIRTHDAY_KEYS, birthdaysApi, type MyBirthdayCard } from '../../api/birthdays';
import { greetingName, useBirthdayToday } from '../../lib/own-user';
import { MARK_WORDS } from '../../lib/birthday';
import { useAuthStore } from '../../stores/auth-store';
import { Avatar } from '../ui/Avatar';
import { t } from '../../lib/i18n';

const SHOWN = 4;

/** The company's birthday card (21 Dec 2026; when it is switched on): the same words as the greeting, with its logo. */
function CompanyCard({ c }: { c: MyBirthdayCard }) {
  return (
    <section aria-labelledby="bday-greeting-title" className="card relative overflow-hidden border-2 border-brand/40 bg-gradient-to-br from-warning-soft via-surface to-brand/10 px-5 py-6" data-birthday-greeting="card">
      <span aria-hidden="true" className="pointer-events-none absolute -top-3 end-1 rotate-12 sm:end-1/4 select-none text-7xl opacity-20">🎈</span>
      <div className="relative flex flex-col items-center gap-4 text-center sm:flex-row sm:gap-6 sm:text-start">
        <span aria-hidden="true" className="text-6xl leading-none">🎂</span>
        <div className="min-w-0 flex-1">
          <h2 id="bday-greeting-title" dir="auto" className="break-words font-display text-xl font-bold text-ink">
            {c.title}
          </h2>
          <p dir="auto" className="mt-1 break-words text-base text-ink">{c.body}</p>
        </div>
        {c.logoUrl ? (
          <img src={assetUrl(c.logoUrl)} alt={c.company} className="h-14 w-auto max-w-[11rem] flex-none rounded-lg bg-white object-contain p-2" />
        ) : (
          <p className="flex-none text-sm font-semibold text-brand">
            <bdi>{c.company}</bdi>
          </p>
        )}
      </div>
    </section>
  );
}

/**
 * Birthdays on the Dashboard (20 Dec 2026): on the person's own birthday a warm card (compact under an appreciation's
 * banner — its look wins), and on any day with colleagues' birthdays a slim card naming them (close circle first) with
 * "See today’s birthdays" to Today's birthdays. Nothing at all on an ordinary day (no room taken).
 */
export function BirthdayDashboard({ appreciated }: { appreciated: boolean }) {
  const mine = useBirthdayToday();
  const user = useAuthStore((s) => s.user);
  const q = useQuery({ queryKey: BIRTHDAY_KEYS.today, queryFn: () => birthdaysApi(apiClient).today(), staleTime: 5 * 60_000 });
  // Only on their own day: the company's card, when it has one (a failure just leaves the usual greeting).
  const card = useQuery({ queryKey: BIRTHDAY_KEYS.myCard, queryFn: () => birthdaysApi(apiClient).myCard(), enabled: mine && !appreciated, staleTime: 5 * 60_000, retry: false }).data?.card;
  const people = q.data?.people ?? [];
  if (!mine && people.length === 0) return null;
  return (
    <div className="flex flex-col gap-3" data-birthday-dashboard>
      {mine ? (
        appreciated ? (
          <p className="flex items-center gap-2 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-medium text-ink" data-birthday-greeting="compact">
            <span aria-hidden="true">🎂</span>
            {t('And happy birthday, {name}!', { name: greetingName(user) })}
          </p>
        ) : card ? (
          <CompanyCard c={card} />
        ) : (
          <section aria-labelledby="bday-greeting-title" className="card card-pad flex items-center gap-4 border-brand/20 bg-brand/[0.04]" data-birthday-greeting="full">
            <span aria-hidden="true" className="grid h-12 w-12 flex-none place-items-center rounded-2xl bg-brand/10 text-2xl">
              🎂
            </span>
            <div className="min-w-0">
              <h2 id="bday-greeting-title" className="font-display text-lg font-bold text-ink">
                {t('Happy birthday, {name}!', { name: greetingName(user) })}
              </h2>
              <p className="text-sm text-ink-2">{t('Wishing you a wonderful year ahead, from all of us.')}</p>
            </div>
          </section>
        )
      ) : null}
      {people.length ? (
        <section aria-labelledby="bday-today-title" className="card flex flex-wrap items-center gap-3 px-4 py-3" data-birthday-today-card>
          <h2 id="bday-today-title" className="flex items-center gap-2 text-sm font-semibold text-ink">
            <span aria-hidden="true">🎉</span>
            {t('Birthdays today')}
          </h2>
          <ul className="order-last flex min-w-0 basis-full flex-wrap items-center gap-2 sm:order-none sm:basis-auto sm:flex-1">
            {people.slice(0, SHOWN).map((p) => (
              <li key={p.id} className="inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-full bg-ground py-0.5 pe-2.5 ps-0.5 text-sm text-ink">
                <Avatar name={p.name} src={p.avatarUrl} size="sm" />
                <bdi className="truncate">{p.name}</bdi>
                {p.mark ? <span className="shrink-0 text-xs text-ink-2">({t(MARK_WORDS[p.mark])})</span> : null}
              </li>
            ))}
            {people.length > SHOWN ? <li className="text-sm text-ink-2">{t('+{count} more', { count: people.length - SHOWN })}</li> : null}
          </ul>
          <Link to="/birthdays" className="ms-auto inline-flex min-h-11 items-center rounded-lg px-3 text-sm font-medium text-brand hover:bg-brand/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 touch-wide:min-h-11">
            {t('See today’s birthdays')}
          </Link>
        </section>
      ) : null}
    </div>
  );
}
