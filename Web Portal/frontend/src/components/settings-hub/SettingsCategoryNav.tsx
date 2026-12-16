import { useEffect, useRef, useState } from 'react';
import { t } from '../../lib/i18n';

/** A category of a settings hub: its id (its section's) and its name. */
export interface HubCategory {
  id: string;
  label: string;
}

/** A category section's element id ("settings-logs"). */
export const sectionId = (id: string) => `settings-${id}`;

const reducedMotion = () => typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Which category is in view: the first section whose top has passed under the top bar and the menu. Without
 * IntersectionObserver (old browsers, tests) it stays on the one chosen last.
 */
function useSectionInView(ids: string[], setActive: (id: string) => void) {
  const key = ids.join(' ');
  useEffect(() => {
    const ids = key ? key.split(' ') : [];
    if (typeof IntersectionObserver === 'undefined' || ids.length === 0) return;
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const id = e.target.id.replace(/^settings-/, '');
          if (e.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        // At the very end of the page the last (short) section can't reach the top: it is the current one.
        const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
        const current = atEnd ? ids[ids.length - 1] : ids.find((id) => visible.has(id));
        if (current) setActive(current);
      },
      // A band from just under the sticky top bar (and the phone's menu row) to 40% down the window.
      { rootMargin: '-120px 0px -60% 0px' },
    );
    for (const id of ids) {
      const el = document.getElementById(sectionId(id));
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [key, setActive]);
}

/**
 * The categories' menu (owner, 12 Dec 2026 redesign): a column that stays in view on a wide screen, a row of chips
 * that stays under the top bar on a smaller one. A link goes to its section (smoothly, unless the person asked for
 * less motion) and puts the keyboard on the section's heading; the category in view is aria-current="location".
 */
export function SettingsCategoryNav({ categories }: { categories: readonly HubCategory[] }) {
  const ids: string[] = categories.map((c) => c.id);
  const [chosen, setChosen] = useState<string | null>(null);
  const active = chosen && ids.includes(chosen) ? chosen : (ids[0] ?? null);
  const listRef = useRef<HTMLUListElement>(null);
  useSectionInView(ids, setChosen);

  // The row of chips (phone, tablet): keep the current chip in view sideways, without moving the page.
  useEffect(() => {
    const list = listRef.current;
    const chip = active ? list?.querySelector<HTMLElement>(`[data-category="${active}"]`) : null;
    if (!list || !chip || list.scrollWidth <= list.clientWidth) return;
    const left = chip.offsetLeft - (list.clientWidth - chip.offsetWidth) / 2;
    if (typeof list.scrollTo === 'function') list.scrollTo({ left, behavior: reducedMotion() ? 'auto' : 'smooth' });
  }, [active]);

  function go(id: string) {
    setChosen(id);
    const section = document.getElementById(sectionId(id));
    section?.scrollIntoView?.({ block: 'start', behavior: reducedMotion() ? 'auto' : 'smooth' });
    section?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }

  if (categories.length === 0) return null;
  return (
    <nav
      aria-label={t('Setting categories')}
      className="keyboard-unstick sticky top-14 z-10 -mx-[2.6%] mb-4 border-b border-line bg-ground/95 px-[2.6%] py-2 backdrop-blur xl:top-[4.5rem] xl:mx-0 xl:mb-0 xl:self-start xl:border-0 xl:bg-transparent xl:p-0 xl:backdrop-blur-none"
    >
      <ul ref={listRef} className="flex gap-2 overflow-x-auto [scrollbar-width:none] xl:flex-col xl:gap-0.5 xl:overflow-visible">
        {categories.map((c) => {
          const current = c.id === active;
          return (
            <li key={c.id} className="flex-none">
              <a
                href={`#${sectionId(c.id)}`}
                data-category={c.id}
                aria-current={current ? 'location' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  go(c.id);
                }}
                className={`flex min-h-9 items-center whitespace-nowrap rounded-full border px-3 text-sm font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(var(--c-brand-text))] xl:rounded-lg xl:border-0 xl:border-s-2 xl:px-3 touch-wide:min-h-11 ${
                  current
                    ? 'border-brand bg-brand/10 text-brand xl:border-brand'
                    : 'border-line bg-surface text-ink-2 hover:text-ink xl:border-transparent xl:bg-transparent xl:hover:bg-surface'
                }`}
              >
                {t(c.label)}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
