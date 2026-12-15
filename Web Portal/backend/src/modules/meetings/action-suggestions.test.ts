import { describe, expect, it } from 'vitest';
import { actionSuggestionPrompt, readAiSuggestions, ruleSuggestions, type SuggestionInput } from './action-suggestions';

// The meeting is on Tuesday 15 Dec 2026.
const base: SuggestionInput = {
  meetingDay: '2026-12-15',
  people: [
    { id: 'u-omar', name: 'Omar Haddad' },
    { id: 'u-sara', name: 'Sara Khan' },
    { id: 'u-ahmed', name: 'أحمد سالم' },
  ],
  notes: [],
  existing: [],
};
const note = (id: string, text: string, type = 'DISCUSSION', taskId: string | null = null) => ({ id, text, type, taskId });

describe('ruleSuggestions', () => {
  it('reads "Name – action – when"', () => {
    const out = ruleSuggestions({ ...base, notes: [note('n1', 'Omar – send the drawings – Thursday')] });
    expect(out).toEqual([
      expect.objectContaining({ text: 'Send the drawings', ownerId: 'u-omar', ownerName: 'Omar Haddad', due: '2026-12-17', noteId: 'n1', source: 'rules' }),
    ]);
  });

  it('reads "Action:", "@Name" and "Name to …" lines, one per line of a note', () => {
    const out = ruleSuggestions({
      ...base,
      notes: [note('n1', 'We agreed the layout.\nAction: Sara to update the budget by Monday\n- @Omar book the crane 20 Dec\nGeneral chat about lunch')],
    });
    expect(out.map((s) => [s.text, s.ownerId, s.due])).toEqual([
      ['Update the budget', 'u-sara', '2026-12-21'],
      ['Book the crane', 'u-omar', '2026-12-20'],
    ]);
  });

  it('reads Arabic', () => {
    const out = ruleSuggestions({ ...base, notes: [note('n1', 'إجراء: أحمد – إرسال المخططات – الخميس')] });
    expect(out[0]).toEqual(expect.objectContaining({ text: 'إرسال المخططات', ownerId: 'u-ahmed', due: '2026-12-17' }));
  });

  it('offers an action-type note without a task as it is', () => {
    const out = ruleSuggestions({ ...base, notes: [note('n1', 'Check the site access', 'ACTION'), note('n2', 'Done already', 'ACTION', 't1')] });
    expect(out.map((s) => s.text)).toEqual(['Check the site access']);
  });

  it('leaves out an unknown owner but keeps the action, and skips what is already an action item', () => {
    const out = ruleSuggestions({
      ...base,
      existing: ['Send the drawings'],
      notes: [note('n1', 'Layla – call the client – tomorrow\nOmar – send the drawings – Thursday\nAction: call the client tomorrow')],
    });
    expect(out).toEqual([expect.objectContaining({ text: 'Call the client', ownerId: null, due: '2026-12-16' })]);
  });

  it('never makes a suggestion of a plain sentence', () => {
    expect(ruleSuggestions({ ...base, notes: [note('n1', 'The client – happy with progress'), note('n2', 'Omar said the slab is ready')] })).toEqual([]);
  });
});

describe('readAiSuggestions', () => {
  it('keeps only owners from the list and real days, and drops repeats', () => {
    const out = readAiSuggestions(
      {
        items: [
          { text: 'Send the drawings', ownerId: 'u-omar', due: '2026-12-17', noteNumber: 1 },
          { text: 'send the drawings.', ownerId: 'u-omar', due: null, noteNumber: 1 },
          { text: 'Call the client', ownerId: 'u-stranger', due: '2026-02-30', noteNumber: 9 },
          { text: '', ownerId: null, due: null, noteNumber: null },
          { text: 'Update the budget', ownerId: null, due: 'Thursday', noteNumber: null },
        ],
      },
      { ...base, existing: ['Update the budget'], notes: [note('n1', 'x')] },
    );
    expect(out).toEqual([
      expect.objectContaining({ text: 'Send the drawings', ownerId: 'u-omar', due: '2026-12-17', noteId: 'n1', source: 'ai' }),
      expect.objectContaining({ text: 'Call the client', ownerId: null, due: null, noteId: null, source: 'ai' }),
    ]);
  });

  it('reads nothing from a broken answer', () => {
    expect(readAiSuggestions(null, base)).toEqual([]);
    expect(readAiSuggestions({ items: 'no' }, base)).toEqual([]);
  });
});

describe('actionSuggestionPrompt', () => {
  it('numbers the notes and lists the people with their ids', () => {
    const { system, prompt } = actionSuggestionPrompt({ ...base, title: 'Site sync', agenda: ['Budget'], notes: [note('n1', 'Omar – drawings – Thursday')] });
    expect(system).toMatch(/only/i);
    expect(prompt).toContain('u-omar | Omar Haddad');
    expect(prompt).toContain('1. Omar – drawings – Thursday');
    expect(prompt).toContain('2026-12-15 (Tuesday)');
  });
});
