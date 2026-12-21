import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../api/client';
import { usersApi, type ApiUser } from '../../api/users';
import { ME_KEY, updateOwnUser } from '../../lib/own-user';
import { photoUploadProblem } from '../../lib/photo-upload';

/** The person's own photo: pick a file (an input the caller renders), upload, remove — with the problem in words. */
export function useOwnPhoto() {
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The upload under way (or the last one): true when the photo was saved. */
  const last = useRef<Promise<boolean> | null>(null);
  const took = (updated: ApiUser) => {
    // Only what changed: their name stays (the header's initials are the name's), and it shows at once.
    updateOwnUser({ id: updated.id, email: updated.email, username: updated.username, roles: updated.roles, avatarUrl: updated.avatarUrl, ...(updated.firstName !== undefined ? { firstName: updated.firstName, lastName: updated.lastName } : {}) });
    void qc.invalidateQueries({ queryKey: ['users'] });
    void qc.invalidateQueries({ queryKey: ME_KEY });
  };
  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await (last.current = upload(file));
  }
  async function upload(file: File): Promise<boolean> {
    setBusy(true);
    setProblem(null);
    try {
      took(await usersApi(apiClient).uploadAvatar(file));
      return true;
    } catch (err) {
      // A refused file (not a picture, too large) says so.
      setProblem(photoUploadProblem(err));
      return false;
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    setBusy(true);
    setProblem(null);
    try {
      took(await usersApi(apiClient).removeAvatar());
    } catch {
      setProblem('Couldn’t remove the photo. Please try again.');
    } finally {
      setBusy(false);
    }
  }
  return { inputRef, busy, problem, onPick, remove, choose: () => inputRef.current?.click(), saved: () => last.current };
}
