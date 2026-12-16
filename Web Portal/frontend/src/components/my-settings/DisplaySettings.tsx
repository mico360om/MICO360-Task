import { THEME_LABELS, THEME_OPTIONS, useThemeChoice } from '../../lib/theme';
import { t } from '../../lib/i18n';
import { LanguageSetting } from '../i18n/LanguageSwitch';
import { ColumnWidthSetting, SidebarSetting } from '../board/ColumnWidthButton';
import { DensitySetting } from '../settings/DensitySetting';
import { useShortcutSettings } from '../shortcuts/ShortcutProvider';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { Segmented } from '../ui/Segmented';
import { Toggle } from '../ui/Toggle';
import { Button } from '../ui/Button';

/** Settings → Look & language → Look & language: Light / Dark / Auto (saved on the account) and the language. */
export function AppearanceSettings() {
  const [theme, setTheme] = useThemeChoice();
  return (
    <section className="card card-pad" aria-labelledby="appearance-heading">
      <SettingCardTitle id="appearance-heading" icon="palette">
        {t('Look & language')}</SettingCardTitle>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t('Theme')}</div>
          <div className="text-xs text-ink-2">{t('Auto follows your device. Saved on your account, so it goes with you.')}</div>
        </div>
        <Segmented label={t('Theme')} value={theme} options={THEME_OPTIONS.map((o) => ({ value: o, label: t(THEME_LABELS[o]) }))} onPick={setTheme} />
      </div>
      {/* Arabic version (Dec 2026): Language — English | العربية, while System Settings → Arabic (preview) allows it. */}
      <div className="mt-4 empty:hidden">
        <LanguageSetting />
      </div>
    </section>
  );
}

/** Settings → Look & language → Layout: rows, the side menu, the board's column width. */
export function LayoutSettings() {
  return (
    <section className="card card-pad" aria-labelledby="layout-heading">
      <SettingCardTitle id="layout-heading" icon="list">
        {t('Layout')}</SettingCardTitle>
      <div className="flex flex-col gap-4">
        <DensitySetting />
        <SidebarSetting />
        <ColumnWidthSetting />
      </div>
    </section>
  );
}

/** Settings → Look & language → Keyboard shortcuts: the single-key switch (this device) and the list of every key. */
export function ShortcutSettings() {
  const { singleKeys, setSingleKeys, openHelp } = useShortcutSettings();
  return (
    <section className="card card-pad" aria-labelledby="shortcuts-heading">
      <SettingCardTitle id="shortcuts-heading" icon="rules" chip={singleKeys ? { text: t('On'), tone: 'success' } : { text: t('Off'), tone: 'neutral' }}>
        {t('Keyboard shortcuts')}</SettingCardTitle>
      <div className="flex items-center justify-between gap-4 border-t border-line pt-4">
        <div className="min-w-0">
          <div className="text-sm font-medium text-ink">{t('Single-key shortcuts')}</div>
          <div id="settings-single-keys-hint" className="text-xs text-ink-2">
            {t('One key does a thing, like N for a new task or / to search. On this device.')}</div>
        </div>
        <Toggle on={singleKeys} onChange={() => setSingleKeys(!singleKeys)} label={t('Single-key shortcuts')} describedBy="settings-single-keys-hint" />
      </div>
      <div className="mt-3">
        <Button size="sm" variant="secondary" onClick={openHelp} className="touch-wide:!min-h-11">
          {t('Show all shortcuts')}</Button>
      </div>
    </section>
  );
}
