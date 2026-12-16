import { useContext, useId, useState } from 'react';
import type {
  ActionType,
  DateFrom,
  DueIs,
  FieldOp,
  NotifyGroup,
  RuleAction,
  RuleConditions,
  RuleOptions,
  RulePriority,
  RuleStatus,
  RuleTrigger,
  ScheduleEvery,
  TriggerType,
} from '../../api/automation-rules';
import {
  ACTION_GROUPS,
  APPROVAL_STEP_CHOICES,
  CONDITION_CHOICES,
  DATE_FROM_CHOICES,
  DUE_CHOICES,
  FIELD_OP_CHOICES,
  GROUP_CHOICES,
  MAX_CHECKLIST_ITEMS,
  MAX_FIELD_CONDITIONS,
  newAction,
  newTrigger,
  PRIORITY_CHOICES,
  splitNames,
  STATUS_CHOICES,
  TEXT_MESSAGE_MAX,
  TRIGGER_GROUPS,
  WEEKDAY_CHOICES,
  type ConditionKind,
} from '../../lib/automation-rule-words';
import { actionText } from '../../lib/automation-rule-text';
import { t } from '../../lib/i18n';
import { fieldClass } from '../ui/Field';
import { HowSent, MessageField, RuleMessageContext } from './RuleMessageField';

/**
 * Automatic rules (16 Dec 2026): the rule form's blocks — the "When" fields, the "Only if" rows and the "Do" fields.
 * Each reads like part of a sentence; every choice is a plain select, checkbox or text box (keyboard and phone friendly).
 */

export const TOUCH = 'touch-wide:min-h-11';
export const checkClass = 'h-4 w-4 shrink-0 cursor-pointer accent-brand touch-wide:h-6 touch-wide:w-6';
const label = 'grid gap-1 text-sm';
const caption = 'font-medium text-ink';

type Person = { id: string; name: string };
type Project = { id: string; name: string };

/** People chosen from a list: chips with a Remove button, and a menu to add one more. */
export function PeoplePicker({ label: text, people, value, onChange }: { label: string; people: Person[]; value: string[]; onChange: (ids: string[]) => void }) {
  const id = useId();
  const nameOf = (u: string) => people.find((p) => p.id === u)?.name ?? t('Someone no longer here');
  return (
    <div className="grid gap-1 text-sm">
      <label htmlFor={id} className={caption}>{text}</label>
      {value.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={text}>
          {value.map((u) => (
            <li key={u} className="inline-flex items-center gap-1 rounded-full bg-ground px-2.5 py-0.5">
              {nameOf(u)}
              <button type="button" className={`rounded-full px-1 text-ink-2 hover:text-danger ${TOUCH}`} aria-label={t('Remove {name}', { name: nameOf(u) })} onClick={() => onChange(value.filter((x) => x !== u))}>
                ×
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <select id={id} className={fieldClass()} value="" onChange={(e) => e.target.value && onChange([...value, e.target.value])}>
        <option value="">{t('Add a person…')}</option>
        {people.filter((p) => !value.includes(p.id)).map((p) => (
          <option key={p.id} value={p.id} dir="auto">{p.name}</option>
        ))}
      </select>
    </div>
  );
}

function PersonSelect({ text, people, value, onChange, none }: { text: string; people: Person[]; value: string | null; onChange: (id: string) => void; none?: string }) {
  return (
    <label className={`${label} max-w-sm`}>
      <span className={caption}>{text}</span>
      <select className={fieldClass()} value={value ?? ''} onChange={(e) => onChange(e.target.value)}>
        <option value="">{none ?? t('Pick a person…')}</option>
        {people.map((p) => (
          <option key={p.id} value={p.id} dir="auto">{p.name}</option>
        ))}
      </select>
    </label>
  );
}

function Checks<T extends string>({ legend, choices, value, onChange }: { legend: string; choices: { value: T; label: string }[]; value: T[]; onChange: (v: T[]) => void }) {
  const id = useId();
  return (
    <div className="grid gap-1 text-sm">
      <span className="sr-only" id={id}>{legend}</span>
      <div className="flex flex-wrap gap-x-4 gap-y-1" role="group" aria-labelledby={id}>
        {choices.map((c) => (
          <label key={c.value} className={`flex items-center gap-2 ${TOUCH}`}>
            <input type="checkbox" className={checkClass} checked={value.includes(c.value)} onChange={() => onChange(value.includes(c.value) ? value.filter((x) => x !== c.value) : [...value, c.value])} />
            {t(c.label)}
          </label>
        ))}
      </div>
    </div>
  );
}

const num = (v: number) => (Number.isNaN(v) ? '' : v);

/** A custom field picked by name (a free name is allowed for fields added later). */
function FieldNameInput({ text, value, onChange, fields, listId }: { text: string; value: string; onChange: (v: string) => void; fields: RuleOptions['fields']; listId: string }) {
  return (
    <label className={`${label} min-w-40 flex-1`}>
      <span className={caption}>{text}</span>
      <input className={fieldClass()} maxLength={60} value={value} onChange={(e) => onChange(e.target.value)} list={listId} placeholder={fields[0]?.name ?? t('Field name')} />
    </label>
  );
}

// ── When ────────────────────────────────────────────────────────────────────

export function TriggerFields({ trigger: tr, onChange, fields, fieldListId }: { trigger: RuleTrigger; onChange: (t: RuleTrigger) => void; fields: RuleOptions['fields']; fieldListId: string }) {
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <label className={`${label} min-w-56 flex-1`}>
          <span className={caption}>{t('This happens')}</span>
          <select className={fieldClass()} value={tr.type} onChange={(e) => onChange(newTrigger(e.target.value as TriggerType))} data-rule-trigger>
            {TRIGGER_GROUPS.map((g) => (
              <optgroup key={g.label} label={t(g.label)}>
                {g.choices.map((c) => (
                  <option key={c.value} value={c.value}>{t(c.label)}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {tr.type === 'STATUS_CHANGED' ? (
          <label className={label}>
            <span className={caption}>{t('Status')}</span>
            <select className={fieldClass()} value={tr.status} onChange={(e) => onChange({ ...tr, status: e.target.value as RuleStatus })}>
              {STATUS_CHOICES.map((c) => (
                <option key={c.value} value={c.value}>{t(c.label)}</option>
              ))}
            </select>
          </label>
        ) : null}
        {tr.type === 'OVERDUE' || tr.type === 'DUE_SOON' || tr.type === 'STALE' || tr.type === 'APPROVAL_WAITING' ? (
          <label className={`${label} w-36`}>
            <span className={caption}>
              {tr.type === 'OVERDUE' ? t('Overdue by (days)') : tr.type === 'DUE_SOON' ? t('Due in (days; 0 = today)') : tr.type === 'STALE' ? t('No update for (days)') : t('Waiting for (days)')}
            </span>
            <input
              type="number"
              min={tr.type === 'DUE_SOON' ? 0 : 1}
              max={tr.type === 'APPROVAL_WAITING' ? 90 : 365}
              className={fieldClass()}
              value={num(tr.days)}
              onChange={(e) => onChange({ ...tr, days: e.target.valueAsNumber })}
              data-rule-days
            />
          </label>
        ) : null}
        {tr.type === 'OVERDUE' ? (
          <label className={`flex items-center gap-2 self-end text-sm ${TOUCH}`}>
            <input type="checkbox" className={checkClass} checked={tr.workingDays} onChange={(e) => onChange({ ...tr, workingDays: e.target.checked })} />
            {t('Count working days only')}
          </label>
        ) : null}
        {tr.type === 'PRIORITY_CHANGED' ? (
          <label className={label}>
            <span className={caption}>{t('Changes to')}</span>
            <select className={fieldClass()} value={tr.to ?? ''} onChange={(e) => onChange({ ...tr, to: (e.target.value || null) as RulePriority | null })}>
              <option value="">{t('Any priority')}</option>
              {PRIORITY_CHOICES.map((c) => (
                <option key={c.value} value={c.value}>{t(c.label)}</option>
              ))}
            </select>
          </label>
        ) : null}
        {tr.type === 'APPROVAL' ? (
          <label className={label}>
            <span className={caption}>{t('Step')}</span>
            <select className={fieldClass()} value={tr.step} onChange={(e) => onChange({ ...tr, step: e.target.value as typeof tr.step })}>
              {APPROVAL_STEP_CHOICES.map((c) => (
                <option key={c.value} value={c.value}>{t(c.label)}</option>
              ))}
            </select>
          </label>
        ) : null}
        {tr.type === 'FIELD_CHANGED' ? (
          <>
            <FieldNameInput text={t('Custom field')} value={tr.field} onChange={(v) => onChange({ ...tr, field: v })} fields={fields} listId={fieldListId} />
            <label className={`${label} min-w-40 flex-1`}>
              <span className={caption}>{t('To (optional)')}</span>
              <input className={fieldClass()} maxLength={200} value={tr.value ?? ''} onChange={(e) => onChange({ ...tr, value: e.target.value || null })} placeholder={t('Any value')} />
            </label>
          </>
        ) : null}
        {tr.type === 'SCHEDULE' ? (
          <>
            <label className={label}>
              <span className={caption}>{t('Every')}</span>
              <select className={fieldClass()} value={tr.every} onChange={(e) => onChange({ ...tr, every: e.target.value as ScheduleEvery })} data-rule-every>
                <option value="DAY">{t('day')}</option>
                <option value="WEEK">{t('week')}</option>
                <option value="MONTH">{t('month')}</option>
              </select>
            </label>
            {tr.every === 'WEEK' ? (
              <label className={label}>
                <span className={caption}>{t('On')}</span>
                <select className={fieldClass()} value={String(tr.weekday)} onChange={(e) => onChange({ ...tr, weekday: Number(e.target.value) })}>
                  {WEEKDAY_CHOICES.map((c) => (
                    <option key={c.value} value={c.value}>{t(c.label)}</option>
                  ))}
                </select>
              </label>
            ) : null}
            {tr.every === 'MONTH' ? (
              <label className={`${label} w-28`}>
                <span className={caption}>{t('Day of the month')}</span>
                <input type="number" min={1} max={31} className={fieldClass()} value={num(tr.monthDay)} onChange={(e) => onChange({ ...tr, monthDay: e.target.valueAsNumber })} />
              </label>
            ) : null}
            <label className={label}>
              <span className={caption}>{t('At')}</span>
              <input type="time" className={fieldClass()} value={tr.time} onChange={(e) => onChange({ ...tr, time: e.target.value })} data-rule-time />
            </label>
          </>
        ) : null}
      </div>
      {tr.type === 'OVERDUE' || tr.type === 'DUE_SOON' || tr.type === 'START_REACHED' || tr.type === 'STALE' || tr.type === 'APPROVAL_WAITING' ? (
        <p className="text-xs text-ink-2">{t('Checked every 15 minutes. A rule acts once per task for each date.')}</p>
      ) : null}
      {tr.type === 'SCHEDULE' ? (
        <p className="text-xs text-ink-2">{t('In company time. It acts on each open task that matches “Only if” (up to 200 at a time, earliest due first).')}</p>
      ) : null}
    </div>
  );
}

// ── Only if ─────────────────────────────────────────────────────────────────

export interface ConditionTexts {
  tags: string;
  excludeTags: string;
  categories: string;
}

/** One "Only if" row's fields. Tags and categories are typed as "Site, Office" (kept as text until saving). */
export function ConditionRow({
  kind,
  c,
  texts,
  onChange,
  onText,
  people,
  fields,
  fieldListId,
  categoryListId,
}: {
  kind: ConditionKind;
  c: RuleConditions;
  texts: ConditionTexts;
  onChange: (c: RuleConditions) => void;
  onText: (key: keyof ConditionTexts, v: string) => void;
  people: Person[];
  fields: RuleOptions['fields'];
  fieldListId: string;
  categoryListId: string;
}) {
  switch (kind) {
    case 'priorities':
      return <Checks legend={t('Priority is one of')} choices={PRIORITY_CHOICES} value={c.priorities} onChange={(v) => onChange({ ...c, priorities: v })} />;
    case 'statuses':
      return <Checks legend={t('Status is one of')} choices={STATUS_CHOICES} value={c.statuses} onChange={(v) => onChange({ ...c, statuses: v })} />;
    case 'due': {
      const d = c.due ?? { is: 'PAST' as DueIs, days: 7 };
      return (
        <div className="flex flex-wrap items-end gap-3">
          <label className={label}>
            <span className={caption}>{t('The due date')}</span>
            <select className={fieldClass()} value={d.is} onChange={(e) => onChange({ ...c, due: { ...d, is: e.target.value as DueIs } })} data-rule-due>
              {DUE_CHOICES.map((x) => (
                <option key={x.value} value={x.value}>{t(x.label)}</option>
              ))}
            </select>
          </label>
          {d.is === 'WITHIN' ? (
            <label className={`${label} w-28`}>
              <span className={caption}>{t('Days (0 = today)')}</span>
              <input type="number" min={0} max={365} className={fieldClass()} value={num(d.days)} onChange={(e) => onChange({ ...c, due: { ...d, days: e.target.valueAsNumber } })} />
            </label>
          ) : null}
        </div>
      );
    }
    case 'tags':
    case 'excludeTags':
    case 'categories':
      return (
        <label className={label}>
          <span className={caption}>{kind === 'tags' ? t('Has the tag (any; separate with commas)') : kind === 'excludeTags' ? t('Leave out tasks with the tag (any)') : t('Has the category (any; separate with commas)')}</span>
          <input className={fieldClass()} value={texts[kind]} onChange={(e) => onText(kind, e.target.value)} list={kind === 'categories' ? categoryListId : 'rule-tag-names'} />
        </label>
      );
    case 'assigneeIds':
      return <PeoplePicker label={t('Assigned to (any of)')} people={people} value={c.assigneeIds} onChange={(ids) => onChange({ ...c, assigneeIds: ids })} />;
    case 'createdByIds':
      return <PeoplePicker label={t('Created by (any of)')} people={people} value={c.createdByIds} onChange={(ids) => onChange({ ...c, createdByIds: ids })} />;
    case 'noAssignee':
      return <p className="text-sm text-ink">{t('Nobody is assigned to the task.')}</p>;
    case 'text':
      return (
        <label className={label}>
          <span className={caption}>{t('Title or description has')}</span>
          <input className={fieldClass()} maxLength={100} value={c.text} onChange={(e) => onChange({ ...c, text: e.target.value })} placeholder={t('gate')} data-rule-text />
        </label>
      );
    case 'fields':
      return (
        <div className="grid gap-2">
          {c.fields.map((f, i) => {
            const set = (p: Partial<typeof f>) => onChange({ ...c, fields: c.fields.map((x, j) => (j === i ? { ...x, ...p } : x)) });
            const options = fields.find((x) => x.name.toLowerCase() === f.field.trim().toLowerCase())?.options ?? [];
            return (
              <div key={i} className="flex flex-wrap items-end gap-3" data-rule-field-condition={i}>
                <FieldNameInput text={t('Custom field')} value={f.field} onChange={(v) => set({ field: v })} fields={fields} listId={fieldListId} />
                <label className={label}>
                  <span className={caption}>{t('Check', undefined, 'rule')}</span>
                  <select className={fieldClass()} value={f.op} onChange={(e) => set({ op: e.target.value as FieldOp })}>
                    {FIELD_OP_CHOICES.map((x) => (
                      <option key={x.value} value={x.value}>{t(x.label)}</option>
                    ))}
                  </select>
                </label>
                {f.op !== 'EMPTY' && f.op !== 'NOT_EMPTY' ? (
                  <label className={`${label} min-w-32 flex-1`}>
                    <span className={caption}>{t('Value')}</span>
                    <input className={fieldClass()} maxLength={200} value={f.value} onChange={(e) => set({ value: e.target.value })} list={options.length ? `${fieldListId}-${i}` : undefined} />
                    {options.length ? (
                      <datalist id={`${fieldListId}-${i}`}>
                        {options.map((o) => (
                          <option key={o} value={o} />
                        ))}
                      </datalist>
                    ) : null}
                  </label>
                ) : null}
                {c.fields.length > 1 ? (
                  <button type="button" className={`text-sm text-ink-2 underline hover:text-danger ${TOUCH}`} onClick={() => onChange({ ...c, fields: c.fields.filter((_, j) => j !== i) })}>
                    {t('Remove')}
                  </button>
                ) : null}
              </div>
            );
          })}
          {c.fields.length < MAX_FIELD_CONDITIONS ? (
            <button type="button" className={`justify-self-start text-sm text-brand underline ${TOUCH}`} onClick={() => onChange({ ...c, fields: [...c.fields, { field: '', op: 'EQUALS', value: '' }] })}>
              {t('Check another custom field')}
            </button>
          ) : null}
        </div>
      );
  }
}

export const conditionLabel = (kind: ConditionKind) => t(CONDITION_CHOICES.find((c) => c.value === kind)!.label);

// ── Do ──────────────────────────────────────────────────────────────────────

/**
 * The action menu. "Send SMS / WhatsApp" is offered only while texts go out on this site (SMS or WhatsApp on, and
 * automatic rules' texts switched on) — an action already chosen stays listed so a saved rule still shows it.
 */
export function ActionTypeSelect({ index, value, onChange, textsOn = false }: { index: number; value: ActionType; onChange: (a: RuleAction) => void; textsOn?: boolean }) {
  const offered = (v: ActionType) => v !== 'SEND_TEXT' || textsOn || value === 'SEND_TEXT';
  return (
    <label className={`${label} min-w-56 flex-1`}>
      <span className={caption}>{t('Action {n}', { n: index + 1 })}</span>
      <select className={fieldClass()} aria-label={t('Action {n}', { n: index + 1 })} value={value} onChange={(e) => onChange(newAction(e.target.value as ActionType))}>
        {ACTION_GROUPS.map((g) => (
          <optgroup key={g.label} label={t(g.label)}>
            {g.choices.filter((c) => offered(c.value)).map((c) => (
              <option key={c.value} value={c.value}>{t(c.label)}</option>
            ))}
          </optgroup>
        ))}
      </select>
    </label>
  );
}

function DateShift({ a, onChange }: { a: Extract<RuleAction, { type: 'SET_DUE_DATE' | 'SET_START_DATE' }>; onChange: (a: RuleAction) => void }) {
  return (
    <div className="flex flex-wrap items-end gap-3">
      <label className={`${label} w-28`}>
        <span className={caption}>{t('Days')}</span>
        <input type="number" min={-365} max={365} className={fieldClass()} value={num(a.days)} onChange={(e) => onChange({ ...a, days: e.target.valueAsNumber })} data-rule-date-days />
      </label>
      <label className={label}>
        <span className={caption}>{t('From')}</span>
        <select className={fieldClass()} value={a.from} onChange={(e) => onChange({ ...a, from: e.target.value as DateFrom })}>
          {DATE_FROM_CHOICES.map((c) => (
            <option key={c.value} value={c.value}>{t(c.label)}</option>
          ))}
        </select>
      </label>
      <label className={`flex items-center gap-2 self-end text-sm ${TOUCH}`}>
        <input type="checkbox" className={checkClass} checked={a.workingDays} onChange={(e) => onChange({ ...a, workingDays: e.target.checked })} />
        {t('Working days only (skip weekends and holidays)')}
      </label>
    </div>
  );
}

/** A list of short lines (checklist items): one box each, add and remove. */
function Lines({ text, value, onChange, max }: { text: string; value: string[]; onChange: (v: string[]) => void; max: number }) {
  const [focusLast, setFocusLast] = useState(false);
  return (
    <fieldset className="grid gap-2">
      <legend className={`${caption} mb-1 text-sm`}>{text}</legend>
      {value.map((line, i) => (
        <div key={i} className="flex items-center gap-2">
          <input
            className={fieldClass(false, 'flex-1')}
            aria-label={t('Item {n}', { n: i + 1 })}
            maxLength={500}
            value={line}
            autoFocus={focusLast && i === value.length - 1}
            onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))}
          />
          {value.length > 1 ? (
            <button type="button" className={`text-sm text-ink-2 hover:text-danger ${TOUCH}`} aria-label={t('Remove item {n}', { n: i + 1 })} onClick={() => onChange(value.filter((_, j) => j !== i))}>
              ×
            </button>
          ) : null}
        </div>
      ))}
      {value.length < max ? (
        <button
          type="button"
          className={`justify-self-start text-sm text-brand underline ${TOUCH}`}
          onClick={() => {
            setFocusLast(true);
            onChange([...value, '']);
          }}
        >
          {t('Add an item')}
        </button>
      ) : null}
    </fieldset>
  );
}

export function ActionFields({
  action,
  people,
  projects,
  fields,
  categoryListId,
  fieldListId,
  onChange,
  textsOn = false,
}: {
  action: RuleAction;
  people: Person[];
  projects: Project[];
  fields: RuleOptions['fields'];
  categoryListId: string;
  fieldListId: string;
  onChange: (a: RuleAction) => void;
  /** Texts go out on this site (Send SMS / WhatsApp). */
  textsOn?: boolean;
}) {
  const { ruleName } = useContext(RuleMessageContext);
  switch (action.type) {
    case 'NOTIFY':
      return (
        <div className="grid gap-3">
          <Checks legend={t('Who to notify')} choices={GROUP_CHOICES} value={action.groups} onChange={(v) => onChange({ ...action, groups: v as NotifyGroup[] })} />
          <div className="grid gap-3 sm:grid-cols-2">
            <PeoplePicker label={t('Also these people')} people={people} value={action.userIds} onChange={(ids) => onChange({ ...action, userIds: ids })} />
          </div>
          <MessageField
            name="notice"
            label={t('Message (optional)')}
            max={200}
            sliced
            value={action.message ?? ''}
            onChange={(v) => onChange({ ...action, message: v || null })}
            placeholder={t('{task} is done')}
            whenEmpty={t('Empty: the notice says “Automatic rule: {name}”.', { name: ruleName || t('This rule') })}
          />
          <HowSent>{t('a notice in each person’s bell, plus a phone or website push and an email if their own notification settings say so (quiet hours and Pause apply). The message is the notice’s title. The person who made the change isn’t told, and only people who can open the task get it.')}</HowSent>
        </div>
      );
    case 'SET_PRIORITY':
      return (
        <label className={`${label} max-w-xs`}>
          <span className={caption}>{t('Priority')}</span>
          <select className={fieldClass()} value={action.priority} onChange={(e) => onChange({ ...action, priority: e.target.value as RulePriority })}>
            {PRIORITY_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>{t(c.label)}</option>
            ))}
          </select>
        </label>
      );
    case 'MOVE_TO_STATUS':
      return (
        <label className={`${label} max-w-xs`}>
          <span className={caption}>{t('Status')}</span>
          <select className={fieldClass()} value={action.status} onChange={(e) => onChange({ ...action, status: e.target.value as RuleStatus })}>
            {STATUS_CHOICES.map((c) => (
              <option key={c.value} value={c.value}>{t(c.label)}</option>
            ))}
          </select>
        </label>
      );
    case 'SET_DUE_DATE':
    case 'SET_START_DATE':
      return <DateShift a={action} onChange={onChange} />;
    case 'ADD_ASSIGNEE':
    case 'ADD_WATCHER':
      return <PersonSelect text={t('Person')} people={people} value={action.userId} onChange={(userId) => onChange({ ...action, userId })} />;
    case 'REPLACE_ASSIGNEES':
      return <PersonSelect text={t('Give it to')} people={people} value={action.userId} onChange={(userId) => onChange({ ...action, userId })} />;
    case 'UNASSIGN':
      return <PersonSelect text={t('Take off')} people={people} value={action.userId} none={t('Everyone assigned')} onChange={(userId) => onChange({ ...action, userId: userId || null })} />;
    case 'ROUND_ROBIN':
      return (
        <div className="grid gap-1">
          <PeoplePicker label={t('Take turns (in this order)')} people={people} value={action.userIds} onChange={(ids) => onChange({ ...action, userIds: ids })} />
          <p className="text-xs text-ink-2">{t('Each task goes to the next person after the one who got the last. Someone who can’t be assigned in the project is skipped.')}</p>
        </div>
      );
    case 'ADD_TAG':
    case 'REMOVE_TAG':
      return (
        <label className={`${label} max-w-sm`}>
          <span className={caption}>{t('Tag')}</span>
          <input className={fieldClass()} maxLength={40} value={action.tag} onChange={(e) => onChange({ ...action, tag: e.target.value })} list="rule-tag-names" />
        </label>
      );
    case 'ADD_CATEGORY':
      return (
        <label className={`${label} max-w-sm`}>
          <span className={caption}>{t('Category (by name; skipped in projects without it)')}</span>
          <input className={fieldClass()} maxLength={60} value={action.category} onChange={(e) => onChange({ ...action, category: e.target.value })} list={categoryListId} />
        </label>
      );
    case 'SET_FIELD': {
      const options = fields.find((x) => x.name.toLowerCase() === action.field.trim().toLowerCase())?.options ?? [];
      return (
        <div className="flex flex-wrap items-end gap-3">
          <FieldNameInput text={t('Custom field')} value={action.field} onChange={(v) => onChange({ ...action, field: v })} fields={fields} listId={fieldListId} />
          <label className={`${label} min-w-40 flex-1`}>
            <span className={caption}>{t('Value (empty clears it)')}</span>
            {options.length ? (
              <select className={fieldClass()} value={action.value ?? ''} onChange={(e) => onChange({ ...action, value: e.target.value || null })}>
                <option value="">{t('Clear it')}</option>
                {options.map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </select>
            ) : (
              <input className={fieldClass()} maxLength={1000} value={action.value ?? ''} onChange={(e) => onChange({ ...action, value: e.target.value || null })} />
            )}
          </label>
        </div>
      );
    }
    case 'ADD_CHECKLIST':
      return (
        <div className="grid gap-3">
          <label className={`${label} max-w-sm`}>
            <span className={caption}>{t('Checklist name (optional)')}</span>
            <input className={fieldClass()} maxLength={120} value={action.list ?? ''} onChange={(e) => onChange({ ...action, list: e.target.value || null })} placeholder={t('Its first checklist')} />
          </label>
          <Lines text={t('Items')} value={action.items} max={MAX_CHECKLIST_ITEMS} onChange={(items) => onChange({ ...action, items })} />
        </div>
      );
    case 'ADD_COMMENT':
      return (
        <div className="grid gap-3">
          <MessageField name="comment" label={t('Comment')} multiline max={1000} value={action.text} onChange={(v) => onChange({ ...action, text: v })} placeholder={t('This task is {days} days overdue.')} />
          <HowSent>{t('a comment on the task, marked as written by this automatic rule. The task’s assignees and watchers get the usual new-comment notice.')}</HowSent>
        </div>
      );
    case 'CREATE_TASK':
      return (
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2" data-rule-followup-title>
            <MessageField name="followup" label={t('Follow-up task’s title')} max={200} sliced value={action.title} onChange={(v) => onChange({ ...action, title: v })} />
          </div>
          <label className={label}>
            <span className={caption}>{t('In project')}</span>
            <select className={fieldClass()} value={action.projectId ?? ''} onChange={(e) => onChange({ ...action, projectId: e.target.value || null })}>
              <option value="">{t('The same project')}</option>
              {projects.map((p) => (
                <option key={p.id} value={p.id} dir="auto">{p.name}</option>
              ))}
            </select>
          </label>
          <label className={label}>
            <span className={caption}>{t('Assign')}</span>
            <select className={fieldClass()} value={action.assign} onChange={(e) => onChange({ ...action, assign: e.target.value as typeof action.assign, userId: e.target.value === 'PERSON' ? action.userId : null })}>
              <option value="SAME">{t('The same people')}</option>
              <option value="NONE">{t('Nobody')}</option>
              <option value="PERSON">{t('Someone I pick')}</option>
            </select>
          </label>
          {action.assign === 'PERSON' ? <PersonSelect text={t('Person')} people={people} value={action.userId} onChange={(userId) => onChange({ ...action, userId: userId || null })} /> : null}
          <label className={label}>
            <span className={caption}>{t('Due (days from the day it is made; empty = no due date)')}</span>
            <input
              type="number"
              min={0}
              max={365}
              className={fieldClass()}
              value={action.dueDays ?? ''}
              onChange={(e) => onChange({ ...action, dueDays: e.target.value === '' ? null : e.target.valueAsNumber })}
            />
          </label>
          <div className="sm:col-span-2">
            <HowSent>{t('this becomes the new task’s title. Its description says it is a follow-up of this task.')}</HowSent>
          </div>
        </div>
      );
    case 'REQUIRE_APPROVAL':
      return <p className="text-sm text-ink-2">{t('Someone who approves in its project must approve it before it counts as done.')}</p>;
    case 'EMAIL_CONTACTS':
      return (
        <div className="grid gap-3">
          <MessageField
            name="email-subject"
            label={t('Subject (optional)')}
            max={150}
            sliced
            value={action.subject ?? ''}
            onChange={(v) => onChange({ ...action, subject: v || null })}
            placeholder={t('{task}')}
            whenEmpty={t('Empty: the task’s number and title.')}
          />
          <MessageField name="email-message" label={t('Message')} multiline max={1000} value={action.message} onChange={(v) => onChange({ ...action, message: v })} />
          <HowSent>{t('an email to each of the task’s outside contacts that has an email address, only when email is set up on this site. They don’t get a link (they don’t sign in).')}</HowSent>
        </div>
      );
    case 'SEND_TEXT':
      return <TextFields action={action} people={people} textsOn={textsOn} onChange={onChange} />;
    case 'ARCHIVE':
      return <p className="text-sm text-ink-2">{t('Only a Done task is archived; it can be unarchived. Rules never delete anything.')}</p>;
  }
}

/** Send SMS / WhatsApp: who (the assignees and/or people picked), the message with a live count, and the action in words. */
function TextFields({ action, people, textsOn, onChange }: { action: Extract<RuleAction, { type: 'SEND_TEXT' }>; people: Person[]; textsOn: boolean; onChange: (a: RuleAction) => void }) {
  const length = action.message.length;
  const nameOf = (u: string) => people.find((p) => p.id === u)?.name ?? t('someone');
  const nobody = !action.assignees && action.userIds.length === 0;
  return (
    <div className="grid gap-3" data-rule-text>
      {!textsOn ? (
        <p role="alert" className="rounded-lg bg-warning-soft px-3 py-2 text-sm text-ink">
          {t('Texts are off on this site, so this action is skipped. Turn SMS or WhatsApp on, and “Automatic rules” under “What sends an SMS”, in System Settings.')}
        </p>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <fieldset className="grid content-start gap-1 text-sm">
          <legend className={caption}>{t('Who gets it')}</legend>
          <label className={`flex items-center gap-2 ${TOUCH}`}>
            <input type="checkbox" className={checkClass} checked={action.assignees} onChange={(e) => onChange({ ...action, assignees: e.target.checked })} />
            {t('The task’s assignees')}
          </label>
          {nobody ? <p className="text-xs text-danger">{t('Choose who gets the text.')}</p> : null}
        </fieldset>
        <PeoplePicker label={t('Also these people')} people={people} value={action.userIds} onChange={(ids) => onChange({ ...action, userIds: ids })} />
      </div>
      <MessageField
        name="text"
        label={t('Text message')}
        multiline
        kind="text"
        max={TEXT_MESSAGE_MAX}
        value={action.message}
        onChange={(v) => onChange({ ...action, message: v })}
        placeholder={t('{task} needs your attention.')}
        countText={t('{n} of {max} characters. A link to the task is added. Keep it short: a long text may go as two SMS.', { n: length, max: TEXT_MESSAGE_MAX })}
        countProps={{ 'data-rule-text-count': '' }}
      />
      {!nobody ? (
        <p className="text-sm text-ink" data-rule-text-preview>
          {t('This will {words}.', { words: actionText(action, nameOf) })}
        </p>
      ) : null}
      <HowSent>
        {t('SMS or WhatsApp, as this site’s settings and each person’s own choice say, to their mobile number — only if their texts are on. “MICO360:” comes first and a link to the task is added. Quiet hours and Pause apply; the person who made the change isn’t texted. At most 10 a day per person.')}
      </HowSent>
    </div>
  );
}

/** Tag names typed "Site, Office" → the list a condition keeps. */
export const namesOf = splitNames;
