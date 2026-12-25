import { useEffect, useId, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { LIMITS, type ManageCourse } from '../../../api/training';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { fieldClass } from '../../ui/Field';
import { stayOnEnter } from '../../../lib/enter-key';
import { ChoiceGroup, FormRow, ManageDialog } from './ManageDialog';
import { CourseStatusChip, Notice, SectionCard, errorCode, problemText } from './manage-ui';
import { MANAGE_KEY, tc, useCourseCache } from './manage-queries';
import { t as tx } from '../../../lib/i18n';

export type CourseAsk = 'unpublish' | 'archive' | 'delete';

/** The question before Unpublish, Archive or Delete (here and in the Manage list's ⋯ menu: the same words). */
export const ASK_WORDS: Readonly<Record<CourseAsk, { title: (courseTitle: string) => string; confirm: string; tone: 'danger' | 'primary'; body: string }>> = {
  unpublish: {
    title: (t) => tx('Unpublish “{course}”?', { course: t }),
    get confirm() {
      return tx('Unpublish');
    },
    tone: 'primary',
    get body() {
      return tx('It becomes a draft: learners can’t open it until you publish it again. Completions and certificates stay.');
    },
  },
  archive: {
    title: (t) => tx('Archive “{course}”?', { course: t }),
    get confirm() {
      return tx('Archive');
    },
    tone: 'primary',
    get body() {
      return tx('It leaves All courses and can’t be assigned. Completions and certificates stay. Publish it again to bring it back.');
    },
  },
  delete: {
    title: (t) => tx('Delete “{course}”?', { course: t }),
    get confirm() {
      return tx('Delete course');
    },
    tone: 'danger',
    get body() {
      return tx('The draft, its lessons and its files are deleted. This can’t be undone.');
    },
  },
};

/** What Publish says for the course's state (null: nothing to publish). */
function publishLabel(c: ManageCourse): string | null {
  if (c.status === 'DRAFT') return c.publishedAt ? tx('Publish again') : tx('Publish');
  if (c.status === 'ARCHIVED') return tx('Publish again');
  return c.unpublishedChanges ? tx('Publish changes') : null;
}

/**
 * Publish, and the course's state: what stops it being published (a video lesson without its link…), Publish —
 * for a course published before, the author says whether it is a small fix (people keep their progress: completions
 * and certificates stay) or a big change (people who finished it review the changed lessons within N days) — Unpublish, Archive, and
 * Delete for a draft never published. `startPublishing` (the editor opened from the Manage list's "Publish changes" /
 * "Publish again"): the "What kind of change is this?" window opens at once when the course can be published.
 */
export function PublishPanel({ course, startPublishing = false }: { course: ManageCourse; startPublishing?: boolean }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const cache = useCourseCache(course.id);
  const problemsId = useId();
  const label = publishLabel(course);
  const refused = course.publishProblems.length > 0;
  const neverPublished = !course.publishedAt;
  const [asking, setAsking] = useState<CourseAsk | null>(null);
  const [choosing, setChoosing] = useState(() => startPublishing && !!label && !refused && !neverPublished);
  const [busy, setBusy] = useState(false);
  // The editor can open from a cached course that doesn't yet say "unpublished changes"; the window then opens once, when fresh data does.
  const opened = useRef(startPublishing && !!label && !refused && !neverPublished);
  useEffect(() => {
    if (!startPublishing || opened.current || !label || refused || neverPublished) return;
    opened.current = true;
    setChoosing(true);
  }, [startPublishing, label, refused, neverPublished]);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function publish(change?: { change: 'MINOR' | 'MAJOR'; reviewDays?: number }) {
    setBusy(true);
    setProblem(null);
    setDone(null);
    try {
      const next = change ? await tc().publish(course.id, change) : await tc().publish(course.id);
      setChoosing(false);
      setDone(change ? tx('Published as version {version}.', { version: next.version }) : tx('Published. People can now find it, and you can assign it.'));
      cache.setCourse(next);
    } catch (err) {
      if (errorCode(err) === 'CHANGE_KIND_NEEDED') setChoosing(true);
      else setProblem(tx('Couldn’t publish it. {problem}', { problem: problemText(err) }));
    } finally {
      setBusy(false);
    }
  }

  async function act(what: CourseAsk) {
    setBusy(true);
    setProblem(null);
    setDone(null);
    try {
      if (what === 'delete') {
        await tc().deleteCourse(course.id);
        void qc.invalidateQueries({ queryKey: MANAGE_KEY });
        navigate('/training/manage', { replace: true });
        return;
      }
      const next = what === 'unpublish' ? await tc().unpublish(course.id) : await tc().archive(course.id);
      setDone(what === 'unpublish' ? tx('Unpublished: it is a draft again.') : tx('Archived.'));
      setAsking(null);
      cache.setCourse(next);
    } catch (err) {
      setProblem(
        what === 'delete'
          ? tx('Couldn’t delete it. {problem}', { problem: problemText(err) })
          : what === 'archive'
            ? tx('Couldn’t archive it. {problem}', { problem: problemText(err) })
            : tx('Couldn’t unpublish it. {problem}', { problem: problemText(err) }),
      );
      setAsking(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <SectionCard id="tc-ed-publish" title={tx('Publish')}>
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <CourseStatusChip status={course.status} />
          {course.unpublishedChanges ? <Badge tone="info">{tx('Edited since last publish')}</Badge> : null}
          <span className="text-xs text-ink-2">{tx('Version {version}', { version: course.version })}</span>
        </div>
        <p className="text-sm text-ink-2">{tx('{enrolled} taking it · {completed} finished', { enrolled: course.enrolled.toLocaleString('en-US'), completed: course.completed.toLocaleString('en-US') })}</p>
        {done ? <Notice tone="ok">{done}</Notice> : null}
        {problem ? <Notice>{problem}</Notice> : null}
        {refused ? (
          <div id={problemsId} className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-warning">
            <p className="font-semibold">{tx('It can’t be published yet:')}</p>
            <ul className="mt-1 list-disc ps-5">
              {course.publishProblems.map((p) => <li key={p}>{p}</li>)}
            </ul>
          </div>
        ) : null}
        {course.status === 'PUBLISHED' && !course.unpublishedChanges && !done ? <p className="text-sm text-ink-2">{tx('Published. Lesson changes reach learners at once; publish them to say whether they were a minor fix or a major change.')}</p> : null}
        <div className="flex flex-wrap gap-2">
          {label ? (
            <Button
              onClick={() => (neverPublished ? void publish() : setChoosing(true))}
              loading={busy && !asking && !choosing}
              disabled={refused}
              aria-describedby={refused ? problemsId : undefined}
              className="!min-h-[44px]"
            >
              {label}
            </Button>
          ) : null}
          {course.status === 'PUBLISHED' ? (
            <Button variant="secondary" onClick={() => setAsking('unpublish')} className="!min-h-[44px]">{tx('Unpublish')}</Button>
          ) : null}
          {course.status !== 'ARCHIVED' ? (
            <Button variant="secondary" onClick={() => setAsking('archive')} className="!min-h-[44px]">{tx('Archive')}</Button>
          ) : null}
          {course.status === 'DRAFT' && neverPublished ? (
            <Button variant="secondary" onClick={() => setAsking('delete')} className="!min-h-[44px]">{tx('Delete')}</Button>
          ) : null}
        </div>
      </div>
      {choosing ? <ChangeKindDialog course={course} busy={busy} problem={problem} onPublish={(c) => void publish(c)} onClose={() => setChoosing(false)} /> : null}
      {asking ? (
        <ConfirmDialog
          title={ASK_WORDS[asking].title(course.title)}
          confirmLabel={ASK_WORDS[asking].confirm}
          tone={ASK_WORDS[asking].tone}
          busy={busy}
          onConfirm={() => void act(asking)}
          onClose={() => setAsking(null)}
        >
          {ASK_WORDS[asking].body}
        </ConfirmDialog>
      ) : null}
    </SectionCard>
  );
}

/** "What kind of change is this?" — a small fix or a big change (with the days to review in). */
function ChangeKindDialog({ course, busy, problem, onPublish, onClose }: { course: ManageCourse; busy: boolean; problem: string | null; onPublish: (c: { change: 'MINOR' | 'MAJOR'; reviewDays?: number }) => void; onClose: () => void }) {
  const ids = { days: useId(), err: useId() };
  const [kind, setKind] = useState<'MINOR' | 'MAJOR'>('MINOR');
  const [days, setDays] = useState('14');
  const [daysProblem, setDaysProblem] = useState<string | null>(null);
  const submit = () => {
    if (kind === 'MINOR') return onPublish({ change: 'MINOR' });
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1 || n > LIMITS.reviewDaysMax) return setDaysProblem(tx('Give 1 to {most} days.', { most: LIMITS.reviewDaysMax }));
    onPublish({ change: 'MAJOR', reviewDays: n });
  };
  return (
    <ManageDialog title={tx('What kind of change is this?')} eyebrow={course.title} onClose={onClose} onSubmit={submit} submitLabel={tx('Publish')} busy={busy}>
      {problem ? <Notice>{problem}</Notice> : null}
      <p className="text-sm text-ink-2">{tx('Learners already see your edits. Publishing makes this version {version} and says what it means for the {completed} people who completed it.', { version: course.version + 1, completed: course.completed.toLocaleString('en-US') })}</p>
      <ChoiceGroup<'MINOR' | 'MAJOR'>
        legend={tx('Change')}
        name={`${course.id}-change`}
        value={kind}
        onChange={(k) => {
          setKind(k);
          setDaysProblem(null);
        }}
        options={[
          { value: 'MINOR', label: tx('Small fix — people keep their progress'), hint: tx('A typo or a clearer picture: completions and certificates stay as they are.') },
          { value: 'MAJOR', label: tx('Big change — people take it again'), hint: tx('People who finished it go through the changed lessons again. Their certificates stay valid meanwhile.') },
        ]}
      />
      {kind === 'MAJOR' ? (
        <FormRow label={tx('Review within (days)')} htmlFor={ids.days} error={daysProblem} errorId={ids.err} hint={tx('Each person’s review is due this many days from today.')}>
          <input id={ids.days} type="number" inputMode="numeric" min={1} max={LIMITS.reviewDaysMax} value={days} onChange={(e) => setDays(e.target.value)} onKeyDown={stayOnEnter} aria-invalid={daysProblem ? true : undefined} aria-describedby={daysProblem ? ids.err : undefined} className={fieldClass(!!daysProblem, 'w-full sm:w-40')} />
        </FormRow>
      ) : null}
    </ManageDialog>
  );
}
