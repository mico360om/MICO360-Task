import type { Prisma, PrismaClient } from '@prisma/client';
import { normalizeForSearch } from '../search/text-normalize';
import type { FileFacts } from '../ai-files/file-facts';

/**
 * What MICO AI's "read_files" lookup reads (24 Dec 2026): the words the site already read out of the PDFs and photos on
 * tasks (search_file_texts) and the key facts "Read with AI" found (ai_file_facts). Nothing is read afresh and no file
 * is sent anywhere here. The caller checks each file's task against the person's own access again.
 */
export interface AiFileRec {
  id: string;
  filename: string;
  addedAt: Date;
  task: { id: string; key: string; title: string; projectId: string; assigneeIds: string[] };
  /** Null: the file has no words the site could read (or it hasn't been read yet: `waiting`). */
  text: string | null;
  waiting: boolean;
  facts: Partial<FileFacts> | null;
}

export interface FileScope {
  /** The projects the person sees (null: all), and — an administrator with "Show my projects only" — their own tasks elsewhere. */
  projectIds: string[] | null;
  own?: { userId: string; projectIds: string[] | null };
}

export interface MicoAiFilesPort {
  /** System Settings → AI → "Read files". */
  on(): Promise<boolean>;
  /** The files whose name, words, facts or task title hold the most of `words`, best first, then newest. */
  find(scope: FileScope, q: { words: string[]; projectId?: string; taskId?: string; limit: number }): Promise<AiFileRec[]>;
}

const STOP = new Set(['the', 'and', 'for', 'what', 'which', 'with', 'from', 'that', 'this', 'file', 'files', 'pdf', 'photo', 'document', 'attached', 'attachment', 'amount', 'total', 'في', 'من', 'على', 'علي', 'الى', 'الي', 'ما', 'هو', 'هي', 'الملف', 'ملف']);
/** The words of a question worth looking for in files, at most six. */
export function fileWords(text: string | undefined): string[] {
  const words = normalizeForSearch(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !STOP.has(w));
  return [...new Set(words)].slice(0, 6);
}

/**
 * A folded word as the database looks for it in text as written: letters that Arabic writes in several ways (أ/إ/ا,
 * ة/ه, ى/ي, ؤ/و, ک/ك) match any one letter, so "فاتوره" finds "فاتورة". A word with too few other letters stays as it is.
 */
export function likeWord(word: string): string {
  const open = word.replace(/[اهيوك]/g, '_');
  return open.replace(/_/g, '').length >= 2 ? open : word;
}

const PASSAGE = 280;
/** A file's words as short passages: its beginning, then the ones that hold the question's words, in the file's order. */
export function filePassages(text: string, words: string[], max: number): string[] {
  const flat = text.replace(/[^\S\n]+/g, ' ').replace(/\n\s*/g, '\n').trim();
  const parts: string[] = [];
  let line = '';
  for (const piece of flat.split(/\n|(?<=[.!?؟]) /)) {
    for (let rest = piece.trim(); rest; rest = rest.slice(PASSAGE)) {
      const next = rest.slice(0, PASSAGE);
      if (line && line.length + next.length + 3 > PASSAGE) {
        parts.push(line);
        line = '';
      }
      line = line ? `${line} | ${next}` : next;
    }
  }
  if (line) parts.push(line);
  if (parts.length <= max) return parts;
  const lead = Math.min(3, max);
  const scored = parts.map((p, i) => ({ i, n: words.length ? words.filter((w) => normalizeForSearch(p).includes(w)).length : 0 }));
  const best = scored.slice(lead).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, max - lead).map((x) => x.i);
  return [...scored.slice(0, lead).map((x) => x.i), ...best].sort((a, b) => a - b).map((i) => parts[i]!);
}

export function createPrismaMicoAiFiles(prisma: PrismaClient, on: () => Promise<boolean>): MicoAiFilesPort {
  return {
    on,
    async find(scope, q) {
      const inScope: Prisma.TaskWhereInput = {
        deletedAt: null,
        ...(q.taskId ? { id: q.taskId } : {}),
        ...(q.projectId ? { projectId: q.projectId } : {}),
        // Null: every project. (An empty branch inside an OR would match nothing.)
        ...(scope.projectIds === null ? {} : { OR: [
          { projectId: { in: scope.projectIds } },
          ...(scope.own ? [{ assignees: { some: { userId: scope.own.userId } }, ...(scope.own.projectIds === null ? {} : { projectId: { in: scope.own.projectIds } }) }] : []),
        ] }),
      };
      const ids = async (where: Prisma.AttachmentWhereInput) => (await prisma.attachment.findMany({ where: { AND: [{ task: inScope }, where] }, select: { id: true }, orderBy: { createdAt: 'desc' }, take: 200 })).map((a) => a.id);
      const score = new Map<string, number>();
      const add = (found: string[], n: number) => found.forEach((id) => score.set(id, (score.get(id) ?? 0) + n));
      if (!q.words.length || q.taskId) add(await ids({}), 0);
      // The facts are JSON: the newest files that have them, looked through here.
      const facts = q.words.length ? await prisma.aiFileFacts.findMany({ where: { file: { task: inScope } }, select: { fileId: true, facts: true }, orderBy: { readAt: 'desc' }, take: 300 }) : [];
      const hits = await Promise.all(
        q.words.map(async (w) => new Set([...(await ids({ OR: [{ filename: { contains: likeWord(w) } }, { searchText: { is: { text: { contains: likeWord(w) } } } }, { task: { title: { contains: likeWord(w) } } }] })), ...facts.filter((f) => normalizeForSearch(JSON.stringify(f.facts)).includes(w)).map((f) => f.fileId)])),
      );
      for (const found of hits) add([...found], 1);
      if (!score.size) return [];
      const rows = await prisma.attachment.findMany({
        where: { id: { in: [...score.keys()] }, task: inScope },
        select: { id: true, createdAt: true },
      });
      const best = rows.sort((a, b) => score.get(b.id)! - score.get(a.id)! || b.createdAt.getTime() - a.createdAt.getTime()).slice(0, q.limit * 3).map((r) => r.id);
      const full = await prisma.attachment.findMany({
        where: { id: { in: best } },
        select: {
          id: true,
          filename: true,
          createdAt: true,
          searchText: { select: { text: true, status: true } },
          aiFacts: { select: { facts: true } },
          task: { select: { id: true, key: true, title: true, projectId: true, assignees: { select: { userId: true } } } },
        },
      });
      const order = new Map(best.map((id, i) => [id, i]));
      // Counted again on the folded words: the database's look at Arabic letters is a loose one.
      const holds = (a: (typeof full)[number]) => {
        const said = normalizeForSearch([a.filename, a.task.title, a.searchText?.text ?? '', a.aiFacts ? JSON.stringify(a.aiFacts.facts) : ''].join(' '));
        return q.words.filter((w) => said.includes(w)).length;
      };
      const held = new Map(full.map((a) => [a.id, holds(a)]));
      return full
        .filter((a) => q.taskId || !q.words.length || held.get(a.id)! > 0)
        .sort((a, b) => held.get(b.id)! - held.get(a.id)! || order.get(a.id)! - order.get(b.id)!)
        .slice(0, q.limit)
        .map((a) => ({
          id: a.id,
          filename: a.filename,
          addedAt: a.createdAt,
          task: { id: a.task.id, key: a.task.key, title: a.task.title, projectId: a.task.projectId, assigneeIds: a.task.assignees.map((x) => x.userId) },
          text: a.searchText?.text?.trim() || null,
          waiting: !a.searchText || ['READING', 'RETRY', 'OCR_WAIT'].includes(a.searchText.status),
          facts: (a.aiFacts?.facts as Partial<FileFacts> | undefined) ?? null,
        }));
    },
  };
}
