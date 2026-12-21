import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BirthdayDateFields } from './BirthdayFields';

const base = { idPrefix: 'x', onChange: () => {} };

describe('Birthday fields', () => {
  it('go day, month, year, the way a date is read', () => {
    render(<BirthdayDateFields {...base} value={{ day: 20, month: 12, year: '1990' }} />);
    const ids = [...screen.getByRole('group', { name: 'Birthday' }).querySelectorAll('select, input')].map((e) => e.id);
    expect(ids).toEqual(['x-day', 'x-month', 'x-year']);
  });

  it('never use a px breakpoint: with em screens Tailwind makes no CSS for it, and the fields stack full width', () => {
    const { container } = render(<BirthdayDateFields {...base} value={{ day: null, month: null, year: '' }} />);
    expect(container.innerHTML).toContain('min-[22.5em]:grid-cols-');
    expect(container.innerHTML).not.toMatch(/min-\[\d+px\]/);
  });

  it('show what colleagues see, without the year, only when they are told', () => {
    const value = { day: 20, month: 12, year: '1990' };
    const { rerender } = render(<BirthdayDateFields {...base} value={value} shared />);
    expect(screen.getByText('Colleagues see “20 December”. Only you and administrators see the year.')).toBeInTheDocument();
    rerender(<BirthdayDateFields {...base} value={value} />);
    expect(screen.queryByText(/Colleagues see “/)).toBeNull();
  });

  it('drop a day the new month does not have', async () => {
    const onChange = vi.fn();
    render(<BirthdayDateFields {...base} onChange={onChange} value={{ day: 31, month: 1, year: '' }} />);
    await userEvent.selectOptions(screen.getByLabelText('Month'), '4');
    expect(onChange).toHaveBeenCalledWith({ day: null, month: 4, year: '' });
  });
});
