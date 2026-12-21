import { useId, useState } from 'react';
import type { CcList } from '../../api/monthly-reports';
import { t } from '../../lib/i18n';
import { Button } from '../ui/Button';
import { ConfirmDialog } from '../ui/ConfirmDialog';
import { FieldError, FieldLabel, fieldClass } from '../ui/Field';
import { PeopleMultiPicker } from './PeopleMultiPicker';

/** Staff and outside addresses together (setup-service.ts SETUP_LIMITS.cc). */
export const CC_MAX = 50;
const EMAIL = /^[^\s@<>"(),;:\\[\]]+@[^\s@<>"(),;:\\[\]]+\.[^\s@<>"(),;:\\[\].]{2,}$/;

/**
 * Copies (CC) of the consolidated report: staff, who sign in like the main list, and outside email addresses, who
 * always get the PDF itself. An outside address is added only after a clear warning.
 */
export function CcFields({ value, onChange, people }: { value: CcList; onChange: (v: CcList) => void; people: Array<{ id: string; name: string }> }) {
  const ids = { email: useId(), name: useId(), error: useId() };
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [asking, setAsking] = useState<{ email: string; name: string } | null>(null);
  const count = value.userIds.length + value.emails.length;
  const ask = () => {
    const e = email.trim().toLowerCase();
    if (!EMAIL.test(e) || e.length > 191) return setProblem(t('Write a full email address, like name@example.com.'));
    if (value.emails.some((x) => x.email.toLowerCase() === e)) return setProblem(t('This address is already on the list.'));
    if (count >= CC_MAX) return setProblem(t('That is the most you can choose ({n}).', { n: CC_MAX }));
    setProblem(null);
    setAsking({ email: e, name: name.trim() });
  };
  return (
    <fieldset className="flex min-w-0 flex-col gap-3" data-cc>
      <legend className="mb-1 text-sm font-semibold text-ink">{t('Copies (CC)')}</legend>
      <p className="text-xs text-ink-2">{t('People who get a copy each time the report is sent. Each gets a separate email.')}</p>
      <PeopleMultiPicker legend={t('CC: staff')} items={people} value={value.userIds} max={CC_MAX - value.emails.length} onChange={(userIds) => onChange({ ...value, userIds })} />
      <div>
        <p className="mb-1.5 text-sm font-semibold text-ink">{t('CC: outside email addresses')}</p>
        {value.emails.length ? (
          <ul className="mb-2 divide-y divide-line rounded-lg border border-line" aria-label={t('CC: outside email addresses')}>
            {value.emails.map((x) => (
              <li key={x.email} className="flex items-center gap-2 px-3 py-1.5 text-sm" data-cc-email={x.email}>
                <span className="min-w-0 flex-1">
                  {x.name ? <bdi className="block font-medium text-ink [overflow-wrap:anywhere]">{x.name}</bdi> : null}
                  <span dir="ltr" className="inline-block text-ink-2 [overflow-wrap:anywhere]">{x.email}</span>
                </span>
                <Button type="button" variant="ghost" size="sm" aria-label={t('Remove {name}', { name: x.email })} onClick={() => onChange({ ...value, emails: value.emails.filter((y) => y.email !== x.email) })}>{t('Remove')}</Button>
              </li>
            ))}
          </ul>
        ) : null}
        <div className="flex flex-wrap items-end gap-2">
          <div className="flex min-w-0 flex-1 basis-52 flex-col gap-1">
            <FieldLabel htmlFor={ids.email}>{t('Email address')}</FieldLabel>
            <input
              id={ids.email}
              type="email"
              dir="ltr"
              autoComplete="off"
              value={email}
              onChange={(e) => { setEmail(e.target.value); setProblem(null); }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); ask(); } }}
              aria-invalid={!!problem}
              aria-describedby={problem ? ids.error : undefined}
              className={fieldClass(!!problem, 'w-full')}
            />
          </div>
          <div className="flex min-w-0 flex-1 basis-40 flex-col gap-1">
            <FieldLabel htmlFor={ids.name}>{t('Name (optional)')}</FieldLabel>
            <input id={ids.name} type="text" dir="auto" autoComplete="off" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={fieldClass(false, 'w-full')} />
          </div>
          <Button type="button" variant="secondary" onClick={ask} disabled={!email.trim()}>{t('Add address')}</Button>
        </div>
        {problem ? <FieldError id={ids.error}>{problem}</FieldError> : null}
      </div>
      {asking ? (
        <ConfirmDialog
          title={t('Add an outside address?')}
          tone="primary"
          confirmLabel={t('Add address')}
          keepLabel={t('Cancel')}
          onConfirm={() => {
            onChange({ ...value, emails: [...value.emails, asking] });
            setAsking(null);
            setEmail('');
            setName('');
          }}
          onClose={() => setAsking(null)}
        >
          <bdi dir="ltr" className="font-semibold text-ink">{asking.email}</bdi>
          <span className="mt-1 block">{t('This address is outside your organisation. Each time the report is sent, the whole report goes to it as a PDF, without signing in. Check that this person may read it.')}</span>
        </ConfirmDialog>
      ) : null}
    </fieldset>
  );
}
