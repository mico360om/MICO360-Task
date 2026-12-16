import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { appreciationsApi, type ApiAppreciation, type ApiColleague, type ApiGiveMany, type ApiGiveResult, type AppreciationContent } from '../../api/appreciations';
import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { LoadError } from '../ui/LoadError';
import { FieldLabel, fieldClass } from '../ui/Field';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { ContentFields } from './AppreciationFields';
import { AppreciationIconSvg } from './AppreciationArt';
import { AppreciationPopupPreview } from './AppreciationPopup';
import { NAME_SPOT, WithName } from './AcceptNote';
import { dayWords, fillPlaceholders, prefersReducedMotion, themeStyle } from '../../lib/appreciation';
import { TOUCH_TALL } from '../../lib/touch';
import { ownName } from '../../lib/own-user';
import { plural, t } from '../../lib/i18n';
import { useAuthStore } from '../../stores/auth-store';

const api = appreciationsApi(apiClient);

/** The most colleagues in one send (the server's PEER_LIMITS.perSend). */
export const PEER_PER_SEND = 5;
/** The look of an appreciation started blank (the server's PEER_DEFAULT_LOOK), every field still editable. */
export const OWN_START: AppreciationContent = { title: 'Thank you', message: '', theme: 'ocean', icon: 'heart', animation: 'confetti' };
const BLANK_TEMPLATE = '';
/** How many colleague rows the list shows before it scrolls (each row the same height, so none is cut off). */
const ROWS_SHOWN = 4;

export const GIVE_KEYS = {
  status: ['appreciations', 'give', 'status'] as const,
  colleagues: (search: string) => ['appreciations', 'give', 'colleagues', search] as const,
  templates: ['appreciations', 'give', 'templates'] as const,
};

const problemOf = (e: unknown) => (e instanceof Error && e.message ? e.message : t('Something went wrong. Please try again.'));
const contentOf = (c: AppreciationContent): AppreciationContent => ({ title: c.title, message: c.message, theme: c.theme, icon: c.icon, animation: c.animation });
const colleaguesWord = (n: number) => plural(n, { one: '{count} colleague', other: '{count} colleagues' });
/** Today on this device, 'YYYY-MM-DD' (the preview's day; the server sends it on the company's day). */
const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** The search, a moment after the last key (one request, not one per letter). */
function useSettled(v: string, ms = 250): string {
  const [settled, setSettled] = useState(v);
  useEffect(() => {
    const tm = setTimeout(() => setSettled(v), ms);
    return () => clearTimeout(tm);
  }, [v, ms]);
  return settled;
}

/** Why Send can't be pressed yet (the first thing missing, in plain words), or null. */
export function giveBlocker(s: { picked: number; left: number | null; content: AppreciationContent }): string | null {
  if (s.left === 0) return t('You’ve used this week’s appreciations.');
  if (s.picked === 0) return t('Pick at least one colleague.');
  if (s.left !== null && s.picked > s.left) return t('You can send {left} more this week. Remove {extra}.', { left: s.left, extra: s.picked - s.left });
  if (!s.content.title.trim()) return t('Add a title.');
  if (!s.content.message.trim()) return t('Write a message.');
  return null;
}

/**
 * Colleague appreciations (owner, 15 Dec 2026): "Give an appreciation" — any staff member thanks colleagues in a
 * company they share. 16 Dec 2026 (owner: "This is not complete"): the Send form's own fields — Title, Message, Colour
 * theme, Icon, Animation (ContentFields, shared with the Appreciations page); a template fills them, all still
 * editable — with the real popup as the live preview ("Play preview" replays its animation, never with less motion),
 * and up to five colleagues at once: each counts toward the week (5 in 7 days) and the one-a-day rule, so the list
 * stops at what is left, and the result says, per person, whether it was sent and why not. Two columns from 1024px
 * (fields | preview), one below; a bottom sheet on a phone. Ctrl+Enter / Ctrl+S send (it is a form).
 */
export function GiveAppreciationDialog({ initialColleagueId = null, onClose }: { initialColleagueId?: string | null; onClose: () => void }) {
  const id = useId();
  const qc = useQueryClient();
  const me = useAuthStore((s) => s.user);
  const [search, setSearch] = useState('');
  const settled = useSettled(search);
  const [picked, setPicked] = useState<Map<string, ApiColleague>>(new Map());
  const [initialDone, setInitialDone] = useState(!initialColleagueId);
  const [templateId, setTemplateId] = useState<string>(BLANK_TEMPLATE);
  const [content, setContent] = useState<AppreciationContent>(OWN_START);
  const [problem, setProblem] = useState<string | null>(null);
  const [failed, setFailed] = useState<ApiGiveResult[]>([]);
  const [sent, setSent] = useState<{ out: ApiGiveMany; names: Map<string, string> } | null>(null);
  const [play, setPlay] = useState(0);

  const status = useQuery({ queryKey: GIVE_KEYS.status, queryFn: () => api.giveStatus() });
  const people = useQuery({ queryKey: GIVE_KEYS.colleagues(settled), queryFn: () => api.colleagues(settled), placeholderData: keepPreviousData });
  const templates = useQuery({ queryKey: GIVE_KEYS.templates, queryFn: () => api.giveTemplates() });

  // ?give=<id>: that colleague is picked once the list arrives.
  useEffect(() => {
    if (initialDone || !people.data) return;
    const p = people.data.find((x) => x.id === initialColleagueId);
    if (p && !(status.data?.thankedToday ?? []).includes(p.id)) setPicked(new Map([[p.id, p]]));
    setInitialDone(true);
  }, [initialDone, people.data, initialColleagueId, status.data]);

  const thanked = new Set(status.data?.thankedToday ?? []);
  const left = status.data ? status.data.leftThisWeek : null;
  const atLimit = left === 0;
  const maxPick = Math.min(PEER_PER_SEND, left ?? PEER_PER_SEND);
  const full = picked.size >= maxPick;
  const blocker = giveBlocker({ picked: picked.size, left, content });

  const give = useMutation({
    mutationFn: () => api.giveMany({ ...content, title: content.title.trim(), message: content.message.trim(), recipientIds: [...picked.keys()], templateId: templateId || null }),
    onSuccess: (out) => {
      void qc.invalidateQueries({ queryKey: ['appreciations'] });
      const names = new Map([...picked.values()].map((p) => [p.id, p.name]));
      if (out.sent > 0) {
        setSent({ out, names });
        return;
      }
      // Nothing sent: the window stays as it was, each person's reason shown.
      setFailed(out.results);
    },
    onError: (e) => {
      setProblem(problemOf(e));
      void qc.invalidateQueries({ queryKey: GIVE_KEYS.status });
    },
  });
  const busy = give.isPending;
  const ref = useDialog<HTMLDivElement>(busy ? () => {} : onClose);

  // Any change after a refused send clears its words (the reason for a greyed button shows again).
  useEffect(() => {
    setProblem(null);
    setFailed([]);
  }, [picked, content, templateId]);

  const toggle = (p: ApiColleague) =>
    setPicked((old) => {
      const n = new Map(old);
      if (n.has(p.id)) n.delete(p.id);
      else if (n.size < maxPick) n.set(p.id, p);
      return n;
    });
  const remove = (pid: string) =>
    setPicked((old) => {
      const n = new Map(old);
      n.delete(pid);
      return n;
    });

  const pickTemplate = (tid: string) => {
    setTemplateId(tid);
    const tpl = templates.data?.find((x) => x.id === tid);
    setContent(tpl ? contentOf(tpl) : OWN_START);
  };

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (blocker || busy) return;
    setProblem(null);
    setFailed([]);
    give.mutate();
  };

  // The real popup, as the first colleague picked will see it (each sees their own name).
  const first = [...picked.values()][0];
  const today = localToday();
  const sender = ownName(me) || t('You');
  const company = first?.company ?? { name: t('Your company'), logoUrl: null };
  const previewOf: ApiAppreciation = useMemo(
    () => ({
      id: 'give-preview',
      batchId: '',
      title: content.title.trim() || t('Title'),
      message: fillPlaceholders(content.message.trim() || t('Your message'), { name: first?.name ?? t('your colleague'), company: company.name, day: today }),
      theme: content.theme,
      icon: content.icon,
      animation: content.animation,
      day: today,
      startsAt: '',
      endsAt: '',
      status: 'ACTIVE',
      acceptedAt: null,
      acceptNote: null,
      popupClosedAt: null,
      sender: { id: me?.id ?? '', name: sender },
      company,
      colleague: true,
    }),
    [content, first?.name, company, today, me?.id, sender],
  );
  const lessMotion = prefersReducedMotion();
  const sendLabel = picked.size > 1 ? plural(picked.size, { one: 'Send to {count} colleague', other: 'Send to {count} colleagues' }) : t('Send appreciation');

  const list = people.data ?? [];
  // The ones picked stay listed even when a new search leaves them out.
  const rows = [...[...picked.values()].filter((p) => !list.some((x) => x.id === p.id)), ...list];

  return (
    <ModalPortal>
      <div className={dialogLayer('wide')} data-give-appreciation>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className={`card relative flex flex-col ${dialogPanel('wide')} animate-scale-in`}>
          <div className="border-b border-line px-5 pb-3 pt-4">
            <h2 id={`${id}-title`} className="font-display text-lg font-semibold text-ink">
              {t('Give an appreciation')}
            </h2>
            <p className="mt-0.5 text-sm text-ink-2">{t('Thank up to five colleagues. They see it straight away, from you.')}</p>
          </div>

          {sent ? (
            <SentResult out={sent.out} names={sent.names} content={content} onClose={onClose} />
          ) : (
            <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit} noValidate data-give-form>
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
                <div className="flex flex-col gap-5 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start lg:gap-6">
                  <div className="flex min-w-0 flex-col gap-5">
                    {status.data ? (
                      <p className={`rounded-lg px-3 py-2 text-sm ${atLimit ? 'bg-warning-soft text-ink' : 'bg-ground text-ink-2'}`} data-give-left>
                        {atLimit
                          ? status.data.nextFreeDay
                            ? t('You’ve sent {count} appreciations in the last 7 days, the most for a week. You can send another on {day}.', { count: status.data.perWeek, day: dayWords(status.data.nextFreeDay) })
                            : t('You’ve sent {count} appreciations in the last 7 days, the most for a week.', { count: status.data.perWeek })
                          : t('You can send {left} more this week (up to {count} in 7 days, one a day to the same colleague).', { left: status.data.leftThisWeek, count: status.data.perWeek })}
                      </p>
                    ) : null}

                    <fieldset className="flex min-w-0 flex-col gap-2" disabled={busy}>
                      <legend className="mb-1 flex w-full flex-wrap items-baseline justify-between gap-x-3 text-sm font-semibold text-ink">
                        <span>
                          {t('Colleagues')} <span className="text-danger" aria-hidden="true">*</span>
                        </span>
                        <span className="text-xs font-normal text-ink-2" aria-live="polite" data-give-picked>
                          {atLimit
                            ? ''
                            : left !== null
                              ? t('{count} of {max} picked · {left} left this week after these', { count: picked.size, max: maxPick, left: Math.max(0, left - picked.size) })
                              : t('{count} of {max} picked', { count: picked.size, max: maxPick })}
                        </span>
                      </legend>
                      {picked.size ? (
                        <ul className="flex flex-wrap gap-1.5" aria-label={t('Picked colleagues')} data-give-chips>
                          {[...picked.values()].map((p) => (
                            <li key={p.id} className="min-w-0 max-w-full">
                              <button
                                type="button"
                                onClick={() => remove(p.id)}
                                className={`inline-flex max-w-full items-center gap-1.5 rounded-full bg-brand/10 py-1 pe-2.5 ps-1 text-sm font-medium text-brand hover:bg-brand/15 ${TOUCH_TALL}`}
                                aria-label={t('Remove {name}', { name: p.name })}
                                data-give-chip={p.id}
                              >
                                <Avatar name={p.name} src={p.avatarUrl} size="sm" decorative />
                                <bdi className="truncate">{p.name}</bdi>
                                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true" className="flex-none">
                                  <path d="M6 6l12 12M18 6L6 18" />
                                </svg>
                              </button>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                      <label htmlFor={`${id}-search`} className="sr-only">
                        {t('Search colleagues')}
                      </label>
                      <input
                        id={`${id}-search`}
                        type="search"
                        className={fieldClass(false)}
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        // Enter here searches; it never sends the appreciation.
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') e.preventDefault();
                        }}
                        placeholder={t('Search by name')}
                        autoComplete="off"
                      />
                      {people.isError ? (
                        <LoadError what={t('your colleagues')} onRetry={() => void people.refetch()} />
                      ) : !people.data ? (
                        <div role="status" aria-label={t('Loading your colleagues')} className="skeleton h-56 rounded-xl" />
                      ) : rows.length === 0 ? (
                        <p className="rounded-lg border border-line px-3 py-3 text-sm text-ink-2">{settled ? t('No colleague matches that name.') : t('No colleagues share a company with you yet.')}</p>
                      ) : (
                        <>
                          {/* Every row the same height and the box exactly four rows tall: no row is ever cut in half. */}
                          <div className="max-h-[calc(14rem+2px)] overflow-y-auto overscroll-contain rounded-xl border border-line" data-give-colleagues tabIndex={-1}>
                            {rows.map((p) => {
                              const done = thanked.has(p.id);
                              const on = picked.has(p.id);
                              const off = done || (!on && (full || atLimit));
                              return (
                                <label
                                  key={p.id}
                                  data-colleague={p.id}
                                  className={`box-border flex h-14 items-center gap-3 border-b border-line px-3 text-sm last:border-b-0 has-[:focus-visible]:bg-ground ${off ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-ground'} ${on ? 'bg-brand/5' : ''}`}
                                >
                                  <input type="checkbox" value={p.id} checked={on} disabled={off} onChange={() => toggle(p)} className="h-4 w-4 flex-none accent-[rgb(var(--c-brand))]" />
                                  <Avatar name={p.name} src={p.avatarUrl} decorative />
                                  <span className="min-w-0 flex-1">
                                    <bdi className="block truncate text-ink">{p.name}</bdi>
                                    {p.jobTitle ? <bdi className="block truncate text-xs text-ink-2">{p.jobTitle}</bdi> : null}
                                  </span>
                                  {done ? <span className="flex-none rounded-full bg-ground px-2 py-0.5 text-xs font-semibold text-ink-2">{t('Thanked today')}</span> : null}
                                </label>
                              );
                            })}
                          </div>
                          <p className="text-xs text-ink-2" data-give-list-note>
                            {rows.length > ROWS_SHOWN ? t('{colleagues} — scroll the list to see them all.', { colleagues: colleaguesWord(rows.length) }) : colleaguesWord(rows.length)}
                            {full && !atLimit ? ` ${t('You’ve picked the most you can send now ({count}).', { count: maxPick })}` : ''}
                          </p>
                        </>
                      )}
                    </fieldset>

                    <div className="flex flex-col gap-1">
                      <FieldLabel htmlFor={`${id}-template`}>{t('Start from')}</FieldLabel>
                      <select id={`${id}-template`} className={fieldClass(false)} value={templateId} disabled={busy} onChange={(e) => pickTemplate(e.target.value)}>
                        <option value={BLANK_TEMPLATE}>{t('A blank appreciation (write my own)')}</option>
                        {(templates.data ?? []).map((tpl) => (
                          <option key={tpl.id} value={tpl.id}>
                            {t('Template: {name}', { name: tpl.name })}
                          </option>
                        ))}
                      </select>
                      <p className="text-xs text-ink-2">{t('A template fills in the words and the look; you can still change any of them.')}</p>
                    </div>

                    <ContentFields value={content} onChange={setContent} counter disabled={busy} />
                  </div>

                  <aside className="flex min-w-0 flex-col gap-2 lg:sticky lg:top-0" aria-labelledby={`${id}-preview`} data-give-preview>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 id={`${id}-preview`} className="font-display text-base font-semibold text-ink">
                        {t('Preview')}
                      </h3>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className={TOUCH_TALL}
                        onClick={() => setPlay((n) => n + 1)}
                        disabled={lessMotion || content.animation === 'none'}
                        aria-describedby={`${id}-play-note`}
                        data-play-preview
                      >
                        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
                          <path d="M8 5.5v13l10.5-6.5z" />
                        </svg>
                        {t('Play preview')}
                      </Button>
                    </div>
                    <AppreciationPopupPreview a={previewOf} play={play} />
                    <p id={`${id}-play-note`} className="text-xs text-ink-2">
                      {first ? (
                        <WithName text={picked.size > 1 ? t('As {name} will see it; each colleague sees their own name.', { name: NAME_SPOT }) : t('As {name} will see it.', { name: NAME_SPOT })} name={first.name} />
                      ) : (
                        t('Pick a colleague to see it with their name.')
                      )}
                      {lessMotion ? ` ${t('Your device asks for less motion, so the animation doesn’t play here (or for you).')}` : content.animation === 'none' ? ` ${t('No animation chosen.')}` : ''}
                    </p>
                  </aside>
                </div>

                {problem ? (
                  <p role="alert" className="mt-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                    {problem}
                  </p>
                ) : null}
                {failed.length ? (
                  <div role="alert" className="mt-4 rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger" data-give-failed>
                    <p className="font-semibold">{t('Nothing was sent.')}</p>
                    <ResultList results={failed} names={new Map([...picked.values()].map((p) => [p.id, p.name]))} />
                  </div>
                ) : null}
              </div>
              <div className="flex flex-col gap-2 border-t border-line px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                <p id={`${id}-reason`} className={blocker ? 'text-sm text-ink-2' : 'sr-only'} data-give-reason aria-live="polite">
                  {blocker ?? ''}
                </p>
                <div className="flex flex-col-reverse gap-2 sm:ms-auto sm:flex-row">
                  <Button type="button" variant="secondary" onClick={onClose} disabled={busy} className={TOUCH_TALL}>
                    {t('Cancel')}
                  </Button>
                  <Button
                    type="submit"
                    loading={busy}
                    shortcut="submit"
                    // Not natively disabled: it keeps focus, and its reason (beside it) is read out when it is focused.
                    aria-disabled={!!blocker || undefined}
                    aria-describedby={blocker ? `${id}-reason` : undefined}
                    className={TOUCH_TALL}
                    data-give-send
                  >
                    {sendLabel}
                  </Button>
                </div>
              </div>
            </form>
          )}
        </div>
      </div>
    </ModalPortal>
  );
}

function ResultList({ results, names }: { results: ApiGiveResult[]; names: Map<string, string> }) {
  return (
    <ul className="mt-1 flex flex-col gap-1" data-give-results>
      {results.map((r) => (
        <li key={r.recipientId} className="flex items-start gap-2" data-give-result={r.recipientId} data-ok={r.ok}>
          <span aria-hidden="true" className={`mt-0.5 grid h-4 w-4 flex-none place-items-center rounded-full text-[10px] font-bold text-white ${r.ok ? 'bg-success' : 'bg-danger'}`}>
            {r.ok ? '✓' : '!'}
          </span>
          <span className="min-w-0">
            <WithName text={r.ok ? t('{name}: sent.', { name: NAME_SPOT }) : t('{name}: not sent. {reason}', { name: NAME_SPOT, reason: r.error ?? '' })} name={names.get(r.recipientId) ?? r.name ?? t('Someone')} className="font-semibold" />
          </span>
        </li>
      ))}
    </ul>
  );
}

/** After a send: who got it and, for anyone it couldn't reach, why — and what is left this week. */
function SentResult({ out, names, content, onClose }: { out: ApiGiveMany; names: Map<string, string>; content: AppreciationContent; onClose: () => void }) {
  const all = out.sent === out.results.length;
  const only = out.results.length === 1 ? out.results[0] : null;
  return (
    <div className="flex flex-col items-center gap-3 px-5 py-8 text-center" role="status" data-give-sent>
      <span className="ap-band grid h-14 w-14 place-items-center rounded-2xl" style={themeStyle(content.theme)}>
        <AppreciationIconSvg icon={content.icon} size={28} />
      </span>
      <p className="font-display text-base font-semibold text-ink">
        {only ? (
          <WithName text={t('Sent to {name}', { name: NAME_SPOT })} name={names.get(only.recipientId) ?? only.name ?? t('your colleague')} />
        ) : all ? (
          t('Sent to {colleagues}', { colleagues: colleaguesWord(out.sent) })
        ) : (
          t('Sent to {count} of {colleagues}', { count: out.sent, colleagues: colleaguesWord(out.results.length) })
        )}
      </p>
      {out.results.length > 1 ? (
        <div className={`w-full max-w-md rounded-lg px-3 py-2 text-start text-sm ${all ? 'bg-ground text-ink' : 'bg-warning-soft text-ink'}`}>
          <ResultList results={out.results} names={names} />
        </div>
      ) : null}
      <p className="text-sm text-ink-2">{out.leftThisWeek === 0 ? t('That was your last one for this week.') : t('You can send {left} more this week.', { left: out.leftThisWeek })}</p>
      <Button type="button" className={`mt-2 ${TOUCH_TALL}`} onClick={onClose}>
        {t('Done', undefined, 'button')}
      </Button>
    </div>
  );
}
