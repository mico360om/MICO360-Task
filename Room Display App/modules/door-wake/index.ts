import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * Screen-on hours (5 Dec 2026): the alarm that switches the door screen on at the start of the room's hours
 * (Android AlarmManager + a screen wake lock), and showing the door over the lock screen. Missing native side
 * (tests, Expo Go): every call is a harmless no.
 */
interface DoorWakeNative {
  schedule(atMs: number): Promise<string>;
  cancel(): void;
  scheduledAt(): number;
  canExact(): boolean;
  prepare(): Promise<boolean>;
}

const native = requireOptionalNativeModule<DoorWakeNative>('DoorWake');

export const doorWake = {
  /** "exact", "inexact" (Android allows no exact alarm: a few minutes late), or "none" (no native side). */
  schedule: async (atMs: number): Promise<string> => (native ? native.schedule(atMs).catch(() => 'none') : 'none'),
  cancel: (): void => {
    try {
      native?.cancel();
    } catch {
      /* nothing set */
    }
  },
  scheduledAt: (): number => {
    try {
      return native?.scheduledAt() ?? 0;
    } catch {
      return 0;
    }
  },
  prepare: async (): Promise<boolean> => (native ? native.prepare().catch(() => false) : false),
};
