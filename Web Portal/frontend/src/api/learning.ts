import type { ApiClient } from '../lib/api-client';
import { apiClient } from './client';

/** Learning goals and reminders (staff; owner, 26 Dec 2026). The shapes of backend modules/learning/learning-service.ts. */
export const GOAL_CHOICES = [10, 15, 20] as const;
export type GoalMinutes = (typeof GOAL_CHOICES)[number];
export const FREQUENCIES = ['SMART', 'DAILY', 'WEEKLY', 'OFF'] as const;
export type Frequency = (typeof FREQUENCIES)[number];

export interface LearningSettings {
  on: boolean;
  goalMinutes: GoalMinutes;
  frequency: Frequency;
  remindAt: string;
}
export interface LearningView {
  on: boolean;
  since: string | null;
  goalMinutes: GoalMinutes | null;
  frequency: Frequency;
  remindAt: string;
  wellDone: boolean;
  own: { goalMinutes: GoalMinutes | null; goalOff: boolean; frequency: Frequency | null; remindAt: string | null };
  defaults: Omit<LearningSettings, 'on'>;
  timeIsQuiet: boolean;
  today: { seconds: number; met: boolean };
  week: { day: string; seconds: number; met: boolean; learned: boolean; working: boolean }[];
  streak: number;
  courses: { id: string; title: string; muted: boolean }[];
}
export type LearningPrefs = Partial<LearningView['own'] & { wellDone: boolean }>;
export interface LearningTimeReport {
  from: string;
  to: string;
  since: string | null;
  scope: 'ALL' | 'COMPANIES' | 'TEAM';
  rows: { userId: string; name: string; seconds: number; daysLearned: number; goalDays: number; lastLearnedDay: string | null }[];
}

export function learningApi(client: ApiClient) {
  const data = <T>(p: Promise<{ data: T }>): Promise<T> => p.then((r) => r.data);
  const enc = encodeURIComponent;
  return {
    view: () => data(client.get<{ data: LearningView }>('/training/goal')),
    save: (p: LearningPrefs) => data(client.put<{ data: LearningView }>('/training/goal', p)),
    mute: (courseId: string, muted: boolean) => data(client.put<{ data: LearningView }>(`/training/courses/${enc(courseId)}/reminders`, { muted })),
    /** keepalive: it is sent even as the page closes. */
    time: (lessonId: string, seconds: number) => data(client.post<{ data: { seconds: number; met: boolean } }>(`/training/lessons/${enc(lessonId)}/time`, { seconds }, { keepalive: true })),
    settings: () => data(client.get<{ data: LearningSettings }>('/training/goal/settings')),
    saveSettings: (s: Partial<LearningSettings>) => data(client.put<{ data: LearningSettings }>('/training/goal/settings', s)),
    timeReport: (q: { from: string; to: string; companyId?: string; departmentId?: string; userId?: string }) => {
      const p = new URLSearchParams(Object.entries(q).filter(([, v]) => v));
      return data(client.get<{ data: LearningTimeReport }>(`/training/reports/time${p.size ? `?${p}` : ''}`));
    },
  };
}
export const learning = learningApi(apiClient);
export const LEARNING_KEY = ['training', 'goal'] as const;
export const LEARNING_SETTINGS_KEY = ['training', 'goal-settings'] as const;
