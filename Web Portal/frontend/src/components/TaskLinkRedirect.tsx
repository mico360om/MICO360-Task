import { Navigate, useParams } from 'react-router-dom';

/** /tasks/<id> — the link in a Super Urgent SMS (11 Dec 2026): the task opened over My Tasks. */
export function TaskLinkRedirect() {
  const { taskId } = useParams();
  return <Navigate to={`/my-tasks?task=${encodeURIComponent(taskId ?? '')}`} replace />;
}
