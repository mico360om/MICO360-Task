import * as Application from 'expo-application';

/** The app's version ("1.0.0"), sent when pairing (the website's door page reports itself in its heartbeat). */
export const appVersion = (): string => `${Application.nativeApplicationVersion ?? '1.0.0'}`;
