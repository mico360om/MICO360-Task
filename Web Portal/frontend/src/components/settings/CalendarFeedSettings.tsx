import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { CALENDAR_FEED_KEY, calendarFeedApi } from '../../api/calendar-feed';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { Button } from '../ui/Button';
import { LoadError } from '../ui/LoadError';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';

/**
 * 1.28 Settings → Calendar & dates → Calendar feed: the person's private iCal link. Calendar apps check it
 * on their own schedule (Google up to once a day). Reset link replaces it (the old one stops working);
 * Turn off removes it.
 */
export function CalendarFeedSettings() {
  const qc = useQueryClient();
  const api = calendarFeedApi(apiClient);
  const q = useQuery({ queryKey: CALENDAR_FEED_KEY, queryFn: () => api.get() });
  const [asking, setAsking] = useState<null | 'reset' | 'off'>(null);
  const [copied, setCopied] = useState(false);
  const make = useMutation({
    mutationFn: () => api.make(),
    onSuccess: (d) => {
      qc.setQueryData(CALENDAR_FEED_KEY, d);
      setAsking(null);
      setCopied(false);
    },
  });
  const off = useMutation({
    mutationFn: () => api.turnOff(),
    onSuccess: () => {
      qc.setQueryData(CALENDAR_FEED_KEY, { url: null });
      setAsking(null);
    },
  });
  const url = typeof q.data?.url === 'string' ? q.data.url : null;

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  return (
    <section data-calendar-feed className="card card-pad h-full" aria-labelledby="calendar-feed-heading">
      <SettingCardTitle id="calendar-feed-heading" icon="link" chip={q.isSuccess ? (url ? { text: 'On', tone: 'success' } : { text: 'Off', tone: 'neutral' }) : null}>
        Calendar feed
      </SettingCardTitle>
      <p className="text-xs text-ink-2">
        Add your tasks and meetings to Outlook, Google Calendar or your phone’s calendar: tasks you’re assigned with a due date (all day), and meetings you’re in. Finished tasks
        drop off. Calendar apps check for changes on their own schedule — some only once a day.
      </p>
      {q.isError ? (
        <div className="mt-2">
          <LoadError what="your calendar link" onRetry={() => void q.refetch()} />
        </div>
      ) : q.isLoading ? (
        <p className="mt-2 text-sm text-ink-2">Loading…</p>
      ) : url ? (
        <div className="mt-3 flex flex-col gap-2">
          <label htmlFor="calendar-feed-url" className="text-xs font-medium text-ink-2">
            Your calendar link
          </label>
          <div className="flex flex-wrap gap-2">
            <input
              id="calendar-feed-url"
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="min-w-0 flex-1 rounded-lg border border-line bg-ground px-3 py-1.5 font-mono text-xs text-ink [@media(pointer:coarse)]:min-h-11"
            />
            <Button type="button" variant="secondary" onClick={() => void copy()} className="[@media(pointer:coarse)]:!min-h-11">
              Copy link
            </Button>
          </div>
          <p className="text-xs text-ink-2" role="status">
            {copied ? 'Copied' : 'Anyone with this link can see your tasks and meetings. Keep it to yourself; reset it if it was shared.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setAsking('reset')} className="rounded-lg border border-line px-3 py-1.5 text-sm text-ink hover:bg-ground [@media(pointer:coarse)]:min-h-11">
              Reset link
            </button>
            <button type="button" onClick={() => setAsking('off')} className="rounded-lg border border-line px-3 py-1.5 text-sm text-danger hover:bg-danger-soft [@media(pointer:coarse)]:min-h-11">
              Turn off
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-3">
          <Button type="button" variant="secondary" onClick={() => make.mutate()} loading={make.isPending} className="[@media(pointer:coarse)]:!min-h-11">
            Make my calendar link
          </Button>
          {make.isError ? (
            <p role="alert" className="mt-2 text-sm text-danger">
              Couldn’t make the link. Please try again.
            </p>
          ) : null}
        </div>
      )}
      {asking === 'reset' ? (
        <ConfirmDialog
          title="Reset your calendar link?"
          confirmLabel="Reset link"
          keepLabel="Cancel"
          tone="primary"
          busy={make.isPending}
          error={make.isError ? 'Couldn’t reset the link. Please try again.' : null}
          onConfirm={() => make.mutate()}
          onClose={() => setAsking(null)}
        >
          The old link stops working at once. Add the new link to your calendar app again.
        </ConfirmDialog>
      ) : null}
      {asking === 'off' ? (
        <ConfirmDialog
          title="Turn off your calendar link?"
          confirmLabel="Turn off"
          keepLabel="Cancel"
          busy={off.isPending}
          error={off.isError ? 'Couldn’t turn it off. Please try again.' : null}
          onConfirm={() => off.mutate()}
          onClose={() => setAsking(null)}
        >
          The link stops working at once, and your calendar app stops showing your tasks and meetings.
        </ConfirmDialog>
      ) : null}
    </section>
  );
}
