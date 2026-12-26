import { lazy, Suspense, useEffect, useSyncExternalStore } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { trainingAskApi, type AskAnswer } from '../../api/training-ask';
import { useLearner } from './learner';
import { useCourse, useLessonView } from './training-queries';

/**
 * Learning Hub helper (owner, 26 Dec 2026): whether "Ask about this course" is offered on this lesson, and the panel
 * (a chunk of its own). Staff only, in a course for staff, never on a quiz, and only while AI Management → AI
 * features has it on and a chat model is ready. Never in the Client portal or its preview.
 */
export const HELPER_STATUS_KEY = ['training-helper-status'] as const;

/** What the panel shows. */
export interface HelperState {
  courseId: string;
  open: boolean;
  last: { question: string; answer: AskAnswer } | null;
}
const helperStart = (courseId: string): HelperState => ({ courseId, open: false, last: null });

/**
 * Kept outside the page: the site draws a page anew for every address (AppShell), and the last answer must still be there
 * after following its link to another lesson. In memory only, and gone once no lesson page is open (left, or signed out).
 */
let kept: HelperState | null = null;
let pages = 0;
const listeners = new Set<() => void>();
const keep = (next: HelperState | null) => {
  kept = next;
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
export type ChangeHelper = (change: (s: HelperState) => HelperState) => void;

const CourseHelperPanel = lazy(() => import('./CourseHelperPanel'));

/** Called by the lesson page: while one is open (also while its lesson loads), the last answer is kept. */
export function useKeepHelperAnswer(): void {
  useEffect(() => {
    pages += 1;
    return () => {
      pages -= 1;
      // The next lesson's page opens in the same go; none by then: the person left the lessons.
      setTimeout(() => pages === 0 && keep(null), 0);
    };
  }, []);
}

export function CourseHelper({ courseId, lessonId }: { courseId: string; lessonId: string }) {
  const now = useSyncExternalStore(subscribe, () => kept);
  const change: ChangeHelper = (fn) => keep(fn(kept?.courseId === courseId ? kept : helperStart(courseId)));
  const { portal } = useLearner();
  const lesson = useLessonView(lessonId).data;
  const course = useCourse(courseId).data;
  const offered = !portal && !!lesson && lesson.id === lessonId && lesson.kind !== 'QUIZ' && course?.id === lesson.courseId && course.audience === 'STAFF';
  const status = useQuery({ queryKey: HELPER_STATUS_KEY, queryFn: () => trainingAskApi(apiClient).status(), enabled: offered, staleTime: 60_000, retry: false });
  if (!offered || !status.data?.on) return null;
  return (
    <Suspense fallback={null}>
      <CourseHelperPanel lessonId={lessonId} state={now?.courseId === courseId ? now : helperStart(courseId)} onChange={change} />
    </Suspense>
  );
}
