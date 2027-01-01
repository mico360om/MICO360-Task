import { useId, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiClient } from '../../../api/client';
import { BIRTHDAY_KEYS, birthdaysApi, type BirthdayActivity, type BirthdaySettings, type CompanyBirthdayPatch, type CompanyBirthdaySettings, type GreetingPreview, type SavedWording, type Wording } from '../../../api/birthdays';
import { useDebouncedValue } from '../../../hooks/useDebouncedValue';
import { plainText } from '../../../lib/birthday-lists';
import { auditActionWords } from '../../../lib/audit-words';
import { EMAIL_PREVIEW_SANDBOX, emailPreviewDoc } from '../../../lib/email-preview';
import { currentLang, plural, t } from '../../../lib/i18n';
import { Badge } from '../../ui/Badge';
import { Button } from '../../ui/Button';
import { ConfirmDialog } from '../../ui/ConfirmDialog';
import { EmptyState } from '../../ui/EmptyState';
import { fieldClass } from '../../ui/Field';
import { LoadError } from '../../ui/LoadError';
import { SearchableSelect } from '../../ui/SearchableSelect';
import { Segmented } from '../../ui/Segmented';
import { Toggle } from '../../ui/Toggle';
import { Pager, TOUCH, momentWords, problemText } from './parts';

/** What to write, in the language of the field (never translated: each field is for one language). */
const SAMPLE_TITLE = { en: 'Happy birthday, {name}!', ar: 'عيد ميلاد سعيد يا {name}!' } as const;
const EMPTY: Wording = { titleEn: '', bodyEn: '', titleAr: '', bodyAr: '' };
type Notice = (text: string | null, problem?: boolean) => void;

function Section({ title, hint, children, className = '', name }: { title: string; hint?: ReactNode; children: ReactNode; className?: string; name: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={`card card-pad min-w-0 scroll-mt-20 ${className}`} data-birthday-section={name}>
      <h3 id={id} className="text-sm font-semibold text-ink">
        {title}
      </h3>
      {hint ? <p className="mt-0.5 text-xs text-ink-2">{hint}</p> : null}
      <div className="mt-3">{children}</div>
    </section>
  );
}

/** "Omar's 6 close colleagues are told, by bell and phone." */
function whoLine(c: CompanyBirthdaySettings): string {
  const e = c.example;
  if (!e) return t('An example shows here once someone in this company has a birthday.');
  const v = { name: e.firstName };
  if (!e.told) return t('Example: on {name}’s birthday, nobody else is told.', v);
  if (!e.circle) return plural(e.told, { one: 'Example: on {name}’s birthday, {count} colleague is told, by bell.', other: 'Example: on {name}’s birthday, {count} colleagues are told, by bell.' }, v);
  return e.phone
    ? plural(e.told, { one: 'Example: {name}’s {count} close colleague is told, by bell and phone.', other: 'Example: {name}’s {count} close colleagues are told, by bell and phone.' }, v)
    : plural(e.told, { one: 'Example: {name}’s {count} close colleague is told, by bell.', other: 'Example: {name}’s {count} close colleagues are told, by bell.' }, v);
}

function useSaved(onNotice: Notice) {
  const qc = useQueryClient();
  return {
    onSuccess: async () => {
      onNotice(t('Saved.'));
      await Promise.all([BIRTHDAY_KEYS.settings, BIRTHDAY_KEYS.activity].map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
    onError: (e: unknown) => onNotice(problemText(e), true),
  };
}

function WhoIsTold({ s, c, onNotice }: { s: BirthdaySettings; c: CompanyBirthdaySettings; onNotice: Notice }) {
  const api = birthdaysApi(apiClient);
  const saved = useSaved(onNotice);
  const company = useMutation({ mutationFn: (circlePush: boolean) => api.setCompany(c.id, { circlePush }), ...saved });
  const dept = useMutation({ mutationFn: (v: { id: string; circle: boolean | null }) => api.setDepartment(v.id, v.circle), ...saved });
  const [find, setFind] = useState('');
  const name = useId();
  const on = company.isPending ? company.variables : c.circlePush;
  const departments = s.departments.filter((d) => !d.companyId || d.companyId === c.id);
  const different = departments.filter((d) => d.circle !== null).length;
  const text = plainText(find);
  const shown = departments.filter((d) => !text || plainText(d.name).includes(text));
  const choice = (value: boolean, title: string, words: string) => (
    <label className={`flex min-w-0 cursor-pointer items-start gap-2.5 rounded-xl border p-3 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand/40 ${on === value ? 'border-brand bg-brand/[0.05]' : 'border-line hover:border-brand/40'}`}>
      <input type="radio" name={name} className="mt-0.5 h-4 w-4 flex-none accent-brand" checked={on === value} disabled={company.isPending} onChange={() => company.mutate(value)} />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-ink">{title}</span>
        <span className="block text-xs text-ink-2">{words}</span>
      </span>
    </label>
  );
  return (
    <Section name="who" title={t('Who is told')} hint={t('The person always gets their own greeting. This is about their colleagues.')}>
      <fieldset className="grid gap-2 sm:grid-cols-2 lg:grid-cols-1">
        <legend className="sr-only">{t('Who is told in {company}', { company: c.name })}</legend>
        {choice(true, t('Close circle only'), t('Their manager, their department and their project teams.'))}
        {choice(false, t('The whole company'), t('Everyone in the company, quietly: the bell only, never the phone.'))}
      </fieldset>
      <p className="mt-3 rounded-lg bg-ground px-3 py-2 text-sm text-ink" data-birthday-example>
        {whoLine(c)}
      </p>
      {departments.length ? (
        <details className="mt-3" data-birthday-departments open={different > 0 || undefined}>
          <summary className="flex min-h-10 cursor-pointer items-center gap-2 text-sm font-medium text-ink touch-wide:!min-h-11">
            {t('A different choice for a department')}
            {different ? <Badge tone="brand">{different}</Badge> : null}
          </summary>
          <p className="mb-2 text-xs text-ink-2">{t('The department of the person celebrating decides. A shared department’s choice counts in every company.')}</p>
          {departments.length > 8 ? (
            <input
              type="search"
              value={find}
              onChange={(e) => setFind(e.target.value)}
              placeholder={t('Find a department…')}
              aria-label={t('Find a department')}
              className="mb-2 min-h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-ink touch-wide:!min-h-11"
            />
          ) : null}
          <ul className="divide-y divide-line">
            {shown.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2" data-birthday-department={d.name}>
                <div className="min-w-0 flex-1 basis-32">
                  <p className="truncate text-sm text-ink">
                    <bdi>{d.name}</bdi>
                  </p>
                  <p className="text-xs text-ink-2">
                    {plural(d.people, { one: '{count} person', other: '{count} people' })}
                    {d.companyId ? '' : ` · ${t('Shared by every company')}`}
                  </p>
                </div>
                <SearchableSelect
                  className="w-52 max-w-full"
                  ariaLabel={t('Who is told for {department}', { department: d.name })}
                  value={d.circle === null ? 'same' : d.circle ? 'circle' : 'all'}
                  disabled={dept.isPending}
                  onChange={(v) => dept.mutate({ id: d.id, circle: v === 'same' ? null : v === 'circle' })}
                  options={[
                    { value: 'same', label: t('Same as the company') },
                    { value: 'circle', label: t('Close circle only') },
                    { value: 'all', label: t('The whole company') },
                  ]}
                />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Section>
  );
}

function Delivery({ c, onNotice }: { c: CompanyBirthdaySettings; onNotice: Notice }) {
  const set = useMutation({ mutationFn: (p: CompanyBirthdayPatch) => birthdaysApi(apiClient).setCompany(c.id, p), ...useSaved(onNotice) });
  const id = useId();
  const row = (key: 'phone' | 'email' | 'card', title: string, hint: string) => {
    const on = set.isPending && set.variables[key] !== undefined ? set.variables[key]! : c[key];
    return (
      <li className="flex min-h-11 items-center justify-between gap-4 py-2.5" data-birthday-delivery={key}>
        <div className="min-w-0">
          <p className="text-sm font-medium text-ink">{title}</p>
          <p id={`${id}-${key}`} className="text-xs text-ink-2">
            {hint}
          </p>
        </div>
        <Toggle on={on} onChange={() => set.mutate({ [key]: !on })} disabled={set.isPending} label={`${title}: ${c.name}`} describedBy={`${id}-${key}`} />
      </li>
    );
  };
  return (
    <Section name="delivery" title={t('How it is sent')} hint={t('Each person’s own notification settings still count on top of these.')}>
      <ul className="divide-y divide-line">
        <li className="flex min-h-11 items-center justify-between gap-4 py-2.5">
          <div className="min-w-0">
            <p className="text-sm font-medium text-ink">{t('Bell')}</p>
            <p className="text-xs text-ink-2">{t('Every greeting shows in the bell.')}</p>
          </div>
          <Badge tone="success">{t('Always on')}</Badge>
        </li>
        {row('phone', t('Phone'), t('The greeting, and the close circle’s notice, also on their phones.'))}
        {row('email', t('Email'), t('The greeting also goes to the person’s email.'))}
        {row('card', t('Birthday card'), t('A card with the company’s logo and colours, in the greeting email and on the person’s Dashboard.'))}
      </ul>
    </Section>
  );
}

/** One bell or phone notice as it would look. */
function NoticeLook({ where, g, lang, off }: { where: string; g: GreetingPreview; lang: 'en' | 'ar'; off: boolean }) {
  return (
    <div>
      <p className="mb-1 flex items-center gap-2 text-xs font-medium text-ink-2">
        {where}
        {off ? <Badge>{t('Switched off')}</Badge> : null}
      </p>
      <div lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} className={`flex items-start gap-2.5 rounded-xl border border-line bg-surface p-3 text-start ${off ? 'opacity-60' : ''}`}>
        <span aria-hidden="true" className="grid h-9 w-9 flex-none place-items-center rounded-full bg-brand/10 text-lg">
          🎂
        </span>
        <div className="min-w-0">
          <p className="break-words text-sm font-semibold text-ink">{g.title}</p>
          <p className="break-words text-sm text-ink-2">{g.body}</p>
        </div>
      </div>
    </div>
  );
}

function PreviewPanel({ c, wording, builtIn }: { c: CompanyBirthdaySettings; wording: Wording | null; builtIn: number }) {
  const [lang, setLang] = useState<'en' | 'ar'>(currentLang);
  const q = useQuery({
    queryKey: [...BIRTHDAY_KEYS.settings, 'preview', c.id, c.card, c.phone, c.email, wording ?? builtIn],
    queryFn: () => birthdaysApi(apiClient).preview(c.id, wording ? { wording } : { builtIn }),
    retry: false,
    placeholderData: (old) => old,
  });
  const p = q.data;
  const g = p?.[lang];
  return (
    <Section name="preview" title={t('Preview')} hint={t('With a made-up name. Nothing is sent.')}>
      <Segmented<'en' | 'ar'>
        label={t('Preview language')}
        value={lang}
        onPick={setLang}
        className="mb-3"
        options={[
          { value: 'en', label: t('English') },
          { value: 'ar', label: t('Arabic') },
        ]}
      />
      {q.isError ? (
        <p role="alert" className="text-sm text-danger">
          {problemText(q.error, t('Couldn’t make the preview. Try again.'))}
        </p>
      ) : p && g ? (
        <div className="grid gap-3" data-birthday-preview={lang}>
          <div className="flex min-w-0 flex-col gap-3">
            {wording && g.builtIn ? <p className="text-xs text-warning">{lang === 'ar' ? t('Not written in Arabic: people who read Arabic get a built-in greeting.') : t('Not written in English: people who read English get a built-in greeting.')}</p> : null}
            <NoticeLook where={t('Bell')} g={g} lang={lang} off={false} />
            <NoticeLook where={t('Phone')} g={g} lang={lang} off={!p.phone} />
          </div>
          <div className="min-w-0">
            <p className="mb-1 flex items-center gap-2 text-xs font-medium text-ink-2">
              {t('Email')}
              {p.emailOn ? null : <Badge>{t('Switched off')}</Badge>}
              {p.card ? <Badge tone="brand">{t('With the card')}</Badge> : null}
            </p>
            <iframe title={lang === 'ar' ? t('The greeting email in Arabic') : t('The greeting email in English')} sandbox={EMAIL_PREVIEW_SANDBOX} srcDoc={emailPreviewDoc(g.email)} className={`block h-[36rem] w-full rounded-xl border border-line bg-white ${p.emailOn ? '' : 'opacity-60'}`} />
          </div>
        </div>
      ) : (
        <div className="skeleton h-40 rounded-xl" aria-hidden="true" />
      )}
    </Section>
  );
}

/** Title and message in one language, with buttons that put in {name} and {company}. */
function LanguageFields({ lang, w, onChange, limits, idPrefix }: { lang: 'en' | 'ar'; w: Wording; onChange: (w: Wording) => void; limits: BirthdaySettings['limits']; idPrefix: string }) {
  const [titleKey, bodyKey] = lang === 'en' ? (['titleEn', 'bodyEn'] as const) : (['titleAr', 'bodyAr'] as const);
  const title = useRef<HTMLInputElement>(null);
  const body = useRef<HTMLTextAreaElement>(null);
  const last = useRef<'title' | 'body'>('title');
  const insert = (word: string) => {
    const el = last.current === 'title' ? title.current : body.current;
    const key = last.current === 'title' ? titleKey : bodyKey;
    const from = el?.selectionStart ?? w[key].length;
    const to = el?.selectionEnd ?? from;
    onChange({ ...w, [key]: `${w[key].slice(0, from)}${word}${w[key].slice(to)}` });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(from + word.length, from + word.length);
    });
  };
  const dir = lang === 'ar' ? 'rtl' : 'ltr';
  const count = (key: keyof Wording, most: number) => {
    const n = [...w[key]].length;
    return <span className={`text-xs tabular-nums ${n > most ? 'font-medium text-danger' : 'text-ink-2'}`}>{t('{count} of {most}', { count: n, most }, 'letters')}</span>;
  };
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <legend className="float-start text-sm font-semibold text-ink">{lang === 'en' ? t('English') : t('Arabic')}</legend>
        <span className="flex gap-1.5">
          {(['{name}', '{company}'] as const).map((word) => (
            <button key={word} type="button" onClick={() => insert(word)} className={`min-h-8 rounded-md border border-line px-2 text-xs text-ink-2 transition-colors hover:border-brand/40 hover:text-ink ${TOUCH}`}>
              {word === '{name}' ? t('+ Name') : t('+ Company')}
            </button>
          ))}
        </span>
      </div>
      <label htmlFor={`${idPrefix}-${lang}-title`} className="flex items-center justify-between text-xs font-medium text-ink-2">
        {t('Title')}
        {count(titleKey, limits.title)}
      </label>
      <input
        ref={title}
        id={`${idPrefix}-${lang}-title`}
        dir={dir}
        lang={lang}
        value={w[titleKey]}
        onFocus={() => (last.current = 'title')}
        onChange={(e) => onChange({ ...w, [titleKey]: e.target.value })}
        className={fieldClass([...w[titleKey]].length > limits.title, 'w-full')}
        placeholder={SAMPLE_TITLE[lang]}
      />
      <label htmlFor={`${idPrefix}-${lang}-body`} className="flex items-center justify-between text-xs font-medium text-ink-2">
        {t('Message')}
        {count(bodyKey, limits.body)}
      </label>
      <textarea
        ref={body}
        id={`${idPrefix}-${lang}-body`}
        dir={dir}
        lang={lang}
        rows={3}
        value={w[bodyKey]}
        onFocus={() => (last.current = 'body')}
        onChange={(e) => onChange({ ...w, [bodyKey]: e.target.value })}
        className={fieldClass([...w[bodyKey]].length > limits.body, 'w-full resize-y')}
      />
    </fieldset>
  );
}

/** A greeting in the list: in the reader's language when it is written in it. */
const firstOf = (w: Wording) => (w.titleEn && (currentLang() === 'en' || !w.titleAr) ? { title: w.titleEn, body: w.bodyEn } : { title: w.titleAr, body: w.bodyAr });

function Greeting({ s, c, onNotice }: { s: BirthdaySettings; c: CompanyBirthdaySettings; onNotice: Notice }) {
  const api = birthdaysApi(apiClient);
  const saved = useSaved(onNotice);
  const id = useId();
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const [draft, setDraft] = useState<Wording>(EMPTY);
  const [looking, setLooking] = useState<string | null>(null);
  const [builtIn, setBuiltIn] = useState(0);
  const [removing, setRemoving] = useState<SavedWording | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const settled = useDebouncedValue(draft, 500);
  const save = useMutation({
    mutationFn: () => (editing === 'new' ? api.addWording(c.id, draft) : api.editWording(editing!, draft)),
    onSuccess: async (w) => {
      setEditing(null);
      setProblem(null);
      setLooking(w.id);
      await saved.onSuccess();
    },
    onError: (e) => setProblem(problemText(e)),
  });
  const remove = useMutation({
    mutationFn: (wid: string) => api.removeWording(wid),
    onSuccess: async () => {
      setRemoving(null);
      await saved.onSuccess();
    },
  });
  const box = useRef<HTMLDivElement>(null);
  /** The preview is under a long list on a narrow window: brought into view when its top isn't on the screen. */
  const showPreview = () => {
    const el = box.current?.querySelector('[data-birthday-section="preview"]');
    const top = el?.getBoundingClientRect().top ?? 0;
    if (el && (top < 0 || top > window.innerHeight * 0.6)) el.scrollIntoView?.({ block: 'start', behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };
  const edit = (w: SavedWording | null) => write(w ?? EMPTY, w?.id ?? 'new');
  /** Opens the form with these words (a built-in greeting's: a copy, saved as the company's own). */
  const write = (w: Wording, as: string) => {
    setProblem(null);
    setDraft({ titleEn: w.titleEn, bodyEn: w.bodyEn, titleAr: w.titleAr, bodyAr: w.bodyAr });
    setEditing(as);
  };
  // While typing: a whole language at least, else the server would only say what is still missing.
  const whole = !!((settled.titleEn.trim() && settled.bodyEn.trim() && !settled.titleAr.trim() === !settled.bodyAr.trim()) || (settled.titleAr.trim() && settled.bodyAr.trim() && !settled.titleEn.trim() === !settled.bodyEn.trim()));
  const picked = c.wordings.find((w) => w.id === looking) ?? c.wordings[0];
  const previewed: Wording | null = editing ? (whole ? settled : null) : picked ? { titleEn: picked.titleEn, bodyEn: picked.bodyEn, titleAr: picked.titleAr, bodyAr: picked.bodyAr } : null;
  // Beside "Who is told": the greeting with its preview under it; on a very wide window the preview has its own column.
  return (
    <div ref={box} className="flex min-w-0 flex-col gap-4 2xl:contents">
      <Section
        name="greeting"
        title={t('Birthday greeting')}
        hint={c.wordings.length > 1 ? t('These greetings take turns, one for each person.') : c.wordings.length ? t('Everyone gets this greeting. Add more and they take turns.') : t('These built-in greetings take turns, one for each person. Once you save your own, only yours are used.')}
      >
        <ul className="flex flex-col gap-2" data-birthday-wordings={c.wordings.length ? 'own' : 'built-in'}>
          {c.wordings.length
            ? c.wordings.map((w) => {
                const f = firstOf(w);
                const on = !editing && picked?.id === w.id;
                return (
                  <li key={w.id} className={`rounded-xl border p-3 ${on ? 'border-brand/50 bg-brand/[0.04]' : 'border-line'}`} data-birthday-wording={f.title}>
                    <p dir="auto" className="break-words text-sm font-medium text-ink">{f.title}</p>
                    <p dir="auto" className="break-words text-sm text-ink-2">{f.body}</p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                      {w.titleEn ? <Badge>{t('English')}</Badge> : null}
                      {w.titleAr ? <Badge>{t('Arabic')}</Badge> : null}
                      <span className="ms-auto flex flex-wrap gap-1">
                        <Button size="sm" variant="ghost" className={TOUCH} aria-pressed={on} aria-label={t('Preview “{title}”', { title: f.title })} onClick={() => { setEditing(null); setLooking(w.id); showPreview(); }}>
                          {t('Preview')}
                        </Button>
                        <Button size="sm" variant="ghost" className={TOUCH} aria-label={t('Edit “{title}”', { title: f.title })} onClick={() => edit(w)}>
                          {t('Edit')}
                        </Button>
                        <Button size="sm" variant="ghost" className={`!text-danger ${TOUCH}`} aria-label={t('Remove “{title}”', { title: f.title })} onClick={() => setRemoving(w)}>
                          {t('Remove')}
                        </Button>
                      </span>
                    </div>
                  </li>
                );
              })
            : editing
              ? null
              : s.builtIn.map((w, i) => {
                  const f = firstOf(w);
                  const on = i === builtIn;
                  return (
                    <li key={w.titleEn} className={`rounded-xl border p-3 ${on ? 'border-brand/50 bg-brand/[0.04]' : 'border-line'}`}>
                      <p dir="auto" className="break-words text-sm font-medium text-ink">{f.title}</p>
                      <p dir="auto" className="mt-0.5 break-words text-sm text-ink-2">{f.body}</p>
                      <div className="mt-2 flex flex-wrap justify-end gap-1">
                        <Button size="sm" variant="ghost" className={TOUCH} aria-pressed={on} aria-label={t('Preview “{title}”', { title: f.title })} onClick={() => { setBuiltIn(i); showPreview(); }}>
                          {t('Preview')}
                        </Button>
                        <Button size="sm" variant="ghost" className={TOUCH} aria-label={t('Use “{title}” as a start', { title: f.title })} onClick={() => write(w, 'new')}>
                          {t('Use as a start')}
                        </Button>
                      </div>
                    </li>
                  );
                })}
        </ul>
        {editing ? (
          <form
            className={`flex flex-col gap-4 ${c.wordings.length ? 'mt-3 rounded-xl border border-line bg-ground/50 p-3' : ''}`}
            data-birthday-wording-form
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate();
            }}
          >
            <p className="text-xs text-ink-2">{t('Plain text. A language left empty uses a built-in greeting.')}</p>
            <LanguageFields lang="en" w={draft} onChange={(w) => { setProblem(null); setDraft(w); }} limits={s.limits} idPrefix={id} />
            <LanguageFields lang="ar" w={draft} onChange={(w) => { setProblem(null); setDraft(w); }} limits={s.limits} idPrefix={id} />
            {problem ? (
              <p role="alert" className="text-sm text-danger">
                {problem}
              </p>
            ) : null}
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" className={TOUCH} disabled={save.isPending} onClick={() => setEditing(null)}>
                {t('Cancel')}
              </Button>
              <Button type="submit" className={TOUCH} loading={save.isPending} data-shortcut-save>
                {t('Save greeting')}
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="secondary" className={`mt-3 ${TOUCH}`} disabled={c.wordings.length >= s.limits.perCompany} onClick={() => edit(null)}>
            {c.wordings.length ? t('Add another greeting') : t('Write your own greeting')}
          </Button>
        )}
      </Section>
      <PreviewPanel c={c} wording={previewed} builtIn={builtIn} />
      {removing ? (
        <ConfirmDialog
          title={t('Remove this greeting?')}
          confirmLabel={t('Remove')}
          keepLabel={t('Cancel')}
          busy={remove.isPending}
          error={remove.isError ? problemText(remove.error) : null}
          onConfirm={() => remove.mutate(removing.id)}
          onClose={() => {
            remove.reset();
            setRemoving(null);
          }}
        >
          {c.wordings.length === 1 ? t('It is the only one: the built-in greetings are used again.') : t('The other greetings go on taking turns.')}
        </ConfirmDialog>
      ) : null}
    </div>
  );
}

/** What a change was, in a few words (null: the action says it all). */
export function activityDetail(r: BirthdayActivity['rows'][number]): string | null {
  const v = r.newValue ?? {};
  const onOff = (on: unknown) => (on ? t('On') : t('Off'));
  if (r.action === 'company.birthday_circle_push') return v.circlePush ? t('Close circle only') : t('The whole company');
  if (r.action === 'department.birthday_circle') return v.circle === null || v.circle === undefined ? t('Same as the company') : v.circle ? t('Close circle only') : t('The whole company');
  if (r.action === 'company.birthday_settings') {
    if ('phone' in v) return `${t('Phone')}: ${onOff(v.phone)}`;
    if ('email' in v) return `${t('Email')}: ${onOff(v.email)}`;
    return `${t('Birthday card')}: ${onOff(v.card)}`;
  }
  if (r.action === 'birthday.ask') return typeof v.asked === 'number' ? plural(v.asked, { one: '{count} person', other: '{count} people' }) : null;
  if (r.action === 'birthday.declined') return v.declined ? t('Prefers not to say') : t('Back on the list');
  const w = (r.newValue ?? r.oldValue) as Partial<Wording> | null;
  const title = w?.titleEn || w?.titleAr;
  return title ? `“${title}”` : null;
}

function Activity() {
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: [...BIRTHDAY_KEYS.activity, page], queryFn: () => birthdaysApi(apiClient).activity(page), placeholderData: (old) => old });
  const d = q.data;
  const pages = d ? Math.max(1, Math.ceil(d.total / d.pageSize)) : 1;
  return (
    <Section name="activity" title={t('Activity')} hint={t('Who changed what here, newest first.')}>
      {q.isError ? <LoadError what={t('the activity')} onRetry={() => void q.refetch()} /> : null}
      {q.isLoading ? <div className="skeleton h-24 rounded-xl" aria-hidden="true" /> : null}
      {d && !d.rows.length ? <EmptyState bare compact title={t('No changes yet')} /> : null}
      {d?.rows.length ? (
        <ul className="grid gap-x-8 lg:grid-cols-2" data-birthday-activity>
          {d.rows.map((r) => {
            const detail = activityDetail(r);
            return (
              <li key={r.id} className="min-w-0 border-b border-line py-2.5">
                <p className="break-words text-sm text-ink">
                  <span className="font-medium">{auditActionWords(r.action)}</span>
                  {r.about ? <> · <bdi>{r.about}</bdi></> : null}
                  {detail ? <span className="text-ink-2"> · <bdi>{detail}</bdi></span> : null}
                </p>
                <p className="text-xs text-ink-2">
                  <bdi>{r.who ?? t('Someone who left')}</bdi> · {momentWords(r.at, d.zone)}
                </p>
              </li>
            );
          })}
        </ul>
      ) : null}
      {d ? <Pager page={page} pages={pages} from={(page - 1) * d.pageSize + 1} to={Math.min(page * d.pageSize, d.total)} total={d.total} onPage={setPage} /> : null}
    </Section>
  );
}

/** Settings (administrators): who is told, how it is sent, the greeting with its preview, and what was changed. */
export function SettingsTab({ onNotice }: { onNotice: Notice }) {
  const q = useQuery({ queryKey: BIRTHDAY_KEYS.settings, queryFn: () => birthdaysApi(apiClient).settings() });
  const [pick, setPick] = useState('');
  const s = q.data;
  const c = s?.companies.find((x) => x.id === pick) ?? s?.companies[0];
  if (q.isError) return <LoadError what={t('the birthday settings')} onRetry={() => void q.refetch()} />;
  if (!s) return <div className="skeleton h-64 rounded-xl" aria-hidden="true" />;
  return (
    <div className="flex flex-col gap-4" data-birthday-settings-tab>
      {c ? (
        <>
          {s.companies.length > 1 ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm text-ink-2">{t('Settings for')}</span>
              <SearchableSelect className="w-full sm:w-72" ariaLabel={t('Company')} value={c.id} onChange={setPick} options={s.companies.map((x) => ({ value: x.id, label: x.name, hint: plural(x.people, { one: '{count} person', other: '{count} people' }) }))} />
            </div>
          ) : null}
          <div key={c.id} className="grid items-start gap-4 md:grid-cols-2 2xl:grid-cols-3">
            <div className="flex min-w-0 flex-col gap-4">
              <WhoIsTold s={s} c={c} onNotice={onNotice} />
              <Delivery c={c} onNotice={onNotice} />
            </div>
            <Greeting s={s} c={c} onNotice={onNotice} />
          </div>
        </>
      ) : (
        <EmptyState compact title={t('No companies yet')} />
      )}
      <Activity />
    </div>
  );
}
