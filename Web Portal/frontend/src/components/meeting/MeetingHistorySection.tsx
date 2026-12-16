import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { meetingsApi } from '../../api/meetings';
import { apiClient } from '../../api/client';
import { dateTimeText } from '../../lib/i18n/day-words-l10n';
import { describeHistoryEntry } from '../../lib/meeting-history';
import { Button } from '../ui/Button';
import { LoadError, Section } from './kit';
import { currentLang, t } from '../../lib/i18n';
import { fmtDate } from '../../lib/i18n/format';

/** When a change was made: "3 Dec 2026 09:14" (Intl's Arabic for Arabic), in the company zone. */
const whenText = (iso: string, timeZone: string) =>
  currentLang() === 'ar' ? fmtDate(iso, { timeZone, day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : dateTimeText(iso, timeZone);

/** The query key of a meeting's History (changes to the meeting ask for it again). */
export const meetingHistoryKey = (meetingId: string) => ['meeting', meetingId, 'history'] as const;

/**
 * 1.26.0 (owner, 2 Dec 2026): the meeting's History — who changed what, and when, newest first.
 * Closed until asked for (nothing is loaded before), for everyone who sees the meeting in full.
 */
export function MeetingHistorySection({ meetingId, timeZone }: { meetingId: string; timeZone: string }) {
  const [open, setOpen] = useState(false);
  const q = useInfiniteQuery({
    queryKey: meetingHistoryKey(meetingId),
    queryFn: ({ pageParam }) => meetingsApi(apiClient).history(meetingId, pageParam),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next,
    enabled: open,
  });
  // Kept current while open: whenever anything else of this meeting is read again (a change here, or
  // someone else's arriving live), the History is read again too (once, a moment later).
  const qc = useQueryClient();
  useEffect(() => {
    if (!open) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // A live meeting's lists are read every few seconds: only a real change (new data) counts.
    const seen = new Map<string, unknown>();
    const unsubscribe = qc.getQueryCache().subscribe((event) => {
      const key = event.query.queryKey;
      if (event.type !== 'updated' || event.action.type !== 'success' || key[0] !== 'meeting' || key[1] !== meetingId || key[2] === 'history') return;
      const data = event.query.state.data;
      const had = seen.has(event.query.queryHash);
      const before = seen.get(event.query.queryHash);
      seen.set(event.query.queryHash, data);
      if (had && before === data) return;
      clearTimeout(timer);
      timer = setTimeout(() => void qc.invalidateQueries({ queryKey: meetingHistoryKey(meetingId) }), 400);
    });
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [open, qc, meetingId]);
  const pages = q.data?.pages ?? [];
  const entries = pages.flatMap((p) => p.entries.map((e) => ({ e, names: p.names, projects: p.projects })));

  return (
    <Section
      id="history"
      title={t('History')}
      compact={!open}
      aside={
        <Button type="button" size="sm" variant="ghost" aria-expanded={open} aria-controls="meeting-history-list" onClick={() => setOpen((v) => !v)}>
          {open ? t('Hide history') : t('Show history')}
        </Button>
      }
    >
      {open ? (
        <div id="meeting-history-list">
          {q.isError ? (
            <LoadError what={t('the history')} onRetry={() => void q.refetch()} />
          ) : q.isLoading ? (
            <p className="text-sm text-ink-3">{t('Loading…')}</p>
          ) : entries.length === 0 ? (
            <p className="text-sm text-ink-3">{t('No changes have been recorded yet.')}</p>
          ) : (
            <>
              <ol className="flex flex-col gap-3">
                {entries.map(({ e, names, projects }) => {
                  const w = describeHistoryEntry(e, { names, projects, timeZone });
                  return (
                    <li key={e.id} className="text-sm text-ink-2">
                      <p>
                        <span className="font-semibold text-ink"><bdi>{w.who}</bdi></span> {w.what}
                        <span className="text-ink-3"> · <time dateTime={e.at}>{whenText(e.at, timeZone)}</time></span>
                      </p>
                      {w.details.length ? (
                        <ul className="mt-1 flex flex-col gap-0.5 ps-4 text-xs text-ink-3">
                          {w.details.map((d) => (
                            <li key={d} className="break-words">{d}</li>
                          ))}
                        </ul>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
              {q.hasNextPage ? (
                <Button type="button" size="sm" variant="ghost" className="mt-3" disabled={q.isFetchingNextPage} onClick={() => void q.fetchNextPage()}>
                  {q.isFetchingNextPage ? t('Loading…') : t('Show older changes')}
                </Button>
              ) : null}
            </>
          )}
        </div>
      ) : null}
    </Section>
  );
}
