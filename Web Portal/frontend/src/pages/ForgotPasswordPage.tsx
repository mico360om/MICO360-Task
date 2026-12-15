import { useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { AuthShell, AUTH_SUBMIT_CLASS } from '../components/AuthShell';
import { apiClient } from '../api/client';
import { authApi } from '../api/auth';
import { ApiError } from '../lib/api-client';
import { FieldLabel, FieldError, fieldClass } from '../components/ui/Field';
import { t } from '../lib/i18n';

export function ForgotPasswordPage() {
  const [identifier, setIdentifier] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const identifierRef = useRef<HTMLInputElement>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (identifier.trim() === '') {
      setFieldError(t('Email or username is required.'));
      identifierRef.current?.focus();
      return;
    }
    setLoading(true);
    setError(null);
    try {
      await authApi(apiClient).forgotPassword(identifier);
      setSent(true);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'EMAIL_NOT_CONFIGURED') {
        setError(t('Password reset emails aren’t available right now. Ask an administrator to reset your password for you.'));
      } else {
        setError(err instanceof ApiError ? err.message : t('Unable to reach the server. Try again.'));
      }
    } finally {
      setLoading(false);
    }
  }

  if (sent) {
    // One whole sentence, split where the address goes (Arabic word order differs).
    const [before = '', after = ''] = t('If an account matches {account}, we’ve emailed a link to reset your password. The link expires in an hour.').split('{account}');
    return (
      <AuthShell title={t('Check your email')}>
        <p className="text-sm text-ink-2">
          {before}
          <bdi className="font-medium text-ink">{identifier}</bdi>
          {after}
        </p>
        <Link to="/login" className="tap mt-6 inline-block text-sm font-medium text-brand hover:underline">
          {t('← Back to sign in')}</Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell title={t('Reset your password')} subtitle={t('Enter your email or username and we’ll send a reset link.')}>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="identifier" required>
            {t('Email or username')}</FieldLabel>
          <input
            id="identifier"
            ref={identifierRef}
            autoComplete="username"
            placeholder="you@company.com"
            required
            aria-required="true"
            aria-invalid={fieldError ? true : undefined}
            aria-describedby={fieldError ? 'identifier-error' : undefined}
            value={identifier}
            onChange={(e) => {
              setIdentifier(e.target.value);
              if (fieldError) setFieldError(null);
            }}
            className={fieldClass(!!fieldError, 'w-full')}
          />
          <FieldError id="identifier-error">{fieldError}</FieldError>
        </div>

        {error ? (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={loading}
          className={AUTH_SUBMIT_CLASS}
        >
          {loading ? t('Sending…') : t('Send reset link')}
        </button>

        <Link to="/login" className="tap justify-center text-center text-xs font-medium text-ink-2 hover:text-brand">
          {t('← Back to sign in')}</Link>
      </form>
    </AuthShell>
  );
}
