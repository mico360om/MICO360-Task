import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RoomClashNotice } from './RoomClashNotice';
import type { Meeting } from '../../api/meetings';

// 1.28 Meeting rooms: a meeting whose room was taken by someone else says so on its page; its organizers can
// pick another room straight away.
const meeting = (over: Partial<Meeting> = {}) =>
  ({
    id: 'm1',
    status: 'SCHEDULED',
    roomId: 'r1',
    room: { id: 'r1', label: 'Room 1 · HQ' },
    roomBooking: { status: 'CLASH', clashNote: 'Room 1 · HQ was booked by someone else for this time.' },
    canManage: true,
    ...over,
  }) as Meeting;

describe('the “no room” notice on a meeting page', () => {
  it('says the room was taken, with Pick another room for its organizers', async () => {
    const onPick = vi.fn();
    render(<RoomClashNotice meeting={meeting()} onPick={onPick} />);
    expect(screen.getByRole('status')).toHaveTextContent('No room: Room 1 · HQ was booked by someone else for this time.');
    await userEvent.click(screen.getByRole('button', { name: 'Pick another room' }));
    expect(onPick).toHaveBeenCalled();
  });

  it('someone invited sees the notice, without the button', () => {
    render(<RoomClashNotice meeting={meeting({ canManage: false })} onPick={() => {}} />);
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('nothing when the room is held, or the meeting is cancelled', () => {
    const { container, rerender } = render(<RoomClashNotice meeting={meeting({ roomBooking: { status: 'CONFIRMED', clashNote: null } })} onPick={() => {}} />);
    expect(container).toBeEmptyDOMElement();
    rerender(<RoomClashNotice meeting={meeting({ status: 'CANCELLED' })} onPick={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('stage 1b: a booking waiting for an administrator says Pending approval', () => {
    render(<RoomClashNotice meeting={meeting({ roomBooking: { status: 'PENDING', clashNote: null } })} onPick={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('Pending approval: Room 1 · HQ is held for this meeting until a manager or administrator approves it.');
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('stage 1b: a declined booking says so, with the reason', () => {
    render(<RoomClashNotice meeting={meeting({ roomId: null, room: null, roomBooking: { status: 'DECLINED', clashNote: null, declineReason: 'The board meets then.' } })} onPick={() => {}} />);
    expect(screen.getByRole('status')).toHaveTextContent('No room: the room booking was declined — The board meets then.');
  });
});

