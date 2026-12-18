import { describe, it, expect } from 'vitest';
import { useState } from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MessageField } from './RuleMessageField';

// Final test (19 Dec 2026): "Insert field" used to give the focus back (and open its menu on the first field) one
// animation frame later. Anything the person did in that frame — moving to another control — was undone when the
// frame came, and under load the frame could even come before the new text was drawn. Now both happen as soon as
// React has drawn the change, so they are already done when the click or key press is over.
function Harness({ start = '' }: { start?: string }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <MessageField label="Message" name="m" value={value} onChange={setValue} max={200} />
      <button type="button">Elsewhere</button>
    </>
  );
}

describe('Rule message field — Insert field', () => {
  it('puts the field at the cursor and gives the box its focus and caret straight away', async () => {
    render(<Harness start="Late:  now" />);
    const box = screen.getByLabelText('Message') as HTMLInputElement;
    box.focus();
    box.setSelectionRange(6, 6);
    await userEvent.click(screen.getByRole('button', { name: /Insert field/ }));
    // One click event, nothing after it (userEvent waits between the pointer steps, which hid a late frame).
    fireEvent.click(within(screen.getByRole('menu')).getByRole('menuitem', { name: /\{task\}/ }));
    expect(box).toHaveValue('Late: {task} now');
    // No waiting: done when the click is over.
    expect(box).toHaveFocus();
    expect(box.selectionStart).toBe(12);
    // Moving on at once is kept (no late frame takes the focus back).
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
  });

  it('Down on the button opens the menu on its first field straight away', async () => {
    render(<Harness />);
    const button = screen.getByRole('button', { name: /Insert field/ });
    button.focus();
    fireEvent.keyDown(button, { key: 'ArrowDown' });
    expect(document.activeElement).toHaveTextContent('{task}');
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(screen.getByLabelText('Message')).toHaveValue('{project}');
    expect(screen.getByLabelText('Message')).toHaveFocus();
  });
});
