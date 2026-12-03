import * as Application from 'expo-application';
import * as Battery from 'expo-battery';

/** What the heartbeat reports: the app's version ("1.0.0") and the battery (0–100, null when unknown). */
export const appVersion = (): string => `${Application.nativeApplicationVersion ?? '1.0.0'}`;

export async function batteryLevel(): Promise<number | null> {
  try {
    const level = await Battery.getBatteryLevelAsync();
    return level < 0 ? null : Math.round(level * 100);
  } catch {
    return null;
  }
}
