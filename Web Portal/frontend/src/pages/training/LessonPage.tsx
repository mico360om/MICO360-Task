import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { PageTitle } from '../../components/ui/PageHeader';
import { CourseHelper, helperStart } from '../../components/training/CourseHelper';
import { LessonPlayer } from '../../components/training/LessonPlayer';
import { useLessonView } from '../../components/training/training-queries';
import { usePageName } from '../../lib/page-meta';

/** One lesson of a course (staff): a video, a guide, a document or a quiz. */
export function LessonPage() {
  const { courseId = '', lessonId = '' } = useParams();
  usePageName(useLessonView(lessonId).data?.title);
  // The helper's last answer stays while the person goes from lesson to lesson, and is gone with the page.
  const [helper, setHelper] = useState(() => helperStart(courseId));
  return (
    <LessonPlayer
      key={lessonId}
      courseId={courseId}
      lessonId={lessonId}
      renderTitle={(title) => <PageTitle wrap title={title} />}
      helper={<CourseHelper courseId={courseId} lessonId={lessonId} state={helper} onState={setHelper} />}
    />
  );
}
