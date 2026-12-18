import { createContext, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { RuleTrigger } from '../../api/automation-rules';
import { insertField, previewDays, previewMessage, SAMPLE, smsAsSent, type MessageKind, type SampleTask } from '../../lib/automation-rule-message';
import { noDaysWords, PLACEHOLDERS, type Placeholder } from '../../lib/automation-rule-placeholders';
import { msg, t } from '../../lib/i18n';
import { fieldClass } from '../ui/Field';

/**
 * Automatic rules → the message editor (owner, 17 Dec 2026): every text a rule sends or writes — a notice's message, a
 * comment, a follow-up task's title, an email's subject and message, a text message — gets an "Insert field" menu
 * ({task}, {project}, {days}, {rule}, put in at the cursor), a live preview filled the way the server fills it (a real
 * open task of the rule's projects when there is one, else sample values; "Without a due date" shows what a task
 * with none gets), and a character count against its limit.
 */

/** What the preview fills a message with: the rule's "When" (for {days}), a real task in scope, and its name. */
export interface MessagePreviewContext {
  trigger: RuleTrigger;
  sample: SampleTask | null;
  ruleName: string;
}
export const RuleMessageContext = createContext<MessagePreviewContext>({ trigger: { type: 'TASK_DONE' }, sample: null, ruleName: '' });

/** Each field in plain words (the Insert field menu). */
export const FIELD_WORDS: Record<Placeholder, string> = {
  task: msg('The task’s number and title'),
  project: msg('The project’s name'),
  days: msg('The days overdue or until the due date (for “No update” and “Waiting for approval”: the days waited)'),
  rule: msg('This rule’s name'),
};

const caption = 'font-medium text-ink';
/** The link the outbox adds to a text: about as long as the site's address and a task's id. */
const sampleLink = () => `${typeof window === 'undefined' ? 'https://task.example.com' : window.location.origin}/tasks/${'c'.repeat(25)}`;

export function MessageField({
  label,
  value,
  onChange,
  max,
  multiline = false,
  kind = 'notice',
  placeholder,
  whenEmpty,
  sliced = false,
  name,
  countText,
  countProps,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  /** The most characters it may have as typed. */
  max: number;
  multiline?: boolean;
  /** 'text': a text message ({task} as "#KEY title"; the count as sent). */
  kind?: MessageKind;
  placeholder?: string;
  /** What is used when it's left empty (shown in the preview), or nothing when it is required. */
  whenEmpty?: string;
  /** The filled text is cut at `max` (a title, a subject). */
  sliced?: boolean;
  /** For tests and the e2e script (data-rule-message). */
  name: string;
  /** The count line's own words (instead of “n of max characters”). */
  countText?: string;
  countProps?: Record<string, string>;
}) {
  const ctx = useContext(RuleMessageContext);
  const id = useId();
  const menuId = useId();
  const countId = useId();
  const previewId = useId();
  const box = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const [open, setOpen] = useState(false);
  const [noDue, setNoDue] = useState(false);
  const [full, setFull] = useState<Placeholder | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  // What to do once React has drawn a change (final test, 19 Dec 2026): the caret after an inserted field, the
  // menu's first field. Done in a layout effect — not a frame later, when it could undo the person's next move or,
  // under load, come before the new text was drawn (the caret then landed at the end).
  const caretAfter = useRef<{ value: string; caret: number } | null>(null);
  const focusFirst = useRef(false);
  useLayoutEffect(() => {
    const want = caretAfter.current;
    const el = box.current;
    if (want && el && el.value === want.value) {
      caretAfter.current = null;
      el.focus();
      el.setSelectionRange(want.caret, want.caret);
    }
    if (focusFirst.current && open) {
      focusFirst.current = false;
      items.current[0]?.focus();
    }
  });
  // Escape closes only the menu (the rule window listens for Escape on its own element, before React's handlers).
  useEffect(() => {
    const el = wrap.current;
    if (!open || !el) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
      trigger.current?.focus();
    };
    el.addEventListener('keydown', onKey);
    return () => el.removeEventListener('keydown', onKey);
  }, [open]);

  const insert = (f: Placeholder) => {
    const el = box.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = insertField(value, f, start, end, max);
    setOpen(false);
    if (!next) {
      setFull(f);
      el?.focus();
      return;
    }
    setFull(null);
    // Back to the box, the cursor just after the field (once React has drawn the new value: the layout effect).
    caretAfter.current = { value: next.value, caret: next.caret };
    onChange(next.value);
  };
  const openMenu = () => {
    focusFirst.current = true;
    setOpen(true);
  };
  const onMenuKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const i = items.current.findIndex((b) => b === document.activeElement);
    const go = (n: number) => {
      e.preventDefault();
      items.current[(n + PLACEHOLDERS.length) % PLACEHOLDERS.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(i + 1);
    else if (e.key === 'ArrowUp') go(i - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(PLACEHOLDERS.length - 1);
    else if (e.key === 'Tab') setOpen(false);
  };

  const usesDays = /\{days\}/i.test(value);
  const d = previewDays(ctx.trigger, ctx.sample, noDue);
  const s = ctx.sample ?? { key: SAMPLE.key, title: SAMPLE.title, project: SAMPLE.project };
  const typed = value.trim();
  const filled = typed ? previewMessage(typed, { key: s.key, title: s.title, project: s.project, days: d.days, rule: ctx.ruleName.trim() || t('This rule') }, kind) : '';
  const shown = sliced && filled.length > max ? filled.slice(0, max) : filled;
  const sent = kind === 'text' && filled ? smsAsSent(filled, sampleLink()) : null;
  const Box = multiline ? 'textarea' : 'input';

  return (
    <div className="grid gap-1 text-sm" data-rule-message={name}>
      <div ref={wrap} className="grid gap-1">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <label htmlFor={id} className={caption}>{label}</label>
          <button
            ref={trigger}
            type="button"
            className="tap rounded-md px-1.5 text-xs font-semibold text-brand underline-offset-2 hover:underline touch-wide:min-h-11"
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={open ? menuId : undefined}
            onClick={() => (open ? setOpen(false) : openMenu())}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown' && !open) {
                e.preventDefault();
                openMenu();
              }
            }}
            data-rule-insert-field
          >
            {t('Insert field')} <span aria-hidden="true">▾</span>
          </button>
        </div>
        {open ? (
          <div id={menuId} role="menu" aria-label={t('Fields to insert')} className="grid gap-0.5 rounded-lg border border-line bg-surface p-1 shadow-sm" onKeyDown={onMenuKey} data-rule-field-menu>
            {PLACEHOLDERS.map((f, i) => (
              <button
                key={f}
                ref={(el) => {
                  items.current[i] = el;
                }}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="grid gap-0.5 rounded-md px-2 py-1.5 text-start hover:bg-ground focus:bg-ground focus:outline-none touch-wide:min-h-11"
                onClick={() => insert(f)}
                data-rule-field={f}
              >
                <span className="font-mono text-sm font-semibold text-ink" dir="ltr">{`{${f}}`}</span>
                <span className="text-xs text-ink-2">{t(FIELD_WORDS[f])}</span>
              </button>
            ))}
          </div>
        ) : null}
      </div>
      <Box
        ref={box}
        id={id}
        className={fieldClass(false, multiline ? 'min-h-20' : '')}
        maxLength={max}
        value={value}
        onChange={(e) => (setFull(null), onChange(e.target.value))}
        placeholder={placeholder}
        aria-describedby={`${countId} ${previewId}`}
        data-rule-message-box
      />
      <p id={countId} className="flex flex-wrap justify-between gap-x-3 text-xs text-ink-2" data-rule-count {...countProps}>
        <span>{countText ?? t('{n} of {max} characters', { n: value.length, max })}</span>
        {sliced && filled.length > max ? <span className="text-warning">{t('Filled in, it is longer: it is cut at {max} characters.', { max })}</span> : null}
      </p>
      {full ? (
        <p role="alert" className="text-xs text-danger">{t('No room for {field}: it would go past {max} characters.', { field: `{${full}}`, max })}</p>
      ) : null}
      <div id={previewId} className="grid gap-1 rounded-lg border border-line bg-surface px-3 py-2" data-rule-preview>
        <p className="text-xs font-semibold text-ink-2">
          {ctx.sample ? t('Preview with {task}', { task: ctx.sample.key }) : t('Preview with sample values')}
        </p>
        <p className="whitespace-pre-wrap break-words text-ink" dir="auto" aria-live="polite" data-rule-preview-text>
          {shown || <span className="text-ink-2">{whenEmpty ?? t('Type the text to see it filled in.')}</span>}
        </p>
        {sent ? (
          <p className={`text-xs ${sent.cut ? 'text-warning' : 'text-ink-2'}`} data-rule-sms-count>
            {sent.cut
              ? t('As sent, with “MICO360:” and the link: about {n} of {limit} characters (two SMS) — it will be shortened with “...”.', { n: sent.length, limit: sent.limit })
              : t('As sent, with “MICO360:” and the link: about {n} of {limit} characters (two SMS).', { n: sent.length, limit: sent.limit })}
          </p>
        ) : null}
        {usesDays ? (
          d.always ? (
            <p className="text-xs text-ink-2">{t('{days} is always filled for this “When”.', { days: '{days}' })}</p>
          ) : (
            <label className="flex items-center gap-2 text-xs text-ink touch-wide:min-h-11">
              <input type="checkbox" className="h-4 w-4 shrink-0 cursor-pointer accent-brand touch-wide:h-6 touch-wide:w-6" checked={noDue} onChange={(e) => setNoDue(e.target.checked)} data-rule-no-due />
              {t('Without a due date (it shows “{words}”)', { words: noDaysWords(typed) })}
            </label>
          )
        ) : null}
      </div>
    </div>
  );
}

/** How a step reaches people, from the engine's own rules (one plain line under the step). */
export function HowSent({ children }: { children: string }) {
  return (
    <p className="rounded-lg bg-brand/5 px-3 py-2 text-xs text-ink" data-rule-how-sent>
      <span className="font-semibold">{t('How it’s sent:')}</span> {children}
    </p>
  );
}

/** Missing values, said once under the steps. */
export function MissingValuesNote() {
  return (
    <p className="text-xs text-ink-2" data-rule-missing-values>
      {t('{task}, {project} and {rule} are always filled. {days} is the days overdue or until the due date (for “No update” and “Waiting for approval”: the days waited); a task with no due date gets “{none}” instead — in Arabic when the message is in Arabic. A {word} that isn’t one of these is sent as typed.', {
        task: '{task}',
        project: '{project}',
        rule: '{rule}',
        days: '{days}',
        none: noDaysWords(''),
        word: '{word}',
      })}
    </p>
  );
}
