import { useEffect, useId, useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { appreciationsApi, type ApiColleague } from '../../api/appreciations';
import { useDialog } from '../../hooks/useDialog';
import { ModalPortal } from '../ui/ModalPortal';
import { Avatar } from '../ui/Avatar';
import { Button } from '../ui/Button';
import { LoadError } from '../ui/LoadError';
import { FieldLabel, fieldClass } from '../ui/Field';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { AppreciationIconSvg } from './AppreciationArt';
import { dayWords, fillPlaceholders, themeStyle, type AppreciationIcon, type AppreciationTheme } from '../../lib/appreciation';
import { TOUCH_TALL } from '../../lib/touch';
import { ownName } from '../../lib/own-user';
import { useAuthStore } from '../../stores/auth-store';

const api = appreciationsApi(apiClient);

/** The most an own message may hold (the server's PEER_LIMITS.message). */
export const PEER_MESSAGE_LIMIT = 500;
/** The look of an own message (the server's PEER_DEFAULT_LOOK). */
const OWN_LOOK: { title: string; theme: AppreciationTheme; icon: AppreciationIcon } = { title: 'Thank you', theme: 'ocean', icon: 'heart' };
const OWN = '';

export const GIVE_KEYS = {
  status: ['appreciations', 'give', 'status'] as const,
  colleagues: (search: string) => ['appreciations', 'give', 'colleagues', search] as const,
  templates: ['appreciations', 'give', 'templates'] as const,
};

const problemOf = (e: unknown) => (e instanceof Error && e.message ? e.message : 'Something went wrong. Please try again.');

/** The search, a moment after the last key (one request, not one per letter). */
function useSettled(v: string, ms = 250): string {
  const [settled, setSettled] = useState(v);
  useEffect(() => {
    const t = setTimeout(() => setSettled(v), ms);
    return () => clearTimeout(t);
  }, [v, ms]);
  return settled;
}

/**
 * Colleague appreciations (owner, 15 Dec 2026): "Give an appreciation" — any staff member thanks a colleague in a
 * company they share. Pick the colleague, then a template or a short own message; it reaches them straight away (their
 * bell, their special day, My appreciations). At most 5 a week and one to the same colleague a day: the window says how
 * many are left, and greys out colleagues already thanked today. A bottom sheet on a phone (dialog-size 'form').
 */
export function GiveAppreciationDialog({ initialColleagueId = null, onClose }: { initialColleagueId?: string | null; onClose: () => void }) {
  const id = useId();
  const qc = useQueryClient();
  const me = useAuthStore((s) => s.user);
  const [search, setSearch] = useState('');
  const settled = useSettled(search);
  const [colleagueId, setColleagueId] = useState<string | null>(initialColleagueId);
  const [picked, setPicked] = useState<ApiColleague | null>(null);
  const [templateId, setTemplateId] = useState<string>(OWN);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState<{ name: string; left: number } | null>(null);

  const status = useQuery({ queryKey: GIVE_KEYS.status, queryFn: () => api.giveStatus() });
  const people = useQuery({ queryKey: GIVE_KEYS.colleagues(settled), queryFn: () => api.colleagues(settled), placeholderData: keepPreviousData });
  const templates = useQuery({ queryKey: GIVE_KEYS.templates, queryFn: () => api.giveTemplates() });

  // The colleague chosen stays shown even when a new search leaves them out of the list.
  const colleague = useMemo(() => people.data?.find((p) => p.id === colleagueId) ?? (picked?.id === colleagueId ? picked : null), [people.data, colleagueId, picked]);
  const template = templates.data?.find((t) => t.id === templateId) ?? null;
  const thanked = new Set(status.data?.thankedToday ?? []);
  const atLimit = status.data ? status.data.leftThisWeek === 0 : false;
  const own = templateId === OWN;
  const trimmed = message.trim();
  const ready = !!colleague && !thanked.has(colleague.id) && !atLimit && (own ? trimmed.length > 0 : !!template);

  const give = useMutation({
    mutationFn: () => api.give({ recipientId: colleagueId!, templateId: own ? null : templateId, message: own ? trimmed : null }),
    onSuccess: (r) => {
      setSent({ name: colleague?.name ?? 'your colleague', left: r.leftThisWeek });
      void qc.invalidateQueries({ queryKey: ['appreciations'] });
    },
    onError: (e) => {
      setProblem(problemOf(e));
      void qc.invalidateQueries({ queryKey: GIVE_KEYS.status });
    },
  });
  const busy = give.isPending;
  const ref = useDialog<HTMLDivElement>(busy ? () => {} : onClose);

  const today = new Date().toISOString().slice(0, 10);
  const preview = own
    ? { title: OWN_LOOK.title, message: trimmed || 'Your message appears here.', theme: OWN_LOOK.theme, icon: OWN_LOOK.icon }
    : template
      ? { title: template.title, message: fillPlaceholders(template.message, { name: colleague?.name ?? 'your colleague', company: 'your company', day: today }), theme: template.theme, icon: template.icon }
      : null;

  return (
    <ModalPortal>
      <div className={dialogLayer('form')} data-give-appreciation>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={busy ? undefined : onClose} aria-hidden="true" />
        <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`} className={`card relative flex flex-col ${dialogPanel('form')} animate-scale-in`}>
          <div className="border-b border-line px-5 pb-3 pt-4">
            <h2 id={`${id}-title`} className="font-display text-lg font-semibold text-ink">
              Give an appreciation
            </h2>
            <p className="mt-0.5 text-sm text-ink-2">Thank a colleague. They see it straight away, from you.</p>
          </div>

          {sent ? (
            <div className="flex flex-col items-center gap-3 px-5 py-8 text-center" role="status" data-give-sent>
              <span className="ap-band grid h-14 w-14 place-items-center rounded-2xl" style={themeStyle(preview?.theme ?? OWN_LOOK.theme)}>
                <AppreciationIconSvg icon={preview?.icon ?? OWN_LOOK.icon} size={28} />
              </span>
              <p className="font-display text-base font-semibold text-ink">
                Sent to <bdi>{sent.name}</bdi>
              </p>
              <p className="text-sm text-ink-2">
                {sent.left === 0 ? 'That was your last one for this week.' : `You can send ${sent.left} more this week.`}
              </p>
              <Button className={`mt-2 ${TOUCH_TALL}`} onClick={onClose}>
                Done
              </Button>
            </div>
          ) : (
            <>
              <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-4">
                {status.data ? (
                  <p className={`rounded-lg px-3 py-2 text-sm ${atLimit ? 'bg-warning-soft text-ink' : 'bg-ground text-ink-2'}`} data-give-left>
                    {atLimit
                      ? `You’ve sent ${status.data.perWeek} appreciations in the last 7 days, the most for a week.${status.data.nextFreeDay ? ` You can send another on ${dayWords(status.data.nextFreeDay)}.` : ''}`
                      : `You can send ${status.data.leftThisWeek} more this week (up to ${status.data.perWeek} in 7 days, one a day to the same colleague).`}
                  </p>
                ) : null}

                <fieldset className="flex flex-col gap-2">
                  <legend className="mb-1 text-sm font-semibold text-ink">Colleague</legend>
                  <label htmlFor={`${id}-search`} className="sr-only">
                    Search colleagues
                  </label>
                  <input id={`${id}-search`} type="search" className={fieldClass(false)} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search by name" autoComplete="off" />
                  {people.isError ? (
                    <LoadError what="your colleagues" onRetry={() => void people.refetch()} />
                  ) : !people.data ? (
                    <div role="status" aria-label="Loading your colleagues" className="skeleton h-32 rounded-xl" />
                  ) : people.data.length === 0 && !colleague ? (
                    <p className="rounded-lg border border-line px-3 py-3 text-sm text-ink-2">{settled ? 'No colleague matches that name.' : 'No colleagues share a company with you yet.'}</p>
                  ) : (
                    <div className="max-h-56 overflow-y-auto rounded-xl border border-line" data-give-colleagues>
                      {[...(colleague && !people.data.some((p) => p.id === colleague.id) ? [colleague] : []), ...people.data].map((p) => {
                        const done = thanked.has(p.id);
                        return (
                          <label
                            key={p.id}
                            data-colleague={p.id}
                            className={`flex min-h-11 items-center gap-3 border-b border-line px-3 py-2 text-sm last:border-b-0 has-[:focus-visible]:bg-ground ${done ? 'cursor-not-allowed opacity-60' : 'cursor-pointer hover:bg-ground'} ${colleagueId === p.id ? 'bg-brand/5' : ''}`}
                          >
                            <input
                              type="radio"
                              name={`${id}-colleague`}
                              value={p.id}
                              checked={colleagueId === p.id}
                              disabled={done || busy}
                              onChange={() => {
                                setColleagueId(p.id);
                                setPicked(p);
                                setProblem(null);
                              }}
                              className="h-4 w-4 flex-none accent-[rgb(var(--c-brand))]"
                            />
                            <Avatar name={p.name} src={p.avatarUrl} decorative />
                            <span className="min-w-0 flex-1">
                              <bdi className="block truncate text-ink">{p.name}</bdi>
                              {p.jobTitle ? <bdi className="block truncate text-xs text-ink-2">{p.jobTitle}</bdi> : null}
                            </span>
                            {done ? <span className="flex-none rounded-full bg-ground px-2 py-0.5 text-xs font-semibold text-ink-2">Thanked today</span> : null}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </fieldset>

                <div className="flex flex-col gap-1">
                  <FieldLabel htmlFor={`${id}-template`}>Message</FieldLabel>
                  <select id={`${id}-template`} className={fieldClass(false)} value={templateId} disabled={busy} onChange={(e) => setTemplateId(e.target.value)}>
                    <option value={OWN}>Write my own message</option>
                    {(templates.data ?? []).map((t) => (
                      <option key={t.id} value={t.id}>
                        Template: {t.name}
                      </option>
                    ))}
                  </select>
                </div>
                {own ? (
                  <div className="flex flex-col gap-1">
                    <FieldLabel htmlFor={`${id}-message`} required>
                      Your message
                    </FieldLabel>
                    <textarea
                      id={`${id}-message`}
                      rows={4}
                      dir="auto"
                      maxLength={PEER_MESSAGE_LIMIT}
                      aria-describedby={`${id}-count`}
                      className={fieldClass(false, 'resize-y')}
                      value={message}
                      disabled={busy}
                      placeholder="Thank you for helping me finish the site report on time!"
                      onChange={(e) => setMessage(e.target.value)}
                    />
                    <p id={`${id}-count`} className="text-end text-xs text-ink-2">
                      {message.length} of {PEER_MESSAGE_LIMIT}
                    </p>
                  </div>
                ) : null}

                {preview ? (
                  <div className="flex gap-3 rounded-xl border border-line p-3" data-give-preview aria-label="Preview">
                    <span className="ap-band grid h-10 w-10 flex-none place-items-center rounded-xl" style={themeStyle(preview.theme)}>
                      <AppreciationIconSvg icon={preview.icon} size={20} />
                    </span>
                    <div className="min-w-0">
                      <p dir="auto" className="font-semibold text-ink">{preview.title}</p>
                      <p dir="auto" className="mt-0.5 whitespace-pre-line break-words text-sm text-ink">{preview.message}</p>
                      <p className="mt-1 text-xs text-ink-2">
                        From <bdi className="font-medium text-ink">{ownName(me) || 'you'}</bdi>
                      </p>
                    </div>
                  </div>
                ) : null}

                {problem ? (
                  <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">
                    {problem}
                  </p>
                ) : null}
              </div>
              <div className="flex flex-col-reverse gap-2 border-t border-line px-5 py-3 sm:flex-row sm:justify-end">
                <Button variant="secondary" onClick={onClose} disabled={busy} className={TOUCH_TALL}>
                  Cancel
                </Button>
                <Button
                  loading={busy}
                  disabled={!ready}
                  className={TOUCH_TALL}
                  onClick={() => {
                    setProblem(null);
                    give.mutate();
                  }}
                >
                  Send appreciation
                </Button>
              </div>
            </>
          )}
        </div>
      </div>
    </ModalPortal>
  );
}
