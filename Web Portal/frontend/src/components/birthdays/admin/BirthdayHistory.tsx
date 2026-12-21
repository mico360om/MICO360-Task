import { useId, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../../api/client';
import { BIRTHDAY_KEYS, birthdaysApi, type BirthdayMark, type BirthdaysPage, type HistoryRow } from '../../../api/birthdays';
import { useDialog } from '../../../hooks/useDialog';
import { pageOf, plainText } from '../../../lib/birthday-lists';
import { msg, plural, t } from '../../../lib/i18n';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { EmptyState } from '../../ui/EmptyState';
import { LoadError } from '../../ui/LoadError';
import { ModalPortal } from '../../ui/ModalPortal';
import { SearchableSelect } from '../../ui/SearchableSelect';
import { dialogLayer, dialogPanel } from '../../ui/dialog-size';
import { ChannelBadges, LIST_GRID, ListTools, Pager, PersonLine, TOUCH, dayWords, momentWords, useBirthdayList } from './parts';

/** How the person told knows the one celebrating (seen from outside: not "your team"). */
const HOW: Record<BirthdayMark, string> = { reportsToYou: msg('Their manager'), team: msg('Same project team'), department: msg('Same department') };

/** Who was told about one person's birthday that year, by which channel and how it went. */
function RecipientsDialog({ of, year, onClose }: { of: HistoryRow; year: number; onClose: () => void }) {
  const ref = useDialog(onClose);
  const id = useId();
  const q = useQuery({ queryKey: [...BIRTHDAY_KEYS.history, of.id, year], queryFn: () => birthdaysApi(apiClient).recipients(of.id, year) });
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const find = plainText(search);
  const p = pageOf((q.data?.recipients ?? []).filter((r) => !find || plainText(r.name).includes(find)), page);
  return (
    <ModalPortal>
      <div className={dialogLayer('form')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className={`card relative flex ${dialogPanel('form')} animate-scale-in flex-col overflow-hidden`} data-birthday-recipients>
          <div className="border-b border-line px-5 py-4">
            <h2 id={`${id}-title`} className="font-display text-lg font-semibold text-ink">
              {t('Told about {name}', { name: of.name })}
            </h2>
            <p className="mt-0.5 text-sm text-ink-2">{t('“Sent” means it was handed to the bell, phone or email service, not that it was read.')}</p>
          </div>
          <div tabIndex={0} role="region" aria-label={t('People told')} className="min-h-0 flex-1 overflow-y-auto px-5 py-3 outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand">
            {q.isError ? <LoadError what={t('the people told')} onRetry={() => void q.refetch()} /> : null}
            {q.isLoading ? <div className="skeleton h-40 rounded-xl" aria-hidden="true" /> : null}
            {q.data && q.data.recipients.length > 8 ? (
              <input
                type="search"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder={t('Find a person…')}
                aria-label={t('Find a person told')}
                className="mb-2 min-h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink touch-wide:!min-h-11"
              />
            ) : null}
            {p.rows.length ? (
              <ul className="divide-y divide-line">
                {p.rows.map((r) => (
                  <li key={r.id} className="flex flex-col gap-1.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4" data-birthday-recipient={r.name}>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink">
                        <bdi>{r.name}</bdi>
                        {r.mark ? <span className="ms-1.5 text-xs font-normal text-ink-2">({t(HOW[r.mark])})</span> : null}
                      </p>
                      <p className="text-xs text-ink-2">{momentWords(r.sentAt, q.data!.zone)}</p>
                    </div>
                    <ChannelBadges of={r} />
                  </li>
                ))}
              </ul>
            ) : q.data && search ? (
              <p className="py-4 text-sm text-ink-2">{t('Nobody matches')}</p>
            ) : null}
            {q.data?.others ? <p className="mt-2 text-sm text-ink-2">{plural(q.data.others, { one: 'And {count} person in a company you don’t manage.', other: 'And {count} people in companies you don’t manage.' })}</p> : null}
            <Pager {...p} onPage={setPage} />
          </div>
          <div className="flex justify-end border-t border-line px-5 py-3">
            <Button variant="secondary" className={TOUCH} onClick={onClose}>
              {t('Close')}
            </Button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

/** The greetings of a year: each person, when, by which channels, and who else was told. */
export function HistoryTab({ d }: { d: BirthdaysPage }) {
  const [year, setYear] = useState(d.year);
  const [open, setOpen] = useState<HistoryRow | null>(null);
  const q = useQuery({ queryKey: [...BIRTHDAY_KEYS.history, year], queryFn: () => birthdaysApi(apiClient).history(year) });
  const h = q.data;
  const rows = (h?.rows ?? []).map((r) => ({ ...r, month: Number(r.day.slice(5, 7)), jobTitle: null }));
  const list = useBirthdayList(rows, 'newest');
  return (
    <div data-birthday-history-tab>
      <ListTools
        list={list}
        places={d}
        sorts={['newest', 'oldest', 'name', 'nameDown', 'told']}
        months
        name={t('Greeted', undefined, 'birthday')}
        before={
          (h?.years.length ?? 0) > 1 ? (
            <SearchableSelect className="w-full sm:w-28" ariaLabel={t('Year')} value={String(year)} onChange={(y) => setYear(Number(y))} options={h!.years.map((y) => ({ value: String(y), label: String(y) }))} />
          ) : null
        }
      />
      {q.isError ? <LoadError what={t('the greetings')} onRetry={() => void q.refetch()} /> : null}
      {q.isLoading ? <div className="skeleton h-40 rounded-xl" aria-hidden="true" /> : null}
      {list.rows.length && h ? (
        <ul className={LIST_GRID} data-birthday-sent>
          {list.rows.map((r) => (
            <li key={r.id} className="card flex min-w-0 flex-col gap-2 px-3.5 py-3" data-birthday-row={r.name}>
              <div className="flex items-start gap-3">
                <PersonLine p={r}>
                  <Badge tone="success" className="flex-none">{t('Greeted', undefined, 'birthday')}</Badge>
                </PersonLine>
              </div>
              <p className="text-xs text-ink-2">{t('Birthday {day} · greeted {time}', { day: dayWords(r.day), time: momentWords(r.sentAt, h.zone, false) })}</p>
              {r.greeting ? <ChannelBadges of={r.greeting} /> : null}
              <div className="mt-auto">
                {r.recipients > 0 ? (
                  <Button size="sm" variant="secondary" className={TOUCH} aria-label={t('See who was told about {name}', { name: r.name })} onClick={() => setOpen(r)}>
                    {plural(r.toldCount, { one: '{count} person told', other: '{count} people told' })}
                  </Button>
                ) : (
                  <p className="text-sm text-ink-2">{r.toldCount ? plural(r.toldCount, { one: '{count} person told', other: '{count} people told' }) : t('Nobody else was told')}</p>
                )}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {h && !list.rows.length ? (
        list.filtered ? (
          <EmptyState compact title={t('Nobody matches')} description={t('Try another name or clear the filters.')} />
        ) : (
          <EmptyState compact title={year === d.year ? t('No greetings yet this year') : t('No greetings in {year}', { year })} description={t('Each person is greeted once a year, at 8:00 on their birthday.')} />
        )
      ) : null}
      <Pager {...list} onPage={list.setPage} />
      <p className="mt-3 text-xs text-ink-2">{t('Names of the people told are kept for 12 months, then only the number. Greetings from before 21 December 2026 show the number only.')}</p>
      {open ? <RecipientsDialog of={open} year={year} onClose={() => setOpen(null)} /> : null}
    </div>
  );
}
