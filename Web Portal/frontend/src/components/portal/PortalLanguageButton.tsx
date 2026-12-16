import { useContext } from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { LANG_NAMES, LANGS, type Lang } from '../../lib/i18n/core';
import { rememberChoice, setLanguage, t, useLanguage } from '../../lib/i18n';
import { useSetLanguage } from '../../lib/i18n/language-sync';
import { ChoiceMenu } from '../ui/ChoiceMenu';

/** What the button shows: the language's own short mark (as on the staff top bar). */
const MARK: Record<Lang, string> = { en: 'EN', ar: 'ع' };

/**
 * Arabic version, stage G (Dec 2026): the language button for pages outside the staff app — the same ع / EN button
 * as the staff top bar. In the Client portal (signed in) the choice is saved on the client's own account, so it
 * follows them to every device; on a shared client link (`device`: there is no account) it is kept on this device
 * only. Drawn without the app's data layer (a test, a static page), it keeps to this device too.
 */
export function PortalLanguageButton({ device = false }: { device?: boolean }) {
  const hasData = useContext(QueryClientContext) !== undefined;
  return device || !hasData ? <Menu change={changeOnDevice} /> : <AccountMenu />;
}

function changeOnDevice(to: Lang): void {
  rememberChoice(to);
  void setLanguage(to);
}

function AccountMenu() {
  const { change } = useSetLanguage();
  return <Menu change={change} />;
}

function Menu({ change }: { change: (to: Lang) => void }) {
  const lang = useLanguage();
  const label = t('Language: {name}', { name: LANG_NAMES[lang] });
  return (
    <span className="inline-flex flex-none" data-portal-language="">
      <ChoiceMenu<Lang>
        label={label}
        title={label}
        menuLabel={t('Language')}
        value={lang}
        choices={LANGS.map((l) => ({ value: l, label: LANG_NAMES[l], lang: l }))}
        onChoose={change}
        buttonClassName="h-11 w-11 border border-line"
        icon={
          <span lang={lang} aria-hidden="true" className={`font-semibold leading-none ${lang === 'ar' ? 'text-base' : 'text-xs tracking-wide'}`}>
            {MARK[lang]}
          </span>
        }
      />
    </span>
  );
}
