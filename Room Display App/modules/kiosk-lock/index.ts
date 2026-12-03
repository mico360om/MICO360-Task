import { requireOptionalNativeModule } from 'expo-modules-core';

/**
 * The kiosk lock (Android lock-task mode) — only active on a tablet set up with this app as its device owner
 * (SETUP.md). Missing native side (tests, Expo Go): every call is a harmless no.
 */
interface KioskLockNative {
  isDeviceOwner(): boolean;
  isLocked(): boolean;
  start(): Promise<boolean>;
  leave(): Promise<boolean>;
}

const native = requireOptionalNativeModule<KioskLockNative>('KioskLock');

export const kioskLock = {
  isDeviceOwner: (): boolean => {
    try {
      return native?.isDeviceOwner() ?? false;
    } catch {
      return false;
    }
  },
  isLocked: (): boolean => {
    try {
      return native?.isLocked() ?? false;
    } catch {
      return false;
    }
  },
  start: async (): Promise<boolean> => (native ? native.start().catch(() => false) : false),
  leave: async (): Promise<boolean> => (native ? native.leave().catch(() => false) : false),
};
