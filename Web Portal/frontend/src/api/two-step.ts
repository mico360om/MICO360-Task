import type { ApiClient } from '../lib/api-client';
import { msg } from '../lib/i18n';

/** 1.24 two-step sign-in for administrators and (12 Dec 2026) company Managers: its state, for Settings → Security and the red banner. */
export interface TwoStepStatus {
  on: boolean;
  /** Why it is off: ADMIN_TWO_STEP=off on the server, or no email at all. */
  reason: null | 'switched-off' | 'email-not-set-up';
  trustedBrowsers: number;
  /** Until when this browser skips the code (ISO), or null. */
  thisBrowserTrustedUntil: string | null;
  /** More SMS (12 Dec 2026): "Send my sign-in code by" — null when the server sends codes by email only. */
  codeBy?: CodeByOffer | null;
}

/** The SMS choice is shown only while SMS can take it (owner rule); disabled, with a hint, without a mobile number. */
export interface CodeByOffer {
  smsShown: boolean;
  smsAllowed: boolean;
  /** WhatsApp (15 Dec 2026): shown only while WhatsApp is on, its sign-in kind on and a sign-in template is named. */
  whatsappShown?: boolean;
  /** Left out: allowed when the person has a mobile number (like SMS). */
  whatsappAllowed?: boolean;
  choice: CodeBy;
  phone: string | null;
  hint: string | null;
}

/** How the sign-in code goes. */
export type CodeBy = 'EMAIL' | 'SMS' | 'WHATSAPP';

export const TWO_STEP_KEY = ['two-step'] as const;

/** Who gets the code, in one sentence (Settings → Security and the sign-in page; owner, 12 Dec 2026). */
export const TWO_STEP_WHO = msg('Admins and Managers get a code by email when they sign in on a new browser.');

/** Under /auth: the browser's trusted-browser cookie (httpOnly) goes with them. */
export function twoStepApi(client: ApiClient) {
  return {
    status: () => client.get<{ data: TwoStepStatus }>('/auth/two-step', { credentials: 'include' }).then((r) => r.data),
    setCodeBy: (by: CodeBy) => client.put<{ data: CodeByOffer }>('/auth/two-step/code-by', { by }).then((r) => r.data),
    forgetAll: () => client.post<{ data: { forgotten: number } }>('/auth/two-step/forget', undefined, { credentials: 'include' }).then((r) => r.data),
  };
}
