import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { FieldLabel, FieldError, fieldClass } from '../../components/ui/Field';
import { useOfflineMode } from '../../lib/offline/mode';
import { plural, t } from '../../lib/i18n';

export interface LoginFormProps {
  /** `keepSignedIn` false = keep the session for this browser window only (not after it's closed). */
  onSubmit: (identifier: string, password: string, keepSignedIn: boolean) => void | Promise<void>;
  /** When provided, the "Email code" (passwordless OTP) mode is offered. */
  onRequestCode?: (identifier: string) => void | Promise<void>;
  onVerifyCode?: (identifier: string, code: string, keepSignedIn: boolean) => void | Promise<void>;
  error?: string | null;
  /** Machine-readable error code (e.g. ACCOUNT_LOCKED) for tailored messaging. */
  errorCode?: string | null;
  /** For ACCOUNT_LOCKED: seconds until the lock lifts on its own (from the server's `retryAfterSeconds`). */
  lockedForSeconds?: number | null;
  /** A neutral status note, e.g. "We emailed you a code." */
  info?: string | null;
  loading?: boolean;
  /** Controlled: true once a code has been emailed, so the code entry step shows. */
  codeSent?: boolean;
  /** A code step remembered across a reload: the form starts on it, with this address (read when it first shows). */
  resume?: { identifier: string } | null;
  /** When another code may be asked for, as the server said (or as remembered): "Resend" waits until then. */
  waitUntil?: number | null;
  /** The server hasn't said yet whether it can email a code: the choice's place is kept empty. */
  codePending?: boolean;
  /** Called when the user switches auth mode or edits the email, to clear stale state. */
  onModeChange?: () => void;
  /** Route for the "Forgot password?" link shown next to "Keep me signed in". */
  forgotTo?: string;
  /** False when the server cannot send email: a forgotten password is then reset by an administrator. */
  canResetByEmail?: boolean;
}

/** A form control with a leading icon (and optional trailing slot). */
function IconField({ icon, trailing, children }: { icon: ReactNode; trailing?: ReactNode; children: ReactNode }) {
  return (
    <div className="relative">
      <span className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-3" aria-hidden="true">
        {icon}
      </span>
      {children}
      {trailing ? <span className="absolute end-2 top-1/2 -translate-y-1/2">{trailing}</span> : null}
    </div>
  );
}

const UserIcon = (
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="8" r="3.4" />
    <path d="M4.5 20a7.5 7.5 0 0115 0" />
  </svg>
);
const LockIcon = (
  <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
    <path d="M8 10.5V7.5a4 4 0 018 0v3" />
  </svg>
);
const MailIcon = (
  <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <rect x="3" y="5.5" width="18" height="13" rx="2.5" />
    <path d="M4 7l8 6 8-6" />
  </svg>
);
const LockSmall = (
  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
    <rect x="4.5" y="10.5" width="15" height="10" rx="2.5" />
    <path d="M8 10.5V7.5a4 4 0 018 0v3" />
  </svg>
);

type Mode = 'password' | 'code';

/** The server sends at most one code a minute per account, so "Resend" waits as long. */
const RESEND_AFTER_SECONDS = 60;
/** The longest code the server can be set to send (OTP_LENGTH 4–10). */
const CODE_MAX_DIGITS = 10;
/** The server's answers that mean "this code was not accepted". */
const CODE_REFUSED = ['INVALID_OTP', 'OTP_EXPIRED', 'OTP_TOO_MANY_ATTEMPTS'];
const countdown = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
interface Errors {
  identifier?: string;
  password?: string;
  code?: string;
}

export function LoginForm({
  onSubmit,
  onRequestCode,
  onVerifyCode,
  error,
  errorCode,
  lockedForSeconds,
  info,
  loading = false,
  codeSent = false,
  resume = null,
  waitUntil = null,
  codePending = false,
  onModeChange,
  forgotTo,
  canResetByEmail = true,
}: LoginFormProps) {
  const [mode, setMode] = useState<Mode>(resume ? 'code' : 'password');
  const [identifier, setIdentifier] = useState(resume?.identifier ?? '');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [keepChoice, setKeepSignedIn] = useState(true);
  // Offline app (Task 14, owner answer 9): the installed app always stays signed in — no box, remember = true.
  // A normal tab keeps the choice.
  const installed = useOfflineMode() === 'installed';
  const keepSignedIn = installed || keepChoice;
  const [errors, setErrors] = useState<Errors>({});
  const identifierRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const otpAvailable = Boolean(onRequestCode && onVerifyCode);
  const locked = errorCode === 'ACCOUNT_LOCKED';
  const lockMinutes = lockedForSeconds && lockedForSeconds > 0 ? Math.max(1, Math.ceil(lockedForSeconds / 60)) : null;

  // The code step: the cursor goes to the code box, and "Resend" waits out the server's limit.
  const codeStep = mode === 'code' && codeSent;
  // A deadline, not a count of ticks: timers slow down in a background tab, the clock does not.
  const [resendAt, setResendAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const resendIn = Math.max(0, Math.ceil((resendAt - now) / 1000));
  const startResendWait = () => {
    const at = Date.now();
    setResendAt(at + RESEND_AFTER_SECONDS * 1000);
    setNow(at);
  };
  useEffect(() => {
    if (!codeStep) return;
    startResendWait();
    codeRef.current?.focus();
  }, [codeStep]);
  // After the code step's own minute (above): a wait the server gave, or one remembered over a reload.
  useEffect(() => {
    if (!waitUntil) return;
    setResendAt(waitUntil);
    setNow(Date.now());
  }, [waitUntil]);
  // Email codes found to be off while on the code step (a remembered one, after a reload): the password it is.
  useEffect(() => {
    if (!otpAvailable && mode === 'code') setMode('password');
  }, [otpAvailable, mode]);
  const waiting = resendIn > 0;
  useEffect(() => {
    if (!waiting) return;
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, [waiting, resendAt]);

  // A refused code: mark the box, and select what was typed so the next try replaces it.
  const codeRefused = codeStep && !!errorCode && CODE_REFUSED.includes(errorCode);
  useEffect(() => {
    if (!codeRefused) return;
    codeRef.current?.focus();
    codeRef.current?.select();
  }, [codeRefused]);

  function resendCode() {
    if (waiting) return;
    startResendWait();
    setCode('');
    void onRequestCode?.(identifier);
    codeRef.current?.focus();
  }

  /** Back to the first step, to send the code somewhere else. */
  function useDifferentAddress() {
    setCode('');
    setErrors({});
    onModeChange?.();
    // The address box becomes editable on the next render.
    setTimeout(() => identifierRef.current?.focus(), 0);
  }

  function switchMode(next: Mode) {
    if (next === mode) return;
    setMode(next);
    setCode('');
    setErrors({});
    onModeChange?.();
  }

  /** Validate the fields active in the current step; focus + return the first invalid. */
  function validate(): boolean {
    const next: Errors = {};
    if (!identifier.trim()) next.identifier = t('Email or username is required.');
    if (mode === 'password' && !password) next.password = t('Password is required.');
    if (mode === 'code' && codeSent && !code.trim()) next.code = t('Enter the code we emailed you.');
    setErrors(next);
    if (next.identifier) identifierRef.current?.focus();
    else if (next.password) passwordRef.current?.focus();
    else if (next.code) codeRef.current?.focus();
    return Object.keys(next).length === 0;
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!validate()) return;
    if (mode === 'password') {
      void onSubmit(identifier, password, keepSignedIn);
    } else if (!codeSent) {
      void onRequestCode?.(identifier);
    } else {
      void onVerifyCode?.(identifier, code, keepSignedIn);
    }
  }

  const keepSignedInBox = installed ? null : (
    <label className="check-hit flex cursor-pointer items-center gap-2 whitespace-nowrap text-sm text-ink-2 [@media(pointer:coarse)]:justify-start">
      <input
        type="checkbox"
        checked={keepSignedIn}
        onChange={(e) => setKeepSignedIn(e.target.checked)}
        className="h-4 w-4 rounded border-line accent-brand"
      />
      {t('Keep me signed in')}</label>
  );

  const submitLabel =
    mode === 'password'
      ? loading
        ? t('Signing in…')
        : t('Sign in')
      : !codeSent
        ? loading
          ? t('Sending…')
          : t('Email me a code')
        : loading
          ? t('Verifying…')
          : t('Verify & sign in');

  // Whole sentences, split where the inline element goes (Arabic word order differs).
  const [resendBefore = '', resendAfter = ''] = t('Resend code in {time}').split('{time}');
  const [unlockBefore = '', unlockAfter = ''] = t('Or {link} to unlock now — ask your administrator to send a reset if you can’t access it.').split('{link}');

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-4" noValidate>
      {otpAvailable ? (
        <div role="tablist" aria-label={t('Sign-in method')} className="grid grid-cols-2 gap-1 rounded-xl bg-ground p-1">
          {(['password', 'code'] as Mode[]).map((m) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              onClick={() => switchMode(m)}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                mode === m ? 'bg-surface text-brand shadow-sm' : 'text-ink-2 hover:text-ink'
              }`}
            >
              <span aria-hidden="true">{m === 'password' ? LockSmall : MailIcon}</span>
              {m === 'password' ? t('Password') : t('Email code')}
            </button>
          ))}
        </div>
      ) : codePending ? (
        // Not known yet whether email codes are offered: their place is kept, so the form doesn't jump when they are.
        <div aria-hidden="true" data-code-place className="h-10 rounded-xl bg-ground touch-wide:h-[3.25rem]" />
      ) : null}

      <div className="flex flex-col gap-1.5">
        <FieldLabel htmlFor="identifier" required>
          {t('Email or username')}</FieldLabel>
        <IconField icon={UserIcon}>
          <input
            id="identifier"
            name="identifier"
            ref={identifierRef}
            autoComplete="username"
            dir="auto"
            placeholder="you@company.com"
            required
            aria-required="true"
            // The code just sent belongs to this address: changing it means asking for a new code.
            readOnly={codeStep}
            aria-invalid={errors.identifier ? true : undefined}
            aria-describedby={errors.identifier ? 'identifier-error' : undefined}
            value={identifier}
            onChange={(e) => {
              setIdentifier(e.target.value);
              if (errors.identifier) setErrors((p) => ({ ...p, identifier: undefined }));
            }}
            className={fieldClass(!!errors.identifier, 'w-full ps-10 read-only:bg-ground read-only:text-ink-2')}
          />
        </IconField>
        <FieldError id="identifier-error">{errors.identifier}</FieldError>
      </div>

      {mode === 'password' ? (
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="password" required>
            {t('Password')}</FieldLabel>
          <IconField
            icon={LockIcon}
            trailing={
              <button
                type="button"
                onClick={() => setShowPw((v) => !v)}
                className="rounded px-2 py-1 text-[11px] font-bold uppercase tracking-wide text-ink-3 hover:text-brand"
              >
                {showPw ? t('Hide') : t('Show')}
              </button>
            }
          >
            <input
              id="password"
              name="password"
              ref={passwordRef}
              type={showPw ? 'text' : 'password'}
              autoComplete="current-password"
              placeholder={t('Enter your password')}
              required
              aria-required="true"
              aria-invalid={errors.password ? true : undefined}
              aria-describedby={errors.password ? 'password-error' : undefined}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                if (errors.password) setErrors((p) => ({ ...p, password: undefined }));
              }}
              className={fieldClass(!!errors.password, 'w-full ps-10 pe-16')}
            />
          </IconField>
          <FieldError id="password-error">{errors.password}</FieldError>

          <div className="mt-1 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            {keepSignedInBox}
            {forgotTo ? (
              <Link to={forgotTo} className="tap whitespace-nowrap text-sm font-semibold text-brand hover:underline">
                {t('Forgot password?')}</Link>
            ) : null}
          </div>
          {!canResetByEmail ? <p className="text-xs text-ink-2">{t('Forgot your password? Ask your administrator to reset it.')}</p> : null}
        </div>
      ) : codeSent ? (
        <div className="flex flex-col gap-1.5">
          <FieldLabel htmlFor="code" required>
            {t('One-time code')}</FieldLabel>
          <input
            id="code"
            name="code"
            ref={codeRef}
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder={t('6-digit code')}
            required
            aria-required="true"
            aria-invalid={errors.code || codeRefused ? true : undefined}
            aria-describedby={errors.code ? 'code-error' : codeRefused ? 'login-error' : undefined}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.replace(/\D/g, '').slice(0, CODE_MAX_DIGITS));
              if (errors.code) setErrors((p) => ({ ...p, code: undefined }));
            }}
            className={fieldClass(!!errors.code || codeRefused, 'text-center font-mono text-lg tracking-[0.4em] placeholder:font-sans placeholder:text-sm placeholder:tracking-normal')}
          />
          <FieldError id="code-error">{errors.code}</FieldError>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            {onRequestCode ? (
              <button
                type="button"
                onClick={resendCode}
                disabled={waiting}
                className="tap text-xs font-medium text-brand hover:underline disabled:cursor-default disabled:text-ink-2 disabled:no-underline"
              >
                {waiting ? (
                  <>
                    {resendBefore}
                    <span className="tabular-nums">{countdown(resendIn)}</span>
                    {resendAfter}
                  </>
                ) : (
                  t('Resend code')
                )}
              </button>
            ) : null}
            <button type="button" onClick={useDifferentAddress} className="tap text-xs font-medium text-ink-2 hover:text-brand hover:underline">
              {t('Use a different email')}</button>
          </div>
          {keepSignedInBox ? <div className="mt-1">{keepSignedInBox}</div> : null}
        </div>
      ) : (
        <p className="text-sm text-ink-2">{t('We’ll email you a one-time code — no password needed.')}</p>
      )}

      {locked ? (
        <div role="alert" className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm">
          <p className="font-semibold text-danger">{t('Account locked')}</p>
          <p className="mt-1 text-ink-2">
            {lockMinutes
              ? plural(lockMinutes, { one: 'Too many attempts. Try again in {count} minute.', other: 'Too many attempts. Try again in {count} minutes.' })
              : t('Too many failed attempts.')}{' '}
            {canResetByEmail ? (
              <>
                {unlockBefore}
                <span className="font-medium text-ink">{t('reset your password')}</span>
                {unlockAfter}
              </>
            ) : (
              t('Your administrator can unlock your account or reset your password.')
            )}
          </p>
        </div>
      ) : error ? (
        <p id="login-error" role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : info ? (
        <p role="status" className="rounded-lg bg-brand/5 px-3 py-2 text-sm text-ink-2">
          {info}
        </p>
      ) : null}

      <button
        type="submit"
        disabled={loading}
        className="mt-1 rounded-xl bg-brand-gradient px-4 py-3 text-sm font-semibold text-white shadow-brand transition hover:-translate-y-0.5 hover:shadow-lift disabled:pointer-events-none disabled:opacity-60"
      >
        {submitLabel}
      </button>

      {mode === 'password' && otpAvailable ? (
        <button
          type="button"
          onClick={() => switchMode('code')}
          className="text-center text-xs font-medium text-ink-2 hover:text-brand"
        >
          {t('Trouble signing in? Get a one-time email code')}</button>
      ) : codePending && !otpAvailable ? (
        <div aria-hidden="true" className="h-4 touch-wide:h-11" />
      ) : null}
    </form>
  );
}
