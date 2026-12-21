import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../../../api/client';
import { BIRTHDAY_KEYS, birthdaysApi, type AskResult, type BirthdaysPage, type MissingBirthday } from '../../../api/birthdays';
import { useDialog } from '../../../hooks/useDialog';
import { birthdayText } from '../../../lib/birthday';
import { canAsk, daysUntil, within } from '../../../lib/birthday-lists';
import { dayText, instantDayText } from '../../../lib/day-words';
import { downloadBlob } from '../../../lib/download';
import { plural, t } from '../../../lib/i18n';
import { Badge } from '../../ui/Badge';
import { Button, buttonClass } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { EmptyState } from '../../ui/EmptyState';
import { ModalPortal } from '../../ui/ModalPortal';
import { Segmented } from '../../ui/Segmented';
import { dialogLayer, dialogPanel } from '../../ui/dialog-size';
import { BirthdayDateFields, FormButtons, useBirthdayForm } from '../BirthdayFields';
import { LIST_GRID, ListTools, Pager, PersonLine, TOUCH, problemText, useBirthdayList } from './parts';

/** At most this many people are asked in one press (the server's own limit). */
const ASK_AT_ONCE = 500;
const ROW = 'card flex min-w-0 items-center gap-3 px-3.5 py-3';
const noMatch = () => <EmptyState compact title={t('Nobody matches')} description={t('Try another name or clear the filters.')} />;

/** How far away a birthday is, in words. */
function when(today: string, on: string): string {
  const n = daysUntil(today, on);
  return n === 0 ? t('Today') : n === 1 ? t('Tomorrow') : plural(n, { one: 'In {count} day', other: 'In {count} days' });
}

export type Range = 1 | 7 | 30 | 90;

/** The birthdays coming up: today, or the next 7, 30 or 90 days. */
export function UpcomingTab({ d, range, onRange }: { d: BirthdaysPage; range: Range; onRange: (r: Range) => void }) {
  const list = useBirthdayList(within(d.upcoming, d.today, range), 'date');
  return (
    <div data-birthday-upcoming-tab>
      <ListTools
        list={list}
        places={d}
        sorts={['date', 'name', 'nameDown']}
        months
        name={t('Upcoming')}
        before={
          <Segmented<Range>
            label={t('How far ahead')}
            value={range}
            onPick={(r) => {
              list.setPage(1);
              onRange(r);
            }}
            options={[
              { value: 1, label: t('Today') },
              { value: 7, label: t('Next 7 days') },
              { value: 30, label: t('Next 30 days') },
              { value: 90, label: t('Next 90 days') },
            ]}
          />
        }
      />
      {list.rows.length ? (
        <ul className={LIST_GRID} data-birthday-upcoming>
          {list.rows.map((p) => (
            <li key={p.id} className={ROW} data-birthday-row={p.name}>
              <PersonLine p={p}>
                <div className="flex-none text-end">
                  <p className="text-sm font-medium text-ink">{birthdayText(p)}</p>
                  <p className="text-xs text-ink-2">
                    {p.today ? null : when(d.today, p.on)}
                    {p.turns ? `${p.today ? '' : ' · '}${t('Turns {age}', { age: p.turns })}` : null}
                  </p>
                  <Badge tone={p.today ? 'brand' : 'info'}>{p.today ? t('Today') : t('Upcoming')}</Badge>
                </div>
              </PersonLine>
            </li>
          ))}
        </ul>
      ) : list.filtered ? (
        noMatch()
      ) : (
        <EmptyState
          compact
          title={range === 1 ? t('No birthdays today') : t('No birthdays in this period')}
          description={d.counts.withBirthday ? t('People who keep their birthday private aren’t listed.') : t('Birthdays show here as soon as people have one.')}
          action={range === 90 ? undefined : <Button variant="secondary" className={TOUCH} onClick={() => onRange(90)}>{t('Show the next 90 days')}</Button>}
        />
      )}
      <Pager {...list} onPage={list.setPage} />
    </div>
  );
}

/** Birthdays kept private: administrators only. */
export function PrivateTab({ d }: { d: BirthdaysPage }) {
  const list = useBirthdayList(d.private ?? [], 'date');
  return (
    <div data-birthday-private-tab>
      <p className="mb-3 text-sm text-ink-2">{t('These people chose to keep their birthday to themselves. They get their own greeting; nobody else is told. Only administrators see this list.')}</p>
      <ListTools list={list} places={d} sorts={['date', 'name', 'nameDown']} months name={t('Private')} />
      {list.rows.length ? (
        <ul className={LIST_GRID}>
          {list.rows.map((p) => (
            <li key={p.id} className={ROW} data-birthday-row={p.name}>
              <PersonLine p={p}>
                <div className="flex flex-none flex-col items-end gap-0.5">
                  <span className="text-sm font-medium text-ink">{birthdayText(p)}</span>
                  <Badge tone="neutral">{t('Private')}</Badge>
                </div>
              </PersonLine>
            </li>
          ))}
        </ul>
      ) : list.filtered ? (
        noMatch()
      ) : (
        <EmptyState compact title={t('No private birthdays')} description={t('A person can keep their birthday private in My settings.')} />
      )}
      <Pager {...list} onPage={list.setPage} />
    </div>
  );
}

/** "Add" beside a name: the day, month and optional year, saved for that person. */
function AddBirthdayDialog({ person, onClose, onDone }: { person: MissingBirthday; onClose: () => void; onDone: () => void }) {
  const ref = useDialog(onClose);
  const id = useId();
  const f = useBirthdayForm(undefined, (b) => birthdaysApi(apiClient).setForUser(person.id, b), onDone);
  return (
    <ModalPortal>
      <div className={dialogLayer('small')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className={`card relative ${dialogPanel('small')} animate-scale-in overflow-y-auto p-5`} data-birthday-add-dialog>
          <h2 id={`${id}-title`} className="mb-3 font-display text-lg font-semibold text-ink">
            {t('Birthday of {name}', { name: person.name })}
          </h2>
          <BirthdayDateFields value={f.draft} onChange={f.setDraft} error={f.error} idPrefix={`${id}-add`} disabled={f.pending} />
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <Button type="button" variant="secondary" className="touch-wide:min-h-11" disabled={f.pending} onClick={onClose}>
              {t('Cancel')}
            </Button>
            <FormButtons f={f} hasOne={false} />
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}

/** What an "Ask for it" did, in one line. */
function askText(r: AskResult): string {
  const n = (reason: string) => r.skipped.filter((s) => s.reason === reason).length;
  const parts = [r.asked ? plural(r.asked, { one: '{count} person was asked.', other: '{count} people were asked.' }) : t('Nobody was asked.')];
  if (n('recent')) parts.push(plural(n('recent'), { one: '{count} was already asked in the last 7 days.', other: '{count} were already asked in the last 7 days.' }));
  if (n('off')) parts.push(plural(n('off'), { one: '{count} turned these notices off.', other: '{count} turned these notices off.' }));
  if (n('failed')) parts.push(plural(n('failed'), { one: '{count} couldn’t be asked. Try again later.', other: '{count} couldn’t be asked. Try again later.' }));
  const answered = n('has') + n('declined') + n('unknown');
  if (answered) parts.push(plural(answered, { one: '{count} has answered since.', other: '{count} have answered since.' }));
  return parts.join(' ');
}

/** People with no birthday: Add, Ask for it, or "Prefers not to say"; and the Excel way. */
export function MissingTab({ d, onNotice }: { d: BirthdaysPage; onNotice: (text: string | null, problem?: boolean) => void }) {
  const qc = useQueryClient();
  const api = birthdaysApi(apiClient);
  const list = useBirthdayList(d.missing, 'name');
  const [adding, setAdding] = useState<MissingBirthday | null>(null);
  const [asking, setAsking] = useState<MissingBirthday[] | null>(null);
  const [declining, setDeclining] = useState<MissingBirthday | null>(null);
  const [exporting, setExporting] = useState(false);
  const refresh = () => qc.invalidateQueries({ queryKey: ['birthday'] });
  const ask = useMutation({
    mutationFn: (ids: string[]) => api.ask(ids),
    onSuccess: async (r) => {
      setAsking(null);
      onNotice(askText(r));
      await refresh();
    },
  });
  const decline = useMutation({
    mutationFn: (v: { id: string; name: string; declined: boolean }) => api.setDeclined(v.id, v.declined),
    onSuccess: async (_r, v) => {
      setDeclining(null);
      onNotice(v.declined ? t('{name} is off the list and won’t be asked.', { name: v.name }) : t('{name} is back on the list.', { name: v.name }));
      await refresh();
    },
    onError: (e, v) => (v.declined ? undefined : onNotice(problemText(e), true)),
  });
  const download = async () => {
    setExporting(true);
    onNotice(null);
    try {
      const blob = await api.missingFile();
      downloadBlob(blob instanceof File ? blob.name : 'People with no birthday.xlsx', blob);
    } catch (e) {
      onNotice(problemText(e, t('Couldn’t download the file. Try again.')), true);
    } finally {
      setExporting(false);
    }
  };
  const toAsk = list.all.filter((p) => canAsk(p.askedAt)).slice(0, ASK_AT_ONCE);
  return (
    <div data-birthday-missing-tab>
      <ListTools
        list={list}
        places={d}
        sorts={d.admin ? ['name', 'nameDown', 'asked'] : ['name', 'nameDown']}
        name={t('No birthday yet')}
        after={
          d.missing.length ? (
            <>
              <Button variant="secondary" className={TOUCH} loading={exporting} onClick={() => void download()}>
                {t('Download Excel')}
              </Button>
              {d.admin ? (
                <Button className={TOUCH} disabled={!toAsk.length} onClick={() => setAsking(toAsk)} data-birthday-ask-all>
                  {list.filtered ? plural(toAsk.length, { one: 'Ask {count} person', other: 'Ask {count} people' }) : t('Ask everyone')}
                </Button>
              ) : null}
            </>
          ) : null
        }
      />
      {d.missing.length ? (
        <p className="mb-3 text-xs text-ink-2">
          {d.admin
            ? t('Or download the list, add each birthday, then bring it back with Import → Users → “Fill in missing details for people already here”.')
            : t('Download the list, add each birthday and give it to an administrator to import.')}{' '}
          {d.admin ? (
            <Link to="/import" className="font-medium text-brand hover:underline">
              {t('Open Import')}
            </Link>
          ) : null}
        </p>
      ) : null}
      {list.rows.length ? (
        <ul className={LIST_GRID} data-birthday-missing>
          {list.rows.map((p) => (
            <li key={p.id} className="card flex min-w-0 flex-col gap-2.5 px-3.5 py-3" data-birthday-row={p.name}>
              <div className="flex items-start gap-3">
                <PersonLine
                  p={p}
                  note={
                    <p className="truncate text-start text-xs text-ink-2">
                      <bdi dir="ltr">{p.email}</bdi>
                    </p>
                  }
                >
                  <Badge tone="warning" className="flex-none">{t('Missing', undefined, 'birthday')}</Badge>
                </PersonLine>
              </div>
              {d.admin ? (
                <div className="mt-auto flex flex-wrap items-center gap-1.5">
                  <Button size="sm" className={TOUCH} aria-label={t('Add the birthday of {name}', { name: p.name })} onClick={() => setAdding(p)}>
                    {t('Add')}
                  </Button>
                  {canAsk(p.askedAt) ? (
                    <Button size="sm" variant="secondary" className={TOUCH} aria-label={t('Ask {name} for their birthday', { name: p.name })} onClick={() => setAsking([p])}>
                      {t('Ask for it')}
                    </Button>
                  ) : (
                    <span className="px-1 text-xs text-ink-2">{t('Asked on {day}', { day: instantDayText(p.askedAt!, d.zone, { year: false }) })}</span>
                  )}
                  <Button size="sm" variant="ghost" className={`!px-2 ${TOUCH}`} aria-label={t('{name} prefers not to say', { name: p.name })} onClick={() => setDeclining(p)}>
                    {t('Prefers not to say')}
                  </Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : list.filtered ? (
        noMatch()
      ) : (
        <EmptyState compact title={t('Nobody is missing a birthday')} description={plural(d.counts.people, { one: '{count} person', other: '{count} people' })} />
      )}
      <Pager {...list} onPage={list.setPage} />
      {d.declined?.length ? (
        <details className="card mt-4" data-birthday-declined>
          <summary className="flex min-h-11 cursor-pointer items-center px-4 text-sm font-medium text-ink">{plural(d.declined.length, { one: '{count} person prefers not to say', other: '{count} people prefer not to say' })}</summary>
          <ul className="grid gap-x-6 border-t border-line px-4 py-2 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {d.declined.map((p) => (
              <li key={p.id} className="flex min-h-11 items-center gap-3 py-1">
                <PersonLine p={p}>
                  <Button size="sm" variant="ghost" className={TOUCH} disabled={decline.isPending} aria-label={t('Put {name} back on the list', { name: p.name })} onClick={() => decline.mutate({ id: p.id, name: p.name, declined: false })}>
                    {t('Undo')}
                  </Button>
                </PersonLine>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {adding ? (
        <AddBirthdayDialog
          person={adding}
          onClose={() => setAdding(null)}
          onDone={() => {
            onNotice(t('Birthday of {name} saved.', { name: adding.name }));
            setAdding(null);
            void refresh();
          }}
        />
      ) : null}
      {asking ? (
        <ConfirmDialog
          title={asking.length === 1 ? t('Ask {name} for their birthday?', { name: asking[0]!.name }) : plural(asking.length, { one: 'Ask {count} person for their birthday?', other: 'Ask {count} people for their birthday?' })}
          confirmLabel={t('Send the notice')}
          keepLabel={t('Cancel')}
          tone="primary"
          busy={ask.isPending}
          error={ask.isError ? problemText(ask.error, t('Couldn’t ask. Try again.')) : null}
          onConfirm={() => ask.mutate(asking.map((p) => p.id))}
          onClose={() => {
            ask.reset();
            setAsking(null);
          }}
        >
          {t('They get one quiet notice in the bell that opens their own birthday setting. Nothing goes to their phone or email, and nobody is asked more than once in 7 days.')}
        </ConfirmDialog>
      ) : null}
      {declining ? (
        <ConfirmDialog
          title={t('{name} prefers not to say?', { name: declining.name })}
          confirmLabel={t('Take off the list')}
          keepLabel={t('Cancel')}
          tone="primary"
          busy={decline.isPending}
          error={decline.isError ? problemText(decline.error) : null}
          onConfirm={() => decline.mutate({ id: declining.id, name: declining.name, declined: true })}
          onClose={() => {
            decline.reset();
            setDeclining(null);
          }}
        >
          {t('They leave this list and are never asked. They can still add a birthday themselves, and you can undo this below the list.')}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** While birthdays are missing: how far along, and the ways to add them. */
export function MissingGuide({ d, have, of, percent, onOpen }: { d: BirthdaysPage; have: number; of: number; percent: number; onOpen: () => void }) {
  return (
    <section aria-labelledby="bday-guide-title" className="card card-pad mb-4 border-brand/20 bg-brand/[0.03]" data-birthday-guide>
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:gap-8">
        <div className="min-w-0 flex-1">
          <h2 id="bday-guide-title" className="text-sm font-semibold text-ink">
            {t('{have} of {of} birthdays added', { have, of })}
          </h2>
          <div role="progressbar" aria-labelledby="bday-guide-title" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent} className="my-2 h-2 overflow-hidden rounded-full bg-line">
            <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${percent}%` }} />
          </div>
          <p className="text-xs text-ink-2">{t('Nobody is greeted without a birthday. The day and month are enough; the year is optional.')}</p>
        </div>
        <div className="flex flex-none flex-wrap gap-2">
          <Button className={TOUCH} onClick={onOpen}>
            {d.admin ? t('Add or ask for birthdays') : t('See who is missing')}
          </Button>
          {d.admin ? (
            <Link to="/import" className={buttonClass('secondary', 'md', TOUCH)}>
              {t('Import from Excel')}
            </Link>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** Today's celebrations at the top of the page. */
export function TodayStrip({ d }: { d: BirthdaysPage }) {
  const today = d.upcoming.filter((p) => p.today);
  if (!today.length) return null;
  return (
    <section aria-labelledby="bday-now-title" className="card card-pad mb-4" data-birthday-now>
      <h2 id="bday-now-title" className="mb-2 flex items-center gap-2 text-sm font-semibold text-ink">
        <span aria-hidden="true">🎂</span>
        {t('Celebrating today')}
        <span className="font-normal text-ink-2">{dayText(d.today, { year: false })}</span>
      </h2>
      <ul className="grid gap-x-6 gap-y-2 sm:grid-cols-2 xl:grid-cols-4">
        {today.slice(0, 12).map((p) => (
          <li key={p.id} className="flex min-w-0 items-center gap-3">
            <PersonLine p={p} />
          </li>
        ))}
      </ul>
      {today.length > 12 ? <p className="mt-2 text-xs text-ink-2">{t('+{count} more', { count: today.length - 12 })}</p> : null}
    </section>
  );
}

export function useBirthdaysPage() {
  return useQuery({ queryKey: BIRTHDAY_KEYS.manage, queryFn: () => birthdaysApi(apiClient).manage(90) });
}
