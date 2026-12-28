import { useEffect, useState, type ReactNode } from 'react';
import { ApiError } from '../../../lib/api-client';
import { dayKeyIn } from '../../../lib/day-words';
import { TOUCH_SQUARE } from '../../../lib/touch';
import { Badge, type BadgeTone } from '../../ui/Badge';
import type { Audience, CertificateStatus, CourseStatus, Difficulty, LessonKind, QuestionKind, RoleKey, TargetKind } from '../../../api/training';
import { tc } from './manage-queries';
import { msg, plural, t } from '../../../lib/i18n';
import { minutesText as learnerMinutes, shortDay } from '../training-words';

// ── Words ────────────────────────────────────────────────────────────────────────────────────────────

/**
 * A word map read in the language in force (Arabic version, Dec 2026): each value is the English (the catalog's key,
 * marked with msg()) and every read gives it through t() — `DIFFICULTY_LABELS.BEGINNER` is "Beginner" or "مبتدئ".
 */
export function wordMap<K extends string>(english: Record<K, string>): Readonly<Record<K, string>> {
  const out = {} as Record<K, string>;
  for (const k of Object.keys(english) as K[]) Object.defineProperty(out, k, { enumerable: true, get: () => t(english[k]) });
  return out;
}

export const DIFFICULTY_LABELS = wordMap<Difficulty>({ BEGINNER: msg('Beginner'), INTERMEDIATE: msg('Intermediate'), ADVANCED: msg('Advanced') });
export const AUDIENCE_LABELS = wordMap<Audience>({ STAFF: msg('Staff'), CLIENTS: msg('Clients') });
export const COURSE_STATUS_LABELS = wordMap<CourseStatus>({ DRAFT: msg('Draft'), PUBLISHED: msg('Published'), ARCHIVED: msg('Archived') });
export const LESSON_KIND_LABELS = wordMap<LessonKind>({ VIDEO: msg('Video'), GUIDE: msg('Step-by-step guide'), DOCUMENT: msg('Document'), QUIZ: msg('Quiz') });
export const QUESTION_KIND_LABELS = wordMap<QuestionKind>({ SINGLE: msg('Single choice'), MULTIPLE: msg('Multiple choice'), TRUE_FALSE: msg('True or false'), ORDER: msg('Put in order') });
export const ROLE_LABELS = wordMap<RoleKey>({
  admins: msg('Administrators'),
  employees: msg('Employees'),
  'project-runners': msg('People who run a project'),
  'training-managers': msg('Training managers'),
  managers: msg('Managers'),
  'appreciation-managers': msg('Appreciation managers'),
  'monthly-report-people': msg('People in monthly reports'),
});
export const TARGET_KIND_LABELS = wordMap<TargetKind | 'PEOPLE'>({ USER: msg('Person'), GROUP: msg('Group'), DEPARTMENT: msg('Department'), COMPANY: msg('Company'), PROJECT: msg('Project'), PEOPLE: msg('People') });
export const CERTIFICATE_STATUS_LABELS = wordMap<CertificateStatus>({ VALID: msg('Valid'), EXPIRED: msg('Expired'), REVOKED: msg('Revoked') });

/** "1 person", "3 people" (Arabic: its six forms). */
export const peopleCount = (n: number): string => plural(n, { one: '{count} person', other: '{count} people' });
/** "1 day", "3 days". */
export const daysCount = (n: number): string => plural(n, { one: '{count} day', other: '{count} days' });
/** "1 lesson", "3 lessons". */
export const lessonsCount = (n: number): string => plural(n, { one: '{count} lesson', other: '{count} lessons' });
/** "1 module", "3 modules". */
export const modulesCount = (n: number): string => plural(n, { one: '{count} module', other: '{count} modules' });

/** "45 min", "1 h 30 min" ("0 min" for none). */
export function minutesText(m: number): string {
  return learnerMinutes(m) || t('{m} min', { m: 0 });
}

/** A percentage, or "—" when there is none. */
export const pct = (n: number | null | undefined): string => (n === null || n === undefined ? '—' : `${Math.round(n)}%`);

/** 'YYYY-MM-DD' of today (the device's day). */
export const todayKey = (): string => dayKeyIn(new Date());

/** A day ('YYYY-MM-DD…') as "3 Nov" in this year, else "3 Nov 2026" (Arabic: "3 نوفمبر"). */
export function dayWords(key: string | null | undefined): string {
  if (!key) return '';
  return shortDay(key.slice(0, 10), new Date(`${todayKey()}T12:00:00`));
}

/** An instant's day (in the site's time zone) as "3 Nov" in this year, else "3 Nov 2026". */
export function instantWords(at: string | null | undefined, timeZone?: string): string {
  if (!at) return '';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  return dayWords(dayKeyIn(d, timeZone));
}

/** "2.4 MB", "820 KB". */
export function sizeText(bytes: number): string {
  if (bytes >= 1024 * 1024) return t('{n} MB', { n: (bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '') });
  if (bytes >= 1024) return t('{n} KB', { n: Math.round(bytes / 1024) });
  return plural(bytes, { one: '{count} byte', other: '{count} bytes' });
}

/**
 * The server's own words for a refused request (a field's message for a failed check), else `fallback`.
 * Never "Request failed (500)".
 */
export function problemText(err: unknown, fallback = t('Please try again.')): string {
  if (err instanceof ApiError) {
    const details = err.details as { fieldErrors?: Record<string, string[] | undefined>; formErrors?: string[] } | undefined;
    const fieldMessage = details?.fieldErrors ? Object.values(details.fieldErrors).find((m) => m?.length)?.[0] : undefined;
    if (err.code === 'VALIDATION' && /^Invalid input\.?$/.test(err.message)) return fieldMessage ?? details?.formErrors?.[0] ?? fallback;
    if (err.message && !/^Request failed/.test(err.message)) return err.message;
    if (err.status === 403) return t('You don’t have permission to do that.');
    return fallback;
  }
  if (err instanceof TypeError) return t('The server couldn’t be reached. Check your connection and try again.');
  return fallback;
}

export const errorCode = (err: unknown): string | null => (err instanceof ApiError ? err.code : null);

// ── Chips ────────────────────────────────────────────────────────────────────────────────────────────

const STATUS_TONE: Record<CourseStatus, BadgeTone> = { DRAFT: 'neutral', PUBLISHED: 'success', ARCHIVED: 'warning' };
export function CourseStatusChip({ status }: { status: CourseStatus }) {
  return <Badge tone={STATUS_TONE[status]} dot>{COURSE_STATUS_LABELS[status]}</Badge>;
}

const CERT_TONE: Record<CertificateStatus, BadgeTone> = { VALID: 'success', EXPIRED: 'warning', REVOKED: 'danger' };
export function CertificateStatusChip({ status }: { status: CertificateStatus }) {
  return <Badge tone={CERT_TONE[status]} dot>{CERTIFICATE_STATUS_LABELS[status]}</Badge>;
}

// ── Pieces ───────────────────────────────────────────────────────────────────────────────────────────

/** A banner under a form or a list: something went wrong (role alert) or went well (role status). */
export function Notice({ tone = 'error', children }: { tone?: 'error' | 'ok' | 'info'; children: ReactNode }) {
  if (tone === 'error') return <p role="alert" className="rounded-lg bg-danger-soft px-3 py-2 text-sm text-danger">{children}</p>;
  return <p role="status" className={`rounded-lg px-3 py-2 text-sm ${tone === 'ok' ? 'bg-success-soft text-success' : 'bg-info-soft text-info'}`}>{children}</p>;
}

/** A section card with its heading (h2) and, optionally, actions beside it. */
export function SectionCard({ id, title, actions, children, description }: { id: string; title: string; actions?: ReactNode; description?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="card card-pad min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={id} className="font-display text-base font-bold text-ink">{title}</h2>
        {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
      </div>
      {description ? <div className="mb-3 text-sm text-ink-2">{description}</div> : null}
      {children}
    </section>
  );
}

/** A small square icon button (44px on a touch screen) with its name as tooltip and accessible name. */
export function IconButton({ label, onClick, disabled, children, tone = 'plain', buttonRef }: { label: string; onClick: () => void; disabled?: boolean; children: ReactNode; tone?: 'plain' | 'danger'; buttonRef?: (el: HTMLButtonElement | null) => void }) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={`grid h-8 w-8 flex-none place-items-center rounded-lg transition-colors disabled:opacity-40 ${tone === 'danger' ? 'text-ink-2 hover:bg-danger-soft hover:text-danger' : 'text-ink-2 hover:bg-ground hover:text-ink'} ${TOUCH_SQUARE}`}
    >
      {children}
    </button>
  );
}

const ICON = { viewBox: '0 0 24 24', width: 16, height: 16, fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
export const Glyph = {
  up: <svg {...ICON}><path d="m18 15-6-6-6 6" /></svg>,
  down: <svg {...ICON}><path d="m6 9 6 6 6-6" /></svg>,
  trash: <svg {...ICON}><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6" /></svg>,
  plus: <svg {...ICON}><path d="M12 5v14M5 12h14" /></svg>,
  edit: <svg {...ICON}><path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></svg>,
  close: <svg {...ICON}><path d="M18 6 6 18M6 6l12 12" /></svg>,
  video: <svg {...ICON}><rect x="2" y="5" width="15" height="14" rx="2" /><path d="m17 10 5-3v10l-5-3" /></svg>,
  guide: <svg {...ICON}><path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" /></svg>,
  document: <svg {...ICON}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /></svg>,
  quiz: <svg {...ICON}><circle cx="12" cy="12" r="9" /><path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3M12 17h.01" /></svg>,
  download: <svg {...ICON}><path d="M12 3v12M7 10l5 5 5-5M5 21h14" /></svg>,
  star: <svg {...ICON} fill="currentColor" stroke="none"><path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z" /></svg>,
  starEmpty: <svg {...ICON}><path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z" /></svg>,
  back: <svg {...ICON}><path d="m15 18-6-6 6-6" /></svg>,
};
export const LESSON_GLYPH: Record<LessonKind, ReactNode> = { VIDEO: Glyph.video, GUIDE: Glyph.guide, DOCUMENT: Glyph.document, QUIZ: Glyph.quiz };

/** 1–5 stars, read as "4 of 5 stars". */
export function Stars({ value }: { value: number }) {
  const n = Math.max(0, Math.min(5, Math.round(value)));
  return (
    <span role="img" aria-label={t('{n} of 5 stars', { n })} className="inline-flex items-center gap-0.5 text-brand">
      {[1, 2, 3, 4, 5].map((i) => <span key={i}>{i <= n ? Glyph.star : Glyph.starEmpty}</span>)}
    </span>
  );
}

// ── Training files (private: fetched with the session, shown from an object URL) ────────────────────────

/** An object URL for a training file (a picture), revoked when it changes or the component goes. */
export function useTrainingFileUrl(fileId: string | null | undefined): { url: string | null; failed: boolean } {
  const [state, setState] = useState<{ id: string | null; url: string | null; failed: boolean }>({ id: null, url: null, failed: false });
  useEffect(() => {
    if (!fileId) return;
    let alive = true;
    let made: string | null = null;
    tc()
      .file(fileId)
      .then((blob) => {
        if (!alive) return;
        made = typeof URL.createObjectURL === 'function' ? URL.createObjectURL(blob) : null;
        setState({ id: fileId, url: made, failed: !made });
      })
      .catch(() => alive && setState({ id: fileId, url: null, failed: true }));
    return () => {
      alive = false;
      if (made && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(made);
    };
  }, [fileId]);
  return fileId && state.id === fileId ? { url: state.url, failed: state.failed } : { url: null, failed: false };
}

/** A training picture (a guide step's, a signature) with its alt text. */
export function TrainingPicture({ fileId, alt, className = '' }: { fileId: string; alt: string; className?: string }) {
  const { url, failed } = useTrainingFileUrl(fileId);
  if (failed) return <p className="rounded-lg bg-ground px-3 py-2 text-xs text-ink-2">{t('The picture couldn’t be shown.')}</p>;
  if (!url) return <div className={`skeleton rounded-lg ${className}`} aria-hidden="true" />;
  return <img src={url} alt={alt} className={`rounded-lg border border-line object-contain ${className}`} />;
}

/** A filter above a list: its small label over the control (never wrapped around it). */
export function FilterField({ label, htmlFor, className = '', children }: { label: string; htmlFor: string; className?: string; children: ReactNode }) {
  return (
    <div className={`flex flex-col gap-1 ${className}`}>
      <label htmlFor={htmlFor} className="text-xs font-medium text-ink-2">{label}</label>
      {children}
    </div>
  );
}

// The name columns of the report tables keep at least 10rem: their names wrap anywhere, so without a floor the number
// columns took the width and a name broke a letter or two a line (68px at 1024). The table scrolls in its region instead.
export const NAME_COL = 'min-w-[10rem]';

/** A table wider than the screen scrolls sideways: the region is focusable (keyboard users can scroll it). Its name differs from its section's (two regions of one name fail the unique-landmark rule).
 * `relative`: a hidden, absolutely placed header (sr-only, such as Quiz results' "Details") is clipped by the region too — without it, it widened the page. */
export function ScrollRegion({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="region" tabIndex={0} aria-label={label} className="relative -mx-1 table-scroll overflow-x-auto rounded-md px-1 outline-none focus-visible:ring-2 focus-visible:ring-brand/40">
      {children}
    </div>
  );
}
