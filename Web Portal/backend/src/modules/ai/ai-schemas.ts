import type { AnswerSchema } from './ai-completion';

/**
 * b1: the JSON Schemas MICO360 AI holds six features' answers to (its guide, §5 "JSON output": the
 * platform passes the schema to the AI engine, which only lets the model write what fits). Kept simple,
 * as the guide asks — `type`, `properties`, `required`, `enum`, `items` — and each well under its 16,000
 * characters (ai-schemas.test). The features still check every answer as before (the second check):
 * a schema shapes what the model writes, it is not checked again by the platform.
 *
 * Only MICO360 AI is sent them; other providers are asked in the prompt, as before.
 */

const str = { type: 'string' };
/** The same, or null ("not said"): a type list, the simplest form (no anyOf). */
const nullable = (schema: { type: string; enum?: unknown[] } & Record<string, unknown>) => ({
  ...schema,
  type: [schema.type, 'null'],
  ...(schema.enum ? { enum: [...schema.enum, null] } : {}),
});
const day = { type: 'string', description: 'YYYY-MM-DD' };
// AI never proposes Super Urgent (a person decides it; review #6).
const PRIORITY = { type: 'string', enum: ['LOW', 'NORMAL', 'HIGH', 'URGENT'] };
const REPEAT = nullable({
  type: 'object',
  properties: {
    freq: { type: 'string', enum: ['DAILY', 'WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'] },
    interval: { type: 'integer' },
    weekdays: { type: 'array', items: { type: 'integer' }, description: '0=Sunday … 6=Saturday, WEEKLY only' },
    dayOfMonth: { type: 'integer', description: 'MONTHLY or QUARTERLY' },
    until: day,
    count: { type: 'integer' },
  },
  required: ['freq', 'interval'],
});

const object = (properties: Record<string, unknown>, required: string[] = Object.keys(properties)) => ({ type: 'object', properties, required });

/** Describe a task ("Describe it in plain English"). */
export const TASK_SCHEMA: AnswerSchema = {
  name: 'task',
  schema: object({
    title: str,
    description: nullable(str),
    dueDate: nullable(day),
    priority: nullable(PRIORITY),
    repeat: REPEAT,
    project: nullable({ type: 'string', description: 'The code of a project from the list' }),
  }),
};

/** Describe a meeting (the new-meeting form's sentence). */
export const MEETING_SCHEMA: AnswerSchema = {
  name: 'meeting',
  schema: object({
    title: nullable(str),
    description: nullable(str),
    date: nullable(day),
    startTime: nullable({ type: 'string', description: 'HH:MM, 24-hour' }),
    minutes: nullable({ type: 'integer' }),
    repeat: REPEAT,
    project: nullable(str),
    location: nullable(str),
    onlineLink: nullable(str),
    people: { type: 'array', items: object({ said: str, ids: { type: 'array', items: str } }) },
    guests: { type: 'array', items: object({ email: str, name: str }) },
    agenda: { type: 'array', items: str },
  }),
};

/** Suggest a priority. */
export const PRIORITY_SCHEMA: AnswerSchema = {
  name: 'priority',
  schema: object({ priority: PRIORITY, reason: str }),
};

/** Draft a meeting's agenda. */
export const AGENDA_SCHEMA: AnswerSchema = {
  name: 'agenda',
  schema: object({
    items: { type: 'array', items: object({ title: str, ownerId: nullable(str), minutes: { type: 'integer' } }) },
  }),
};

/** Draft the final minutes (Final MOM). */
export const MINUTES_SCHEMA: AnswerSchema = {
  name: 'minutes',
  schema: object({
    summary: str,
    discussion: { type: 'array', items: object({ topic: str, text: str }) },
    decisions: { type: 'array', items: str },
    risks: { type: 'array', items: str },
    nextSteps: { type: 'array', items: str },
  }),
};

/**
 * MICO AI's reply: one action (run a tool, ask, answer, propose changes). One flat object — the guide
 * asks for simple schemas — whose `action` decides which other fields count; the loop's own reader
 * (mico-ai-loop parseAction) still checks the reply as before.
 */
export const MICO_AI_ACTION_SCHEMA: AnswerSchema = {
  name: 'mico_ai_action',
  schema: object(
    {
      action: { type: 'string', enum: ['tool', 'clarify', 'answer', 'propose'] },
      name: { type: 'string', description: 'tool: the tool to run' },
      args: { type: 'object', description: 'tool: its arguments' },
      question: { type: 'string', description: 'clarify: the question' },
      options: { type: 'array', items: str, description: 'clarify: 2 to 4 short options' },
      text: { type: 'string', description: 'answer or propose: the words' },
      tables: {
        type: 'array',
        items: object({ title: str, fromResult: str, columns: { type: 'array', items: str } }, ['fromResult']),
      },
      sources: { type: 'array', items: str },
      unavailable: { type: 'boolean' },
      followUps: { type: 'array', items: str },
      changes: { type: 'array', items: { type: 'object' }, description: 'propose: the change objects' },
    },
    ['action'],
  ),
};

/** Room AI (16 Dec 2026): a typed room request ("Room for 8 people tomorrow afternoon with a screen"). */
export const ROOM_REQUEST_SCHEMA: AnswerSchema = {
  name: 'room_request',
  schema: object({
    date: nullable(day),
    start: nullable({ type: 'string', description: 'HH:MM, 24-hour' }),
    end: nullable({ type: 'string', description: 'HH:MM, 24-hour' }),
    minutes: nullable({ type: 'integer' }),
    window: nullable({ type: 'string', enum: ['morning', 'afternoon', 'evening'] }),
    people: nullable({ type: 'integer' }),
    equipment: { type: 'array', items: { type: 'string', enum: ['screen', 'projector', 'video', 'phone', 'mic', 'whiteboard', 'flipchart', 'access'] } },
    building: nullable({ type: 'string', description: 'A building name from the list' }),
    seatingStyle: nullable({ type: 'string', enum: ['BOARDROOM', 'U_SHAPE', 'CLASSROOM', 'THEATRE', 'HOLLOW_SQUARE', 'OPEN_SPACE', 'L_SHAPE_LEFT', 'L_SHAPE_RIGHT', 'TABLE_SOFA'] }),
  }),
};

/** Room AI (16 Dec 2026): a month's room usage in plain English, from the numbers given only. */
export const ROOM_INSIGHTS_SCHEMA: AnswerSchema = {
  name: 'room_insights',
  schema: object({ sentences: { type: 'array', items: str } }),
};

/** AI lane D (16 Dec 2026): "Translate" — the translation alone. */
export const TRANSLATION_SCHEMA: AnswerSchema = {
  name: 'translation',
  schema: object({ text: str }),
};

/** AI lane D (16 Dec 2026): "Read with AI" — a file's key facts (null: the document does not say). */
export const FILE_FACTS_SCHEMA: AnswerSchema = {
  name: 'file_facts',
  schema: object({
    amount: nullable({ type: 'number', description: 'The total to pay, a plain number' }),
    currency: nullable({ type: 'string', description: 'Three-letter ISO code' }),
    invoiceNumber: nullable(str),
    poNumber: nullable(str),
    invoiceDate: nullable(day),
    dueDate: nullable(day),
    supplier: nullable(str),
    customer: nullable(str),
    references: { type: 'array', items: str },
    summary: nullable(str),
  }),
};

/** AI for projects (lane B): a project's Team update — five parts the server checks number by number. */
export const STATUS_SCHEMA: AnswerSchema = {
  name: 'project_status',
  schema: object({
    headline: str,
    progress: str,
    risks: { type: 'array', items: str },
    late: { type: 'array', items: str },
    nextSteps: { type: 'array', items: str },
  }),
};

/** AI for projects (lane B): a plan from a sentence — phases and tasks in working-day numbers; the server dates them. */
export const PLAN_SCHEMA: AnswerSchema = {
  name: 'project_plan',
  schema: object({
    phases: {
      type: 'array',
      items: object({
        title: str,
        startDay: { type: 'integer' },
        days: { type: 'integer' },
        tasks: { type: 'array', items: object({ title: str, description: str, startDay: { type: 'integer' }, days: { type: 'integer' }, priority: PRIORITY }) },
      }),
    },
  }),
};

// ── AI for the working day (Dec 2026, lane A: modules/ai-daily) ──────────────

/** Morning brief: one or two sentences about the person's day, from the facts given. */
export const BRIEF_SCHEMA: AnswerSchema = {
  name: 'morning_brief',
  schema: object({ sentence: str }),
};

/** Inbox to tasks: the tasks a pasted message or a photo of notes asks for (people by id, project by code). */
export const INBOX_SCHEMA: AnswerSchema = {
  name: 'inbox_tasks',
  schema: object({
    tasks: {
      type: 'array',
      items: object({
        title: str,
        description: nullable(str),
        assigneeIds: { type: 'array', items: str, description: 'ids from the people list; empty if nobody is named' },
        dueDate: nullable(day),
        priority: nullable(PRIORITY),
        project: nullable({ type: 'string', description: 'The code of a project from the list' }),
        fields: { type: 'array', items: object({ field: str, value: str }), description: 'only values the text clearly states' },
      }),
    },
  }),
};

/** Smart reply: a short answer to a comment, in the comment's language. */
export const REPLY_SCHEMA: AnswerSchema = {
  name: 'comment_reply',
  schema: object({ reply: str }),
};

/** Catch me up: where a task stands and what comes next. */
export const CATCH_UP_SCHEMA: AnswerSchema = {
  name: 'catch_up',
  schema: object({ where: str, next: { type: 'array', items: str }, risks: { type: 'array', items: str } }),
};

/** The working-day schemas (kept apart so other lanes' additions merge cleanly). */
export const DAILY_SCHEMAS: AnswerSchema[] = [BRIEF_SCHEMA, INBOX_SCHEMA, REPLY_SCHEMA, CATCH_UP_SCHEMA];

/**
 * AI for meetings (lane C, 16 Dec 2026): action items from notes, the prep brief's summary, and reading a
 * scheduling request (the server matches names, times and rooms; the AI only reads the words).
 */
export const ACTION_ITEMS_SCHEMA: AnswerSchema = {
  name: 'action_items',
  schema: object({
    items: { type: 'array', items: object({ text: str, ownerId: nullable(str), due: nullable(day), noteNumber: nullable({ type: 'integer' }) }) },
  }),
};

export const PREP_BRIEF_SCHEMA: AnswerSchema = {
  name: 'prep_brief',
  schema: object({ summary: str }),
};

const CLOCK = { type: 'string', description: 'HH:MM, 24-hour' };
export const SCHEDULE_REQUEST_SCHEMA: AnswerSchema = {
  name: 'schedule_request',
  schema: object({
    people: { type: 'array', items: str, description: 'names as written' },
    minutes: nullable({ type: 'integer' }),
    fromDay: nullable(day),
    toDay: nullable(day),
    earliest: nullable(CLOCK),
    latest: nullable(CLOCK),
    weekdays: nullable({ type: 'array', items: { type: 'integer' }, description: '0=Sunday … 6=Saturday' }),
    room: { type: 'boolean' },
    equipment: { type: 'array', items: str },
    seats: nullable({ type: 'integer' }),
  }),
};

export const MEETING_AI_SCHEMAS: AnswerSchema[] = [ACTION_ITEMS_SCHEMA, PREP_BRIEF_SCHEMA, SCHEDULE_REQUEST_SCHEMA];

/** Learning Hub helper (26 Dec 2026): the answer with where the course says it, and the lessons picked by title. */
export const COURSE_ANSWER_SCHEMA: AnswerSchema = {
  name: 'course_answer',
  schema: object({
    found: { type: 'boolean', description: 'the lessons given say the answer' },
    answer: str,
    sources: { type: 'array', items: str, description: 'marks from the list, like L3.2' },
    closest: { type: 'string', description: 'the mark of the nearest lesson, or empty' },
  }),
};
export const COURSE_LESSONS_SCHEMA: AnswerSchema = { name: 'course_lessons', schema: object({ lessons: { type: 'array', items: str, description: 'marks from the list, best first' } }) };

/** Every schema a feature sends (the size test reads them all). */
export const ANSWER_SCHEMAS: AnswerSchema[] = [TASK_SCHEMA, MEETING_SCHEMA, PRIORITY_SCHEMA, AGENDA_SCHEMA, MINUTES_SCHEMA, MICO_AI_ACTION_SCHEMA, ROOM_REQUEST_SCHEMA, ROOM_INSIGHTS_SCHEMA, TRANSLATION_SCHEMA, FILE_FACTS_SCHEMA, STATUS_SCHEMA, PLAN_SCHEMA, COURSE_ANSWER_SCHEMA, COURSE_LESSONS_SCHEMA, ...MEETING_AI_SCHEMAS, ...DAILY_SCHEMAS];

/**
 * Safety net: does an answer fit the schema it was asked for? Read as the features read it (the first
 * object, past prose or a code fence), then checked against the keywords the schemas use — `type`
 * (one or a list), `enum`, `required`, `properties` and `items`. Not a full JSON Schema checker: just
 * enough to tell a strict answer from one the platform did not hold to the schema.
 */
export function fitsSchema(text: string, schema: Record<string, unknown>): boolean {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  let value: unknown;
  try {
    value = JSON.parse(start >= 0 && end > start ? text.slice(start, end + 1) : text);
  } catch {
    return false;
  }
  return fits(value, schema);
}

function fits(value: unknown, schema: unknown): boolean {
  if (!schema || typeof schema !== 'object') return true;
  const s = schema as { type?: unknown; enum?: unknown; required?: unknown; properties?: unknown; items?: unknown };
  if (Array.isArray(s.enum) && !s.enum.some((e) => e === value)) return false;
  if (s.type !== undefined && !(Array.isArray(s.type) ? s.type : [s.type]).some((t) => isType(value, t))) return false;
  if (isType(value, 'object')) {
    const o = value as Record<string, unknown>;
    if (Array.isArray(s.required) && s.required.some((k) => typeof k === 'string' && !Object.prototype.hasOwnProperty.call(o, k))) return false;
    if (s.properties && typeof s.properties === 'object') {
      for (const [k, sub] of Object.entries(s.properties as Record<string, unknown>)) {
        if (Object.prototype.hasOwnProperty.call(o, k) && !fits(o[k], sub)) return false;
      }
    }
  }
  if (Array.isArray(value) && s.items) return value.every((v) => fits(v, s.items));
  return true;
}

function isType(value: unknown, type: unknown): boolean {
  switch (type) {
    case 'object':
      return value !== null && typeof value === 'object' && !Array.isArray(value);
    case 'array':
      return Array.isArray(value);
    case 'string':
      return typeof value === 'string';
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case 'integer':
      return Number.isInteger(value);
    case 'boolean':
      return typeof value === 'boolean';
    case 'null':
      return value === null;
    default:
      return true;
  }
}
