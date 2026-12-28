import type { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import type { AuthGuard } from '../auth/auth-guard';
import { trainingContext, type TrainingDeps } from './training-context';
import { createTrainingSync } from './training-sync';
import { createTrainingLearner, type TrainingLearner } from './training-learner';
import { createTrainingManage, type TrainingManage } from './training-manage';
import { createTrainingReports, type TrainingReports } from './training-report-service';
import { createTrainingTracking, type TrainingTracking } from './training-tracking';
import { createCourseReminders, type CourseReminders } from './training-course-remind';
import { registerTrainingTrackingRoutes } from './training-tracking-routes';
import { createTrainingSweeps } from './training-sweeps';
import { createTrainingStarter } from './training-starter';
import { createTrainingFinish } from './training-finish';
import { createStarterPdfRemoval } from './training-starter-pdfs';
import { createOneCourseConversion } from './training-one-course';
import { USER_TRAINING_KEY } from './starter/starter-courses';
import type { StarterCourse } from './starter/starter-types';
import type { CourseHelper } from './training-ask';
import { registerTrainingAskRoutes } from './training-ask-routes';
import { registerTrainingRoutes, type TrainingRouteDeps } from './training-routes';
import { registerPortalTrainingRoutes } from './portal-training-routes';
import { registerTrainingManageRoutes } from './training-manage-routes';
import { registerTrainingReportRoutes } from './training-report-routes';

/**
 * The Training Center wired to the database: the learner side (staff and the Client portal), the
 * Training Center (authoring, assignments, rules, feedback, certificates, settings), the reports, the
 * sweeps (hourly reminders, the 15-minute membership sync), the starter content loaded once at boot (with the
 * one-course conversion of 1.23.31 run first in its update) and the one-off removal of the old starter how-to
 * PDFs (1.23.25).
 */
export function createTrainingFromPrisma(prisma: PrismaClient, d: Omit<TrainingDeps, 'prisma'> & { starterCourses?: readonly StarterCourse[]; starterAssetsDir?: string | null }) {
  const { starterCourses, starterAssetsDir, ...rest } = d;
  const ctx = trainingContext({ prisma, ...rest });
  const sync = createTrainingSync(ctx);
  const learner = createTrainingLearner(ctx, sync);
  const manage = createTrainingManage(ctx, sync);
  const reports = createTrainingReports(ctx);
  const tracking = createTrainingTracking(ctx);
  const courseReminders = createCourseReminders(ctx, tracking);
  const sweeps = createTrainingSweeps(ctx, sync);
  const finish = createTrainingFinish(ctx);
  // 1.23.31: the built-in short courses become one course, once (run first in the starter update to revision 3).
  const combined = starterCourses?.find((c) => c.key === USER_TRAINING_KEY);
  const oneCourse = createOneCourseConversion({
    prisma,
    files: d.files,
    ctx,
    finish,
    sync,
    ...(combined ? { content: combined } : {}),
    ...(starterAssetsDir !== undefined ? { assetsDir: starterAssetsDir } : {}),
  });
  const starter = createTrainingStarter({
    prisma,
    files: d.files,
    ...(starterCourses ? { courses: starterCourses } : {}),
    ...(starterAssetsDir !== undefined ? { assetsDir: starterAssetsDir } : {}),
    ...(d.now ? { now: d.now } : {}),
    ...(d.logger ? { logger: d.logger } : {}),
    // R3: after a starter update, anyone who has now done every lesson is finished.
    recheck: (courseIds) => finish.recheck(courseIds),
    convert: () => oneCourse.run(),
  });
  // 1.23.25: the old Tasks and Meetings how-to slide PDFs leave sites that have them (once).
  const starterPdfs = createStarterPdfRemoval({ prisma, files: d.files, ...(d.now ? { now: d.now } : {}), ...(d.logger ? { logger: d.logger } : {}) });
  return { ctx, sync, learner, manage, reports, tracking, courseReminders, sweeps, starter, starterPdfs };
}

/** What app.ts needs to register the Training Center's routes. */
export interface TrainingRoutesBundle extends Omit<TrainingRouteDeps, 'learner' | 'guard'> {
  learner: TrainingLearner;
  manage: TrainingManage;
  reports: TrainingReports;
  /** Learning Hub tracking (28 Dec 2026): people and courses, and reminders sent by hand. */
  tracking?: { list: TrainingTracking; reminders: CourseReminders };
  /** Learning Hub helper (26 Dec 2026): "Ask about this course", staff only. */
  helper?: CourseHelper;
  /** Who printed a report file (its footer says so). */
  userName?: (id: string) => Promise<string | null>;
}

export async function registerTraining(api: FastifyInstance, b: TrainingRoutesBundle & { guard: AuthGuard }): Promise<void> {
  const { learner, manage, reports, tracking, helper, userName, guard, ...limits } = b;
  // Staff (/training/*) and the public certificate check; the Client portal (/portal/training/*).
  await registerTrainingRoutes(api, { learner, guard, ...limits });
  await registerPortalTrainingRoutes(api, { learner, guard, ...limits });
  if (helper) await registerTrainingAskRoutes(api, { helper, learner, guard });
  // The Training Center (Training managers and administrators; settings: administrators).
  await registerTrainingManageRoutes(api, { manage, guard });
  // Reports (administrators all, Training managers their companies, project managers their team; read-only).
  await registerTrainingReportRoutes(api, { reports, guard, localeOf: (id) => learner.localeOf(id), ...(userName ? { userName } : {}) });
  if (tracking) await registerTrainingTrackingRoutes(api, { tracking: tracking.list, reminders: tracking.reminders, guard, localeOf: (id) => learner.localeOf(id), ...(userName ? { userName } : {}) });
}
