import { describe, it, expect, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ApiTaskField } from '../../api/task-fields';
import { TaskFieldsBox } from './TaskFieldsBox';
import { TaskFieldsSection } from './TaskFieldsSection';

const f = (over: Partial<ApiTaskField>): ApiTaskField => ({
  id: 'x', projectId: 'p', name: 'X', type: 'TEXT', options: null, currency: null, required: false, helpText: null,
  showOnCard: false, clientVisible: false, position: 0, archived: false, archivedAt: null, ...over,
});
const COST = f({ id: 'c', name: 'Cost', type: 'MONEY', currency: 'OMR' });
const SITE = f({ id: 's', name: 'Site', type: 'DROPDOWN', options: [{ id: '1', label: 'Rig 3' }, { id: '2', label: 'Yard' }], required: true, helpText: 'Where the work is' });
const PO = f({ id: 'po', name: 'PO number', type: 'TEXT', archived: true });

describe('Task fields in the task panel', () => {
  it('shows each value in its type’s form; an archived field only while it has a value', () => {
    render(<TaskFieldsBox fields={[COST, SITE, PO]} values={{ c: '150.000', s: 'Yard' }} />);
    const box = screen.getByRole('region', { name: 'Task fields' });
    expect(within(box).getByText('150.000 OMR')).toBeInTheDocument();
    expect(within(box).getByText('Yard')).toBeInTheDocument();
    expect(within(box).queryByText('PO number')).toBeNull();
    expect(within(box).queryByRole('button')).toBeNull();
  });
  it('Edit changes the values in one go, sending only what changed (a bad number is refused here)', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(<TaskFieldsBox fields={[COST, SITE]} values={{ c: '120.000' }} onSave={onSave} />);
    await userEvent.click(screen.getByRole('button', { name: 'Edit task fields' }));
    const cost = screen.getByLabelText('Cost');
    await userEvent.clear(cost);
    await userEvent.type(cost, 'lots');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Cost');
    expect(onSave).not.toHaveBeenCalled();
    await userEvent.clear(cost);
    await userEvent.type(cost, '150');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(onSave).toHaveBeenCalledWith({ c: '150.000' });
  });
});

describe('Task fields in the task form', () => {
  it('marks a Required field, shows its help and its problem', () => {
    render(<TaskFieldsSection fields={[COST, SITE]} value={{}} onChange={() => {}} problems={{ s: 'Fill in Site.' }} />);
    const site = screen.getByLabelText(/Site/);
    expect(site).toHaveAttribute('aria-required', 'true');
    expect(site).toHaveAccessibleDescription(/Fill in Site\..*Where the work is/);
    expect(within(screen.getByRole('group', { name: 'Task fields' })).getByText('OMR')).toBeInTheDocument();
  });
  it('shows nothing for a project without fields', () => {
    const { container } = render(<TaskFieldsSection fields={[]} value={{}} onChange={() => {}} problems={{}} />);
    expect(container).toBeEmptyDOMElement();
  });
});
