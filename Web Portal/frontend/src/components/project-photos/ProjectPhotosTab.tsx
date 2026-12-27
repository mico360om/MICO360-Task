import { useEffect, useMemo, useRef, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { MAX_PDF_PHOTOS, projectPhotosApi, projectPhotosKey, smallPhotoUrl, type PhotosFilter, type PhotosShow, type ProjectPhoto } from '../../api/project-photos';
import { useCompanyTimeZone } from '../../lib/company-clock';
import { todayKey } from '../../lib/due-date';
import { plural, t } from '../../lib/i18n';
import { clockText, dayText } from '../../lib/i18n/day-words-l10n';
import { TOUCH_TALL } from '../../lib/touch';
import { useDateSettings } from '../../lib/useDatePrefs';
import { Button } from '../ui/Button';
import { DayPickerButton } from '../ui/DateTimeField';
import { EmptyState } from '../ui/EmptyState';
import { fieldClass } from '../ui/Field';
import { LoadError } from '../ui/LoadError';
import { Segmented } from '../ui/Segmented';
import { PhotoPdfDialog } from './PhotoPdfDialog';
import { PhotoViewer } from './PhotoViewer';
import { photoAlt, photoOn } from './photo-words';

const GRID = 'grid grid-cols-[repeat(auto-fill,minmax(9.5rem,1fr))] gap-3 sm:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))]';
const PhotoIcon = (
  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <rect x="3" y="4" width="18" height="16" rx="2.5" /><circle cx="8.5" cy="9.5" r="1.5" /><path d="m4 18 5.5-5.5 3.5 3.5 2.5-2.5L20 18" />
  </svg>
);

/** One picture: its small copy (a placeholder when it can't be shown), filling its box. */
function Picture({ photo }: { photo: ProjectPhoto }) {
  // By its link: a new one (links run out) is tried again.
  const [broken, setBroken] = useState<string | null>(null);
  if (broken === photo.url) return <span role="img" aria-label={photoAlt(photo)} className="grid h-full w-full place-items-center text-ink-3">{PhotoIcon}</span>;
  return <img src={smallPhotoUrl(photo)} alt={photoAlt(photo)} loading="lazy" decoding="async" draggable={false} onError={() => setBroken(photo.url)} className="h-full w-full object-cover" />;
}

/**
 * The project's Photos tab (27 Dec 2026): the pictures on its tasks and on its meetings' notes, by day, the newest
 * first. Whoever runs the project can tick some and make a PDF for the client; ticking changes nothing else.
 */
export default function ProjectPhotosTab({ projectId, onOpenTask }: { projectId: string; onOpenTask: (taskId: string) => void }) {
  const timeZone = useCompanyTimeZone();
  const { weekStart } = useDateSettings();
  const today = todayKey(timeZone);
  const [filter, setFilter] = useState<PhotosFilter>({ from: '', to: '', show: 'all' });
  const [viewing, setViewing] = useState<string | null>(null);
  /** The ticked pictures while a PDF is being put together; null: not now. */
  const [ticks, setTicks] = useState<ReadonlySet<string> | null>(null);
  /** What started ticked, said while the filters it was true for are still chosen. */
  const [startNote, setStartNote] = useState<{ text: string; filter: PhotosFilter } | null>(null);
  const [making, setMaking] = useState(false);
  const startButton = useRef<HTMLButtonElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  const q = useInfiniteQuery({
    queryKey: [...projectPhotosKey(projectId), filter],
    queryFn: ({ pageParam }) => projectPhotosApi(apiClient).page(projectId, filter, pageParam || undefined),
    initialPageParam: '',
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const photos = useMemo(() => {
    // A picture added while reading on can move the pages by one: each is shown once.
    const seen = new Set<string>();
    return (q.data?.pages ?? []).flatMap((p) => p.photos).filter((p) => !seen.has(p.id) && seen.add(p.id));
  }, [q.data]);
  const days = useMemo(() => {
    const out: Array<{ day: string; photos: ProjectPhoto[] }> = [];
    for (const p of photos) {
      const last = out.at(-1);
      if (last?.day === p.day) last.photos.push(p);
      else out.push({ day: p.day, photos: [p] });
    }
    return out;
  }, [photos]);
  const first = q.data?.pages[0];
  const filtered = !!(filter.from || filter.to || filter.show !== 'all');

  // The next pictures are read a little before the end comes into sight (the button stays for the keyboard).
  const more = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetching, isFetchNextPageError, fetchNextPage } = q;
  useEffect(() => {
    const el = more.current;
    if (!el || !hasNextPage || isFetching || isFetchNextPageError || typeof IntersectionObserver === 'undefined') return;
    const seen = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && void fetchNextPage(), { rootMargin: '500px 0px' });
    seen.observe(el);
    return () => seen.disconnect();
  }, [hasNextPage, isFetching, isFetchNextPageError, fetchNextPage, photos.length]);

  const startPicking = () => {
    const shown = first?.shownToClient;
    setTicks(new Set(shown?.ids ?? []));
    setStartNote({
      filter,
      text: !shown?.total
        ? t('None of these photos is marked “Show to client”, so none starts ticked.')
        : shown.total > shown.ids.length
          ? t('The newest {ticked} of {total} photos marked “Show to client” start ticked.', { ticked: shown.ids.length, total: shown.total })
          : t('Photos marked “Show to client” start ticked.'),
    });
  };
  const picking = ticks !== null;
  const wasPicking = useRef(false);
  useEffect(() => {
    if (picking && !wasPicking.current) bar.current?.focus();
    if (!picking && wasPicking.current) startButton.current?.focus();
    wasPicking.current = picking;
  }, [picking]);
  const full = (ticks?.size ?? 0) >= MAX_PDF_PHOTOS;
  const toggle = (id: string) =>
    setTicks((now) => {
      const next = new Set(now);
      if (!next.delete(id) && next.size < MAX_PDF_PHOTOS) next.add(id);
      return next;
    });
  const unseen = ticks ? [...ticks].filter((id) => !photos.some((p) => p.id === id)).length : 0;

  const dateButton = fieldClass(false, 'inline-flex min-h-9 items-center gap-2 text-start hover:border-ink-3');
  return (
    <section aria-label={t('Photos')}>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<PhotosShow>
          label={t('Photos of')}
          value={filter.show}
          options={[{ value: 'all', label: t('All') }, { value: 'tasks', label: t('Tasks') }, { value: 'meetings', label: t('Meetings') }]}
          onPick={(show) => setFilter((f) => ({ ...f, show }))}
        />
        <DayPickerButton
          ariaLabel={t('From: {day}', { day: filter.from ? dayText(filter.from) : t('Any date') })}
          value={filter.from}
          today={today}
          weekStart={weekStart}
          placeholder={t('From')}
          clearLabel={t('Any date')}
          onPick={(d) => setFilter((f) => ({ ...f, from: d ?? '', to: d && f.to && d > f.to ? d : f.to }))}
          className={dateButton}
        />
        <DayPickerButton
          ariaLabel={t('To: {day}', { day: filter.to ? dayText(filter.to) : t('Any date') })}
          value={filter.to}
          today={today}
          weekStart={weekStart}
          placeholder={t('To')}
          clearLabel={t('Any date')}
          onPick={(d) => setFilter((f) => ({ ...f, to: d ?? '', from: d && f.from && d < f.from ? d : f.from }))}
          className={dateButton}
        />
        {filtered ? (
          <Button variant="ghost" size="sm" className={TOUCH_TALL} onClick={() => setFilter({ from: '', to: '', show: 'all' })}>{t('Clear filters')}</Button>
        ) : null}
        {first?.canMakePdf && !picking && photos.length ? (
          <button ref={startButton} type="button" onClick={startPicking} className={`ms-auto inline-flex min-h-9 items-center rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink transition-colors hover:border-brand/30 hover:bg-ground ${TOUCH_TALL}`}>
            {t('PDF for the client')}
          </button>
        ) : null}
      </div>

      {ticks ? (
        <div ref={bar} data-photo-ticks tabIndex={-1} role="region" aria-label={t('Photos for the PDF')} className="card sticky top-[calc(4.5rem+var(--impersonation-bar,0px))] z-20 mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 shadow-lift outline-none">
          <div className="min-w-0 flex-1 basis-56">
            <p aria-live="polite" className="text-sm font-semibold text-ink">{t('Photos ticked: {count} (up to {most})', { count: ticks.size, most: MAX_PDF_PHOTOS })}</p>
            <p className="text-xs text-ink-2">
              {full ? t('A PDF holds {most} photos at most.', { most: MAX_PDF_PHOTOS }) : startNote?.filter === filter ? startNote.text : ''}
              {unseen ? ` ${plural(unseen, { one: '{count} ticked photo isn’t on the page: it is further down, or outside the filters.', other: '{count} ticked photos aren’t on the page: they are further down, or outside the filters.' })}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {ticks.size ? <Button variant="ghost" size="sm" className={TOUCH_TALL} onClick={() => setTicks(new Set())}>{t('Untick all')}</Button> : null}
            <Button variant="secondary" size="sm" className={TOUCH_TALL} onClick={() => setTicks(null)}>{t('Cancel')}</Button>
            <Button size="sm" className={TOUCH_TALL} disabled={!ticks.size} onClick={() => setMaking(true)}>{t('Make the PDF…')}</Button>
          </div>
        </div>
      ) : null}

      {q.isPending ? (
        <div role="status" aria-label={t('Loading the photos')} className={`mt-4 ${GRID}`}>
          {Array.from({ length: 8 }, (_, i) => <span key={i} className="skeleton aspect-[4/3] rounded-xl" />)}
        </div>
      ) : q.isError && !q.data ? (
        <LoadError what={t('the photos')} onRetry={() => void q.refetch()} className="mt-4" />
      ) : !photos.length ? (
        <div className="mt-4">
          {filtered ? (
            <EmptyState icon={PhotoIcon} titleAs="h2" title={t('No photos for these filters')} description={t('Try other dates, or show all.')} />
          ) : (
            <EmptyState icon={PhotoIcon} titleAs="h2" title={t('No photos yet')} description={t('Pictures attached to this project’s tasks and to its meetings’ notes appear here.')} />
          )}
        </div>
      ) : (
        days.map(({ day, photos: ofDay }) => (
          <section key={day} aria-label={dayText(day, { weekday: 'long' })} className="mt-5">
            <h2 className="mb-2 text-sm font-semibold text-ink">{dayText(day, { weekday: 'long' })}</h2>
            <ul className={GRID}>
              {ofDay.map((p) => {
                const ticked = ticks?.has(p.id) ?? false;
                const frame = `relative block aspect-[4/3] w-full overflow-hidden rounded-xl border bg-ground ${ticked ? 'border-brand ring-2 ring-brand' : 'border-line'}`;
                return (
                  <li key={p.id} className="min-w-0">
                    {ticks ? (
                      <label className={`${frame} cursor-pointer has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-[rgb(var(--c-brand-text))] ${full && !ticked ? 'cursor-not-allowed opacity-60' : ''}`}>
                        <Picture photo={p} />
                        <span className="absolute start-2 top-2 grid h-7 w-7 place-items-center rounded-md bg-surface shadow-lift">
                          <input type="checkbox" checked={ticked} disabled={full && !ticked} onChange={() => toggle(p.id)} aria-label={photoAlt(p)} className="h-4 w-4 accent-brand" />
                        </span>
                        {p.clientVisible ? <span className="absolute inset-x-0 bottom-0 truncate bg-black/65 px-2 py-0.5 text-xs font-medium text-white">{t('Shown to client')}</span> : null}
                      </label>
                    ) : (
                      <button type="button" onClick={() => setViewing(p.id)} aria-haspopup="dialog" className={`${frame} transition-shadow hover:shadow-lift focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(var(--c-brand-text))]`}>
                        <Picture photo={p} />
                      </button>
                    )}
                    <p title={photoOn(p)} className="mt-1 truncate text-xs font-medium text-ink"><bdi>{photoOn(p)}</bdi></p>
                    <p className="truncate text-xs text-ink-2">
                      <bdi>{p.by}</bdi> · {clockText(p.createdAt, timeZone)}
                    </p>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}

      {hasNextPage ? (
        <div ref={more} className="mt-5 flex flex-col items-center gap-2">
          {isFetchNextPageError ? <LoadError what={t('more photos')} /> : null}
          <Button variant="secondary" size="sm" className={TOUCH_TALL} loading={q.isFetchingNextPage} onClick={() => void fetchNextPage()}>
            {q.isFetchingNextPage ? t('Loading…') : t('Load more')}
          </Button>
        </div>
      ) : null}

      {viewing ? (
        <PhotoViewer
          photos={photos}
          startId={viewing}
          timeZone={timeZone}
          hasMore={hasNextPage}
          onMore={() => fetchNextPage()}
          onOpenTask={(taskId) => {
            setViewing(null);
            onOpenTask(taskId);
          }}
          onClose={() => setViewing(null)}
        />
      ) : null}
      {making && ticks ? (
        <PhotoPdfDialog
          projectId={projectId}
          ids={[...ticks]}
          onClose={() => setMaking(false)}
          onGone={(gone) => {
            setTicks((now) => new Set([...(now ?? [])].filter((id) => !gone.includes(id))));
            void q.refetch();
          }}
          onMade={() => {
            setMaking(false);
            setTicks(null);
          }}
        />
      ) : null}
    </section>
  );
}
