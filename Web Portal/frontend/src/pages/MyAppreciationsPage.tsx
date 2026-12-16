import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { apiClient } from '../api/client';
import { appreciationsApi } from '../api/appreciations';
import { PageHeader } from '../components/ui/PageHeader';
import { EmptyState } from '../components/ui/EmptyState';
import { LoadError } from '../components/ui/LoadError';
import { AppreciationIconSvg } from '../components/appreciation/AppreciationArt';
import { GiveAppreciationDialog } from '../components/appreciation/GiveAppreciation';
import { Button } from '../components/ui/Button';
import { TOUCH_TALL } from '../lib/touch';
import { dayWords, STATUS_TONE, STATUS_WORDS, themeStyle } from '../lib/appreciation';
import { useCompanyTimeZone } from '../lib/company-clock';
import { t } from '../lib/i18n';
import { intlLocale } from '../lib/i18n/format';
import { NAME_SPOT, WithName } from '../components/appreciation/AcceptNote';

const api = appreciationsApi(apiClient);

/** "18 Nov 2026, 09:14" in the company time zone. */
export function acceptedWords(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleString(intlLocale(), { timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** 1.24.1: the note for the manager left with an accept (My appreciations and Scheduled & history). */
export function AcceptNoteQuote({ label, note }: { label: string; note: string }) {
  return (
    <div className="mt-2 rounded-lg border-s-4 border-line bg-ground px-3 py-2" data-accept-note>
      <p className="text-xs font-semibold text-ink-2">{label}</p>
      <p dir="auto" className="mt-0.5 whitespace-pre-line break-words text-sm text-ink">
        {note}
      </p>
    </div>
  );
}

/**
 * Employee Appreciation (1.24.0): My appreciations (account menu) — every appreciation whose day has come, newest
 * first, with its message, day and when it was accepted. 15 Dec 2026: "Give an appreciation" to a colleague from here
 * (also the account menu's link, ?give=1; ?give=<person id> opens it with that colleague chosen).
 */
export function MyAppreciationsPage() {
  const timeZone = useCompanyTimeZone();
  const q = useQuery({ queryKey: ['appreciations', 'mine'], queryFn: () => api.history() });
  const [params, setParams] = useSearchParams();
  const giveParam = params.get('give');
  const close = () =>
    setParams(
      (p) => {
        const n = new URLSearchParams(p);
        n.delete('give');
        return n;
      },
      { replace: true },
    );
  const open = () => setParams((p) => new URLSearchParams([...p.entries(), ['give', '1']]), { replace: true });
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        eyebrow={t('Account')}
        title={t('My appreciations')}
        subtitle={t('Thank-yous from your company and colleagues, newest first.')}
        actions={
          <Button className={TOUCH_TALL} onClick={open} data-give-open>
            {t('Give appreciation')}
          </Button>
        }
      />
      {giveParam !== null ? <GiveAppreciationDialog initialColleagueId={giveParam && giveParam !== '1' ? giveParam : null} onClose={close} /> : null}
      {q.isError ? (
        <LoadError what={t('your appreciations')} onRetry={() => void q.refetch()} />
      ) : q.isPending ? (
        <div role="status" aria-label={t('Loading your appreciations')} className="flex flex-col gap-3">
          {[0, 1].map((i) => (
            <div key={i} className="skeleton h-28 rounded-2xl" />
          ))}
        </div>
      ) : q.data.length === 0 ? (
        <EmptyState titleAs="h2" title={t('No appreciations yet')} description={t('When your company or a colleague appreciates your work, it will be listed here.')} />
      ) : (
        <ul className="flex flex-col gap-3" aria-label={t('Your appreciations')}>
          {q.data.map((a) => (
            <li key={a.id} className="card flex gap-4 p-4" data-my-appreciation={a.id}>
              <span className="ap-band grid h-11 w-11 flex-none place-items-center rounded-xl" style={themeStyle(a.theme)}>
                <AppreciationIconSvg icon={a.icon} size={22} />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h2 dir="auto" className="font-display text-base font-semibold text-ink">{a.title}</h2>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[a.status]}`}>{t(STATUS_WORDS[a.status])}</span>
                  {a.colleague ? <span className="rounded-full border border-line px-2 py-0.5 text-xs font-semibold text-ink-2" data-colleague-badge>{t('From a colleague')}</span> : null}
                </div>
                <p dir="auto" className="mt-1 whitespace-pre-line text-sm text-ink">{a.message}</p>
                <p className="mt-1.5 text-xs text-ink-2">
                  {dayWords(a.day)} · <WithName text={t('from {name}', { name: NAME_SPOT })} name={a.sender.name} className="font-medium text-ink" /> · <bdi>{a.company.name}</bdi>
                  {a.acceptedAt ? <> · {t('Accepted {when}', { when: acceptedWords(a.acceptedAt, timeZone) })}</> : null}
                </p>
                {a.acceptNote ? <AcceptNoteQuote label={t('Your note')} note={a.acceptNote} /> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
