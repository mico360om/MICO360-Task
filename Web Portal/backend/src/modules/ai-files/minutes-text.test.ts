import { describe, expect, it } from 'vitest';
import { minutesPlainText } from './minutes-text';
import type { MinutesData } from '../meetings/minutes';

const meeting = { title: 'Weekly site meeting', description: 'Progress on the tower' } as MinutesData['meeting'];

describe('minutesPlainText', () => {
  it('the Final MOM when there is one, then action items and notes (formatted notes as plain words)', () => {
    const text = minutesPlainText({
      meeting,
      final: { status: 'FINAL', approvedAt: null, approvedByName: null, content: { summary: 'All on track.', discussion: [{ topic: 'Pumps', text: 'Delivered Sunday.' }], decisions: ['Order more pipes'], risks: [], nextSteps: ['Omar calls Contoso'] } },
      actionItems: [{ description: 'Send the drawings' } as NonNullable<MinutesData['actionItems']>[number]],
      notes: [
        { type: 'DISCUSSION', typeLabel: 'Discussion', body: '<p>Crane <strong>booked</strong></p>', format: 'RICH', authorName: 'Omar', createdAt: '', highlighted: false },
        { type: 'ACTION', typeLabel: 'Action', body: 'Send the drawings', authorName: 'Omar', createdAt: '', highlighted: false, trackedAsActionItem: true },
      ],
    });
    expect(text).toBe(['Weekly site meeting', '', 'Summary', 'All on track.', '', 'Pumps', 'Delivered Sunday.', '', 'Decisions', '1. Order more pipes', '', 'Next steps', '- Omar calls Contoso', '', 'Action items', '- Send the drawings', '', 'Notes', '- Discussion: Crane booked'].join('\n'));
  });

  it('the meeting’s description without a Final MOM', () => {
    expect(minutesPlainText({ meeting, final: null, notes: [], actionItems: [] })).toBe('Weekly site meeting\n\nSummary\nProgress on the tower');
  });
});
