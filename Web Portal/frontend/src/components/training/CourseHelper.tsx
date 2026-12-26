import { lazy, Suspense } from 'react';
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

/** What the panel shows, kept by the lesson page so it is still there after following a link to another lesson. */
export interface HelperState {
  courseId: string;
  open: boolean;
  last: { question: string; answer: AskAnswer } | null;
}
export const helperStart = (courseId: string): HelperState => ({ courseId, open: false, last: null });

const CourseHelperPanel = lazy(() => import('./CourseHelperPanel'));

export function CourseHelper({ courseId, lessonId, state, onState }: { courseId: string; lessonId: string; state: HelperState; onState: (s: HelperState) => void }) {
  const { portal } = useLearner();
  const lesson = useLessonView(lessonId).data;
  const course = useCourse(courseId).data;
  const offered = !portal && !!lesson && lesson.id === lessonId && lesson.kind !== 'QUIZ' && course?.id === lesson.courseId && course.audience === 'STAFF';
  const status = useQuery({ queryKey: HELPER_STATUS_KEY, queryFn: () => trainingAskApi(apiClient).status(), enabled: offered, staleTime: 60_000, retry: false });
  if (!offered || !status.data?.on) return null;
  return (
    <Suspense fallback={null}>
      <CourseHelperPanel lessonId={lessonId} state={state.courseId === courseId ? state : helperStart(courseId)} onState={onState} />
    </Suspense>
  );
}
