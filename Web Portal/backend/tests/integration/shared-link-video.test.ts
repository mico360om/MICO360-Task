import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createPrismaClient } from '../../src/lib/prisma-adapter';
import { sharedLinkVideoUrl } from '../../src/modules/training/shared-link-video';
import { CLIENT_GUIDE_KEY, SHARED_LINK_VIDEO_TITLE } from '../../src/modules/training/starter/starter-courses';

// "How to use this page" reads the client course's lesson. The test's course takes the built-in key; a course
// already holding it is set aside for the test and gets it back afterwards.
const prisma = createPrismaClient(process.env.TEST_DATABASE_URL);
const TITLE = 'zz shared-link-video test';
let aside: string | null = null;
let lessonId = '';
let courseId = '';

const clean = () => prisma.trainingCourse.deleteMany({ where: { title: TITLE } });

beforeAll(async () => {
  await clean();
  aside = (await prisma.trainingCourse.findUnique({ where: { starterKey: CLIENT_GUIDE_KEY }, select: { id: true } }))?.id ?? null;
  if (aside) await prisma.trainingCourse.update({ where: { id: aside }, data: { starterKey: null } });
});
beforeEach(async () => {
  const c = await prisma.trainingCourse.create({
    data: {
      title: TITLE, moduleKey: 'portal', audience: 'CLIENTS', status: 'PUBLISHED', starterKey: CLIENT_GUIDE_KEY,
      lessons: { create: [{ kind: 'VIDEO', title: 'Video: Client portal', videoProvider: 'YOUTUBE', videoId: 'otherVideo1' }, { kind: 'VIDEO', title: SHARED_LINK_VIDEO_TITLE }] },
    },
    include: { lessons: true },
  });
  courseId = c.id;
  lessonId = c.lessons.find((l) => l.title === SHARED_LINK_VIDEO_TITLE)!.id;
});
afterEach(clean);
afterAll(async () => {
  if (aside) await prisma.trainingCourse.update({ where: { id: aside }, data: { starterKey: CLIENT_GUIDE_KEY } });
  await prisma.$disconnect();
});

describe('the shared page’s video', () => {
  it('none until the lesson has a video; then its watch address', async () => {
    expect(await sharedLinkVideoUrl(prisma)).toBeNull();
    await prisma.trainingLesson.update({ where: { id: lessonId }, data: { videoProvider: 'YOUTUBE', videoId: 'abcdefghijk' } });
    expect(await sharedLinkVideoUrl(prisma)).toBe('https://www.youtube.com/watch?v=abcdefghijk');
  });

  it('none while the course is a draft or archived', async () => {
    await prisma.trainingLesson.update({ where: { id: lessonId }, data: { videoProvider: 'VIMEO', videoId: '123456', videoHash: 'ab12' } });
    expect(await sharedLinkVideoUrl(prisma)).toBe('https://vimeo.com/123456/ab12');
    for (const status of ['DRAFT', 'ARCHIVED']) {
      await prisma.trainingCourse.update({ where: { id: courseId }, data: { status } });
      expect(await sharedLinkVideoUrl(prisma), status).toBeNull();
    }
  });
});
