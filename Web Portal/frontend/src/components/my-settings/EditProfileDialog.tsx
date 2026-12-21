import { useEffect, useId, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { usersApi } from '../../api/users';
import { smsApi, type SmsPersonSettings } from '../../api/sms';
import { useDialog } from '../../hooks/useDialog';
import { ApiError } from '../../lib/api-client';
import { ME_KEY, updateOwnUser } from '../../lib/own-user';
import { normalizePhone } from '../../lib/sms-phone';
import { t } from '../../lib/i18n';
import { Button } from '../ui/Button';
import { fieldClass } from '../ui/Field';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { SheetHandle } from '../phone/SheetHandle';
import { PhoneInput } from '../settings/PhoneInput';
import { phoneDraft, SMS_ME_KEY } from '../settings/SmsSettings';

const words = (e: unknown) => (e instanceof ApiError && e.status < 500 && e.message ? e.message : 'Couldn’t save it. Please try again.');

/**
 * "Edit profile" (My settings v2, Dec 2026): the person's own first and last name and mobile number, in a window (a
 * bottom sheet on a phone). The number is the one urgent alerts and sign-in codes go to; it is shown only where the
 * site can text (or they already have one). Saved together with Save (or Ctrl+S); Escape closes.
 */
export function EditProfileDialog({
  onClose,
  user,
  sms,
  showPhone,
  focus = 'name',
}: {
  onClose: () => void;
  user: { id: string; firstName?: string; lastName?: string };
  sms: SmsPersonSettings | undefined;
  showPhone: boolean;
  focus?: 'name' | 'phone';
}) {
  const qc = useQueryClient();
  const dialogRef = useDialog(onClose);
  const titleId = useId();
  const hintId = useId();
  const [first, setFirst] = useState(user.firstName ?? '');
  const [last, setLast] = useState(user.lastName ?? '');
  const start = phoneDraft(sms?.smsPhone);
  const [dial, setDial] = useState(start.dial);
  const [phone, setPhone] = useState(start.national);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  // "Add your mobile number": the window opens on the number (the dialog itself starts on the first field).
  useEffect(() => {
    if (focus !== 'phone') return;
    const t = window.setTimeout(() => dialogRef.current?.querySelector<HTMLInputElement>('[data-focus-phone] input')?.focus(), 0);
    return () => window.clearTimeout(t);
  }, [focus, dialogRef]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!first.trim()) return setProblem(t('Enter your first name.'));
    if (!last.trim()) return setProblem(t('Enter your last name.'));
    const typed = phone.trim();
    if (showPhone && typed) {
      const n = normalizePhone(typed, dial);
      if (!n.ok) return setProblem(n.reason);
    }
    setProblem(null);
    setSaving(true);
    try {
      if (first.trim() !== (user.firstName ?? '') || last.trim() !== (user.lastName ?? '')) {
        const u = await usersApi(apiClient).updateMe({ firstName: first, lastName: last });
        updateOwnUser({ id: u.id, firstName: u.firstName, lastName: u.lastName });
        void qc.invalidateQueries({ queryKey: ME_KEY });
      }
      const before = sms?.smsPhone ? `${start.dial}|${start.national}` : '';
      if (showPhone && sms && (typed ? `${dial}|${typed}` : '') !== before) {
        // No number: no texts either (the server refuses urgent alerts without one).
        const saved = await smsApi(apiClient).saveMe({ smsPhone: typed || null, smsUrgent: typed ? sms.smsUrgent : false, dial, ...(sms.kinds ? { kinds: sms.kinds } : {}) });
        qc.setQueryData(SMS_ME_KEY, saved);
        void qc.invalidateQueries({ queryKey: ME_KEY });
      }
      onClose();
    } catch (err) {
      setProblem(words(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalPortal>
      <div className={dialogLayer('small')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={onClose} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={hintId} className={`card relative flex ${dialogPanel('small')} animate-scale-in flex-col overflow-hidden`}>
          <div className="sm:hidden">
            <SheetHandle onClose={onClose} />
          </div>
          <form onSubmit={save} className="flex min-h-0 flex-col" noValidate>
            <div className="border-b border-line px-5 pb-3 pt-2 sm:pt-4">
              <h2 id={titleId} className="font-display text-lg font-semibold text-ink">{t('Edit profile')}</h2>
              <p id={hintId} className="mt-0.5 text-sm text-ink-2">{t('How your name shows to everyone, and where urgent alerts reach you.')}</p>
            </div>
            <div className="grid min-h-0 gap-4 overflow-y-auto px-5 py-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="grid gap-1 text-sm">
                  <span className="font-medium text-ink">{t('First name')}</span>
                  <input value={first} onChange={(e) => setFirst(e.target.value)} autoComplete="given-name" dir="auto" maxLength={100} className={fieldClass(false)} />
                </label>
                <label className="grid gap-1 text-sm">
                  <span className="font-medium text-ink">{t('Last name')}</span>
                  <input value={last} onChange={(e) => setLast(e.target.value)} autoComplete="family-name" dir="auto" maxLength={100} className={fieldClass(false)} />
                </label>
              </div>
              {showPhone ? (
                <div data-focus-phone={focus === 'phone' || undefined}>
                  <PhoneInput dial={dial} onDial={setDial} value={phone} onChange={setPhone} label={t('Mobile number')} invalid={false} describedBy={`${hintId}-phone`} />
                  <p id={`${hintId}-phone`} className="mt-1 text-xs text-ink-2">{t('For urgent alerts and sign-in codes by text. Leave it empty to stop them.')}</p>
                </div>
              ) : null}
              <p role="alert" className="min-h-5 text-sm text-danger">{problem}</p>
            </div>
            <div className="flex justify-end gap-2 border-t border-line px-5 py-3">
              <Button type="button" variant="secondary" size="sm" onClick={onClose} className="touch-wide:!min-h-11">{t('Cancel')}</Button>
              <Button type="submit" size="sm" loading={saving} className="touch-wide:!min-h-11">{t('Save')}</Button>
            </div>
          </form>
        </div>
      </div>
    </ModalPortal>
  );
}
