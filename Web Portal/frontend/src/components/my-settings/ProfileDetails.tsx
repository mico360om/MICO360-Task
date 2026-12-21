import { useState } from 'react';
import { roleLabel } from '../../lib/roles';
import { displayName } from '../../lib/my-settings/profile';
import { splitPhone } from '../../lib/sms-phone';

/** "+968 91234567": the country's code, then the number. */
const formatPhone = (e164: string) => {
  const { dial, national } = splitPhone(e164);
  return `+${dial} ${national}`;
};
import { MissingButtons, ProfileBar } from '../profile-setup/ProfileProgress';
import { openProfileGuide, useProfileState } from '../../lib/profile-setup';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { SETTINGS_WIDE_QUERY } from './MySettingsShell';
import { Button } from '../ui/Button';
import { SettingCardTitle } from '../settings-hub/SettingCardTitle';
import { EditProfileDialog } from './EditProfileDialog';
import { useOwnProfile } from './ProfileHeader';
import { useOwnPhoto } from './useOwnPhoto';
import { t } from '../../lib/i18n';

/**
 * Settings → Profile → Your details (My settings v2): what the account holds about the person, one fact per row, with
 * "Edit" for what they may change themselves (name, mobile number, photo). The rest (email, username, role,
 * company; the designation once it has one) is set in User Management — it says so.
 */
export function ProfileDetails({ readOnly = false }: { readOnly?: boolean }) {
  const { user, me, sms, smsSettled } = useOwnProfile();
  const state = useProfileState();
  const wide = useMediaQuery(SETTINGS_WIDE_QUERY, true);
  const photo = useOwnPhoto();
  const [editing, setEditing] = useState<null | 'name' | 'phone'>(null);
  // Complete your profile (21 Dec 2026): the number is always shown (it counts even where no texts go out).
  const showPhone = Boolean(sms) || !smsSettled;
  const rows: { id: string; term: string; value: string | null | undefined; missing?: boolean; ltr?: boolean; edit?: 'name' | 'phone' | 'designation'; note?: string }[] = [
    { id: 'name', term: t('Name'), value: displayName({ ...user, ...(me ?? {}) }), edit: 'name' },
    ...(me
      ? [
          me.jobTitle
            ? { id: 'job', term: t('Designation'), value: me.jobTitle, note: t('Ask an administrator to change it.') }
            : { id: 'job', term: t('Designation'), value: t('Not added'), missing: true, edit: 'designation' as const },
        ]
      : []),
    ...(showPhone && sms ? [{ id: 'phone', term: t('Mobile number'), value: sms?.smsPhone ? formatPhone(sms.smsPhone) : t('Not added'), missing: !sms?.smsPhone, ltr: Boolean(sms?.smsPhone), edit: 'phone' as const }] : []),
    { id: 'email', term: t('Email'), value: user?.email },
    { id: 'username', term: t('Username'), value: user?.username },
    { id: 'role', term: t('Role'), value: t(roleLabel(user?.roles)) },
    ...(me?.companyName ? [{ id: 'company', term: t('Company'), value: me.companyName }] : []),
    ...(me?.departmentName ? [{ id: 'department', term: t('Department'), value: me.departmentName }] : []),
  ];
  const editLabel = (edit: 'name' | 'phone' | 'designation', missing: boolean) =>
    edit === 'designation' ? t('Add designation') : edit === 'name' ? (missing ? t('Add name') : t('Change name')) : missing ? t('Add mobile number') : t('Change mobile number');
  return (
    <section className="card card-pad" aria-labelledby="profile-heading">
      <SettingCardTitle id="profile-heading" icon="user">
        {t('Your details')}</SettingCardTitle>
      {/* On a phone or tablet the page's profile header is only on the list: what is missing shows here too. */}
      {!wide && state && state.missing.length > 0 && !readOnly ? (
        <div data-profile-missing-list className="mb-4 flex flex-col gap-3">
          <ProfileBar state={state} />
          <MissingButtons missing={state.missing} />
        </div>
      ) : null}
      <dl className="divide-y divide-line border-t border-line text-sm">
        {rows.map((r) => (
          <div key={r.id} className="flex min-h-11 items-center justify-between gap-3 py-2">
            <dt className="flex-none text-ink-2">{r.term}</dt>
            <dd className="flex min-w-0 items-center justify-end gap-2">
              <span dir={r.ltr ? 'ltr' : 'auto'} className={`min-w-0 text-end font-medium [overflow-wrap:anywhere] ${r.missing ? 'text-ink-3' : 'text-ink'}`}>{r.value ?? '—'}{r.note ? <span className="block text-xs font-normal text-ink-2">{r.note}</span> : null}</span>
              {r.edit && !readOnly ? (
                <button
                  type="button"
                  onClick={() => (r.edit === 'designation' ? openProfileGuide('designation') : setEditing(r.edit!))}
                  aria-label={editLabel(r.edit, Boolean(r.missing))}
                  className="inline-flex min-h-8 flex-none items-center rounded-md px-2 text-sm font-semibold text-brand hover:bg-brand/10 touch-wide:min-h-11"
                >
                  {r.missing ? t('Add') : t('Change')}
                </button>
              ) : null}
            </dd>
          </div>
        ))}
        <div className="flex min-h-11 items-center justify-between gap-3 py-2">
          <dt className="flex-none text-ink-2">{t('Photo')}</dt>
          <dd className="flex flex-wrap items-center justify-end gap-2">
            {readOnly ? (
              <span className="text-ink">{user?.avatarUrl ? t('Added', undefined, 'photo') : t('None')}</span>
            ) : (
              <>
                <input ref={photo.inputRef} type="file" accept="image/*" hidden onChange={photo.onPick} />
                <Button size="sm" variant="secondary" onClick={photo.choose} loading={photo.busy} className="touch-wide:!min-h-11">
                  {user?.avatarUrl ? t('Change photo') : t('Upload photo')}
                </Button>
                {user?.avatarUrl ? (
                  <Button size="sm" variant="ghost" onClick={() => void photo.remove()} disabled={photo.busy} className="text-danger touch-wide:!min-h-11">
                    {t('Remove')}</Button>
                ) : null}
              </>
            )}
          </dd>
        </div>
      </dl>
      {photo.problem ? <p role="alert" className="mt-2 text-sm font-medium text-danger">{photo.problem}</p> : null}
      {sms?.countryNote ? <p data-sms-country-note role="status" className="mt-2 text-sm text-warning">{sms.countryNote}</p> : null}
      <p className="mt-3 text-xs text-ink-2">{t('Your email, username, role and company are set by your administrator.')}</p>
      {editing && user ? (
        <EditProfileDialog onClose={() => setEditing(null)} user={{ id: user.id, firstName: me?.firstName ?? user.firstName, lastName: me?.lastName ?? user.lastName }} sms={sms} showPhone={showPhone} focus={editing} />
      ) : null}
    </section>
  );
}
