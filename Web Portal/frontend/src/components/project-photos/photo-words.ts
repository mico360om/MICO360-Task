import type { ProjectPhoto } from '../../api/project-photos';
import { t } from '../../lib/i18n';

/** What the picture is on: "CNT-1 Pour the slab", or the meeting's title. */
export const photoOn = (p: ProjectPhoto) => [p.on.key, p.on.title].filter(Boolean).join(' ');

/** The picture in words (its text for people who can't see it). */
export const photoAlt = (p: ProjectPhoto) => (p.kind === 'task' ? t('Photo on task {task}', { task: photoOn(p) }) : t('Photo from the meeting “{meeting}”', { meeting: p.on.title }));
