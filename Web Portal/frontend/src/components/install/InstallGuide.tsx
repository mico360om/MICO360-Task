import type { ReactNode } from 'react';
import { useDialog } from '../../hooks/useDialog';
import { useInstallApp, type InstallSteps } from '../../lib/install-app';
import { Button } from '../ui/Button';
import { ModalPortal } from '../ui/ModalPortal';
import { dialogLayer, dialogPanel } from '../ui/dialog-size';
import { t } from '../../lib/i18n';
import { fill } from '../i18n/fill';

/** Drawn 44px tall on any touch screen. */
const TOUCH = '[@media(pointer:coarse)]:!min-h-11';
const ICON = 'inline-block h-5 w-5 flex-none align-[-4px] text-brand';

/** Safari's Share button: a square with an arrow up. */
function ShareIcon() {
  return (
    <svg viewBox="0 0 24 24" className={ICON} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3v12M8 7l4-4 4 4" />
      <path d="M8 10H6.5A1.5 1.5 0 0 0 5 11.5v8A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-8a1.5 1.5 0 0 0-1.5-1.5H16" />
    </svg>
  );
}

/** "Add to Home Screen": a rounded square with a plus. */
function AddIcon() {
  return (
    <svg viewBox="0 0 24 24" className={ICON} fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" />
      <path d="M12 8v8M8 12h8" />
    </svg>
  );
}

const STEP_NUMBER = 'grid h-7 w-7 flex-none place-items-center rounded-full bg-brand/10 text-sm font-bold text-brand';
const strong = (words: string) => <strong>{words}</strong>;

/** One browser's steps: the window's name, the steps, and what to know (a step that may be missing; signing in). */
function guideFor(steps: InstallSteps): { title: string; steps: ReactNode[]; notes: string[] } {
  if (steps === 'in-app') {
    return {
      title: t('Open this page in your browser first'),
      steps: [
        fill(t('This page is open inside another app. Tap {more} in its corner.'), { more: strong('•••') }),
        fill(t('Tap {open}, or the name of your browser.'), { open: strong(t('Open in browser')) }),
        fill(t('Sign in there, open your account menu and tap {install}.'), { install: strong(t('Install App')) }),
      ],
      notes: [],
    };
  }
  if (steps === 'mac-safari') {
    return {
      title: t('Add MICO360 Tasks to your Dock'),
      steps: [
        fill(t('At the top of the screen, click {file}, then {dock}.'), { file: strong(t('File', undefined, 'Safari menu')), dock: strong(t('Add to Dock')) }),
        fill(t('Click {add}. MICO360 Tasks is now in your Dock.'), { add: strong(t('Add')) }),
      ],
      notes: [t('Don’t see Add to Dock? It needs macOS Sonoma or newer.'), t('The app asks you to sign in once: it keeps its own sign-in.')],
    };
  }
  if (steps === 'android') {
    return {
      title: t('Add MICO360 Tasks to your Home Screen'),
      steps: [
        fill(t('Open your browser’s menu: tap {more}.'), { more: strong('⋮') }),
        fill(t('Tap {install} or {add}.'), { install: strong(t('Install')), add: strong(t('Add to Home Screen')) }),
        fill(t('Tap {add}. MICO360 Tasks is now on your Home Screen.'), { add: strong(t('Add')) }),
      ],
      notes: [],
    };
  }
  const share = <>{strong(t('Share'))} <ShareIcon /></>;
  const first = {
    'ios-safari': () => fill(t('Tap {share} in Safari’s toolbar. Don’t see it? Tap {more} first.'), { share, more: strong('•••') }),
    'ios-chrome': () => fill(t('Tap {share} beside the address at the top.'), { share }),
    'ios-edge': () => fill(t('Open Edge’s menu at the foot of the screen and tap {share}.'), { share }),
    'ios-other': () => fill(t('Open your browser’s menu and tap {share}.'), { share }),
  }[steps]();
  return {
    title: t('Add MICO360 Tasks to your Home Screen'),
    steps: [
      first,
      fill(t('Scroll down and tap {add}.'), { add: <>{strong(t('Add to Home Screen'))} <AddIcon /></> }),
      fill(t('Tap {add}. MICO360 Tasks is now on your Home Screen.'), { add: strong(t('Add')) }),
    ],
    notes: [
      ...(steps === 'ios-safari' ? [] : [t('Don’t see Add to Home Screen? Open this page in Safari and try again.')]),
      steps === 'ios-safari' ? t('The app asks you to sign in once — it keeps its own sign-in, apart from Safari.') : t('The app asks you to sign in once: it keeps its own sign-in.'),
    ],
  };
}

/**
 * How to install MICO360 Tasks where the browser has no install window for a website to open: iPhone and iPad
 * (Safari, Chrome, Edge), Safari on a Mac, Firefox on Android — and a page opened inside another app, which goes to
 * the browser first. One for the page (InstallPromptHost renders it); the install prompt and the account menu's
 * Install App open it. These browsers can't tell a page that the app is installed: "I've added it" does.
 */
export function InstallGuide() {
  const { steps, closeGuide, added } = useInstallApp();
  const dialogRef = useDialog(closeGuide);
  if (!steps) return null;
  const guide = guideFor(steps);
  return (
    <ModalPortal>
      <div className={dialogLayer('small')}>
        <div className="absolute inset-0 bg-scrim animate-fade-in" onClick={closeGuide} aria-hidden="true" />
        <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="a2hs-title" data-install-steps={steps} className={`card relative ${dialogPanel('small')} animate-scale-in overflow-y-auto p-5`}>
          <h2 id="a2hs-title" className="font-display text-lg font-semibold text-ink">
            {guide.title}</h2>
          <ol className="mt-4 grid gap-3 text-sm text-ink">
            {guide.steps.map((step, i) => (
              <li key={i} className="flex items-start gap-3">
                <span className={STEP_NUMBER} aria-hidden="true">{i + 1}</span>
                <span className="pt-1">{step}</span>
              </li>
            ))}
          </ol>
          {guide.notes.length > 0 ? (
            <div className="mt-4 grid gap-1 rounded-lg bg-ground px-3 py-2 text-sm text-ink-2">
              {guide.notes.map((note) => (
                <p key={note}>{note}</p>
              ))}
            </div>
          ) : null}
          <div className="mt-5 flex flex-wrap justify-end gap-2 max-sm:flex-col-reverse">
            {steps === 'in-app' ? null : (
              <Button variant="secondary" onClick={added} className={`w-full sm:w-auto ${TOUCH}`}>
                {t('I’ve added it')}</Button>
            )}
            <Button onClick={closeGuide} className={`w-full sm:w-auto ${TOUCH}`}>
              {t('Close')}</Button>
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
