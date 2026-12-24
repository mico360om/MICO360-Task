import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AnswerFeedback } from './AnswerFeedback';

let sent: Array<Record<string, unknown>>;
let fail = false;
beforeEach(() => {
  sent = [];
  fail = false;
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init!.body)) as Record<string, unknown>;
    if (fail) return new Response(JSON.stringify({ error: { message: 'That answer doesn’t exist.' } }), { status: 404 });
    sent.push(body);
    return new Response(JSON.stringify({ data: body.helpful === null ? null : { subjectId: body.subjectId, helpful: body.helpful, reason: body.reason ?? null, note: body.note ?? null, shared: !!body.share } }), { status: 200, headers: { 'content-type': 'application/json' } });
  }));
});
afterEach(() => vi.unstubAllGlobals());
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('Was this helpful?', () => {
  it('thumbs up saves at once; pressing it again takes it back', async () => {
    render(<AnswerFeedback feature="MICO AI" subjectId="a1" />);
    click('Helpful');
    expect(await screen.findByText('Thank you.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Helpful' })).toHaveAttribute('aria-pressed', 'true');
    click('Helpful');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Helpful' })).toHaveAttribute('aria-pressed', 'false'));
    expect(sent).toEqual([{ feature: 'MICO AI', subjectId: 'a1', helpful: true }, { feature: 'MICO AI', subjectId: 'a1', helpful: null }]);
  });
  it('thumbs down saves, then offers a reason; the words go only when shared', async () => {
    render(<AnswerFeedback feature="catch me up" subjectId="t1" answer="The words" />);
    click('Not helpful');
    await screen.findByRole('form', { name: 'What was wrong?' });
    click('It’s wrong');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: ' two days off ' } });
    click('Send');
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[0]).not.toHaveProperty('answer');
    expect(sent[1]).toEqual({ feature: 'catch me up', subjectId: expect.stringMatching(/^t1#\w+$/), helpful: false, reason: 'WRONG', note: 'two days off', share: false });
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull());
    click('Helpful');
    await screen.findByText('Thank you.');
    click('Not helpful');
    await screen.findByRole('form');
    fireEvent.click(screen.getByRole('checkbox'));
    click('Send');
    await waitFor(() => expect(sent.at(-1)).toMatchObject({ share: true, answer: 'The words' }));
  });
  it('shows the earlier rating, and why one couldn’t be saved', async () => {
    fail = true;
    render(<AnswerFeedback feature="MICO AI" subjectId="a1" initial={{ subjectId: 'a1', helpful: false, reason: null, note: null, shared: false }} />);
    expect(screen.getByRole('button', { name: 'Not helpful' })).toHaveAttribute('aria-pressed', 'true');
    click('Helpful');
    expect(await screen.findByText(/doesn’t exist|Couldn’t save/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Not helpful' })).toHaveAttribute('aria-pressed', 'true');
  });
});
