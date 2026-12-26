import { useRef, useState, type ReactNode } from 'react';
import { PageHeader, type PageHeaderProps } from '../ui/PageHeader';
import { Button } from '../ui/Button';
import { TOUCH_TALL } from '../../lib/touch';
import { SettingsCategoryNav, sectionId, type HubCategory } from './SettingsCategoryNav';
import { plural, t } from '../../lib/i18n';

/** A card of a settings hub: its id, its category, the words the search looks through, and if it takes the whole row. */
export interface HubEntry {
  id: string;
  category: string;
  wide?: boolean;
}

/**
 * A settings page laid out as a hub (System Settings, 12 Dec 2026; the personal Settings page, 14 Dec 2026): a header
 * with a "Find a setting" box (the page's `/` shortcut; instant; Escape empties it), the categories' menu (a column on
 * a wide screen, chips on a smaller one) and a section per category with its cards. A card that doesn't match the
 * search is hidden, not removed (what it was doing goes on); a category without cards isn't shown.
 */
export function SettingsHub<E extends HubEntry>({
  header,
  categories,
  entries,
  matches,
  render,
  grid = 'md:columns-2 xl:columns-3',
  wide = '[column-span:all]',
}: {
  header: Omit<PageHeaderProps, 'actions'>;
  categories: readonly HubCategory[];
  entries: readonly E[];
  matches: (entry: E, query: string) => boolean;
  render: (entry: E) => ReactNode;
  /** The cards' columns, and the span of a wide card. Columns, not a grid: a short card beside a tall one keeps its own height. */
  grid?: string;
  wide?: string;
}) {
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const matching = new Set(entries.filter((e) => matches(e, query)).map((e) => e.id));
  const withCards = categories.filter((c) => entries.some((e) => e.category === c.id));
  const shownCategories = withCards.filter((c) => entries.some((e) => e.category === c.id && matching.has(e.id)));
  const searching = query.trim() !== '';
  const clearSearch = () => {
    setQuery('');
    searchRef.current?.focus();
  };

  const found = matching.size;
  return (
    <div data-settings-hub>
      <PageHeader
        {...header}
        actions={
          <div role="search" className="relative w-full min-w-0 sm:w-72">
            <label htmlFor="settings-search" className="sr-only">
              {t('Find a setting')}</label>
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
        }
      />
      <p id="settings-search-result" role="status" className="sr-only">
        {searching ? (found === 0 ? t('No settings match “{query}”.', { query: query.trim() }) : plural(found, { one: '{count} setting found.', other: '{count} settings found.' })) : ''}
      </p>

      <div className="xl:grid xl:grid-cols-[13rem_minmax(0,1fr)] xl:items-start xl:gap-6">
        <SettingsCategoryNav categories={shownCategories} />

        <div className="min-w-0 space-y-8">
          {searching && found === 0 ? (
            <div className="card card-pad flex flex-col items-center gap-3 text-center">
              <p className="text-sm text-ink">{t('No settings match “{query}”.', { query: query.trim() })}</p>
              <Button size="sm" variant="secondary" className={TOUCH_TALL} onClick={clearSearch}>
                {t('Clear search')}</Button>
            </div>
          ) : null}
          {withCards.map((c) => {
            const id = sectionId(c.id);
            const visible = shownCategories.includes(c);
            return (
              <section key={c.id} id={id} aria-labelledby={`${id}-heading`} hidden={!visible} className="scroll-mt-32 xl:scroll-mt-20">
                <h2 id={`${id}-heading`} tabIndex={-1} className="mb-3 font-display text-lg font-bold text-ink outline-none">
                  {t(c.label)}
                </h2>
                <div className={`gap-4 ${grid}`}>
                  {entries
                    .filter((e) => e.category === c.id)
                    .map((e) => {
                      const on = matching.has(e.id);
                      return (
                        <div key={e.id} data-setting={e.id} hidden={!on} className={on ? `mb-4 min-w-0 break-inside-avoid ${e.wide ? wide : ''}` : undefined}>
                          {render(e)}
                        </div>
                      );
                    })}
                </div>
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
