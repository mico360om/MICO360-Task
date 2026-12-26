import type { StarterLesson, StarterQuestion } from './starter-types';
import { starterVideoUrl } from './starter-videos';

// Small helpers for the starter content (every starter quiz: pass mark 70, unlimited retakes, shuffled, no time limit,
// no intro — the quiz's own first line says how many questions and the pass mark).

type Option = StarterQuestion['options'][number];

export const right = (text: string, feedback?: string): Option => ({ text, correct: true, ...(feedback ? { feedback } : {}) });
export const wrong = (text: string, feedback?: string): Option => ({ text, correct: false, ...(feedback ? { feedback } : {}) });

export function single(prompt: string, options: Option[], explanation: string): StarterQuestion {
  return { kind: 'SINGLE', prompt, explanation, options };
}
export function multiple(prompt: string, options: Option[], explanation: string): StarterQuestion {
  return { kind: 'MULTIPLE', prompt, explanation, options };
}
export function trueFalse(prompt: string, answer: boolean, explanation: string): StarterQuestion {
  return { kind: 'TRUE_FALSE', prompt, explanation, options: [{ text: 'True', correct: answer }, { text: 'False', correct: !answer }] };
}
/** The steps in the right order (the quiz shuffles them). Kept for two modules only: the rest are single choice. */
export function order(prompt: string, steps: string[], explanation: string): StarterQuestion {
  return { kind: 'ORDER', prompt, explanation, options: steps.map((text) => ({ text, correct: true })) };
}
export function quiz(title: string, questions: StarterQuestion[], minutes = 3): StarterLesson {
  return { kind: 'QUIZ', title, minutes, quiz: { passMark: 70, maxAttempts: null, shuffle: true, timeLimitMinutes: null, drawCount: null, questions } };
}
/** A training video's lesson (no words needed around it), with its link from starter-videos.ts; without one it is hidden until a link is pasted. */
export const video = (title: string, minutes: number): StarterLesson => ({ kind: 'VIDEO', title, minutes, videoUrl: starterVideoUrl(title) });

/**
 * Revision 11: a module's lessons with what was added later — more videos after its first one, more guides before its
 * quiz and more questions at the end of the quiz. Every lesson that was there keeps its title and its order.
 */
export function grown(lessons: StarterLesson[], more: { videos?: StarterLesson[]; guides?: StarterLesson[]; questions?: StarterQuestion[] }): StarterLesson[] {
  const firstOther = lessons.findIndex((l) => l.kind !== 'VIDEO');
  const quizAt = lessons.findIndex((l) => l.kind === 'QUIZ');
  const head = lessons.slice(0, firstOther);
  const middle = lessons.slice(firstOther, quizAt);
  return [
    ...head,
    ...(more.videos ?? []),
    ...middle,
    ...(more.guides ?? []),
    ...lessons.slice(quizAt).map((l) => (l.kind === 'QUIZ' && more.questions?.length ? { ...l, quiz: { ...l.quiz, questions: [...l.quiz.questions, ...more.questions] } } : l)),
  ];
}
