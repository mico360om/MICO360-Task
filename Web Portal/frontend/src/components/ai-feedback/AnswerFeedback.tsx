import { useId, useState } from 'react';
import { apiClient } from '../../api/client';
import { aiInsightsApi, type FeedbackFeature, type FeedbackReason, type Rating, type RateInput } from '../../api/ai-insights';
import { failureMessage } from '../task-drawer/save-state';
import { FEEDBACK_REASONS } from './reasons';
import { t } from '../../lib/i18n';

const Thumb = ({ down }: { down?: boolean }) => (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={down ? 'rotate-180' : ''}>
    <path d="M7 11v9H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1zM7 11l4-8a2.5 2.5 0 0 1 2.5 2.5V9h5.2a2 2 0 0 1 2 2.3l-1.2 7a2 2 0 0 1-2 1.7H7" />
  </svg>
);

/**
 * "Was this helpful?" under an AI answer (24 Dec 2026): a thumb saves at once; thumbs down then offers a reason and a
 * note. Administrators see ratings without names, and the words of the answer only when "Share" is ticked.
 */
export function AnswerFeedback({ feature, subjectId, answer, initial = null, onRated }: { feature: FeedbackFeature; subjectId: string; answer?: string; initial?: Rating | null; onRated?: (r: Rating | null) => void }) {
  // Catch me up and Team update can be asked again: each answer is rated on its own.
  const [ratedId] = useState(() => (feature === 'MICO AI' ? subjectId : `${subjectId}#${Math.random().toString(36).slice(2, 10)}`));
  const [own, setOwn] = useState<Rating | null | undefined>(undefined);
  const rating = own === undefined ? initial : own;
  const [form, setForm] = useState(false);
  const [reason, setReason] = useState<FeedbackReason | null>(null);
  const [note, setNote] = useState('');
  const [share, setShare] = useState(false);
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad?: boolean } | null>(null);
  const noteId = useId();

  async function save(input: Pick<RateInput, 'helpful' | 'reason' | 'note' | 'share'>, done: string): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    setSaid(null);
    try {
      const r = await aiInsightsApi(apiClient).rate({ feature, subjectId: ratedId, ...input, ...(input.share && answer ? { answer } : {}) });
      setOwn(r);
      onRated?.(r);
      setSaid(done ? { text: done } : null);
      return true;
    } catch (err) {
      setSaid({ text: failureMessage(err, t('Couldn’t save your rating.')), bad: true });
      return false;
    } finally {
      setBusy(false);
    }
  }
  const thumb = async (helpful: boolean) => {
    if (rating?.helpful === helpful) {
      setForm(false);
      await save({ helpful: null }, '');
      return;
    }
    setReason(null);
    setNote('');
    setShare(false);
    const ok = await save({ helpful }, helpful ? t('Thank you.') : '');
    if (ok) setForm(!helpful);
  };
  const button = (helpful: boolean, label: string) => {
    const on = rating?.helpful === helpful;
    return (
      <button
        type="button"
        aria-label={label}
        title={label}
        aria-pressed={on}
        disabled={busy}
        onClick={() => void thumb(helpful)}
        className={`grid h-9 w-9 place-items-center rounded-lg transition-colors touch-wide:!h-11 touch-wide:!w-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 disabled:opacity-60 ${on ? 'bg-brand/10 text-brand' : 'text-ink-2 hover:bg-ground hover:text-ink'}`}
      >
        <Thumb down={!helpful} />
      </button>
    );
  };

  return (
    <div data-ai-feedback className={form ? 'w-full' : undefined}>
      <div role="group" aria-label={t('Was this helpful?')} className="flex items-center gap-0.5">
        {button(true, t('Helpful'))}
        {button(false, t('Not helpful'))}
        <span aria-live="polite" className={`ps-1.5 text-xs ${said?.bad ? 'text-danger' : 'text-ink-2'}`}>{said?.text}</span>
      </div>
      {form ? (
        <form
          aria-label={t('What was wrong?')}
          onSubmit={(e) => {
            e.preventDefault();
            void save({ helpful: false, reason, note: note.trim() || null, share }, t('Thank you. An administrator can see this, without your name.')).then((ok) => ok && setForm(false));
          }}
          className="mt-2 max-w-xl space-y-3 rounded-xl border border-line bg-ground/60 p-3"
        >
          <fieldset>
            <legend className="mb-1.5 text-xs font-semibold text-ink">{t('What was wrong?')} <span className="font-normal text-ink-2">{t('(optional)')}</span></legend>
            <div className="flex flex-wrap gap-1.5">
              {FEEDBACK_REASONS.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  aria-pressed={reason === r.id}
                  onClick={() => setReason(reason === r.id ? null : r.id)}
                  className={`min-h-8 rounded-full border px-3 text-xs font-medium transition-colors touch-wide:!min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand/40 ${reason === r.id ? 'border-brand bg-brand/10 text-brand' : 'border-line bg-surface text-ink-2 hover:text-ink'}`}
                >
                  {t(r.label)}
                </button>
              ))}
            </div>
          </fieldset>
          <div>
            <label htmlFor={noteId} className="mb-1 block text-xs font-semibold text-ink">{t('Tell us more')} <span className="font-normal text-ink-2">{t('(optional)')}</span></label>
            <textarea id={noteId} dir="auto" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} className="w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/20" />
          </div>
          <label className="flex items-start gap-2 text-xs text-ink-2 touch-wide:min-h-11 touch-wide:items-center">
            <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} className="mt-0.5 h-4 w-4 flex-none accent-brand" />
            <span>{feature === 'MICO AI' ? t('Share my question and this answer with administrators, so they can see what went wrong') : t('Share this answer with administrators, so they can see what went wrong')}</span>
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="submit" disabled={busy} className="min-h-9 rounded-lg bg-brand px-3.5 text-xs font-semibold text-white hover:brightness-95 disabled:opacity-60 touch-wide:!min-h-11">{busy ? t('Sending…') : t('Send')}</button>
            <button type="button" onClick={() => setForm(false)} className="min-h-9 rounded-lg px-3 text-xs font-medium text-ink-2 hover:bg-surface hover:text-ink touch-wide:!min-h-11">{t('Not now')}</button>
          </div>
        </form>
      ) : null}
    </div>
  );
}
