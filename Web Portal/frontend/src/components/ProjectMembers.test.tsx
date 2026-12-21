import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ProjectMembers } from './ProjectMembers';

const members = [{ id: 'u1', name: 'Ada Lovelace', role: 'MEMBER' as const }];
const addable = [{ id: 'u2', name: 'Omar A', role: 'MEMBER' as const }];

describe('ProjectMembers', () => {
  it('lists members', () => {
    render(<ProjectMembers members={members} addableUsers={addable} canManage={false} onAdd={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.getByText('Ada Lovelace')).toBeInTheDocument();
  });

  it('hides management controls when the viewer cannot manage', () => {
    render(<ProjectMembers members={members} addableUsers={addable} canManage={false} onAdd={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.queryByRole('button', { name: /remove Ada Lovelace/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/add a member/i)).not.toBeInTheDocument();
  });

  it('adds and removes members when allowed', async () => {
    const onAdd = vi.fn();
    const onRemove = vi.fn();
    render(<ProjectMembers members={members} addableUsers={addable} canManage onAdd={onAdd} onRemove={onRemove} />);
    // Removing takes someone off the project at once, so it asks first.
    await userEvent.click(screen.getByRole('button', { name: /remove Ada Lovelace/i }));
    expect(onRemove).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Keep' }));
    expect(onRemove).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: /remove Ada Lovelace/i }));
    await userEvent.click(screen.getByRole('button', { name: 'Yes, remove' }));
    expect(onRemove).toHaveBeenCalledWith('u1');
    await userEvent.click(screen.getByRole('button', { name: 'Add a member' }));
    await userEvent.click(screen.getByRole('option', { name: /Omar A/ }));
    expect(onAdd).not.toHaveBeenCalled(); // choosing isn't adding
    await userEvent.click(screen.getByRole('button', { name: /^add$/i }));
    expect(onAdd).toHaveBeenCalledWith('u2');
  });

  it('searches the people to add by name or username; someone already in the team isn’t offered', async () => {
    const onAdd = vi.fn();
    const people = [...addable, { id: 'u4', name: 'Sara Ahmed', username: 'sara.hr', role: 'MEMBER' as const }, { id: 'u1', name: 'Ada Lovelace', role: 'MEMBER' as const }];
    render(<ProjectMembers members={members} addableUsers={people} canManage onAdd={onAdd} onRemove={vi.fn()} />);
    await userEvent.click(screen.getByRole('button', { name: 'Add a member' }));
    expect(screen.getAllByRole('option')).toHaveLength(2);
    await userEvent.type(screen.getByRole('combobox'), 'zzz');
    expect(screen.getByText('No matches')).toBeInTheDocument();
    await userEvent.clear(screen.getByRole('combobox'));
    await userEvent.type(screen.getByRole('combobox'), 'SARA.hr{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(onAdd).toHaveBeenCalledWith('u4');
    expect(screen.getByRole('button', { name: 'Add a member' })).toHaveTextContent('Select a teammate…');
  });

  it('shows a manager badge and lets a manager be promoted/demoted', async () => {
    const onSetRole = vi.fn();
    render(
      <ProjectMembers
        members={[{ id: 'u1', name: 'Ada Lovelace', role: 'MANAGER' }, { id: 'u3', name: 'Bea', role: 'MEMBER' }]}
        addableUsers={[]}
        canManage
        onAdd={vi.fn()}
        onRemove={vi.fn()}
        onSetRole={onSetRole}
      />,
    );
    expect(screen.getByText('Manager')).toBeInTheDocument(); // the badge (exact)
    // demote Ada (currently manager) -> MEMBER
    await userEvent.click(screen.getByRole('button', { name: /make Ada Lovelace a member/i }));
    expect(onSetRole).toHaveBeenCalledWith('u1', 'MEMBER');
    // promote Bea -> MANAGER
    await userEvent.click(screen.getByRole('button', { name: /make Bea a manager/i }));
    expect(onSetRole).toHaveBeenCalledWith('u3', 'MANAGER');
  });

  it('Team tab: someone without access shows "No access" with why', () => {
    render(<ProjectMembers members={[{ id: 'ben', name: 'Ben Beta', role: 'MEMBER', hasAccess: false }, { id: 'u1', name: 'Ada Lovelace', role: 'MEMBER', hasAccess: true }]} addableUsers={[]} canManage={false} onAdd={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.getAllByText('No access')).toHaveLength(1);
    expect(screen.getByText('Not in any of this project’s companies any more.')).toBeInTheDocument();
    const ben = screen.getByText('Ben Beta').closest('li')!;
    expect(ben).toHaveTextContent('No access');
  });

  it('members of a server that doesn’t say (no hasAccess) show no badge', () => {
    render(<ProjectMembers members={members} addableUsers={[]} canManage={false} onAdd={vi.fn()} onRemove={vi.fn()} />);
    expect(screen.queryByText('No access')).toBeNull();
  });
});
