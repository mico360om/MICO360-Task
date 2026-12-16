import type { RecurrenceRule } from '../api/tasks';
import { upcomingDates, weekdayName, weekOfMonthLabel, WEEK_OF_MONTH, WEEKDAY_NAMES } from '../lib/recurrence-summary';
import { formatDueDay } from '../lib/i18n/day-words-l10n';
import { Icon } from './meeting/kit';
import { currentLang, msg, t } from '../lib/i18n';

export interface RecurrenceEditorProps {
  value: RecurrenceRule | null;
  onChange: (rule: RecurrenceRule | null) => void;
  /** The task's due date ('YYYY-MM-DD' or ISO): previews the next dates and suggests "the 2nd Tuesday". */
  dueDate?: string | null;
  /** Inside a labelled row (the task's details): the choice fills the row; its own label is for screen readers only. */
  compact?: boolean;
  /** The form around it picks the frequency (see withFrequency): show only the schedule options. */
  hideFrequency?: boolean;
  /**
   * A meeting series: every meeting is created ahead, so there's no "next copy" choice or pause.
   * A scheduled inspection ('check'): every check is made on its day, so neither is there either.
   */
  kind?: 'task' | 'meeting' | 'check';
  /** 'ends': only how the repeat ends (and the next dates) — a preset chose the rest. */
  only?: 'ends';
}

const FREQS: RecurrenceRule['freq'][] = ['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'];
const FREQ_LABEL: Record<RecurrenceRule['freq'], string> = {
  DAILY: msg('Daily'),
  WEEKLY: msg('Weekly'),
  MONTHLY: msg('Monthly'),
  QUARTERLY: msg('Quarterly'),
  YEARLY: msg('Yearly'),
};
const UNIT: Record<RecurrenceRule['freq'], string> = {
  DAILY: msg('day(s)'),
  WEEKLY: msg('week(s)'),
  MONTHLY: msg('month(s)'),
  QUARTERLY: msg('quarter(s)'),
  YEARLY: msg('year(s)'),
};
const WEEK_DAYS = [0, 1, 2, 3, 4, 5, 6];
const control = 'h-10 rounded-lg border border-line bg-surface px-2.5 text-sm text-ink outline-none transition-colors focus:border-brand focus:ring-2 focus:ring-brand/20 sm:h-9 touch-wide:h-11';

export const REPEAT_FREQUENCIES = FREQS;
/** English labels (msg-marked): show them through t(). */
export const REPEAT_LABEL = FREQ_LABEL;

/**
 * The rule after choosing a frequency ('NONE' = no repeat): keeps how the series ends and when copies
 * are made, and drops the old frequency's day choices.
 */
export function withFrequency(rule: RecurrenceRule | null, freq: string): RecurrenceRule | null {
  if (freq === 'NONE' || !freq) return null;
  const next: RecurrenceRule = { freq: freq as RecurrenceRule['freq'], interval: rule?.interval ?? 1 };
  if (rule?.count != null) next.count = rule.count;
  if (rule?.until != null) next.until = rule.until;
  if (rule?.createNext) next.createNext = rule.createNext;
  if (rule?.paused) next.paused = rule.paused;
  return next;
}

/** The weekday (0 = Sunday) of a 'YYYY-MM-DD' day, or null. */
function weekdayOf(dueKey: string): number | null {
  const d = new Date(`${dueKey}T00:00:00.000Z`);
  return dueKey && !Number.isNaN(d.getTime()) ? d.getUTCDay() : null;
}

/** A rule without the given keys (undefined keys vanish when the rule is sent as JSON anyway). */
function without(rule: RecurrenceRule, ...keys: (keyof RecurrenceRule)[]): RecurrenceRule {
  const copy = { ...rule };
  for (const k of keys) delete copy[k];
  return copy;
}

/** "The 2nd Tuesday" for a due date: its weekday, and which one of the month it is (5th → last). */
function nthWeekdayOf(dueKey: string): NonNullable<RecurrenceRule['nthWeekday']> {
  const d = new Date(`${dueKey}T00:00:00.000Z`);
  if (Number.isNaN(d.getTime())) return { week: 1, day: 1 };
  const week = Math.ceil(d.getUTCDate() / 7);
  return { week: week >= 5 ? -1 : (week as 1 | 2 | 3 | 4), day: d.getUTCDay() };
}

export function RecurrenceEditor({ value, onChange, dueDate, compact = false, hideFrequency = false, kind = 'task', only }: RecurrenceEditorProps) {
  const meeting = kind === 'meeting';
  /** No "next copy" choice and no pause: a meeting series and a scheduled check. */
  const fixedCopies = kind !== 'task';
  const endsOnly = only === 'ends';
  const counted = meeting ? t('meeting(s)') : kind === 'check' ? t('check(s)') : t('occurrence(s)');
  const rule = value;
  const dueKey = dueDate ? dueDate.slice(0, 10) : '';

  function setFreq(freq: string) {
    onChange(withFrequency(rule, freq));
  }

  function setInterval(n: number) {
    if (!rule) return;
    onChange({ ...rule, interval: Number.isFinite(n) && n >= 1 ? n : 1 });
  }

  // A weekly rule without chosen days repeats on the due date's weekday — shown as chosen.
  const dueWeekday = weekdayOf(dueKey);
  const weekdays = rule?.weekdays?.length ? rule.weekdays : dueWeekday !== null ? [dueWeekday] : [];
  function toggleWeekday(day: number) {
    if (!rule) return;
    const current = new Set(weekdays);
    if (current.has(day)) current.delete(day);
    else current.add(day);
    onChange({ ...rule, weekdays: [...current].sort((a, b) => a - b) });
  }

  function setDayOfMonth(n: number) {
    if (!rule) return;
    onChange({ ...rule, dayOfMonth: Number.isFinite(n) ? Math.min(31, Math.max(1, n)) : undefined });
  }

  const monthlyMode: 'DATE' | 'WEEKDAY' = rule?.nthWeekday ? 'WEEKDAY' : 'DATE';
  function setMonthlyMode(mode: 'DATE' | 'WEEKDAY') {
    if (!rule) return;
    if (mode === 'DATE') onChange(without(rule, 'nthWeekday'));
    else onChange({ ...without(rule, 'dayOfMonth', 'anchorDay'), nthWeekday: rule.nthWeekday ?? nthWeekdayOf(dueKey) });
  }
  function setNth(patch: Partial<NonNullable<RecurrenceRule['nthWeekday']>>) {
    if (!rule?.nthWeekday) return;
    onChange({ ...rule, nthWeekday: { ...rule.nthWeekday, ...patch } });
  }

  function setCreateNext(mode: string) {
    if (!rule) return;
    onChange(mode === 'ON_SCHEDULE' ? { ...rule, createNext: 'ON_SCHEDULE' } : without(rule, 'createNext'));
  }

  const ends: 'NEVER' | 'COUNT' | 'UNTIL' = rule?.count != null ? 'COUNT' : rule?.until != null ? 'UNTIL' : 'NEVER';
  function setEnds(mode: 'NEVER' | 'COUNT' | 'UNTIL') {
    if (!rule) return;
    if (mode === 'NEVER') onChange({ ...rule, count: null, until: null });
    else if (mode === 'COUNT') onChange({ ...rule, count: rule.count ?? 10, until: null });
    else onChange({ ...rule, until: rule.until ?? new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10), count: null });
  }
  function setCount(n: number) {
    if (!rule) return;
    onChange({ ...rule, count: Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1, until: null });
  }
  function setUntil(dateStr: string) {
    if (!rule) return;
    onChange({ ...rule, until: dateStr || null, count: null });
  }
  function togglePause() {
    if (!rule) return;
    onChange({ ...rule, paused: !rule.paused });
  }

  const preview = rule && !rule.paused && dueKey ? upcomingDates(dueKey, rule) : [];
  const monthBased = rule?.freq === 'MONTHLY' || rule?.freq === 'QUARTERLY';

  return (
    <div className="flex flex-col gap-2.5 text-sm">
      {hideFrequency || endsOnly ? null : <label className="flex items-center gap-2">
        <span className={compact ? 'sr-only' : 'text-ink-2'}>{t('Repeat')}</span>
        <select aria-label={t('Repeat')} value={rule?.freq ?? 'NONE'} onChange={(e) => setFreq(e.target.value)} className={compact ? 'h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink outline-none transition-colors hover:border-ink-3 focus:border-brand focus:ring-2 focus:ring-brand/20 sm:h-9 touch-wide:h-11' : control}>
          <option value="NONE">{t('Does not repeat')}</option>
          {FREQS.map((f) => (
            <option key={f} value={f}>{t(FREQ_LABEL[f])}</option>
          ))}
        </select>
      </label>}

      {rule && !endsOnly ? (
        // In a narrow column (the task panel) the words stay whole and the box keeps room for its
        // number and arrows: the unit moves under it instead of the label breaking in two.
        <label className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="whitespace-nowrap text-ink-2">{t('Repeat every')}</span>
          <input
            type="number"
            min={1}
            aria-label={t('Repeat every')}
            value={rule.interval}
            onChange={(e) => setInterval(Number(e.target.value))}
            className={`w-[4.5rem] flex-none ${control}`}
          />
          <span className="whitespace-nowrap text-ink-2">{t(UNIT[rule.freq])}</span>
        </label>
      ) : null}

      {rule?.freq === 'WEEKLY' && !endsOnly ? (
        <div className="flex flex-wrap gap-1.5">
          {WEEK_DAYS.map((day) => {
            const name = weekdayName(day, 'short');
            const on = weekdays.includes(day);
            return (
              <button
                key={day}
                type="button"
                aria-label={name}
                aria-pressed={on}
                onClick={() => toggleWeekday(day)}
                className={`h-9 min-w-[2.75rem] rounded-lg border px-2 text-xs font-semibold transition-colors touch-wide:h-11 ${on ? 'border-brand bg-brand/10 text-brand' : 'border-line text-ink-2 hover:border-ink-3'}`}
              >
                {name}
              </button>
            );
          })}
        </div>
      ) : null}

      {rule && monthBased && !endsOnly ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink-2">{t('On', undefined, 'repeat')}</span>
          <select
            aria-label={rule.freq === 'MONTHLY' ? t('Monthly on') : t('Quarterly on')}
            value={monthlyMode}
            onChange={(e) => setMonthlyMode(e.target.value as 'DATE' | 'WEEKDAY')}
            className={control}
          >
            <option value="DATE">{t('a day of the month')}</option>
            <option value="WEEKDAY">{t('a weekday of the month')}</option>
          </select>
          {monthlyMode === 'DATE' ? (
            <input
              type="number"
              min={1}
              max={31}
              aria-label={t('Day of month')}
              placeholder={meeting ? t('its day') : t('due day')}
              title={t('31 means the last day of every month')}
              value={rule.dayOfMonth ?? ''}
              onChange={(e) => setDayOfMonth(Number(e.target.value))}
              className={`w-20 ${control}`}
            />
          ) : (
            <span className="flex flex-wrap items-center gap-2">
              {currentLang() === 'en' ? <span className="text-ink-2">{t('the', undefined, 'nth weekday')}</span> : null}
              <select aria-label={t('Week of the month')} value={String(rule.nthWeekday?.week ?? 1)} onChange={(e) => setNth({ week: Number(e.target.value) as 1 | 2 | 3 | 4 | -1 })} className={control}>
                {WEEK_OF_MONTH.map((w) => (
                  <option key={w.week} value={String(w.week)}>{weekOfMonthLabel(w.week)}</option>
                ))}
              </select>
              {/* Arabic says the weekday first (الثلاثاء الثاني). */}
              <select aria-label={t('Weekday')} value={String(rule.nthWeekday?.day ?? 1)} onChange={(e) => setNth({ day: Number(e.target.value) })} className={`${control} ${currentLang() === 'ar' ? '-order-1' : ''}`}>
                {WEEKDAY_NAMES.map((_name, day) => (
                  <option key={day} value={String(day)}>{weekdayName(day)}</option>
                ))}
              </select>
            </span>
          )}
        </div>
      ) : null}

      {rule ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink-2">{t('Ends')}</span>
          <select aria-label={meeting ? t('Repeat ends') : t('Ends')} value={ends} onChange={(e) => setEnds(e.target.value as 'NEVER' | 'COUNT' | 'UNTIL')} className={control}>
            <option value="NEVER">{t('Never')}</option>
            <option value="COUNT">{t('After…')}</option>
            <option value="UNTIL">{t('On date…')}</option>
          </select>
          {ends === 'COUNT' ? (
            <>
              <input
                type="number"
                min={1}
                aria-label={t('Number of occurrences')}
                value={rule.count ?? 1}
                onChange={(e) => setCount(Number(e.target.value))}
                className={`w-16 ${control}`}
              />
              <span className="text-ink-2">{counted}</span>
            </>
          ) : null}
          {ends === 'UNTIL' ? (
            <input
              type="date"
              aria-label={t('End date')}
              value={rule.until ? rule.until.slice(0, 10) : ''}
              onChange={(e) => setUntil(e.target.value)}
              className={control}
            />
          ) : null}
        </div>
      ) : null}

      {rule && kind === 'check' ? <p className="text-xs text-ink-2">{t('Each check is made on its date, done or not.')}</p> : null}

      {rule && !fixedCopies ? (
        <label className="flex flex-wrap items-center gap-2">
          <span className="text-ink-2">{t('Create the next copy')}</span>
          <select aria-label={t('Create the next copy')} value={rule.createNext ?? 'ON_COMPLETE'} onChange={(e) => setCreateNext(e.target.value)} className={control}>
            <option value="ON_COMPLETE">{t('when this one is done')}</option>
            <option value="ON_SCHEDULE">{t('on each date, even if not done')}</option>
          </select>
        </label>
      ) : null}

      {preview.length > 0 ? (
        <p className="text-xs text-ink-3">
          {t('Next: {dates}', { dates: preview.map((d) => formatDueDay(d, 'UTC', { weekday: 'short', month: 'short', day: 'numeric' })).join(' · ') })}
        </p>
      ) : null}

      {rule && !fixedCopies ? (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={togglePause}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors ${
              rule.paused ? 'border-brand bg-brand/10 text-brand' : 'border-line text-ink-2 hover:bg-ground'
            }`}
          >
            {rule.paused ? <><span className="me-1 inline-flex align-[-1px]">{Icon.play}</span>{t('Resume series')}</> : <><span className="me-1 inline-flex align-[-1px]">{Icon.pause}</span>{t('Pause series')}</>}
          </button>
          {rule.paused ? <span className="text-xs text-ink-3">{t('Paused — no new tasks will be created.')}</span> : null}
        </div>
      ) : null}
    </div>
  );
}
