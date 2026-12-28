import { describe, it, expect } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { fireEvent, render, screen } from '@testing-library/react';
import { SidebarBody, type SidebarProps } from './Sidebar';
import { canOpenNav, matchNavCommands } from '../lib/commands';

/**
 * Owner, 21 Dec 2026: the menu reviewed for every role. Each kind of person's whole menu, section by section — a page
 * that appears, disappears or moves for someone shows up here.
 */
const NONE = { reports: false, management: false };

/** The menu as sections: { Workspace: [...], …, Manage: ['Reporting: Management, Reports', …] } (small groups opened). */
function menuOf(props: SidebarProps): Record<string, string[]> {
  const { container, unmount } = render(
    <MemoryRouter>
      <SidebarBody {...props} />
    </MemoryRouter>,
  );
  for (const b of screen.queryAllByRole('button', { expanded: false })) fireEvent.click(b);
  const out: Record<string, string[]> = {};
  for (const list of container.querySelectorAll('.flex.flex-col.gap-0\\.5')) {
    if (list.parentElement?.hasAttribute('data-subgroup')) continue;
    const name = list.previousElementSibling?.textContent ?? '';
    out[name] = [...list.children].map((c) => {
      const inner = c.querySelector('button') ? [...c.querySelectorAll('a')].map((a) => a.textContent) : null;
      return inner ? `${c.querySelector('button')!.textContent}: ${inner.join(', ')}` : (c.textContent ?? '');
    });
  }
  unmount();
  return out;
}

const EVERYONE = {
  Workspace: ['Dashboard', 'My Tasks', 'My Action Items', 'Bookmarks', 'Starred'],
  Projects: ['Projects', 'Kanban Board', 'Calendar', 'Timeline', 'Workload', 'Templates'],
  Meetings: ['Meetings', 'Decisions', 'Rooms'],
  People: ['Departments', 'My performance', 'Learning Hub'],
  Communication: ['Chat', 'MICO AI', 'Notifications', 'Activity'],
};

describe('the left menu, role by role', () => {
  it('an employee: the five sections, no Manage and no Admin', () => {
    expect(menuOf({ isAdmin: false })).toEqual(EVERYONE);
  });

  it('someone who runs a project: Management too — alone, so not inside a menu of one', () => {
    expect(menuOf({ isAdmin: false, canLead: true })).toEqual({ ...EVERYONE, Manage: ['Management'] });
  });

  it('a report writer or reviewer: Monthly reports; on a distribution list too: both, under Reporting', () => {
    expect(menuOf({ isAdmin: false, monthlyMenu: { ...NONE, reports: true } })).toEqual({ ...EVERYONE, Manage: ['Monthly reports'] });
    expect(menuOf({ isAdmin: false, monthlyMenu: { reports: true, management: true } })).toEqual({ ...EVERYONE, Manage: ['Reporting: Monthly reports, Management reports'] });
  });

  it('an Appreciation manager: Appreciations in Manage', () => {
    expect(menuOf({ isAdmin: false, appreciations: true })).toEqual({ ...EVERYONE, Manage: ['Appreciations'] });
  });

  it('a company Manager: Reporting, Room approvals, Automatic rules, Birthdays — no Admin', () => {
    expect(menuOf({ isAdmin: false, companyManager: true, canLead: true })).toEqual({
      ...EVERYONE,
      Manage: ['Reporting: Management, Reports', 'Room approvals', 'Automatic rules', 'Birthdays'],
    });
  });

  it('an administrator: everything of theirs in Admin, and no Manage', () => {
    expect(menuOf({ isAdmin: true, canLead: true, appreciations: true, monthlyMenu: { reports: true, management: true } })).toEqual({
      ...EVERYONE,
      Admin: [
        'User Management',
        'Third Party: Clients, Guest contacts',
        'Celebrations: Birthdays, Appreciations',
        'Reporting: Management, Reports, Monthly reports, Management reports, Monthly reports setup, Learning Hub tracking',
        'Meeting rooms: Manage rooms, Room approvals',
        'AI Management',
        'System Usage',
        'Backups',
        'System Settings',
      ],
    });
  });

  it('an administrator in Manager View: Management and Reports only — not Birthdays, whose page it closes', () => {
    expect(menuOf({ isAdmin: true, adminMenu: false, canLead: true })).toEqual({ ...EVERYONE, Manage: ['Reporting: Management, Reports'] });
  });

  it('rooms turned off: no rooms page anywhere', () => {
    expect(menuOf({ isAdmin: false, companyManager: true, roomsEnabled: false })).toEqual({
      ...EVERYONE,
      Meetings: ['Meetings', 'Decisions'],
      Manage: ['Reporting: Management, Reports', 'Automatic rules', 'Birthdays'],
    });
  });
});

describe('the search’s “Go to” offers the same pages as the menu', () => {
  const offered = (q: string, who: { admin?: boolean; manager?: boolean; leads?: boolean; rooms?: boolean; appreciations?: boolean; managerView?: boolean } = {}) => {
    const access = { settingsAdmin: !!who.admin && !who.managerView, companyManager: !!who.manager, roomsEnabled: who.rooms !== false, appreciations: !!who.appreciations };
    return matchNavCommands(q, !!who.admin, who.leads ?? !!who.admin, !!who.manager).filter((c) => canOpenNav(c.to, access)).map((c) => c.to);
  };

  it('every page of everyone’s menu is found by its name', () => {
    for (const [q, to] of [['meetings', '/meetings'], ['rooms', '/rooms'], ['learning hub', '/training'], ['my performance', '/performance'], ['my action items', '/my-action-items'], ['bookmarks', '/bookmarks'], ['starred', '/starred']] as const) {
      expect(offered(q)[0], q).toBe(to);
    }
  });

  it('a Manager is offered Birthdays, Room approvals and Automatic rules; an employee and Manager View are not', () => {
    for (const [q, to] of [['birthdays', '/admin/birthdays'], ['room approvals', '/admin/room-approvals'], ['automatic rules', '/admin/settings/rules']] as const) {
      expect(offered(q, { manager: true }), q).toContain(to);
      expect(offered(q), q).not.toContain(to);
      expect(offered(q, { admin: true, managerView: true }), q).not.toContain(to);
    }
  });

  it('no administrator’s page is offered to anyone else', () => {
    const own = ['/admin/birthdays', '/admin/room-approvals', '/admin/settings/rules'];
    expect(offered('').filter((to) => to.startsWith('/admin/'))).toEqual([]);
    expect(offered('', { manager: true, leads: true }).filter((to) => to.startsWith('/admin/')).sort()).toEqual([...own].sort());
    expect(offered('', { admin: true })).toContain('/admin/clients');
  });

  it('rooms turned off: no rooms page; Appreciations only for its managers; the Recycle Bin for people who run a project', () => {
    expect(offered('room', { admin: true, rooms: false }).filter((to) => to.includes('room'))).toEqual([]);
    expect(offered('appreciations')).not.toContain('/admin/appreciations');
    expect(offered('appreciations', { appreciations: true })).toContain('/admin/appreciations');
    expect(offered('recycle bin')).toEqual([]);
    expect(offered('recycle bin', { leads: true })).toEqual(['/recycle-bin']);
  });
});
