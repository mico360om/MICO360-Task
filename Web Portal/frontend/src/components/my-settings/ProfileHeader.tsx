import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiClient, assetUrl } from '../../api/client';
import { usersApi } from '../../api/users';
import { smsApi } from '../../api/sms';
import { useAuthStore } from '../../stores/auth-store';
import { ME_KEY } from '../../lib/own-user';
import { roleLabel } from '../../lib/roles';
import { t } from '../../lib/i18n';
import { displayName, initialsOf } from '../../lib/my-settings/profile';
import { useProfileState } from '../../lib/profile-setup';
import { MissingButtons, ProfileBar } from '../profile-setup/ProfileProgress';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { SMS_ME_KEY } from '../settings/SmsSettings';
import { EditProfileDialog } from './EditProfileDialog';
import { useOwnPhoto } from './useOwnPhoto';

/** The person's own facts for the page: name, job title, company, phone, and whether texts can reach them here. */
export function useOwnProfile() {
  const user = useAuthStore((s) => s.user);
  const me = useQuery({ queryKey: ME_KEY, queryFn: () => usersApi(apiClient).me(), staleTime: 60_000 });
  const sms = useQuery({ queryKey: SMS_ME_KEY, queryFn: () => smsApi(apiClient).me() });
  const textsAvailable = Boolean(sms.data?.smsAvailable || sms.data?.whatsappAvailable);
  return { user, me: me.data, sms: sms.data, smsSettled: sms.isSuccess || sms.isError, textsAvailable };
}

/**
 * The top of Settings (My settings v2, Dec 2026): the person's photo, name, job title and company, their role, and
 * "Edit profile" (name, photo, mobile number) — and, while something is missing, how complete their profile is and a
 * button for each missing detail (Complete your profile, 21 Dec 2026). The photo changes from a tap on it, too.
 */
export function ProfileHeader({ readOnly = false }: { readOnly?: boolean }) {
  const { user, me, sms } = useOwnProfile();
  const state = useProfileState();
  const photo = useOwnPhoto();
  const [editing, setEditing] = useState<null | 'name' | 'phone'>(null);
  const name = displayName({ ...user, ...(me ?? {}) });
  const facts = [me?.jobTitle, me?.companyName].filter(Boolean).join(' · ');
  const avatar = user?.avatarUrl ? (
    <img src={assetUrl(user.avatarUrl)} alt="" className="h-14 w-14 flex-none rounded-2xl border border-line object-cover sm:h-16 sm:w-16" />
  ) : (
    <span aria-hidden="true" className="grid h-14 w-14 flex-none place-items-center rounded-2xl bg-brand-gradient text-lg font-bold text-white shadow-brand sm:h-16 sm:w-16 sm:text-xl">
      {initialsOf({ ...user, ...(me ?? {}) })}
    </span>
  );
  return (
    <section aria-label={t('Your profile')} data-profile-header className="card card-pad mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-3 sm:gap-4">
        {readOnly ? (
          avatar
        ) : (
          <button type="button" onClick={photo.choose} disabled={photo.busy} aria-label={user?.avatarUrl ? t('Change photo') : t('Add a photo')} className="relative flex-none rounded-2xl focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[rgb(var(--c-brand-text))] disabled:opacity-60">
            {avatar}
            <span aria-hidden="true" className="absolute -bottom-1 -end-1 grid h-6 w-6 place-items-center rounded-full border border-line bg-surface text-ink-2 shadow-soft">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M4 8h3l2-3h6l2 3h3v11H4z" />
                <circle cx="12" cy="13" r="3.5" />
              </svg>
            </span>
          </button>
        )}
        <input ref={photo.inputRef} type="file" accept="image/*" hidden onChange={photo.onPick} />
        <div className="min-w-0">
          <p dir="auto" className="truncate font-display text-lg font-bold text-ink">{name}</p>
          {facts ? <p dir="auto" className="truncate text-sm text-ink-2">{facts}</p> : null}
          <div className="mt-1 flex flex-wrap items-center gap-2">
            <Badge tone="brand">{t(roleLabel(user?.roles))}</Badge>
            <span dir="ltr" className="truncate text-xs text-ink-3">{user?.email}</span>
          </div>
          {photo.busy ? <p className="mt-1 text-xs text-ink-2">{t('Uploading…')}</p> : null}
          {photo.problem ? <p role="alert" className="mt-1 text-xs font-medium text-danger">{t(photo.problem)}</p> : null}
        </div>
      </div>
      {readOnly ? null : (
        <div className="flex flex-col gap-2 sm:items-end">
          <Button variant="secondary" size="sm" onClick={() => setEditing('name')} className="touch-wide:!min-h-11">
            {t('Edit profile')}
          </Button>
        </div>
      )}
      {state && state.missing.length > 0 && !readOnly ? (
        <div data-profile-missing-list className="flex flex-col gap-3 border-t border-line pt-3 sm:basis-full">
          <ProfileBar state={state} />
          <MissingButtons missing={state.missing} />
        </div>
      ) : null}
      {editing && user ? (
        <EditProfileDialog onClose={() => setEditing(null)} user={{ id: user.id, firstName: me?.firstName ?? user.firstName, lastName: me?.lastName ?? user.lastName }} sms={sms} showPhone={!!sms} focus={editing} />
      ) : null}
    </section>
  );
}
