import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { dialogLayer, dialogPanel, TWO_COLUMNS_QUERY, type DialogSize } from './dialog-size';

const classes = (s: string) => s.split(/\s+/).filter(Boolean);

describe('the one window size scale (1.22)', () => {
  it('small windows stay narrow: a question 384px, a short prompt 448px — a centred card on every screen', () => {
    expect(classes(dialogPanel('confirm'))).toContain('max-w-sm');
    expect(classes(dialogPanel('small'))).toContain('max-w-md');
    for (const size of ['confirm', 'small'] as DialogSize[]) {
      expect(classes(dialogPanel(size))).toContain('max-h-[calc(var(--visible-height)-2rem)]');
      expect(classes(dialogPanel(size))).not.toContain('h-full');
      expect(classes(dialogLayer(size))).toEqual(expect.arrayContaining(['above-keyboard', 'fixed', 'inset-0', 'p-4']));
    }
  });

  it('a normal form is 720px; a big form 720px on a tablet and 960px from 1024px', () => {
    expect(classes(dialogPanel('form'))).toContain('sm:max-w-[45rem]');
    expect(classes(dialogPanel('form'))).not.toContain('lg:max-w-[60rem]');
    expect(classes(dialogPanel('wide'))).toEqual(expect.arrayContaining(['sm:max-w-[45rem]', 'lg:max-w-[60rem]']));
    expect(TWO_COLUMNS_QUERY).toBe('(min-width: 64em)');
  });

  it('12 Dec 2026: a very big form (Manage account) is up to min(1280px, 94vw) wide from 768px and nearly the screen’s height', () => {
    const panel = classes(dialogPanel('xwide'));
    expect(panel).toEqual(expect.arrayContaining(['sm:max-w-[45rem]', 'md:max-w-[min(80rem,94vw)]', 'md:h-[min(92vh,calc(var(--visible-height)-2rem))]']));
    expect(classes(dialogLayer('xwide'))).toContain('sm:p-4');
  });

  it('forms are a centred card from 640px, never taller than the window', () => {
    for (const size of ['form', 'wide', 'xwide'] as DialogSize[]) {
      const panel = classes(dialogPanel(size));
      expect(panel).toEqual(expect.arrayContaining(['w-full', 'sm:max-h-[calc(var(--visible-height)-2rem)]']));
      const layer = classes(dialogLayer(size));
      expect(layer).toEqual(expect.arrayContaining(['above-keyboard', 'fixed', 'inset-0', 'sm:p-4', 'sm:items-center']));
      expect(layer).not.toContain('p-4');
    }
  });

  it('phone app (15 Dec 2026): on a phone every window is a bottom sheet — full width, rounded only at the top, rising from the foot, above the home bar', () => {
    for (const size of ['confirm', 'small', 'form', 'wide', 'xwide'] as DialogSize[]) {
      const panel = classes(dialogPanel(size));
      expect(panel).toEqual(expect.arrayContaining(['w-full', 'max-sm:rounded-t-2xl', 'max-sm:rounded-b-none', 'max-sm:animate-sheet-in', 'max-sm:max-h-[calc(var(--visible-height)-0.75rem)]']));
      // As tall as it needs (it used to fill the screen).
      expect(panel).not.toContain('h-full');
      const layer = classes(dialogLayer(size));
      expect(layer).toContain('max-sm:pb-[env(safe-area-inset-bottom)]');
      expect(layer.some((c) => c === 'items-end' || c === 'max-sm:items-end')).toBe(true);
    }
    expect(classes(dialogPanel('confirm'))).toContain('max-sm:max-w-none');
    expect(classes(dialogLayer('confirm'))).toEqual(expect.arrayContaining(['max-sm:p-0', 'max-sm:justify-items-stretch']));
  });
});

// Every window sizes itself from the scale — no window picks its own width. Panels that are not
// windows on the scale: side panels and sheets, the phone menu, picture viewers and the calendar's
// bottom sheets.
const NOT_ON_THE_SCALE = new Set([
  // 1.28: the door screen's PIN pad / QR code over its own full-screen view (a tablet at a door, not a window).
  // Door screen templates (Dec 2026): that PIN pad / QR window, now shared by every template.
  'components/rooms/door/DoorDialog.tsx',
  // Owner, 5 Dec 2026: the door's Next 7 days list, over the door screen's whole view (a tablet at a door).
  'components/rooms/door/DoorWeekView.tsx',
  // Door designs pass (16 Dec 2026): the floor plan shown big over the door screen (Split + Clock + Layout).
  'components/rooms/door/templates/room-layout.tsx',
  // Owner request (4 Dec 2026): View tablet screen — a large window that scales a whole 1280 × 800 tablet screen to fit.
  'components/rooms/RoomScreenView.tsx',
  'components/AppShell.tsx',
  // 1.23.8: the phone's menu and a tablet's unfolded menu, sliding in from the left (a side panel).
  'components/MenuDrawer.tsx',
  'components/chat/parts.tsx',
  // Owner, 31 Dec 2026: the project chat, a floating window in the bottom corner that leaves the page usable (full screen on a phone).
  'components/project-chat/ProjectChat.tsx',
  // 27 Dec 2026: a project's photo at its full size (a picture viewer, like the chat's).
  'components/project-photos/PhotoViewer.tsx',
  'components/management/ItemsSheet.tsx',
  // Project KPIs: the list behind a KPI's number, a side sheet like the Management page's.
  'components/kpis/KpiItemsSheet.tsx',
  // 1.34.0 Room booking report: a booking's history, a side panel from the right like the KPI sheet.
  'components/rooms/RoomBookingHistoryPanel.tsx',
  'components/task-drawer/attachments.tsx',
  'components/TaskDrawer.tsx',
  'components/TaskDrawerContainer.tsx',
  // Recycle Bin: a deleted task in the task panel (the side panel's content, read-only).
  'components/recycle-bin/DeletedTaskPanel.tsx',
  'components/calendar/dialogs.tsx',
  'components/shortcuts/ShortcutProvider.tsx',
  'pages/MicoAiPage.tsx',
  // 1.23.7 Preview as client: the whole Client portal, full screen (a page shown in a layer, not a form).
  'components/portal/ClientPreviewDialog.tsx',
  // Training Center: the first-time tour's card, placed beside the part of the page it points at (a popover).
  'components/training/TourDialog.tsx',
  // Bulk changes: the phone's sheet of actions, rising from the foot of the screen (a sheet).
  'components/bulk/BulkBar.tsx',
  // 1.23.35 Learning Hub: the certificate full size, a picture viewer over the whole screen (owner: tap to enlarge).
  'components/training/CertificateFullSize.tsx',
  // 1.23.36 Learning Hub lessons: "Lessons in this module" on a phone, rising from the foot of the screen (a sheet).
  'components/training/LessonNav.tsx',
  // Backup and recovery (23 Dec 2026): "The site is being restored" covers the whole page while the server is paused (a full-page screen, not a window).
  'components/SiteRestoringScreen.tsx',
]);
const src = resolve(__dirname, '../..');
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(join(dir, e.name)) : /\.tsx$/.test(e.name) && !/\.test\.tsx$/.test(e.name) ? [join(dir, e.name)] : [],
  );

describe('windows use the scale', () => {
  const windows = files(src)
    .map((f) => ({ at: relative(src, f).replace(/\\/g, '/'), text: readFileSync(f, 'utf8') }))
    .filter((f) => /aria-modal="true"/.test(f.text) && !NOT_ON_THE_SCALE.has(f.at));

  it('there are windows to check', () => {
    expect(windows.length).toBeGreaterThanOrEqual(20);
  });

  it.each(windows.map((w) => [w.at, w.text]))('%s takes its size and its layer from the scale', (_at, text) => {
    expect(text).toMatch(/dialogPanel\(('(confirm|small|form|wide|xwide)'|size)/);
    expect(text).toMatch(/dialogLayer\(('(confirm|small|form|wide|xwide)'|size)/);
    // …and no width of its own beside it.
    const own = text.split('\n').filter((line) => /animate-scale-in/.test(line) && /\b(sm:|md:|lg:)?max-w-(sm|md|lg|xl|2xl|3xl|4xl|\[)/.test(line));
    expect(own).toEqual([]);
  });
});
