import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// Offline app (Task 15, ruling 3): the online-only buttons on real pages say "Needs internet" in the installed app
// offline (disabled + tooltip), and only there.
const env = vi.hoisted(() => ({ mode: 'tab' as 'installed' | 'tab' }));
vi.mock('../../lib/offline/mode', () => ({ offlineMode: () => env.mode, useOfflineMode: () => env.mode }));

import { DownloadPdfButton } from '../ui/DownloadPdfButton';
import { ExportMenu, MoreActionsMenu } from '../task-drawer/menus';
import { ActionMenu } from '../meeting/ActionMenu';
import { ConfirmRemoveButton } from '../meeting/kit';
import { BulkBar } from '../bulk/BulkBar';
import { bulkBarActions, type BarContext } from '../../lib/bulk-words';
import { TaskApproval } from '../approvals/TaskApproval';
import { NeedsInternetArea } from './NeedsInternet';
import type { ApiTask } from '../../api/tasks';

afterEach(() => {
  env.mode = 'tab';
  vi.restoreAllMocks();
});

const installedOffline = () => {
  env.mode = 'installed';
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
};

const expectNeedsInternet = (el: HTMLElement) => {
  expect(el).toHaveAttribute('aria-disabled', 'true');
  expect(el).toHaveAttribute('title', 'Needs internet');
};

describe('Needs internet on the online-only buttons (Task 15)', () => {
  it('Download PDF (7 pages): unavailable offline, the PDF is not asked for', async () => {
    installedOffline();
    const make = vi.fn(async () => new Blob());
    render(<DownloadPdfButton make={make} fallbackName="x.pdf" />);
    const button = screen.getByRole('button', { name: /PDF/ });
    expectNeedsInternet(button);
    expect(button).toHaveAccessibleDescription('Needs internet');
    await userEvent.click(button);
    expect(make).not.toHaveBeenCalled();
  });

  it('Download PDF in a normal tab offline: works as today', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    render(<DownloadPdfButton make={async () => new Blob()} fallbackName="x.pdf" />);
    expect(screen.getByRole('button', { name: /PDF/ })).not.toHaveAttribute('aria-disabled');
  });

  it('the task panel: Export, and in More actions move / merge / archive / duplicate say Needs internet', async () => {
    installedOffline();
    const onDuplicate = vi.fn();
    const onMerge = vi.fn();
    render(
      <>
        <ExportMenu onExport={vi.fn(async () => {})} />
        <MoreActionsMenu onExport={vi.fn(async () => {})} onDuplicate={onDuplicate} onMoveToProject={vi.fn()} moveUnavailable="Needs internet" onMerge={onMerge} mergeUnavailable="Needs internet" onArchive={vi.fn()} />
      </>,
    );
    const exportButton = screen.getByRole('button', { name: /Export/ });
    expectNeedsInternet(exportButton);
    await userEvent.click(exportButton);
    expect(screen.queryByRole('menuitem', { name: 'Excel (.xlsx)' })).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'More actions' }));
    const menu = screen.getByRole('menu', { name: 'More actions' });
    for (const name of [/Export as Excel/, /Export as PDF/, /Move to another project/, /Merge with other tasks/, /Archive/]) {
      const item = within(menu).getByRole('menuitem', { name });
      expect(item).toHaveAttribute('aria-disabled', 'true');
      expect(item).toHaveTextContent('Needs internet');
    }
    await userEvent.click(within(menu).getByRole('menuitem', { name: /Merge/ }));
    expect(onMerge).not.toHaveBeenCalled();
    // Fix round 1 (I-1): Duplicate too — its form reads the copy from the server.
    const duplicate = within(menu).getByRole('menuitem', { name: /Duplicate/ });
    expect(duplicate).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(duplicate);
    expect(onDuplicate).not.toHaveBeenCalled();
  });

  it('a meeting’s action menu: an item marked unavailable says why and does nothing', async () => {
    const onSelect = vi.fn();
    render(<ActionMenu label="More meeting actions" items={[{ label: 'Email minutes…', onSelect, unavailable: 'Needs internet' }]} />);
    await userEvent.click(screen.getByRole('button', { name: 'More meeting actions' }));
    const item = screen.getByRole('menuitem', { name: /Email minutes/ });
    expect(item).toHaveAttribute('aria-disabled', 'true');
    expect(item).toHaveTextContent('Needs internet');
    await userEvent.click(item);
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('removing a meeting note / action item / attendee: the ✕ says Needs internet and doesn’t ask', async () => {
    installedOffline();
    const onConfirm = vi.fn();
    render(<ConfirmRemoveButton label="Delete note" onConfirm={onConfirm} />);
    const remove = screen.getByRole('button', { name: 'Delete note' });
    expectNeedsInternet(remove);
    await userEvent.click(remove);
    expect(screen.queryByRole('group', { name: /Confirm/ })).toBeNull();
  });

  it('bulk actions: each one is unavailable offline, saying Needs internet', async () => {
    installedOffline();
    const onAction = vi.fn();
    const ctx: BarContext = { count: 3, projectIds: ['p1'], unknownProject: false, isAdmin: true, managedProjectIds: [], move: { canMove: true, reason: null }, merge: null };
    render(<BulkBar count={3} hidden={0} actions={bulkBarActions(ctx)} onAction={onAction} onClear={vi.fn()} />);
    const region = screen.getByRole('region', { name: 'Bulk actions' });
    const buttons = within(region).getAllByRole('button').filter((b) => b.getAttribute('aria-disabled') === 'true');
    expect(buttons.length).toBeGreaterThan(0);
    for (const b of buttons) expect(b).toHaveAttribute('title', 'Needs internet');
    await userEvent.click(buttons[0]!);
    expect(onAction).not.toHaveBeenCalled();
  });

  it('approval: Approve and Send back, and the Needs approval tick, need internet', async () => {
    installedOffline();
    const task = {
      id: 't1', key: 'ACME-4', title: 'Pressure test report', description: null, projectId: 'p1', columnId: 'review', columnCategory: 'REVIEW', position: 0,
      priority: 'NORMAL', startDate: null, dueDate: null, progress: 40, completedAt: null, createdAt: '2026-10-29T08:00:00Z', updatedAt: '2026-10-29T08:00:00Z', version: 3,
      needsApproval: true, approvalRequestedAt: '2026-12-11T06:00:00Z', approvalRequestedById: 'u2',
      approval: { canApprove: true, requestedBy: { id: 'u2', name: 'Sara' }, approvedBy: null, approverName: 'Omar' },
    } as ApiTask;
    const onApprove = vi.fn(async () => {});
    render(<TaskApproval task={task} onApprove={onApprove} onSendBack={vi.fn()} onSetNeedsApproval={vi.fn()} />);
    expectNeedsInternet(screen.getByRole('button', { name: /Approve/ }));
    expectNeedsInternet(screen.getByRole('button', { name: /Send back/ }));
    await userEvent.click(screen.getByRole('button', { name: /Approve/ }));
    expect(onApprove).not.toHaveBeenCalled();
    expect(screen.getByRole('switch', { name: 'Needs approval' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Needs approval' })).toHaveAccessibleDescription(/Needs internet/);
  });

  it('a whole online-only part (Final MOM, Describe, Manage categories, add attendee): disabled under a note', () => {
    installedOffline();
    render(
      <NeedsInternetArea>
        <button type="button">Draft with AI</button>
      </NeedsInternetArea>,
    );
    expect(screen.getByRole('button', { name: 'Draft with AI' })).toBeDisabled();
    expect(screen.getByText('Needs internet')).toBeInTheDocument();
  });

  it('the same part online: unchanged', () => {
    env.mode = 'installed';
    render(
      <NeedsInternetArea>
        <button type="button">Draft with AI</button>
      </NeedsInternetArea>,
    );
    expect(screen.getByRole('button', { name: 'Draft with AI' })).toBeEnabled();
    expect(screen.queryByText('Needs internet')).toBeNull();
  });
});
