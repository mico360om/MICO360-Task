import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AuthShell, AUTH_SUBMIT_CLASS } from '../components/AuthShell';
import { apiClient } from '../api/client';
import { authApi, type LinkStatus } from '../api/auth';
import { ApiError } from '../lib/api-client';
import { FieldLabel, FieldError, fieldClass } from '../components/ui/Field';
import { isStrongPassword, PASSWORD_RULE_ERROR, PASSWORD_RULE_HINT } from '../lib/passwordPolicy';
import { PRODUCT_NAME, usePageName } from '../lib/page-meta';
import { msg, t } from '../lib/i18n';

/** A welcome email's "Set your password" link opens this page with ?welcome=1: its own words. */
const WELCOME_LINK_REFUSED = msg('This welcome link has expired or has already been used. Ask your administrator to send a new one, or get a password reset link.');

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const token = params.get('token') ?? '';
  const welcome = params.get('welcome') === '1';
  usePageName(welcome ? t('Set your password') : null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [linkRefused, setLinkRefused] = useState(false);
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [done, setDone] = useState(false);
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  // Onboarding: what the link is, asked before a password is typed (the form shows meanwhile, and stays
  // when the server can't say). An expired or replaced invitation names the company to ask.
  const [link, setLink] = useState<LinkStatus | null>(null);
  useEffect(() => {
    if (!token) return;
    let live = true;
    authApi(apiClient)
      .linkStatus(token)
      .then((s) => {
        if (live && s && typeof s.state === 'string') setLink(s);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [token]);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLinkRefused(false);
    const next: { password?: string; confirm?: string } = {};
    if (!password) next.password = t('New password is required.');
    else if (!isStrongPassword(password)) next.password = t(PASSWORD_RULE_ERROR);
    if (!confirm) next.confirm = t('Please confirm your password.');
    if (Object.keys(next).length > 0) {
      setErrors(next);
      (next.password ? passwordRef : confirmRef).current?.focus();
      return;
    }
    setErrors({});
    if (password !== confirm) {
      setError(t('The two passwords don’t match.'));
      return;
    }
    setLoading(true);
    try {
      await authApi(apiClient).resetPassword(token, password);
      setDone(true);
    } catch (err) {
      // The server refused the link itself (used, expired or wrong): only a new link will do.
      const refused = err instanceof ApiError && err.status === 400 && /link|token|expired/i.test(`${err.code} ${err.message}`);
      setError(refused && welcome ? t(WELCOME_LINK_REFUSED) : err instanceof ApiError ? err.message : t('Unable to reach the server. Try again.'));
      setLinkRefused(refused);
    } finally {
      setLoading(false);
    }
  }

  const newLink = (
    <Link to="/forgot" className="tap text-sm font-semibold text-brand hover:underline">{welcome ? t('Get a password reset link') : t('Request a new reset link')}</Link>
  );

  if (!token && welcome) {
    return (
      <AuthShell title={t('Invalid link')}>
        <p className="text-sm text-ink-2">{t('This link is missing its token. Ask your administrator to send a new welcome email, or get a password reset link.')}</p>
        <div className="mt-6">{newLink}</div>
      </AuthShell>
    );
  }

  if (!token) {
    return (
      <AuthShell title={t('Invalid reset link')}>
        <p className="text-sm text-ink-2">{t('This link is missing its reset token. Request a new one to continue.')}</p>
        <Link to="/forgot" className="tap mt-6 inline-block text-sm font-medium text-brand hover:underline">
          {t('Request a new reset link')}</Link>
      </AuthShell>
    );
  }

  const signInLink = (
    <Link to="/login" className="tap mt-6 inline-block text-sm font-medium text-brand hover:underline">
      {t('Go to sign in')}</Link>
  );
  if (!done && link?.kind === 'welcome' && link.state === 'expired') {
    // One whole sentence, split where the company goes (Arabic word order differs).
    const [before = '', after = ''] = t('This invitation has expired — ask {company} to send a new one.').split('{company}');
    return (
      <AuthShell title={t('This invitation has expired')}>
        <p className="text-sm text-ink-2">
          {before}
          <bdi>{link.company ?? t('your administrator')}</bdi>
          {after}
        </p>
        <p className="mt-2 text-sm text-ink-2">{t('Already set a password? Sign in with it.')}</p>
        {signInLink}
      </AuthShell>
    );
  }
  if (!done && link?.kind === 'welcome' && link.state === 'used') {
    return (
      <AuthShell title={t('Your account is ready')}>
        <p className="text-sm text-ink-2">{t('This invitation has already been used. Sign in with your username or email address and your password.')}</p>
        <div className="mt-6 flex flex-wrap items-center gap-x-5 gap-y-2">
          <Link to="/login" className="tap text-sm font-medium text-brand hover:underline">{t('Go to sign in')}</Link>
          <Link to="/forgot" className="tap text-sm font-medium text-brand hover:underline">{t('Forgot your password?')}</Link>
        </div>
      </AuthShell>
    );
  }
  if (!done && link?.kind === 'reset' && link.state !== 'live' && link.state !== 'unknown') {
    return (
      <AuthShell title={t('This link has expired')}>
        <p className="text-sm text-ink-2">{t('This reset link has expired or was already used. Reset links work once, for an hour.')}</p>
        <Link to="/forgot" className="tap mt-6 inline-block text-sm font-medium text-brand hover:underline">
          {t('Request a new reset link')}</Link>
      </AuthShell>
    );
  }

  if (done && welcome) {
    return (
      <AuthShell title={t('Password set')}>
        <p className="text-sm text-ink-2">{t('Your password is set. Sign in with your username or email address and your new password.')}</p>
        <Link to="/login" className="tap mt-6 inline-block text-sm font-medium text-brand hover:underline">
          {t('Go to sign in →')}</Link>
      </AuthShell>
    );
  }

  if (done) {
    return (
      <AuthShell title={t('Password updated')}>
        <p className="text-sm text-ink-2">{t('Your password has been changed and your account is unlocked. You can sign in now.')}</p>
        <Link to="/login" className="tap mt-6 inline-block text-sm font-medium text-brand hover:underline">
          {t('Go to sign in →')}</Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={welcome ? t('Set your password') : t('Choose a new password')}
      subtitle={welcome ? t('Welcome to {product}. Choose a password to finish setting up your account.', { product: PRODUCT_NAME }) : t('Pick a strong password you don’t use elsewhere.')}
    >
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="password" required>
            {t('New password')}</FieldLabel>
          <input
            id="password"
            ref={passwordRef}
            type="password"
            autoComplete="new-password"
            required
            aria-required="true"
            aria-invalid={errors.password ? true : undefined}
            aria-describedby={errors.password ? 'password-error' : 'password-hint'}
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              if (errors.password) setErrors((p) => ({ ...p, password: undefined }));
            }}
            className={fieldClass(!!errors.password, 'w-full')}
          />
          <p id="password-hint" className="text-xs text-ink-2">{t(PASSWORD_RULE_HINT)}</p>
          <FieldError id="password-error">{errors.password}</FieldError>
        </div>

        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="confirm" required>
            {t('Confirm new password')}</FieldLabel>
          <input
            id="confirm"
            ref={confirmRef}
            type="password"
            autoComplete="new-password"
            required
            aria-required="true"
            aria-invalid={errors.confirm ? true : undefined}
            aria-describedby={errors.confirm ? 'confirm-error' : undefined}
            value={confirm}
            onChange={(e) => {
              setConfirm(e.target.value);
              if (errors.confirm) setErrors((p) => ({ ...p, confirm: undefined }));
            }}
            className={fieldClass(!!errors.confirm, 'w-full')}
          />
          <FieldError id="confirm-error">{errors.confirm}</FieldError>
        </div>

        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}
        {error && linkRefused ? newLink : null}

        <button
          type="submit"
          disabled={loading}
          className={AUTH_SUBMIT_CLASS}
        >
          {loading ? (welcome ? t('Saving…') : t('Updating…')) : welcome ? t('Set password') : t('Update password')}
        </button>
      </form>
    </AuthShell>
  );
}
