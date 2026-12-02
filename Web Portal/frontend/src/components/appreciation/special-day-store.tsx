import { create } from 'zustand';
import type { AppreciationTheme } from '../../lib/appreciation';
import { useAuthStore } from '../../stores/auth-store';

/**
 * 1.27.0: the small part of the appreciation special day every face needs (the store, whose face is starred, the
 * star) — kept apart from SpecialDay.tsx so the shared Avatar doesn't load the appreciation code with it.
 */
export interface SpecialDay {
  id: string;
  theme: AppreciationTheme;
  /** Who sent it. */
  from: string;
  /** Its day, 'YYYY-MM-DD' (company time). */
  day: string;
  endsAt: string;
}

/** The signed-in person's special day (null: an ordinary day) — one small store every face can read cheaply. */
export const useSpecialDayStore = create<{ day: SpecialDay | null; set: (day: SpecialDay | null) => void }>((set) => ({
  day: null,
  set: (day) => set((s) => (s.day?.id === day?.id && s.day?.endsAt === day?.endsAt ? s : { day })),
}));

/** The name the site writes for a person (as the people lists do). */
const fullName = (u: { firstName?: string | null; lastName?: string | null; username?: string } | null) =>
  u ? `${u.firstName ?? ''} ${u.lastName ?? ''}`.trim() || u.username || '' : '';

/** Is this face the signed-in person's, on their special day? By id when the face knows it, else by name. */
export function useStarredFace(name: string, userId?: string | null): boolean {
  const special = useSpecialDayStore((s) => s.day !== null);
  const me = useAuthStore((s) => s.user);
  if (!special || !me) return false;
  return userId ? userId === me.id : name === fullName(me);
}

/** The gold star on a face (drawn over its corner: the face keeps its size). */
export function FaceStar() {
  return (
    <span data-special-star aria-hidden="true" className="pointer-events-none absolute -bottom-1 -end-1 grid h-3.5 w-3.5 place-items-center rounded-full bg-surface shadow-sm">
      <svg viewBox="0 0 24 24" width="11" height="11" fill="#F59E0B" stroke="#B45309" strokeWidth="1.2" strokeLinejoin="round">
        <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
      </svg>
    </span>
  );
}

