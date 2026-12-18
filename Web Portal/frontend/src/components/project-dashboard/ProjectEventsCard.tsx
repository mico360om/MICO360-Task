import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { apiClient } from '../../api/client';
import { calendarLayersApi, type CalEvent } from '../../api/calendar-layers';
import { EVENT_COLORS } from '../../lib/calendar-layers';
import { todayKey } from '../../lib/due-date';
import { t } from '../../lib/i18n';
import { TOUCH_TALL } from '../../lib/touch';
import { EventDialog, eventWhen, type EventDialogMode } from '../calendar/EventDialog';
import { eventKindWord } from '../calendar/LayerChip';
import { EmptyNote, LinkButton, SectionCard } from './parts';

/**
 * Calendar integration (18 Dec 2026): the project's important events coming up (and its companies' company-wide
 * ones) on its dashboard; whoever runs the project adds one here too.
 */
export function ProjectEventsCard({ projectId, timeZone }: { projectId: string; timeZone: string }) {
  const qc = useQueryClient();
  const key = ['calendar', 'project-events', projectId] as const;
  const q = useQuery({ queryKey: key, queryFn: () => calendarLayersApi(apiClient).forProject(projectId) });
  const [dialog, setDialog] = useState<EventDialogMode | null>(null);
  const events: CalEvent[] = q.data?.events ?? [];
  const today = todayKey(timeZone);
  return (
    <SectionCard
      id="pd-events"
      title={t('Important events')}
      action={q.data?.canAdd ? <LinkButton onClick={() => setDialog({ kind: 'new', day: today, projectId })}>{t('+ Event')}</LinkButton> : null}
    >
      {q.isLoading ? (
        <div className="skeleton h-16 rounded-lg" />
      ) : q.isError ? (
        <EmptyNote>{t('Couldn’t load the events.')}</EmptyNote>
      ) : events.length === 0 ? (
        <EmptyNote>{t('No important events coming up.')}</EmptyNote>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {events.slice(0, 6).map((e) => (
            <li key={e.id}>
              <button type="button" data-project-event={e.id} onClick={() => setDialog({ kind: 'open', event: e })} title={e.title} className={`group flex w-full min-w-0 items-start gap-2 text-start ${TOUCH_TALL}`}>
                <span aria-hidden="true" className="mt-1.5 h-2 w-2 flex-none rounded-sm" style={{ backgroundColor: EVENT_COLORS[e.kind] }} />
                <span className="min-w-0 flex-1">
                  <span dir="auto" className="block truncate text-sm font-medium text-ink group-hover:text-brand">{e.title}</span>
                  <span className="block text-xs text-ink-2">
                    {[eventKindWord(e.kind), eventWhen(e, timeZone), e.companyId ? t('Whole company') : null].filter(Boolean).join(' · ')}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-2 text-xs">
        <Link to={`/calendar?project=${encodeURIComponent(projectId)}`} className="font-semibold text-brand hover:underline">{t('See them on the Calendar')}</Link>
      </p>
      {dialog ? <EventDialog mode={dialog} timeZone={timeZone} onClose={() => setDialog(null)} onChanged={() => void qc.invalidateQueries({ queryKey: key })} /> : null}
    </SectionCard>
  );
}
