import { Link } from 'react-router-dom';
import { buttonClass } from './ui/Button';
import { msg, t } from '../lib/i18n';

/** The words of the page an employee sees on an administrator's page address (go-live, owner 3 Dec). */
export const ADMIN_ONLY_WORDS = {
  title: msg('This page is for administrators'),
  text: msg('Your account can’t open this page. If you need something from it, ask an administrator.'),
  back: msg('Back to Dashboard'),
} as const;

/**
 * An admin page's address opened by someone who isn't an administrator (typed, bookmarked or shared):
 * a short page that says so, with a way back — instead of a silent jump to the Dashboard.
 */
export function AdminOnlyPage() {
  return (
    <section aria-labelledby="admin-only-title" className="mx-auto mt-10 max-w-lg rounded-2xl border border-line bg-surface p-6 text-center shadow-sm">
      <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-brand/10 text-brand" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <rect x="4" y="11" width="16" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
      </div>
      <h1 id="admin-only-title" className="text-lg font-semibold text-ink">
        {t(ADMIN_ONLY_WORDS.title)}
      </h1>
      <p className="mt-2 text-sm text-ink-2">{t(ADMIN_ONLY_WORDS.text)}</p>
      <div className="mt-5 flex justify-center">
        <Link to="/dashboard" replace className={buttonClass('primary', 'md', 'touch-wide:!min-h-11')}>
          {t(ADMIN_ONLY_WORDS.back)}
        </Link>
      </div>
    </section>
  );
}
