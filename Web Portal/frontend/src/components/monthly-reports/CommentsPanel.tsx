import { useId, useState, type FormEvent } from 'react';
import type { ReportComment } from '../../api/monthly-reports';
import { useDialog } from '../../hooks/useDialog';
import { dateTimeText } from '../../lib/i18n/day-words-l10n';
import { msg, t } from '../../lib/i18n';
import { Button } from '../ui/Button';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { fieldClass } from '../ui/Field';

export const COMMENT_MAX = 2000;

const KIND_WORDS = { RETURNED: msg('Returned for changes'), REOPENED: msg('Reopened') } as const;

/** The comments, oldest first: who, when, and the words (a return's or reopening's reason marked as such). */
export function CommentList({ comments, timeZone, empty }: { comments: ReportComment[]; timeZone?: string; empty: string }) {
  if (!comments.length) return <p className="text-sm text-ink-2">{empty}</p>;
  return (
    <ol className="flex flex-col gap-2" data-comments>
      {comments.map((c) => (
        <li key={c.id} className={`rounded-lg border px-3 py-2 ${c.type === 'COMMENT' ? 'border-line bg-surface' : 'border-warning/40 bg-warning-soft'}`}>
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-2">
            <bdi className="font-medium text-ink">{c.byName}</bdi>
            <span>{dateTimeText(c.at, timeZone)}</span>
            {c.type !== 'COMMENT' ? <span className="font-semibold text-warning">{t(KIND_WORDS[c.type])}</span> : null}
          </p>
          {c.body ? <p className="mt-1 whitespace-pre-wrap text-sm text-ink" dir="auto">{c.body}</p> : null}
        </li>
      ))}
    </ol>
  );
}

/** A box to write one comment, and Send. */
export function CommentForm({ onSend, busy, problem, label }: { onSend: (body: string) => Promise<unknown>; busy: boolean; problem: string | null; label: string }) {
  const id = useId();
  const [body, setBody] = useState('');
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const text = body.trim();
    if (!text) return;
    void onSend(text).then(
      () => setBody(''),
      () => undefined,
    );
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2" noValidate>
      <label htmlFor={id} className="text-sm font-medium text-ink">{label}</label>
      <textarea id={id} value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={COMMENT_MAX} dir="auto" className={fieldClass(!!problem, 'w-full')} />
      {problem ? <p role="alert" className="text-sm text-danger">{problem}</p> : null}
      <div>
        <Button type="submit" size="sm" loading={busy} disabled={!body.trim()}>{t('Send comment')}</Button>
      </div>
    </form>
  );
}

/** The whole report's comments (and the reasons it was returned or reopened), at the foot of the report. */
export function CommentsPanel({ comments, canComment, onSend, busy, problem, timeZone }: { comments: ReportComment[]; canComment: boolean; onSend: (body: string) => Promise<unknown>; busy: boolean; problem: string | null; timeZone?: string }) {
  const general = comments.filter((c) => c.fieldId === null);
  return (
    <section className="card card-pad flex flex-col gap-3" aria-labelledby="mr-comments-title" data-comments-panel>
      <h2 id="mr-comments-title" className="font-display text-base font-semibold text-ink">{t('Comments on the report')}</h2>
      <CommentList comments={general} timeZone={timeZone} empty={t('No comments yet.')} />
      {canComment ? <CommentForm onSend={onSend} busy={busy} problem={problem} label={t('Add a comment')} /> : null}
    </section>
  );
}

/** One field's comments, opened from its "Comment" button. */
export function FieldCommentsDialog({ label, comments, canComment, onSend, busy, problem, onClose, timeZone }: { label: string; comments: ReportComment[]; canComment: boolean; onSend: (body: string) => Promise<unknown>; busy: boolean; problem: string | null; onClose: () => void; timeZone?: string }) {
  const titleId = useId();
  const ref = useDialog(onClose);
  return (
    <ModalPortal>
      <div className={dialogLayer('small')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={ref} role="dialog" aria-modal="true" aria-labelledby={titleId} className={`card relative ${dialogPanel('small')} animate-scale-in flex flex-col gap-3 overflow-y-auto p-5`}>
          <h2 id={titleId} className="font-display text-lg font-semibold text-ink">{t('Comments on “{label}”', { label })}</h2>
          <CommentList comments={comments} timeZone={timeZone} empty={t('No comments on this field yet.')} />
          {canComment ? <CommentForm onSend={onSend} busy={busy} problem={problem} label={t('Your comment')} /> : null}
          <div className="flex justify-end">
            <Button variant="secondary" type="button" onClick={onClose} shortcut="cancel">{t('Close')}</Button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
