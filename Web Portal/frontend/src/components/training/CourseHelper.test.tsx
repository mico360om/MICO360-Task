import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiError } from '../../lib/api-client';
import { apiClient } from '../../api/client';
import { LessonPage } from '../../pages/training/LessonPage';
import { LessonPlayer } from './LessonPlayer';
import { detail, fakeLearner, lesson, renderOnSide } from './training-fixtures';
import type { LearnerApi } from './learner';

// "Ask about this course" on the lesson page, with a made-up server.
const STEPS = [
  { id: 's1', position: 0, title: 'Open My Tasks', body: null, image: null },
  { id: 's2', position: 1, title: 'Press New task', body: null, image: null },
];
const ANSWER = { found: true, answer: 'Press New task at the top.', links: [{ lessonId: 'l2', lessonTitle: 'Make a task', stepId: 's2', stepNumber: 2, stepTitle: 'Press New task', path: '/training/courses/c1/lessons/l2?step=s2' }] };
let on: boolean;
let post: ReturnType<typeof vi.spyOn>;
let answer: (signal?: AbortSignal) => Promise<unknown>;
beforeEach(() => {
  on = true;
  answer = async () => ANSWER;
  vi.spyOn(apiClient, 'get').mockImplementation((async (path: string) => {
    if (path !== '/training/helper/status') throw new Error(`not expected: ${path}`);
    return { data: { on } };
  }) as never);
  post = vi.spyOn(apiClient, 'post').mockImplementation((async (_p: string, _b: unknown, o?: { signal?: AbortSignal }) => ({ data: await answer(o?.signal) })) as never);
});
afterEach(() => vi.restoreAllMocks());

const open = (over: Partial<LearnerApi> = {}, lessonId = 'l2') => {
  const api = fakeLearner({ lesson: vi.fn(async (id: string) => lesson({ id, steps: STEPS, title: id === 'l1' ? 'Welcome' : 'Make a task' })), ...over });
  const r = renderOnSide(<LessonPage />, { api, path: `/training/courses/c1/lessons/${lessonId}`, route: '/training/courses/:courseId/lessons/:lessonId' });
  return { api, ...r };
};
const toggle = () => screen.findByRole('button', { name: 'Ask about this course' });

describe('Ask about this course', () => {
  it('closed at first; asks with the lesson’s id, shows and announces the answer and its link, and saves no progress', async () => {
    const { api } = open();
    const button = await toggle();
    expect(button).toHaveAttribute('aria-expanded', 'false');
    await userEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'true');
    const box = screen.getByRole('textbox', { name: 'Your question' });
    expect(screen.getByRole('button', { name: 'Ask' })).toBeDisabled();
    await userEvent.type(box, '  How do I make a task?{Enter}');
    expect(post).toHaveBeenCalledWith('/training/lessons/l2/ask?lang=en', { question: 'How do I make a task?' }, { signal: expect.any(AbortSignal) });
    const said = (await screen.findByText('Press New task at the top.')).closest('[role="status"]')!;
    expect(within(said as HTMLElement).getByText('How do I make a task?')).toBeInTheDocument();
    expect(box).toHaveValue('');
    expect(box).toHaveFocus();
    const link = within(said as HTMLElement).getByRole('link', { name: /Make a task.*Step 2: Press New task/ });
    expect(link).toHaveAttribute('href', '/training/courses/c1/lessons/l2?step=s2');
    await userEvent.click(link);
    expect(await screen.findByRole('heading', { name: 'Press New task' })).toHaveFocus();
    expect(api.saveProgress).not.toHaveBeenCalled();
    expect(api.complete).not.toHaveBeenCalled();
  });

  it('the answer is still there after following a link to another lesson of the course', async () => {
    answer = async () => ({ ...ANSWER, links: [{ ...ANSWER.links[0]!, lessonId: 'l1', lessonTitle: 'Welcome', stepId: null, stepNumber: null, stepTitle: null, path: '/training/courses/c1/lessons/l1' }] });
    open();
    await userEvent.click(await toggle());
    await userEvent.type(screen.getByRole('textbox', { name: 'Your question' }), 'What is this?{Enter}');
    await userEvent.click(await screen.findByRole('link', { name: 'Welcome' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Welcome' })).toBeInTheDocument();
    expect(await screen.findByText('Press New task at the top.')).toBeInTheDocument();
    expect(await toggle()).toHaveAttribute('aria-expanded', 'true');
  });

  it('the course doesn’t say: said so, with the closest lesson', async () => {
    answer = async () => ({ found: false, answer: null, links: [{ ...ANSWER.links[0]!, stepId: null, stepNumber: null, stepTitle: null, path: '/training/courses/c1/lessons/l2' }] });
    open();
    await userEvent.click(await toggle());
    await userEvent.type(screen.getByRole('textbox', { name: 'Your question' }), 'Who won?{Enter}');
    expect(await screen.findByText('This course doesn’t say.')).toBeInTheDocument();
    expect(screen.getByText('The closest lesson')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Make a task' })).toBeInTheDocument();
  });

  it('a refusal is shown in the server’s words and the question is kept to try again', async () => {
    answer = async () => { throw new ApiError(429, 'AI_RATE_LIMITED', 'You have used today’s AI requests.'); };
    open();
    await userEvent.click(await toggle());
    const box = screen.getByRole('textbox', { name: 'Your question' });
    await userEvent.type(box, 'Why?{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('You have used today’s AI requests.');
    expect(box).toHaveValue('Why?');
  });

  it('Stop, and leaving the page, stop the question on its way', async () => {
    const signals: AbortSignal[] = [];
    answer = (signal) => new Promise((_r, reject) => { signals.push(signal!); signal!.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))); });
    const { unmount } = open();
    await userEvent.click(await toggle());
    const box = screen.getByRole('textbox', { name: 'Your question' });
    await userEvent.type(box, 'Why?{Enter}');
    expect(await screen.findByText('Looking through the course…')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(signals[0]!.aborted).toBe(true);
    expect(box).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Ask' }));
    unmount();
    expect(signals[1]!.aborted).toBe(true);
  });

  it('not on a quiz, in a course for clients, or while it is off', async () => {
    const settled = async (what: Partial<LearnerApi>, asked: number) => {
      const r = open(what);
      await screen.findByRole('heading', { level: 1 });
      await waitFor(() => expect(apiClient.get).toHaveBeenCalledTimes(asked));
      await new Promise((ok) => setTimeout(ok, 50));
      expect(screen.queryByRole('button', { name: 'Ask about this course' })).toBeNull();
      r.unmount();
    };
    const quiz = { passMark: 70, maxAttempts: null, attemptsUsed: 0, timeLimitMinutes: null, questionCount: 1, best: null, openAttemptId: null, lastAttemptId: null, canStart: true, reason: null };
    await settled({ lesson: vi.fn(async () => lesson({ kind: 'QUIZ', quiz } as never)) }, 0);
    await settled({ course: vi.fn(async () => detail({ audience: 'CLIENTS' })) }, 0);
    on = false;
    await settled({}, 1);
  });

  it('never in the Client portal: its lesson page has no helper and asks nothing', async () => {
    renderOnSide(<LessonPlayer courseId="c1" lessonId="l2" renderTitle={(x) => <h1>{x}</h1>} />, { api: fakeLearner(), portal: true, path: '/portal/training/courses/c1/lessons/l2', route: '/portal/training/courses/:courseId/lessons/:lessonId' });
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('button', { name: 'Ask about this course' })).toBeNull();
    expect(apiClient.get).not.toHaveBeenCalled();
  });
});
