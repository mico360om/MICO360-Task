import { describe, it, expect, vi, afterEach } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { Sidebar } from './Sidebar';

function renderSidebar(isAdmin: boolean, path = '/', chatUnread = 0, canLead = false) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Sidebar isAdmin={isAdmin} chatUnread={chatUnread} canLead={canLead} />
    </MemoryRouter>,
  );
}

describe('Sidebar', () => {
  it('shows the core navigation for every user', () => {
    renderSidebar(false);
    expect(screen.getByRole('link', { name: /dashboard/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /kanban board/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /my tasks/i })).toBeInTheDocument();
  });

  it('puts Timeline and Workload right after Calendar, for everyone', () => {
    renderSidebar(false);
    const names = screen.getAllByRole('link').map((l) => l.textContent);
    const at = names.indexOf('Calendar');
    expect(names.slice(at, at + 3)).toEqual(['Calendar', 'Timeline', 'Workload']);
    expect(screen.getByRole('link', { name: 'Timeline' })).toHaveAttribute('href', '/timeline');
    expect(screen.getByRole('link', { name: 'Workload' })).toHaveAttribute('href', '/workload');
  });

  it('1.25.0: shows Bookmarks in the Workspace group to every user, after My Action Items', () => {
    renderSidebar(false);
    const names = screen.getAllByRole('link').map((l) => l.textContent);
    expect(names[names.indexOf('My Action Items') + 1]).toBe('Bookmarks');
    expect(screen.getByRole('link', { name: 'Bookmarks' })).toHaveAttribute('href', '/bookmarks');
  });

  it('shows Templates in the Projects group to every user, after Workload', () => {
    renderSidebar(false);
    const names = screen.getAllByRole('link').map((l) => l.textContent);
    expect(names[names.indexOf('Workload') + 1]).toBe('Templates');
    expect(screen.getByRole('link', { name: 'Templates' })).toHaveAttribute('href', '/templates');
  });

  it('shows MICO AI to every user', () => {
    renderSidebar(false);
    expect(screen.getByRole('link', { name: 'MICO AI' })).toHaveAttribute('href', '/mico-ai');
  });

  it('hides admin-only items from employees', () => {
    renderSidebar(false);
    expect(screen.queryByRole('link', { name: /user management/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /audit logs/i })).not.toBeInTheDocument();
    // Reports is admin-only on the API, so employees never see a link that can't open.
    expect(screen.queryByRole('link', { name: /reports/i })).not.toBeInTheDocument();
  });

  it('shows admin-only items to admins', () => {
    renderSidebar(true);
    expect(screen.getByRole('link', { name: /user management/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /ai management/i })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /system settings/i })).toBeInTheDocument();
    // Owner, 13 Nov: Audit Logs is in the account menu now (ProfileMenu.moves.test).
    expect(screen.queryByRole('link', { name: /audit logs/i })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Reporting' }));
    expect(screen.getByRole('link', { name: /^reports$/i })).toBeInTheDocument();
    // Monthly reports (20 Dec 2026): the setup is in the Admin group.
    expect(screen.getByRole('link', { name: 'Monthly reports setup' })).toHaveAttribute('href', '/admin/monthly-reports');
  });
});

describe('Sidebar: the Admin menu', () => {
  const adminLabels = () => {
    const names = Array.from(document.querySelectorAll('nav a, nav button')).map((l) => l.textContent?.trim());
    return names.slice(names.indexOf('User Management'), names.indexOf('System Settings') + 1);
  };

  it('owner, 13 Nov: User Management, Third Party (Clients, Guest contacts), AI Management, System Settings', () => {
    renderSidebar(true, '/admin/clients');
    expect(adminLabels()).toEqual(['User Management', 'Third Party', 'Clients', 'Guest contacts', 'Celebrations', 'Reporting', 'Meeting rooms', 'AI Management', 'System Usage', 'Backups', 'System Settings']);
    expect(screen.getByRole('link', { name: 'Clients' })).toHaveAttribute('href', '/admin/clients');
    // Companies is inside System Settings now (SystemSettingsPage.test).
    expect(screen.queryByRole('link', { name: 'Companies' })).toBeNull();
  });

  it('has Guest contacts under Third Party, linking to its page', () => {
    renderSidebar(true, '/admin/guests');
    expect(screen.getByRole('link', { name: 'Guest contacts' })).toHaveAttribute('href', '/admin/guests');
  });

  it('employees have no Companies, Clients or Guest contacts link', () => {
    renderSidebar(false);
    expect(screen.queryByRole('link', { name: 'Companies' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Clients' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Guest contacts' })).not.toBeInTheDocument();
  });
});

describe('Sidebar: the Management page', () => {
  it('is shown to administrators and to the people who run a project, before Reports', () => {
    renderSidebar(true);
    fireEvent.click(screen.getByRole('button', { name: 'Reporting' }));
    const names = screen.getAllByRole('link').map((l) => l.textContent);
    expect(names[names.indexOf('Management') + 1]).toBe('Reports');
    expect(screen.getByRole('link', { name: 'Management' })).toHaveAttribute('href', '/management');
  });

  it('a project runner (not an admin) sees it, without Reports', () => {
    renderSidebar(false, '/', 0, true);
    expect(screen.getByRole('link', { name: 'Management' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /reports/i })).not.toBeInTheDocument();
  });

  it('anyone else has no link', () => {
    renderSidebar(false);
    expect(screen.queryByRole('link', { name: 'Management' })).not.toBeInTheDocument();
  });
});

describe('Sidebar on a short screen', () => {
  const originalRect = Element.prototype.getBoundingClientRect;
  const originalScroll = Element.prototype.scrollIntoView;
  afterEach(() => {
    Element.prototype.getBoundingClientRect = originalRect;
    Element.prototype.scrollIntoView = originalScroll;
  });

  const rect = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 240, width: 240, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

  it('scrolls the list so the link of the current page is in view', () => {
    // The list scrolls when the window is short: the page you are on must not hide below the fold.
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.classList.contains('overflow-y-auto')) return rect(64, 500);
      if (this.getAttribute('aria-current') === 'page') return rect(620, 656);
      return rect(0, 0);
    };
    renderSidebar(true, '/admin/settings');
    const list = screen.getByRole('link', { name: /system settings/i }).closest('.overflow-y-auto')!;
    expect(list.scrollTop).toBeGreaterThanOrEqual(156); // 656 - 500: the link's bottom edge reaches the list's
  });

  it('scrolls again when a link appears above it later (Management, once access is known)', () => {
    // The current link starts in view; the Management link then arrives and pushes it below the fold.
    let linkTop = 440;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.classList.contains('overflow-y-auto')) return rect(64, 500);
      if (this.getAttribute('aria-current') === 'page') return rect(linkTop, linkTop + 36);
      return rect(0, 0);
    };
    const view = render(
      <MemoryRouter initialEntries={['/activity']}>
        <Sidebar isAdmin={false} canLead={false} />
      </MemoryRouter>,
    );
    const list = screen.getByRole('link', { name: /activity/i }).closest('.overflow-y-auto')!;
    expect(list.scrollTop).toBe(0);
    linkTop = 480; // now 516 at the bottom, below the list's 500
    view.rerender(
      <MemoryRouter initialEntries={['/activity']}>
        <Sidebar isAdmin={false} canLead />
      </MemoryRouter>,
    );
    expect(list.scrollTop).toBeGreaterThanOrEqual(16);
  });

  it('leaves the list alone when the current link is already visible', () => {
    Element.prototype.getBoundingClientRect = function (this: Element) {
      if (this.classList.contains('overflow-y-auto')) return rect(64, 500);
      if (this.getAttribute('aria-current') === 'page') return rect(100, 136);
      return rect(0, 0);
    };
    renderSidebar(true, '/dashboard');
    expect(screen.getByRole('link', { name: /dashboard/i }).closest('.overflow-y-auto')!.scrollTop).toBe(0);
  });

  it('does not use scrollIntoView, which would make Tab skip the "Skip to content" link in Chrome', () => {
    const spy = vi.fn();
    Element.prototype.scrollIntoView = spy;
    renderSidebar(true, '/admin/audit');
    expect(spy).not.toHaveBeenCalled();
  });

  describe('the unread badge on Chat', () => {
    it('shows the number of unread messages on the Chat icon, and says it to screen readers', () => {
      renderSidebar(false, '/dashboard', 3);
      const chat = screen.getByRole('link', { name: 'Chat, 3 unread messages' });
      expect(chat).toHaveAttribute('href', '/chat');
      const badge = chat.querySelector('[data-chat-badge]');
      expect(badge).toHaveTextContent('3');
      // The icon and its badge sit together; the number itself is not read twice.
      expect(badge).toHaveAttribute('aria-hidden', 'true');
      expect(badge!.parentElement!.querySelector('svg')).not.toBeNull();
    });

    it('shows 99+ above 99', () => {
      renderSidebar(false, '/dashboard', 150);
      expect(screen.getByRole('link', { name: 'Chat, 150 unread messages' }).querySelector('[data-chat-badge]')).toHaveTextContent('99+');
    });

    it('is hidden when nothing is unread', () => {
      renderSidebar(false, '/dashboard', 0);
      const chat = screen.getByRole('link', { name: 'Chat' });
      expect(chat.querySelector('[data-chat-badge]')).toBeNull();
    });

    it('stays readable on the highlighted Chat link while you are on the Chat page', () => {
      renderSidebar(false, '/chat', 2);
      const chat = screen.getByRole('link', { name: 'Chat, 2 unread messages' });
      expect(chat).toHaveAttribute('aria-current', 'page');
      // White with the dark brand ink: readable in the light and the dark theme.
      expect(chat.querySelector('[data-chat-badge]')).toHaveClass('bg-white', 'text-brand-ink');
    });

    it('is only on Chat', () => {
      renderSidebar(true, '/dashboard', 4);
      expect(document.querySelectorAll('[data-chat-badge]')).toHaveLength(1);
    });
  });

  it('marks the list as the scrolling part of the rail', () => {
    renderSidebar(true);
    const list = screen.getByRole('link', { name: /dashboard/i }).closest('.overflow-y-auto');
    expect(list).toHaveClass('scroll-shadows');
  });
});

describe('Sidebar: the Learning Hub', () => {
  it('is in the People group for everyone, after My performance, opening My learning', () => {
    render(
      <MemoryRouter>
        <Sidebar isAdmin={false} />
      </MemoryRouter>,
    );
    const names = screen.getAllByRole('link').map((l) => l.textContent);
    expect(names[names.indexOf('My performance') + 1]).toBe('Learning Hub');
    expect(screen.getByRole('link', { name: 'Learning Hub' })).toHaveAttribute('href', '/training');
    expect(document.querySelector('[data-training-badge]')).toBeNull();
  });

  it('a red count when training is overdue, said in its name', () => {
    render(
      <MemoryRouter>
        <Sidebar isAdmin={false} trainingOverdue={2} />
      </MemoryRouter>,
    );
    const link = screen.getByRole('link', { name: 'Learning Hub, 2 overdue' });
    expect(link.querySelector('[data-training-badge]')).toHaveTextContent('2');
    expect(link.querySelector('[data-training-badge]')!.className).toContain('bg-overdue');
  });

  it('the first-time tour finds the menu and its parts', () => {
    render(
      <MemoryRouter>
        <Sidebar isAdmin={false} />
      </MemoryRouter>,
    );
    expect(document.querySelector('[data-tour="menu"]')).not.toBeNull();
    expect(document.querySelector('[data-tour="my-tasks"]')).toHaveAttribute('href', '/my-tasks');
    expect(document.querySelector('[data-tour="board"]')).toHaveAttribute('href', '/board');
    expect(document.querySelector('[data-tour="training"]')).toHaveAttribute('href', '/training');
  });
});

// Owner, 21 Dec 2026: "like Birthday keep it inside, no need on the main menu".
describe('Sidebar: an administrator’s birthdays and reports are inside the Admin group', () => {
  const monthly = { reports: true, management: true };
  const show = (props: Partial<Parameters<typeof Sidebar>[0]> = {}, path = '/dashboard') =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Sidebar isAdmin canLead monthlyMenu={monthly} {...props} />
      </MemoryRouter>,
    );
  const links = () => screen.getAllByRole('link').map((l) => l.textContent);
  const INSIDE = ['Birthdays', 'Management', 'Reports', 'Monthly reports', 'Management reports'];

  it('none of them in the main list; each once, in its group', () => {
    show();
    for (const n of INSIDE) expect(links()).not.toContain(n);
    fireEvent.click(screen.getByRole('button', { name: 'Celebrations' }));
    fireEvent.click(screen.getByRole('button', { name: 'Reporting' }));
    for (const n of INSIDE) expect(links().filter((l) => l === n)).toHaveLength(1);
    // Not said to manage appreciations (yet): Birthdays alone.
    expect(links()).not.toContain('Appreciations');
  });

  it('the group of the page you are on is open, that page marked', () => {
    show({}, '/admin/birthdays');
    expect(screen.getByRole('button', { name: 'Celebrations' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('link', { name: 'Birthdays' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('button', { name: 'Reporting' })).toHaveAttribute('aria-expanded', 'false');
  });

  it('a company Manager has them in Manage; Manager View has all but Birthdays, whose page it closes', () => {
    const { unmount } = show({ adminMenu: false });
    expect(links()).toEqual(expect.arrayContaining(INSIDE.filter((n) => n !== 'Birthdays')));
    expect(links()).not.toContain('Birthdays');
    unmount();
    show({ isAdmin: false, companyManager: true });
    expect(links()).toEqual(expect.arrayContaining(INSIDE));
    expect(screen.getByRole('button', { name: 'Reporting' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('button', { name: 'Celebrations' })).toBeNull();
  });
});

// 1.24.0 Employee Appreciation: the Admin group gains Appreciations for whoever may manage them.
describe('Sidebar: Appreciations', () => {
  const show = (isAdmin: boolean, appreciations: boolean, adminMenu = isAdmin) =>
    render(
      <MemoryRouter>
        <Sidebar isAdmin={isAdmin} adminMenu={adminMenu} appreciations={appreciations} />
      </MemoryRouter>,
    );
  it('an Appreciation manager (not an administrator) sees Appreciations in Manage, and no Admin group', () => {
    show(false, true);
    expect(screen.getByRole('link', { name: 'Appreciations' })).toHaveAttribute('href', '/admin/appreciations');
    expect(screen.queryByRole('link', { name: 'User Management' })).not.toBeInTheDocument();
  });
  it('an administrator sees it after the other Admin pages; an employee never', () => {
    show(true, true);
    fireEvent.click(screen.getByRole('button', { name: 'Celebrations' }));
    const names = screen.getAllByRole('link').map((l) => l.textContent);
    expect(names.indexOf('Appreciations')).toBeGreaterThan(names.indexOf('User Management'));
  });
  it('nobody else sees it (and no Admin group)', () => {
    show(false, false);
    expect(screen.queryByRole('link', { name: 'Appreciations' })).not.toBeInTheDocument();
    expect(screen.queryByText('Admin')).not.toBeInTheDocument();
  });
});

describe('1.24.5: the KPI pages highlight only their own menu item', () => {
  const current = () => screen.queryAllByRole('link').filter((l) => l.getAttribute('aria-current') === 'page').map((l) => l.getAttribute('data-rail-label') ?? l.textContent);

  it('My performance (/performance): My performance alone', () => {
    renderSidebar(true, '/performance', 0, true);
    expect(current()).toEqual(['My performance']);
  });

  it('another person’s KPIs (/performance/<id>): not My performance — nothing in the menu is that page', () => {
    renderSidebar(true, '/performance/u-sara', 0, true);
    expect(current()).toEqual([]);
  });

  // 1.24.6 (owner, 24 Nov: "the page they came from"): the item you opened it from is lit (not aria-current: it isn't that page).
  const lit = () => screen.queryAllByRole('link').filter((l) => /bg-brand-gradient/.test(l.className)).map((l) => l.getAttribute('data-rail-label') ?? l.textContent);
  const at = (state: unknown) =>
    render(
      <MemoryRouter initialEntries={[{ pathname: '/performance/u-sara', state }]}>
        <Sidebar isAdmin chatUnread={0} canLead />
      </MemoryRouter>,
    );

  it('opened from Workload: Workload is lit, marked as where you came from', () => {
    at({ kpiFrom: '/workload' });
    expect(lit()).toEqual(['Workload']);
    expect(current()).toEqual([]);
    expect(screen.getByRole('link', { name: 'Workload' })).toHaveAttribute('data-came-from', 'true');
  });

  it('opened from a project’s members: Projects is lit', () => {
    at({ kpiFrom: '/projects' });
    expect(lit()).toEqual(['Projects']);
  });

  it('no or an unknown origin (a typed address, an old link): Workload, the team’s KPIs list', () => {
    const { unmount } = at(null);
    expect(lit()).toEqual(['Workload']);
    unmount();
    at({ kpiFrom: '/admin/settings' });
    expect(lit()).toEqual(['Workload']);
  });

  it('12 Dec 2026: opened from User Management or Reports: that item is lit', () => {
    const { unmount } = at({ kpiFrom: '/admin/users' });
    expect(lit()).toEqual(['User Management']);
    unmount();
    at({ kpiFrom: '/reports' });
    expect(lit()).toEqual(['Reports']);
  });

  it('my own page and other pages light nothing extra', () => {
    const { unmount } = renderSidebar(true, '/performance', 0, true);
    expect(lit()).toEqual(['My performance']);
    unmount();
    renderSidebar(true, '/projects/p1', 0, true);
    expect(lit()).toEqual(['Projects']);
  });

  it('KPI targets (/admin/settings/kpis): System Settings alone', () => {
    renderSidebar(true, '/admin/settings/kpis', 0, true);
    expect(current()).toEqual(['System Settings']);
  });

  it('a project’s KPIs tab and Management: their own items alone', () => {
    const { unmount } = renderSidebar(true, '/projects/p1', 0, true);
    expect(current()).toEqual(['Projects']);
    unmount();
    renderSidebar(true, '/management', 0, true);
    expect(current()).toEqual(['Management']);
  });
});
