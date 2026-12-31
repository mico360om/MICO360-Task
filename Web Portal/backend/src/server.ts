import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { createAddressLocks } from './lib/address-locks';
import { aiJobRetryDelays, getEnv, parseTrustProxy, rulesSweepEvery } from './config/env';
import { prisma } from './lib/prisma';
import { setExportLangSource, userExportLang } from './lib/export-i18n';
import { poolSizeOf, withPoolDefaults } from './lib/db-pool';
import { buildApp } from './app';
import { createPrismaIdempotencyStore } from './lib/idempotency';
import { createPrismaSnapshotChanges } from './modules/offline/prisma-snapshot-changes';
import { createFileLinks, type FileViewer } from './modules/files/file-links';
import { createFileAccess, createPrismaFileRowsStore } from './modules/files/file-access';
import { registerUploads } from './modules/files/file-route';
import { createSmallCopies } from './modules/files/small-copies';
import { createPrismaProjectPhotosSource } from './modules/project-photos/project-photos-source';
import { createPhotoPdfRunner } from './modules/project-photos/photo-pdf-run';
import { PHOTO_BOX } from './modules/project-photos/photo-pdf';
import { corsOrigin, parseCorsOrigins } from './lib/cors-origins';
import { registerWebApp, androidAppLink, downloadsDirFor, emailDownloadLinks, roomDisplayApkPaths, roomDisplayAppLink } from './lib/web-app';
import { createWelcomeService } from './modules/users/welcome-service';
import { createPrismaDepartments } from './modules/users/prisma-departments';
import { STAFF_ONLY_WHERE, createIsClient } from './modules/clients/client-kind';
import { createClientAccounts } from './modules/clients/client-accounts';
import { createPortalService } from './modules/clients/portal-service';
import { createClientMeetingRules } from './modules/clients/client-meeting-rules';
import { createClientNotices, type ClientNotices } from './modules/clients/client-notices';
import { createPrismaWelcomeTokenStore } from './modules/users/prisma-welcome-store';
import { createHostedApkVersion } from './lib/apk-version';
import { loadReleaseFile } from './modules/about/build-info';
import { resolve as resolvePath } from 'node:path';
import { createPrismaDataExporter } from './modules/users/data-export';
import { createAuthService } from './modules/auth/auth-service';
import { createTokenService } from './modules/auth/token-service';
import { secretBoxFromEnv } from './modules/settings/secret-box';
import { createCalendarLinkService } from './modules/calendar-links/calendar-link-service';
import { createPrismaCalendarLinkStore } from './modules/calendar-links/prisma-calendar-link-store';
import { fetchCalendar } from './modules/calendar-links/ical-fetch';
import { parseReaders } from './modules/calendar-links/ical-run';
import { createCalendarEvents } from './modules/calendar/calendar-events';
import { createCalendarLayers } from './modules/calendar/calendar-layers';
import { createLayerScope, createPrismaCalendarEventStore, createPrismaEventAccess, createPrismaLayersSource } from './modules/calendar/prisma-calendar-integration';
import { createPrismaUserRepository } from './modules/auth/prisma-user-repository';
import { createPrismaRefreshTokenStore } from './modules/auth/prisma-refresh-token-store';
import { createProjectService } from './modules/projects/project-service';
import { createPrismaPeopleLookup, createPrismaProjectRepository } from './modules/projects/prisma-project-repository';
import { createPrismaProjectOverviewSource } from './modules/projects/prisma-project-overview-source';
import { createPrismaTimelineSource } from './modules/planning/prisma-timeline-source';
import { createPrismaWorkloadStore } from './modules/planning/prisma-workload-store';
import { createColumnService } from './modules/projects/column-service';
import { countWaitingTasksIn, createPrismaColumnRepository } from './modules/projects/prisma-column-repository';
import { createMemberService } from './modules/projects/member-service';
import { createPrismaMemberRepository, createPrismaProjectExistsLookup, createPrismaProjectManagerLookup, projectRunnerIds } from './modules/projects/prisma-member-repository';
import { createProjectAuthz } from './modules/projects/project-authz';
import { createTemplateService } from './modules/templates/template-service';
import { createPrismaTemplateRepository } from './modules/templates/prisma-template-repository';
import { createProjectNotices } from './modules/projects/project-notices';
import { createProjectAccess } from './modules/projects/project-access';
import { createCompanyAccess, fallbackProjectCompanyId, isAdminRoles, meetingViewsOf, readMyProjectsOnly } from './modules/companies/company-access';
import { createPrismaArchiveLookup } from './modules/companies/archive-guard';
import { createTaskArchiveService } from './modules/tasks/task-archive';
import { createPrismaTaskArchiveStore } from './modules/tasks/prisma-task-archive-store';
import { createTaskBulkService } from './modules/tasks/bulk/task-bulk';
import { createBulkPorts } from './modules/tasks/bulk/bulk-wiring';
import { createBinService } from './modules/recycle-bin/bin-service';
import { createPrismaBinStore } from './modules/recycle-bin/prisma-bin-store';
import { createCompanyService, mailFromName, type OnCompanyAccessChanged } from './modules/companies/company-service';
import { createPrismaCompanyRepository } from './modules/companies/prisma-company-repository';
import { createCompanyMembership, createPrismaMembershipStore } from './modules/companies/company-membership';
import { createProjectCompanies, type OnProjectAudienceChanged } from './modules/companies/project-companies';
import { createPrismaMeetingInvitees } from './modules/meetings/meeting-invitees';
import { createMeetingCompanyRule } from './modules/meetings/meeting-company';
import { createPrismaPersonOptions, keepKnownPeople } from './modules/companies/person-options';
import { certificateScreenBrand, createCompanyBranding, createDocumentBrands } from './modules/companies/company-branding';
import { createCompanyTime, usableHoursTarget } from './modules/companies/company-time';
import { createTaskService } from './modules/tasks/task-service';
import { createPrismaTaskRepository, createPrismaProjectLookup, createPrismaCarryForwardRepo } from './modules/tasks/prisma-task-repository';
import { createCarryForwardService } from './modules/tasks/carry-forward-service';
import { createTaskMoveService, type MoveResult } from './modules/tasks/task-move-service';
import { createPrismaTaskMoveRepository } from './modules/tasks/prisma-task-move-repository';
import { createMoveNotifier } from './modules/tasks/task-move-notices';
import { createTaskMergeService, type MergeResult, type UndoResult } from './modules/task-merge/merge-service';
import { mergedNoticeTitle } from './modules/task-merge/merge-rules';
import { createStatusChangeEffects, type StatusChangeEffects } from './modules/tasks/task-status-effects';
import { createPrismaEarlierTasks, createPrismaReadyPorts } from './modules/tasks/prisma-earlier-tasks';
import { createReadyRearm, createReadyToStart, readyAfterArchive } from './modules/tasks/ready-to-start';
import { STARTED_EARLY, startedEarlyMeta } from './modules/tasks/start-early';
import { createNextRepeatNotices, outsideNextOccurrences, toNextOccurrence, type NextOccurrence } from './modules/tasks/next-occurrence';
import { currentRule } from './lib/rule-marks';
import { createPrismaApprovalSource } from './modules/tasks/prisma-approval-source';
import { createRuleEngine } from './modules/automation/rule-engine';
import { createRuleService } from './modules/automation/rule-service';
import { createPrismaRuleStore } from './modules/automation/prisma-rule-store';
import { createPrismaRuleActions, createPrismaRuleFacts, createPrismaRuleLookups, createPrismaRuleReachFacts } from './modules/automation/prisma-rule-ports';
import type { RuleEvent } from './modules/automation/rule-match';
import { createPrismaTaskKeyResolver } from './modules/tasks/prisma-task-keys';
import type { MoveExtra } from './modules/tasks/task-service';
import { directMessageTitle } from './modules/chat/chat-notices';
import { taskNoticeBody } from './modules/notifications/task-notice';
import { DEFAULT_CARRY_STATUSES } from './modules/tasks/board-date';
import { createAssigneeService } from './modules/tasks/assignee-service';
import { updateActivity } from './modules/tasks/task-changes';
import type { RecordTaskActivity } from './modules/activity/task-activity';
import { createWatcherService } from './modules/tasks/watcher-service';
import { createPrismaWatcherRepository } from './modules/tasks/prisma-watcher-repository';
import { createPrismaAssigneeRepository, createPrismaTaskLookup, projectAudienceIds } from './modules/tasks/prisma-assignee-repository';
import { createTagService } from './modules/tasks/tag-service';
import { createPrismaTagRepository } from './modules/tasks/prisma-tag-repository';
import { createChecklistService } from './modules/tasks/checklist-service';
import { createPrismaChecklistStore, checklistPercentOf } from './modules/tasks/prisma-checklist-store';
import { createPrismaChecklistQueries } from './modules/tasks/prisma-checklist-queries';
import { createExternalContactService } from './modules/tasks/external-contact-service';
import { createPrismaExternalContactRepository } from './modules/tasks/prisma-external-contact-repository';
import { createGuestService, type GuestService } from './modules/guests/guest-service';
import { healGuestsAndCategories, healedSomething, runGuestConversion } from './modules/guests/guest-conversion';
import { createCategoryService } from './modules/categories/category-service';
import { createTaskFieldService } from './modules/task-fields/task-field-service';
import { createCommentService } from './modules/tasks/comment-service';
import { createCommentNotifier } from './modules/tasks/comment-notifier';
import { createPrismaCommentRepository } from './modules/tasks/prisma-comment-repository';
import { createMessageService } from './modules/chat/message-service';
import {
  createPrismaConversationRepository,
  createPrismaParticipantRepository,
  createPrismaMessageRepository,
  createPrismaReactionRepository,
  createPrismaChatAttachmentRepository,
  createPrismaChatMemberLookup,
} from './modules/chat/prisma-chat-repository';
import { createAttachmentService } from './modules/tasks/attachment-service';
import { createTaskDuplicateService } from './modules/tasks/task-duplicate';
import { createPrismaTaskDuplicateSource } from './modules/tasks/prisma-task-duplicate-source';
import { createPrismaCommentTaskLinks } from './modules/tasks/prisma-comment-tasks';
import { createTaskRemindService } from './modules/tasks/task-remind-service';
import { createPrismaRemindFacts } from './modules/tasks/task-remind-prisma';
import { createImageShrinker } from './lib/image-shrink';
import { createAvatarFaces, prismaIsAvatar, registerAvatarFaceRoute } from './modules/users/avatar-faces';
import { createPrismaAttachmentRepository } from './modules/tasks/prisma-attachment-repository';
import { createLocalDiskStorage } from './modules/tasks/local-disk-storage';
import { createUploadPlaces } from './modules/files/upload-places';
import { createUploadMover } from './modules/files/upload-move';
import { createPrismaMoveStore } from './modules/files/prisma-upload-move';
import { removeStoredFile } from './lib/stored-files';
import { createAccessionDayStep } from './modules/notify-policy/accession-day';
import { createDependencyService } from './modules/tasks/dependency-service';
import { createPrismaDependencyRepository, createPrismaLinkedTaskRefs } from './modules/tasks/prisma-dependency-repository';
import { createRecurrenceService } from './modules/tasks/recurrence-service';
import { createPrismaRecurrencePort } from './modules/tasks/prisma-recurrence-port';
import { createPrismaPreferences } from './modules/users/user-preferences';
import { createPrismaManagerViewStore } from './modules/users/manager-view-routes';
import { createPrismaManagerViewLookup } from './modules/auth/prisma-manager-view-lookup';
import { isEffectiveAdmin } from './modules/auth/manager-view';
import { createUserService } from './modules/users/user-service';
import { createPrismaUserRepository as createPrismaUserMgmtRepository } from './modules/users/prisma-user-repository';
import { createNotificationService } from './modules/notifications/notification-service';
import { createKpisFromPrisma } from './modules/kpis/kpi-wiring';
import { createCourseHelper } from './modules/training/training-ask';
import { createTrainingFromPrisma } from './modules/training/training-wiring';
import { createPrismaLearningStore } from './modules/learning/prisma-learning-store';
import { createLearningService } from './modules/learning/learning-service';
import { createLearningSweep } from './modules/learning/learning-sweep';
import { unfinishedCourses } from './modules/learning/learning-courses';
import { createAppreciationService } from './modules/appreciations/appreciation-service';
import { createTrainingFileStore, trainingFilesDirFor } from './modules/training/training-files';
import { releaseOf, stampDueChange, type StampDeps } from './modules/kpis/kpi-stamps';
import { createPrismaNotificationRepository, createPrismaPreferenceStore, createPrismaReminderLogStore, pruneReminderLog } from './modules/notifications/prisma-notification-repository';
import type { NotificationRecord } from './modules/notifications/notification-repository';
import { buildDigests } from './modules/notifications/notification-digest';
import { sendDigests } from './modules/notifications/digest-dispatch';
import { createDailyEmailService } from './modules/daily-emails/daily-email-service';
import { createPrismaDailyEmailCheckStore, createPrismaDailyEmailRepository } from './modules/daily-emails/prisma-daily-email-repository';
import { createPrismaDailyEmailSources } from './modules/daily-emails/prisma-daily-email-sources';
import { createManagementFromPrisma, createWeeklySummaryFromPrisma } from './modules/management/management-wiring';
import { createProjectHealthService, type ProjectHealthService } from './modules/project-health/health-service';
import { projectChecklistItems } from './modules/project-health/checklist-next-actions';
import { createPrismaHealthSource } from './modules/project-health/prisma-health-source';
import { createMentionNotifier } from './modules/tasks/mention-notifier';
import { createNotifyPolicyService } from './modules/notify-policy/policy-service';
import { createPrismaPolicyStore } from './modules/notify-policy/policy-store';
import { createNoticeEmails, createPolicyWiring } from './modules/notify-policy/policy-wiring';
import { createHoldRelease, createPrismaHoldStore } from './modules/notify-policy/holds';
import { createPlannerSweep, createPrismaFirstRun, createPrismaReminderKeys, leadDaysOf } from './modules/notify-policy/planner-sweep';
import { blocksForWorkload, calendarTaskFacts, createCalendarPlannedHours, createPrismaCalendarStore, createPrismaReminderClaims, createPrismaReminderSweepStore, teamProjectIds } from './modules/calendar/prisma-calendar-store';
import { createCalendarExtras } from './modules/calendar/calendar-extras';
import { createReminderSweep } from './modules/calendar/reminder-sweep';
import { withWorkBlocks } from './modules/calendar/busy-blocks';
import { cachedBriefSummary, createSuggestedAction, prepBriefOnFor, runPrepBriefMorning, scheduleReader } from './modules/meetings/ai-meetings-routes';
import { createPrismaAiMeetings } from './modules/meetings/prisma-ai-meetings';
import { createPrepBriefs } from './modules/meetings/prep-brief';
import { createMeetingScheduler } from './modules/meetings/meeting-scheduler';
import { MEETING_AI_KEY, readMeetingAiSettings } from './modules/meetings/meeting-ai-settings';
import type { ChannelOutcome, NotificationDelivery } from './modules/notifications/notification-service';
import { isWorkingDay, workingDaysLate, type WorkCalendar } from './lib/working-days';
import { channelsForType } from './modules/notify-policy/policy';
import { runExclusive, createPrismaJobLockStore, onJobOutcome } from './lib/job-lock';
import { assignedNoticeTitle, createPrismaStartingTasksSource, createStartDayReminders } from './modules/tasks/start-day-reminders';
import { createJobGate } from './lib/job-gate';
import { databaseConnectionCode } from './lib/db-connection';
import { createShutdown } from './lib/shutdown';
import { installProcessSafetyNet } from './lib/process-safety-net';
import { createDatabaseHealth } from './lib/database-health';
import { pruneSignInRecords } from './modules/auth/sign-in-retention';
import { pruneByDataPolicy } from './modules/data-policy/retention';
import { createPersonalDataRemover } from './modules/data-policy/personal-data-removal';
import { createUpdateWindow } from './lib/update-window';
import { createDatabaseCheck, prismaDatabaseReads } from './modules/error-log/database-check';
import { databaseProbes } from './modules/error-log/database-probes';
import { isMuted, normalizePreferences } from './modules/notifications/notification-preferences';
import { filterTaskRecipients } from './modules/notifications/recipient-access';
import { activeCompaniesOf, DATED_SWEEP_TASKS, taskAudienceSelect, toAudienceFacts } from './modules/notifications/prisma-task-audience';
import { createDeviceTokenService } from './modules/device-tokens/device-token-service';
import { createPrismaDeviceTokenRepository } from './modules/device-tokens/prisma-device-token-repository';
import { createPushSender, type PushSender } from './modules/device-tokens/push-sender';
import { createFcmTransport, parseServiceAccount } from './modules/device-tokens/fcm-transport';
import { createPrismaUserStateLookup } from './modules/auth/prisma-user-state-lookup';
import { createAuthGuard } from './modules/auth/auth-guard';
import { createSessionRevoker } from './modules/auth/session-revoker';
import { createDeviceService } from './modules/devices/device-service';
import { createPrismaDeviceStore } from './modules/devices/prisma-device-store';
import { createCalendarFeedService } from './modules/calendar-feed/calendar-feed-service';
import { createWebPushService } from './modules/web-push/web-push-service';
import { createPrismaWebPushRepository } from './modules/web-push/prisma-web-push-repository';
import { createVapidKeyStore } from './modules/web-push/vapid-key-store';
import { createWebPushTransport } from './lib/web-push';
import { createPushFanOut } from './modules/device-tokens/push-fan-out';
import { createPrismaCalendarFeedStore } from './modules/calendar-feed/prisma-calendar-feed-store';
import { createClientAccessService } from './modules/client-view/client-access-service';
import { createPrismaClientShareStore } from './modules/client-view/prisma-client-share-store';
import { createPrismaClientViewSource } from './modules/client-view/client-view-source';
import { sharedLinkVideoUrl } from './modules/training/shared-link-video';
import { createPrismaClientFlags } from './modules/client-view/prisma-client-flags';
import { createInspectionService } from './modules/inspections/inspection-service';
import { createPrismaInspectionStore } from './modules/inspections/prisma-inspection-store';
import { createInspectionPorts } from './modules/inspections/prisma-inspection-ports';
import { createInspectionScheduleService } from './modules/inspections/inspection-schedules';
import { createPrismaInspectionScheduleSource } from './modules/inspections/prisma-inspection-schedule-source';
import { readProjectPicture } from './lib/pdf-image';
import { PDF_PICTURE_BOX } from './lib/pdf-document';
import { auditMinutesMovedAway } from './modules/client-view/client-view-events';
import { BACKUP_SETTINGS_KEY, readBackupSettings } from './modules/backups/backup-settings';
import { createBackupsFromPrisma } from './modules/backups/backup-wiring';
import { createMaintenance } from './lib/maintenance';
import { recoverInterruptedRestore, startPausedSite } from './modules/backups/restore-recovery';
import { restoreAction, restoreNoticeWords } from './modules/backups/restore-words';
import { createUsageFromPrisma, gb as usageGb, USAGE_WORDS } from './modules/system-usage/usage-wiring';
import { prismaSettingKeyValue } from './modules/backups/drive-connection';
import { SMS_BACKUP_GATEWAY_KEY, SMS_COUNTRIES_KEY, SMS_GATEWAY_KEY, SMS_REMINDERS_KEY } from './modules/sms/sms-config';
import { createSmsGateways, SMS_GATEWAYS_KEY } from './modules/sms/sms-gateways';
import { SMS_KINDS_KEY } from './modules/sms/sms-kinds';
import { createPrismaApprovalFacts, createPrismaMeetingSource, createPrismaUrgentOverdueTasks } from './modules/sms/prisma-sms-kind-facts';
import { createApprovalSource, createUrgentOverdueSource } from './modules/sms/sms-kinds';
import { SYSTEM_WORDS, createCrashMarker, createJobStreaks, createSystemSource, noBackupEvent, phoneOfflineEvent } from './modules/sms/sms-system';
import { SITE_ALERTS_KEY, SITE_ALERTS_STATE_KEY, SITE_ALERT_TEST_EMAIL, SITE_ALERT_TEST_SMS } from './modules/site-alerts/site-alert-rules';
import { createSiteAlerts, type TestOutcome } from './modules/site-alerts/site-alerts-service';
import { createPrismaSiteAlertFacts } from './modules/site-alerts/prisma-site-alerts';
import { createSmsSignIn } from './modules/sms/sms-signin';
import { gatewayFetch, createGatewayClient } from './modules/sms/gateway-client';
import { createSmsService } from './modules/sms/sms-service';
import { isValidE164 } from './modules/sms/phone';
import { createPrismaSmsStore } from './modules/sms/prisma-sms-store';
import { createPrismaSmsFacts } from './modules/sms/prisma-sms-facts';
import { createSmsHealth, SMS_HEALTH_KEY } from './modules/sms/sms-health';
import { createSmsNotDeliveredAlerts } from './modules/sms/sms-not-delivered';
import { createUrgentTaskDetails } from './modules/sms/prisma-urgent-task-details';
import type { SmsRouteDeps } from './modules/sms/sms-routes';
import { createWhatsAppConfig, WHATSAPP_CONFIG_KEY } from './modules/whatsapp/whatsapp-config';
import { createWhatsAppClient } from './modules/whatsapp/whatsapp-client';
import { createWhatsAppSender } from './modules/whatsapp/whatsapp-sender';
import { microsoftConfigFromEnv } from './modules/integrations/microsoft/microsoft-config';
import { createMicrosoftClient } from './modules/integrations/microsoft/microsoft-client';
import { createPrismaConnectionStore } from './modules/integrations/microsoft/connection-store';
import { createMicrosoftConnections } from './modules/integrations/microsoft/microsoft-connections';
import { createPrismaTeamsLinkStore } from './modules/integrations/microsoft/teams-link-store';
import { createTeamsMeetings } from './modules/integrations/microsoft/teams-meetings';

/** Validate an IANA time zone; fall back to Asia/Muscat (Oman) if misconfigured. */
function resolveTimeZone(tz: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return 'Asia/Muscat';
  }
}

/**
 * Firebase service-account credentials for phone push (FCM HTTP v1), from
 * FCM_SERVICE_ACCOUNT_JSON (the key file's JSON) or FCM_SERVICE_ACCOUNT_FILE (a path to it).
 * Returns null — push disabled — when neither is set or the key is unusable.
 */
function loadFcmServiceAccount(source: { json: string; file: string }, onProblem: (msg: string) => void) {
  const inline = source.json.trim();
  const file = source.file.trim();
  if (!inline && !file) return null;
  let json = inline ?? '';
  if (!inline && file) {
    try {
      json = readFileSync(file, 'utf8');
    } catch {
      onProblem('FCM_SERVICE_ACCOUNT_FILE could not be read; push notifications are disabled.');
      return null;
    }
  }
  const account = parseServiceAccount(json);
  if (!account) onProblem('FCM service account is missing project_id / client_email / private_key; push notifications are disabled.');
  return account;
}

import { createReportService } from './modules/reports/report-service';
import { createPrismaTaskExportSource } from './modules/tasks/task-export';
import { createPrismaProjectExportSource } from './modules/project-export/project-export-source';
import { createProjectPdfRunner } from './modules/project-export/project-pdf-run';
import { createPrismaReportDataSource } from './modules/reports/prisma-report-data-source';
import { cachedReportData } from './modules/reports/report-scope';
import { createSearchService, createCachedSearchDataSource } from './modules/search/search-service';
import { createPrismaSearchDataSource } from './modules/search/prisma-search-data-source';
import { createTaskSearchIndex } from './modules/search/task-search-index';
import { createTaskSearchEngine } from './modules/search/task-search-engine';
import { startTaskSearchSweeps } from './modules/search/task-search-sweeps';
import { createSearchIndex } from './modules/search/search-index';
import { createVocabulary } from './modules/search/search-fuzzy';
import { createPrismaSearchWords } from './modules/search/prisma-search-words';
import { createFileTextService } from './modules/search/file-text-service';
import { createSearchScope } from './modules/search/search-scope';
import { createSearchEngine } from './modules/search/search-engine';
import { createTopBarMeetings } from './modules/search/top-bar-meetings';
import { createSemanticSearch } from './modules/search/search-semantic';
import { createAiSearch } from './modules/search/search-ai';
import { startSearchSweeps } from './modules/search/search-sweeps';
import { createReaderContext } from './modules/search/search-reader-context';
import { createSavedSearches } from './modules/search/saved-searches';
import { createPrismaDecisions } from './modules/decisions/prisma-decisions';
import { createBookmarks } from './modules/bookmarks/bookmarks';
import { createStars } from './modules/stars/stars';
import { createPrismaProjectTasksSource } from './modules/project-tasks-excel/project-tasks-source';
import { createImportService } from './modules/imports/import-service';
import { createRooms, type RoomNotice } from './modules/rooms/rooms';
import { createRoomPictures } from './modules/rooms/room-pictures';
import { createDoor, forgetRoomPin } from './modules/rooms/room-door';
import { createDoorTemplates } from './modules/rooms/door-templates';
import { createWeather, WEATHER_SETTING_KEY } from './modules/weather/weather-service';
import { createWeatherCache } from './modules/weather/weather-cache';
import { createOpenMeteo } from './modules/weather/open-meteo';
import { createRoomReports } from './modules/rooms/room-reports';
import { createRoomAi } from './modules/rooms/room-ai';
import { createRoomsSwitch, ROOMS_SETTING_KEY, whileRoomsOn } from './modules/rooms/rooms-switch';
import { createPrismaMeetingRepository } from './modules/meetings/prisma-meeting-repository';
import { createMeetingService } from './modules/meetings/meeting-service';
import { createMeetingHistory } from './modules/meetings/meeting-history';
import { createMeetingDuplicator } from './modules/meetings/meeting-duplicate';
import { createPrismaMomImportStore } from './modules/meetings/prisma-mom-import';
import { createMeetingSeriesService } from './modules/meetings/meeting-series-service';
import { createPrismaMeetingListCounts, createPrismaProjectMeetingsSource } from './modules/meetings/prisma-project-meetings';
import { createMeetingAccess } from './modules/meetings/meeting-access';
import { createNamedSeriesService } from './modules/meetings/named-series-service';
import { createPrismaNamedSeriesStore } from './modules/meetings/prisma-named-series-store';
import { gatherAgendaSources } from './modules/meetings/agenda-sources';
import { createPrismaAgendaSources } from './modules/meetings/prisma-agenda-sources';
import { createPrismaAttendeeRepository } from './modules/meetings/prisma-attendee-repository';
import { createAttendeeService } from './modules/meetings/attendee-service';
import type { AttendeeRecord } from './modules/meetings/attendee-repository';
import { createMeetingEvents } from './modules/meetings/meeting-events';
import { createPrismaAgendaRepository } from './modules/meetings/prisma-agenda-repository';
import { createAgendaService } from './modules/meetings/agenda-service';
import { createPrismaMeetingDeciders, createPrismaNoteRepository } from './modules/meetings/prisma-note-repository';
import { createNoteService } from './modules/meetings/note-service';
import { createNoteFileService } from './modules/meetings/note-file-service';
import { createPrismaNoteFileRepository } from './modules/meetings/prisma-note-file-repository';
import { createNoteTaskService } from './modules/meetings/note-task-service';
import { createActionItemService } from './modules/meetings/action-item-service';
import { actionHistoryValue, createActionItemUpdateRule, createOwnItemOpen } from './modules/meetings/action-item-access';
import { createPrismaActionItemRepository } from './modules/meetings/prisma-action-item-repository';
import { createActivityService } from './modules/activity/activity-service';
import { createPrismaActivityRepository } from './modules/activity/prisma-activity-repository';
import { createAuditService } from './modules/audit/audit-service';
import { createPrismaAuditMeetings, createPrismaAuditPeople, createPrismaAuditProjects, createPrismaAuditRepository, createPrismaAuditTaskRefs } from './modules/audit/prisma-audit-repository';
import { createSettingsService } from './modules/settings/settings-service';
import { createAiConfigService } from './modules/ai/ai-config-service';
import { createAiFeatureService } from './modules/ai/ai-feature-service';
import { createPrismaAiUsageStore, pruneAiUsageDays } from './modules/ai/prisma-ai-usage-store';
import { createPrismaAiFeatureUsage } from './modules/ai/ai-feature-usage';
import { createAiFeedbackService } from './modules/ai/ai-feedback-service';
import { createAiQualityService } from './modules/ai-quality/quality-service';
import { createPrismaMicoAiFiles } from './modules/mico-ai/mico-ai-files';
import { createPrismaFinalMinutesRepository } from './modules/meetings/final-minutes-repository';
import { createPrismaMinutesSendRepository } from './modules/meetings/minutes-send-repository';
import { createMicoAiService } from './modules/mico-ai/mico-ai-service';
import { createMicoAiTools } from './modules/mico-ai/mico-ai-tools';
import type { MicoAiRecordsPort } from './modules/mico-ai/mico-ai-records';
import { createPrismaRulesPort } from './modules/mico-ai/rules/prisma-rules-port';
import { createAiDailyService, readSwitches } from './modules/ai-daily/ai-daily-service';
import { prepBriefsForDaily } from './modules/ai-daily/prep-brief-link';
import { createNewTask } from './modules/tasks/task-create';
import { projectArchived } from './modules/companies/project-archive';
import { createPrismaMicoAiData } from './modules/mico-ai/prisma-mico-ai-data';
import { createPrismaMicoAiRepository } from './modules/mico-ai/prisma-mico-ai-repository';
import { createMicoAiActions } from './modules/mico-ai/mico-ai-actions';
import { createMicoAiActionsPort } from './modules/mico-ai/mico-ai-actions-port';
import { createMinutesData } from './modules/meetings/minutes-routes';
import { minutesFacts } from './modules/meetings/final-minutes';
import { createPrismaAiConfigRepository } from './modules/ai/prisma-ai-config-repository';
import { createPrismaSettingsRepository } from './modules/settings/prisma-settings-repository';
import { createOtpService } from './modules/auth/otp-service';
import { createPrismaOtpStore } from './modules/auth/prisma-otp-store';
import { createPrismaOtpUserLookup } from './modules/auth/prisma-otp-user-lookup';
import { createPasswordResetService } from './modules/auth/password-reset-service';
import { createPrismaPasswordResetStore } from './modules/auth/prisma-password-reset-store';
import { createPrismaResetUserRepo } from './modules/auth/prisma-reset-user-repo';
import { hashPassword, verifyPassword } from './lib/password';
import { createEmailService } from './modules/email/email-service';
import { createMeetingNotifyService } from './modules/meetings/meeting-notify-service';
import { createMeetingReminderService } from './modules/meetings/meeting-reminder-service';
import { createPrismaAiJobStore } from './modules/ai-jobs/prisma-ai-job-store';
import { createAiJobRunner } from './modules/ai-jobs/ai-job-runner';
import { createAiFilesService } from './modules/ai-files/ai-files-service';
import { createPrismaAiProjectsSource } from './modules/ai-projects/prisma-ai-projects-source';
import { createAiProjectsJobs } from './modules/ai-projects/ai-projects-jobs';
import { readSwitches as readAiProjectSwitches } from './modules/ai-projects/ai-projects-settings';
import { createWeeklyRiskNotice, WEEKLY_MARK_KEY } from './modules/ai-projects/weekly-notice';
import { managedVisibleWhere as aiManagedWhere } from './modules/projects/project-managers';
import { createFinalMinutesAi } from './modules/meetings/final-minutes-ai';
import { createPrismaMeetingReminderSource, createPrismaMeetingReminderStore } from './modules/meetings/prisma-meeting-reminders';
import { configureBrand } from './modules/email/brand';
import { chooseTransport } from './modules/email/outbox-transport';
import { createEmailWebhookService } from './modules/email/email-webhook-service';
import { createPrismaEmailEventStore, createPrismaEmailLogStore, createPrismaSuppressionChecker } from './modules/email/prisma-email-event-store';
import { createPrismaEmailLogReader, createPrismaEmailRetryStore } from './modules/email/prisma-email-retry-store';
import { createEmailRetrier } from './modules/email/email-retry';
import { createRealtime } from './realtime/realtime';
import { changesPriorities, createPrioritiesService } from './modules/dashboard/priorities-service';
import { createActionItemPrioritySource, createApprovalPrioritySource, createChecklistPrioritySource, createPrismaTaskPrioritySource } from './modules/dashboard/prisma-priority-sources';
import { createPrismaDashboardLayoutStore } from './modules/dashboard/dashboard-layout-store';
import { createLogger } from './lib/logger';
import { createErrorReporter } from './lib/error-reporter';
import { withErrorLog } from './lib/error-log-logger';
import { createErrorLogService } from './modules/error-log/error-log-service';
import { createPrismaErrorLogRepository } from './modules/error-log/prisma-error-log-repository';
import { createMapStore } from './modules/error-log/stack';
// Onboarding: the sign-in challenge (password → emailed code), email verification, invitations' expiry,
// an administrator's "Send password reset", the forms' duplicate check.
import { hkdfSync } from 'node:crypto';
import { createSignInChallenges } from './modules/auth/sign-in-challenge';
import { createTwoStep, noticeTime, originOf } from './modules/auth/two-step';
import { createPrismaSignInAs } from './modules/auth/prisma-impersonation';
import { createAdminSignOutOnce } from './modules/auth/admin-sign-out-once';
import { createPrismaTrustedBrowserStore } from './modules/auth/prisma-trusted-browser-store';
import { createPrismaSignInChallengeStore, endEveryCode } from './modules/auth/prisma-sign-in-challenge-store';
import { createEmailVerification, createPrismaVerificationRepo } from './modules/auth/email-verification';
import { createOnboardingEvents, type OnboardingEvents } from './modules/users/onboarding-events';
import { createInvitationSweep, createPrismaExpiredInvitationStore } from './modules/users/invitation-sweep';
import { createFirstPassword, createPrismaFirstPasswordRepo } from './modules/auth/first-password';
import { createPrismaIdentityLookup } from './modules/users/identity-check';
import { createEventLoopWatch } from './lib/event-loop-watch';
import { createPrismaTaskFieldChanges } from './modules/offline/prisma-field-changes';
import { createPrismaUserLang } from './lib/prisma-user-lang';
import { pushInLanguage } from './modules/notifications/notice-text';
import { ForbiddenError as DepartmentForbiddenError } from './lib/http-errors';
import { withSentinelLock } from './lib/sentinel-lock';
import { createDepartmentService } from './modules/departments/department-service';
import { createPrismaDepartmentStore, DEPARTMENT_NAME_LOCK } from './modules/departments/prisma-department-store';
import { createPrismaBirthdayStore } from './modules/birthdays/prisma-birthday-store';
import { createBirthdayService } from './modules/birthdays/birthday-service';
import { createPrismaProfileSetupStore } from './modules/profile-setup/prisma-profile-setup-store';
import { createProfileSetupService } from './modules/profile-setup/profile-setup-service';
import { createProfileSweep } from './modules/profile-setup/profile-setup-sweep';
import { createBirthdaySweep } from './modules/birthdays/birthday-sweep';
import { createBirthdayAdminService } from './modules/birthdays/birthday-admin-service';
import { birthdayGreetingEmail } from './modules/birthdays/birthday-email';
import { translateText } from './lib/server-i18n';
import { createPrismaReportStore } from './modules/monthly-reports/prisma-report-store';
import { createSetupService as createMonthlyReportSetupService } from './modules/monthly-reports/setup-service';
import { createCycleSweep as createMonthlyReportSweep } from './modules/monthly-reports/cycle-sweep';
import { createReportService as createMonthlyReportService } from './modules/monthly-reports/report-service';
import { createPrismaFiguresSource as createMonthlyReportFigures } from './modules/monthly-reports/prisma-report-figures-source';
import { createReportFileStore as createMonthlyReportFileStore, monthlyReportFilesDirFor } from './modules/monthly-reports/report-files';
import { createManagementService as createMonthlyManagementService, MONTHLY_SUMMARY_JOB } from './modules/monthly-reports/management-service';
import { monthlyReportClock, monthlyReportSpreadMs, monthlyReportTestEnv } from './modules/monthly-reports/test-env';
import { todayKey as monthlyReportDay } from './lib/due-date';
import { createPrismaTargetStore as createKpiTargetStore } from './modules/kpis/kpi-stores';
import { leadsCompaniesRoles, managerCompanyIds as departmentManagerCompanyIds } from './modules/auth/company-manager';

async function main(): Promise<void> {
  // 1.23.14: the process's first minute and its stop (SIGTERM) are an update restart's: a database blip then
  // is a calm "Update restart" row in the Error log, not a red Server error (lib/update-window).
  const updateWindow = createUpdateWindow({ startedAt: Date.now() - process.uptime() * 1000 });
  const env = getEnv();
  // Arabic version, stage E: each person's language (User.locale) — what the server sends them is in it.
  const userLang = createPrismaUserLang(prisma);
  const baseLogger = createLogger({ service: 'mico360-api', level: env.NODE_ENV === 'production' ? 'info' : 'debug' });
  // ── The Error log (1.22.4, System Settings → Error log) ──────────────────────
  // What browsers report (errors, blocked files and scripts, slow pages) and the server's own errors:
  // every error line of `logger` below also goes there (lib/error-log-logger.ts) — a failed request
  // by its route, a background job by its name (logger.job). The hidden source maps of the web app
  // (WEB_ROOT/assets) and of this server's build (beside dist/src) give the original file:line.
  // Its own trouble is a warning line on the plain logger, so it never fails twice or loops.
  // The running build's version, build time and changelog (written by the build: dist/src/release.json),
  // read first: every server error the Error log records carries the version (also one at start-up).
  // package.json sits beside src/ when running from source, and two levels up from dist/src/.
  const packageFile = [resolvePath(__dirname, '..', 'package.json'), resolvePath(__dirname, '..', '..', 'package.json')].find((f) => existsSync(f))!;
  const packageVersion = (JSON.parse(readFileSync(packageFile, 'utf8')) as { version: string }).version;
  const release = loadReleaseFile(resolvePath(__dirname, 'release.json'), { version: packageVersion, startedAt: new Date() });
  let collectSetting: () => Promise<boolean> = async () => true; // the system setting, once settings exist (below)
  // "Collect browser errors", read at most every 30 seconds, one read at a time; the answer to a page
  // never waits for it (the last known value), only the very first read is waited for.
  let collecting: { at: number; on: boolean } | null = null;
  let collectingRead: Promise<boolean> | null = null;
  const readCollecting = (): Promise<boolean> => {
    collectingRead ??= collectSetting()
      .catch(() => collecting?.on ?? true)
      .then((on) => {
        collecting = { at: Date.now(), on };
        collectingRead = null;
        return on;
      });
    return collectingRead;
  };
  // Backup and recovery: set once the pause exists (below); until then nothing is paused.
  let sitePaused: () => boolean = () => false;
  const errorLog = createErrorLogService({
    paused: () => sitePaused(),
    repo: createPrismaErrorLogRepository(prisma),
    maps: createMapStore({ webRoot: env.WEB_ROOT ? resolvePath(process.cwd(), env.WEB_ROOT) : null, serverRoot: resolvePath(__dirname, '..') }),
    timeZone: resolveTimeZone(env.COMPANY_TIMEZONE),
    serverVersion: () => release.build.version,
    collecting: async () => {
      if (!collecting) return readCollecting();
      if (Date.now() - collecting.at > 30_000) void readCollecting();
      return collecting.on;
    },
    warn: (message, meta) => baseLogger.warn(message, meta),
    userNames: (ids) => resolveUserNames(ids),
    updateWindow: () => updateWindow.phase(),
  });
  const logger = withErrorLog(baseLogger, (message, ctx) => errorLog.recordServer(message, ctx));
  // 1.34.1 (review 7 Dec 2026, row 57): an error nobody caught goes to the Error log; a rejection never stops the
  // server, an uncaught exception stops it gracefully (code 1, the host starts it again) — lib/process-safety-net.
  let stopServer: ((reason: string, exitCode: number) => unknown) | null = null;
  installProcessSafetyNet(process, { log: (message, meta) => logger.error(message, meta), stop: () => stopServer, exit: (code) => process.exit(code) });
  // 1.23.1 (lib/job-gate): background jobs start once the database first answered (a deploy restart
  // recorded "Can't reach database server" for the every-minute jobs), try a blip once more, and stop
  // before the database client disconnects (the shutdown below).
  const jobs = createJobGate({ probe: () => prisma.$queryRaw`SELECT 1`, warn: (message, meta) => baseLogger.warn(message, meta) });
  // Backup and recovery (23 Dec 2026): a restore that was under way when the server stopped is undone from its
  // safety backup HERE — before anything below reads the database. When even that fails the data is half loaded:
  // only the paused site is started (the website's files, "the site is being restored", nothing from the database).
  const maintenance = createMaintenance();
  sitePaused = () => maintenance.paused;
  const leftover = await recoverInterruptedRestore(prisma, { env, cwd: process.cwd(), maintenance, jobs, logger: logger.job('restore') }).catch((err) => {
    logger.error('an unfinished restore could not be undone at start', { err });
    return 'stuck' as const;
  });
  if (leftover === 'stuck') {
    await jobs.stop(0);
    await startPausedSite({ port: env.PORT, host: env.HOST, webRoot: env.WEB_ROOT ? resolvePath(process.cwd(), env.WEB_ROOT) : null });
    logger.error('A restore is stuck: the site is paused. Follow "If a restore gets stuck" in docs/BACKUPS.md.', { port: env.PORT });
    return;
  }
  const errorReporter = createErrorReporter({
    dsn: env.SENTRY_DSN || undefined,
    // The failed request itself is already in the log and the Error log ("request failed").
    onReport: (err, ctx) => baseLogger.error('reported to error tracker', { err, ...ctx }),
  });

  const authService = createAuthService({
    users: createPrismaUserRepository(prisma),
    maxAttempts: env.ACCOUNT_LOCK_MAX_ATTEMPTS,
    lockMinutes: env.ACCOUNT_LOCK_MINUTES,
    logger,
    // Security audit 1.51.1: guesses lock the guessing address first; the whole account after 10 times as many.
    addressLocks: createAddressLocks({ max: env.ACCOUNT_LOCK_MAX_ATTEMPTS, lockMinutes: env.ACCOUNT_LOCK_MINUTES }),
    accountMaxAttempts: env.ACCOUNT_LOCK_MAX_ATTEMPTS * 10,
  });

  const projectRepository = createPrismaProjectRepository(prisma);
  // Who may be picked as a project's owner, manager or team: active people only.
  const peopleLookup = createPrismaPeopleLookup(prisma);
  // companies: which companies a project goes into and who may change them, and the payload's
  // companies (a company's week start, else the site's; read at most every 30 s; the site's zone).
  let siteWeek: { at: number; value: Promise<0 | 1 | 6> } | null = null;
  const siteWeekStart = () => {
    if (!siteWeek || Date.now() - siteWeek.at > 30_000) siteWeek = { at: Date.now(), value: settingsService.companyWeekStart().catch(() => 0 as const) };
    return siteWeek.value;
  };
  const projectCompanies = createProjectCompanies(prisma, { site: async () => ({ timeZone: companyTz, weekStart: await siteWeekStart() }) });
  // Late-bound: the realtime server re-checks who may see a project whose companies changed (MC1 Task 12 binds it).
  // companies: bound to the realtime server's re-check below (refreshCompanyAccess), once it exists.
  let onProjectAudienceChanged: OnProjectAudienceChanged = () => {};
  // 1.22 "Show my projects only": an administrator's own setting, read on every list (never cached).
  const myProjectsOnly = (userId: string) => readMyProjectsOnly(prisma, userId);
  // 1.23 Search everything: projects, meetings, notes, final minutes, task files and inspections in
  // search_index (tasks keep task_search_index), refreshed after the changes below, healed by sweeps;
  // the words of both for the spelling-mistake pass.
  const searchWords = createPrismaSearchWords(prisma);
  const searchVocabulary = createVocabulary({ load: searchWords.load, store: searchWords.store });
  const searchIndex = createSearchIndex({ prisma, logger, words: searchVocabulary });
  const projectServiceBase = createProjectService({ projects: projectRepository, people: peopleLookup, companies: projectCompanies, myProjectsOnly });
  // A project made, edited, archived or deleted is searched as it is now (never holding the request up).
  const projectService: typeof projectServiceBase = {
    ...projectServiceBase,
    createProject: async (...a) => { const r = await projectServiceBase.createProject(...a); void searchIndex.projectChanged(r.id); return r; },
    editProject: async (id, ...a) => { const r = await projectServiceBase.editProject(id, ...a); void searchIndex.projectChanged(id); return r; },
    updateProject: async (id, ...a) => { const r = await projectServiceBase.updateProject(id, ...a); void searchIndex.projectChanged(id); return r; },
    archiveProject: async (id) => { const r = await projectServiceBase.archiveProject(id); void searchIndex.projectChanged(id); return r; },
    deleteProject: async (id) => { await projectServiceBase.deleteProject(id); void searchIndex.projectChanged(id); },
  };

  const columnService = createColumnService({
    columns: createPrismaColumnRepository(prisma),
    // A column with tasks waiting for approval can't become a Done column (they would count as done).
    // Task archive: an archived task waiting for approval still keeps it from becoming a Done column.
    waitingTasksIn: (columnId) => countWaitingTasksIn(prisma, columnId),
  });

  // Late-bound (chat + realtime are created further down): a removed member leaves the project's
  // chat channel and live room at once instead of when their tab closes.
  let onMemberRemoved: (projectId: string, userId: string) => Promise<void> = async () => {};
  // 1.23.5 Project overview & health (made with the Management service below; read again after changes).
  let projectHealth: ProjectHealthService | null = null;
  const memberService = createMemberService({
    repo: createPrismaMemberRepository(prisma),
    projects: createPrismaProjectExistsLookup(prisma),
    people: peopleLookup,
    onMemberRemoved: (projectId, userId) => onMemberRemoved(projectId, userId),
    // companies: the Team tab marks who can no longer see the project (hasAccess: false).
    whoCanSee: (projectId, userIds) => companyAccess.whoCanSeeProject(projectId, userIds),
  });

  const projectAuthz = createProjectAuthz({ managers: createPrismaProjectManagerLookup(prisma) });
  // Object-level view authorization: gate task/column/member/comment reads to accessible projects.
  // Access follows project visibility only — being assigned to a task no longer grants access.
  const projectAccess = createProjectAccess({
    projects: projectRepository,
    managers: createPrismaProjectManagerLookup(prisma),
    myProjectsOnly, // 1.22: a list (the pick named) follows an administrator's "Show my projects only"
  });
  // companies: the access rule module (memberships and project companies, read fresh on every request).
  const companyAccess = createCompanyAccess(prisma);
  const personOptions = createPrismaPersonOptions(prisma);
  // companies (MC1 Task 10): who may be invited to a meeting, and a standalone meeting's company — one
  // pair of rules for the meeting routes and MICO AI's "schedule a meeting".
  const meetingInvitees = createPrismaMeetingInvitees(prisma, { companyAccess, personOptions });
  const meetingCompany = createMeetingCompanyRule({ checkPick: (viewer, id) => companyAccess.checkPick(viewer, id), fallbackCompanyId: (organizerId) => fallbackProjectCompanyId(prisma, organizerId) });

  // Late-bound so moving a task to a DONE column can spawn the next recurring instance (below).
  type TaskRec = import('./modules/tasks/task-repository').TaskRecord;
  let onTaskMoved: (task: TaskRec, prevColumnId: string, actorId?: string, extra?: MoveExtra) => Promise<void> = async () => {};
  let onTaskCreated: (task: TaskRec, info?: { autoDue: boolean; offline?: { madeAt: Date; sentAt: Date | null } }) => Promise<void> = async () => {};
  let onTaskDeleting: (task: TaskRec) => Promise<void> = async () => {};
  let onTaskUpdated: (before: TaskRec, after: TaskRec, actorId?: string, offline?: { madeAt: Date; sentAt: Date | null }) => Promise<void> = async () => {};
  /** SMS alerts: wake the SMS sweep soon (a task became Super Urgent, someone was assigned); set once it exists. */
  let smsKick: () => void = () => {};
  /** Task dependencies (18 Dec 2026): started while earlier tasks were unfinished — its activity line (set below). */
  let onStartedEarly: (task: TaskRec, earlier: import('./modules/tasks/start-early').EarlierTask[], actorId?: string, offline?: { madeAt: Date; sentAt: Date | null }) => Promise<void> = async () => {};
  const earlierTasks = createPrismaEarlierTasks(prisma);

  const companyTz = resolveTimeZone(env.COMPANY_TIMEZONE);
  /** 16 Dec 2026: a repeating task's next copy as answers carry it (next-occurrence). */
  const nextOccurrenceSelect = { id: true, key: true, title: true, dueDate: true, startDate: true, projectId: true } as const;
  // Task search: one normalised text per task (task_search_index), refreshed after every change the
  // services make (the hooks below call taskChanged), healed by the sweeps further down, and searched
  // by the top-bar search and the Search results page (GET /search/tasks).
  const taskSearchIndexBase = createTaskSearchIndex({ prisma, logger, words: searchVocabulary });
  // 1.23 (review C1): a task changed (moved, deleted, renamed) — the inspections carried out for it are
  // read again too, so they are never found by a task someone may no longer open.
  const taskSearchIndex: typeof taskSearchIndexBase = {
    ...taskSearchIndexBase,
    taskChanged: (taskId) => {
      void searchIndex.linkedTaskChanged(taskId);
      // 1.23.6: its checklist items and external contacts are results of their own.
      void searchIndex.taskPartsChanged(taskId);
      return taskSearchIndexBase.taskChanged(taskId);
    },
  };
  const taskSearchEngine = createTaskSearchEngine({ prisma, index: taskSearchIndex, timeZone: companyTz });
  // Task approvals: who may approve a project's tasks is who may manage it (admins, owner, named
  // manager, MANAGER members) — the person's current roles, read at the moment they act.
  const roleNamesOf = async (userId: string): Promise<string[]> => {
    const u = await prisma.user.findFirst({ where: { id: userId, deletedAt: null, status: 'ACTIVE' }, select: { roles: { select: { role: { select: { name: true } } } } } });
    return u ? u.roles.map((r) => r.role.name) : [];
  };
  // SMS alerts: who may set or remove Super Urgent (the task service decides; MICO AI cards say it first).
  const superUrgentRule = { maySet: async (userId: string, projectId: string) => projectAuthz.canManageProject(userId, await roleNamesOf(userId), projectId) };
  const approvalSource = createPrismaApprovalSource(prisma, { canManageProject: (u, r, p) => projectAuthz.canManageProject(u, r, p) });
  const taskService = createTaskService({
    tasks: createPrismaTaskRepository(prisma),
    projects: createPrismaProjectLookup(prisma),
    timeZone: companyTz, // anchors each task's board day (per-date boards)
    // Look up a target column's category so moving a card into a DONE stage completes the task.
    columns: {
      async categoryOf(columnId) {
        const col = await prisma.kanbanColumn.findUnique({ where: { id: columnId }, select: { category: true } });
        return col?.category ?? null;
      },
    },
    onMoved: (task, prevColumnId, actorId, extra) => onTaskMoved(task, prevColumnId, actorId, extra),
    // A task that needs approval, finished by someone who can't approve, waits (task-approval).
    approvals: {
      canApprove: async (userId, projectId) => projectAuthz.canManageProject(userId, await roleNamesOf(userId), projectId),
      columnsOf: (projectId) => prisma.kanbanColumn.findMany({ where: { projectId }, select: { id: true, category: true, position: true, enabled: true } }),
    },
    // An approval or send-back is saved: a step after it that fails (a notice, the comment) is logged.
    // Review fix #15: so is a step after a new task was saved (its history line, its approvers' notice).
    onError: (err, taskId, what) => logger.error(what ? `new task: ${what} failed` : 'task approvals: a step after the decision failed', { err, taskId }),
    // A re-opened task goes back to what its checklist says (it was forced to 100% when completed).
    checklistPercent: (taskId) => checklistPercentOf(prisma, taskId),
    // SMS alerts (owner, 11 Dec 2026): Super Urgent is set or removed only by administrators, company Managers and the
    // project's managers.
    superUrgent: superUrgentRule,
    onCreated: (task, info) => onTaskCreated(task, info),
    onUpdated: (before, after, actorId, offline) => onTaskUpdated(before, after, actorId, offline),
    onDeleting: (task) => onTaskDeleting(task),
    // A task can carry an inspection form (a scheduled check): only a form that is there.
    inspectionForms: { isLive: async (id) => (await prisma.inspectionForm.count({ where: { id, deletedAt: null } })) > 0 },
    // Task dependencies (warn only): its unfinished earlier tasks; a start made anyway is recorded.
    earlier: earlierTasks,
    onStartedEarly: (task, earlier, actorId, offline) => onStartedEarly(task, earlier, actorId, offline),
  });

  // The next occurrence lands on today's board in the company time zone.
  const recurrencePort = createPrismaRecurrencePort(prisma, { timeZone: companyTz });
  const recurrenceService = createRecurrenceService({
    tasks: recurrencePort,
    timeZone: companyTz,
    onError: (err, taskId) => logger.error('recurring task: next copy failed', { err, taskId }),
  });
  // onTaskMoved is wired below, once the notification + activity services exist.

  // Moving tasks to another project. Late-bound: the notifications are wired below.
  let onTaskProjectMoved: (move: MoveResult & { actorId: string }) => Promise<void> = async () => {};
  // What a column change does (late-bound: wired once notifications and activity exist, below).
  let statusChanged: StatusChangeEffects = async () => {};
  const taskMoveService = createTaskMoveService({
    repo: createPrismaTaskMoveRepository(prisma),
    timeZone: companyTz,
    // 1.22: the move dialog lists an administrator's own projects with "Show my projects only" (a list call).
    pickerProjectIds: (actor) => projectAccess.accessibleProjectIds(actor.id, actor.roles ?? [], null),
    checklistPercent: (taskId) => checklistPercentOf(prisma, taskId),
    // A move into or out of a Done column is a status change too: the next repeat copy, meeting
    // action items and the timeline line, as for a card moved on the board. Quietly: the move's own
    // notice says it was completed or re-opened (one notice, not a second "moved to Done").
    onStatusChanged: (task, prevColumnId, actorId, extra) => statusChanged(task, prevColumnId, actorId, { notify: false, ...(extra ?? {}) }),
    onMoved: (move) => onTaskProjectMoved(move),
    // Task dependencies (review, 18 Dec): moved into a started column, the same start check and activity line as a board move.
    earlier: earlierTasks,
    onStartedEarly: (task, earlier, actorId) => onStartedEarly(task, earlier, actorId),
    onError: (err, taskId) => logger.error('moving a task to another project: a follow-up step failed', { err, taskId }),
  });

  // Late-bound so assignment can create notifications + activity once those services exist (below).
  let onTaskAssigned: (taskId: string, userIds: string[], actorId?: string, offline?: { madeAt: Date; sentAt: Date | null }) => Promise<void> = async () => {};
  let onTaskUnassigned: (taskId: string, userId: string, actorId?: string, offline?: { madeAt: Date; sentAt: Date | null }) => Promise<void> = async () => {};

  const assigneeService = createAssigneeService({
    repo: createPrismaAssigneeRepository(prisma),
    taskLookup: createPrismaTaskLookup(prisma),
    onAssigned: (taskId, userIds, actorId, offline) => onTaskAssigned(taskId, userIds, actorId, offline),
    onUnassigned: (taskId, userId, actorId, offline) => onTaskUnassigned(taskId, userId, actorId, offline),
    // 1.24: a task with guests keeps at least one team member (late-bound: the guest service is made below).
    beforeUnassign: async (taskId, userIds, opts) => guestServiceRef?.assertTeamStays(taskId, userIds, opts),
  });
  // 1.24 Guests: made once the task history is (below); the services above reach it through this.
  let guestServiceRef: GuestService | null = null;

  const watcherRepo = createPrismaWatcherRepository(prisma);
  const watcherService = createWatcherService({ repo: watcherRepo, taskLookup: createPrismaTaskLookup(prisma) });

  // Which of these users are active, which of them are admins (admins can see every task), and
  // their active companies (companies: the team sees a project only inside one of its companies).
  const activeUserFacts = async (userIds: string[]): Promise<{ activeIds: string[]; adminIds: string[]; companiesOf: Map<string, string[]> }> => {
    if (userIds.length === 0) return { activeIds: [], adminIds: [], companiesOf: new Map() };
    const [users, companiesOf] = await Promise.all([
      prisma.user.findMany({
        where: { id: { in: userIds }, deletedAt: null, status: 'ACTIVE' },
        select: { id: true, roles: { select: { role: { select: { name: true } } } } },
      }),
      activeCompaniesOf(prisma, userIds),
    ]);
    return { activeIds: users.map((u) => u.id), adminIds: users.filter((u) => u.roles.some((r) => r.role.name === 'ADMIN')).map((u) => u.id), companiesOf };
  };
  // Of these users, those who can still open the task (never the actor): a watcher or @mention
  // outside the project — or anyone, once the project is deleted — hears nothing about it.
  const visibleTaskRecipients = async (taskId: string, userIds: string[], actorId?: string | null): Promise<string[]> => {
    const ids = [...new Set(userIds)].filter((id) => id !== actorId);
    if (ids.length === 0) return [];
    const task = await prisma.task.findFirst({ where: { id: taskId, deletedAt: null }, select: taskAudienceSelect });
    if (!task) return [];
    return filterTaskRecipients(ids, toAudienceFacts(task), { ...(await activeUserFacts(ids)), excludeUserId: actorId });
  };
  // Everyone who should hear about a task: its assignees plus anyone watching (following) it.
  const taskRecipientIds = async (taskId: string, actorId?: string | null): Promise<string[]> => {
    const [assignees, watcherIds] = await Promise.all([
      prisma.taskAssignee.findMany({ where: { taskId }, select: { userId: true } }),
      watcherRepo.listWatcherIds(taskId),
    ]);
    return visibleTaskRecipients(taskId, [...assignees.map((a) => a.userId), ...watcherIds], actorId);
  };

  const tagService = createTagService({
    repo: createPrismaTagRepository(prisma),
    taskLookup: createPrismaTaskLookup(prisma),
    onChanged: (taskId) => taskSearchIndex.taskChanged(taskId),
  });

  // 1.23.3 nested checklists: several per task, sub-items, people and due days, 30-day Undo/Restore.
  const checklistStore = createPrismaChecklistStore(prisma);
  const checklistQueries = createPrismaChecklistQueries(prisma);
  const namesOfUsers = async (ids: string[]): Promise<Map<string, string>> => {
    const users = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, firstName: true, lastName: true } }) : [];
    return new Map(users.map((u) => [u.id, [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username]));
  };
  // Automatic rules (16 Dec 2026): bound below once the rule engine exists — services made before it tell it about
  // a file added, a checklist finished and custom field changes through this (never awaited by their saves).
  let ruleHook: (event: RuleEvent) => void = () => {};
  const checklistService = createChecklistService({
    store: checklistStore,
    taskLookup: createPrismaTaskLookup(prisma),
    // An item is given to someone who may be given the task itself (its project's team; never clients).
    eligibleAssignees: async (taskId, ids) => {
      const t = await prisma.task.findFirst({ where: { id: taskId, deletedAt: null }, select: { projectId: true } });
      return t ? projectAudienceIds(prisma, t.projectId, ids) : [];
    },
    namesOf: namesOfUsers,
    // The task's own progress (what the board card shows) follows its checklist while it is open;
    // a completed task stays at 100%.
    onProgress: async (taskId, percent) => {
      await prisma.task.updateMany({ where: { id: taskId, completedAt: null }, data: { progress: percent } });
    },
    onChanged: (taskId) => taskSearchIndex.taskChanged(taskId),
    onAllDone: (taskId, actorId) => ruleHook({ type: 'CHECKLIST_DONE', taskId, actorId }),
  });

  // External contacts on tasks: the people outside the company responsible for a task. Never
  // emailed or notified — the task's history notes each change.
  const externalContactService = createExternalContactService({
    repo: createPrismaExternalContactRepository(prisma),
    taskLookup: createPrismaTaskLookup(prisma),
    onChanged: (taskId) => taskSearchIndex.taskChanged(taskId),
    // 1.24: contacts are guests; a task left with guests and no team member gets the person responsible.
    ensureResponsible: async (taskId, actorId) => guestServiceRef?.ensureResponsible(taskId, actorId),
  });

  // Late-bound so a comment @mention can notify the mentioned users once notifications exist (below).
  let onCommentMention: (taskId: string, authorId: string, usernames: string[], body?: string) => Promise<void> = async () => {};
  // Late-bound so any comment notifies the task's assignees once notifications exist (below).
  let onComment: (taskId: string, authorId: string, commentId: string, info?: import('./modules/tasks/comment-service').CommentNoticeInfo) => Promise<void> = async () => {};
  // 1.23: a reply marked "Visible to client" emails the client whose comment it answers (late-bound: email is made below).
  let onClientReply: (reply: import('./modules/tasks/comment-repository').CommentRecord) => Promise<void> = async () => {};
  // 1.23.7: client accounts' notices — the portal bell and their emails (late-bound: email is made below).
  let clientNotices: ClientNotices | null = null;

  const commentService = createCommentService({
    repo: createPrismaCommentRepository(prisma),
    taskLookup: createPrismaTaskLookup(prisma),
    onMention: (taskId, authorId, usernames, body) => onCommentMention(taskId, authorId, usernames, body),
    onComment: (taskId, authorId, commentId, info) => onComment(taskId, authorId, commentId, info),
    onChanged: (taskId) => taskSearchIndex.taskChanged(taskId),
    onClientReply: (reply) => onClientReply(reply),
  });

  // Late-bound chat notification hooks (wired once notifications exist, below).
  let onChatMention: (usernames: string[], authorId: string, conversationId: string) => Promise<void> = async () => {};
  let onChatDirect: (recipientId: string, authorId: string, conversationId: string) => Promise<void> = async () => {};
  let onChatRead: (conversationId: string, userId: string) => Promise<void> = async () => {};

  // Shared file storage + allow-list for task AND chat attachments.
  const attachmentStorage = createLocalDiskStorage({ baseDir: env.UPLOAD_DIR, publicPrefix: '/uploads' });
  // 1.23.39 Upload folders: new files go under their company's folder (modules/files/upload-places.ts).
  const uploadPlaces = createUploadPlaces(prisma);
  // 1.23.29 Private file links: task and chat files' addresses are signed for the person they are given to
  // (modules/files). The key is made from the server's own secret: no new setting is needed.
  const fileLinks = createFileLinks({ secret: env.FILE_LINK_SECRET.trim() || env.JWT_ACCESS_SECRET, minutes: env.FILE_LINK_MINUTES });

  const chatService = createMessageService({
    conversations: createPrismaConversationRepository(prisma),
    participants: createPrismaParticipantRepository(prisma),
    messages: createPrismaMessageRepository(prisma),
    reactions: createPrismaReactionRepository(prisma),
    attachments: createPrismaChatAttachmentRepository(prisma),
    storage: attachmentStorage, // so deleting a message also deletes its attachment files
    members: createPrismaChatMemberLookup(prisma),
    onMention: (e) => onChatMention(e.usernames, e.authorId, e.conversationId),
    onDirectMessage: (e) => onChatDirect(e.recipientId, e.authorId, e.conversationId),
    onRead: (e) => onChatRead(e.conversationId, e.userId),
    logger,
  });

  const attachmentAllowedMime = env.UPLOAD_ALLOWED_MIME.split(',').map((s) => s.trim()).filter(Boolean);

  // Attached pictures (tasks and chat) are stored smaller; if the picture library won't load on
  // this server they are kept at full size, which the log and /health say.
  const imageShrinker = createImageShrinker({ warn: (msg, meta) => logger.warn(msg, meta) });
  // Avatar thumbnails (11 Nov): every face loads a small copy of the photo, kept beside the uploads.
  const avatarFaces = createAvatarFaces({
    dir: env.UPLOAD_DIR,
    readOriginal: async (key) => {
      if (!attachmentStorage.read) throw new Error('uploads can’t be read back');
      return attachmentStorage.read(key);
    },
    isAvatar: prismaIsAvatar(prisma),
    toFace: (content) => imageShrinker.toFace(content),
    // The picture library didn't load: faces use the photos themselves, with no work per view.
    canMake: () => imageShrinker.status() !== false,
    warn: (msg, meta) => logger.warn(msg, meta),
  });
  /** 1.23.11: a project's picture at 200 dpi for the PDF header's 26 pt badge. */
  const fitProjectImage = (raw: Buffer) => imageShrinker.toDocumentPicture(raw, PDF_PICTURE_BOX.mark);
  void imageShrinker.check().then((on) => {
    if (on) logger.info('Attached pictures are made smaller to save space');
  });

  const attachmentService = createAttachmentService({
    repo: createPrismaAttachmentRepository(prisma),
    taskLookup: createPrismaTaskLookup(prisma),
    storage: attachmentStorage,
    maxSizeBytes: env.UPLOAD_MAX_BYTES,
    allowedMimeTypes: attachmentAllowedMime,
    maxTotalBytesPerTask: env.UPLOAD_MAX_TOTAL_BYTES_PER_TASK,
    shrinkImage: imageShrinker.shrink,
    companyOfTask: (taskId) => uploadPlaces.companyOfTask(taskId),
    // 1.23: a file added or removed — its task's files are searched as they are now, and the text in a
    // new file is read in the background (never holding up the upload).
    onChanged: (taskId) => {
      void searchIndex.taskFilesChanged(taskId);
      void fileTexts.taskFilesAdded(taskId);
      return taskSearchIndex.taskChanged(taskId);
    },
    onAdded: (taskId, uploadedById) => ruleHook({ type: 'FILE_ADDED', taskId, actorId: uploadedById }),
    // Review fix #23: a file storage won't delete is logged with its key (never quietly left).
    logger,
  });

  // Task dependencies (review, 18 Dec 2026): Ready to start is once per time a task becomes ready — held back again (a new
  // unfinished earlier task, or a finished one open again), its mark is cleared so it can be told again.
  const readyPorts = createPrismaReadyPorts(prisma);
  const readyRearm = createReadyRearm({ ...readyPorts, onError: (err, taskId) => logger.error('ready to start: clearing the mark failed', { err, taskId }) });
  const dependencyService = createDependencyService({
    repo: createPrismaDependencyRepository(prisma),
    taskLookup: createPrismaTaskLookup(prisma),
    onLinked: (taskId, dependsOnTaskId) => readyRearm.linked(taskId, dependsOnTaskId),
  });

  // Late-bound: the token service is created further down, but a password change must revoke
  // the user's other sessions, so the user service takes a closure resolved once it exists.
  let revokeSessions: (userId: string) => Promise<void> = async () => {};
  // Late-bound to the realtime server (below): a suspended / deleted / demoted user's open sockets
  // are closed, not left streaming until the tab is closed.
  let onSessionsRevoked: (userId: string) => void = () => {};
  // Late-bound to the shared sign-in check (below): an account change it must read again at once.
  let forgetAccountState: (userId: string) => void = () => {};
  // Late-bound to the token service (below): a self password change hands the caller a fresh session.
  let issueSession: (u: { id: string; roles: string[]; tokenVersion: number }) => Promise<{ accessToken: string; refreshToken: string }> = async () => {
    throw new Error('token service not ready');
  };
  // ── 1.23 automatic Teams links (docs/microsoft-teams-setup.md) ──────────────
  // Each organizer's own Microsoft account makes the meeting's Teams link. Off — and hidden everywhere —
  // without MS_CLIENT_ID, MS_CLIENT_SECRET, MS_TENANT_ID and MS_TOKEN_KEY.
  const microsoftSetup = microsoftConfigFromEnv(env);
  for (const problem of microsoftSetup.problems) logger.warn(problem);
  const microsoftConnectionStore = createPrismaConnectionStore(prisma);
  const microsoftClient = microsoftSetup.config ? createMicrosoftClient(microsoftSetup.config) : null;
  const microsoftConnections =
    microsoftSetup.config && microsoftClient
      ? createMicrosoftConnections({
          config: microsoftSetup.config,
          client: microsoftClient,
          store: microsoftConnectionStore,
          isActiveUser: async (userId) => (await prisma.user.count({ where: { id: userId, deletedAt: null, status: 'ACTIVE' } })) > 0,
          logger,
        })
      : null;
  const teamsMeetings = createTeamsMeetings({ connections: microsoftConnections, client: microsoftClient, store: createPrismaTeamsLinkStore(prisma), logger });
  logger.info('Microsoft Teams links', { enabled: Boolean(microsoftConnections), tenants: microsoftSetup.config?.tenant.mode ?? null });

  const userMgmtRepository = createPrismaUserMgmtRepository(prisma);
  // MICO AI's chats (their service is built further down): a deleted person's chats go with them.
  const micoAiRepository = createPrismaMicoAiRepository(prisma);
  const userService = createUserService({
    users: userMgmtRepository,
    revokeSessions: (userId) => revokeSessions(userId),
    onSessionsRevoked: (userId) => onSessionsRevoked(userId),
    // Review follow-up to N1: a reactivated account is read again by the sign-in check at once.
    onAccountChanged: (userId) => forgetAccountState(userId),
    issueSession: (u) => issueSession(u),
    // The device-token repository is created below; this runs only when access is revoked.
    forgetDevices: (userId) => forgetPushDevices(userId),
    onDeleted: (userId) => micoAiRepository.deleteAllForUser(userId).then(() => undefined),
    // 1.23: a stopped or deleted account's Microsoft Teams connection is deleted (even with the feature off).
    onDeactivated: async (userId) => {
      microsoftConnections?.forgetAccess(userId);
      // 1.28: a stopped or deleted account's room PIN goes too.
      await forgetRoomPin(prisma, userId).catch((err) => logger.error('meeting rooms: removing a stopped account’s room PIN failed', { err, userId }));
      const removed = await microsoftConnectionStore.remove(userId).catch((err) => {
        logger.error('Microsoft Teams: deleting a stopped account’s connection failed', { err, userId });
        return false;
      });
      if (removed) {
        await auditService
          .record({ userId: null, module: 'integrations', action: 'microsoft.disconnect', entityId: userId, oldValue: null, newValue: { reason: 'account deactivated' }, ip: null })
          .catch((err) => logger.error('audit write failed', { err }));
      }
    },
    // Their tasks are found by their name: re-read those tasks with the new one.
    onRenamed: (userId) => taskSearchIndex.refreshForUser(userId).then(() => undefined, (err) => logger.error('task search: indexing a renamed person’s tasks failed', { err, userId })),
    // Onboarding: an email change ends open codes, is audited and tells the old address (bound below,
    // once the email service exists).
    onEmailChanged: (userId, from, to, actor) => onboardingEvents?.emailChanged(userId, from, to, actor) ?? Promise.resolve(),
  });
  let onboardingEvents: OnboardingEvents | null = null;
  // Resolve user/project ids → display names for server-rendered documents (meeting minutes).
  const resolveUserNames = async (ids: string[]): Promise<Map<string, string>> => {
    const map = new Map<string, string>();
    await Promise.all(
      [...new Set(ids)].map(async (uid) => {
        const u = await userMgmtRepository.findById(uid).catch(() => null);
        if (u) map.set(uid, `${u.firstName} ${u.lastName}`.trim() || u.username);
      }),
    );
    return map;
  };
  const resolveProject = async (projectId: string) => {
    const p = await projectRepository.findById(projectId).catch(() => null);
    if (!p) return null;
    return {
      name: p.name,
      code: p.code,
      number: p.number,
      color: p.color,
      icon: p.icon,
      imageUrl: p.imageUrl,
      clientName: p.clientName,
      status: p.status,
      ownerId: p.ownerId,
      startDate: p.startDate ? p.startDate.toISOString() : null,
      targetDate: p.targetDate ? p.targetDate.toISOString() : null,
    };
  };

  // Phone push (FCM HTTP v1) — only when Firebase credentials are configured; otherwise
  // notifications stay in-app (and in the app's own polling) exactly as before.
  const deviceTokenRepository = createPrismaDeviceTokenRepository(prisma);
  const fcmAccount = loadFcmServiceAccount({ json: env.FCM_SERVICE_ACCOUNT_JSON, file: env.FCM_SERVICE_ACCOUNT_FILE }, (msg) => logger.warn(msg));
  const fcmSender: PushSender | undefined = fcmAccount
    ? createPushSender({ deviceTokens: deviceTokenRepository, transport: createFcmTransport({ serviceAccount: fcmAccount }) })
    : undefined;
  if (!fcmSender) logger.info('phone push disabled (no FCM service account configured)');
  // 1.28 Notices on the installed website (Web Push, VAPID): always on — the server makes its own key pair
  // once (system settings, the private key sealed). Pushes go to the phone and the website alike, so the
  // Phone column, quiet hours and Pause apply to both.
  const webPushRepository = createPrismaWebPushRepository(prisma);
  const vapidKeys = createVapidKeyStore(prisma, secretBoxFromEnv(env), {
    // The secret key changed and the old pair is lost: subscriptions made with it can't be sent to any more.
    onReplaced: () => prisma.webPushSubscription.deleteMany({}),
    logger,
  });
  const vapidSubject = env.SUPPORT_EMAIL.includes('@') ? `mailto:${env.SUPPORT_EMAIL}` : env.APP_URL;
  const webPushService = createWebPushService({
    repository: webPushRepository,
    keys: () => vapidKeys.keys(),
    transport: async (keys) => createWebPushTransport({ keys, subject: vapidSubject }),
    // Tests only: a local stand-in push service (never honoured in production).
    extraHosts: env.NODE_ENV === 'production' ? [] : env.WEB_PUSH_TEST_HOSTS.split(',').map((h) => h.trim()).filter(Boolean),
    logger,
  });
  const pushSender: PushSender = createPushFanOut([fcmSender, webPushService.sender]);
  const forgetPushDevices = async (userId: string) => {
    await deviceTokenRepository.deleteForUser(userId);
    await webPushService.forgetUser(userId);
  };

  // Each stored notification also reaches the person's open pages at once (the website's live
  // pop-up for meeting reminders); late-bound to the realtime server, created further down.
  let onNotificationDelivered: (record: NotificationRecord) => void = () => {};
  // Notification & Scheduling centre: each notice's bell, push and email by its person's rules (channels,
  // required kinds, quiet hours, Pause) — bound further down, once the company rules exist.
  let notificationDelivery: NotificationDelivery | undefined = undefined;
  const notificationService = createNotificationService({
    notifications: createPrismaNotificationRepository(prisma),
    preferences: createPrismaPreferenceStore(prisma),
    push: pushSender,
    logger,
    onDelivered: (record) => onNotificationDelivered(record),
    // 1.23: client accounts never get a notification (no bell, no phone push).
    isClient: createIsClient(prisma),
    delivery: {
      decide: (userId, type, opts) => notificationDelivery!.decide(userId, type, opts),
      hold: (entry) => notificationDelivery!.hold(entry),
      email: (userId, input) => notificationDelivery!.email(userId, input),
    },
    // Arabic version: each person's push and live pop-up in their own language.
    langOf: userLang.byId,
  });
  const deviceTokenService = createDeviceTokenService({ deviceTokens: deviceTokenRepository });

  // Speed (Dec 2026, audit fix 5): the page's report calls share one read per scope for 30 s — forgotten after any
  // change the server saves (below, onResponse), so a report never shows figures from before a save.
  const reportData = cachedReportData(createPrismaReportDataSource(prisma), { ttlMs: 30_000 });
  const reportService = createReportService({ data: reportData, timeZone: companyTz, weekStart: () => settingsService.companyWeekStart() });

  // Cache the top bar's snapshot (projects and people by name) for a few seconds so bursty, debounced
  // searches don't reload them per keystroke — important on low-memory hosts. Who may see what is
  // applied on every search; meetings come from the index (searchEverything.meetings below).
  const searchService = createSearchService({
    data: createCachedSearchDataSource(createPrismaSearchDataSource(prisma), { ttlMs: 15_000 }),
    // Its tasks: the best few of the full task search, per request.
    tasks: taskSearchEngine,
  });

  // Meetings & Meeting Notes module (project-linked and standalone).
  // A meeting re-filed under another project takes its shown minutes off the old client page (in the
  // same write); the audit line is late-bound to the audit service, created further down.
  let onClientMinutesHidden: (hidden: import('./modules/meetings/prisma-meeting-repository').ClientMinutesHidden) => void = () => {};
  const meetingRepository = createPrismaMeetingRepository(prisma, { onClientMinutesHidden: (h) => onClientMinutesHidden(h) });
  const agendaSourceStore = createPrismaAgendaSources(prisma);
  const isActiveUser = async (userId: string): Promise<boolean> =>
    (await prisma.user.count({ where: { id: userId, deletedAt: null, status: 'ACTIVE' } })) > 0;
  // Who may change a meeting: organizer, creator, admin — or whoever manages its project
  // (the project's manager or owner, or a MANAGER member: project-managers, as for moving tasks).
  const meetingAccess = createMeetingAccess({
    meetings: meetingRepository,
    projectAccess: {
      canViewProject: (userId, roles, projectId) => projectAccess.canViewProject(userId, roles, projectId),
      // companies: a picked company narrows the meetings list's projects (MC1 Task 8 passes it).
      accessibleProjectIds: (userId, roles, pick?: string | null) => projectAccess.accessibleProjectIds(userId, roles, pick),
      canManageProject: (userId, roles, projectId) => projectAuthz.canManageProject(userId, roles, projectId),
    },
    // companies (MC1 Task 10): someone invited from outside the project's companies gets the invitee view.
    meetingView: (viewer, m) => companyAccess.meetingView(viewer, m),
    // 1.26: a list's canEdit/canManage — the person's attendee rows and company views read at once.
    memberships: (userId, ids) => meetingRepository.memberships!(userId, ids),
    meetingViews: (viewer, metas) => meetingViewsOf(prisma, viewer, metas),
  });
  const canEditMeeting = (userId: string, roles: string[], meetingId: string) => meetingAccess.canEditMeeting(userId, roles, meetingId);
  // 1.26: the organizer level (organizer, co-organizers, creator, project manager, admin) — people, Teams link.
  const canManageMeeting = (userId: string, roles: string[], meetingId: string) => meetingAccess.canManageMeeting(userId, roles, meetingId);
  // 1.23.1 Merge tasks. Late-bound: search and the people following the main task are told below.
  let onTasksMerged: (result: MergeResult & { actorId: string }) => Promise<void> = async () => {};
  let onMergeUndone: (result: UndoResult & { actorId: string }) => Promise<void> = async () => {};
  const taskMergeService = createTaskMergeService({
    prisma,
    timeZone: companyTz,
    // Duplicate files are compared by content (the same name and size first).
    readFile: async (storageKey) => (attachmentStorage.read ? attachmentStorage.read(storageKey).catch(() => null) : null),
    checklistPercent: (taskId, db) => checklistPercentOf(db, taskId),
    canViewMeeting: (userId, roles, meetingId) => meetingAccess.canViewMeeting(userId, roles, meetingId),
    // A blocker link to a task the person can't open is never named or counted in the preview.
    canViewTask: (userId, roles, taskId) => projectAccess.canViewTask(userId, roles, taskId),
    // What a status change does (history line, a repeating task's next copy, action items), quietly:
    // the merge's own notice says it.
    onStatusChanged: async (taskId, prevColumnId, actorId, extra) => statusChanged(await taskService.getTask(taskId), prevColumnId, actorId, { notify: false, ...(extra ?? {}) }),
    // A write already on its way to a merged task (a slow upload) is moved to the main task: looked for again later.
    lateWriteChecksMs: [30_000, 120_000],
    onMerged: (result) => onTasksMerged(result),
    onUndone: (result) => onMergeUndone(result),
    onError: (err, what) => logger.error(`merging tasks: a step ${what} failed`, { err }),
  });
  // 1.23 Meeting series: named series of related meetings (repeat families are in one each). Its
  // people, agenda, roles and task numbers are read through arrows: those are set up further down.
  const namedSeriesService = createNamedSeriesService({
    store: createPrismaNamedSeriesStore(prisma),
    meetings: meetingRepository,
    canViewProject: (userId, roles, projectId) => projectAccess.canViewProject(userId, roles, projectId),
    canManageProject: (userId, roles, projectId) => projectAuthz.canManageProject(userId, roles, projectId),
    meetingView: (viewer, m) => companyAccess.meetingView(viewer, m),
    userNames: (ids) => resolveUserNames(ids),
    // 1.22.3: a linked task's number only for a reader who may open it (an administrator's every project;
    // anyone else's by the team and company rule, "Show my projects only" not applied).
    taskKeys: async (ids, viewer) => resolveTaskKeys(ids, await projectAccess.accessibleProjectIds(viewer.id, viewer.roles)),
    rolesOf: async (userId) => (await userStateLookup(userId))?.roles ?? [],
    attendeesOf: (meetingId) => attendeeRepository.listByMeeting(meetingId),
    agendaOf: (meetingId) => agendaService.listAgenda(meetingId),
    inviteCandidates: async (viewer, target) =>
      (await meetingInvitees.candidates(viewer, target)).map((p) => ({ id: p.id, name: `${p.firstName} ${p.lastName}`.trim() || p.username })),
    onMeetingsChanged: (ids) => {
      for (const id of ids) broadcastMeetingChange(id, 'meeting:updated');
    },
    timeZone: companyTz,
  });
  // After every meeting change (made, changed, cancelled — a repeat made by the daily job too): a meeting
  // moved to another project (company) leaves its series there (a repeat: into one in its new place), and a
  // repeat in no series gets one. A deleted meeting's automatic series, left empty, goes.
  const followSeriesPlace = async (meeting: import('./modules/meetings/meeting-repository').MeetingRecord, kind: string) => {
    const work = kind === 'deleted' ? namedSeriesService.afterDeleted(meeting) : namedSeriesService.followPlace(meeting);
    await work.catch((err) => logger.error('meeting series: following a meeting change failed', { err, meetingId: meeting.id, kind }));
  };
  // Live meeting events reach the project's room AND the organizer, creator and internal attendees
  // (standalone meetings have no room), once per socket. The audience is read without the
  // deleted filter so a deletion is announced too.
  const meetingEvents = createMeetingEvents({
    loadAudience: async (meetingId) => {
      const m = await prisma.meeting.findUnique({
        where: { id: meetingId },
        select: { projectId: true, organizerId: true, createdById: true, attendees: { select: { userId: true } } },
      });
      if (!m) return null;
      return { projectId: m.projectId, organizerId: m.organizerId, createdById: m.createdById, attendeeUserIds: m.attendees.map((a) => a.userId).filter((u): u is string => !!u) };
    },
    emit: (audience, event, payload) => broadcastToAudience(audience, event, payload),
    onError: (err) => logger.error('meeting realtime event failed', { err }),
  });
  // 1.23: every change to a meeting (its notes, agenda, decisions, action items, minutes) also re-reads
  // it for search — once a burst of changes settles (a live meeting's notes come quickly).
  const meetingSearchTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const meetingSearchChanged = (meetingId: string) => {
    clearTimeout(meetingSearchTimers.get(meetingId));
    const timer = setTimeout(() => {
      meetingSearchTimers.delete(meetingId);
      void searchIndex.meetingChanged(meetingId);
    }, 1500);
    timer.unref?.();
    meetingSearchTimers.set(meetingId, timer);
  };
  const broadcastMeetingChange = (meetingId: string, event: string) => {
    void meetingEvents.publish(meetingId, event);
    meetingSearchChanged(meetingId);
  };
  // One broadcast per change (the routes no longer broadcast on their own). 1.23: a Teams link follows
  // its meetings (new time or title, a new repeat, cancelled or deleted) — in the background — and a
  // meeting moved to another place follows into its series there.
  const onMeetingChanged = async (meeting: import('./modules/meetings/meeting-repository').MeetingRecord, kind: import('./modules/meetings/meeting-service').MeetingChangeKind) => {
    await followSeriesPlace(meeting, kind);
    broadcastMeetingChange(meeting.id, `meeting:${kind}`);
    return teamsMeetings.onMeetingChanged(meeting, kind);
  };
  // 1.25.3 (owner, 2 Dec): Duplicate copies everything in a meeting, in one go.
  const meetingDuplicator = createMeetingDuplicator(prisma);
  // 1.26: each meeting's History (who changed what), kept in the audit log.
  const meetingHistory = createMeetingHistory({ audit: createPrismaAuditRepository(prisma), logger });
  const meetingService = createMeetingService({
    meetings: meetingRepository,
    duplicator: meetingDuplicator,
    access: meetingAccess,
    defaultTimeZone: companyTz,
    isActiveUser,
    // 1.23 (security review): a client account is never a meeting's organizer.
    isClientAccount: createIsClient(prisma),
    onChanged: onMeetingChanged,
  });
  // Late-bound: the notify service (email) is created further down.
  let onAttendeeRemoved: (meetingId: string, attendee: AttendeeRecord, alsoFrom: string[]) => void = () => {};
  const attendeeRepository = createPrismaAttendeeRepository(prisma);
  // Repeating meetings: each meeting of a series is a real meeting, created ~3 months ahead.
  const meetingSeriesService = createMeetingSeriesService({
    meetings: meetingRepository,
    attendees: attendeeRepository,
    defaultTimeZone: companyTz,
    onChanged: onMeetingChanged,
    // 1.23: a repeating meeting is always in a series (its own, made automatically, unless it is in one).
    ensureSeries: (meeting) => namedSeriesService.ensureFamilySeries(meeting),
  });
  const attendeeService = createAttendeeService({
    attendees: attendeeRepository,
    canEditMeeting: canManageMeeting, // 1.26: the people list is the organizers'
    isClientAccount: createIsClient(prisma), // 1.26: a client is never a co-organizer
    onChanged: (meetingId) => broadcastMeetingChange(meetingId, 'meeting:attendees'),
    onRemoved: (meetingId, attendee, alsoFrom) => onAttendeeRemoved(meetingId, attendee, alsoFrom),
    // People added to or taken off a series meeting are on (or off) its later meetings too.
    laterMeetings: async (meetingId) => (await meetingSeriesService.laterMeetings(meetingId)).map((m) => m.id),
  });
  const agendaService = createAgendaService({
    agenda: createPrismaAgendaRepository(prisma),
    canEditMeeting,
    onChanged: (meetingId) => broadcastMeetingChange(meetingId, 'meeting:agenda'),
  });
  const noteService = createNoteService({
    notes: createPrismaNoteRepository(prisma),
    canEditMeeting,
    decidersFor: createPrismaMeetingDeciders(prisma),
    onChanged: (meetingId) => broadcastMeetingChange(meetingId, 'meeting:notes'),
  });
  // Files on meetings (12 Dec 2026): a note's files, stored and checked as a task's (same limits, types, shrinking).
  const noteFileService = createNoteFileService({
    repo: createPrismaNoteFileRepository(prisma),
    storage: attachmentStorage,
    noteOf: (meetingId, noteId) => noteService.getNote(meetingId, noteId),
    maxSizeBytes: env.UPLOAD_MAX_BYTES,
    allowedMimeTypes: attachmentAllowedMime,
    maxTotalBytesPerNote: env.UPLOAD_MAX_TOTAL_BYTES_PER_TASK,
    shrinkImage: imageShrinker.shrink,
    companyOfMeeting: (meetingId) => (uploadPlaces.companyOfMeeting ? uploadPlaces.companyOfMeeting(meetingId) : Promise.resolve(null)),
    onChanged: (meetingId) => broadcastMeetingChange(meetingId, 'meeting:notes'),
    logger,
  });
  // ⭐ Create Task from Note — promotes a meeting note into a board task.
  // 1.23.0: an action item's topic must be one of its own meeting's agenda topics.
  const topicLookup = createPrismaAgendaRepository(prisma);
  const actionItemService = createActionItemService({
    actionItems: createPrismaActionItemRepository(prisma),
    timeZone: companyTz,
    canEditMeeting,
    topicMeetingOf: async (agendaItemId) => (await topicLookup.findById(agendaItemId))?.meetingId ?? null,
    onChanged: (meetingId) => {
      dashboardPriorities.changed(); // 1.23.4: everyone's "My Priorities Today" is read again
      if (meetingId) broadcastMeetingChange(meetingId, 'meeting:action-items');
    },
  });
  const resolveMeetingProjectId = async (meetingId: string) => (await meetingRepository.accessCore(meetingId))?.projectId ?? null;
  // 1.23.4 Smarter Dashboard — "My Priorities Today": own open tasks (My Tasks' scope), the team rows of
  // the projects the person runs (the list scope), approvals (the To approve list's), action items (My
  // Action Items'), and (1.23.3) the checklist items given to them (My Tasks' "Checklist items for me").
  const dashboardPriorities = createPrioritiesService({
    sources: [
      createPrismaTaskPrioritySource(prisma, {
        ownProjectIds: (v, pick) => projectAccess.ownProjectIds(v.id, v.roles, pick),
        listProjectIds: (v, pick) => projectAccess.accessibleProjectIds(v.id, v.roles, pick),
        openableProjectIds: (v) => projectAccess.accessibleProjectIds(v.id, v.roles),
      }),
      createApprovalPrioritySource({ prisma, approvals: approvalSource, listProjectIds: (v, pick) => projectAccess.accessibleProjectIds(v.id, v.roles, pick) }),
      createActionItemPrioritySource({
        prisma,
        actionItems: actionItemService,
        canOpenMeeting: async (v, meetingId) => (await meetingAccess.viewOf(v.id, v.roles, meetingId)) !== null,
        // Speed (Dec 2026): all the meetings checked at once.
        canOpenMeetings: async (v, ids) => new Set([...(await meetingAccess.viewsOf(v.id, v.roles, ids))].filter(([, view]) => view !== null).map(([id]) => id)),
      }),
      // 1.23.3: open checklist items given to the person, overdue or due within 3 days (My Tasks' scope).
      createChecklistPrioritySource({ prisma, mine: (u, p) => checklistQueries.mine(u, p), ownProjectIds: (v, pick) => projectAccess.ownProjectIds(v.id, v.roles, pick) }),
    ],
    timeZone: companyTz,
    isManager: (v) => approvalSource.canApproveAny(v),
    // An administrator's or a Manager's "Show my projects only" (an administrator may set it for them too): part of the key.
    scopeKeyOf: async (v) => (leadsCompaniesRoles(v.roles) && (await myProjectsOnly(v.id)) ? 'mine' : ''),
  });

  const noteTaskService = createNoteTaskService({
    noteService,
    meetingService,
    taskService,
    columnService,
    assignees: assigneeService,
    actionItems: actionItemService,
  });
  const meetingListCounts = createPrismaMeetingListCounts(prisma);
  const resolveTaskKeys = createPrismaTaskKeyResolver(prisma);

  const activityService = createActivityService({ activities: createPrismaActivityRepository(prisma) });
  // KPIs (review I1/I2): whether a due-date change is an agreed extension, and whether taking someone off a
  // task releases them, are decided when it happens (kpis/kpi-stamps) — never by later roles.
  const kpiManagers = createPrismaProjectManagerLookup(prisma);
  const kpiStamps: StampDeps = {
    isAdmin: async (userId) => (await prisma.userRole.count({ where: { userId, role: { name: 'ADMIN' } } })) > 0,
    runsProject: (userId, projectId) => kpiManagers.managesProject(userId, projectId),
    everOnTask: async (taskId, userId) => {
      if ((await prisma.taskAssignee.count({ where: { taskId, userId } })) > 0) return true;
      const lines = await prisma.activity.findMany({ where: { taskId, action: 'ASSIGNED' }, select: { meta: true } });
      return lines.some((l) => (l.meta as { assigneeId?: unknown } | null)?.assigneeId === userId);
    },
  };
  // Timeline lines from the task's checklist, comment, file and blocker routes: filed under the
  // task's project (so project feeds see them), a blocker named by its key and title.
  const recordTaskActivity: RecordTaskActivity = async ({ taskId, userId, action, meta, createdAt, sentAt }) => {
    // 1.23.4 review I3: a blocker added or removed (its routes send no live event) changes priorities.
    if (action === 'BLOCKER_ADDED' || action === 'BLOCKER_REMOVED') dashboardPriorities.changed();
    const task = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true } });
    // 1.23.5: …and its project's health (hold-ups, milestones' linked work).
    if (action === 'BLOCKER_ADDED' || action === 'BLOCKER_REMOVED') projectHealth?.changed(task?.projectId ?? null);
    let details = meta ?? {};
    if (typeof details.dependsOnTaskId === 'string') {
      const blocker = await prisma.task.findUnique({ where: { id: details.dependsOnTaskId }, select: { key: true, title: true } });
      details = { ...details, key: blocker?.key ?? null, title: blocker?.title ?? null };
    }
    await activityService.record({ taskId, projectId: task?.projectId ?? null, userId, action, meta: details, ...(createdAt ? { createdAt } : {}), ...(sentAt ? { sentAt } : {}) });
  };

  // 1.24 Guests on tasks (each company's reusable list; record only — never a user, never emailed) and task
  // categories (each project's own list). Both change the task's words, so search re-reads the task.
  const guestService = createGuestService({
    prisma,
    recordActivity: recordTaskActivity,
    onTaskChanged: (taskId) => taskSearchIndex.taskChanged(taskId),
    // The person put on a task to look after its guests is told, as anyone assigned (not by the switch to guests).
    onAssigned: (taskId, userIds, actorId) => onTaskAssigned(taskId, userIds, actorId),
  });
  guestServiceRef = guestService;
  const categoryService = createCategoryService({ prisma, recordActivity: recordTaskActivity, onTaskChanged: (taskId) => taskSearchIndex.taskChanged(taskId) });
  // Custom task fields (15 Dec 2026): each project's own extra task fields; a value changes the task's words (search).
  const taskFieldService = createTaskFieldService({
    prisma,
    recordActivity: recordTaskActivity,
    onTaskChanged: (taskId) => taskSearchIndex.taskChanged(taskId),
    onFieldsChanged: (taskId, changes, actorId) => ruleHook({ type: 'FIELDS_CHANGED', taskId, actorId, changes }),
  });

  /** Which task a notification is about ("MICO-12 · Title"), so the rows in the bell can be told apart. */
  const taskNotice = async (taskId: string): Promise<string | null> =>
    taskNoticeBody(await prisma.task.findUnique({ where: { id: taskId }, select: { key: true, title: true } }));

  // Now that notifications + activity exist, make task assignment actually fire them.
  onTaskAssigned = async (taskId, userIds, actorId, offline) => {
    await taskSearchIndex.taskChanged(taskId);
    smsKick();
    const about = await taskNotice(taskId);
    // Tasks scheduled for the future: "You were assigned a task — starts 20 Nov" while it waits.
    const title = assignedNoticeTitle(await prisma.task.findUnique({ where: { id: taskId }, select: { boardDate: true, completedAt: true } }), companyTz, new Date());
    // Self-assignment isn't news to the person who did it.
    for (const userId of await visibleTaskRecipients(taskId, userIds, actorId)) {
      await notificationService.notify({
        userId,
        type: 'TASK_ASSIGNED',
        title,
        body: about,
        entityType: 'task',
        entityId: taskId,
      });
    }
    // One activity per assignment, attributed to the actor, with the assignee's name in meta.
    if (actorId) {
      const t = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true } });
      const users = await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, username: true, firstName: true, lastName: true } });
      const nameOf = (id: string) => {
        const u = users.find((x) => x.id === id);
        return u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username : id;
      };
      for (const userId of userIds) {
        await activityService.record({ taskId, projectId: t?.projectId ?? null, userId: actorId, action: 'ASSIGNED', meta: { assigneeId: userId, assignee: nameOf(userId) }, ...(offline ? { createdAt: offline.madeAt, ...(offline.sentAt ? { sentAt: offline.sentAt } : {}) } : {}) });
      }
    }
  };

  // Taking someone off a task: one activity row naming them, attributed to whoever did it.
  onTaskUnassigned = async (taskId, userId, actorId, offline) => {
    await taskSearchIndex.taskChanged(taskId);
    if (!actorId) return;
    const [t, u] = await Promise.all([
      prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true } }),
      prisma.user.findUnique({ where: { id: userId }, select: { username: true, firstName: true, lastName: true } }),
    ]);
    const assignee = u ? [u.firstName, u.lastName].filter(Boolean).join(' ') || u.username : userId;
    // KPIs (review I2): whether this releases them from the task — taking yourself off doesn't.
    const released = t?.projectId ? await releaseOf({ actorId, assigneeId: userId, projectId: t.projectId }, kpiStamps).catch(() => undefined) : undefined;
    await activityService.record({ taskId, projectId: t?.projectId ?? null, userId: actorId, action: 'UNASSIGNED', meta: { assigneeId: userId, assignee, ...(released !== undefined ? { released } : {}) }, ...(offline ? { createdAt: offline.madeAt, ...(offline.sentAt ? { sentAt: offline.sentAt } : {}) } : {}) });
  };

  // Task dependencies: "started this task before MICO-12, MICO-14 were finished" (by whoever started it).
  onStartedEarly = async (task, earlier, actorId, offline) => {
    if (!actorId) return;
    await activityService.record({ taskId: task.id, projectId: task.projectId, userId: actorId, action: STARTED_EARLY, meta: startedEarlyMeta(earlier), ...(offline ? { createdAt: offline.madeAt, ...(offline.sentAt ? { sentAt: offline.sentAt } : {}) } : {}) });
  };

  // An edit: one activity row listing what changed (old → new), so the timeline can say it.
  onTaskUpdated = async (before, after, actorId, offline) => {
    await taskSearchIndex.taskChanged(after.id);
    if (before.priority !== after.priority || after.priority === 'SUPER_URGENT') smsKick();
    // An edit to the whole repeating series changes the words of its other copies too.
    const series = after.recurrenceParentId ?? (after.recurrenceRule ? after.id : null);
    if (series && (before.title !== after.title || before.description !== after.description)) await taskSearchIndex.refreshSeries(series).catch((err) => logger.error('task search: indexing a series failed', { err, taskId: after.id }));
    if (!actorId) return;
    const updated = updateActivity(before, after, companyTz);
    if (!updated) return;
    // KPIs (review I1): a due-date change says, when it is made, whether it is an agreed extension.
    const meta = await stampDueChange(updated, { actorId, taskId: after.id, projectId: after.projectId }, kpiStamps).catch(() => updated);
    await activityService.record({ taskId: after.id, projectId: after.projectId, userId: actorId, action: 'UPDATED', meta: { ...meta }, ...(offline ? { createdAt: offline.madeAt, ...(offline.sentAt ? { sentAt: offline.sentAt } : {}) } : {}) });
  };

  onTaskCreated = async (task, info) => {
    await taskSearchIndex.taskChanged(task.id);
    if (task.priority === 'SUPER_URGENT') smsKick();
    // KPIs: a due date the project filled in ("new tasks due today") is marked — no one's commitment.
    // Offline app: a task made offline — its CREATED line counts from when it was made, and says when it was sent.
    const offline = info?.offline;
    await activityService.record({ taskId: task.id, projectId: task.projectId, userId: task.createdById, action: 'CREATED', meta: { title: task.title, ...(info?.autoDue ? { autoDue: true } : {}) }, ...(offline ? { createdAt: offline.madeAt, ...(offline.sentAt ? { sentAt: offline.sentAt } : {}) } : {}) });
  };

  // On a real stage change: the next copy of a repeating task when it is completed, meeting action
  // items following it, a notice to the people following it and the timeline line (task-status-effects).
  // Security review (Dec 2026): one rule for "may this person change this action item" (the routes use it too).
  const actionItemUpdateRule = createActionItemUpdateRule({
    canViewMeeting: (userId, roles, meetingId) => meetingAccess.canViewMeeting(userId, roles, meetingId),
    ownItemOpen: createOwnItemOpen({
      viewOf: (userId, roles, meetingId) => meetingAccess.viewOf(userId, roles, meetingId),
      getMeeting: (meetingId) => meetingService.getMeeting(meetingId) as Promise<{ projectId: string | null; companyId?: string | null }>,
      companyProjectIds: (viewer, pick) => companyAccess.companyProjectIds(viewer, pick),
      activeCompanyIds: (userId) => companyAccess.activeCompanyIds(userId),
    }),
  });
  const rolesOf = async (userId: string): Promise<string[]> =>
    (await prisma.userRole.findMany({ where: { userId }, select: { role: { select: { name: true } } } })).map((r) => r.role.name);
  // Task dependencies (18 Dec 2026): "Ready to start" to a waiting task's assignees when its last earlier task is
  // finished (Done or archived) — once only, not when it already started, each person's notification settings decide.
  const readyToStart = createReadyToStart({
    ...readyPorts,
    recipients: async (taskId, actorId) => visibleTaskRecipients(taskId, await readyPorts.assigneeIds(taskId), actorId),
    notify: (n) => notificationService.notify(n),
    onError: (err, taskId) => logger.error('ready to start: the notice failed', { err, taskId }),
  });
  statusChanged = createStatusChangeEffects({
    column: (id) => prisma.kanbanColumn.findUnique({ where: { id }, select: { name: true, category: true } }),
    // 16 Dec 2026: on-schedule series too (their start day dates one with no due day) — not a scheduled inspection check.
    nextCopy: (task) =>
      recurrenceService.onTaskCompleted({ id: task.id, dueDate: task.dueDate, startDate: task.startDate, recurrenceRule: task.recurrenceRule, recurrenceParentId: task.recurrenceParentId, inspectionFormId: task.inspectionFormId ?? null }),
    // Open boards show the new occurrence at once (its CREATED activity is written by the port).
    announceCopy: async (copyId, projectId) => {
      await taskSearchIndex.taskChanged(copyId);
      broadcast(projectId, 'task:created', await taskService.getTask(copyId));
    },
    // 16 Dec 2026 (owner): the request that finished it answers the copy; "Created the next repeat OPS-18" on its
    // timeline; the new task's people hear "A recurring task is ready" and whoever finished it "Next repeat created: …".
    copyMade: createNextRepeatNotices({
      copyOf: async (copyId) => {
        const t = await prisma.task.findFirst({ where: { id: copyId, deletedAt: null }, select: nextOccurrenceSelect });
        return t ? toNextOccurrence(t) : null;
      },
      recipients: (copyId) => taskRecipientIds(copyId),
      canOpen: (copyId, userIds) => visibleTaskRecipients(copyId, userIds, null),
      notify: (n) => notificationService.notify(n),
      record: (entry) => activityService.record(entry),
      timeZone: companyTz,
      byRule: () => currentRule() !== null,
    }),
    // Security review (Dec 2026): the items those action items were copied from close only where the person
    // who moved the task may change them (as PATCH /action-items/:id), with each meeting's History; with no
    // person (a sweep), only the tracked items themselves.
    followActionItems: async (taskId, done, actorId) => {
      if (!actorId) return actionItemService.followTask(taskId, done);
      const actor = { id: actorId, roles: await rolesOf(actorId) };
      await actionItemService.followTask(taskId, done, {
        mayClose: (original) => actionItemUpdateRule(actor, original).catch(() => false),
        onClosed: async (before, after) => {
          if (before.meetingId) await meetingHistory.record({ meetingId: before.meetingId, actorId, action: 'action.changed', oldValue: actionHistoryValue(before), newValue: actionHistoryValue(after) });
        },
      });
    },
    recipients: (taskId, actorId) => taskRecipientIds(taskId, actorId),
    // Approvals: a task starting to wait tells whoever runs its project (else the admins); approved and
    // sent back tell its assignees and whoever finished it — each only while they can open the task.
    approvers: async (task, actorId) => visibleTaskRecipients(task.id, await approvalSource.approvers(task.projectId, actorId), actorId),
    approvalAudience: async (task, actorId, requestedById) => {
      const assignees = await prisma.taskAssignee.findMany({ where: { taskId: task.id }, select: { userId: true } });
      return visibleTaskRecipients(task.id, [...assignees.map((a) => a.userId), ...(requestedById ? [requestedById] : [])], actorId);
    },
    // The reason a task was sent back is the approver's comment on it (its notice is the sent-back one).
    sentBackComment: async (task, actorId, reason) => {
      const comment = await prisma.comment.create({ data: { taskId: task.id, userId: actorId, body: reason } });
      await taskSearchIndex.taskChanged(task.id);
      return comment;
    },
    // Approval turned off on one waiting copy: the series' next copy still needs approval.
    keepApprovalOnCopy: (copyId) => prisma.task.update({ where: { id: copyId }, data: { needsApproval: true } }),
    // 1.23.7: a shared task finished (or approved): clients who may sign it off are told (bell + email).
    clientReady: async (taskId) => clientNotices?.signOffReady(taskId),
    blockerFinished: (taskId, actorId) => readyToStart(taskId, actorId),
    blockerReopened: (taskId) => readyRearm.blockerReopened(taskId),
    notify: (n) => notificationService.notify(n),
    record: (entry) => activityService.record(entry),
    onError: (err, taskId) => logger.error('action items could not follow their task', { err, taskId }),
    // Review fix #14: the completion stands; the hourly sweep makes the missing copy.
    onCopyFailed: (err, taskId) => logger.error('recurring task: next copy failed (the hourly sweep makes it)', { err, taskId }),
  });
  onTaskMoved = (task, prevColumnId, actorId, extra) => statusChanged(task, prevColumnId, actorId, extra ?? {});

  // Deleting just the newest copy of a recurring series skips it: the next copy is made first, so
  // the series carries on instead of ending with it.
  onTaskDeleting = async (task) => {
    if (!task.recurrenceRule) return;
    const next = await recurrenceService.onTaskSkipped({
      id: task.id,
      dueDate: task.dueDate,
      startDate: task.startDate,
      recurrenceRule: task.recurrenceRule,
      recurrenceParentId: task.recurrenceParentId,
    });
    if (next) {
      await taskSearchIndex.taskChanged(next.id);
      broadcast(task.projectId, 'task:created', await taskService.getTask(next.id));
    }
  };

  // Deadline reminders: notify assignees of overdue + soon-due tasks. Runs at startup
  // and periodically; a PERSISTED per-day marker (reminder_logs) avoids re-notifying the same
  // task — unlike an in-memory guard, it survives restarts and is shared across instances.
  const reminderLogStore = createPrismaReminderLogStore(prisma);
  // Client view housekeeping, run with the sweep below (late-bound: its service is built further down).
  let pruneClientAccess: () => Promise<void> = async () => {};
  // Active users and admins, for the sweeps' recipient filtering (one query per sweep).
  const sweepAudience = async () => {
    const users = await prisma.user.findMany({
      // 1.23: client accounts get no reminders, digests or escalations.
      where: { deletedAt: null, ...STAFF_ONLY_WHERE },
      select: {
        id: true,
        email: true,
        firstName: true,
        status: true,
        notificationPrefs: true,
        roles: { select: { role: { select: { name: true } } } },
        // companies: each person's active companies (a task's team hears about it only inside them).
        companies: { where: { company: { status: 'ACTIVE' } }, select: { companyId: true } },
      },
    });
    const active = users.filter((u) => u.status === 'ACTIVE');
    return {
      users: active,
      activeIds: active.map((u) => u.id),
      adminIds: active.filter((u) => u.roles.some((r) => r.role.name === 'ADMIN')).map((u) => u.id),
      companiesOf: new Map(active.map((u) => [u.id, u.companies.map((c) => c.companyId)])),
    };
  };

  // Notification & Scheduling centre: the one reminder planner (due soon / overdue by each project's
  // schedule, escalation steps, Blocked, approvals waiting, inactivity — in working days), bound below.
  let notificationPlanner: { run(): Promise<unknown> } | undefined = undefined;
  async function runReminderSweep(): Promise<void> {
    if (!notificationPlanner) return; // the server is still starting: the next run sends
    // Keep the marker table bounded / clear old client-view codes. A failure is logged (16 Dec: it used to be
    // swallowed, which hid the MariaDB collation error) and the reminder run still goes ahead.
    await pruneReminderLog(prisma).catch(sweepFailed('reminder-sweep', 'clearing old reminder markers'));
    await pruneClientAccess().catch(sweepFailed('reminder-sweep', 'clearing old client-view codes'));
    await notificationPlanner.run();
  }
  // One instance at a time runs each sweep (lease lock) — no duplicate notifications / double
  // carry-forward across a multi-instance deployment. The lease expires so a crash never deadlocks it.
  // 1.23.1 (lib/job-gate): every job asks the database through this lock — it starts once the database
  // first answered, tries a blip once more, and starts nothing while the server stops (a deploy restart).
  const jobLock = jobs.lock(createPrismaJobLockStore(prisma));
  // N7 + #34 (13 Nov 2026): a run hands its lease back as it ends, even when it throws (only while it still
  // holds it), so each job runs as often as its timer says; the lease is the most a dead instance holds it.
  // A tick that comes while the job's last run is still going is skipped (lib/job-gate).
  const SWEEP_LEASE_MS = 10 * 60 * 1000;
  // 1.22.4: a sweep that fails says so (some were dropped without a word), in the Error log too.
  const sweepFailed = (job: string, what: string) => (err: unknown) => {
    // 1.23.1: the database going away while the server stops is the stop, not an error.
    if (jobs.stopping && databaseConnectionCode(err)) {
      logger.job(job).warn(`${what} stopped with the server`, { code: databaseConnectionCode(err) });
      return false;
    }
    logger.job(job).error(`${what} failed`, { err });
    return false;
  };
  const runReminders = () =>
    runExclusive(jobLock, 'reminder-sweep', SWEEP_LEASE_MS, () => new Date(), runReminderSweep).catch(sweepFailed('reminder-sweep', 'deadline reminder sweep'));
  // Hourly, so each working morning's reminders come in the morning (their pushes wait for working hours).
  jobs.every(60 * 60 * 1000, runReminders, { firstAfterMs: 60 * 1000 });
  // Automatic rules (15 Dec 2026): the time rules (overdue, due soon; 16 Dec: start date, no update, approval waiting,
  // on a schedule) — each acts once per task per date. Every 15 minutes so a scheduled rule runs close to its time.
  const runRuleSweep = () =>
    runExclusive(jobLock, 'automatic-rules-sweep', SWEEP_LEASE_MS, () => new Date(), async () => {
      await ruleEngine.sweep();
    }).catch(sweepFailed('automatic-rules-sweep', 'automatic rules (time rules)'));
  const ruleSweepMs = rulesSweepEvery(env);
  jobs.every(ruleSweepMs ?? 15 * 60 * 1000, runRuleSweep, { firstAfterMs: ruleSweepMs ?? 2 * 60 * 1000 });
  // 16 Dec 2026: rules with a delay — their waiting runs, every minute (each is done, or cancelled when the task no longer matches).
  const runRuleDelays = () =>
    runExclusive(jobLock, 'automatic-rules-delayed', SWEEP_LEASE_MS, () => new Date(), async () => {
      await ruleEngine.runDelayed();
    }).catch(sweepFailed('automatic-rules-delayed', 'automatic rules (delayed runs)'));
  jobs.every(ruleSweepMs ? Math.min(ruleSweepMs, 60 * 1000) : 60 * 1000, runRuleDelays, { firstAfterMs: 90 * 1000 });

  // A comment @mention notifies each mentioned user who can open the task (never the author): in
  // the app and, unless they muted mentions, by email quoting the comment (best-effort).
  onCommentMention = createMentionNotifier({
    usersByUsername: (usernames) => prisma.user.findMany({ where: { username: { in: usernames } }, select: { id: true, email: true } }),
    visibleRecipients: visibleTaskRecipients,
    // The notice's own email (the comment quote) goes by the person's email channel (Notification & Scheduling).
    notify: (input, opts) => notificationService.notify(input, opts),
    task: (taskId) => prisma.task.findUnique({ where: { id: taskId }, select: { key: true, title: true } }),
    authorName: async (authorId) => {
      const u = await prisma.user.findUnique({ where: { id: authorId }, select: { firstName: true, lastName: true, username: true } });
      return u ? `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.username : 'A teammate';
    },
    // companies: the task's project's company brand on the email.
    sendMentionEmail: async (email, params, taskId) => emailService.sendMention(email, params, await documentBrands.email.task(taskId).catch(() => undefined)),
    appUrl: env.APP_URL,
    logger,
  });

  // Any comment notifies the task's assignees + watchers (except the comment's author); owner, 10 Nov 2026: a reply
  // tells the person whose comment it answers ("Sara Ali replied to your comment"), once (comment-notifier.ts).
  onComment = createCommentNotifier({
    recipients: (taskId, authorId) => taskRecipientIds(taskId, authorId),
    visibleRecipients: (taskId, userIds, authorId) => visibleTaskRecipients(taskId, userIds, authorId),
    userIdsByUsername: async (usernames) => (await prisma.user.findMany({ where: { username: { in: usernames } }, select: { id: true } })).map((u) => u.id),
    taskNotice,
    authorName: async (authorId) => {
      const u = await prisma.user.findUnique({ where: { id: authorId }, select: { firstName: true, lastName: true, username: true } });
      return u ? `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.username : 'A teammate';
    },
    notify: (n) => notificationService.notify(n),
  });

  // ── Automatic rules (15 Dec 2026) ─────────────────────────────────────────
  // Administrators' "when this happens, do that" rules (modules/automation, System Settings → Automatic rules). Each
  // task change below starts them once it is saved and its own steps are done — never waited for, so a save is never
  // slowed or broken; a rule's own changes start no rule (lib/rule-marks). The time rules run in the hourly sweep.
  const ruleStore = createPrismaRuleStore(prisma);
  // Send SMS / WhatsApp (16 Dec 2026): texts from rules can go (the SMS service is made further down; used only later).
  const ruleLookups = { ...createPrismaRuleLookups(prisma), textsOn: () => smsService.textsOn('RULE') };
  const ruleEngine = createRuleEngine({
    store: ruleStore,
    facts: createPrismaRuleFacts(prisma),
    actions: createPrismaRuleActions({
      prisma,
      projectRunners: (projectId) => approvalSource.approvers(projectId, null),
      canOpen: (taskId, userIds) => visibleTaskRecipients(taskId, userIds, null),
      notify: (n) => notificationService.notify(n),
      setPriority: (taskId, priority, actorId) => taskService.updateTask(taskId, { priority: priority as TaskRec['priority'] }, undefined, 'one', actorId),
      moveTo: (taskId, columnId, actorId) => taskService.moveTask(taskId, columnId, undefined, actorId),
      setDates: (taskId, dates, actorId) => taskService.updateTask(taskId, dates, undefined, 'one', actorId),
      assign: (taskId, userId, actorId) => assigneeService.assignUsers(taskId, [userId], actorId),
      unassign: (taskId, userId, actorId) => assigneeService.unassignUser(taskId, userId, actorId),
      setFields: (taskId, values, actorId) => taskFieldService.setForTask(taskId, values, actorId),
      addChecklist: async (taskId, actorId, list, items) => {
        const lists = (await checklistService.view(taskId)).lists;
        const key = (t: string) => t.trim().toLowerCase();
        const named = list ? (lists.find((l) => key(l.title) === key(list)) ?? (await checklistService.addList(taskId, actorId, list))) : lists[0];
        const made = await checklistService.addItems(taskId, actorId, { texts: items, ...(named ? { listId: named.id } : {}) });
        return { listTitle: made.listTitle };
      },
      createTask: async (input, assigneeIds) => {
        const t = await taskService.createTask({ ...input, ...(assigneeIds.length ? { assigneeIds } : {}) });
        return { id: t.id, key: t.key };
      },
      requireApproval: (taskId, actorId) => taskService.updateTask(taskId, { needsApproval: true }, undefined, 'one', actorId),
      emailReady: () => emailService.isConfigured(),
      email: async (to, content, taskId) => emailService.sendNotification(to, content, await documentBrands.email.task(taskId).catch(() => undefined)),
      archive: async (taskId, actorId) => {
        const roles = (await prisma.userRole.findMany({ where: { userId: actorId }, select: { role: { select: { name: true } } } })).map((r) => r.role.name);
        return (await taskArchiveService.archive({ id: actorId, roles }, [taskId])).done.length > 0;
      },
      assignable: (projectId, userIds) => assigneeService.eligibleAssignees(projectId, userIds),
      watch: (taskId, userId) => watcherService.watch(taskId, userId),
      setTags: (taskId, names) => tagService.setTaskTags(taskId, names),
      setCategories: (taskId, ids, actorId) => categoryService.setForTask(taskId, ids, actorId),
      comment: async (taskId, actorId, body) => {
        const c = await commentService.addComment(taskId, actorId, body);
        await recordTaskActivity({ taskId, userId: actorId, action: 'COMMENTED', meta: { commentId: c.id } });
        broadcast((await taskService.getTask(taskId)).projectId, 'comment:created', { taskId, comment: c });
        return c;
      },
      // Send SMS / WhatsApp (16 Dec 2026): through the SMS outbox; the sweep is woken to send them soon.
      texts: {
        on: () => smsService.textsOn('RULE'),
        queue: async (planned) => {
          const r = await smsService.queueExtras(planned);
          if (r.queued.length) smsKick();
          return r;
        },
        appUrl: env.APP_URL,
      },
      history: (entry) => activityService.record(entry),
      changed: async (taskId) => {
        const t = await taskService.getTask(taskId);
        broadcast(t.projectId, 'task:updated', t);
      },
    }),
    timeZone: companyTz,
    calendarOf: async (companyId) => (await notifyPolicy.rules(companyId)).calendar,
    onError: (message, err, meta) => logger.job('automatic-rules').error(message, { err, ...meta }),
  });
  const ruleService = createRuleService({
    store: ruleStore,
    lookups: ruleLookups,
    engine: ruleEngine,
    audit: async (e) => void (await auditService.record({ userId: e.actorId, ip: null, module: 'automation', action: e.action, entityId: e.ruleId, oldValue: e.oldValue ?? null, newValue: e.newValue ?? null })),
    // A rule's reach before it is saved (17 Dec 2026): its projects, the people it may tell, the contacts it may email.
    reach: createPrismaRuleReachFacts(prisma, { timeZone: companyTz }),
  });
  // 16 Dec 2026: a rule runs after the change that started it — a next copy it makes is not in that request's answer.
  const ruleEvent = (event: RuleEvent) => outsideNextOccurrences(() => void ruleEngine.handle(event));
  ruleHook = ruleEvent;
  {
    // Each hook's own steps first (history line, notices), then the rules.
    const created = onTaskCreated, updated = onTaskUpdated, assigned = onTaskAssigned, unassigned = onTaskUnassigned, moved = onTaskMoved, commented = onComment;
    onTaskCreated = async (task, info) => {
      try { await created(task, info); } finally { ruleEvent({ type: 'TASK_CREATED', taskId: task.id, actorId: task.createdById }); }
    };
    onTaskUpdated = async (before, after, actorId, offline) => {
      try { await updated(before, after, actorId, offline); } finally {
        if (before.priority !== after.priority) ruleEvent({ type: 'PRIORITY_CHANGED', taskId: after.id, actorId, from: before.priority, to: after.priority });
      }
    };
    onTaskAssigned = async (taskId, userIds, actorId, offline) => {
      try { await assigned(taskId, userIds, actorId, offline); } finally { ruleEvent({ type: 'ASSIGNED', taskId, actorId, userIds }); }
    };
    onTaskUnassigned = async (taskId, userId, actorId, offline) => {
      try { await unassigned(taskId, userId, actorId, offline); } finally { ruleEvent({ type: 'UNASSIGNED', taskId, actorId, userId }); }
    };
    onTaskMoved = async (task, prevColumnId, actorId, extra) => {
      try { await moved(task, prevColumnId, actorId, extra); } finally {
        // Approval steps (16 Dec 2026): asked for, approved (also on finishing), sent back.
        const step = extra?.approval === 'REQUESTED' ? 'REQUESTED' : extra?.approval === 'APPROVED' || extra?.approval === 'APPROVED_ON_FINISH' ? 'APPROVED' : extra?.approval === 'SENT_BACK' ? 'SENT_BACK' : null;
        if (step) ruleEvent({ type: 'APPROVAL', taskId: task.id, actorId, step });
        if (prevColumnId !== task.columnId) {
          void Promise.all([prisma.kanbanColumn.findUnique({ where: { id: prevColumnId }, select: { category: true } }), prisma.kanbanColumn.findUnique({ where: { id: task.columnId }, select: { category: true } })])
            .then(([from, to]) => ruleEvent({ type: 'MOVED', taskId: task.id, actorId, fromCategory: from?.category ?? null, toCategory: to?.category ?? null }))
            .catch((err) => logger.job('automatic-rules').error('automatic rules: reading a moved task’s columns failed', { err, taskId: task.id }));
        }
      }
    };
    onComment = async (taskId, authorId, commentId, info) => {
      try { await commented(taskId, authorId, commentId, info); } finally { ruleEvent({ type: 'COMMENT_ADDED', taskId, actorId: authorId }); }
    };
    // Someone @mentioned in a comment (16 Dec 2026): the people named, never the author.
    const mentioned = onCommentMention;
    onCommentMention = async (taskId, authorId, usernames, body) => {
      try { await mentioned(taskId, authorId, usernames, body); } finally {
        if (usernames.length) {
          void prisma.user
            .findMany({ where: { username: { in: usernames }, deletedAt: null }, select: { id: true } })
            .then((us) => { const userIds = us.map((u) => u.id).filter((id) => id !== authorId); if (userIds.length) ruleEvent({ type: 'MENTIONED', taskId, actorId: authorId, userIds }); })
            .catch((err) => logger.job('automatic-rules').error('automatic rules: reading the people mentioned failed', { err, taskId }));
        }
      }
    };
  }

  // A task moved to another project: the people following it (assignees and watchers who can still
  // open it) hear where it went — never the person who moved it.
  const notifyProjectMove = createMoveNotifier({ recipients: (taskId, actorId) => taskRecipientIds(taskId, actorId), notify: (n) => notificationService.notify(n) });
  // Its new key (the old one stays findable) and the people taken off it change its words.
  onTaskProjectMoved = async (move) => {
    try {
      await taskSearchIndex.taskChanged(move.task.id);
      await notifyProjectMove(move);
    } finally {
      // Automatic rules (16 Dec 2026): "Task moved to another project" — the new project's rules.
      ruleHook({ type: 'PROJECT_MOVED', taskId: move.task.id, actorId: move.actorId });
    }
  };

  // 1.23.1: tasks merged — search finds the main task by every number and word now (the merged ones
  // leave it), and the people following the main task (theirs now too) hear it once: "MICO-14 and
  // MICO-15 were merged into MICO-12" — never the person who merged them.
  const reindexMerge = async (ids: string[]) => {
    for (const id of ids) {
      await taskSearchIndex.taskChanged(id);
      void searchIndex.taskFilesChanged(id);
    }
  };
  onTasksMerged = async (result) => {
    await reindexMerge([result.mainTaskId, ...result.merged.map((t) => t.id)]);
    const main = await taskService.getTask(result.mainTaskId).catch(() => null);
    const title = mergedNoticeTitle(result.merged.map((t) => t.key), result.mainKey);
    for (const userId of await taskRecipientIds(result.mainTaskId, result.actorId)) {
      await notificationService.notify({ userId, type: 'TASK_STATUS', title, body: main ? taskNoticeBody(main) : null, entityType: 'task', entityId: result.mainTaskId });
    }
  };
  onMergeUndone = async (result) => {
    await reindexMerge([result.mainTaskId, ...result.restored.map((t) => t.id)]);
  };

  // A chat @mention notifies each mentioned (real, active) user who can read the conversation —
  // never someone outside the DM or project, and never the author.
  onChatMention = async (usernames, authorId, conversationId) => {
    const mentioned = await prisma.user.findMany({ where: { username: { in: usernames }, deletedAt: null, status: 'ACTIVE' }, select: { id: true } });
    for (const { id: userId } of mentioned) {
      if (userId === authorId) continue;
      if (!(await chatService.canUserAccessConversation(conversationId, userId))) continue;
      await notificationService.notify({
        userId,
        type: 'CHAT_MENTION',
        title: 'You were mentioned in chat',
        entityType: 'conversation',
        entityId: conversationId,
      });
    }
  };
  // A direct message notifies its recipient: one waiting notification per conversation, saying who
  // it is from and how many messages are waiting (not one anonymous notification per message).
  onChatDirect = async (recipientId, authorId, conversationId) => {
    if (recipientId === authorId) return;
    const [author, waiting] = await Promise.all([
      prisma.user.findUnique({ where: { id: authorId }, select: { firstName: true, lastName: true, username: true } }),
      chatService.unreadCount(conversationId, recipientId).catch(() => 1),
    ]);
    const senderName = author ? `${author.firstName ?? ''} ${author.lastName ?? ''}`.trim() || author.username : null;
    await notificationService.notifyOnce({
      userId: recipientId,
      type: 'CHAT_MESSAGE',
      title: directMessageTitle(senderName, waiting),
      entityType: 'conversation',
      entityId: conversationId,
    });
  };
  // Opening a conversation is reading what its notifications were about: clear them.
  onChatRead = async (conversationId, userId) => {
    await notificationService.markEntityRead(userId, 'conversation', conversationId);
  };

  const auditService = createAuditService({ audit: createPrismaAuditRepository(prisma), tasks: createPrismaAuditTaskRefs(prisma), people: createPrismaAuditPeople(prisma), projects: createPrismaAuditProjects(prisma), meetings: createPrismaAuditMeetings(prisma) });
  onClientMinutesHidden = auditMinutesMovedAway(auditService);

  // Recycle Bin: a deleted task is kept 60 days — admins see every one, the people who run a project its
  // own; restore brings it all back (its people told, search and open boards refreshed); admins may
  // delete one forever; the nightly sweep (below) erases them after 60 days, files and all.
  const binArchive = createPrismaArchiveLookup(prisma);
  const binService = createBinService({
    store: createPrismaBinStore(prisma),
    timeZone: companyTz,
    adminScope: (viewer, pick) => projectAccess.accessibleProjectIds(viewer.id, viewer.roles, pick),
    myProjectsOnly: (viewer) => companyAccess.myProjectsOnly(viewer),
    isArchived: (projectId) => binArchive.isArchived(projectId),
    canViewProject: (viewer, projectId) => projectAccess.canViewProject(viewer.id, viewer.roles, projectId),
    // Review fix #23: after its rows are gone, a file is tried again when the disk refuses, then logged.
    removeFile: async (storageKey) => {
      await removeStoredFile(attachmentStorage, storageKey, { logger, what: 'an erased task’s file' });
    },
    audit: (entry) => auditService.record(entry).then(() => undefined),
    record: (entry) => activityService.record(entry).then(() => undefined),
    onRestored: async (restored, actor) => {
      // Each task on its own (one failing never skips the others); a series restored as a whole is one
      // notice per person (its first task), not one per copy.
      const told = new Set<string>();
      for (const t of restored) {
        try {
          await taskSearchIndex.taskChanged(t.id);
          const task = await taskService.getTask(t.id);
          broadcast(task.projectId, 'task:created', task);
          // Task dependencies: an unfinished task back from the bin holds the tasks waiting on it back again.
          await readyRearm.blockerReopened(t.id);
          if (t.deleteBatchId && told.has(t.deleteBatchId)) continue;
          if (t.deleteBatchId) told.add(t.deleteBatchId);
          for (const userId of await taskRecipientIds(task.id, actor.id)) {
            await notificationService.notify({ userId, type: 'TASK_STATUS', title: 'A task was restored from the Recycle Bin', body: taskNoticeBody(task), entityType: 'task', entityId: task.id });
          }
        } catch (err) {
          logger.error('recycle bin: after restoring a task, a follow-up step failed', { err, taskId: t.id });
        }
      }
    },
    onError: (err, what, taskId) => logger.error(`recycle bin: ${what} failed`, { err, taskId }),
  });

  // Task archive (bulk lane): administrators and the people who run a project archive its tasks — hidden
  // but kept, read-only (archive-guard), back with Unarchive. Open boards hear an archived task leave
  // (task:deleted) and an unarchived one come back (task:created); search re-reads it.
  const taskArchiveService = createTaskArchiveService({
    ...createPrismaTaskArchiveStore(prisma),
    canViewTask: (actor, taskId) => projectAccess.canViewTask(actor.id, actor.roles, taskId),
    runsProject: (actor, projectId) => projectAuthz.canManageProject(actor.id, actor.roles, projectId),
    isProjectArchived: (projectId) => binArchive.isArchived(projectId),
    recordActivity: recordTaskActivity,
    audit: (entry) => auditService.record(entry),
    onChanged: async (t, archived, actor) => {
      await taskSearchIndex.taskChanged(t.id);
      if (archived) broadcast(t.projectId, 'task:deleted', { id: t.id, archived: true });
      else broadcast(t.projectId, 'task:created', await taskService.getTask(t.id));
      // Task dependencies (after the boards hear it; a failure here is only logged): archived, it no longer holds
      // anything back — the tasks waiting on it may be ready (the archiver isn't told about their own change);
      // unarchived and unfinished, it holds them back again.
      // Already finished when archived: it held nothing back, so no one is told (readyAfterArchive).
      try {
        await readyAfterArchive({ blockerFinished: readyToStart, blockerReopened: readyRearm.blockerReopened }, t, archived, actor.id);
      } catch (err) {
        logger.error('task archive: ready to start failed', { err, taskId: t.id });
      }
    },
    onError: (err, what) => logger.error(`task archive: ${what} failed`, { err }),
  });

  const settingsService = createSettingsService({ settings: createPrismaSettingsRepository(prisma) });
  collectSetting = () => settingsService.collectBrowserErrors(); // the Error log's "Collect browser errors"
  // Dec 2026 System Settings → "Meeting rooms: On/Off" (on by default). Off: rooms addresses answer 404 ROOMS_OFF,
  // the rooms' jobs wait, nothing is deleted. A change reaches every open page and door screen at once (config:changed).
  const roomsSwitch = createRoomsSwitch(() => settingsService.roomsEnabled());
  let configChanged: (payload: { roomsEnabled?: boolean }) => void = () => {};
  // companies: System → Companies and each person's companies (GET /me/companies). A company inherits
  // the site's week start, working hours and sender name until it has its own; the site's time zone
  // always. Logos go where uploads go, made at most 512 pixels on their long side.
  // companies: bound to the realtime server's re-sync below (refreshCompanyAccess), once it exists.
  let onCompanyAccessChanged: OnCompanyAccessChanged = () => {};
  // companies: people's companies and primary company, with their rules (User Management and the
  // Companies page's people both go through it).
  const companyMembership = createCompanyMembership({
    store: createPrismaMembershipStore(prisma),
    audit: auditService,
    onAccessChanged: (userIds) => onCompanyAccessChanged(userIds),
  });
  const companyService = createCompanyService({
    companies: createPrismaCompanyRepository(prisma),
    site: async () => {
      const [weekStart, workingHours] = await Promise.all([settingsService.companyWeekStart(), settingsService.workingHours()]);
      return { timeZone: companyTz, weekStart, workingHours, senderName: mailFromName(env.MAIL_FROM) };
    },
    audit: auditService,
    storage: attachmentStorage,
    shrink: (content, mimeType) => imageShrinker.shrink(content, mimeType, 512),
    onAccessChanged: (userIds, projectIds) => onCompanyAccessChanged(userIds, projectIds),
    people: companyMembership,
  });
  // companies: each company's name (with 2+ companies), logo and sender name on its PDFs, emails and
  // client page; week start and working hours inherit System Settings until a company sets its own (MC1 Task 14).
  const companyBranding = createCompanyBranding({
    prisma,
    site: { companyName: env.COMPANY_NAME, timeZone: companyTz, senderName: /^\s*(.*?)\s*<[^>]+>\s*$/.exec(env.MAIL_FROM)?.[1]?.trim() || null },
    settings: settingsService,
    readImage: async (url) => (url.startsWith('/uploads/') && attachmentStorage.read ? attachmentStorage.read(url.slice('/uploads/'.length)) : null),
    printable: (raw) => imageShrinker.toPrintable(raw),
    // 1.23.11: logos printed at 200 dpi for the 26 pt header, re-encoded once (smaller PDFs).
    documentPicture: (raw) => imageShrinker.toDocumentPicture(raw, PDF_PICTURE_BOX.logo),
    apiBaseUrl: env.API_BASE_URL,
  });
  const documentBrands = createDocumentBrands(companyBranding, prisma);
  // companies: each company's week start and working days and hours (MC1 Task 15); System Settings' until set.
  const companyTime = createCompanyTime(companyBranding, prisma);

  // ── Notification & Scheduling centre ──────────────────────────────────────
  // Each company's rules (System Settings → Notification & Scheduling): working time, holidays, reminder
  // schedules, escalation / approvals / inactivity numbers, quiet hours, channels and required kinds.
  const notifyPolicy = createNotifyPolicyService({
    store: createPrismaPolicyStore(prisma),
    companyHours: async (companyId) => {
      const b = companyId ? await companyBranding.forCompany(companyId) : await companyBranding.siteBrand();
      return { weekStart: b.weekStart, hours: b.workingHours };
    },
    timeZone: companyTz,
    audit: (e) => auditService.record({ userId: e.userId, module: 'notifications', action: e.action, entityId: e.entityId, oldValue: e.oldValue ?? null, newValue: e.newValue ?? null }).then(() => {}),
  });
  const notifyWiring = createPolicyWiring({
    prisma,
    service: notifyPolicy,
    timeZone: companyTz,
    personCompany: async (userId) => (await companyBranding.forPerson(userId)).companyId,
    projectCompany: async (projectId) => (await companyBranding.forProject(projectId)).companyId,
    canViewProject: (u, r, p) => projectAccess.canViewProject(u, r, p),
    canViewTask: (u, r, t) => projectAccess.canViewTask(u, r, t),
    canManageProject: (u, r, p) => projectAuthz.canManageProject(u, r, p),
    site: {
      weekStart: () => settingsService.companyWeekStart(),
      workingHours: () => settingsService.workingHours(),
      async save(weekStart, hours, actor, ip) {
        const [oldWeek, oldHours] = await Promise.all([settingsService.get('company.weekStart'), settingsService.get('meetings.workingHours')]);
        const week = await settingsService.set('company.weekStart', weekStart);
        const saved = await settingsService.set('meetings.workingHours', hours);
        await auditService.record({ userId: actor.id, ip, module: 'settings', action: 'setting.update', entityId: 'company.weekStart', oldValue: oldWeek ?? null, newValue: week.value });
        await auditService.record({ userId: actor.id, ip, module: 'settings', action: 'setting.update', entityId: 'meetings.workingHours', oldValue: oldHours ?? null, newValue: saved.value });
      },
    },
    companyOwn: (companyId) => prisma.company.findUnique({ where: { id: companyId }, select: { weekStart: true, workingHours: true } }),
    saveCompany: async (companyId, patch, actor, ip) => {
      await companyService.update(companyId, patch, actor, ip);
    },
    meetingReminders: () => settingsService.meetingReminders(),
    audit: (e) => auditService.record({ userId: e.userId, ip: e.ip ?? null, module: 'notifications', action: e.action, entityId: e.entityId, oldValue: e.oldValue ?? null, newValue: e.newValue ?? null }).then(() => {}),
    planner: {
      prisma,
      timeZone: companyTz,
      audience: () => sweepAudience(),
      runners: (ids) => projectRunnerIds(prisma, ids),
      approvers: (projectId, exceptId) => approvalSource.approvers(projectId, exceptId),
      checklistItems: () => checklistQueries.forReminders(),
      leadDays: leadDaysOf,
    },
    preferences: createPrismaPreferenceStore(prisma),
  });
  // The email channel (a plain notice email, under the person's company brand) and held notices' one email.
  const noticeEmails = createNoticeEmails({
    prisma,
    appUrl: env.APP_URL,
    isConfigured: () => emailService.isConfigured(),
    send: async (to, params, userId) => emailService.sendNotification(to, params, await documentBrands.email.person(userId).catch(() => undefined)),
  });
  const notificationHolds = createPrismaHoldStore(prisma);
  // The daily email's "N working days overdue": each task's company calendar, loaded before an email is built.
  const lateCalendars = new Map<string, WorkCalendar>();
  const EVERY_DAY: WorkCalendar = { workingDays: [0, 1, 2, 3, 4, 5, 6], holidays: [] };
  /** The daily email folds in held emails due within this time (the night's, not a longer Pause's). */
  const HELD_FOLD_AHEAD_MS = 12 * 60 * 60 * 1000;
  notificationDelivery = notifyWiring.delivery({ holds: notificationHolds, sendEmail: (userId, input) => noticeEmails.sendNotice(userId, input) });
  notificationPlanner = createPlannerSweep({
    prisma,
    timeZone: companyTz,
    rules: (companyId) => notifyPolicy.rules(companyId),
    audience: () => sweepAudience(),
    runners: (ids) => projectRunnerIds(prisma, ids),
    approvers: (projectId, exceptId) => approvalSource.approvers(projectId, exceptId),
    checklistItems: () => checklistQueries.forReminders(),
    keys: createPrismaReminderKeys(prisma),
    notify: (n) => notificationService.notify(n),
    leadDays: leadDaysOf,
    firstRun: createPrismaFirstRun(prisma),
    logger: logger.job('reminder-sweep'),
  });
  // Every company set up once (starter holidays this year and next, Standard + Critical schedules).
  jobs.every(6 * 60 * 60 * 1000, () =>
    runExclusive(jobLock, 'notification-setup', SWEEP_LEASE_MS, () => new Date(), () => notifyPolicy.ensureAll()).catch(sweepFailed('notification-setup', 'notification set-up')),
    { name: 'notification-setup' },
  );
  // Owner, 13 Nov: Accession Day (11 January) joins Oman's holidays — added once to companies set up before
  // (never twice, never where the year has its own 11 January day off, never back after an admin deleted it).
  const accessionDay = createAccessionDayStep({ prisma, timeZone: companyTz, logger: logger.job('notification-setup'), onAdded: () => notifyPolicy.clearCache() });
  jobs.every(
    6 * 60 * 60 * 1000,
    () =>
      runExclusive(jobLock, 'holidays-accession-day', SWEEP_LEASE_MS, () => new Date(), async () => { await accessionDay.run(); }).catch(sweepFailed('holidays-accession-day', 'adding Accession Day to the holidays')),
    { firstAfterMs: 25 * 1000, name: 'holidays-accession-day' },
  );
  // The Management page (and its weekly summary) runs on the scope's week and working days: the picked
  // company's, else the reader's primary company's (Ruling 15).
  const managementSettings = {
    companyWeekStart: (v?: { id: string; roles: string[] }, pick: string | null = null) => (v ? companyTime.weekStartOfScope(v, pick) : settingsService.companyWeekStart()),
    workingHours: (v?: { id: string; roles: string[] }, pick: string | null = null) => (v ? companyTime.hoursFor({ viewer: v, pick }) : settingsService.workingHours()),
    dailyLimit: () => settingsService.dailyLimit(),
    weeklySummaryEnabled: () => settingsService.weeklySummaryEnabled(),
  };
  // Provider API keys are encrypted at rest (SECRETS_ENCRYPTION_KEY, else derived from the JWT secret).
  const aiConfigRepository = createPrismaAiConfigRepository(prisma, { logger });
  const aiConfigService = createAiConfigService({ repo: aiConfigRepository, audit: auditService, allowPrivateHosts: env.AI_ALLOW_PRIVATE_HOSTS });
  // Reload each switched-on AI provider's model list once a day (checked hourly, and at start-up),
  // so new models appear and retired ones are marked unavailable without anyone pressing Refresh.
  const runAiModelRefresh = () =>
    runExclusive(jobLock, 'ai-model-refresh', SWEEP_LEASE_MS, () => new Date(), async () => {
      const { refreshed, failed } = await aiConfigService.refreshDueProviders();
      if (refreshed || failed) logger.info('AI model lists refreshed', { refreshed, failed });
    }).catch(sweepFailed('ai-model-refresh', 'AI model refresh'));
  jobs.every(60 * 60 * 1000, runAiModelRefresh);
  // Product-facing AI features read the same config (default chat model) and call the provider,
  // within per-user limits and each model's concurrency limit.
  // 24 Dec 2026: usage by feature (AI Management) — counts only, no names and no text.
  const aiFeatureUsage = createPrismaAiFeatureUsage(prisma, companyTz);
  const aiFeatureService = createAiFeatureService({
    repo: aiConfigRepository,
    featureUsage: aiFeatureUsage,
    // "Describe it in plain English" may suggest one of the projects the person can see.
    // companies: …in the picked company, when the request has one.
    listProjectsFor: (user, pick) => projectService.listVisibleProjects(user, pick),
    // Describing a meeting may invite active users (only their names and usernames reach the AI) —
    // companies: only the people the requester knows (MC1 Task 9).
    listPeople: async (requester) => {
      const people = await prisma.user.findMany({
        where: { deletedAt: null, status: 'ACTIVE', ...STAFF_ONLY_WHERE }, // 1.23: never a client account
        select: { id: true, firstName: true, lastName: true, username: true },
        orderBy: [{ firstName: 'asc' }, { lastName: 'asc' }],
        take: 1000,
      });
      return requester ? keepKnownPeople(companyAccess, { id: requester.userId, roles: requester.roles ?? [] }, people) : people;
    },
    timeZone: companyTz,
    allowPrivateHosts: env.AI_ALLOW_PRIVATE_HOSTS,
    limits: { perMinute: env.AI_USER_REQUESTS_PER_MINUTE, perDay: env.AI_USER_REQUESTS_PER_DAY },
    // 1.34.1 (review 7 Dec 2026, row 60): the day's counts in the database — a restart or a second process never resets them.
    usageStore: createPrismaAiUsageStore(prisma),
    // MICO360 AI (b10): a failure worth an admin's look reaches the Error log with its correlation and job ids.
    logger,
  });

  // 24 Dec 2026 (AI Management): "Was this helpful?" ratings, and the quality check on a made-up company.
  const aiFeedback = createAiFeedbackService({
    prisma,
    canOpen: (user, type, id) => (type === 'task' ? projectAccess.canViewTask(user.id, user.roles, id) : projectAccess.canViewProject(user.id, user.roles, id)),
    modelName: (feature) => aiFeatureService.modelName(feature),
  });
  const aiQuality = createAiQualityService({
    prisma,
    repo: aiConfigRepository,
    allowPrivateHosts: env.AI_ALLOW_PRIVATE_HOSTS,
    usage: aiFeatureUsage,
    paused: () => maintenance.paused,
    audit: auditService,
    logger,
  });

  // MICO AI: each person's private chats with the assistant. Its tools read with the app's own rules
  // (project access, the meeting rule, the chat module's conversations); it asks the same default chat
  // model as the other AI features, and every call counts against the person's AI limit.
  const micoAiData = createPrismaMicoAiData({
    prisma,
    projectAccess,
    meetingAccess,
    conversationIdsFor: (userId) => chatService.accessibleConversationIds(userId),
    finalMinutes: createPrismaFinalMinutesRepository(prisma),
  });
  // The changes it proposes are made only once the person confirms them, through the app's own
  // services as that person (with the usual checks, notifications and live updates). The meeting
  // emails and live updates are set up further down, so they are reached through these arrows.
  const gatherMinutes = createMinutesData({
    meetingService, attendeeService, agendaService, noteService, actionItemService, resolveUserNames, resolveProject, resolveTaskKeys,
    seriesFacts: (meeting, who) => namedSeriesService.minutesSeries(meeting, who),
  });
  const micoAiActions = createMicoAiActions({
    data: micoAiData,
    timeZone: companyTz,
    port: createMicoAiActionsPort({
      prisma,
      superUrgent: superUrgentRule,
      earlierTasks: (taskId) => earlierTasks.unfinished(taskId),
      meetingHistory, // 1.26: Final MOM changes made through MICO AI appear in the meeting's History
      timeZone: companyTz,
      taskService,
      assigneeService,
      projectAccess,
      meetingService,
      attendeeService,
      agendaService,
      meetingNotify: {
        sendInvites: (meetingId, opts) => meetingNotifyService.sendInvites(meetingId, opts),
        sendCancellation: (meetingId, opts) => meetingNotifyService.sendCancellation(meetingId, opts),
      },
      finalMinutes: createPrismaFinalMinutesRepository(prisma),
      // 1.23: the series' carry-over as the organizer sees it, as for the meeting page's Draft with AI.
      minutesFacts: async (viewer, meetingId) => minutesFacts((await gatherMinutes(viewer.userId, meetingId, [], { seriesFor: 'organizer' })).data), // (kept to what the asker may see too)
      draftMinutesWithAi: (facts, requester, opts) => aiFeatureService.draftMinutes(facts, requester, opts),
      onFinalMinutesChanged: (meetingId) => broadcastMeetingChange(meetingId, 'meeting:updated'),
      workingDays: async () => (await settingsService.workingHours()).days,
      isActiveUser,
      broadcast: (projectId, event, payload) => broadcast(projectId, event, payload),
      audit: auditService,
      logger,
      // companies: "schedule a meeting" follows the meeting form's company and invite rules.
      meetingCompany,
      meetingInvitees,
    }),
  });
  // 1.22 (§10): AI work that keeps running in the background after the page is closed — MICO AI's
  // answers and the Final MOM's "Draft with AI". Jobs in ai_jobs: this server starts the ones it is
  // asked for at once, and every server sweeps every 15 s for due ones (a retry's wait over, or a
  // stopped server's job), each taken under a renewed lease so several servers never run one twice
  // and a restart resumes it.
  const aiJobStore = createPrismaAiJobStore(prisma);
  const aiJobs = createAiJobRunner({ paused: () => maintenance.paused, store: aiJobStore, logger: logger.job('ai-jobs'), retryDelaysMs: aiJobRetryDelays(env) });
  // 17 Dec 2026: MICO AI explains the system's rules, within the asker's own access. Each lookup reads the
  // app's own rules (project access, canManageProject, the notification policy, project health, My
  // Priorities); SMS, health and the AI switches are made further down, so they are reached through arrows.
  const micoAiRules = createPrismaRulesPort({
    prisma,
    data: micoAiData,
    projectAccess,
    projectAuthz,
    activeCompanyIds: (userId) => companyAccess.activeCompanyIds(userId),
    personPolicy: (userId) => notifyWiring.personPolicy(userId),
    async companyPolicy(userId) {
      const { policy } = (await notifyWiring.contextFor(userId, new Date())).rules;
      return {
        required: policy.required,
        escalation: { step1Days: policy.escalation.step1Days, step2Days: policy.escalation.step2Days, toAdministrators: policy.escalation.admins },
        approvals: policy.approvals,
        inactivity: policy.inactivity,
        quietHours: policy.quietHours,
        remindersOn: policy.remindersOn,
      };
    },
    async projectHealth(projectId) {
      const d = projectHealth ? await projectHealth.detail(projectId) : null;
      return d ? { rag: d.rag, reasons: d.reasons, completion: d.completion, timeUsedPct: d.timeUsedPct, risks: d.risks.map((r) => ({ code: r.code, level: r.level, title: r.title })), counts: d.counts } : null;
    },
    priorities: (viewer, pick) => dashboardPriorities.get(viewer, pick),
    carryForward: () => settingsService.getCarryForward(DEFAULT_CARRY_STATUSES),
    smsSetup: async () => ({ on: await smsConfig.isOn(), whatSendsAText: await smsConfig.kinds() }),
    aiSetup: async () => ({ aiAnswersReady: await aiFeatureService.chatReady() }),
  });
  // 21 Dec 2026: monthly reports and departments, each read through its own service as the person asking (made
  // further down, so they are reached through these arrows).
  const micoAiRecords: MicoAiRecordsPort = {
    monthlyReports: (v, q) => monthlyReports.list({ id: v.userId, roles: v.roles, ...(v.pick ? { pick: v.pick } : {}), ip: null }, q),
    departments: (v) => departmentService.list({ id: v.userId, roles: v.roles, ip: null }, { pick: v.pick ?? null, includeInactive: false }),
  };
  const micoAiService = createMicoAiService({
    langOf: userLang.byId,
    repo: micoAiRepository,
    tools: createMicoAiTools({
      data: micoAiData,
      timeZone: companyTz,
      rules: micoAiRules,
      records: micoAiRecords,
      // 24 Dec 2026: the words of files on tasks, and tasks near in meaning (both made further down: reached through arrows).
      files: createPrismaMicoAiFiles(prisma, async () => (await settingsService.aiFileFeatures()).readFiles),
      nearTasks: async (text) => ((await searchSemantic.ready()) ? (await searchSemantic.nearest(text, { limit: 300, signal: AbortSignal.timeout(8000) })).filter((n) => n.kind === 'task') : []),
      weekStart: () => settingsService.companyWeekStart(),
    }),
    actions: micoAiActions,
    model: {
      ready: () => aiFeatureService.chatReady(),
      chat: (req, userId) => aiFeatureService.chat(req, { userId }),
      name: () => aiFeatureService.modelName('MICO AI'),
      startQuestion: (userId) => aiFeatureService.startMicoAiQuestion(userId),
    },
    // 1.22: each answer is a background job; the person who asked is told by the bell and a push.
    jobs: {
      enqueue: (job) => aiJobs.enqueue(job),
      cancel: (kind, subjectId) => aiJobs.cancel(kind, subjectId),
      watch: (kind, subjectId) => aiJobs.watch(kind, subjectId),
      activeSubjects: (answerIds) => aiJobStore.activeSubjects('mico-ai', answerIds),
    },
    notify: (n) => notificationService.notify(n),
    audit: auditService,
    timeZone: companyTz,
    userName: async (id) => {
      const u = await prisma.user.findUnique({ where: { id }, select: { firstName: true, lastName: true, username: true } });
      return u ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username : '';
    },
    logger,
  });
  // Answers a restart cut off (pending past the time limit) are marked interrupted, so no chat stays blocked.
  // 1.23.1: a start-up job like the others — once the database answered, a blip tried once more (lib/job-gate).
  void jobs.attempt(() => micoAiService.interruptStale()).catch((err) => logger.error('MICO AI: marking interrupted answers failed', { err }));

  // 1.22 (§10): the Final MOM's "Draft with AI" as a background job too (the runner is above).
  const aiJobArchive = createPrismaArchiveLookup(prisma);
  const finalMinutesAi = createFinalMinutesAi({
    jobs: aiJobs,
    store: aiJobStore,
    finalMinutes: createPrismaFinalMinutesRepository(prisma),
    draftMinutesWithAi: (facts, requester, opts) => aiFeatureService.draftMinutes(facts, requester, opts),
    ready: () => aiFeatureService.chatReady(),
    checkLimits: (userId) => aiFeatureService.checkLimits(userId),
    // The bell, the phone push and the live pop-up for the person who asked.
    notify: (n) => notificationService.notify(n),
    // An archived project's minutes are not changed in the background: the draft is offered instead.
    isArchived: async (meetingId) => {
      const subject = await aiJobArchive.subjectOf('meeting', meetingId);
      return !!subject?.projectId && (await aiJobArchive.isArchived(subject.projectId));
    },
    onChanged: (meetingId) => broadcastMeetingChange(meetingId, 'meeting:updated'),
    userNames: resolveUserNames,
  });
  aiJobs.register('final-minutes', finalMinutesAi.handler);
  aiJobs.register('mico-ai', micoAiService.jobHandler);
  // AI lane D (16 Dec 2026): "Translate" (Arabic users) and "Read this file" — on request only, as AI jobs.
  const aiFilesService = createAiFilesService({
    prisma,
    ai: aiFeatureService,
    jobs: aiJobs,
    store: aiJobStore,
    switches: () => settingsService.aiFileFeatures(),
    storage: { read: (key) => (attachmentStorage.read ? attachmentStorage.read(key) : Promise.reject(new Error('no storage reader'))) },
    fields: taskFieldService,
    audit: auditService,
    logger,
  });
  aiJobs.register('translate', aiFilesService.translateHandler);
  aiJobs.register('read-file', aiFilesService.readHandler);
  jobs.every(24 * 60 * 60 * 1000, () => aiFilesService.pruneTranslations().then(() => undefined).catch((err) => logger.error('AI: deleting old translations failed', { err })), { firstAfterMs: 10 * 60 * 1000 });
  // AI for projects (lane B, Dec 2026): the Team update's and a plan's AI wording as background jobs (the page shows the
  // plain version at once), and the weekly early-warning notice to project managers (its switch is off by default).
  const aiProjectsSource = createPrismaAiProjectsSource(prisma);
  const aiProjectsJobs = createAiProjectsJobs({ chat: (call, who) => aiFeatureService.chat(call, who) });
  aiJobs.register('project-status', aiProjectsJobs.status);
  aiJobs.register('project-plan', aiProjectsJobs.plan);
  const aiProjectSwitches = () => readAiProjectSwitches((key) => settingsService.get(key));
  const aiProjectsMarks = createPrismaSettingsRepository(prisma);
  const weeklyRiskNotice = createWeeklyRiskNotice({
    source: aiProjectsSource,
    // Never while a Restore replaces the database (this timer is not one of the gated jobs).
    enabled: async () => !maintenance.paused && (await aiProjectSwitches()).warnings && (await aiProjectSwitches()).weeklyNotice,
    weekStart: () => settingsService.companyWeekStart(),
    dailyLimit: () => settingsService.dailyLimit(),
    mark: {
      get: async () => {
        const v = (await aiProjectsMarks.getAll()).find((r) => r.key === WEEKLY_MARK_KEY)?.value;
        return typeof v === 'string' ? v : null;
      },
      set: async (week) => void (await aiProjectsMarks.set(WEEKLY_MARK_KEY, week)),
    },
    notify: (n) => notificationService.notify(n),
    timeZone: companyTz,
  });
  void jobs.ready.then(() => {
    if (!jobs.stopping) weeklyRiskNotice.start(15 * 60_000, (err) => logger.error('AI for projects: the weekly early-warning notice failed', { err }));
  });
  // AI for the working day (Dec 2026, modules/ai-daily): Morning brief, Inbox to tasks, Smart reply, Catch me up.
  // Facts come through MICO AI's read-only tools and data port (the person's own access); new tasks go through the
  // New task pipeline as the person; each helper has its switch in AI Management → AI features.
  const aiDailyService = createAiDailyService({
    model: {
      ready: () => aiFeatureService.chatReady(),
      ask: (call, requester) => aiFeatureService.ask(call, requester),
      photoReady: () => aiFeatureService.ocrReady(),
      readPhoto: async (doc, opts) => (await aiFeatureService.readDocument(doc, { signal: opts?.signal, pictures: async () => (doc.mimeType === 'application/pdf' ? [] : [{ data: doc.data, mimeType: doc.mimeType }]) })).text,
      checkLimits: (userId) => aiFeatureService.checkLimits(userId),
    },
    tools: createMicoAiTools({ data: micoAiData, timeZone: companyTz }),
    data: micoAiData,
    switches: () => readSwitches((key) => settingsService.get(key)),
    jobs: { enqueue: (job) => aiJobs.enqueue(job), latest: (kind, subjectId) => aiJobStore.latest(kind, subjectId) },
    projectsFor: async (viewer) =>
      (await projectService.listVisibleProjects({ id: viewer.userId, roles: viewer.roles }, viewer.pick))
        .filter((p) => !projectArchived(p))
        .map((p) => ({ id: p.id, code: p.code, number: p.number ?? null, name: p.name })),
    projectFields: async (projectId) => (await taskFieldService.list(projectId)).filter((f) => !f.archived),
    firstColumn: async (projectId) => {
      const cols = (await columnService.listColumns(projectId)).filter((c) => c.enabled !== false).sort((a, b) => a.position - b.position);
      return (cols.find((c) => c.category === 'TODO') ?? cols.find((c) => c.category !== 'DONE') ?? cols[0])?.id ?? null;
    },
    createTask: (actor, body) =>
      createNewTask(
        {
          taskService,
          scopeOf: (a) => projectAccess.accessibleProjectIds(a.id, a.roles),
          assigneeService,
          projectOwnerOf: async (projectId) => (await projectService.getProject(projectId)).ownerId,
          broadcast: (projectId, event, payload) => broadcast(projectId, event, payload),
          guestService,
          categoryService,
          onError: (err, what, taskId) => logger.error(`inbox to tasks: ${what} failed`, { err, taskId }),
        },
        actor,
        body as Parameters<typeof createNewTask>[2],
      ),
    setFields: (taskId, values, actorId) => taskFieldService.setForTask(taskId, values, actorId),
    canViewTask: (viewer, taskId) => projectAccess.canViewTask(viewer.userId, viewer.roles, taskId),
    comments: (taskId) => commentService.listComments(taskId),
    userNames: resolveUserNames,
    // 1.41.0: each of today's meetings with its prep brief line (AI for meetings: the summary when written, else the
    // rule-written text) in the Morning brief card and the daily email. `prepBriefs` is made further down (AI for
    // meetings); this runs only when a brief or an email is read, long after start-up.
    prepBriefsForUserOnDate: async (userId, day) => prepBriefsForDaily(await prepBriefs.prepBriefsForUserOnDate(userId, day), companyTz),
    localeOf: async (userId) => (await prisma.user.findUnique({ where: { id: userId }, select: { locale: true } }))?.locale ?? null,
    audit: auditService,
    logger,
    timeZone: companyTz,
  });
  aiJobs.register('morning-brief', aiDailyService.briefJobHandler);
  // Owner (16 Dec 2026): every active staff member's brief is written early each morning (from 04:00 company time,
  // before the daily emails), a small batch every 5 minutes so a slow AI never holds anything up.
  const runMorningBriefs = () =>
    runExclusive(jobLock, 'morning-briefs', SWEEP_LEASE_MS, () => new Date(), async () => {
      const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: companyTz, hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
      if (hour < 4 || hour >= 12) return;
      const people = await prisma.user.findMany({
        where: { deletedAt: null, status: 'ACTIVE', ...STAFF_ONLY_WHERE },
        select: { id: true, roles: { select: { role: { select: { name: true } } } } },
        orderBy: { id: 'asc' },
        take: 5000,
      });
      const queued = await aiDailyService.prepareBriefs(people.map((p) => ({ id: p.id, roles: p.roles.map((r) => r.role.name) })), { batch: 25 });
      if (queued) logger.info('Morning briefs queued', { queued });
    }).catch(sweepFailed('morning-briefs', 'morning brief sweep'));
  jobs.every(5 * 60 * 1000, runMorningBriefs, { firstAfterMs: 2 * 60 * 1000 });
  // 1.23.1: once the database first answered (lib/job-gate), like every background job.
  void jobs.ready.then(() => {
    if (!jobs.stopping) aiJobs.startSweeps();
  });

  // Per-date boards: each night carry still-open tasks onto today's board. Config lives in
  // system settings (admin-editable) — carryForward.enabled + carryForward.statuses — with defaults.
  const carryForwardService = createCarryForwardService({
    repo: createPrismaCarryForwardRepo(prisma),
    timeZone: companyTz,
    // Read through the setting's schema, so a stored "false" really means off.
    config: () => settingsService.getCarryForward(DEFAULT_CARRY_STATUSES),
  });
  const runCarryForward = () =>
    runExclusive(jobLock, 'carry-forward-sweep', SWEEP_LEASE_MS, () => new Date(), async () => {
      await carryForwardService.run();
    }).catch(sweepFailed('carry-forward-sweep', 'carry-forward sweep'));
  // Re-check hourly so the sweep fires soon after local midnight without a precise scheduler.
  jobs.every(60 * 60 * 1000, runCarryForward);

  const tokenService = createTokenService({
    accessSecret: env.JWT_ACCESS_SECRET,
    refreshSecret: env.JWT_REFRESH_SECRET,
    accessTtl: env.JWT_ACCESS_TTL_SECONDS,
    refreshTtl: env.JWT_REFRESH_TTL_SECONDS,
    refreshStore: createPrismaRefreshTokenStore(prisma),
    // Seals each rotation's successor so a phone whose refresh reply was lost can retry for 2 minutes.
    box: secretBoxFromEnv(env),
  });
  // Now that the token service exists, a password change revokes every other session for that user.
  revokeSessions = (userId) => tokenService.revokeAllForUser(userId);
  issueSession = (u) => tokenService.issueTokens(u);

  // Brand every outgoing email from env (contact/legal details, logo, app URL).
  configureBrand({
    companyName: env.COMPANY_NAME,
    productName: env.PRODUCT_NAME,
    supportEmail: env.SUPPORT_EMAIL,
    websiteUrl: env.COMPANY_WEBSITE_URL,
    companyAddress: env.COMPANY_ADDRESS,
    appUrl: env.APP_URL,
    // The white MICO360 wordmark for the brand-red header, hosted by this server, unless overridden.
    logoUrl: env.EMAIL_LOGO_URL || `${env.API_BASE_URL}/email-assets/email-logo.png`,
  });

  // Mailjet when its keys are set; on a development machine, optionally a local test mailbox.
  const mail = chooseTransport({
    nodeEnv: env.NODE_ENV,
    mailjet: { apiKey: env.MAILJET_API_KEY, secretKey: env.MAILJET_SECRET_KEY, from: env.MAIL_FROM },
    outboxDir: env.EMAIL_OUTBOX_DIR,
  });
  const isEmailSuppressed = createPrismaSuppressionChecker(prisma);
  const emailService = createEmailService({
    transport: mail.transport,
    isSuppressed: isEmailSuppressed,
    log: createPrismaEmailLogStore(prisma),
    logger,
    langOf: userLang.byEmail, // Arabic version: every email in its recipient's language
  });
  // Failed emails tried again (owner, 12 Dec 2026): a temporary failure waits in the email log (QUEUED); every
  // minute one lease-locked instance tries the due ones again (after 1, 5, 30 and 120 minutes, then FAILED), each
  // row claimed first so it is never sent twice (email-retry, prisma-email-retry-store).
  const emailRetrier = createEmailRetrier({ transport: mail.transport, store: createPrismaEmailRetryStore(prisma), isSuppressed: isEmailSuppressed, logger });
  const runEmailRetries = () =>
    runExclusive(jobLock, 'email-retry', SWEEP_LEASE_MS, () => new Date(), async () => {
      const r = await emailRetrier.run();
      if (r.sent || r.waiting || r.failed) logger.info('Email retries', { ...r });
    }).catch(sweepFailed('email-retry', 'email retry sweep'));
  jobs.every(60 * 1000, runEmailRetries, { firstAfterMs: 45 * 1000 });
  const emailLogRoutes = { reader: createPrismaEmailLogReader(prisma), retrier: emailRetrier, timeZone: companyTz };
  if (mail.kind === 'outbox') {
    logger.warn('Email is saved to a local test mailbox, not sent (EMAIL_OUTBOX_DIR)', { dir: env.EMAIL_OUTBOX_DIR });
  }
  if (mail.outboxIgnored) {
    logger.warn('EMAIL_OUTBOX_DIR is ignored in production: set the Mailjet keys to send email');
  }
  if (!emailService.isConfigured()) {
    logger.warn('Mailjet keys are not set: sign-in codes, password-reset links and meeting invitations are disabled');
  }

  const emailWebhookService = createEmailWebhookService({ store: createPrismaEmailEventStore(prisma) });

  // Meeting calendar invitations, reminders, cancellations + minutes distribution.
  const resolveMeetingUser = async (userId: string) => {
    const u = await userMgmtRepository.findById(userId).catch(() => null);
    if (!u || !u.email) return null;
    return { name: `${u.firstName} ${u.lastName}`.trim() || u.username, email: u.email };
  };
  // 1.23 (security review): a client attendee hears of a meeting only while they may see it in the
  // portal, and gets its minutes only as the client copy of minutes shown to them.
  const clientMeetingRules = createClientMeetingRules(prisma, { clientMinutesPdf: (projectId, meetingId) => clientAccessService.projectMinutesPdf(projectId, meetingId) });
  const meetingNotifyService = createMeetingNotifyService({
    reach: (meetingId, userId) => clientMeetingRules.reach(meetingId, userId),
    // 1.23.7: a client invited for the first time sees it on their portal bell too (the email always goes).
    onInvited: async (meetingId, attendeeIds) => {
      const rows = await prisma.meetingAttendee.findMany({ where: { id: { in: attendeeIds }, userId: { not: null } }, select: { userId: true } });
      await clientNotices?.invited(meetingId, rows.flatMap((r) => (r.userId ? [r.userId] : [])));
    },
    meetings: meetingRepository,
    attendees: {
      listByMeeting: (id) => attendeeService.listAttendees(id),
      markInvited: (ids, at) => attendeeRepository.markInvited!(ids, at),
    },
    email: emailService,
    resolveUser: resolveMeetingUser,
    // A typed minutes address that is someone's account (case aside: the column's collation).
    findUserByEmail: async (email) => {
      const u = await prisma.user.findFirst({ where: { email, deletedAt: null, status: 'ACTIVE' }, select: { id: true, email: true, firstName: true, lastName: true, username: true } });
      return u ? { id: u.id, email: u.email, name: `${u.firstName} ${u.lastName}`.trim() || u.username } : null;
    },
    resolveProjectName: async (projectId) => (await resolveProject(projectId))?.name ?? null,
    resolveProjectLook: async (projectId) => {
      const p = await resolveProject(projectId);
      return p ? { name: p.name, imageUrl: p.imageUrl ?? null, color: p.color ?? null } : null;
    },
    assetBaseUrl: env.API_BASE_URL,
    appUrl: env.APP_URL,
    defaultTimeZone: companyTz, // times in emails are shown in the company zone, not UTC
    logger,
    emailOptions: (m) => documentBrands.email.meeting(m.id), // companies: the meeting's company
    langOf: userLang.byEmail, // Arabic version: each invitation and its calendar file in the recipient's language
  });
  // Taking someone off an invited meeting removes it from their calendar (best-effort).
  onAttendeeRemoved = (meetingId, attendee, alsoFrom) => {
    Promise.all(alsoFrom.map((id) => meetingRepository.findById(id)))
      .then((later) => meetingNotifyService.sendAttendeeRemoved(meetingId, attendee, { alsoFrom: later.filter((m): m is NonNullable<typeof m> => !!m) }))
      .catch((err) => logger.error('meeting attendee removal notice failed', { err, meetingId }));
  };
  // 1.28 Meeting rooms: rooms and bookings; a meeting's booking follows the meeting (rooms.reconcile).
  // 1.28 stage 1b: door screens hear their room's changes live (bound once the live channel is up).
  let roomDoorChanged: (roomIds: string[]) => void = () => {};
  let closeDoorScreen: (tabletId: string) => void = () => {};
  const roomNotice = (n: RoomNotice) => ({
    userId: n.userId,
    type: 'MEETING_ROOM' as const,
    title: n.title,
    body: n.body,
    entityType: n.entityType ?? (n.meetingId ? 'meeting' : null),
    entityId: n.meetingId,
  });
  const roomHistory = (e: { meetingId: string; actorId: string | null; action: string; newValue: unknown }) =>
    meetingHistory.record({ meetingId: e.meetingId, actorId: e.actorId as string, action: e.action, newValue: e.newValue });
  const rooms = createRooms({
    prisma,
    timeZone: companyTz,
    companyIdsOf: async (userId, roles) => (roles.includes('ADMIN') ? null : companyAccess.activeCompanyIds(userId)),
    notify: (n) => notificationService.notify(roomNotice(n)).then(() => undefined),
    // 1.28 stage 1b: approval decisions go by email too, like the meeting notices.
    email: (n) => noticeEmails.sendNotice(n.userId, roomNotice(n)),
    onRoomChanged: (ids) => roomDoorChanged(ids),
    history: roomHistory,
    // 1.29: a building's companies changed (Admin › Manage rooms) — kept in the audit log in plain words.
    audit: (e) => auditService.record({ ...e, module: 'rooms' }).then(() => undefined),
    // Owner, 5 Dec 2026: a room booking made for a project — one the person may open.
    canViewProject: (userId, roles, projectId) => projectAccess.canViewProject(userId, roles, projectId),
    // 1.28 stage 1b: the day view's titles — which of these meetings the person may open, read at once (their
    // own, invited to, or in a project they can see; administrators all).
    visibleMeetingIds: async (userId, roles, ids) => {
      if (roles.includes('ADMIN')) return new Set(ids);
      const projects = await projectAccess.accessibleProjectIds(userId, roles);
      const rows = await prisma.meeting.findMany({
        where: {
          id: { in: ids },
          deletedAt: null,
          OR: [
            { organizerId: userId },
            { createdById: userId },
            { attendees: { some: { userId } } },
            ...(projects === null ? [{ projectId: { not: null } }] : projects.length ? [{ projectId: { in: projects } }] : []),
          ],
        },
        select: { id: true },
      });
      return new Set(rows.map((r) => r.id));
    },
  });
  const roomDoor = createDoor({
    prisma,
    rooms,
    // The PINs' keyed hash: from the server's secret (rotating it means people make a new PIN).
    pinKey: Buffer.from(hkdfSync('sha256', env.SECRETS_ENCRYPTION_KEY || env.JWT_ACCESS_SECRET, 'mico360-room-pins', 'room-pins', 32)).toString('hex'),
    appUrl: env.APP_URL,
    notify: (n) => notificationService.notify(roomNotice(n)).then(() => undefined),
    history: roomHistory,
    onTabletRevoked: (id) => closeDoorScreen(id),
    // Owner, 16 Dec 2026: the language changed at a door — the room's other screens read it again.
    onRoomChanged: (ids) => roomDoorChanged(ids),
  });
  const roomReports = createRoomReports({ prisma, timeZone: companyTz });
  // Door screen templates (Dec 2026): the site default and each room's own — audited; the room's screens read it again.
  const doorTemplates = createDoorTemplates({
    prisma,
    audit: (e) => auditService.record({ ...e, module: 'rooms' }).then(() => undefined),
    onRoomChanged: (ids) => roomDoorChanged(ids),
  });
  const openMeteo = createOpenMeteo({ forecastUrl: env.WEATHER_FORECAST_URL, geocodingUrl: env.WEATHER_GEOCODING_URL });
  // Weather (16 Dec 2026): Open-Meteo through one shared 15-minute cache (the server alone calls it, with coordinates only);
  // the companies' and buildings' cities are set in System Settings → Weather (audited).
  const weather = createWeather({
    prisma,
    cache: createWeatherCache({ source: openMeteo, ttlMs: env.WEATHER_CACHE_SECONDS * 1000 }),
    search: (name, lang) => openMeteo.search(name, lang),
    audit: (e) => auditService.record({ ...e, module: 'settings' }).then(() => undefined),
  });
  // 1.28 stage 1b: every minute, one server — undecided bookings declined at their start, rooms nobody checked in
  // to released, drafts holding a room reminded, quiet door screens reported.
  // Dec 2026: waits while meeting rooms are turned off (no booking is declined or released for that time).
  const runRoomSweep = () =>
    whileRoomsOn(roomsSwitch, () =>
      runExclusive(jobLock, 'room-sweep', 55 * 1000, () => new Date(), async () => {
        await roomDoor.sweep();
      }),
    )().catch(sweepFailed('room-sweep', 'meeting rooms sweep'));
  jobs.every(60 * 1000, runRoomSweep);
  // Room AI (16 Dec 2026): find a room by typing, the right-size hint, "Still need the room?" reminders to organisers who
  // often don't check in (every 5 minutes), the weekly repeat no-show list and the monthly insights email.
  const roomAi = createRoomAi({
    prisma,
    rooms,
    timeZone: companyTz,
    companyIdsOf: async (userId, roles) => (roles.includes('ADMIN') ? null : companyAccess.activeCompanyIds(userId)),
    ai: {
      ready: () => aiFeatureService.chatReady(),
      readRoomRequest: (input, requester, opts) => aiFeatureService.readRoomRequest(input, requester, opts),
      writeRoomInsights: (facts, requester, opts) => aiFeatureService.writeRoomInsights(facts, requester, opts),
    },
    notify: (n) => notificationService.notify({ ...roomNotice(n), entityId: n.entityId ?? n.meetingId }).then(() => undefined),
    email: (n) => noticeEmails.sendNotice(n.userId, { ...roomNotice(n), entityId: n.entityId ?? n.meetingId }),
    history: roomHistory,
    logger: logger.job('room-ai'),
  });
  const runRoomAiSweep = () =>
    whileRoomsOn(roomsSwitch, () => runExclusive(jobLock, 'room-ai-sweep', 4 * 60 * 1000, () => new Date(), async () => {
      await roomAi.sweep();
    }))().catch(sweepFailed('room-ai-sweep', 'room AI sweep'));
  // ROOM_AI_SWEEP_MS: a shorter wait for local end-to-end checks only (never set on the live site).
  jobs.every(Number(process.env.ROOM_AI_SWEEP_MS) > 0 ? Number(process.env.ROOM_AI_SWEEP_MS) : 5 * 60 * 1000, runRoomAiSweep);

  // ── SMS alerts for Super Urgent tasks (Android SMS Gateway; owner, 11 Dec 2026) ─────────────────────────────
  // System Settings → SMS keeps the gateway details sealed; the outbox (sms_messages) is planned, sent, retried and
  // checked every minute by one server, and woken a few seconds after a task becomes Super Urgent or someone is
  // assigned to one. Quiet hours and Pause come from each person's notification settings.
  // Several gateways (owner, 12 Dec 2026): up to 5, one Default (its details are "the" SMS settings: on/off, reminders,
  // countries, kinds), the rest backups in order. The old main gateway and backup phone become the first two.
  const smsGateways = createSmsGateways({
    kv: prismaSettingKeyValue(prisma, SMS_GATEWAYS_KEY),
    legacyMain: prismaSettingKeyValue(prisma, SMS_GATEWAY_KEY),
    legacyBackup: prismaSettingKeyValue(prisma, SMS_BACKUP_GATEWAY_KEY),
    reminders: prismaSettingKeyValue(prisma, SMS_REMINDERS_KEY),
    countries: prismaSettingKeyValue(prisma, SMS_COUNTRIES_KEY),
    kinds: prismaSettingKeyValue(prisma, SMS_KINDS_KEY),
    box: secretBoxFromEnv(env),
    webhookUrl: `${env.API_BASE_URL.replace(/\/+$/, '')}/api/v1/sms/webhook`,
    production: env.NODE_ENV === 'production',
  });
  const smsConfig = smsGateways.main;
  // WhatsApp notifications (owner, 15 Dec 2026): Meta's WhatsApp Business Cloud API with approved templates. People who
  // chose WhatsApp (or both) get their alerts that way; a failure falls back to SMS when they allow it. Same outbox.
  const whatsappConfig = createWhatsAppConfig({
    kv: prismaSettingKeyValue(prisma, WHATSAPP_CONFIG_KEY),
    box: secretBoxFromEnv(env),
    webhookUrl: `${env.API_BASE_URL.replace(/\/+$/, '')}/api/v1/whatsapp/webhook`,
  });
  const whatsappClient = createWhatsAppClient({ graphUrl: env.WHATSAPP_GRAPH_URL });
  const whatsappSender = createWhatsAppSender({ config: whatsappConfig, client: whatsappClient, appUrl: env.APP_URL });
  const smsGateway = createGatewayClient({ fetch: gatewayFetch(env.NODE_ENV === 'production') });
  const smsStore = createPrismaSmsStore(prisma);
  const smsPreferences = createPrismaPreferenceStore(prisma);
  // 12 Dec 2026: a Super Urgent SMS that wasn't delivered — the task's managers get a bell, the person an email.
  const smsNotDelivered = createSmsNotDeliveredAlerts({
    langOf: userLang.byId,
    appUrl: env.APP_URL,
    task: async (taskId) => {
      const t = await prisma.task.findUnique({ where: { id: taskId }, select: { key: true, title: true, projectId: true, superUrgentById: true } });
      return t ? { key: t.key, title: t.title, projectId: t.projectId, superUrgentById: t.superUrgentById } : null;
    },
    projectManagerIds: async (projectId) => {
      const p = await prisma.project.findUnique({ where: { id: projectId }, select: { managerId: true, members: { where: { role: 'MANAGER' }, select: { userId: true } } } });
      return p ? [...(p.managerId ? [p.managerId] : []), ...p.members.map((m) => m.userId)] : [];
    },
    person: async (userId) => {
      const u = await prisma.user.findFirst({ where: { id: userId, deletedAt: null }, select: { firstName: true, lastName: true, username: true, email: true, status: true } });
      return u ? { name: `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.username, email: u.email || null, active: u.status === 'ACTIVE' } : null;
    },
    details: createUrgentTaskDetails({ prisma, timeZone: companyTz, canView: (u, r, t) => projectAccess.canViewTask(u, r, t) }),
    notify: async (n) => void (await notificationService.notify({ userId: n.userId, type: 'SMS_NOT_DELIVERED', title: n.title, entityType: 'task', entityId: n.taskId })),
    email: {
      isConfigured: () => emailService.isConfigured(),
      send: async (to, params) => emailService.sendNotification(to, params),
      sendDetails: async (to, params) => emailService.sendSmsNotDelivered(to, params),
    },
    logger: logger.job('sms-sweep'),
  });
  // More SMS, kind 5 (owner, 12 Dec 2026): system alerts to administrators. Conditions checked at each sweep: no backup
  // worked in 26 h (while Admin → Backups makes at least one a day), the SMS phone offline over 30 min (only while another phone can carry it).
  let phoneOfflineLogged: string | null = null;
  const smsSystem = createSystemSource({
    appUrl: env.APP_URL,
    admins: async () =>
      (await prisma.user.findMany({ where: { status: 'ACTIVE', deletedAt: null, ...STAFF_ONLY_WHERE, roles: { some: { role: { name: 'ADMIN' } } } }, select: { id: true } })).map((u) => u.id),
    conditions: async (at) => {
      const out = [];
      const backupSettings = readBackupSettings(await prismaSettingKeyValue(prisma, BACKUP_SETTINGS_KEY).read(), env.BACKUP_NIGHTLY);
      if (backupSettings.automatic) {
        const ok = await prisma.backupRun.findFirst({ where: { status: 'OK' }, orderBy: { finishedAt: 'desc' }, select: { finishedAt: true } });
        const e = noBackupEvent(ok?.finishedAt ?? null, at, backupSettings);
        if (e) out.push(e);
      }
      // Each gateway that may send, offline over 30 min: told through another one that is online (else only logged).
      const h = await smsHealth.view();
      for (const g of h.gateways.filter((x) => x.usable)) {
        const otherOnline = h.gateways.some((o) => o.id !== g.id && o.usable && o.online === true);
        const phone = phoneOfflineEvent({ offlineSince: g.online === false ? g.since : null, otherOnline, name: h.gateways.length > 1 ? g.name : undefined }, at);
        if (phone === 'log') {
          if (phoneOfflineLogged !== `${g.id}:${g.since}`) logger.job('sms-sweep').warn(SYSTEM_WORDS.phoneOfflineLog, { gateway: g.name, since: g.since });
          phoneOfflineLogged = `${g.id}:${g.since}`;
        } else if (phone) out.push(phone);
      }
      return out;
    },
  });
  const smsService = createSmsService({
    langOf: userLang.byId,
    store: smsStore,
    alerts: smsNotDelivered,
    gateways: {
      routing: () => smsGateways.routing(),
      all: () => smsGateways.configs(),
      offline: (id) => smsHealth.isOffline(id),
    },
    facts: createPrismaSmsFacts({ prisma, timeZone: companyTz, workdayEnd: async (projectId) => (await companyBranding.forProject(projectId)).workingHours?.end ?? '17:00' }),
    config: smsConfig,
    // More SMS (owner, 12 Dec 2026): the new kinds' sources.
    extras: [
      createPrismaMeetingSource({ prisma, timeZone: companyTz, appUrl: env.APP_URL }),
      createApprovalSource({
        facts: createPrismaApprovalFacts({ prisma, timeZone: companyTz, approvers: (projectId, exceptId) => approvalSource.approvers(projectId, exceptId), rules: (companyId) => notifyPolicy.rules(companyId) }),
        appUrl: env.APP_URL,
      }),
      createUrgentOverdueSource({
        timeZone: companyTz,
        appUrl: env.APP_URL,
        overdueAt: async () => (await smsConfig.reminders()).overdueAt,
        tasks: createPrismaUrgentOverdueTasks(prisma),
        superSent: async (ids) => new Set([...(await smsStore.overdueCounts(ids))].filter(([, n]) => n > 0).map(([k]) => k)),
      }),
      smsSystem,
    ],
    gateway: smsGateway,
    whatsapp: whatsappSender,
    person: async (userId, at) => ({ prefs: await smsPreferences.get(userId), ctx: (await notifyWiring.contextFor(userId, at)).ctx }),
    timeZone: companyTz,
    appUrl: env.APP_URL,
    logger: logger.job('sms-sweep'),
  });
  // 12 Dec 2026: is the gateway phone online? Checked every 15 minutes inside the sweep (one server at a time) while SMS
  // alerts are on; every active administrator gets one bell when it goes offline and one when it is back.
  const smsAdminIds = async () =>
    (await prisma.user.findMany({ where: { deletedAt: null, status: 'ACTIVE', ...STAFF_ONLY_WHERE, roles: { some: { role: { name: 'ADMIN' } } } }, select: { id: true } })).map((u) => u.id);
  const smsHealth = createSmsHealth({
    kv: prismaSettingKeyValue(prisma, SMS_HEALTH_KEY),
    isOn: () => smsConfig.isOn(),
    gateways: async () => {
      const cfgs = await smsGateways.configs();
      return (await smsGateways.list()).filter((g) => g.active).map((g) => ({ id: g.id, name: g.name, isDefault: g.isDefault, cfg: cfgs.get(g.id)?.cfg ?? null, usable: g.isDefault || g.tested }));
    },
    gateway: smsGateway,
    stuckCount: (before) => smsStore.stuckCount(before),
    notifyAdmins: async (title, body) => {
      for (const userId of await smsAdminIds()) await notificationService.notify({ userId, type: 'SMS_PHONE', title, body, entityType: 'sms-settings', entityId: null });
    },
  });
  // One run at a time in this server — the minute's turn and a kick share it (a kick during a run asks for one more
  // run after it). The lease outlasts a run (it stops sending after 40 s; a gateway call takes at most 15 s), and each
  // row is claimed before it is sent, so even two servers never send a message twice. Through the job gate (jobLock).
  let smsRunning: Promise<void> | null = null;
  let smsAgain = false;
  const runSmsSweep = (): Promise<void> => {
    if (smsRunning) {
      smsAgain = true;
      return smsRunning;
    }
    smsRunning = (async () => {
      do {
        smsAgain = false;
        await runExclusive(jobLock, 'sms-sweep', 3 * 60 * 1000, () => new Date(), async () => {
          await smsService.run();
          await smsHealth.maybeCheck();
        }).catch(sweepFailed('sms-sweep', 'SMS sweep'));
      } while (smsAgain && !jobs.stopping);
    })().finally(() => {
      smsRunning = null;
    });
    return smsRunning;
  };
  jobs.every(60 * 1000, runSmsSweep, { firstAfterMs: 30 * 1000 });
  // A background job failing 3 runs in a row (one SMS per job per 6 h; not while the server stops).
  const jobStreaks = createJobStreaks({ now: () => new Date(), raise: (e) => smsSystem.raise(e), words: (job) => job.replace(/-/g, ' ') });
  onJobOutcome((name, ok) => {
    if (!jobs.stopping) jobStreaks.record(name, ok);
  });
  // The server restarted after a crash: the marker a clean stop clears was still there.
  const crashMarker = createCrashMarker({ kv: prismaSettingKeyValue(prisma, 'sms.running'), now: () => new Date() });
  void crashMarker.start().then((crashed) => {
    if (crashed) smsSystem.raise({ key: `crash:${Date.now()}`, what: SYSTEM_WORDS.crashed, path: '/admin/error-log' });
  });
  let smsKickTimer: ReturnType<typeof setTimeout> | null = null;
  smsKick = () => {
    if (smsKickTimer) return;
    smsKickTimer = setTimeout(() => {
      smsKickTimer = null;
      void runSmsSweep();
    }, 3000);
    smsKickTimer.unref?.();
  };
  // ── Site-down alert (owner, Dec 2026): errors piling up in the Error log → SMS (System alerts) + email ─────────────
  // Checked every 5 minutes on one server (lease lock); the limits are System Settings → Site alerts. The site not
  // answering at all is told by scripts/site-watchdog.mjs (the host's cron job), whose last check the card shows.
  const siteAlertFacts = createPrismaSiteAlertFacts(prisma);
  const appBase = env.APP_URL.replace(/\/+$/, '');
  const siteAlerts = createSiteAlerts({
    settings: prismaSettingKeyValue(prisma, SITE_ALERTS_KEY),
    state: prismaSettingKeyValue(prisma, SITE_ALERTS_STATE_KEY),
    errors: (since, newSince) => siteAlertFacts.errors(since, newSince),
    watch: () => siteAlertFacts.watch(),
    // The same delivery as the other system alerts: an SMS to each administrator with System alerts on (quiet hours,
    // at most 5 a day — the SMS outbox's rules), and an email to every active administrator when email is set up.
    deliver: async (a) => {
      smsSystem.raise({ key: a.key, what: a.what, path: a.path });
      smsKick();
      if (!emailService.isConfigured()) return;
      const { users, adminIds } = await sweepAudience();
      for (const u of users) {
        if (!adminIds.includes(u.id) || !u.email) continue;
        await emailService
          .sendAlert(u.email, { title: a.title, message: a.message, tone: 'danger', actionLabel: 'Open the Error log', actionLink: `${appBase}${a.path}` })
          .catch((err) => logger.job('site-alerts').warn('site alert email failed', { err, to: u.email }));
      }
    },
    channels: async () => ({ sms: (await smsConfig.isOn()) && (await smsConfig.kinds()).system, email: emailService.isConfigured() }),
    // "Send test alert": to the administrator who asked — their SMS number (now, as a test message) and email.
    test: async (userId) => {
      const u = await prisma.user.findFirst({ where: { id: userId, deletedAt: null }, select: { email: true, smsPhone: true, smsUrgent: true, smsSystem: true } });
      let sms: TestOutcome['sms'] = 'off';
      let smsReason: string | null = null;
      if ((await smsConfig.isOn()) && (await smsConfig.kinds()).system) {
        if (!u?.smsPhone || !isValidE164(u.smsPhone) || !u.smsUrgent || !u.smsSystem) sms = 'no-number';
        else {
          const r = await smsService.sendTest(u.smsPhone, undefined, SITE_ALERT_TEST_SMS);
          sms = r.ok ? 'sent' : r.blocked ? 'blocked' : 'failed';
          smsReason = r.reason;
        }
      }
      let email: TestOutcome['email'] = 'off';
      if (emailService.isConfigured()) {
        if (!u?.email) email = 'no-email';
        else {
          email = await emailService
            .sendAlert(u.email, { title: 'Test alert', message: SITE_ALERT_TEST_EMAIL, tone: 'info', actionLabel: 'Open System Settings', actionLink: `${appBase}/admin/settings#site-alerts` })
            .then(() => 'sent' as const)
            .catch(() => 'failed' as const);
        }
      }
      return { sms, smsReason, email };
    },
  });
  jobs.every(
    5 * 60 * 1000,
    () =>
      runExclusive(jobLock, 'site-alerts', SWEEP_LEASE_MS, () => new Date(), async () => {
        await siteAlerts.sweep();
      }).catch(sweepFailed('site-alerts', 'site alerts check')),
    { firstAfterMs: 2 * 60 * 1000 },
  );

  const smsRoutes: Omit<SmsRouteDeps, 'guard' | 'audit'> = {
    config: smsConfig,
    gateways: smsGateways,
    health: smsHealth,
    service: smsService,
    gateway: smsGateway,
    store: smsStore,
    timeZone: companyTz,
    kick: () => smsKick(),
    whatsappOn: () => whatsappConfig.isOn(),
    ruleTextsOn: () => smsService.textsOn('RULE'),
    people: {
      get: async (id) => {
        const u = await prisma.user.findFirst({
          where: { id, deletedAt: null },
          select: { smsPhone: true, smsUrgent: true, smsMeeting: true, smsApproval: true, smsUrgentOverdue: true, smsSystem: true, smsRule: true, urgentChannel: true, whatsappFallback: true },
        });
        if (!u) return null;
        const urgentChannel = u.urgentChannel === 'WHATSAPP' || u.urgentChannel === 'BOTH' ? u.urgentChannel : 'SMS';
        return { smsPhone: u.smsPhone, smsUrgent: u.smsUrgent, kinds: { smsMeeting: u.smsMeeting, smsApproval: u.smsApproval, smsUrgentOverdue: u.smsUrgentOverdue, smsSystem: u.smsSystem, smsRule: u.smsRule }, urgentChannel, whatsappFallback: u.whatsappFallback };
      },
      set: async (id, v) =>
        void (await prisma.user.update({
          where: { id },
          data: { smsPhone: v.smsPhone, smsUrgent: v.smsUrgent, ...(v.kinds ?? {}), ...(v.urgentChannel ? { urgentChannel: v.urgentChannel } : {}), ...(v.whatsappFallback !== undefined ? { whatsappFallback: v.whatsappFallback } : {}) },
        })),
      setPhone: async (id, e164) => void (await prisma.user.update({ where: { id }, data: { smsPhone: e164 } })),
    },
    lookup: {
      userNames: (ids) => resolveUserNames(ids),
      taskRefs: async (ids) => new Map((await prisma.task.findMany({ where: { id: { in: ids } }, select: { id: true, key: true, title: true } })).map((t) => [t.id, { key: t.key, title: t.title }])),
      findTasks: async (text) =>
        (await prisma.task.findMany({ where: { OR: [{ key: text.toUpperCase().replace(/^#/, '') }, { title: { contains: text } }] }, select: { id: true }, take: 200 })).map((t) => t.id),
      taskProjects: async (ids) =>
        new Map((await prisma.task.findMany({ where: { id: { in: ids } }, select: { id: true, project: { select: { id: true, name: true } } } })).map((t) => [t.id, { id: t.project.id, name: t.project.name }])),
    },
  };
  // Keep repeating meetings created ~3 months ahead (one lease-locked instance, every 6 hours).
  const runMeetingSeriesTopUp = () =>
    runExclusive(jobLock, 'meeting-series-top-up', SWEEP_LEASE_MS, () => new Date(), async () => {
      await meetingSeriesService.extendAll((err, rootId) => logger.job('meeting-series-top-up').error('meeting series top-up failed', { err, meetingId: rootId }));
      // 1.28: book the rooms of the meetings just made (dates whose room is taken are told to their organizers).
      // Dec 2026: not while meeting rooms are turned off (the first run after they are on again catches up).
      await whileRoomsOn(roomsSwitch, () => rooms.reconcileUpcomingWithRooms())().catch((err) => logger.job('meeting-series-top-up').error('meeting rooms: booking upcoming meetings failed', { err }));
      // 1.23: Teams meetings left behind by cancelled or deleted meetings (every delete try failed) go now.
      await teamsMeetings.sweepLeftovers().catch((err) => logger.job('meeting-series-top-up').error('Microsoft Teams: sweeping left-over Teams meetings failed', { err }));
    }).catch(sweepFailed('meeting-series-top-up', 'meeting series top-up'));
  jobs.every(6 * 60 * 60 * 1000, runMeetingSeriesTopUp);
  // Automatic meeting reminders (System Settings → Meeting reminders: by default 24 hours, 12 hours
  // and 15 minutes before): every minute, one lease-locked instance sends the ones due — the bell,
  // the phone push on its own channel, and the email for times ticked "also by email". Each send is
  // a unique row, so overlapping runs and several servers never send one twice. The lease is under a
  // minute (leases are held for their whole length) so the sweep really runs every minute.
  const meetingReminderService = createMeetingReminderService({
    settings: () => settingsService.meetingReminders(),
    // Notification & Scheduling: a person's meeting reminders are off by their rules (never when required).
    source: createPrismaMeetingReminderSource(prisma, {
      mutedFor: async (userId, prefs) => !channelsForType(normalizePreferences(prefs), 'MEETING_REMINDER', (await notifyWiring.contextFor(userId, new Date())).rules.policy)!.bell,
    }),
    store: createPrismaMeetingReminderStore(prisma),
    notify: (input, opts) => notificationService.notify(input, opts),
    email: emailService,
    appUrl: env.APP_URL,
    defaultTimeZone: companyTz,
    logger: logger.job('meeting-reminders'),
    emailOptions: documentBrands.email.meeting, // companies: the meeting's company
  });
  const MEETING_REMINDER_LEASE_MS = 55 * 1000;
  const runMeetingReminders = () =>
    runExclusive(jobLock, 'meeting-reminders', MEETING_REMINDER_LEASE_MS, () => new Date(), async () => {
      await meetingReminderService.runSweep();
    }).catch(sweepFailed('meeting-reminders', 'meeting reminder sweep'));
  jobs.every(60 * 1000, runMeetingReminders);
  // A meeting that is over is Completed (unless cancelled): every 5 minutes, one lease-locked
  // instance closes the ones whose end has passed. No emails; open pages refresh.
  const runMeetingCompletion = () =>
    runExclusive(jobLock, 'meeting-completion-sweep', SWEEP_LEASE_MS, () => new Date(), async () => {
      for (const id of await meetingRepository.completeEnded(new Date())) broadcastMeetingChange(id, 'meeting:updated');
    }).catch(sweepFailed('meeting-completion-sweep', 'meeting completion sweep'));
  jobs.every(5 * 60 * 1000, runMeetingCompletion);

  // Calendar integration (18 Dec 2026): each person's pasted Google / Outlook calendar links, read safely (https only, no
  // internal addresses, 5 MB, 15 s) about every 30 minutes — a few at a time, by one lease-locked instance.
  // CALENDAR_LINKS_ALLOW_PRIVATE_HOSTS lets a test server read its own stand-in calendar on this machine (loopback
  // only: other internal addresses stay blocked); never in production.
  const calendarLinksPrivate = env.CALENDAR_LINKS_ALLOW_PRIVATE_HOSTS && env.NODE_ENV !== 'production';
  if (env.CALENDAR_LINKS_ALLOW_PRIVATE_HOSTS && !calendarLinksPrivate) logger.warn('CALENDAR_LINKS_ALLOW_PRIVATE_HOSTS is ignored in production');
  const calendarLinksLoopback = calendarLinksPrivate ? (host: string) => host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1' : false;
  const calendarLinkService = createCalendarLinkService({
    store: createPrismaCalendarLinkStore(prisma),
    box: secretBoxFromEnv(env),
    fetchText: (url) => fetchCalendar(url, { allowPrivateHosts: calendarLinksLoopback }),
    readers: parseReaders,
    timeZone: companyTz,
    allowPrivateHosts: calendarLinksLoopback,
  });
  const runCalendarLinks = () =>
    runExclusive(jobLock, 'calendar-links', SWEEP_LEASE_MS, () => new Date(), async () => {
      await calendarLinkService.refreshDue();
    }).catch(sweepFailed('calendar-links', 'calendar links refresh'));
  jobs.every(5 * 60 * 1000, runCalendarLinks, { firstAfterMs: 3 * 60 * 1000 });
  // Calendar integration: important events (a project's: whoever runs it; a company's: its administrators and Managers),
  // and GET /calendar/layers (events, milestones, project dates, the person's own bookings and own pasted calendars).
  const calendarEvents = createCalendarEvents({
    store: createPrismaCalendarEventStore(prisma),
    access: createPrismaEventAccess(prisma, {
      companyAccess,
      runsProject: (viewer, projectId) => projectAuthz.canManageProject(viewer.id, viewer.roles, projectId),
      manageable: (viewer, projectIds) => projectAuthz.manageableProjectIds(viewer.id, viewer.roles, projectIds),
    }),
    audit: auditService,
  });
  const calendarLayers = createCalendarLayers({
    events: calendarEvents,
    source: createPrismaLayersSource(prisma),
    external: (userId, from, to) => calendarLinkService.eventsFor(userId, from, to),
    roomsOn: () => roomsSwitch.enabled(),
    scope: createLayerScope(companyAccess),
  });

  // ── Engagement: daily digest + escalation sweeps ──────────────────────────
  // Company-local calendar day + hour, used to gate the once-a-day digest to the morning.
  const companyDayHour = (): { day: string; hour: number } => {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: companyTz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false }).formatToParts(new Date());
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return { day: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
  };
  const DIGEST_HOUR = 7; // send the morning digest from 07:00 company-local

  async function runDigestSweep(): Promise<void> {
    const { day, hour } = companyDayHour();
    if (hour < DIGEST_HOUR) return; // wait until the morning; a later sweep sends it
    const tasks = await prisma.task.findMany({
      where: DATED_SWEEP_TASKS, // task archive: never an archived task
      select: { id: true, key: true, title: true, dueDate: true, boardDate: true, completedAt: true, approvalRequestedAt: true, column: { select: { category: true } }, watchers: { select: { userId: true } }, ...taskAudienceSelect },
    });
    const { users, activeIds, adminIds, companiesOf } = await sweepAudience();
    const digests = buildDigests(
      tasks.map((t) => ({
        id: t.id, key: t.key, title: t.title, dueDate: t.dueDate, boardDate: t.boardDate, completedAt: t.completedAt, approvalRequestedAt: t.approvalRequestedAt,
        columnCategory: t.column?.category ?? null,
        // Someone who has left the project no longer gets its tasks in their digest.
        recipientIds: filterTaskRecipients([...t.assignees.map((a) => a.userId), ...t.watchers.map((w) => w.userId)], toAudienceFacts(t), { activeIds, adminIds, companiesOf }),
      })),
      { timeZone: companyTz },
    );
    const userById = new Map(users.map((u) => [u.id, u]));
    // Review fix #28: each digest is sent, then marked sent for the day, one person at a time
    // (digest-dispatch.ts); one person's failure is logged and the others still get theirs.
    // The morning emails (pending tasks, completed yesterday) are the daily task emails below.
    await sendDigests(digests, {
      langOf: userLang.byId,
      day,
      prefsOf: (userId) => {
        const user = userById.get(userId);
        return user ? (user.notificationPrefs ?? null) : undefined;
      },
      store: reminderLogStore,
      notify: (n) => notificationService.notify(n),
      onError: (err, userId) => logger.error('daily digest: one person’s digest failed (tried again next hour)', { err, userId }),
    });
  }

  // Tasks scheduled for the future: the morning a waiting task starts, its people are told once
  // (start-day-reminders.ts; hourly like the digest, from 07:00 company time).
  const startDayReminders = createStartDayReminders({
    source: createPrismaStartingTasksSource(prisma),
    visibleRecipients: (taskId, ids) => visibleTaskRecipients(taskId, ids),
    store: reminderLogStore,
    notify: (n) => notificationService.notify(n),
    timeZone: companyTz,
  });
  const runStartDay = () =>
    runExclusive(jobLock, 'start-day-reminders', SWEEP_LEASE_MS, () => new Date(), async () => {
      await startDayReminders.run();
    }).catch(sweepFailed('start-day-reminders', 'start-day reminder sweep'));
  jobs.every(60 * 60 * 1000, runStartDay);

  const runDigest = () => runExclusive(jobLock, 'daily-digest', SWEEP_LEASE_MS, () => new Date(), runDigestSweep).catch(sweepFailed('daily-digest', 'daily digest sweep'));
  // Escalations are the reminder planner's now (two steps in working days; Notification & Scheduling).
  // Batch 4b review (round 3): the gate waits for the run (runDigest never rejects), so its one-at-a-time rule and
  // the long-run warning apply to the digest too.
  jobs.every(60 * 60 * 1000, () => runDigest(), { name: 'daily-digest' });

  // ── The daily email (1.22: one email, in parts), every morning ──
  // Each person's email goes at their time (06:00 unless they chose another, in their own time zone).
  // The sweep runs every minute on one lease-locked instance; one record per person, day and email
  // keeps each to a single send and is the delivery log. Nothing is attempted while email isn't set up.
  const dailyEmailRepository = createPrismaDailyEmailRepository(prisma);
  const dailyEmailSources = createPrismaDailyEmailSources(prisma);
  const dailyEmailService = createDailyEmailService({
    // AI for the working day: the Morning brief sentence and meeting prep briefs written early this morning, when ready.
    aiBrief: async (userId, day) => ({ sentence: await aiDailyService.sentenceFor(userId, day), prep: await aiDailyService.prepByMeeting(userId, day) }),
    repo: dailyEmailRepository,
    people: dailyEmailSources.people,
    // Their tasks, their day's meetings and the projects they run; also how many tasks wait for their approval.
    tasks: { ...dailyEmailSources.tasks, awaitingApproval: (userId) => approvalSource.countFor(userId) },
    // The redesign: This week and Done this week run on the person's own week start, else their
    // primary company's, else the site's (design call 4).
    weekStartOf: async (userId) => (await companyTime.calendarOf(userId)).weekStart,
    // companies: one email per person, under their primary company's brand and sender name (MC1 Task 16).
    send: (to, content, template, opts) => emailService.sendPrepared(template, to, content, opts),
    emailOptions: documentBrands.email.person,
    isConfigured: () => emailService.isConfigured(),
    companyTimeZone: companyTz,
    appUrl: env.APP_URL,
    // Project pictures are served by this server (/uploads/…), as in the minutes email.
    assetUrl: env.API_BASE_URL,
    logger: logger.job('daily-task-emails'),
    // When the sweep last checked: in the database, so a restart or another server still knows it.
    checks: createPrismaDailyEmailCheckStore(prisma),
    // Notification & Scheduling centre: working days only, "N working days overdue", and the notices
    // held overnight folded into the morning's email (no second email).
    workingDay: async (userId, day) => isWorkingDay(day, (await notifyWiring.contextFor(userId, new Date())).rules.calendar),
    prepareLateDays: async (tasks) => {
      for (const id of new Set(['', ...tasks.map((t) => t.project.company?.id ?? '')])) lateCalendars.set(id, (await notifyPolicy.rules(id || null)).calendar);
    },
    lateDays: (task, dueKey, toKey) => workingDaysLate(dueKey, toKey, lateCalendars.get(task.project.company?.id ?? '') ?? lateCalendars.get('') ?? EVERY_DAY),
    // Held emails due by the end of the morning (not one waiting for a Pause to end) fold in.
    held: {
      take: async (userId, at) => (await notificationHolds.takeEmails(userId, new Date(at.getTime() + HELD_FOLD_AHEAD_MS), at)).map((h) => ({ id: h.id, title: h.title, body: h.body })),
      peek: async (userId, at) => (await notificationHolds.openEmails(userId, new Date(at.getTime() + HELD_FOLD_AHEAD_MS))).map((h) => ({ id: h.id, title: h.title, body: h.body })),
      folded: (ids, at) => notificationHolds.finish(ids, 'FOLDED', at),
      release: (ids) => notificationHolds.release(ids),
    },
  });
  // N7: a run hands its lease back as it ends (lib/job-lock); the lease, under a minute, is the most a dead
  // instance holds the sweep. Overlapping runs are harmless: each email is claimed once (a unique row) and
  // each retry is retaken by one run only.
  const DAILY_EMAIL_LEASE_MS = 55 * 1000;
  const runDailyEmails = () =>
    runExclusive(jobLock, 'daily-task-emails', DAILY_EMAIL_LEASE_MS, () => new Date(), async () => {
      await dailyEmailService.runSweep();
    }).catch(sweepFailed('daily-task-emails', 'daily task email sweep'));
  jobs.every(60 * 1000, runDailyEmails);

  // Notification & Scheduling centre: pushes and emails held by quiet hours or Pause go at the next
  // working morning — each person's pushes as ONE push, their emails folded into that morning's daily
  // email (else ONE email). Every minute, one lease-locked instance; each held item is claimed once.
  const holdRelease = createHoldRelease({
    store: notificationHolds,
    // Arabic version: the held push in its person's language.
    push: pushInLanguage(pushSender, userLang.byId),
    sendBundleEmail: (userId, items) => noticeEmails.sendBundle(userId, items),
    dailyEmailPending: (userId, at) => dailyEmailService.pendingToday(userId, at),
    logger: logger.job('notification-holds'),
  });
  let holdsPrunedAt = 0;
  const runHoldRelease = () =>
    runExclusive(jobLock, 'notification-holds', DAILY_EMAIL_LEASE_MS, () => new Date(), async () => {
      await holdRelease.run();
      if (Date.now() - holdsPrunedAt > 60 * 60 * 1000) {
        holdsPrunedAt = Date.now();
        await notificationHolds.prune(new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)).catch(() => {});
      }
    }).catch(sweepFailed('notification-holds', 'held notices'));
  jobs.every(60 * 1000, runHoldRelease);

  // ── Calendar scheduling: personal reminders on tasks ───────────────────────
  // Every minute one lease-locked instance sends the reminders whose time has come, through the
  // notification service (each person's channels, quiet hours and Pause) — each claimed once in
  // reminder_logs, so overlapping runs and several servers never send one twice.
  const calendarStore = createPrismaCalendarStore(prisma);
  /** A date-only start or due counts from the start of the site's working day (System Settings → working hours). */
  const calendarClock = async () => ({ timeZone: companyTz, dayStart: (await settingsService.workingHours().catch(() => null))?.start ?? '08:00' });
  const personalReminders = createReminderSweep({
    store: createPrismaReminderSweepStore(prisma),
    keys: createPrismaReminderClaims(prisma),
    notify: (n) => notificationService.notify(n),
    canView: async (userId, taskId) => {
      const roles = await roleNamesOf(userId); // [] for someone deactivated or deleted
      return roles.length > 0 && projectAccess.canViewTask(userId, roles, taskId);
    },
    names: resolveUserNames,
    clock: calendarClock,
    logger: logger.job('personal-reminders'),
  });
  const PERSONAL_REMINDER_LEASE_MS = 55 * 1000;
  const runPersonalReminders = () =>
    runExclusive(jobLock, 'personal-reminders', PERSONAL_REMINDER_LEASE_MS, () => new Date(), async () => {
      await personalReminders.run();
    }).catch(sweepFailed('personal-reminders', 'personal reminder sweep'));
  jobs.every(60 * 1000, runPersonalReminders);

  // ── The Management page, and its weekly summary email ──────────────────────
  // Admins see every project; the people who run a project see the projects they run. The summary
  // goes on the first working morning of the company week, at each person's daily-email time, to
  // everyone who can see the page (their own projects only), once a week — the same lease-locked,
  // every-minute sweep and retries as the daily task emails, with a company-wide switch.
  const managementService = createManagementFromPrisma(prisma, { settings: managementSettings, timeZone: companyTz, projectCalendars: (ids) => notifyWiring.projectCalendars(ids) }); // companies: the reader's week
  // 1.23.5 Project overview & health: the cards, the project page's Overview and its Next actions — the
  // Management page's one rule, kept per project for 60 s and read again after any change there (below).
  // 1.23.3 checklist items join Next actions: the person's own items of the project, from the Dashboard's
  // checklist source scoped to that project (design call 4).
  const healthPeople = createPrismaHealthSource(prisma);
  projectHealth = createProjectHealthService({
    health: (ids) => managementService.healthFor(ids),
    people: (ids) => healthPeople.people(ids),
    doneColumns: (projectId) =>
      prisma.kanbanColumn.findMany({ where: { projectId, category: 'DONE' }, select: { id: true, enabled: true }, orderBy: [{ position: 'asc' }, { id: 'asc' }] }),
    checklistItems: projectChecklistItems((projectId) =>
      createChecklistPrioritySource({ prisma, mine: (u, p) => checklistQueries.mine(u, p), ownProjectIds: async () => [projectId] }),
    ),
    timeZone: companyTz,
  });
  // ── Project KPIs and User KPIs ─────────────────────────────────────────────
  // Counted from tasks and their history with each project's company working days (Notification &
  // Scheduling); weeks follow the site's week start. Hourly, on one instance: the launch rebuild of the
  // past six months (once), the nightly recompute of the last two closed months (from 01:00), and the
  // monthly "enter your KPI values" notice on the first working morning (through the notification service).
  const kpis = createKpisFromPrisma(prisma, {
    timeZone: companyTz,
    projectAccess,
    projectAuthz,
    rules: async (companyId) => {
      const r = await notifyPolicy.rules(companyId);
      return { calendar: r.calendar, hours: r.hours };
    },
    weekStart: () => settingsService.companyWeekStart(),
    myProjectsOnly: (viewer) => companyAccess.myProjectsOnly(viewer),
    // Release B: Workload's planned hours are the Calendar's work blocks (the blocks the calendar shows).
    planned: createCalendarPlannedHours(prisma),
    notify: (n) => notificationService.notify(n),
    logger: logger.job('kpi-snapshots'),
  });
  let kpisRunning = false;
  const runKpis = async () => {
    if (kpisRunning) return; // a long launch rebuild is still going: never two at once here
    kpisRunning = true;
    try {
      await runExclusive(jobLock, 'kpi-snapshots', 2 * 60 * 60 * 1000, () => new Date(), async () => {
        await kpis.job.run().catch((err) => {
          sweepFailed('kpi-snapshots', 'KPI snapshots')(err);
        });
        const sent = await kpis.reminder.run();
        if (sent) logger.job('kpi-snapshots').info('KPIs: monthly value reminders sent', { sent });
      }).catch(sweepFailed('kpi-snapshots', 'KPI values reminder'));
    } finally {
      kpisRunning = false;
    }
  };
  jobs.every(60 * 60 * 1000, runKpis, { firstAfterMs: 3 * 60 * 1000 });

  // ── Training Center (owner, 11 Nov 2026) ──────────────────────────────────
  // Courses, My training and the Client portal's Help & training; files in a private folder beside the
  // uploads (never /uploads); reminders through Notification & Scheduling (each company's working days and
  // escalation numbers); certificates under the learner's company brand with a public check at
  // <APP_URL>/verify/<code>. The starter courses are loaded once (one instance, at boot); the reminders run
  // hourly and the membership-following sync every 15 minutes, each on one instance at a time.
  const training = createTrainingFromPrisma(prisma, {
    files: createTrainingFileStore(trainingFilesDirFor(env, process.cwd())),
    timeZone: companyTz,
    appUrl: env.APP_URL,
    tourAuto: env.TRAINING_TOUR_AUTO !== 'off',
    notify: (n, opts) => notificationService.notify(n, opts),
    // Learning Hub tracking (28 Dec 2026): a reminder sent by hand, in the reader's language and company brand.
    courseReminderEmail: {
      ready: () => emailService.isConfigured(),
      send: async (to, p) => {
        if (!to.email || to.email.endsWith('.invalid')) return 'none';
        return emailService.sendCourseReminder(to.email, { ...p, link: `${env.APP_URL.replace(/\/$/, '')}${p.link}` }, await documentBrands.email.person(to.userId).catch(() => undefined));
      },
    },
    rules: async (companyId) => {
      const r = await notifyPolicy.rules(companyId);
      return { calendar: r.calendar, step1Days: r.policy.escalation.step1Days, step2Days: r.policy.escalation.step2Days };
    },
    shrinkImage: (content, mimeType) => imageShrinker.shrink(content, mimeType),
    printable: (raw) => imageShrinker.toPrintable(raw),
    companyOfPerson: async (userId) => (await companyBranding.forPerson(userId)).companyId,
    pdfBrand: async (companyId) => companyBranding.pdf(await companyBranding.forCompany(companyId)),
    // 1.23.35: the on-screen certificate names the company the PDF prints, with its logo's address.
    screenBrand: async (companyId) => certificateScreenBrand(await companyBranding.forCompany(companyId)),
    audit: (e) => auditService.record({ userId: e.userId, ip: e.ip, module: 'training', action: e.action, entityId: e.entityId, oldValue: e.oldValue ?? null, newValue: e.newValue ?? null }).then(() => {}),
    logger: logger.job('training'),
  });
  const runTrainingStarter = () =>
    runExclusive(jobLock, 'training-starter', SWEEP_LEASE_MS, () => new Date(), async () => {
      const r = await training.starter.run();
      if (r.loaded) logger.job('training').info('Learning Hub: starter courses loaded', { loaded: r.loaded, skipped: r.skipped });
    }).catch(sweepFailed('training-starter', 'training starter courses'));
  // At boot, then every 6 hours (a no-op once loaded; tries again when a course could not load).
  jobs.every(6 * 60 * 60 * 1000, runTrainingStarter, { firstAfterMs: 20 * 1000 });
  // 1.23.25: the old Tasks and Meetings how-to slide PDFs (made from videos showing sample data that is no
  // longer used) leave a site that has them — once, at boot; then a no-op that tries again if it failed.
  const runTrainingStarterPdfs = () =>
    runExclusive(jobLock, 'training-starter-pdfs', SWEEP_LEASE_MS, () => new Date(), async () => {
      await training.starterPdfs.run();
    }).catch(sweepFailed('training-starter-pdfs', 'removing the old starter how-to PDFs'));
  jobs.every(6 * 60 * 60 * 1000, runTrainingStarterPdfs, { firstAfterMs: 15 * 1000 });
  const runTrainingReminders = () =>
    runExclusive(jobLock, 'training-reminders', SWEEP_LEASE_MS, () => new Date(), async () => {
      const r = await training.sweeps.reminders.run();
      if (r.sent) logger.job('training').info('Learning Hub: reminders sent', { sent: r.sent });
    }).catch(sweepFailed('training-reminders', 'training reminders'));
  jobs.every(60 * 60 * 1000, runTrainingReminders, { firstAfterMs: 4 * 60 * 1000 });
  // Learning Hub tracking: reminders a restart left waiting go out (usually nothing to do).
  const runCourseReminders = () =>
    runExclusive(jobLock, 'training-course-reminders', SWEEP_LEASE_MS, () => new Date(), async () => {
      await training.courseReminders.resume();
    }).catch(sweepFailed('training-course-reminders', 'course reminders'));
  jobs.every(5 * 60 * 1000, runCourseReminders, { firstAfterMs: 45 * 1000 });
  const runTrainingMembership = () =>
    runExclusive(jobLock, 'training-membership', SWEEP_LEASE_MS, () => new Date(), async () => {
      await training.sweeps.membership.run();
    }).catch(sweepFailed('training-membership', 'training membership sync'));
  jobs.every(15 * 60 * 1000, runTrainingMembership, { firstAfterMs: 2 * 60 * 1000 });

  // ── Employee Appreciation (1.24.0, owner 18 Nov 2026) ─────────────────────
  // A day in the company time zone; statuses come from the clock. Every minute, on one instance: the bell
  // notice when an appreciation's day starts, and the audit entry when one ends unaccepted. The six built-in
  // templates are added once at boot. APPRECIATION_CLOCK_OFFSET_MS moves this module's clock on a TEST server
  // only (the e2e crosses midnight with it); it is ignored in production.
  const appreciationClockOffset = env.NODE_ENV !== 'production' ? Number(process.env.APPRECIATION_CLOCK_OFFSET_MS ?? 0) || 0 : 0;
  const appreciations = createAppreciationService({
    prisma,
    timeZone: companyTz,
    ...(appreciationClockOffset ? { now: () => new Date(Date.now() + appreciationClockOffset) } : {}),
    notify: (n) => notificationService.notify(n),
    audit: (e) => auditService.record({ userId: e.userId, ip: e.ip ?? null, module: 'appreciations', action: e.action, entityId: e.entityId, oldValue: e.oldValue ?? null, newValue: e.newValue ?? null }).then(() => {}),
    brand: async (companyId) => {
      const b = await companyBranding.forCompany(companyId);
      return { name: b.ownName ?? b.name, logoUrl: b.logoUrl };
    },
  });
  const runAppreciations = () =>
    runExclusive(jobLock, 'appreciations', SWEEP_LEASE_MS, () => new Date(), async () => {
      await appreciations.sweep();
    }).catch(sweepFailed('appreciations', 'appreciation sweep'));
  jobs.every(60 * 1000, runAppreciations, { firstAfterMs: 30 * 1000 });
  void runExclusive(jobLock, 'appreciation-templates', SWEEP_LEASE_MS, () => new Date(), async () => {
    await appreciations.ensureBuiltIns();
  }).catch(sweepFailed('appreciation-templates', 'appreciation built-in templates'));

  const weeklySummaryService = createWeeklySummaryFromPrisma(prisma, {
    management: managementService,
    settings: managementSettings,
    // companies: one summary per person, a section per company, under their primary company's brand (MC1 Task 16).
    send: (to, content, template, opts) => emailService.sendPrepared(template, to, content, opts),
    emailOptions: documentBrands.email.person,
    isConfigured: () => emailService.isConfigured(),
    companyTimeZone: companyTz,
    appUrl: env.APP_URL,
    logger: logger.job('weekly-management-summary'),
    // companies: each person's summary goes on their primary company's first working day.
    // Notification & Scheduling centre: the first WORKING day (holidays skipped).
    calendarOf: async (userId) => ({ ...(await companyTime.calendarOf(userId)), holidays: [...(await notifyWiring.contextFor(userId, new Date())).rules.calendar.holidays] }),
    calendars: async () =>
      Promise.all([null, ...(await prisma.company.findMany({ where: { status: 'ACTIVE' }, select: { id: true } })).map((c) => c.id)].map(async (id) => {
        const r = await notifyPolicy.rules(id);
        return { weekStart: r.weekStart, workingDays: [...r.calendar.workingDays], holidays: [...r.calendar.holidays] };
      })),
  });
  const runWeeklySummary = () =>
    runExclusive(jobLock, 'weekly-management-summary', DAILY_EMAIL_LEASE_MS, () => new Date(), async () => {
      await weeklySummaryService.runSweep();
    }).catch(sweepFailed('weekly-management-summary', 'weekly management summary sweep'));
  jobs.every(60 * 1000, runWeeklySummary);

  const otpService = createOtpService({
    users: createPrismaOtpUserLookup(prisma),
    otps: createPrismaOtpStore(prisma),
    mailer: emailService,
    ttlSeconds: env.OTP_TTL_SECONDS,
    otpLength: env.OTP_LENGTH,
    maxAttempts: 3,
    logger,
    emailOptions: documentBrands.email.person, // companies: the person's primary company
  });

  // Onboarding: the sign-in challenge's codes are keyed with a secret of their own, derived from the
  // server's (SECRETS_ENCRYPTION_KEY, else the JWT secret) — never a code itself.
  const signInCodeKey = Buffer.from(hkdfSync('sha256', env.SECRETS_ENCRYPTION_KEY || env.JWT_ACCESS_SECRET, 'mico360-sign-in-codes', 'sign-in-codes', 32)).toString('hex');
  // More SMS (owner, 12 Dec 2026): the two-step code by SMS for those who chose it, while SMS can take it (else email).
  const smsSignIn = createSmsSignIn({
    langOf: userLang.byId,
    isOn: () => smsConfig.isOn(),
    kinds: () => smsConfig.kinds(),
    // Any switched-on gateway that may send is online (owner rule: otherwise the SMS choice is hidden).
    anyPhoneOnline: () => smsHealth.anyOnline(),
    person: async (userId) => {
      const u = await prisma.user.findFirst({ where: { id: userId, deletedAt: null }, select: { smsPhone: true, signInCodeBy: true } });
      return u ? { phone: u.smsPhone, codeBy: u.signInCodeBy === 'SMS' || u.signInCodeBy === 'WHATSAPP' ? u.signInCodeBy : 'EMAIL' } : null;
    },
    saveChoice: async (userId, by) => void (await prisma.user.update({ where: { id: userId }, data: { signInCodeBy: by } })),
    send: (userId, phone, text) => smsService.sendSignInCode(userId, phone, text),
    // WhatsApp (15 Dec 2026): codes by WhatsApp while it is on, its sign-in kind is on and the template is named.
    whatsapp: { available: async () => (await whatsappConfig.templateFor('signIn')) !== null, send: (userId, phone, code) => smsService.sendSignInCodeWhatsApp(userId, phone, code) },
    logger: logger.job('sms-sweep'),
  });
  const signInChallenges = createSignInChallenges({
    store: createPrismaSignInChallengeStore(prisma),
    sms: smsSignIn,
    mailer: emailService,
    key: signInCodeKey,
    logger,
    emailOptions: documentBrands.email.person, // companies: the person's primary company
  });
  // 1.24 two-step sign-in for administrators (and company Managers since 12 Dec 2026): the trusted-browser cookie is signed with a key of its own,
  // derived from the server's secret. ADMIN_TWO_STEP=off is the break-glass switch (warned about below).
  const trustedBrowserKey = Buffer.from(hkdfSync('sha256', env.SECRETS_ENCRYPTION_KEY || env.JWT_ACCESS_SECRET, 'mico360-trusted-browser', 'trusted-browser', 32)).toString('hex');
  const twoStep = createTwoStep({
    switchedOn: env.ADMIN_TWO_STEP === 'on',
    mailConfigured: () => emailService.isConfigured(),
    store: createPrismaTrustedBrowserStore(prisma),
    key: trustedBrowserKey,
    logger,
    // "New trusted browser for your account: Chrome on Windows, 14 Nov 10:12" in the company's time,
    // under the person's company brand.
    notifyTrusted: async (user, info) =>
      emailService.sendTrustedBrowser(user.email, { browser: info.browser, when: noticeTime(info.at, companyTz) }, await documentBrands.email.person(user.id).catch(() => undefined)),
  });
  // 1.24: while it is off (the switch, or no mail provider at all) the Error log says so once each start,
  // with an audit row; administrators also see a red banner on every page.
  void jobs.ready
    .then(async () => {
      const state = twoStep.state();
      if (jobs.stopping || state.on) return;
      const words =
        state.reason === 'switched-off'
          ? 'Two-step sign-in for admins and Managers is switched off on the server (ADMIN_TWO_STEP=off): they sign in with their password alone. Remove the setting to switch it back on.'
          : 'Two-step sign-in for admins and Managers is off: email isn’t set up on the server, so no sign-in code can be sent. They sign in with their password alone until email works.';
      logger.job('two-step sign-in').error(words);
      await auditService.record({ userId: null, ip: null, module: 'auth', action: 'auth.two_step.switched_off', entityId: null, newValue: { reason: state.reason } });
    })
    .catch(() => {
      // A warning that can't be written never stops the server.
    });
  // 1.23.6: the "Choose your own password" step after a temporary password: its tickets are signed with
  // a key of their own, derived from the server's secret.
  const firstPasswordKey = Buffer.from(hkdfSync('sha256', env.SECRETS_ENCRYPTION_KEY || env.JWT_ACCESS_SECRET, 'mico360-first-password', 'first-password', 32)).toString('hex');
  const firstPassword = createFirstPassword({ repo: createPrismaFirstPasswordRepo(prisma), key: firstPasswordKey, hashPassword, verifyPassword });
  const emailVerification = createEmailVerification({
    repo: createPrismaVerificationRepo(prisma),
    mailConfigured: () => emailService.isConfigured(),
    audit: auditService,
  });
  onboardingEvents = createOnboardingEvents({
    langOf: userLang.byId,
    verification: emailVerification,
    activate: async (userId) => {
      await prisma.user.updateMany({ where: { id: userId, activatedAt: null }, data: { activatedAt: new Date() } });
    },
    // A code sent to the old address must not count: the open sign-in challenges and the emailed-code
    // sign-in's unused codes end with the change.
    endChallenges: (userId) => endEveryCode(prisma, userId),
    audit: auditService,
    mailer: emailService,
    firstNameOf: async (userId) => {
      const u = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, username: true } });
      return u?.firstName.trim() || u?.username || '';
    },
    emailOptions: documentBrands.email.person,
    logger,
  });
  const boundEvents = onboardingEvents;
  // Live account state (token version, status, current roles) for the HTTP guard and sockets:
  // a suspended, deleted or demoted user loses access at once, not when their token expires.
  const userStateLookup = createPrismaUserStateLookup(prisma);
  // Review fix N1 (13 Nov 2026): ONE sign-in check for every route (buildApp below takes it), so the
  // session ending below can make it forget an account's cached state at once.
  const managerViewLookup = createPrismaManagerViewLookup(prisma);
  // 1.28 Your devices: a sign-in ended from the devices list is refused at once (its access tokens carry
  // it as sid), its live connections close (bound to the realtime server below), and it is audit-logged.
  const deviceStore = createPrismaDeviceStore(prisma);
  let onDeviceSessionsEnded: (userId: string, familyIds: string[]) => void = () => {};
  const authGuard = createAuthGuard(tokenService, { userState: userStateLookup, managerView: managerViewLookup, sessionEnded: (sid) => deviceStore.isEnded(sid) });
  // Security review (Dec 2026): ending every sign-in (or the session version) turns off the calendar feed link.
  const calendarFeedStore = createPrismaCalendarFeedStore(prisma);
  const endCalendarFeed = (userId: string) => calendarFeedStore.remove(userId);
  const deviceService = createDeviceService({
    store: deviceStore,
    audit: auditService,
    endCalendarFeed,
    onEnded: (userId, familyIds) => {
      for (const sid of familyIds) authGuard.forgetSession(sid);
      onDeviceSessionsEnded(userId, familyIds);
    },
  });
  // Ended sign-ins only matter while their last access token could still be used (15 minutes): kept a day.
  jobs.every(60 * 60 * 1000, () => deviceStore.pruneEnded(new Date(Date.now() - 24 * 60 * 60 * 1000)).then(() => undefined).catch(sweepFailed('ended-sessions', 'ended sign-ins clean-up')), { name: 'ended-sessions' });
  forgetAccountState = (userId) => authGuard.forgetUser(userId);
  // A password change, an administrator's reset, a deactivation, a deletion or a role change ends every
  // sign-in — the ones half-way through the emailed-code step and unused emailed login codes too (review
  // fix #33) — and the sign-in check reads the account again on its next request (N1).
  const revokeAllSessions = createSessionRevoker({
    revokeTokens: (userId) => tokenService.revokeAllForUser(userId),
    endCodes: (userId) => endEveryCode(prisma, userId),
    forgetAccountState: (userId) => authGuard.forgetUser(userId),
    endCalendarFeed,
    onError: (err, what, userId) => logger.warn(`could not finish ${what}`, { userId, error: err instanceof Error ? err.message : String(err) }),
  });
  revokeSessions = revokeAllSessions;
  // Invitations past their 7 days: ended and audited once each, every hour.
  const invitationSweep = createInvitationSweep({ store: createPrismaExpiredInvitationStore(prisma), audit: auditService });
  jobs.every(60 * 60 * 1000, () => invitationSweep.run().catch(sweepFailed('invitation-expiry', 'invitation expiry sweep')), { name: 'invitation-expiry' });

  const passwordResetService = createPasswordResetService({
    store: createPrismaPasswordResetStore(prisma),
    users: createPrismaResetUserRepo(prisma),
    mailer: emailService,
    ttlSeconds: env.PASSWORD_RESET_TTL_SECONDS,
    appUrl: env.APP_URL,
    hashPassword,
    revokeSessions: revokeAllSessions,
    onSessionsRevoked: (userId) => onSessionsRevoked(userId),
    forgetDevices: (userId) => forgetPushDevices(userId),
    logger,
    emailOptions: documentBrands.email.person, // companies: the person's primary company
    // Onboarding: a used link confirms the address (an invitation makes the account theirs); the link
    // page names the person's company.
    onLinkUsed: (userId, purpose) => boundEvents.linkUsed(userId, purpose),
    companyName: async (userId) => (await documentBrands.email.person(userId).catch(() => undefined))?.brand?.companyName ?? null,
  });

  // Realtime broadcasters are wired after the HTTP server exists (below).
  let broadcast: (projectId: string, event: string, payload: unknown) => void = () => {};
  let broadcastToUser: (userId: string, event: string, payload: unknown) => void = () => {};
  let broadcastToAudience: (audience: { projectId?: string | null; userIds?: string[] }, event: string, payload: unknown) => void = () => {};
  let broadcastPersonal: (audience: { projectId?: string | null; userIds?: string[] }, event: string, build: (viewer: FileViewer) => unknown) => void = () => {};

  // Duplicate Task: a copy is made as any new task in the chosen project (the same pipeline as POST /tasks:
  // its scope, tags, contacts and assignee rules), then gets the original's watchers who can see that
  // project, its files through the upload checks (when ticked), and a history line on both tasks.
  const duplicateSource = createPrismaTaskDuplicateSource(prisma);
  const taskDuplicateService = createTaskDuplicateService({
    ...duplicateSource,
    canViewTask: (actor, taskId) => projectAccess.canViewTask(actor.id, actor.roles, taskId),
    readFile: async (storageKey) => (attachmentStorage.read ? attachmentStorage.read(storageKey).catch(() => null) : null),
    uploadFile: (taskId, uploadedById, file) => attachmentService.upload(taskId, uploadedById, file),
    recordActivity: recordTaskActivity,
    maySetSuperUrgent: superUrgentRule.maySet,
    pipeline: {
      taskService,
      scopeOf: (actor) => projectAccess.accessibleProjectIds(actor.id, actor.roles),
      assigneeService,
      projectOwnerOf: async (projectId) => (await projectService.getProject(projectId)).ownerId,
      broadcast: (projectId, event, payload) => broadcast(projectId, event, payload),
      // 1.24: a copy's guests and categories go through the same checks as a new task's.
      guestService,
      categoryService,
      // Review fix #15: a step after the copy was saved that failed is logged (the copy stands).
      onError: (err, what, taskId) => logger.error(`duplicating a task: ${what} failed`, { err, taskId }),
    },
    timeZone: companyTz,
    onError: (err, what) => logger.error(`duplicating a task: ${what} failed`, { err }),
  });

  // Send reminder (owner, 20 Dec 2026): someone on a task reminds its assignees now, by email and/or SMS — the bell
  // too, one activity line, the SMS in the SMS log as "Task reminder". The site's email and SMS setup decide what can go.
  const remindFacts = createPrismaRemindFacts(prisma);
  const taskRemindService = createTaskRemindService({
    task: remindFacts.task,
    people: remindFacts.people,
    recentlySent: remindFacts.recentlySent,
    canView: (v, taskId) => projectAccess.canViewTask(v.id, v.roles, taskId),
    runsProject: (v, projectId) => projectAuthz.canManageProject(v.id, v.roles, projectId),
    email: {
      isConfigured: () => emailService.isConfigured(),
      send: async (to, params, taskId) => emailService.sendTaskReminder(to, params, await documentBrands.email.task(taskId).catch(() => undefined)),
    },
    sms: {
      isOn: () => smsConfig.isOn(),
      allowedCountries: () => smsConfig.allowedCountries(),
      send: (input) => smsService.sendReminderNow(input),
    },
    langOf: (userId) => userLang.byId(userId),
    timeZone: async () => companyTz,
    notify: (n) => notificationService.notify(n),
    recordActivity: recordTaskActivity,
    appUrl: env.APP_URL,
    logger: { warn: (msg, meta) => logger.warn(msg, meta) },
  });

  // Bulk task changes (bulk lane): one change to up to 500 tasks, each through its single-task service (so
  // each keeps its rules and history lines), a dry run for the confirmation, a short Undo, one combined
  // notice per person, one live update per project, one audit line.
  const bulkPreferences = createPrismaPreferenceStore(prisma);
  const taskBulkService = createTaskBulkService(
    createBulkPorts({
      prisma,
      timeZone: companyTz,
      taskService,
      assigneeService,
      categoryService,
      guestService,
      taskMoveService,
      taskDuplicateService,
      taskArchiveService,
      binService,
      canViewProject: (userId, roles, projectId) => projectAccess.canViewProject(userId, roles, projectId),
      accessibleProjectIds: (userId, roles) => projectAccess.accessibleProjectIds(userId, roles),
      canManageProject: (userId, roles, projectId) => projectAuthz.canManageProject(userId, roles, projectId),
      isProjectArchived: (projectId) => binArchive.isArchived(projectId),
      notify: (n) => notificationService.notify(n),
      isMuted: async (userId, type) => isMuted(await bulkPreferences.get(userId), type),
      audit: (entry) => auditService.record(entry),
      broadcast: (projectId, event, payload) => broadcast(projectId, event, payload),
      // As the move route (task-move-routes announce): people put on a team, a task off a client page.
      afterMove: async (actorId, move) => {
        if (move.clientHidden) {
          await auditService.record({ userId: actorId, ip: null, module: 'client-view', action: 'client-view.task.hidden', entityId: move.task.id, newValue: { projectId: move.from.projectId, reason: 'moved', toProjectId: move.to.projectId } });
        }
        if (move.addedToTeam.length) {
          await auditService.record({ userId: actorId, ip: null, module: 'members', action: 'member.add', entityId: move.to.projectId, newValue: { userIds: move.addedToTeam.map((p) => p.id), taskId: move.task.id, reason: `task moved from ${move.from.name}` } });
        }
      },
      taskChanged: (taskId) => taskSearchIndex.taskChanged(taskId),
      onError: (err, what) => logger.error(`bulk task change: ${what} failed`, { err }),
    }),
  );

  logger.info('Release', { version: release.build.version, builtAt: release.build.builtAt, commit: release.build.commit, source: release.source });

  // The hosted Android app lives in a folder deploys keep (made here, so it is there to upload into).
  const downloadsDir = downloadsDirFor(env, process.cwd());
  try {
    mkdirSync(downloadsDir, { recursive: true });
  } catch (err) {
    logger.warn('Could not create the downloads folder', { downloadsDir, error: err instanceof Error ? err.message : String(err) });
  }

  // Welcome emails from User Management: a "Set your password" link (single use, 7 days) with the
  // username, the site and the apps it offers. Sent only when an administrator asks, never by itself.
  const webRootDir = env.WEB_ROOT ? resolvePath(process.cwd(), env.WEB_ROOT) : null;
  const welcomeService = createWelcomeService({
    langOf: userLang.byId,
    users: userMgmtRepository,
    tokens: createPrismaWelcomeTokenStore(prisma),
    mailer: emailService,
    appUrl: env.APP_URL,
    downloads: () => emailDownloadLinks({ appUrl: env.APP_URL, androidAppUrl: env.ANDROID_APP_URL, webRoot: webRootDir, downloadsDir }),
    logger,
    emailOptions: documentBrands.email.person, // companies: the person's primary company
    // 1.23.6: System Settings → Accounts, "Invitation links last" (7 days unless changed).
    defaultDays: () => settingsService.invitationDays(),
    // 1.23.6: one way in — an unused temporary password stops before an invitation goes.
    endTemporaryPassword: (userId) => userService.endTemporaryPassword(userId),
  });

  // ── Nightly backups (docs/BACKUPS.md) ──────────────────────────────────────
  // The whole database and the uploaded files, every night from 02:00 company time, into BACKUP_DIR
  // (and the owner's Google Drive when connected); 7 nightly + 4 weekly copies are kept. Checked every
  // 10 minutes on one lease-locked instance; a server that was off at 02:00 catches up the same day.
  // The first check waits two minutes, so a backup never competes with the server starting up.
  const backups = createBackupsFromPrisma(prisma, {
    env,
    cwd: process.cwd(),
    appVersion: release.build.version,
    timeZone: companyTz,
    weekStart: () => settingsService.companyWeekStart(),
    // An active administrator with Manager View off (a download link made just before turning it on doesn't
    // work while it is on — review M3).
    isActiveAdmin: async (userId) => {
      const state = await userStateLookup(userId);
      return Boolean(state?.active && isEffectiveAdmin(state));
    },
    // Failures go to every active administrator by email (when email is set up); success is quiet.
    alertAdmins: async ({ title, message, good }) => {
      // More SMS: an SMS too (System alerts on; once a day) — for trouble only, never for "a backup was made".
      if (!good) {
        smsSystem.raise({ key: `backup:${new Date().toISOString().slice(0, 10)}`, what: SYSTEM_WORDS.backupFailed, path: '/admin/backups' });
        smsKick();
      }
      const { users, adminIds } = await sweepAudience();
      // 23 Dec 2026: a bell notice too (a failed backup is always told; a good one when the setting is on).
      for (const userId of adminIds) await notificationService.notify({ userId, type: 'BACKUP', title, body: message, entityType: 'backups', entityId: null }).catch((err) => logger.warn('backup notice failed', { err, userId }));
      if (!emailService.isConfigured()) return;
      for (const u of users) {
        if (!adminIds.includes(u.id) || !u.email) continue;
        await emailService
          .sendAlert(u.email, { title, message, tone: good ? 'success' : 'danger', actionLabel: 'Open Backups', actionLink: `${env.APP_URL.replace(/\/+$/, '')}/admin/backups` })
          .catch((err) => logger.warn('backup alert email failed', { err, to: u.email }));
      }
    },
    logger: logger.job('backups'),
    // One-click Restore: the site and the background jobs pause while the data is replaced.
    maintenance,
    jobs,
    // A restore started, worked, was refused, was undone or is stuck: every active administrator gets a bell
    // notice and an email, and the audit log an entry (after a restore: in the data that is in place then).
    announceRestore: async (notice, entry) => {
      const { title, message, tone } = restoreNoticeWords(notice, entry, companyTz);
      const { users, adminIds } = await sweepAudience();
      for (const userId of adminIds) await notificationService.notify({ userId, type: 'BACKUP_RESTORE', title, body: message, entityType: 'backups', entityId: null });
      // The person may not be in the data that is in place now (an account made after the copy).
      const by = await prisma.user.findUnique({ where: { id: entry.byId }, select: { id: true } });
      await auditService.record({ module: 'backups', entityId: entry.copyId, userId: by?.id ?? null, ip: null, action: restoreAction(entry.scope, notice), oldValue: null, newValue: { restoreId: entry.id, by: entry.byName, copy: entry.copyFileName, copyMadeAt: entry.copyCreatedAt, state: entry.state, reason: entry.error, safetyBackup: entry.safety?.fileName ?? null, ...(entry.files ? { chosen: entry.files.chosen, added: entry.files.added, replaced: entry.files.replaced, same: entry.files.same } : {}) } });
      if (!emailService.isConfigured()) return;
      for (const u of users) {
        if (!adminIds.includes(u.id) || !u.email) continue;
        await emailService
          .sendAlert(u.email, { title, message, tone, actionLabel: 'Open Backups', actionLink: `${env.APP_URL.replace(/\/+$/, '')}/admin/backups` })
          .catch((err) => logger.warn('restore email failed', { err, to: u.email }));
      }
    },
  });
  // After a restore (or its undoing) nothing remembered about people and sign-ins still holds.
  maintenance.onResume(() => authGuard.forgetEveryone());
  logger.info('Backups', { folder: backups.backupDir, nightly: env.BACKUP_NIGHTLY, encrypted: Boolean(env.BACKUP_ENCRYPTION_KEY), googleDrive: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET) });
  const runNightlyBackup = () =>
    runExclusive(jobLock, 'nightly-backup', 9 * 60 * 1000, () => new Date(), async () => {
      if (backups.restore.active()) return; // never beside a restore
      await backups.service.runNightlyIfDue();
      // The files a restore moved aside are removed 7 days after it; a notice left untold is told now.
      await backups.restore.sweepAside();
      await backups.restore.flushNotices();
    }).catch(sweepFailed('nightly-backup', 'nightly backup sweep'));
  jobs.every(10 * 60 * 1000, runNightlyBackup, { firstAfterMs: 2 * 60 * 1000 });

  // ── System Usage & Storage (23 Dec 2026, Plans/system-usage/design.md) ─────
  // Administrators only: what the site uses (files, database, backups, the application) against the hosting plan's
  // size they typed. Every 6 hours on one instance today's row is written (the growth chart) and, when 80% or 90% of
  // the plan was crossed since the last warning, every administrator gets one bell notice and one email.
  const systemUsage = createUsageFromPrisma(prisma, {
    env,
    cwd: process.cwd(),
    timeZone: companyTz,
    alertAdmins: async ({ level, usedBytes, planBytes }) => {
      const title = USAGE_WORDS.title(level);
      const message = USAGE_WORDS.body(usageGb(usedBytes), usageGb(planBytes));
      const { users, adminIds } = await sweepAudience();
      for (const userId of adminIds) await notificationService.notify({ userId, type: 'STORAGE_SPACE', title, body: message, entityType: 'system-usage', entityId: null });
      if (!emailService.isConfigured()) return;
      for (const u of users) {
        if (!adminIds.includes(u.id) || !u.email) continue;
        await emailService
          .sendAlert(u.email, { title, message, tone: level === 90 ? 'danger' : 'warning', actionLabel: 'Open System Usage', actionLink: `${env.APP_URL.replace(/\/+$/, '')}/admin/system-usage` })
          .catch((err) => logger.warn('hosting space email failed', { err, to: u.email }));
      }
    },
  });
  const runUsageCount = () =>
    runExclusive(jobLock, 'system-usage', 9 * 60 * 1000, () => new Date(), async () => {
      await systemUsage.service.recordDay();
    }).catch(sweepFailed('system-usage', 'system usage count'));
  // Off the live site a test may ask for a faster count (SYSTEM_USAGE_SWEEP_MS).
  const usageSweepMs = env.NODE_ENV !== 'production' ? Number(process.env.SYSTEM_USAGE_SWEEP_MS ?? 0) || 0 : 0;
  jobs.every(usageSweepMs || 6 * 60 * 60 * 1000, runUsageCount, { firstAfterMs: usageSweepMs || 5 * 60 * 1000 });

  // Client view: a client follows one project on a read-only page — a private link that opens only
  // with a code emailed to them; nothing in it is a staff account or session.
  // 1.23 Search everything: the text inside task files (read in the background; scans and pictures by
  // the OCR model while one is set up), the person's scope from the site's own rules, the engine over
  // both indexes, meaning search (with an embedding model) and the AI panel (one AI request a question).
  const fileTexts = createFileTextService({
    prisma,
    storage: { read: (key) => (attachmentStorage.read ? attachmentStorage.read(key) : Promise.reject(new Error('no storage reader'))) },
    index: searchIndex,
    ocr: {
      ready: () => aiFeatureService.ocrReady(),
      read: (images) => aiFeatureService.readPictures(images),
      // MICO360 AI (b4): the whole document, falling back to the pictures; scans no picture could carry are read again.
      readDocument: (doc, opts) => aiFeatureService.readDocument(doc, opts),
      wholeDocuments: () => aiFeatureService.readsWholeDocuments(),
    },
    logger,
  });
  const searchScope = createSearchScope({
    prisma,
    accessibleProjectIds: (userId, roles, pick) => projectAccess.accessibleProjectIds(userId, roles, pick),
    manageableProjectIds: (userId, roles, projectIds) => projectAuthz.manageableProjectIds(userId, roles, projectIds),
    myProjectsOnly: (viewer) => companyAccess.myProjectsOnly(viewer),
  });
  const searchEngine = createSearchEngine({
    prisma,
    timeZone: companyTz,
    suggest: (word, opts) => searchVocabulary.suggest(word, opts),
    onStale: (kind, id) => void (kind === 'task' ? taskSearchIndex.taskChanged(id) : searchIndex.refresh(kind, [id]).catch((err) => logger.error('search: re-indexing an item failed', { err, kind, id }))),
  });
  const searchSemantic = createSemanticSearch({ prisma, ai: aiFeatureService, logger });

  // 1.23.1 the database self-check (error-log/database-check): once the database answers — never holding
  // the start up — the schema's tables and columns against the database, and each raw-SQL family once in
  // a harmless form. Each problem goes to the Error log (job "database check") with the server's version
  // and settings; System Settings → Error log shows the result.
  const databaseCheck = createDatabaseCheck({
    ...prismaDatabaseReads(prisma),
    probes: databaseProbes({ prisma, taskSearch: taskSearchEngine, searchEngine, searchIndex, timeZone: companyTz, taskMerge: taskMergeService, checklists: checklistStore }),
    // 1.23.2: "pool 10" with the result (the URL itself is never shown or logged).
    poolSize: poolSizeOf(withPoolDefaults(process.env.DATABASE_URL)),
    record: ({ text, err }) => logger.job('database check').error(text, err !== undefined ? { err } : undefined),
  });
  void jobs.ready
    .then(() => (jobs.stopping ? null : databaseCheck.run()))
    .then((r) => {
      if (r) baseLogger.info(r.summary, { problems: r.problems.length });
    })
    .catch(() => {
      // The check never stops the server.
    });

  const aiSearch = createAiSearch({
    ai: aiFeatureService,
    candidates: (query, viewer, scope) => searchEngine.anyWords({ q: '', scope, viewerId: viewer.id, ...query }),
    projects: async (viewer) => (await projectService.listVisibleProjects(viewer)).map((p) => ({ id: p.id, code: p.code, name: p.name })),
    semantic: searchSemantic,
    timeZone: companyTz,
    logger,
  });
  const searchEverything = {
    engine: searchEngine,
    scope: searchScope,
    // Review #22/#10/N3: the top bar's meetings, from the index with the person's access as it is now.
    meetings: createTopBarMeetings({ prisma, engine: searchEngine }),
    // 1.23.6 the built-in reader: the person's projects and people, today and their company's week.
    reader: createReaderContext({ prisma, timeZone: companyTz, weekStart: (viewer, pick) => companyTime.weekStartOfScope(viewer, pick) }),
    ai: {
      // b13: someone is about to search — a cold MICO360 AI chat model is warmed up (never waited for).
      status: async () => {
        aiFeatureService.warmUp();
        return { ready: await aiFeatureService.chatReady().catch(() => false), semantic: await searchSemantic.ready() };
      },
      ask: aiSearch.ask,
    },
    timeZone: companyTz,
  };
  const readStoredProjectImage = async (url: string) =>
    url.startsWith('/uploads/') && attachmentStorage.read ? attachmentStorage.read(url.slice('/uploads/'.length)) : null;

  // Inspection checklists: forms, inspections on a project's team, follow-up tasks, reports.
  const inspectionService = createInspectionService({
    store: createPrismaInspectionStore(prisma),
    // "Done late" is finished after the end of the check's due day in the company time zone.
    timeZone: companyTz,
    ports: createInspectionPorts({
      prisma,
      access: projectAccess,
      authz: projectAuthz,
      // Finishing a check's inspection completes it through the task service's move (the normal status path).
      tasks: taskService,
      // A schedule stopped by deleting its form gets the history line a person stopping it would.
      onTaskUpdated: (before, after, actorId) => onTaskUpdated(before, after, actorId),
      columns: columnService,
      assignees: assigneeService,
      broadcast: (projectId, event, payload) => broadcast(projectId, event, payload),
      userNames: resolveUserNames,
      recordActivity: recordTaskActivity,
      audit: auditService,
      // A signature the picture library can't read is refused; without the library it is kept as checked.
      cleanSignature: async (png) => {
        const out = await imageShrinker.toPrintable(png);
        if (out) return out;
        if (imageShrinker.status() === true) throw new Error('The signature picture could not be read.');
        return null;
      },
      logger,
    }),
  });
  const clientAccessService = createClientAccessService({
    langOfEmail: userLang.byEmail,
    store: createPrismaClientShareStore(prisma),
    source: createPrismaClientViewSource(prisma),
    mailer: {
      isConfigured: () => emailService.isConfigured(),
      sendClientInvitation: (email, params, opts) => emailService.sendClientInvitation(email, params, opts),
      sendClientCode: (email, params, opts) => emailService.sendClientCode(email, params, opts),
    },
    // companies: the project's main company on the client's emails, PDFs and page.
    branding: {
      email: documentBrands.email.project,
      pdf: documentBrands.pdf.project,
      page: async (projectId) => companyBranding.clientPage(await companyBranding.forProject(projectId)),
    },
    userName: async (id) => {
      const u = await prisma.user.findUnique({ where: { id }, select: { firstName: true, lastName: true, username: true } });
      return u ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username : null;
    },
    appUrl: env.APP_URL,
    assetUrl: env.API_BASE_URL,
    timeZone: companyTz,
    audit: auditService,
    projectImage: (url) => readProjectPicture(url, readStoredProjectImage, imageShrinker.toPrintable, fitProjectImage),
    logger,
    // Finished inspection reports marked "Show to client".
    inspections: {
      list: (projectId) => inspectionService.clientInspectionSummaries(projectId, companyTz),
      one: (projectId, id) => inspectionService.clientInspectionOf(projectId, id, companyTz),
    },
  });
  const clientFlags = createPrismaClientFlags(prisma, (taskId) => taskService.getTask(taskId));
  pruneClientAccess = () => clientAccessService.prune();

  // 1.23 Client accounts (administrators) and the Client portal (client accounts only).
  const clientAccounts = createClientAccounts({ prisma, userService, audit: auditService });
  const portal = createPortalService({
    langOf: userLang.byId,
    prisma,
    timeZone: companyTz,
    moveTask: (taskId, columnId, actorId) => taskService.moveTask(taskId, columnId, undefined, actorId),
    getTask: (taskId) => taskService.getTask(taskId),
    // A client's comment or sign-off reaches the task's assignees, watchers and whoever runs its project,
    // each only while they can open the task.
    teamOf: async (taskId, actorId) => {
      const t = await prisma.task.findUnique({ where: { id: taskId }, select: { projectId: true, assignees: { select: { userId: true } } } });
      if (!t) return [];
      const [watchers, runners] = await Promise.all([watcherRepo.listWatcherIds(taskId), projectRunnerIds(prisma, [t.projectId])]);
      return visibleTaskRecipients(taskId, [...t.assignees.map((a) => a.userId), ...watchers, ...(runners.get(t.projectId) ?? [])], actorId);
    },
    // Owner, 10 Nov 2026: the team member a client's reply answers hears it while they can open the task.
    visibleTeam: (taskId, userIds, actorId) => visibleTaskRecipients(taskId, userIds, actorId),
    notify: async (n) => {
      for (const userId of n.userIds) await notificationService.notify({ userId, type: n.type, title: n.title, body: n.body, entityType: 'task', entityId: n.taskId });
    },
    recordActivity: recordTaskActivity,
    broadcast: (projectId, event, payload) => broadcast(projectId, event, payload),
    onTaskChanged: (taskId) => taskSearchIndex.taskChanged(taskId),
    audit: auditService,
    setResponse: (meetingId, attendeeId, response) => attendeeService.setResponse(meetingId, attendeeId, response),
    completeActionItem: (itemId) => actionItemService.setStatus(itemId, 'COMPLETED'),
    minutesPdf: (projectId, meetingId, lang) => clientAccessService.projectMinutesPdf(projectId, meetingId, lang),
    taskListPdf: (input) => clientAccessService.projectTaskListPdf(input.projectId, input),
    // 1.23.7: a client's upload (the staff uploads' rules), a file's bytes for a download, their switches.
    uploadFile: (taskId, clientId, file) => attachmentService.upload(taskId, clientId, file, { fromClient: true }),
    readFile: (storageKey) => (attachmentStorage.read ? attachmentStorage.read(storageKey) : Promise.reject(new Error('no read'))),
    noticeSettings: { settingsOf: (userId) => clientNotices!.settingsOf(userId), setSettings: (userId, patch) => clientNotices!.setSettings(userId, patch) },
    logger,
  });
  // 1.23.7 Client notifications (the portal bell and emails): a team reply marked "Visible to client", a task
  // ready for sign-off, a document shown to them, approved minutes sent to them, an invitation — each only
  // while they may see it, with "Receive notifications" on their grant and their own switch for the kind.
  const notices = createClientNotices({
    prisma,
    appUrl: env.APP_URL,
    email: emailService,
    emailOptions: (projectId) => documentBrands.email.project(projectId),
    logger,
  });
  clientNotices = notices;
  onClientReply = (reply) => notices.taskReply(reply);

  // Repeated requests (Idempotency-Key): the routes' store, and the daily clean-up below (review fix #27).
  const idempotencyStore = createPrismaIdempotencyStore(prisma);
  // 1.34.2 (live Error log, 10 Dec 2026): is the server stuck on other work? Answers say how long it held them,
  // and a long stretch is written to the Error log with what was running then (lib/event-loop-watch, stall-report).
  const eventLoopWatch = createEventLoopWatch();
  eventLoopWatch.start();
  // AI for meetings (16 Dec 2026): action items from notes, the prep brief (the Morning brief calls
  // aiMeetingsData.prepBriefs.prepBriefsForUserOnDate), smart scheduling of people and rooms.
  const aiMeetingsStore = createPrismaAiMeetings(prisma, { timeZone: companyTz });
  const meetingAiSettings = async () => readMeetingAiSettings(await settingsService.get(MEETING_AI_KEY).catch(() => undefined));
  const prepBriefs = createPrepBriefs({
    store: aiMeetingsStore.briefStore,
    canViewMeeting: (userId, roles, meetingId) => meetingAccess.canViewMeeting(userId, roles, meetingId),
    canSeeProject: (user, projectId) => companyAccess.canSeeProject(user, projectId),
    reader: (userId) => aiMeetingsStore.reader(userId),
    enabled: async (meeting) => prepBriefOnFor(await meetingAiSettings(), meeting.companyId),
    cachedSummary: cachedBriefSummary(aiJobStore),
    timeZone: companyTz,
  });
  const meetingScheduler = createMeetingScheduler({
    timeZone: companyTz,
    busy: withWorkBlocks(meetingRepository, (userIds, from, to) => blocksForWorkload(prisma, { userIds, from, to, projectIds: null })).busyBetween,
    workingHours: async (target) =>
      companyTime.hoursFor(
        await usableHoursTarget(target, {
          seeProject: (viewer, projectId) => companyAccess.canSeeProject(viewer, projectId),
          companyIds: (userId) => companyAccess.activeCompanyIds(userId),
          openMeeting: (viewer, meetingId) => meetingAccess.canViewMeeting(viewer.id, viewer.roles, meetingId),
        }),
      ),
    knownPeople: async (viewer) => keepKnownPeople(companyAccess, viewer, await aiMeetingsStore.activeStaff()),
    weekStart: () => settingsService.companyWeekStart(),
    rooms: {
      enabled: () => roomsSwitch.enabled(),
      availability: (viewer, slot) => rooms.availability(viewer, { startAt: slot.startAt, endAt: slot.endAt, excludeMeetingId: slot.excludeMeetingId }),
    },
    readWithAi: scheduleReader(aiFeatureService),
  });
  const aiMeetings = {
    settings: meetingAiSettings,
    viewOf: (userId: string, roles: string[], meetingId: string) => meetingAccess.viewOf(userId, roles, meetingId),
    suggestionData: (meetingId: string) => aiMeetingsStore.suggestionData(meetingId),
    createAction: createSuggestedAction({
      actionItems: actionItemService,
      taskService,
      columnService,
      assignees: assigneeService,
      canUseProject: async (viewer, projectId) => {
        const ids = await meetingAccess.accessibleProjectIds(viewer.id, viewer.roles);
        return !ids || ids.includes(projectId);
      },
    }),
    ai: aiFeatureService,
    jobs: aiJobs,
    jobStore: aiJobStore,
    prepBriefs,
    reader: (userId: string) => aiMeetingsStore.reader(userId),
    scheduler: meetingScheduler,
    history: meetingHistory,
    audit: auditService,
    timeZone: companyTz,
  };
  // The prep brief's AI summaries are written early on the meeting day (owner, 16 Dec 2026): every 15 minutes from
  // 05:00 company time, one lease-locked instance starts the day's missing ones (facts only when AI is off or slow).
  const runPrepBriefMorningSweep = () =>
    runExclusive(jobLock, 'prep-brief-morning', SWEEP_LEASE_MS, () => new Date(), async () => {
      await runPrepBriefMorning({ settings: meetingAiSettings, ai: aiFeatureService, prepBriefs, jobs: aiJobs, jobStore: aiJobStore });
    }).catch(sweepFailed('prep-brief-morning', 'prep brief morning sweep'));
  jobs.every(15 * 60 * 1000, runPrepBriefMorningSweep);
  // Arabic version, stage F: PDFs and Excel files are made in the language of the person who downloads them.
  setExportLangSource((userId) => userExportLang(prisma, userId));
  // Birthdays (owner, 20 Dec 2026): from 08:00 company time, once a year, the person is greeted and everyone told
  // gets ONE list a day (their close circle first). Checked every 15 minutes on one instance (lock `birthday-sweep`), so a
  // birthday entered late is still told today; a day the server was down is skipped. BIRTHDAY_CLOCK_OFFSET_MS,
  // BIRTHDAY_SWEEP_MS and BIRTHDAY_SPREAD_MS are for a TEST server only (ignored in production).
  const birthdayTestEnv = (name: string) => (env.NODE_ENV !== 'production' ? Number(process.env[name] ?? 0) || 0 : 0);
  const birthdayClockOffset = birthdayTestEnv('BIRTHDAY_CLOCK_OFFSET_MS');
  const birthdayNow = () => new Date(Date.now() + birthdayClockOffset);
  const birthdayStore = createPrismaBirthdayStore(prisma);
  const birthdayService = createBirthdayService({
    store: birthdayStore,
    data: birthdayStore,
    zone: companyTz,
    now: birthdayNow,
    audit: (e) => auditService.record(e),
  });
  const birthdayAdmin = createBirthdayAdminService({
    store: birthdayStore,
    data: birthdayStore,
    zone: companyTz,
    now: birthdayNow,
    audit: (e) => auditService.record(e),
    notify: (n, o) => notificationService.notify(n, o),
    langOf: userLang.byId,
    emailHtml: async (companyId, words, card, lang) => {
      const b = await companyBranding.forCompany(companyId);
      return birthdayGreetingEmail({ words, company: b.ownName ?? b.name, card, lang, link: `${env.APP_URL.replace(/\/$/, '')}/dashboard` }, companyBranding.emailOptions(b)).html;
    },
  });
  /** The greeting's own email: a company's words as they are, a built-in greeting in the person's language. */
  const birthdayGreetingMail = async (userId: string, words: { title: string; body: string; custom: boolean }, card: boolean): Promise<ChannelOutcome> => {
    const u = await prisma.user.findFirst({ where: { id: userId, deletedAt: null, status: 'ACTIVE' }, select: { email: true, locale: true } });
    if (!u?.email || !emailService.isConfigured()) return 'FAILED';
    const lang = u.locale === 'ar' ? 'ar' : 'en';
    const say = (s: string) => (words.custom ? s : translateText(s, lang));
    const [b, at, opts] = await Promise.all([companyBranding.forPerson(userId), birthdayStore.greetingCompany(userId), documentBrands.email.person(userId).catch(() => undefined)]);
    const r = await emailService.sendBirthdayGreeting(u.email, { words: { title: say(words.title), body: say(words.body) }, company: at?.name ?? b.ownName ?? b.name, card, lang, link: `${env.APP_URL.replace(/\/$/, '')}/dashboard` }, opts);
    return r === 'sent' ? 'SENT' : r === 'queued' ? 'RETRY' : 'FAILED';
  };
  const birthdaySweep = createBirthdaySweep({
    store: birthdayStore,
    greetingEmail: birthdayGreetingMail,
    notify: (n, o) => notificationService.notify(n, o),
    zone: companyTz,
    now: birthdayNow,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    spreadMs: birthdayTestEnv('BIRTHDAY_SPREAD_MS') || 3 * 60_000,
    stopping: () => jobs.stopping,
    logger,
  });
  const runBirthdays = () =>
    runExclusive(jobLock, 'birthday-sweep', SWEEP_LEASE_MS, () => new Date(), async () => {
      await birthdaySweep.run();
    }).catch(sweepFailed('birthday-sweep', 'birthday sweep'));
  const birthdaySweepMs = birthdayTestEnv('BIRTHDAY_SWEEP_MS');
  // Every 15 minutes (the claims make repeats harmless; most days one indexed count): greeted soon after 08:00.
  jobs.every(birthdaySweepMs || 15 * 60_000, runBirthdays, { firstAfterMs: birthdaySweepMs || 2 * 60_000 });

  // Complete your profile (owner, 21 Dec 2026): what is missing from a person's own profile, and one bell notice about it
  // at the start of a working day — after 3 days, then weekly, until it is complete. Checked every 15 minutes on one
  // instance (lock `profile-reminders`). PROFILE_CLOCK_OFFSET_MS and PROFILE_SWEEP_MS are for a TEST server only.
  const profileSetupStore = createPrismaProfileSetupStore(prisma);
  const profileSetup = createProfileSetupService({ store: profileSetupStore, auto: env.TRAINING_TOUR_AUTO !== 'off', audit: (e) => auditService.record(e) });
  const profileClockOffset = birthdayTestEnv('PROFILE_CLOCK_OFFSET_MS');
  const profilePreferences = createPrismaPreferenceStore(prisma);
  const profileSweep = createProfileSweep({
    store: profileSetupStore,
    person: async (id, now) => {
      const [{ ctx }, prefs] = await Promise.all([notifyWiring.contextFor(id, now), profilePreferences.get(id)]);
      return { ctx, prefs };
    },
    notify: (n) => notificationService.notifyOnce(n),
    zone: companyTz,
    now: () => new Date(Date.now() + profileClockOffset),
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    spreadMs: 60_000,
    stopping: () => jobs.stopping,
    logger: logger.job('profile-reminders'),
  });
  const runProfileReminders = () =>
    runExclusive(jobLock, 'profile-reminders', SWEEP_LEASE_MS, () => new Date(), async () => {
      await profileSweep.run();
    }).catch(sweepFailed('profile-reminders', 'profile reminders'));
  const profileSweepMs = birthdayTestEnv('PROFILE_SWEEP_MS');
  jobs.every(profileSweepMs || 15 * 60_000, runProfileReminders, { firstAfterMs: profileSweepMs || 3 * 60_000 });

  // Learning goals and reminders (owner, 26 Dec 2026): staff learning time against a daily goal, and at most one learning
  // notice a person a day (a reminder or a well-done), never on a day off, in quiet hours or during Pause. Checked every
  // 15 minutes on one instance; the first run after the update only remembers. LEARNING_CLOCK_OFFSET_MS and
  // LEARNING_SWEEP_MS are for a TEST server only.
  const learningStore = createPrismaLearningStore(prisma, companyTz);
  const learningPerson = async (id: string, now: Date) => {
    const [{ ctx, rules }, prefs] = await Promise.all([notifyWiring.contextFor(id, now), profilePreferences.get(id)]);
    return { ctx, prefs, weekStart: rules.weekStart };
  };
  const learning = createLearningService({
    ctx: training.ctx,
    store: learningStore,
    person: learningPerson,
    audit: (e) => auditService.record({ userId: e.userId, ip: e.ip, module: 'training', action: e.action, entityId: e.entityId, oldValue: e.oldValue ?? null, newValue: e.newValue ?? null }).then(() => {}),
  });
  training.reports.withLearningTime(learning.timeReport);
  const learningClockOffset = birthdayTestEnv('LEARNING_CLOCK_OFFSET_MS');
  const learningSweep = createLearningSweep({
    store: learningStore,
    unfinished: () => unfinishedCourses(training.ctx, learningStore.courseSeconds),
    anyoneWorks: async (day) => {
      const companies = await prisma.company.findMany({ where: { status: 'ACTIVE' }, select: { id: true } });
      for (const id of [null, ...companies.map((c) => c.id)]) if (isWorkingDay(day, (await notifyWiring.rulesOf(id)).calendar)) return true;
      return false;
    },
    person: learningPerson,
    notify: (n) => notificationService.notify(n),
    zone: companyTz,
    now: () => new Date(Date.now() + learningClockOffset),
    stopping: () => jobs.stopping,
    logger: logger.job('learning-reminders'),
  });
  const runLearningReminders = () =>
    runExclusive(jobLock, 'learning-reminders', SWEEP_LEASE_MS, () => new Date(), async () => {
      await learningSweep.run();
    }).catch(sweepFailed('learning-reminders', 'learning reminders'));
  const learningSweepMs = birthdayTestEnv('LEARNING_SWEEP_MS');
  jobs.every(learningSweepMs || 15 * 60_000, runLearningReminders, { firstAfterMs: learningSweepMs || 5 * 60_000 });

  // Monthly reports (owner, 20 Dec 2026; design §7): the administrators' setup — templates, assignments and each
  // consolidated report's settings. "This month" is the site's (COMPANY_TIMEZONE). MONTHLY_REPORTS_CLOCK_OFFSET_MS
  // is for a TEST server only (ignored in production).
  const monthlyReportNow = monthlyReportClock(env.NODE_ENV);
  const monthlyReportStore = createPrismaReportStore(prisma);
  // The private folder for report files and the consolidated reports' cached PDFs (never under /uploads).
  const monthlyReportFiles = createMonthlyReportFileStore(monthlyReportFilesDirFor(env, process.cwd()));
  // Each reminder and each automatic sending is claimed once in reminder_logs (np: keys are kept a year).
  const monthlyReportClaim = async (key: string) => (await prisma.reminderLog.createMany({ data: [{ dedupeKey: key }], skipDuplicates: true })).count === 1;
  const monthlyReportSetup = createMonthlyReportSetupService({
    store: monthlyReportStore,
    zone: companyTz,
    now: monthlyReportNow,
    audit: (e) => auditService.record(e),
    // Saving an assignment opens its report at once when its opening day has come (the sweep is made further down).
    openDue: () =>
      monthlyReportSweep.openDue().catch((err) => logger.error('Monthly reports: opening after an assignment was saved failed; the next sweep opens them', { err })),
  });
  // One report: who sees it, its 5-minute lock and versioned saves, its statuses and notices, and its figures —
  // live from the KPI engine while the month runs, then the stored snapshots (read only), frozen at approval.
  // Attached files live in a private folder beside the uploads (MONTHLY_REPORT_FILES_DIR), never under /uploads.
  const monthlyReports = createMonthlyReportService({
    store: monthlyReportStore,
    figures: createMonthlyReportFigures({
      prisma,
      timeZone: companyTz,
      kpi: { source: kpis.source, engine: kpis.engine, snapshots: kpis.snapshots },
      targets: createKpiTargetStore(prisma),
      health: async (projectId) => (projectHealth ? projectHealth.detail(projectId) : null),
    }),
    files: monthlyReportFiles,
    zone: companyTz,
    now: monthlyReportNow,
    notify: (n) => notificationService.notify(n),
    audit: (e) => auditService.record(e),
  });
  // The consolidated monthly management reports: one per active company per month plus "All companies", each build a
  // new version. Built by an administrator, or by the cycle sweep below (all approved, or the consolidation day; only
  // when what it is made from changed). The summary is plain at once; the AI's wording is a `monthly-summary` job for
  // the administrator who pressed Build (automatic: only with the AI switch on, for the one who switched it on; else plain),
  // cached by its facts so a rebuild with the same figures costs nothing.
  const monthlyManagement = createMonthlyManagementService({
    store: monthlyReportStore,
    zone: companyTz,
    now: monthlyReportNow,
    ai: { ready: () => aiFeatureService.chatReady(), chat: (call, who) => aiFeatureService.chat(call, who) },
    jobs: { enqueue: (job) => aiJobs.enqueue(job), cancel: (kind, subjectId) => aiJobs.cancel(kind, subjectId) },
    langOf: (userId) => userLang.byId(userId),
    audit: (e) => auditService.record(e),
    logger,
    // Sending (design §4 "Distribution"): an email with a sign-in link to each account holder on the list — the delivery
    // itself, with the PDF when the scope attaches it or the person is outside — and a MANAGEMENT_REPORT_READY bell notice; automatic sending (off by default) once
    // per scope and month from its consolidation day. The PDF is cached in the private folder under pdf/.
    appUrl: env.APP_URL,
    mail: (to, content, template, opts) => emailService.sendPrepared(template, to, content, opts),
    pdfMaxBytes: monthlyReportTestEnv('MONTHLY_REPORTS_PDF_MAX_KB', env.NODE_ENV) * 1024,
    emailOptions: async (companyId) => {
      const o = companyBranding.emailOptions(await companyBranding.forCompany(companyId));
      return Object.keys(o.brand).length || o.fromName ? o : undefined;
    },
    notify: (n, opts) => notificationService.notify(n, opts),
    claimKey: monthlyReportClaim,
    // Automatic sending waits for the company's working day to start (its notification hours), like the reminders.
    workStart: async (companyId) => (await notifyPolicy.rules(companyId)).hours.start,
    files: monthlyReportFiles,
    pdfBrand: async (companyId) => companyBranding.pdf(await companyBranding.forCompany(companyId)),
  });
  aiJobs.register(MONTHLY_SUMMARY_JOB, monthlyManagement.summaryJob);
  // The monthly cycle: every 15 minutes (first run after 3), one lease-locked instance opens the current month's report of
  // each assigned target and sends the reminders (each key claimed in reminder_logs first, so each goes once). With no
  // assignment it does nothing. MONTHLY_REPORTS_SWEEP_MS and MONTHLY_REPORTS_SPREAD_MS are for a TEST server only.
  const monthlyReportSweep = createMonthlyReportSweep({
    store: monthlyReportStore,
    notify: (n) => notificationService.notify(n),
    rules: async (companyId) => {
      const r = await notifyPolicy.rules(companyId);
      return { calendar: r.calendar, hours: r.hours };
    },
    zone: companyTz,
    now: monthlyReportNow,
    sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    spreadMs: monthlyReportSpreadMs(env.NODE_ENV),
    stopping: () => jobs.stopping,
    claimKey: monthlyReportClaim,
    // Then the automatic consolidation of last month (today in the site's time zone), and its automatic sending.
    consolidate: async () => void (await monthlyManagement.autoRun(monthlyReportDay(companyTz, monthlyReportNow()))),
    logger,
  });
  const runMonthlyReportSweep = () =>
    runExclusive(jobLock, 'monthly-reports-sweep', SWEEP_LEASE_MS, () => new Date(), async () => {
      await monthlyReportSweep.run();
    }).catch(sweepFailed('monthly-reports-sweep', 'monthly reports sweep'));
  const monthlyReportSweepMs = monthlyReportTestEnv('MONTHLY_REPORTS_SWEEP_MS', env.NODE_ENV);
  jobs.every(monthlyReportSweepMs || 15 * 60_000, runMonthlyReportSweep, { firstAfterMs: monthlyReportSweepMs || 3 * 60_000 });

  // Department Management (owner, 20 Dec 2026): shared and company-only departments, their Heads and project
  // departments. What a department page shows follows the viewer’s own project and people access.
  const departmentService = createDepartmentService({
    cardExtra: (v, userId) => birthdayService.cardExtra(v, userId),
    store: createPrismaDepartmentStore(prisma),
    access: {
      managerCompanyIds: (v) => departmentManagerCompanyIds(prisma, v),
      memberCompanyIds: async (userId) => (await prisma.companyMember.findMany({ where: { userId }, select: { companyId: true } })).map((m) => m.companyId),
      visibleProjectIds: (v, pick) => projectAccess.accessibleProjectIds(v.id, v.roles, pick),
      knownPeople: async (v) => {
        const known = await companyAccess.knownPeople({ id: v.id, roles: v.roles });
        return known === 'everyone' ? known : new Set(known.keys());
      },
    },
    audit: (e) => auditService.record(e),
    projectsToReindex: (ids) => {
      for (const id of ids) void searchIndex.projectChanged(id);
    },
    projectDepartmentsChanged: async ({ projectId, actorId, added, removed }) => {
      void searchIndex.projectChanged(projectId);
      await activityService.record({ projectId, taskId: null, userId: actorId, action: 'PROJECT_DEPARTMENTS_CHANGED', meta: { added, removed } });
    },
  });
  const departmentProjectToChange = async (v: { id: string; roles: string[] }, projectId: string) => {
    await projectService.getVisibleProject(projectId, v); // 404 when missing or hidden
    if (!(await projectAuthz.canManageProject(v.id, v.roles, projectId))) throw new DepartmentForbiddenError('Only this project’s owner, its managers or an administrator can change it.');
    const companies = await prisma.projectCompany.findMany({ where: { projectId }, select: { companyId: true } });
    return { id: projectId, companyIds: companies.map((c) => c.companyId) };
  };

  const app = await buildApp({
    about: { release },
    // Offline app: the secret that checks the sync token a phone sends with changes made offline.
    offlineSecret: env.JWT_ACCESS_SECRET,
    // Offline app: the snapshot's "changed since" reads (deleted/archived tasks, changed meetings).
    offlineSnapshotChanges: createPrismaSnapshotChanges(prisma),
    // Offline app: a clash names who last changed the field (the task's history).
    taskFieldChanges: createPrismaTaskFieldChanges(prisma),
    seriesInstanceCount: (seriesId) => recurrencePort.countInstances(seriesId),
    // Task approvals: the To approve list, and who may approve a task (its details).
    approvalSource,
    taskApprovalDetails: (viewer, task) => approvalSource.details(viewer, task),
    // 16 Dec 2026: the next copies a move, edit, approval or bulk change made, as their answers carry them.
    nextOccurrences: async (copyIds): Promise<NextOccurrence[]> =>
      (await prisma.task.findMany({ where: { id: { in: copyIds }, deletedAt: null }, select: nextOccurrenceSelect })).map(toNextOccurrence),
    // A task's details name the form it carries (a form deleted since still names itself, marked).
    taskInspectionForm: async (id) => {
      const f = await prisma.inspectionForm.findUnique({ where: { id }, select: { id: true, title: true, deletedAt: true } });
      return f ? { id: f.id, title: f.title, deleted: f.deletedAt !== null } : null;
    },
    // 1.23.4: a person's own setting change ("Show my projects only") — their priorities are read again.
    userPreferences: (() => {
      const prefs = createPrismaPreferences(prisma);
      return { ...prefs, set: async (userId: string, patch: Parameters<typeof prefs.set>[1]) => { const saved = await prefs.set(userId, patch); dashboardPriorities.changedFor(userId); userLang.byId.forget(userId); return saved; } };
    })(),
    recordTaskActivity,
    userLang: userLang.byId,
    userState: userStateLookup,
    // Manager View (owner, 10 Nov): the switch, and the project-settings rule (does this person run the project:
    // the team rule — an administrator needn't belong to the project's company).
    managerViewStore: createPrismaManagerViewStore(prisma),
    managerViewLookup,
    // Review fix N1: the routes use the guard the session ending forgets accounts in.
    authGuard,
    clientAccounts,
    portal,
    clientMinutes: {
      ...clientMeetingRules.minutes,
      // 1.23.7: approved minutes are a kind a client may switch off; the ones who got theirs see it on the bell.
      notSent: (meetingId, userId) => notices.minutesNotSent(meetingId, userId),
      sent: (meetingId, userId) => notices.minutesSent(meetingId, userId),
    },
    // 1.23.7: a file shown to clients tells them (bell + email).
    onFileShownToClient: (attachmentId) => notices.documentShown(attachmentId),
    onTaskEvent: (projectId, event, payload) => broadcast(projectId, event, payload),
    dashboardPriorities,
    dashboardLayouts: createPrismaDashboardLayoutStore(prisma),
    projectHealth: projectHealth ?? undefined,
    onChatUserEvent: (userId, event, payload) => broadcastToUser(userId, event, payload),
    // 1.23.29: a live chat message with files, one copy per person (its links signed for them).
    onChatPersonalEvent: (audience, event, build) => broadcastPersonal(audience, event, build),
    fileLinks,
    chatService,
    logger,
    eventLoopWatch,
    errorReporter,
    errorLog, // 1.22.4: browsers' reports and System Settings → Error log
    databaseCheck, // 1.23.1: its latest result, on System Settings → Error log
    siteAlerts, // Site-down alert (Dec 2026): System Settings → Site alerts
    authService,
    tokenService,
    otpService,
    passwordResetService,
    // Onboarding: the emailed-code step of a sign-in, "Mark email as verified", "Send password reset",
    // and the forms' duplicate check.
    signInChallenges,
    emailVerification,
    firstPassword,
    // 1.24 two-step sign-in for administrators (the trusted-browser cookie is Secure in production; a
    // renewal from a page at APP_URL counts as the website's).
    twoStep,
    codeBy: smsSignIn,
    secureCookies: env.NODE_ENV === 'production',
    websiteOrigin: env.APP_URL,
    // Sign in as (12 Dec 2026): administrators sign in as someone for an hour (modules/auth/impersonation.ts).
    signInAs: { ...createPrismaSignInAs(prisma), seconds: env.IMPERSONATION_SECONDS, websiteOrigin: originOf(env.APP_URL) },
    invitationDays: () => settingsService.invitationDays(),
    adminPasswordReset: passwordResetService,
    identityLookup: createPrismaIdentityLookup(prisma),
    projectService,
    projectOverview: createPrismaProjectOverviewSource(prisma),
    timelineSource: createPrismaTimelineSource(prisma),
    workloadStore: createPrismaWorkloadStore(prisma),
    projectAccess,
    companyAccess,
    // 1.22: an archived project is read-only on the server too (companies/archive-guard.ts).
    archiveLookup: createPrismaArchiveLookup(prisma),
    companyService,
    companyMembership,
    projectCompanies,
    onProjectAudienceChanged: (projectId) => onProjectAudienceChanged(projectId),
    // companies: people for pickers inside projects (team candidates, meeting invitations).
    personOptions,
    // companies: a project's active companies — its Team tab offers their people (any of them).
    projectCompanyIds: async (projectId: string) => (peopleLookup.projectCompanyIds ? peopleLookup.projectCompanyIds(projectId) : null),
    // companies (MC1 Task 10): who may be invited to a meeting, and a standalone meeting's company.
    meetingInvitees,
    meetingCompany,
    pdfBranding: documentBrands.pdf, // companies: each PDF's company name and logo
    companyTime, // companies: each company's week start and working hours
    columnService,
    memberService,
    projectAuthz,
    projectNotices: createProjectNotices({
      notify: (n) => notificationService.notify(n),
      nameOf: async (userId) => {
        const u = await prisma.user.findUnique({ where: { id: userId }, select: { firstName: true, lastName: true, username: true } });
        return u ? `${u.firstName} ${u.lastName}`.trim() || u.username : 'Someone';
      },
      projectName: async (projectId) => (await projectService.getProject(projectId)).name,
      logger,
    }),
    taskService,
    earlierTasks: (taskId) => earlierTasks.unfinished(taskId),
    taskMoveService,
    taskMergeService,
    binService, // Recycle Bin
    taskArchiveService, // Task archive (bulk lane)
    taskBulkService, // Bulk task changes (bulk lane)
    // The delete question names the series' size: "the entire series (12 tasks)".
    seriesSize: (seriesId) => prisma.task.count({ where: { deletedAt: null, OR: [{ id: seriesId }, { recurrenceParentId: seriesId }] } }),
    // Duplicate Task: the review form's pre-fill, the copy, and each task's "Duplicated from" / "Copies".
    taskDuplicateService,
    taskRemindService,
    duplicateLinks: (taskId) => duplicateSource.links(taskId),
    commentTasks: createPrismaCommentTaskLinks(prisma), // "Make a task" under a comment
    carryForwardService,
    assigneeService,
    watcherService,
    tagService,
    checklistService,
    // 1.23.3: "Khurram assigned you 'Label circuits' on MICO-142" — while they may open the task.
    onChecklistItemAssigned: async ({ taskId, text, assigneeId, actorId }) => {
      if (!(await visibleTaskRecipients(taskId, [assigneeId], actorId)).length) return;
      const [task, actorName] = await Promise.all([
        prisma.task.findUnique({ where: { id: taskId }, select: { key: true } }),
        namesOfUsers([actorId]).then((m) => m.get(actorId) ?? 'Someone'),
      ]);
      await notificationService.notify({
        userId: assigneeId,
        type: 'TASK_ASSIGNED',
        title: 'You were assigned a checklist item',
        body: `${actorName} assigned you ‘${text}’${task ? ` on ${task.key}` : ''}`,
        entityType: 'task',
        entityId: taskId,
      });
    },
    checklistMine: (userId, projectIds) => checklistQueries.mine(userId, projectIds),
    checklistDue: (opts) => checklistQueries.due(opts),
    // Calendar scheduling: a task's planned time and reminders, each person's Calendar choices, and
    // GET /calendar's blocks, reminders and Team view.
    calendarScheduling: {
      store: calendarStore,
      task: (taskId) => calendarTaskFacts(prisma, taskId),
      canViewTask: (userId, roles, taskId) => projectAccess.canViewTask(userId, roles, taskId),
      runsProject: (userId, roles, projectId) => projectAuthz.canManageProject(userId, roles, projectId),
      names: resolveUserNames,
      clock: calendarClock,
    },
    calendarExtras: createCalendarExtras({
      store: calendarStore,
      names: resolveUserNames,
      clock: calendarClock,
      teamProjects: (viewer, list) => teamProjectIds(prisma, viewer, list),
    }),
    namesOfUsers,
    externalContactService,
    guestService,
    categoryService,
    taskFieldService,
    commentService,
    attachmentService,
    chatAttachmentStorage: attachmentStorage,
    uploadPlaces,
    avatarFaces,
    attachmentAllowedMime,
    attachmentMaxSizeBytes: env.UPLOAD_MAX_BYTES,
    shrinkImage: imageShrinker.shrink,
    pictureShrinking: imageShrinker.status,
    // 1.34.1 (review 7 Dec 2026, row 59): /health asks the database (SELECT 1, cached 10 s, 2 s limit).
    databaseHealth: createDatabaseHealth({ ping: () => prisma.$queryRaw`SELECT 1` }),
    dependencyService,
    linkedTaskRefs: createPrismaLinkedTaskRefs(prisma),
    userService,
    welcomeService,
    // Training Center (R16): User Management's Department field.
    userDepartments: createPrismaDepartments(prisma, { lock: (work) => withSentinelLock(prisma, DEPARTMENT_NAME_LOCK, (tx) => work(tx)) }),
    userDepartmentCheck: (departmentId, companyIds) => departmentService.checkPersonDepartment(departmentId, companyIds),
    // Department Management: the Departments page, pickers, project departments and the person card.
    departments: { service: departmentService, projectToChange: departmentProjectToChange },
    birthdays: birthdayService,
    birthdayAdmin,
    profileSetup,
    learning,
    monthlyReports: { setup: monthlyReportSetup, reports: monthlyReports, management: monthlyManagement },
    // Data policy (12 Dec 2026): "Remove personal data…" — their tasks are indexed again under the new name.
    personalDataRemover: createPersonalDataRemover({
      prisma,
      removeReportPdf: (key) => monthlyReportFiles.remove(key).catch((err) => logger.error('Monthly reports: a removed person’s cached PDF couldn’t be deleted', { err, key })),
      onRenamed: (userId) => taskSearchIndex.refreshForUser(userId).then(() => undefined, (err) => logger.error('task search: indexing a removed person’s tasks failed', { err, userId })),
    }),
    notificationService,
    // Notification & Scheduling centre: the panel, the person's rules, working time, project/task reminders.
    notifyPolicy: { service: notifyPolicy, timeZone: companyTz, ...notifyWiring.routes },
    notificationPolicyOf: async (userId) => (await notifyWiring.contextFor(userId, new Date())).rules.policy,
    dailyEmails: { service: dailyEmailService, log: dailyEmailRepository, isConfigured: () => emailService.isConfigured() },
    deviceTokenService,
    devices: deviceService,
    webPush: webPushService,
    // 1.28 Calendar feed: each person's private iCal link (its secret hashed for lookup, sealed for Settings).
    calendarLinks: { service: calendarLinkService },
    calendarEvents,
    calendarLayers,
    calendarFeed: { service: createCalendarFeedService({ store: calendarFeedStore, box: secretBoxFromEnv(env), appUrl: env.APP_URL, langOf: userLang.byId }) },
    reportService,
    // Task exports (Excel / PDF) read the task with its lists in one go.
    taskExportSource: createPrismaTaskExportSource(prisma, companyTz),
    // The whole project as a PDF: its tasks read in batches, the file laid out in a worker thread.
    projectExport: {
      source: createPrismaProjectExportSource(prisma, companyTz),
      tasks: createPrismaTaskExportSource(prisma, companyTz),
      render: createProjectPdfRunner({ onError: (err) => logger.error('project PDF: could not be made', { err }) }),
      meetings: createPrismaProjectMeetingsSource(prisma).load,
    },
    // Board Excel (30 Dec 2026): a project's import template and its task list.
    projectTasksExcel: { source: createPrismaProjectTasksSource(prisma, companyTz) },
    // The Photos tab and its PDF: the ticked pictures at the size they are printed.
    projectPhotos: {
      source: createPrismaProjectPhotosSource(prisma),
      render: createPhotoPdfRunner({ onError: (err) => logger.error('photo PDF: could not be made', { err }) }),
      fitPhoto: (raw) => imageShrinker.toDocumentPicture(raw, PHOTO_BOX),
    },
    // The task PDF shows the task's pictures: read back from where attachments are stored, made small.
    readAttachment: async (storageKey: string) => (attachmentStorage.read ? attachmentStorage.read(storageKey) : null),
    pictureThumbnail: imageShrinker.toThumbnail,
    // Names shown in report exports: the filtered project and team member, and who generated it.
    reportNames: {
      async project(id) {
        return (await prisma.project.findFirst({ where: { id, deletedAt: null }, select: { name: true } }))?.name ?? null;
      },
      async user(id) {
        const u = await prisma.user.findUnique({ where: { id }, select: { firstName: true, lastName: true, username: true } });
        return u ? [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.username : null;
      },
    },
    searchService,
    taskSearch: taskSearchEngine,
    searchEverything,
    // 1.23.6: saved searches — a person's own and those shared with their teams; shared only with a project they run.
    savedSearches: createSavedSearches({
      prisma,
      accessibleProjectIds: (userId, roles, pick) => projectAccess.accessibleProjectIds(userId, roles, pick ?? null),
      manageableProjectIds: (userId, roles, ids) => projectAuthz.manageableProjectIds(userId, roles, ids),
    }),
    // Excel/CSV import (3 Dec 2026): tasks, users, guest contacts and projects from a spreadsheet, with Undo.
    imports: createImportService({
      prisma,
      timeZone: companyTz,
      canViewProject: (userId, roles, projectId) => projectAccess.canViewProject(userId, roles, projectId),
      canManageProject: (userId, roles, projectId) => projectAuthz.canManageProject(userId, roles, projectId),
      eligibleAssignees: (projectId, userIds) => assigneeService.eligibleAssignees(projectId, userIds),
      createTask: (input) => taskService.createTask(input),
      createUser: (input) => userService.createUser(input),
      deleteUser: (id) => userService.deleteUser(id),
      createProject: (input, actor, pick) => projectService.createProject(input, actor, pick),
      welcome: { isConfigured: () => welcomeService.isConfigured(), sendMany: (ids) => welcomeService.sendMany(ids) },
      binDeleted: (e) => binService.deleted(e),
      audit: (e) => auditService.record(e),
      // Open boards refresh (one event for the whole import, as a bulk change sends).
      onTasksChanged: (projectId, event, ids) => broadcast(projectId, event, { bulk: true, ids }),
      onError: (err, what) => logger.error(`import: ${what} failed`, { err }),
    }),
    // Starred items (21 Dec 2026): a person's own starred projects and tasks; a change reaches their own open pages only.
    stars: createStars({
      prisma,
      accessibleProjectIds: (userId, roles, pick) => projectAccess.accessibleProjectIds(userId, roles, pick),
      ownProjectIds: (userId, roles, pick) => projectAccess.ownProjectIds(userId, roles, pick),
      canViewProject: (userId, roles, projectId) => projectAccess.canViewProject(userId, roles, projectId),
      canViewTask: (userId, roles, taskId) => projectAccess.canViewTask(userId, roles, taskId),
      onChanged: (userId, change) => broadcastToUser(userId, 'stars:changed', change),
    }),
    // Decisions list (27 Dec 2026).
    decisions: createPrismaDecisions(prisma),
    // 1.25.0: a person's own bookmarks on tasks and comments.
    bookmarks: createBookmarks({
      prisma,
      accessibleProjectIds: (userId, roles, pick) => projectAccess.accessibleProjectIds(userId, roles, pick ?? null),
      canViewTask: (userId, roles, taskId) => projectAccess.canViewTask(userId, roles, taskId),
    }),
    meetingService,
    rooms, // 1.28 Meeting rooms
    roomDoor, // 1.28 stage 1b: PINs, door screens
    roomReports,
    doorTemplates,
    roomAi, // Room AI (16 Dec 2026)
    weather, // Weather (16 Dec 2026)
    roomTimeZone: companyTz,
    // Dec 2026: Meeting rooms on/off (System Settings); a saved change reaches open pages and door screens at once.
    roomsEnabled: () => roomsSwitch.enabled(),
    onSettingChanged: (key, value) => {
      // Weather (16 Dec 2026): the site switch reaches open pages and door screens at once (they read it again).
      if (key === WEATHER_SETTING_KEY) return configChanged({});
      if (key !== ROOMS_SETTING_KEY) return;
      roomsSwitch.changed(value !== false);
      configChanged({ roomsEnabled: value !== false });
    },
    // 1.29 room details: a room's photos and floor plan — made smaller, kept under the room's company's folder.
    roomPictures: createRoomPictures({
      prisma,
      storage: attachmentStorage,
      shrink: (content, mimeType) => imageShrinker.shrink(content, mimeType),
      maxBytes: env.UPLOAD_MAX_BYTES,
      logger: { warn: (message, context) => logger.warn(message, context) },
    }),
    meetingSeriesService,
    namedSeriesService,
    projectMeetings: { load: createPrismaProjectMeetingsSource(prisma).load, timeZone: companyTz },
    isActiveUser,
    // Draft agenda: the project's open tasks and the last meeting's leftovers, as far as the person may see.
    meetingAgendaSources: (requester, input) =>
      gatherAgendaSources(
        {
          store: agendaSourceStore,
          async canUseProject(user, projectId) {
            const ids = await meetingAccess.accessibleProjectIds(user.id, user.roles);
            return !ids || ids.includes(projectId);
          },
          canViewMeeting: (userId, roles, meetingId) => meetingAccess.canViewMeeting(userId, roles, meetingId),
          timeZone: companyTz,
        },
        { requester, ...input },
      ),
    // Schedule meeting's free times: who is busy, inside the company's meeting hours.
    meetingFreeTimes: {
      // Calendar scheduling: planned work time (work blocks) is busy too, shown as "Busy".
      busy: withWorkBlocks(meetingRepository, (userIds, from, to) => blocksForWorkload(prisma, { userIds, from, to, projectIds: null })),
      // companies: the hours of the meeting's project / company / the meeting — only ones the asker may
      // use (else theirs): a project they can see, one of their companies, a meeting they can open.
      workingHours: async (target) =>
        target
          ? companyTime.hoursFor(
              await usableHoursTarget(target, {
                seeProject: (viewer, projectId) => companyAccess.canSeeProject(viewer, projectId),
                companyIds: (userId) => companyAccess.activeCompanyIds(userId),
                openMeeting: (viewer, meetingId) => meetingAccess.canViewMeeting(viewer.id, viewer.roles, meetingId),
              }),
            )
          : settingsService.workingHours(),
      userNames: resolveUserNames,
      timeZone: companyTz,
    },
    meetingAccess,
    attendeeService,
    agendaService,
    noteService,
    noteFileService,
    noteTaskService,
    meetingLinkedTaskCount: (meetingId: string) => meetingDuplicator.linkedTaskCount(meetingId),
    // 1.26: each meeting's History (who changed what), kept in the audit log.
    meetingHistory,
    // Import from previous MOM: parts of an earlier meeting copied in (one transaction); its open pages read them again.
    momImportStore: createPrismaMomImportStore(prisma),
    onMeetingImported: (meetingId: string, counts: { attendees: number; agendaItems: number; actionItems: number; discussion: number; decisions: number }) => {
      if (counts.attendees) broadcastMeetingChange(meetingId, 'meeting:attendees');
      if (counts.agendaItems) broadcastMeetingChange(meetingId, 'meeting:agenda');
      if (counts.actionItems) {
        dashboardPriorities.changed(); // My Priorities Today lists action items
        broadcastMeetingChange(meetingId, 'meeting:action-items');
      }
      if (counts.discussion || counts.decisions) broadcastMeetingChange(meetingId, 'meeting:updated'); // the Final MOM draft
    },
    meetingNotifyService,
    actionItemService,
    resolveMeetingProjectId,
    resolveTaskKeys,
    meetingListCounts,
    resolveUserNames,
    resolveProject,
    // Final minutes (Final MOM): kept in the meeting_minutes table, drafted by the same AI as the other features.
    finalMinutesRepository: createPrismaFinalMinutesRepository(prisma),
    // The minutes email's "Sent" log (meeting_minutes_sends) and the Cc suggestions.
    minutesSendRepository: createPrismaMinutesSendRepository(prisma),
    draftMinutesWithAi: (facts: string, requester: { userId: string; roles?: string[] }) => aiFeatureService.draftMinutes(facts, requester),
    // 1.22 (§10): …in the background — answered at once, kept as the draft (or offered) when ready.
    finalMinutesAi,
    // Final minutes saved, approved or reopened: `meeting:updated`, which every client (the apps
    // since 2a included) already answers by loading the meeting, its final minutes and the lists.
    onFinalMinutesChanged: (meetingId: string) => broadcastMeetingChange(meetingId, 'meeting:updated'),
    // The minutes PDF prints the project's picture: read it back from where uploads are stored.
    readProjectImage: async (url: string) =>
      url.startsWith('/uploads/') && attachmentStorage.read ? attachmentStorage.read(url.slice('/uploads/'.length)) : null,
    // …and a WebP, GIF or unusual PNG picture is converted so the logo still prints.
    printableProjectImage: imageShrinker.toPrintable,
    // 1.23.11: …and every project picture is printed at 200 dpi for its 26 pt badge (smaller PDFs).
    fitProjectImage,
    activityService,
    auditService,
    settingsService,
    aiConfigService,
    aiInsights: { usage: aiFeatureUsage, feedback: aiFeedback, quality: aiQuality },
    aiFeatureService,
    aiFiles: {
      service: aiFilesService,
      prisma,
      onTaskChanged: (taskId) => {
        void taskService
          .getTask(taskId)
          .then((task) => broadcast(task.projectId, 'task:updated', task))
          .catch(() => undefined);
      },
    },
    aiMeetings,
    aiDailyService,
    micoAiService,
    emailWebhookService,
    mailjetWebhookToken: env.MAILJET_WEBHOOK_TOKEN || undefined,
    corsOrigins: corsOrigin(parseCorsOrigins(env.CORS_ORIGINS)),
    appConfig: {
      timeZone: resolveTimeZone(env.COMPANY_TIMEZONE),
      productName: env.PRODUCT_NAME,
      companyName: env.COMPANY_NAME,
      emailEnabled: emailService.isConfigured(),
      // 1.23: automatic Teams links are set up (the website shows Settings → Microsoft Teams and the tick).
      microsoftTeams: Boolean(microsoftConnections),
      // The company week start (everyone's default) and the weekly summary switch, read on each /config.
      company: () => settingsService.companySettings(),
      // The APK this server hosts (the downloads folder, or the web root); otherwise ANDROID_APP_URL (if set).
      androidAppUrl: androidAppLink(env.ANDROID_APP_URL, env.WEB_ROOT ? resolvePath(process.cwd(), env.WEB_ROOT) : null, downloadsDir),
      // The version inside that APK, in the order it is served (the downloads folder, then the web root).
      androidAppVersion: createHostedApkVersion([
        resolvePath(downloadsDir, 'MICO360-Tasks.apk'),
        env.WEB_ROOT ? resolvePath(process.cwd(), env.WEB_ROOT, 'downloads', 'MICO360-Tasks.apk') : null,
      ]),
      // The Room Display app this site hosts (the downloads folder, then the web root), with the version inside it.
      roomDisplayApp: (() => {
        const webRoot = env.WEB_ROOT ? resolvePath(process.cwd(), env.WEB_ROOT) : null;
        const version = createHostedApkVersion(roomDisplayApkPaths(webRoot, downloadsDir));
        return () => {
          const url = roomDisplayAppLink(webRoot, downloadsDir);
          return url ? { url, version: version() } : null;
        };
      })(),
    },
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    rateLimitMax: env.RATE_LIMIT_MAX,
    authRateLimitMax: env.AUTH_RATE_LIMIT_MAX,
    idempotencyStore,
    dataExporter: createPrismaDataExporter(prisma),
    clientView: {
      service: clientAccessService,
      secureCookies: env.NODE_ENV === 'production',
      tasks: clientFlags.tasks,
      minutes: clientFlags.minutes,
      helpVideo: () => sharedLinkVideoUrl(prisma),
      // 1.23.7: a finished task just shown to clients may be waiting for their sign-off.
      onTaskShown: (taskId) => notices.signOffReady(taskId),
    },
    // Project and task templates: due dates skip the company's days off (the meeting hours' working days).
    templateService: createTemplateService({
      repo: createPrismaTemplateRepository(prisma),
      canViewProject: (userId, roles, projectId) => projectAccess.canViewProject(userId, roles, projectId),
      canManageProject: (userId, roles, projectId) => projectAuthz.canManageProject(userId, roles, projectId),
      people: peopleLookup,
      workingDays: async () => (await settingsService.workingHours()).days,
      // 1.34.1 (review 7 Dec 2026, row 52): the site's holidays (Notification & Scheduling centre) are days off too.
      holidays: async () => (await notifyPolicy.rules(null)).calendar.holidays,
      timeZone: companyTz,
      names: resolveUserNames,
    }),
    inspections: {
      service: inspectionService,
      // Scheduled inspections: a project's schedules and due checks; "Every working day" is the Meeting hours' days.
      schedules: createInspectionScheduleService({
        source: createPrismaInspectionScheduleSource(prisma, { workingDays: async () => (await settingsService.workingHours()).days }),
        canViewProject: (userId, roles, projectId) => projectAccess.canViewProject(userId, roles, projectId),
        userNames: resolveUserNames,
        timeZone: companyTz,
      }),
      timeZone: companyTz,
      projectImage: (url) => readProjectPicture(url, readStoredProjectImage, imageShrinker.toPrintable, fitProjectImage),
      userName: async (id) => (await resolveUserNames([id])).get(id) ?? null,
      pdfBrand: documentBrands.pdf.inspection, // companies: the inspection's project's company
    },
    management: {
      service: managementService,
      timeZone: companyTz,
      userName: async (id) => (await resolveUserNames([id])).get(id) ?? null,
    },
    aiProjects: {
      source: aiProjectsSource,
      // A plan for a new project: administrators, company Managers, and anyone who runs a project.
      mayPlanNew: async (userId, roles) =>
        roles.includes('ADMIN') || roles.includes('MANAGER') || !!(await prisma.project.findFirst({ where: { AND: [{ deletedAt: null }, aiManagedWhere(userId)] }, select: { id: true } })),
      switches: aiProjectSwitches,
      dailyLimit: () => settingsService.dailyLimit(),
      ai: { ready: () => aiFeatureService.chatReady(), checkLimits: (userId) => aiFeatureService.checkLimits(userId) },
      jobs: { enqueue: (job) => aiJobs.enqueue(job), get: (id) => aiJobStore.get(id), watch: (kind, subjectId) => aiJobs.watch(kind, subjectId) },
      notify: (n) => notificationService.notify(n),
      audit: auditService,
      userName: async (id) => (await resolveUserNames([id])).get(id) ?? null,
      timeZone: companyTz,
    },
    kpis: {
      service: kpis.service,
      userName: async (id) => (await resolveUserNames([id])).get(id) ?? null,
    },
    // Training Center: learning (staff + Client portal), the Training Center, reports.
    training: {
      learner: training.learner,
      helper: createCourseHelper({ learner: training.learner, enabled: () => settingsService.courseHelperOn(), ai: aiFeatureService, logger: logger.job('training') }),
      manage: training.manage,
      reports: training.reports,
      tracking: { list: training.tracking, reminders: training.courseReminders },
      userName: async (id) => (await resolveUserNames([id])).get(id) ?? null,
    },
    // Employee Appreciation (1.24.0).
    appreciations: { service: appreciations, timeZone: companyTz },
    backups: backups.routes,
    maintenance: { gate: maintenance, status: () => backups.restore.publicStatus() },
    systemUsage: systemUsage.routes,
    sms: smsRoutes,
    // Automatic rules (15 Dec 2026): System Settings → Automatic rules.
    automationRules: { rules: ruleService, options: async (companyIds) => ({ ...(await ruleLookups.options(companyIds)), textsOn: await smsService.textsOn('RULE') }), timeZone: companyTz },
    whatsapp: {
      config: whatsappConfig,
      service: smsService,
      store: smsStore,
      ownPhone: async (userId) => (await prisma.user.findFirst({ where: { id: userId, deletedAt: null }, select: { smsPhone: true } }))?.smsPhone ?? null,
      client: whatsappClient, // Check connection (16 Dec 2026)
      userNames: (ids) => resolveUserNames(ids),
      timeZone: companyTz,
      kick: () => smsKick(),
    },
    emailLog: emailLogRoutes,
    // 1.23 automatic Teams links: Settings → Microsoft Teams, the meeting form's tick and Make Teams link.
    microsoft: {
      connections: microsoftConnections,
      teams: teamsMeetings,
      appUrl: env.APP_URL,
      secureCookies: env.NODE_ENV === 'production',
      canEditMeeting: canManageMeeting, // 1.26: Make Teams link is the organizers'
      getMeeting: (id) => meetingService.getMeeting(id).catch(() => null),
      notify: meetingNotifyService,
      logger,
    },
    meetingTeams: teamsMeetings,
  });

  // Uploaded files at /uploads/<key> (the stored url). Every file gets nosniff + a sandboxing CSP, and
  // non-images download instead of rendering, so an uploaded document can never run script on this origin.
  // 1.23.29 Private file links (modules/files/file-route.ts): a task's or a chat's file opens only through a
  // link signed for someone who can see that task or conversation now (re-checked on every download); a
  // current photo, project picture or company logo as before; any other name 404.
  const { default: fastifyStatic } = await import('@fastify/static');
  const { resolve } = await import('node:path');
  const uploadsRoot = resolve(process.cwd(), env.UPLOAD_DIR);
  mkdirSync(uploadsRoot, { recursive: true });
  // Avatar thumbnails: /uploads/faces/<photo key>.webp, made on first request for a photo from before.
  await registerAvatarFaceRoute(app, avatarFaces);
  const fileAccess = createFileAccess({
    store: createPrismaFileRowsStore(prisma),
    canViewTask: (userId, roles, taskId) => projectAccess.canViewTask(userId, roles, taskId),
    canSeeConversation: (conversationId, userId) => chatService.canUserAccessConversation(conversationId, userId),
    // Files on meetings: anyone who sees the meeting in full may open its files.
    canViewMeeting: (userId, roles, meetingId) => meetingAccess.canViewMeeting(userId, roles, meetingId),
    // 1.23.39 Upload folders: the company in a file's path must be one the person may see.
    companiesOf: (userId) => companyAccess.activeCompanyIds(userId),
  });
  await registerUploads(app, {
    root: uploadsRoot,
    links: fileLinks,
    access: fileAccess,
    // The guard's own account read and 10-second cache (a session ended here is forgotten at once).
    accountState: (userId, o) => authGuard.accountState(userId, o),
    appUrl: env.APP_URL,
    productName: env.PRODUCT_NAME,
    // The Photos tab's small pictures (&small=1 on a file's own link).
    smallCopies: createSmallCopies({
      read: async (key) => (attachmentStorage.read ? attachmentStorage.read(key) : null),
      make: (content) => imageShrinker.toThumbnail(content),
      canMake: () => imageShrinker.status() !== false,
    }),
  });

  // Serve brand assets (logo) so emails can reference a publicly-hosted logo image.
  await app.register(fastifyStatic, {
    root: resolve(process.cwd(), 'assets'),
    prefix: '/email-assets/',
    decorateReply: false,
  });

  // Self-contained installs serve the web app from this server (no nginx in front).
  if (env.WEB_ROOT) {
    await registerWebApp(app, { root: resolve(process.cwd(), env.WEB_ROOT), downloadsDir, siteUrl: env.APP_URL });
    logger.info('Serving the web app', { root: env.WEB_ROOT });
  }

  const realtime = createRealtime(app.server, {
    accessSecret: env.JWT_ACCESS_SECRET,
    // 1.28 stage 1b: a door screen's live connection (its device token; its room only).
    doorAuth: async (token) => {
      const t = await roomDoor.authenticate(token);
      return t ? { tabletId: t.id, roomId: t.roomId } : null;
    },
    corsOrigin: corsOrigin(parseCorsOrigins(env.CORS_ORIGINS)),
    // Handshake re-checks the live account (like the HTTP guard): revoked / suspended sessions are
    // refused and room checks use the current roles, not the ones baked into the token.
    checkSession: async (userId, tokenVersion, sid) => {
      // 1.28: a sign-in ended from Your devices can't connect again.
      if (sid && (await deviceStore.isEnded(sid))) return null;
      const state = await userStateLookup(userId);
      return state && state.active && state.tokenVersion === tokenVersion ? { roles: state.roles } : null;
    },
    // Room authz: a socket may only subscribe to projects its user can view.
    canJoinProject: (userId, roles, projectId) => projectAccess.canViewProject(userId, roles, projectId),
    // companies (MC1 Task 12): sockets sit in their companies' rooms (admins in `admins`), and
    // presence is announced only to the people who share a company (and administrators).
    companiesOf: async (userId, roles) => ({ companyIds: await companyAccess.activeCompanyIds(userId), admin: isAdminRoles(roles) }),
    // Persist last-active on every connect/disconnect (best-effort) for presence + delivered receipts.
    onPresence: (userId) => {
      void prisma.user.update({ where: { id: userId }, data: { lastActiveAt: new Date() } }).catch(() => {});
    },
  });
  // 1.23.4 (review I3): every task, meeting, project or inspection event — from the routes, MICO AI,
  // inspections, the repeat sweeps — means everyone's "My Priorities Today" is read again; chat isn't.
  broadcast = (projectId, event, payload) => {
    if (changesPriorities(event)) {
      dashboardPriorities.changed();
      projectHealth?.changed(projectId); // 1.23.5: that project's health is read again
    }
    realtime.broadcast(projectId, event, payload);
  };
  broadcastToUser = realtime.broadcastToUser;
  roomDoorChanged = (ids) => {
    for (const roomId of ids) realtime.broadcastToDoor(roomId, 'door:changed', { roomId });
  };
  closeDoorScreen = realtime.disconnectTablet;
  // Dec 2026: every live connection (pages and door screens) reads /config again (Meeting rooms on/off).
  configChanged = (payload) => realtime.io.emit('config:changed', payload);
  broadcastToAudience = realtime.broadcastToAudience;
  broadcastPersonal = realtime.broadcastPersonal;
  // A new notification reaches its person's open pages (the bell refreshes; a meeting reminder pops up).
  onNotificationDelivered = (n) =>
    realtime.broadcastToUser(n.userId, 'notification:new', {
      id: n.id, type: n.type, title: n.title, body: n.body, entityType: n.entityType, entityId: n.entityId, createdAt: n.createdAt.toISOString(),
    });
  // Revoked sessions lose their live connections; removed members lose the project's room and
  // its chat channel (SEC-07).
  onSessionsRevoked = (userId) => realtime.disconnectUser(userId);
  onDeviceSessionsEnded = (_userId, familyIds) => {
    for (const sid of familyIds) realtime.disconnectSession(sid);
  };
  onMemberRemoved = async (projectId, userId) => {
    fileAccess.forget(userId); // 1.23.29: their links to the project's files stop at once
    dashboardPriorities.changedFor(userId); // 1.23.4: nothing of the project stays on their priorities
    projectHealth?.changed(projectId); // 1.23.5: its managers and workload may have changed
    realtime.leaveProject(userId, projectId);
    await chatService.removeProjectParticipant(projectId, userId).catch((err) => logger.error('chat participant cleanup failed', { err, projectId, userId }));
  };
  // companies (MC1 Task 12): a change to people's companies (added, removed, a company archived or
  // brought back) or to a project's companies reaches live connections at once — company rooms and
  // presence re-synced, project rooms left (`project:removed`), `companies:changed` to their apps.
  // The companies service (people's companies, archive / unarchive) and the project companies rules
  // (a project's companies changed) call it through these hooks.
  const refreshCompanyAccess = (userIds: string[], projectIds: string[] = []): void => {
    dashboardPriorities.changed(); // 1.23.4: whose projects these are changed — priorities are read again
    projectHealth?.changed(); // 1.23.5: an archived company archives its projects
    // 1.23.29: who may open which files is asked again at once (not within 10 seconds).
    if (projectIds.length) fileAccess.forget();
    else for (const userId of userIds) fileAccess.forget(userId);
    if (userIds.length) void realtime.refreshAccess(userIds).catch((err) => logger.error('realtime: refreshing company access failed', { err, userIds }));
    for (const projectId of projectIds) void realtime.refreshProjectAudience(projectId).catch((err) => logger.error('realtime: refreshing a project’s audience failed', { err, projectId }));
  };
  onCompanyAccessChanged = refreshCompanyAccess;
  onProjectAudienceChanged = (projectId) => refreshCompanyAccess([], [projectId]);

  // On-schedule recurring series: each copy is made on its due date, done or not, shown live on open
  // boards and announced to its people. Hourly, so a copy appears soon after local midnight; one
  // instance runs it at a time, and a task never gets two next copies, so re-runs are harmless.
  // Review fix #14: then an on-completion series whose next copy failed when it was completed (in the last
  // two weeks; never one with a copy anywhere, nor a rule that ended) gets it, shown on open boards as a
  // completion's copy is (no notice), and each repair is logged.
  const runRecurrenceSchedule = () =>
    runExclusive(jobLock, 'recurrence-schedule-sweep', SWEEP_LEASE_MS, () => new Date(), async () => {
      for (const made of await recurrenceService.runSchedule()) {
        await taskSearchIndex.taskChanged(made.id);
        const task = await taskService.getTask(made.id);
        broadcast(task.projectId, 'task:created', task);
        for (const userId of await taskRecipientIds(task.id)) {
          await notificationService.notify({ userId, type: 'TASK_ASSIGNED', title: 'A recurring task is ready', body: taskNoticeBody(task), entityType: 'task', entityId: task.id });
        }
      }
      for (const { headId, copy } of await recurrenceService.repairMissedCopies()) {
        logger.job('recurrence-schedule-sweep').info('repeating task: its missing next copy was made', { taskId: headId, copyId: copy.id });
        // Showing it is best effort: the copy is made; one that can't be shown doesn't stop the others.
        try {
          await taskSearchIndex.taskChanged(copy.id);
          const task = await taskService.getTask(copy.id);
          broadcast(task.projectId, 'task:created', task);
        } catch (err) {
          logger.job('recurrence-schedule-sweep').error('repeating task: a repaired copy could not be shown on open boards', { err, copyId: copy.id });
        }
      }
    }).catch(sweepFailed('recurrence-schedule-sweep', 'recurrence schedule sweep'));
  jobs.every(60 * 60 * 1000, runRecurrenceSchedule);

  // Task search heals what changed without a refresh: every minute the tasks with no entry (made in
  // bulk — a project from a template, a restored backup) or edited since they were read; at startup
  // and every six hours every task whose words changed any other way (a removed comment, a renamed
  // tag) — and an index built with an older version is rebuilt (task-search-sweeps).
  const taskSearchSweeps = startTaskSearchSweeps({ index: taskSearchIndex, lock: jobLock, logger });
  // 1.23: search_index's heals, files never read, files waiting for AI OCR and meaning vectors.
  const searchSweeps = startSearchSweeps({ index: searchIndex, files: fileTexts, semantic: searchSemantic, lock: jobLock, logger });

  // 1.23.39 Upload folders (modules/files/upload-move.ts): at start-up and every 15 minutes, on one instance, every stored
  // file not in its <company>/<YYYY>/<MM>/<uploader>/<type>/ folder yet is copied there, checked (size and
  // checksum), its rows pointed at it and old → new recorded in file_key_aliases; a missing file or a bad copy
  // goes to the Error log and stays where it is. Originals are removed 30 days after their move.
  const uploadMover = createUploadMover({
    store: createPrismaMoveStore(prisma, { uploads: uploadsRoot, training: trainingFilesDirFor(env, process.cwd()) }),
    dirs: { uploads: uploadsRoot, training: trainingFilesDirFor(env, process.cwd()) },
    logger: logger.job('upload-folders'),
    shouldStop: () => jobs.stopping,
  });
  const runUploadFolders = () =>
    // Review: the lease outlasts the longest first move (a big uploads folder); a run hands it back as it ends.
    runExclusive(jobLock, 'upload-folders', 6 * 60 * 60 * 1000, () => new Date(), async () => {
      const moved = await uploadMover.run();
      if (moved.planned) logger.info('Upload folders: files moved into their folders', moved);
      const swept = await uploadMover.sweep();
      if (swept.removed || swept.kept || swept.failed) logger.info('Upload folders: originals kept 30 days removed', swept);
    }).catch(sweepFailed('upload-folders', 'moving uploads into their folders'));
  // Every 15 minutes (nothing to do on most runs): a task or project that moved to another company has its
  // files re-filed soon, so the company check in the path never keeps its people out for long (review I2).
  jobs.every(15 * 60 * 1000, runUploadFolders);

  // 1.22.4 the Error log keeps 30 days: once a day (and at start-up), on one instance, occurrences
  // older than that and rows not seen since go.
  const runErrorLogRetention = () =>
    runExclusive(jobLock, 'error-log-retention', SWEEP_LEASE_MS, () => new Date(), async () => {
      const gone = await errorLog.sweep();
      if (gone.groups || gone.events) logger.info('Error log: old entries removed', { ...gone });
    }).catch(sweepFailed('error-log-retention', 'error log clean-up'));
  jobs.every(24 * 60 * 60 * 1000, runErrorLogRetention);

  // 1.34.1 (review 7 Dec 2026, row 14): sign-in records (refresh tokens, one-time codes, sign-in challenges)
  // that ended more than 7 days ago go once a day (and at start-up), on one instance (auth/sign-in-retention).
  const runSignInRetention = () =>
    runExclusive(jobLock, 'sign-in-retention', SWEEP_LEASE_MS, () => new Date(), async () => {
      const gone = await pruneSignInRecords(prisma);
      if (gone.refreshTokens || gone.codes || gone.challenges) logger.info('Sign-in records: old entries removed', { ...gone });
      // 1.34.1 (review 7 Dec 2026, row 60): daily AI request counts older than 35 days go too (ai/prisma-ai-usage-store).
      const aiDays = await pruneAiUsageDays(prisma, companyTz);
      if (aiDays) logger.info('AI request counts: old days removed', { rows: aiDays });
      await aiFeatureUsage.prune();
      await aiFeedback.prune();
    }).catch(sweepFailed('sign-in-retention', 'sign-in records clean-up'));
  jobs.every(24 * 60 * 60 * 1000, runSignInRetention);

  // Data policy (docs/DATA-POLICY.md, owner 12 Dec 2026): once a day (and at start-up), on one instance, audit log
  // entries older than 1 year, email log entries older than 90 days and old notifications go, 5,000 rows at a time
  // (data-policy/retention). SMS records and everything else the policy doesn't name stay.
  const runDataPolicyRetention = () =>
    runExclusive(jobLock, 'data-policy-retention', SWEEP_LEASE_MS, () => new Date(), async () => {
      const gone = await pruneByDataPolicy(prisma);
      if (gone.auditLogs || gone.emailLogs || gone.notifications || gone.birthdayNotices) logger.info('Data policy: old log entries and notifications removed', { ...gone });
    }).catch(sweepFailed('data-policy-retention', 'data policy clean-up'));
  jobs.every(24 * 60 * 60 * 1000, runDataPolicyRetention);

  // 1.24 Guests: today's external contacts (and any an older server added after a rollback) become guests of
  // their task's company list — once the database answers, then every minute (nothing to do on most runs).
  const runGuestConversionJob = () =>
    runExclusive(jobLock, 'guest-conversion', SWEEP_LEASE_MS, () => new Date(), async () => {
      const done = await runGuestConversion(prisma, (taskId, actorId, opts) => guestService.ensureResponsible(taskId, actorId, opts));
      if (done.rows || done.responsible) logger.info('Guests: external contacts linked to guests', { rows: done.rows, guestsMade: done.guestsMade, responsible: done.responsible });
      if (done.failed) logger.warn('Guests: some external contacts could not be linked yet (tried again next minute)', done.failed);
      for (const taskId of done.tasks) await taskSearchIndex.taskChanged(taskId);
      // Rows and categories an older server left out of step (after a rollback), and the like.
      const healed = await healGuestsAndCategories(prisma);
      if (healedSomething(healed)) logger.info('Guests and categories: brought back in step', healed);
    }).catch(sweepFailed('guest-conversion', 'guests from external contacts'));
  jobs.every(60 * 1000, runGuestConversionJob);

  // 1.23.3 nested checklists: a deleted checklist or item can be restored for 30 days; once a day (and at
  // start-up), on one instance, what was deleted before that goes for good.
  const runChecklistPurge = () =>
    runExclusive(jobLock, 'checklist-purge', SWEEP_LEASE_MS, () => new Date(), async () => {
      const gone = await checklistService.purge();
      if (gone) logger.info('Checklists: deleted items older than 30 days removed', { rows: gone });
    }).catch(sweepFailed('checklist-purge', 'checklist clean-up'));
  jobs.every(24 * 60 * 60 * 1000, runChecklistPurge);

  // Recycle Bin: a deleted task is erased (files and all) once its 60 days are over — at the company
  // midnight that ends them. Hourly, so it goes soon after; one instance at a time, a few at once.
  const runBinErase = () =>
    runExclusive(jobLock, 'recycle-bin-erase', SWEEP_LEASE_MS, () => new Date(), async () => {
      const gone = await binService.sweep();
      if (gone) logger.info('Recycle Bin: tasks erased after 60 days', { tasks: gone });
    }).catch(sweepFailed('recycle-bin-erase', 'Recycle Bin clean-up'));
  jobs.every(60 * 60 * 1000, runBinErase);

  // Bulk changes (review M11): the rows kept for Undo go a day after their window (the Audit log keeps the record).
  const runBulkPrune = () =>
    runExclusive(jobLock, 'bulk-undo-prune', SWEEP_LEASE_MS, () => new Date(), async () => {
      // Review fix #27: repeated-request records past their 24 hours go too, every day (not only now and then
      // when a new request comes in).
      await idempotencyStore
        .purgeExpired(new Date())
        .catch((err) => logger.error('repeated requests: the daily clean-up failed', { err }));
      const { count } = await prisma.taskBulkAction.deleteMany({ where: { undoUntil: { lt: new Date(Date.now() - 24 * 60 * 60 * 1000) } } });
      if (count) logger.info('Bulk changes: Undo records past their window removed', { rows: count });
    }).catch(sweepFailed('bulk-undo-prune', 'bulk change clean-up'));
  jobs.every(24 * 60 * 60 * 1000, runBulkPrune);

  // 1.24.0 (owner, 18 Nov): two-step sign-in starts with every administrator signing in again — their sessions
  // from before end ONCE (session version raised, refresh tokens revoked; recorded so it never repeats). Run
  // before the server takes requests, so a 1.24.0 sign-in is never ended by it. If the database is away now,
  // it is tried again every 10 minutes until it is recorded (staff, managers and clients are never touched).
  const adminSignOutOnce = createAdminSignOutOnce({ prisma, twoStepOn: () => twoStep.state().on });
  const runAdminSignOut = async () => {
    const r = await adminSignOutOnce.run();
    if (r.already || r.waiting) return;
    for (const id of r.userIds) authGuard.forgetUser(id);
    logger.job('two-step sign-in').info('1.24.0: every administrator signs in again (password + code) — their earlier sessions ended once', { admins: r.userIds.length });
  };
  await runAdminSignOut().catch((err) => logger.job('two-step sign-in').warn('1.24.0 administrator sign-out could not run yet; tried again in 10 minutes', { error: err instanceof Error ? err.message : String(err) }));
  jobs.every(10 * 60 * 1000, () => runAdminSignOut().catch(sweepFailed('admin-sign-out-124', 'ending the administrators’ sessions from before 1.24.0')), { name: 'admin-sign-out-124' });

  // Speed (Dec 2026): any saved change makes the reports read again (their shared read is kept 30 s at most).
  app.addHook('onResponse', async (req) => {
    if (req.method !== 'GET' && req.method !== 'HEAD' && req.method !== 'OPTIONS') reportData.clear();
  });

  await app.listen({ port: env.PORT, host: env.HOST });
  // What a restore undone at start left untold (the administrators' bell notice and email, the audit entry).
  void backups.restore.flushNotices().catch((err) => logger.warn('a restore notice could not be sent at start', { err }));
  logger.info('MICO360 Tasks API listening', { port: env.PORT, realtime: true, env: env.NODE_ENV });

  // 1.23.1: a deploy restart (SIGTERM) or Ctrl+C (SIGINT) stops the jobs first (the ones running finish),
  // then the other timers, the server and the Error log's writes, and the database client last — so a
  // restart records nothing in the Error log (lib/shutdown).
  const shutdown = createShutdown({
    markStopping: () => updateWindow.markStopping(),
    stopJobs: () => jobs.stop(),
    stopTimers: () => {
      taskSearchSweeps.stop();
      searchSweeps.stop();
      aiJobs.stop();
      eventLoopWatch.stop();
    },
    // The live connections are closed first (an open one would hold the server's close), and the close
    // waits at most a few seconds: the database client must still disconnect before the deadline.
    closeServer: () =>
      Promise.race([
        (async () => {
          realtime.io.disconnectSockets(true);
          await app.close();
        })(),
        new Promise<void>((resolve) => setTimeout(resolve, 4000).unref()),
      ]),
    flush: async () => {
      await crashMarker.clear();
      await errorLog.settled();
    },
    disconnect: () => prisma.$disconnect(),
    exit: (code) => process.exit(code),
    log: (message, meta) => baseLogger.info(message, meta),
  });
  stopServer = shutdown;
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.once(signal, () => void shutdown(signal));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
