import { tokenizeMentions, type MentionPerson, type MentionToken } from './mentions';

/**
 * Comment to task (owner, 25 Dec 2026): "Make a task" under a comment opens the New task form filled in from it. The
 * title is the comment's first line that says something, without the people it starts with ("@sara @omar check the
 * pump" → "Check the pump"); the description is the whole comment, with names in place of @usernames; the people
 * mentioned are picked. Names side by side get a comma ("Sara Ali, Omar Khan check the pump"). Nothing is added that the comment doesn't say.
 */
export interface CommentTaskDraft {
  title: string;
  description: string;
  /** Everyone mentioned, in order (the panel keeps those on the project's team). */
  mentionedIds: string[];
}

/** What the New task form is told about the comment it starts from. */
export interface FromComment {
  commentId: string;
  /** The task the comment is on, and its project: the new task keeps its link only in that project. */
  taskKey: string;
  projectId: string;
  title: string;
  description: string;
  assigneeIds: string[];
}

/** A title of about a line: longer text is cut at a word, with "…". */
export const COMMENT_TITLE_MAX = 100;

const SAYS_SOMETHING = /[\p{L}\p{N}]/u;
/** What may stand before or between the names at the start of a line: spaces, commas, a colon, a list's bullet. */
const LEAD = /^(?:[\s,،;؛:]|[-–—•*·▪>]+(?=\s|$))+/u;
/** "@sara and @omar …": the word between two names goes with them. */
const JOINS = /^[\s,،]*(?:and|&|و)?[\s,،]*$/iu;

const cutAtWord = (text: string): string => {
  const letters = [...text];
  if (letters.length <= COMMENT_TITLE_MAX) return text;
  const head = letters.slice(0, COMMENT_TITLE_MAX - 1).join('');
  // The end of the last whole word (one very long word is cut where the title ends).
  const at = SAYS_SOMETHING.test(letters[COMMENT_TITLE_MAX - 1]!) && SAYS_SOMETHING.test(head.slice(-1)) ? head.lastIndexOf(' ') : head.length;
  return `${(at > COMMENT_TITLE_MAX / 2 ? head.slice(0, at) : head).replace(/[\s,،;؛:.–—-]+$/u, '')}…`;
};

export function commentTaskDraft(body: string, people: MentionPerson[]): CommentTaskDraft {
  const byName = new Map(people.map((p) => [p.username.toLowerCase(), p]));
  const usernames = people.map((p) => p.username);
  const personOf = (t: MentionToken) => (t.type === 'mention' ? byName.get((t.username ?? '').toLowerCase()) : undefined);
  const comma = /[\u0600-\u06ff]/.test(body) ? '، ' : ', ';
  const words = (tokens: MentionToken[]) =>
    tokens
      .map((t, i) => {
        if (t.type === 'mention') return personOf(t)?.name || (t.username ?? t.value);
        return /^[ \t]+$/.test(t.value) && tokens[i - 1]?.type === 'mention' && tokens[i + 1]?.type === 'mention' ? comma : t.value;
      })
      .join('');

  let title = '';
  for (const line of body.split(/\r?\n/)) {
    const tokens = tokenizeMentions(line, usernames);
    let from = 0;
    for (; from < tokens.length; from++) {
      const t = tokens[from]!;
      const joins = from > 0 && tokens[from + 1]?.type === 'mention' && JOINS.test(t.value);
      if (t.type === 'text' && t.value.replace(LEAD, '') && !joins) break;
    }
    const said = words(tokens.slice(from)).replace(LEAD, '').replace(/\s+/g, ' ').trim();
    if (SAYS_SOMETHING.test(said)) {
      // Without the names before it, the sentence starts here ("iPad …" keeps its own letters).
      title = cutAtWord(from > 0 && /^\p{Ll}+(?!\p{L})/u.test(said) ? said.charAt(0).toUpperCase() + said.slice(1) : said);
      break;
    }
  }
  const all = tokenizeMentions(body, usernames);
  return { title, description: words(all).trim(), mentionedIds: [...new Set(all.map((t) => personOf(t)?.id).filter((id): id is string => !!id))] };
}
