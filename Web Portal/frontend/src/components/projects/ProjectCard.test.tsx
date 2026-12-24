import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { ProjectCard, type ProjectCardProps } from './ProjectCard';
import type { ProjectOverviewWithHealth, ProjectStats } from '../../api/projects';

const NOW = new Date('2026-10-23T10:00:00Z'); // Friday, 14:00 in Muscat
const TODAY = '2026-10-23';
const person = (id: string, name: string) => ({ id, name, avatarUrl: null });

function project(extra: Partial<Omit<ProjectOverviewWithHealth, 'stats'>> & { stats?: Partial<ProjectStats> } = {}): ProjectOverviewWithHealth {
  const { stats, ...rest } = extra;
  return {
    id: 'p1',
    code: 'RIG',
    number: 'C-2041',
    name: 'Rig Inspection Portal',
    clientName: 'Northwind Trading',
    status: 'ACTIVE',
    color: '#3A6EA5',
    icon: null,
    imageUrl: null,
    ownerId: 'u1',
    targetDate: '2026-11-30T00:00:00.000Z',
    owner: person('u1', 'Sara Ahmed'),
    team: [person('u1', 'Sara Ahmed'), person('u2', 'Omar Said')],
    teamCount: (rest.team ?? [person('u1', 'Sara Ahmed'), person('u2', 'Omar Said')]).length,
    mine: false,
    ...rest,
    stats: { total: 40, done: 25, open: 15, overdue: 4, nextDue: '2026-10-26', lastActivityAt: '2026-10-23T08:00:00.000Z', ...stats },
  };
}

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname + loc.search}</p>;
}

function renderCard(props: Partial<ProjectCardProps> = {}) {
  return render(
    <MemoryRouter initialEntries={['/projects']}>
      <Routes>
        <Route path="*" element={<><ProjectCard project={project()} today={TODAY} now={NOW} timeZone="Asia/Muscat" {...props} /><Where /></>} />
      </Routes>
    </MemoryRouter>,
  );
}

const figure = (label: string) => screen.getByText(label, { selector: 'dt' }).parentElement!.querySelector('dd')!;

describe('ProjectCard', () => {
  // Owner, 25 Dec 2026: "top boards are messed up" — the colour stuck out past the round corners, rows did not line up.
  it('cuts the colour to the card’s round corners without clipping the card, whose menus open over it', () => {
    renderCard();
    const layer = document.querySelector<HTMLElement>('[data-colour-strip]')!;
    expect(layer).toHaveClass('overflow-hidden', 'inset-0', 'pointer-events-none');
    expect(layer.firstElementChild).toHaveStyle({ background: '#3A6EA5' });
    expect(document.querySelector('[data-project-card]')).not.toHaveClass('overflow-hidden');
  });

  it('keeps the owner on a line of its own under the team and target date, also with no owner and no team', () => {
    renderCard({ project: project({ owner: null, ownerId: null as never, team: [], targetDate: null }) });
    const owner = screen.getByTestId('project-owner');
    expect(owner).toHaveTextContent('No owner');
    expect(owner.previousElementSibling).toHaveTextContent('No target date');
  });

  it('names the project as the link that opens it, with code · number · client underneath', () => {
    renderCard();
    expect(screen.getByRole('link', { name: 'Rig Inspection Portal' })).toHaveAttribute('href', '/projects/p1');
    expect(screen.getByTestId('project-meta')).toHaveTextContent('RIG · No. C-2041 · Northwind Trading');
  });

  it('hands the Projects page’s order on to the project it opens (Previous / Next project, 1.22)', async () => {
    let state: unknown = null;
    function State() {
      state = useLocation().state;
      return null;
    }
    render(
      <MemoryRouter initialEntries={['/projects']}>
        <Routes>
          <Route path="/projects" element={<ProjectCard project={project()} today={TODAY} now={NOW} timeZone="Asia/Muscat" order={['p4', 'p1', 'p2']} />} />
          <Route path="/projects/:id" element={<State />} />
        </Routes>
      </MemoryRouter>,
    );
    await userEvent.click(screen.getByRole('link', { name: 'Rig Inspection Portal' }));
    expect(state).toEqual({ projectOrder: ['p4', 'p1', 'p2'] });
  });

  it('leaves out the number and client when they aren’t set', () => {
    renderCard({ project: project({ number: null, clientName: null }) });
    expect(screen.getByTestId('project-meta').textContent).toBe('RIG');
  });

  it('shows progress, the last update and the three figures', () => {
    renderCard();
    expect(screen.getByTestId('project-progress')).toHaveTextContent('63% done · 25 of 40 tasks');
    expect(screen.getByText('Updated 2 h ago')).toBeInTheDocument();
    expect(figure('Open')).toHaveTextContent('15');
    expect(figure('Overdue')).toHaveTextContent('4');
    expect(figure('Next due')).toHaveTextContent('Mon 26');
    // The full day is there for screen readers.
    expect(within(figure('Next due')).getByText('Monday 26 October 2026')).toHaveClass('sr-only');
  });

  it('paints Overdue red only when something is overdue, and shows a dash when nothing is due', () => {
    const { unmount } = renderCard();
    expect(figure('Overdue')).toHaveAttribute('data-late', 'true');
    unmount();
    renderCard({ project: project({ stats: { overdue: 0, nextDue: null } }) });
    expect(figure('Overdue')).toHaveAttribute('data-late', 'false');
    expect(figure('Next due')).toHaveTextContent('—');
  });

  it('shows up to four team faces and how many more, the owner and the target date', () => {
    const team = ['Sara Ahmed', 'Omar Said', 'Hassan Ali', 'Zara Noor', 'Adam Khan', 'Lina Haddad'].map((n, i) => person(`u${i + 1}`, n));
    // The server sends the first four faces and the team's size.
    renderCard({ project: project({ team: team.slice(0, 4), teamCount: 6 }) });
    const faces = screen.getByTestId('project-team');
    expect(faces.querySelectorAll('[data-face]')).toHaveLength(4);
    expect(faces).toHaveTextContent('+2');
    expect(within(faces).getByText('Team: Sara Ahmed, Omar Said, Hassan Ali, Zara Noor and 2 more')).toHaveClass('sr-only');
    expect(screen.getByTestId('project-owner')).toHaveTextContent('Owner · Sara Ahmed');
    expect(screen.getByText('Target 30 Nov · 38 days')).toBeInTheDocument();
  });

  it('says when there is no owner, no team or no target, and shows a passed target in red', () => {
    renderCard({ project: project({ ownerId: null, owner: null, team: [], targetDate: '2026-10-20T00:00:00.000Z' }) });
    expect(screen.getByTestId('project-owner')).toHaveTextContent('No owner');
    expect(screen.queryByTestId('project-team')).not.toBeInTheDocument();
    expect(screen.getByText('Target passed 3 days ago')).toHaveAttribute('data-late', 'true');
  });

  it('shows the project’s picture, else its icon on its colour, else its initials', () => {
    const { unmount } = renderCard();
    expect(document.querySelector('[data-project-avatar]')).toHaveAttribute('data-project-avatar', 'initials');
    expect(document.querySelector('[data-project-avatar]')).toHaveTextContent('RI');
    unmount();
    renderCard({ project: project({ imageUrl: '/uploads/projects/logo.webp' }) });
    expect(document.querySelector('[data-project-avatar]')).toHaveAttribute('data-project-avatar', 'image');
  });

  it('draws initials as large text (over 14pt, bold), so they stay readable on every colour on offer', () => {
    renderCard({ project: project({ color: '#B7791F' }) });
    const tile = document.querySelector('[data-project-avatar="initials"]')!;
    expect(tile.className).toMatch(/(^|\s)!text-\[1\.2rem\](\s|$)/);
    expect(tile.className).toMatch(/font-bold/);
  });

  it('gives someone who may manage it a status menu, and others a plain status', async () => {
    const onChangeStatus = vi.fn();
    const { unmount } = renderCard({ onChangeStatus });
    await userEvent.click(screen.getByRole('button', { name: /status: active/i }));
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'On hold' }));
    expect(onChangeStatus).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }), 'ON_HOLD');
    unmount();
    renderCard();
    expect(screen.queryByRole('button', { name: /status/i })).not.toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
  });

  it('“⋯” holds Edit, Open board and Archive for a manager', async () => {
    const onEdit = vi.fn();
    const onArchive = vi.fn();
    renderCard({ onEdit, onArchive, onChangeStatus: vi.fn() });
    const more = screen.getByRole('button', { name: 'More actions for Rig Inspection Portal' });
    await userEvent.click(more);
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Edit', 'Open board', 'Archive…']);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(onEdit).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }));
    await userEvent.click(more);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Archive…' }));
    expect(onArchive).toHaveBeenCalledWith(expect.objectContaining({ id: 'p1' }));
    await userEvent.click(more);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Open board' }));
    expect(screen.getByTestId('where')).toHaveTextContent('/board?project=p1');
  });

  it('“⋯” only opens the board for everyone else, and never offers Archive on an archived project', async () => {
    const { unmount } = renderCard();
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Rig Inspection Portal' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Open board']);
    unmount();
    renderCard({ project: project({ status: 'ARCHIVED' }), onEdit: vi.fn(), onArchive: vi.fn() });
    await userEvent.click(screen.getByRole('button', { name: 'More actions for Rig Inspection Portal' }));
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Edit', 'Open board']);
  });

  it('keeps its buttons out of the link (no nested controls)', () => {
    renderCard({ onEdit: vi.fn(), onArchive: vi.fn(), onChangeStatus: vi.fn() });
    const link = screen.getByRole('link', { name: 'Rig Inspection Portal' });
    expect(within(link).queryAllByRole('button')).toHaveLength(0);
    expect(link.closest('button')).toBeNull();
  });
});

describe('ProjectCard — 1.23.5 health', () => {
  const health = {
    rag: 'RED' as const,
    reasons: [
      { code: 'MILESTONE_LATE' as const, level: 'RED' as const, text: 'Milestone “Handover” is 3 days late' },
      { code: 'BLOCKED' as const, level: 'AMBER' as const, text: '1 task blocked for over 7 days' },
    ],
    completion: { mode: 'WEIGHT' as const, pct: 71, countPct: 63, weightPct: 71 },
    topRisk: { code: 'MILESTONE_LATE', level: 'RED' as const, title: 'Milestone “Handover” is 3 days late' },
    riskCount: 3,
    accountable: { id: 'u2', name: 'Omar Said', avatarUrl: null, role: 'MANAGER' as const },
  };

  it('a badge — dot and word — whose reasons show on hover, on a tap and to screen readers', async () => {
    renderCard({ project: project({ health }) });
    const badge = screen.getByRole('button', { name: /^Health: Red — Milestone “Handover” is 3 days late; 1 task blocked for over 7 days/ });
    expect(badge).toHaveTextContent('Red');
    expect(badge).toHaveAttribute('title', 'Health: Red — Milestone “Handover” is 3 days late; 1 task blocked for over 7 days');
    await userEvent.click(badge);
    const panel = screen.getByRole('dialog', { name: 'Health · Red' });
    expect(within(panel).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Milestone “Handover” is 3 days late', '1 task blocked for over 7 days']);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('completion by weight when the project counts so, the worst risk in one line, and who is accountable', () => {
    renderCard({ project: project({ health }) });
    expect(screen.getByTestId('project-progress')).toHaveTextContent('71% by weight · 25 of 40 tasks');
    expect(screen.getByTestId('project-risk')).toHaveTextContent('Top risk: Milestone “Handover” is 3 days late+2');
    expect(screen.getByTestId('project-owner')).toHaveTextContent('Manager · Omar Said');
  });

  it('a project counting by number keeps its count; no risk, no line; the owner when no one manages it', () => {
    renderCard({ project: project({ health: { ...health, rag: 'GREEN', reasons: [{ code: 'ON_TRACK', level: 'GREEN', text: 'On track' }], completion: { mode: 'COUNT', pct: 63, countPct: 63, weightPct: 70 }, topRisk: null, riskCount: 0, accountable: { id: 'u1', name: 'Sara Ahmed', avatarUrl: null, role: 'OWNER' } } }) });
    expect(screen.getByTestId('project-progress')).toHaveTextContent('63% done · 25 of 40 tasks');
    expect(screen.queryByTestId('project-risk')).toBeNull();
    expect(screen.getByTestId('project-owner')).toHaveTextContent('Owner · Sara Ahmed');
    expect(screen.getByRole('button', { name: /^Health: Green — On track/ })).toBeInTheDocument();
  });

  it('without health (an older server, or it couldn’t be worked out): no badge, as before', () => {
    renderCard();
    expect(document.querySelector('[data-health-badge]')).toBeNull();
  });
});
