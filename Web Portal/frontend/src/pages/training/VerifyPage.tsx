import { useEffect, useId, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { trainingApi, type CertificateStatus } from '../../api/training';
import { ApiError } from '../../lib/api-client';
import { BrandLogo } from '../../components/ui/BrandLogo';
import { Button } from '../../components/ui/Button';
import { PageTitle } from '../../components/ui/PageHeader';
import { AwardIcon } from '../../components/training/training-ui';
import { CERTIFICATE_WORDS, instantDay } from '../../components/training/training-words';
import { useAuthStore } from '../../stores/auth-store';
import { useCompanyTimeZone } from '../../lib/useCompanyTimeZone';
import { currentLang, t } from '../../lib/i18n';
import { AuthLanguageSwitch } from '../../components/i18n/LanguageSwitch';

const api = trainingApi(apiClient);

/** A code as printed (TC-XXXX-XXXX-XXXX), tidied for the address: capitals, no spaces. */
export const tidyCode = (raw: string) => raw.trim().toUpperCase().replace(/\s+/g, '');

const TONE: Record<CertificateStatus, string> = {
  VALID: 'bg-success-soft text-success',
  EXPIRED: 'bg-warning-soft text-warning',
  REVOKED: 'bg-danger-soft text-danger',
};

/**
 * Check a certificate (public: anyone with its code — the PDF's link and its QR code open /verify/<code>). Outside
 * the site's sign-in and shell: only the course, the name, the dates (the day the course was finished first, 1.23.30)
 * and Valid / Expired / Revoked are shown (design call 5). Arabic version (Dec 2026): English or Arabic, chosen here
 * (this device's choice, as on the sign-in page); the built-in course's name comes in the chosen language.
 */
export function VerifyPage() {
  const { code: raw = '' } = useParams();
  // Review M12: the router has decoded the address already (decoding again broke on /verify/%25).
  const code = tidyCode(raw);
  const navigate = useNavigate();
  const signedIn = useAuthStore((s) => s.isAuthenticated);
  const [typed, setTyped] = useState(code);
  const id = useId();
  useEffect(() => setTyped(code), [code]);

  const timeZone = useCompanyTimeZone();
  const q = useQuery({ queryKey: ['verify', code, currentLang()], queryFn: () => api.verify(code), enabled: Boolean(code), retry: false, staleTime: 60_000 });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const next = tidyCode(typed);
    if (next) navigate(`/verify/${encodeURIComponent(next)}`);
  };

  const notFound = q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 400);
  const tooMany = q.error instanceof ApiError && q.error.status === 429;

  return (
    <main className="min-h-screen bg-ground px-3 py-6 sm:px-8 sm:py-10">
      <div className="mx-auto flex max-w-xl flex-col gap-5">
        <div className="flex items-center justify-between gap-4">
          <span className="flex">
            <BrandLogo className="h-10" />
          </span>
          <Link to={signedIn ? '/training' : '/login'} className="tap inline-flex items-center text-sm font-semibold text-brand hover:underline touch-wide:!min-h-11">
            {signedIn ? t('Learning Hub') : t('Sign in')}
          </Link>
        </div>
        <AuthLanguageSwitch className="justify-end" />
        <section className="rounded-2xl border border-line bg-surface p-5 shadow-soft sm:p-8">
          <PageTitle title={t('Check a certificate')} />
          <p className="mt-1 text-sm text-ink-2">{t('Enter the code printed on a MICO360 Tasks training certificate to see whether it is valid.')}</p>
          {/* A column on a phone (the box keeps its 44 px: flex-1 there squeezed it to the 32 px touch floor), a row from sm. */}
          <form onSubmit={submit} className="mt-4 flex flex-col gap-2 sm:flex-row">
            <label htmlFor={`${id}-code`} className="sr-only">
              {t('Certificate code')}</label>
            <input
              id={`${id}-code`}
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              placeholder={t('TC-XXXX-XXXX-XXXX')}
              dir="ltr"
              autoComplete="off"
              spellCheck={false}
              maxLength={40}
              className="h-11 w-full min-w-0 rounded-xl border sm:w-auto sm:flex-1 border-line bg-surface px-3 font-mono text-sm uppercase text-ink outline-none focus:border-brand focus:ring-2 focus:ring-brand/30"
            />
            <Button type="submit" className="!min-h-11">
              {t('Check')}</Button>
          </form>
        </section>

        {code ? (
          <section aria-live="polite" aria-label={t('Result')} className="rounded-2xl border border-line bg-surface p-5 shadow-soft sm:p-8">
            {q.isPending ? (
              <p role="status" className="text-sm text-ink-2">
                {t('Checking {code}…', { code })}
              </p>
            ) : q.isError ? (
              <div role="alert">
                <p className="font-semibold text-ink">{notFound ? t('No certificate has this code.') : tooMany ? t('Too many checks from here just now.') : t('Couldn’t check this code.')}</p>
                <p className="mt-1 text-sm text-ink-2">
                  {notFound ? t('Check the code on the certificate and try again.') : tooMany ? t('Wait a minute and try again.') : t('Check your connection and try again.')}
                </p>
              </div>
            ) : (
              <div className="flex flex-col gap-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span dir="ltr" className="inline-flex items-center gap-2 font-mono text-sm font-semibold text-ink-2">
                    <AwardIcon />
                    {code}
                  </span>
                  <span data-verify-status={q.data.status} className={`rounded-lg px-3 py-1 text-sm font-bold ${TONE[q.data.status]}`}>
                    {t(CERTIFICATE_WORDS[q.data.status])}
                  </span>
                </div>
                <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
                  <dt className="text-ink-2">{t('Course')}</dt>
                  <dd dir="auto" className="break-words font-semibold text-ink">{q.data.courseTitle}</dd>
                  <dt className="text-ink-2">{t('Name')}</dt>
                  <dd dir="auto" className="break-words font-semibold text-ink">{q.data.learnerName}</dd>
                  <dt className="text-ink-2">{t('Completed')}</dt>
                  <dd className="text-ink">{instantDay(q.data.completedAt || q.data.issuedAt, timeZone)}</dd>
                  <dt className="text-ink-2">{t('Issued')}</dt>
                  <dd className="text-ink">{instantDay(q.data.issuedAt, timeZone)}</dd>
                  <dt className="text-ink-2">{t('Expires')}</dt>
                  <dd className="text-ink">{q.data.expiresAt ? instantDay(q.data.expiresAt, timeZone) : t('Never', undefined, 'expiry')}</dd>
                </dl>
                {q.data.status === 'REVOKED' ? <p className="text-sm text-ink-2">{t('This certificate was withdrawn and no longer counts.')}</p> : null}
                {q.data.status === 'EXPIRED' ? <p className="text-sm text-ink-2">{t('This certificate has passed its expiry date.')}</p> : null}
              </div>
            )}
          </section>
        ) : null}
        <p className="text-center text-xs text-ink-3">{t('Issued through MICO360 Tasks · Learning Hub')}</p>
      </div>
    </main>
  );
}
