import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { STAR_IDS_KEY, STARRED_KEY, starredApi, type StarIds, type StarKind } from '../../api/starred';
import { failureMessage } from '../task-drawer/save-state';
import { openAuthedSocket } from '../../lib/authedSocket';
import { useAuthStore } from '../../stores/auth-store';
import { useImpersonation } from '../../lib/impersonation';
import { NEEDS_INTERNET, useNeedsInternet } from '../../lib/offline/online-only';
import { ApiError } from '../../lib/api-client';
import { TOUCH_SQUARE } from '../../lib/touch';
import { t } from '../../lib/i18n';
import { StarsContext, type Stars } from './stars-context';

const api = starredApi(apiClient);
const FAILURE_MS = 8000;
const listOf = (kind: StarKind) => (kind === 'project' ? 'projects' : 'tasks');
const keyOf = (kind: StarKind, id: string) => `${kind}:${id}`;
/** An answer without the expected shape (an older server) counts as no stars. */
const idsIn = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/**
 * Starred items (21 Dec 2026): one read of the person's starred ids for the whole site — cards and rows mark
 * themselves from it (never a request each). A change shows at once, is saved one at a time per item (the last press
 * wins) and goes back with the reason if it can't be saved. Another of the person's own pages hears it live.
 */
export function StarsProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const signedIn = useAuthStore((s) => Boolean(s.accessToken));
  const { data, isError, refetch } = useQuery({ queryKey: STAR_IDS_KEY, queryFn: api.ids, staleTime: 30_000 });
  /** What the person pressed and isn't saved yet: shown over what was read. */
  const [wishes, setWishes] = useState<Readonly<Record<string, boolean>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const flying = useRef(new Map<string, { want: boolean }>());

  const lists = useCallback(() => void qc.invalidateQueries({ queryKey: STARRED_KEY, predicate: (q) => q.queryKey[1] !== 'ids' }), [qc]);
  const patch = useCallback(
    async (kind: StarKind, id: string, on: boolean) => {
      // A read on its way was asked before this change: it would put the old answer back.
      await qc.cancelQueries({ queryKey: STAR_IDS_KEY });
      const name = listOf(kind);
      const before = qc.getQueryData<StarIds>(STAR_IDS_KEY);
      if (!before) return void qc.invalidateQueries({ queryKey: STAR_IDS_KEY });
      const rest = idsIn(before[name]).filter((x) => x !== id);
      qc.setQueryData<StarIds>(STAR_IDS_KEY, { ...before, [name]: on ? [id, ...rest] : rest });
    },
    [qc],
  );

  const set = useCallback(
    (kind: StarKind, id: string, on: boolean) => {
      const key = keyOf(kind, id);
      setFailure(null);
      setWishes((w) => ({ ...w, [key]: on }));
      const job = flying.current.get(key);
      if (job) {
        job.want = on; // pressed again before the first press was saved: what it should be in the end
        return;
      }
      const mine = { want: on };
      flying.current.set(key, mine);
      void (async () => {
        let saved: boolean | null = null;
        try {
          while (saved !== mine.want) {
            const next: boolean = mine.want;
            await api.set(kind, id, next);
            saved = next;
            await patch(kind, id, next);
          }
          lists();
        } catch (err) {
          // The server's own reason where it gives one (gone, or too many stars); a fault says what wasn't saved.
          const fault = err instanceof ApiError && err.status >= 500;
          setFailure(fault ? t('Couldn’t save the star. Please try again.') : failureMessage(err, t('Couldn’t save the star. Please try again.')));
        } finally {
          flying.current.delete(key);
          setWishes(({ [key]: _done, ...w }) => w);
        }
      })();
    },
    [patch, lists],
  );

  // Their other pages (and this one, after a merge elsewhere or a dropped connection).
  useEffect(() => {
    if (!signedIn) return;
    const { socket, close } = openAuthedSocket({
      onConnect: (_s, again) => {
        if (again) void qc.invalidateQueries({ queryKey: STARRED_KEY });
      },
    });
    socket.on('stars:changed', (p?: { kind?: StarKind; id?: string; starred?: boolean }) => {
      const now = qc.getQueryData<StarIds>(STAR_IDS_KEY);
      // This page's own change comes back too: it is shown already.
      const known = now && p?.kind && p.id ? idsIn(now[listOf(p.kind)]).includes(p.id) === p.starred || flying.current.has(keyOf(p.kind, p.id)) : false;
      if (!known) void qc.invalidateQueries({ queryKey: STARRED_KEY });
    });
    return close;
  }, [signedIn, qc]);

  useEffect(() => {
    if (!failure) return;
    const timer = setTimeout(() => setFailure(null), FAILURE_MS);
    return () => clearTimeout(timer);
  }, [failure]);

  const offline = useNeedsInternet();
  const asSomeone = useImpersonation() !== null;
  const readOnly = asSomeone ? t('Stars can’t be changed while signed in as someone else.') : offline ? t(NEEDS_INTERNET) : null;

  const value = useMemo<Stars>(() => {
    const read = (kind: StarKind): ReadonlySet<string> => {
      const out = new Set(idsIn(data?.[listOf(kind)]));
      for (const [key, on] of Object.entries(wishes)) {
        if (!key.startsWith(`${kind}:`)) continue;
        const id = key.slice(kind.length + 1);
        if (on) out.add(id);
        else out.delete(id);
      }
      return out;
    };
    const projects = read('project');
    const tasks = read('task');
    return {
      projects,
      tasks,
      ready: data !== undefined,
      failed: isError && data === undefined,
      retry: () => void refetch(),
      has: (kind, id) => (kind === 'project' ? projects : tasks).has(id),
      set,
      readOnly,
    };
  }, [data, wishes, isError, refetch, set, readOnly]);

  return (
    <StarsContext.Provider value={value}>
      {children}
      {failure ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-6 z-50 flex justify-center px-4 phone:bottom-[calc(4.5rem+env(safe-area-inset-bottom))]">
          <p role="alert" data-star-failure className="pointer-events-auto flex max-w-lg items-center gap-3 rounded-2xl border border-danger/40 bg-surface py-2 pe-2 ps-4 text-sm font-medium text-danger shadow-lift">
            <span>{failure}</span>
            <button type="button" onClick={() => setFailure(null)} aria-label={t('Dismiss')} className={`grid h-8 w-8 flex-none place-items-center rounded-full text-ink-2 hover:text-ink ${TOUCH_SQUARE}`}>
              ✕
            </button>
          </p>
        </div>
      ) : null}
    </StarsContext.Provider>
  );
}
