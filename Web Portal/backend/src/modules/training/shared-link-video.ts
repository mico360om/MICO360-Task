import type { PrismaClient } from '@prisma/client';
import { CLIENT_GUIDE_KEY, SHARED_LINK_VIDEO_TITLE } from './starter/starter-courses';
import { videoInfo } from './training-video';

/**
 * "How to use this page" on a project shared by link (owner answer, 23 Dec 2026): its readers have no account, so they
 * can't open the Learning Hub. The address is the video of that lesson in the published client course; null while the
 * lesson has no video, or was renamed or removed — then the page shows no link.
 */
export async function sharedLinkVideoUrl(prisma: Pick<PrismaClient, 'trainingLesson'>): Promise<string | null> {
  const lesson = await prisma.trainingLesson.findFirst({
    where: { kind: 'VIDEO', title: SHARED_LINK_VIDEO_TITLE, videoId: { not: null }, course: { starterKey: CLIENT_GUIDE_KEY, status: 'PUBLISHED' } },
    select: { videoProvider: true, videoId: true, videoHash: true },
  });
  return lesson ? (videoInfo(lesson)?.watchUrl ?? null) : null;
}
