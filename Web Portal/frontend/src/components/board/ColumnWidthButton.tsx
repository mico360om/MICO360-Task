import { BOARD_COLUMN_WIDTHS, useBoardColumnWidth, useSetAppearance, useSidebarCollapsed, type BoardColumnWidth } from '../../lib/appearance';
import { Segmented } from '../ui/Segmented';
import { ChoiceMenu } from '../ui/ChoiceMenu';
import { msg, t } from '../../lib/i18n';

/** 1.23.8 The words of the board's column width (the board's button and Settings → Appearance). */
export const COLUMN_WIDTH_WORDS = {
  label: msg('Column width'),
  hint: msg('Narrow fits more of the board’s columns side by side; wide gives each card more room.'),
  failed: msg('Couldn’t save that change. Please try again.'),
  names: { narrow: msg('Narrow'), normal: msg('Normal'), wide: msg('Wide') } as Record<BoardColumnWidth, string>,
} as const;

/** 1.23.8 The words of the side menu's fold (Settings → Appearance; the menu's own « button says the same). */
export const SIDEBAR_WORDS = {
  label: msg('Side menu'),
  hint: msg('Icons only gives the page more room (computers; tablets always show icons).'),
  full: msg('Full'),
  icons: msg('Icons only'),
  failed: msg('Couldn’t save that change. Please try again.'),
} as const;

/** Three columns, narrow to wide. */
const Icon = ({ w, size = 16 }: { w: BoardColumnWidth; size?: number }) => {
  const bars = w === 'narrow' ? [3, 8.5, 14, 19.5] : w === 'normal' ? [3, 10.5, 18] : [3, 13.5];
  const width = w === 'narrow' ? 3.5 : w === 'normal' ? 5 : 7.5;
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
      {bars.map((x) => <rect key={x} x={x} y="4" width={width} height="16" rx="1.2" />)}
    </svg>
  );
};

/**
 * The board's "Column width" button (beside the view switch, board view only): Narrow · Normal · Wide, the
 * person's own, saved on their account (lib/appearance). A column is at least that wide; columns still
 * share any room left over, so a board with few columns fills the window whatever the choice.
 */
export function ColumnWidthButton() {
  const width = useBoardColumnWidth();
  const { change, failed } = useSetAppearance();
  return (
    <span data-column-width-button className="relative inline-flex flex-none items-center">
      <span className="inline-flex items-center rounded-xl border border-line bg-surface p-0.5">
        <ChoiceMenu<BoardColumnWidth>
          label={t('Column width: {width}', { width: t(COLUMN_WIDTH_WORDS.names[width]) })}
          menuLabel={t(COLUMN_WIDTH_WORDS.label)}
          value={width}
          icon={<Icon w={width} />}
          choices={BOARD_COLUMN_WIDTHS.map((w) => ({ value: w, label: t(COLUMN_WIDTH_WORDS.names[w]), icon: <Icon w={w} size={15} /> }))}
          onChoose={(w) => change({ boardColumnWidth: w })}
        />
      </span>
      {failed ? (
        <span role="alert" className="absolute end-0 top-full z-10 mt-1 whitespace-nowrap rounded-lg border border-danger/30 bg-danger-soft px-2 py-1 text-xs font-medium text-danger shadow-soft">
          {t(COLUMN_WIDTH_WORDS.failed)}
        </span>
      ) : null}
    </span>
  );
}

/** Settings → Appearance: Column width (the board's button says the same). */
export function ColumnWidthSetting() {
  const width = useBoardColumnWidth();
  const { change, failed } = useSetAppearance();
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
      <div className="min-w-0 max-w-xl">
        <div className="text-sm font-medium text-ink">{t(COLUMN_WIDTH_WORDS.label)}</div>
        <div className="text-xs text-ink-2">{t(COLUMN_WIDTH_WORDS.hint)}</div>
        {failed ? <p role="alert" className="mt-1 text-xs font-medium text-danger">{t(COLUMN_WIDTH_WORDS.failed)}</p> : null}
      </div>
      <Segmented label={t(COLUMN_WIDTH_WORDS.label)} value={width} options={BOARD_COLUMN_WIDTHS.map((w) => ({ value: w, label: t(COLUMN_WIDTH_WORDS.names[w]) }))} onPick={(w) => change({ boardColumnWidth: w })} />
    </div>
  );
}

/** Settings → Appearance: the side menu, Full or Icons only (the menu's « / » button says the same). */
export function SidebarSetting() {
  const folded = useSidebarCollapsed();
  const { change, failed } = useSetAppearance();
  return (
    <div className="flex flex-wrap items-center justify-between gap-4 border-t border-line pt-4">
      <div className="min-w-0 max-w-xl">
        <div className="text-sm font-medium text-ink">{t(SIDEBAR_WORDS.label)}</div>
        <div className="text-xs text-ink-2">{t(SIDEBAR_WORDS.hint)}</div>
        {failed ? <p role="alert" className="mt-1 text-xs font-medium text-danger">{t(SIDEBAR_WORDS.failed)}</p> : null}
      </div>
      <Segmented
        label={t(SIDEBAR_WORDS.label)}
        value={folded ? 'icons' : 'full'}
        options={[
          { value: 'full', label: t(SIDEBAR_WORDS.full) },
          { value: 'icons', label: t(SIDEBAR_WORDS.icons) },
        ]}
        onPick={(v) => change({ sidebarCollapsed: v === 'icons' })}
      />
    </div>
  );
}
