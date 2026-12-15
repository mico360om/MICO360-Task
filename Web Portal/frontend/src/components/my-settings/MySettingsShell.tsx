import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { plural, t } from '../../lib/i18n';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { PageHeader } from '../ui/PageHeader';
import { Button } from '../ui/Button';
import { SettingIcon } from '../settings-hub/SettingIcon';
import {
  categoriesWith,
  matchesMySetting,
  resolveSettingsHash,
  type MySettingEntry,
  type MySettingsCategory,
  type MySettingsCategoryId,
} from '../settings/my-settings-catalog';
import { SaveStatus } from './SaveStatus';
import { useSaveStatus } from './useSaveStatus';

/** Where the page shows a category beside its menu (Tailwind's `lg`); under it, a phone's list → category. */
export const SETTINGS_WIDE_QUERY = '(min-width: 64em)';

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Is this key press for a field (typing), so Escape and the like are the field's? */
const typingIn = (el: EventTarget | null) => el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));

function Chevron() {
  return (
    <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="flex-none text-ink-3 rtl:-scale-x-100">
      <path d="m9 6 6 6-6 6" />
    </svg>
  );
}

/**
 * The personal Settings page's frame (My settings v2, owner 16 Dec 2026): the profile header, a "Find a setting" box
 * that stays in view (the `/` shortcut; Escape empties it), and one category at a time.
 * - A computer (≥1024px): the categories' menu on the left, the chosen category on the right.
 * - A phone or tablet: a list of the categories (like a phone's own settings); a tap opens one, with a back button
 *   (and Escape, and the browser's Back) to the list.
 * The category is in the address (#notifications), so a link opens it; a card's link (#daily-email) opens its
 * category and brings the card into view. Every control saves at once: the one status beside the category's title
 * says "Saved" (or what went wrong); Ctrl+S says everything is saved.
 */
export function MySettingsShell({
  entries,
  render,
  profile,
  subtitle,
}: {
  entries: readonly MySettingEntry[];
  render: (entry: MySettingEntry) => ReactNode;
  /** The profile header (photo, name, job title, "Edit profile"). */
  profile: ReactNode;
  subtitle?: string;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const wide = useMediaQuery(SETTINGS_WIDE_QUERY, true);
  const categories = categoriesWith(entries);
  const { category: linked, card } = resolveSettingsHash(location.hash, entries);
  const active: MySettingsCategoryId | null = linked ?? (wide ? (categories[0]?.id ?? null) : null);
  const [query, setQuery] = useState('');
  const searching = query.trim() !== '';
  const searchRef = useRef<HTMLInputElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const saveState = useSaveStatus();
  const [savedNote, setSavedNote] = useState(false);

  const open = (id: MySettingsCategoryId, fromList: boolean) => {
    moved.current = true;
    setQuery('');
    navigate({ hash: id }, { replace: !fromList, state: fromList ? { fromList: true } : undefined });
  };
  const back = () => {
    moved.current = true;
    if ((location.state as { fromList?: boolean } | null)?.fromList) navigate(-1);
    else navigate({ hash: '' }, { replace: true });
  };

  // A category chosen (not the page's first draw): its title takes the keyboard, and a phone starts at its top.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    if (!wide) window.scrollTo?.({ top: 0, behavior: 'auto' });
    headingRef.current?.focus({ preventScroll: wide });
  }, [active, wide]);

  // A link to a card (#daily-email, #time-zone): bring it into view once its category is drawn.
  useEffect(() => {
    if (!card || searching) return;
    const el = document.querySelector<HTMLElement>(`[data-setting="${card}"]`);
    if (!el || el === document.querySelector('[data-setting]')) return;
    const id = window.setTimeout(() => el.scrollIntoView?.({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' }), 300);
    return () => window.clearTimeout(id);
  }, [card, searching]);

  // A phone's category: Escape goes back to the list (unless a window, a menu or a field has it).
  const phoneDetail = !wide && active !== null && !searching;
  useEffect(() => {
    if (!phoneDetail) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || typingIn(e.target) || document.querySelector('[role=dialog][aria-modal=true]')) return;
      e.preventDefault();
      back();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  const matching = searching ? entries.filter((e) => matchesMySetting(e, query)) : [];

  const search = (
    <div role="search" className="relative w-full min-w-0">
      <label htmlFor="settings-search" className="sr-only">
        {t('Find a setting')}
      </label>
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-3">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        ref={searchRef}
        id="settings-search"
        type="search"
        data-page-search
        dir="auto"
        autoComplete="off"
        placeholder={t('Find a setting…')}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          // Escape empties the box first; an empty box lets it through.
          if (e.key === 'Escape' && query) {
            e.preventDefault();
            e.stopPropagation();
            setQuery('');
          }
        }}
        aria-describedby="settings-search-result"
        className="h-10 w-full rounded-lg border border-line bg-surface pe-3 ps-9 text-sm text-ink outline-none placeholder:text-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20 touch-wide:h-11"
      />
    </div>
  );

  const cardsOf = (list: readonly MySettingEntry[]) => (
    <div className="space-y-4">
      {list.map((e) => (
        <div key={e.id} data-setting={e.id} className="min-w-0 scroll-mt-36 lg:scroll-mt-20">
          {render(e)}
        </div>
      ))}
    </div>
  );

  const results = (
    <div data-settings-results className="space-y-8">
      {matching.length === 0 ? (
        <div className="card card-pad flex flex-col items-center gap-3 text-center">
          <p className="text-sm text-ink">{t('No settings match “{query}”.', { query: query.trim() })}</p>
          <Button
            size="sm"
            variant="secondary"
            className="touch-wide:!min-h-11"
            onClick={() => {
              setQuery('');
              searchRef.current?.focus();
            }}
          >
            {t('Clear search')}
          </Button>
        </div>
      ) : (
        categories
          .filter((c) => matching.some((e) => e.category === c.id))
          .map((c) => (
            <section key={c.id} aria-labelledby={`found-${c.id}`}>
              <h2 id={`found-${c.id}`} className="mb-3 font-display text-base font-bold text-ink">
                {t(c.label)}
              </h2>
              {cardsOf(matching.filter((e) => e.category === c.id))}
            </section>
          ))
      )}
    </div>
  );

  const current = categories.find((c) => c.id === active) ?? null;
  const panel = current ? (
    <section aria-labelledby="settings-category-heading" data-settings-category={current.id} className="min-w-0">
      <div className={`mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-1 ${wide ? '' : 'hidden'}`}>
        <div className="min-w-0">
          {wide ? (
            <h2 id="settings-category-heading" ref={headingRef} tabIndex={-1} className="font-display text-xl font-bold text-ink outline-none">
              {t(current.label)}
            </h2>
          ) : null}
          <p className="text-sm text-ink-2">{t(current.hint)}</p>
        </div>
        {wide ? <SaveStatus state={saveState} className="pt-1" /> : null}
      </div>
      {cardsOf(entries.filter((e) => e.category === current.id))}
    </section>
  ) : null;

  // Ctrl+S (the site's "save" key): nothing waits for a Save button here — it says so.
  const saveForm = (
    <form
      data-shortcut-save
      aria-hidden="true"
      className="hidden"
      onSubmit={(e) => {
        e.preventDefault();
        setSavedNote(true);
      }}
    >
      <button type="submit" tabIndex={-1}>
        {t('Save')}
      </button>
    </form>
  );
  const everythingSaved = savedNote && saveState.kind === 'idle' ? (
    <p role="status" className="text-xs font-medium text-success">
      {t('Everything is saved — changes save as you make them.')}
    </p>
  ) : null;
  useEffect(() => {
    if (!savedNote) return;
    const id = window.setTimeout(() => setSavedNote(false), 4000);
    return () => window.clearTimeout(id);
  }, [savedNote]);

  // ── A computer: menu | category ──
  if (wide) {
    return (
      <div data-my-settings="wide">
        <PageHeader title={t('Settings')} subtitle={subtitle} />
        {saveForm}
        {profile}
        <div className="grid grid-cols-[15rem_minmax(0,1fr)] items-start gap-6">
          <aside className="sticky top-[4.5rem] flex flex-col gap-3 self-start">
            {search}
            <p id="settings-search-result" role="status" className="sr-only">
              {searching ? (matching.length === 0 ? t('No settings match “{query}”.', { query: query.trim() }) : plural(matching.length, { one: '{count} setting found.', other: '{count} settings found.' })) : ''}
            </p>
            <nav aria-label={t('Setting categories')}>
              <ul className="flex flex-col gap-0.5">
                {categories.map((c) => (
                  <CategoryLink key={c.id} category={c} current={!searching && c.id === active} onOpen={() => open(c.id, false)} />
                ))}
              </ul>
            </nav>
            {everythingSaved}
          </aside>
          <div className="min-w-0 max-w-4xl">{searching ? results : panel}</div>
        </div>
      </div>
    );
  }

  // ── A phone or tablet: a category ──
  if (phoneDetail && current) {
    return (
      <div data-my-settings="detail" className="pb-24">
        {saveForm}
        <div className="keyboard-unstick sticky top-14 z-10 -mx-[2.6%] mb-4 flex min-h-14 items-center gap-2 border-b border-line bg-ground/95 px-[2.6%] py-2 backdrop-blur">
          <button
            type="button"
            onClick={back}
            className="inline-flex min-h-11 flex-none items-center gap-1 rounded-lg pe-2 text-sm font-semibold text-brand hover:bg-brand/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[rgb(var(--c-brand-text))]"
          >
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="rtl:-scale-x-100">
              <path d="m15 6-6 6 6 6" />
            </svg>
            {t('Settings')}
          </button>
          <h1 id="settings-category-heading" ref={headingRef} tabIndex={-1} className="min-w-0 flex-1 truncate text-center font-display text-base font-bold text-ink outline-none">
            {t(current.label)}
          </h1>
          <SaveStatus state={saveState} className="w-[4.5rem] flex-none justify-end" />
        </div>
        {everythingSaved}
        {panel}
      </div>
    );
  }

  // ── A phone or tablet: the list ──
  return (
    <div data-my-settings="list" className="pb-24">
      <PageHeader title={t('Settings')} subtitle={subtitle} />
      {saveForm}
      {profile}
      <div className="keyboard-unstick sticky top-14 z-10 -mx-[2.6%] mb-4 border-b border-line bg-ground/95 px-[2.6%] py-2 backdrop-blur">{search}</div>
      <p id="settings-search-result" role="status" className="sr-only">
        {searching ? (matching.length === 0 ? t('No settings match “{query}”.', { query: query.trim() }) : plural(matching.length, { one: '{count} setting found.', other: '{count} settings found.' })) : ''}
      </p>
      {searching ? (
        results
      ) : (
        <nav aria-label={t('Setting categories')}>
          <ul className="card divide-y divide-line overflow-hidden p-0">
            {categories.map((c) => (
              <li key={c.id}>
                <a
                  href={`#${c.id}`}
                  data-category={c.id}
                  onClick={(e) => {
                    e.preventDefault();
                    open(c.id, true);
                  }}
                  className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-ground focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[rgb(var(--c-brand-text))]"
                >
                  <SettingIcon name={c.icon} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-sm font-semibold text-ink">{t(c.label)}</span>
                    <span className="block truncate text-xs text-ink-2">{t(c.hint)}</span>
                  </span>
                  <Chevron />
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </div>
  );
}

function CategoryLink({ category, current, onOpen }: { category: MySettingsCategory; current: boolean; onOpen: () => void }) {
  return (
    <li>
      <a
        href={`#${category.id}`}
        data-category={category.id}
        aria-current={current ? 'page' : undefined}
        onClick={(e) => {
          e.preventDefault();
          onOpen();
        }}
        className={`flex min-h-10 items-center gap-2.5 rounded-lg border-s-2 px-3 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[rgb(var(--c-brand-text))] ${
          current ? 'border-brand bg-brand/10 text-brand' : 'border-transparent text-ink-2 hover:bg-surface hover:text-ink'
        }`}
      >
        <SettingIcon name={category.icon} size="sm" />
        {t(category.label)}
      </a>
    </li>
  );
}
