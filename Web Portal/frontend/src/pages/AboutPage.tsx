import { Fragment, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../api/client';
import { aboutApi, deployedWebBuild, type ReleaseEntry } from '../api/about';
import { configApi } from '../api/config';
import { androidAppLink, checkHostedApk } from '../lib/android-app-link';
import { PageHeader } from '../components/ui/PageHeader';
import { Card } from '../components/ui/Card';
import { LoadError } from '../components/ui/LoadError';
import { useAuthStore } from '../stores/auth-store';
import { useCompanyTimeZone } from '../lib/useCompanyTimeZone';
import { RUNNING_BUILD, formatLastUpdated } from '../lib/release';
import { Highlighted } from '../components/ui/Highlighted';
import type { HighlightRange } from '../lib/search-highlight';
import { noteParts, readReleaseNote, type ReleaseNote } from '../lib/release-note';
import { msg, plural, t } from '../lib/i18n';
import { dayText } from '../lib/i18n/day-words-l10n';

const SECTIONS: { key: keyof ReleaseEntry['sections']; title: string; adminOnly?: boolean }[] = [
  { key: 'features', title: msg('New features') },
  { key: 'improvements', title: msg('Improvements') },
  { key: 'security', title: msg('Security'), adminOnly: true },
  { key: 'fixes', title: msg('Bug fixes') },
];

/** '2026-10-16' → '16 October 2026' (in the language in force). */
const releaseDay = (date: string) => (/^\d{4}-\d{2}-\d{2}$/.test(date) ? dayText(date, { month: 'long' }) : date);

type SectionKey = keyof ReleaseEntry['sections'];

/** The search's words, lower-cased (at most 10, so a pasted paragraph can't slow the page). */
function searchWords(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 10);
}

/** Where each word appears in `text` (every place, for marking), or null when one of them is missing. */
function findWords(text: string, words: string[]): HighlightRange[] | null {
  const lower = text.toLowerCase();
  const ranges: HighlightRange[] = [];
  for (const w of words) {
    let at = lower.indexOf(w);
    if (at < 0) return null;
    while (at >= 0) {
      ranges.push({ start: at, end: at + w.length });
      at = lower.indexOf(w, at + w.length);
    }
  }
  ranges.sort((a, b) => a.start - b.start);
  // Overlapping words ("meet", "meeting") are marked once.
  const merged: HighlightRange[] = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else merged.push({ ...r });
  }
  return merged;
}

interface ShownItem {
  note: ReleaseNote;
  ranges: HighlightRange[] | null;
}
interface ShownRelease {
  release: ReleaseEntry;
  sections: { key: SectionKey; title: string; items: ShownItem[] }[];
}

/**
 * The version history as the search and the kind-of-change filter leave it. A query that is a version
 * number ("1.29", "v1.29.0") shows that whole release; otherwise a change is shown when it holds every word.
 */
function filterReleases(releases: ReleaseEntry[], query: string, kind: SectionKey | 'all', isAdmin: boolean): ShownRelease[] {
  const words = searchWords(query);
  const version = query.trim().toLowerCase().replace(/^v/, '');
  const sections = SECTIONS.filter((s) => (s.adminOnly ? isAdmin : true)).filter((s) => kind === 'all' || s.key === kind);
  const out: ShownRelease[] = [];
  for (const r of releases) {
    const wholeRelease = words.length > 0 && /^\d+(\.\d+){0,2}\.?$/.test(version) && (r.version === version || r.version.startsWith(version.endsWith('.') ? version : `${version}.`));
    const shown = sections
      .map((s) => ({
        key: s.key,
        title: s.title,
        items: (r.sections[s.key] ?? []).flatMap((source): ShownItem[] => {
          const note = readReleaseNote(source);
          if (words.length === 0 || wholeRelease) return [{ note, ranges: null }];
          const ranges = findWords(note.text, words);
          return ranges ? [{ note, ranges }] : [];
        }),
      }))
      .filter((s) => s.items.length > 0);
    if (shown.length > 0) out.push({ release: r, sections: shown });
  }
  return out;
}

/**
 * The Android app (owner, 13 Nov — P1): the website installs as an app first; the APK this site hosts
 * (or a page the administrator set) is offered here and on the sign-in page's footer. A hosted file the
 * site doesn't have is left out rather than offered as a link that fails.
 */
function AndroidApp() {
  const configQ = useQuery({ queryKey: ['app-config'], queryFn: () => configApi(apiClient).get(), staleTime: Infinity, refetchOnWindowFocus: false });
  const link = androidAppLink(configQ.data?.androidAppUrl);
  const apkQ = useQuery({ queryKey: ['android-apk', link.href], queryFn: () => checkHostedApk(link.href), enabled: link.hosted, staleTime: Infinity, refetchOnWindowFocus: false });
  if (link.hosted && apkQ.data === false) return null;
  return (
    <Card className="mb-6 p-5">
      <section aria-labelledby="about-android">
        <h2 id="about-android" className="font-display text-base font-bold text-ink">
          {t('Apps')}</h2>
        <p className="mt-1 text-sm text-ink-2">
          {t('Where your browser can, MICO360 Tasks installs as an app: Install App in your account menu (on iPhone and iPad, Add to Home Screen). An Android app is also available.')}</p>
        <a
          href={link.href}
          {...(link.hosted ? { download: 'MICO360-Tasks.apk' } : { target: '_blank', rel: 'noopener noreferrer' })}
          title={link.hosted ? t('The MICO360 Tasks app for Android phones (an .apk file to install)') : t('The MICO360 Tasks app for Android phones')}
          className="mt-2 inline-flex min-h-[28px] items-center text-sm font-semibold text-brand hover:underline touch-wide:min-h-11"
        >
          {t('Download for Android')}</a>
      </section>
    </Card>
  );
}

/** One change: its **bold** words in bold, the searched words marked. */
function NoteText({ item }: { item: ShownItem }) {
  return (
    <>
      {noteParts(item.note, item.ranges ?? []).map((part, i) => {
        const words = part.ranges.length > 0 ? <Highlighted text={part.text} ranges={part.ranges} /> : part.text;
        return part.bold ? (
          <strong key={i} className="font-semibold text-ink">
            {words}
          </strong>
        ) : (
          <Fragment key={i}>{words}</Fragment>
        );
      })}
    </>
  );
}

function uptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return d > 0 ? t('{d}d {h}h', { d, h }) : h > 0 ? t('{h}h {m}m', { h, m }) : t('{m}m', { m });
}

/**
 * About MICO360 Tasks: the version running and when it was last updated, and every release with its
 * new features, improvements and bug fixes. Admins also see each release's security fixes and the
 * technical details of what is deployed (the server's and the web app's builds, and whether they match).
 */
export function AboutPage() {
  const isAdmin = useAuthStore((s) => s.isAdmin());
  const timeZone = useCompanyTimeZone();
  const versionQ = useQuery({ queryKey: ['app-version'], queryFn: () => aboutApi(apiClient).version() });
  const releasesQ = useQuery({ queryKey: ['app-releases'], queryFn: () => aboutApi(apiClient).releases() });
  const webQ = useQuery({ queryKey: ['web-build'], queryFn: deployedWebBuild, enabled: isAdmin });
  const v = versionQ.data;
  const releases = releasesQ.data ?? [];
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<SectionKey | 'all'>('all');
  const shown = useMemo(() => filterReleases(releases, query, kind, isAdmin), [releases, query, kind, isAdmin]);
  const filtering = query.trim() !== '' || kind !== 'all';
  const changeCount = shown.reduce((n, r) => n + r.sections.reduce((m, s) => m + s.items.length, 0), 0);
  const kinds = SECTIONS.filter((s) => (s.adminOnly ? isAdmin : true));

  return (
    <div>
      <PageHeader title={t('About MICO360 Tasks')} subtitle={t('The version you are using, and what each release changed.')} />

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] 2xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <aside className="lg:sticky lg:top-4">
          <Card className="mb-6 p-5">
            {v ? (
              <>
                <h2 className="font-display text-xl font-bold text-ink">{t('Version {version}', { version: v.version })}</h2>
                <p className="mt-1 text-sm text-ink-2">{t('Last updated {date}', { date: formatLastUpdated(v.deployedAt, timeZone) })}</p>
              </>
            ) : versionQ.isError ? (
              <LoadError what={t('the version')} onRetry={() => void versionQ.refetch()} />
            ) : (
              // Shaped like what arrives (for an administrator, the technical details too), so the
              // version history under it doesn't jump down.
              <div aria-busy="true">
                <div className="skeleton h-7 w-40" />
                <div className="skeleton mt-2 h-4 w-56 max-w-full" />
                {isAdmin ? (
                  <div className="mt-4 border-t border-line pt-4">
                    <div className="skeleton h-[12.5rem] w-full" />
                  </div>
                ) : null}
              </div>
            )}

            {isAdmin && v ? (
              <section aria-labelledby="about-tech" className="mt-4 border-t border-line pt-4">
                <h3 id="about-tech" className="text-xs font-semibold uppercase tracking-wide text-ink-3">
                  {t('Technical details')}</h3>
                <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                  <dt className="text-ink-2">{t('Server')}</dt>
                  <dd className="text-ink">
                    {t('v{version}, built {date}', { version: v.version, date: formatLastUpdated(v.deployedAt, timeZone) })}
                    {v.source === 'development' ? t(' (running from source: no build information)') : ''}
                  </dd>
                  <dt className="text-ink-2">{t('Web app')}</dt>
                  <dd className="text-ink">
                    {t('v{version}, built {date}', { version: RUNNING_BUILD.version, date: formatLastUpdated(RUNNING_BUILD.builtAt, timeZone) })}
                    {webQ.data && webQ.data.builtAt !== RUNNING_BUILD.builtAt ? t(' — v{version} has since been deployed; reload to use it', { version: webQ.data.version }) : ''}
                  </dd>
                  <dt className="text-ink-2">{t('Code revision')}</dt>
                  <dd className="font-mono text-ink">{v.commit ?? t('not recorded')}</dd>
                  {v.environment ? (
                    <>
                      <dt className="text-ink-2">{t('Environment')}</dt>
                      <dd className="text-ink">{v.environment}</dd>
                    </>
                  ) : null}
                  {v.nodeVersion ? (
                    <>
                      <dt className="text-ink-2">{t('Node.js')}</dt>
                      <dd className="text-ink">{v.nodeVersion}</dd>
                    </>
                  ) : null}
                  {typeof v.uptimeSeconds === 'number' ? (
                    <>
                      <dt className="text-ink-2">{t('Running for')}</dt>
                      <dd className="text-ink">{uptime(v.uptimeSeconds)}</dd>
                    </>
                  ) : null}
                </dl>
                <p className={`mt-3 text-sm font-medium ${v.version === RUNNING_BUILD.version ? 'text-success' : 'text-danger'}`}>
                  {v.version === RUNNING_BUILD.version
                    ? t('The server and web app are in step.')
                    : t('The server (v{server}) and web app (v{web}) are different versions: deploy them together.', { server: v.version, web: RUNNING_BUILD.version })}
                </p>
              </section>
            ) : null}
          </Card>

          <AndroidApp />
        </aside>

        <section aria-labelledby="about-history" className="min-w-0">
          <div className="card card-pad mb-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 id="about-history" className="font-display text-lg font-bold text-ink">
                {t('Version history')}</h2>
              {releases.length > 0 ? (
                <p className="text-sm text-ink-2" aria-live="polite">
                  {filtering
                    ? t('{changes} in {releases}', { changes: plural(changeCount, { one: '{count} change', other: '{count} changes' }), releases: plural(shown.length, { one: '{count} release', other: '{count} releases' }) })
                    : plural(releases.length, { one: '{count} release', other: '{count} releases' })}
                </p>
              ) : null}
            </div>
            <div className="mt-3 flex flex-col gap-3 md:flex-row md:items-center">
              <div className="relative min-w-0 flex-1">
                <svg aria-hidden="true" viewBox="0 0 20 20" className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" fill="none" stroke="currentColor" strokeWidth="2">
                  <circle cx="9" cy="9" r="6" />
                  <path d="m14 14 4 4" strokeLinecap="round" />
                </svg>
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('Search changes or a version (e.g. 1.29)')}
                  aria-label={t('Search the version history')}
                  data-page-search
                  maxLength={200}
                  className="input w-full ps-9"
                />
              </div>
              <div role="group" aria-label={t('Kind of change')} className="flex flex-wrap gap-2">
                {[{ key: 'all' as const, title: msg('All') }, ...kinds].map((k) => (
                  <button
                    key={k.key}
                    type="button"
                    aria-pressed={kind === k.key}
                    onClick={() => setKind(k.key)}
                    className={`inline-flex min-h-[32px] items-center rounded-full border px-3 text-sm font-medium transition-colors touch-wide:min-h-11 ${
                      kind === k.key ? 'border-brand bg-brand text-white' : 'border-line bg-surface text-ink-2 hover:border-ink-3 hover:text-ink'
                    }`}
                  >
                    {t(k.title)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {releasesQ.isError ? (
            <LoadError what={t('the version history')} onRetry={() => void releasesQ.refetch()} />
          ) : releasesQ.isLoading ? (
            // Release cards' worth of room (the history is long): the footer no longer jumps away.
            <div role="status" aria-label={t('Loading the version history')} className="flex flex-col gap-4">
              {[0, 1, 2].map((i) => (
                <div key={i} className="skeleton h-64 w-full rounded-2xl" />
              ))}
            </div>
          ) : releases.length === 0 ? (
            <p className="text-sm text-ink-2">{t('No release notes yet.')}</p>
          ) : shown.length === 0 ? (
            <div className="card card-pad text-center">
              <p className="text-sm text-ink">
                {query.trim()
                  ? kind !== 'all'
                    ? t('No changes match “{query}” in {section}.', { query: query.trim(), section: t(SECTIONS.find((s) => s.key === kind)?.title ?? '') })
                    : t('No changes match “{query}”.', { query: query.trim() })
                  : t('No changes of this kind yet.')}
              </p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setKind('all');
                }}
                className="btn btn-secondary mt-3"
              >
                {t('Clear search')}</button>
            </div>
          ) : (
            <ol className="flex flex-col gap-4">
              {shown.map(({ release: r, sections }) => (
                <li key={r.version}>
                  <article aria-labelledby={`release-${r.version}`} className="card card-pad">
                    <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                      <h3 id={`release-${r.version}`} className="font-display text-lg font-bold text-ink">
                        v{r.version}
                      </h3>
                      <span className="text-sm text-ink-2">{releaseDay(r.date)}</span>
                      {r.version === v?.version ? <span className="rounded-full bg-brand/10 px-2 py-0.5 text-xs font-semibold text-brand">{t('Current')}</span> : null}
                    </div>
                    <div className="mt-1 grid gap-x-8 xl:grid-cols-2">
                      {sections.map((s) => (
                        <section key={s.key} className="mt-3 min-w-0">
                          <h4 className="text-sm font-semibold text-ink">{t(s.title)}</h4>
                          <ul className="mt-1 list-disc space-y-1.5 ps-5 text-sm leading-relaxed text-ink-2">
                            {s.items.map((item) => (
                              <li key={item.note.text}>
                                <NoteText item={item} />
                              </li>
                            ))}
                          </ul>
                        </section>
                      ))}
                    </div>
                    {!isAdmin && r.securityUpdates && !filtering ? <p className="mt-3 text-sm text-ink-2">{t('Includes security updates.')}</p> : null}
                  </article>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </div>
  );
}
