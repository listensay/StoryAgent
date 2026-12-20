import { z } from 'zod';
import { newChapter, now, uid, type Chapter, type Job, type Note, type Project, type Workspace } from './domain';
import { contentHash, parseJSON } from './jobWorkflow';
import { resolveCharacterRelation } from './characterRelations';
import { restoreDeleted } from './recycle';
import { removeChapter, requireIdleChapters } from './chapterOperations';
import { preparationFields } from './writingRequirements';

export const DEFAULT_NOVEL_SESSION_ID = 'default';
export const novelSessionIdOf = (job: Job) => job.novelChat?.sessionId || DEFAULT_NOVEL_SESSION_ID;
export type NovelSession = { id: string; title: string; jobs: Job[]; updatedAt: string; active: boolean };
export function groupNovelSessions(jobs: Job[], projectId: string): NovelSession[] {
  const map = new Map<string, Job[]>();
  for (const job of jobs) {
    if (job.projectId !== projectId || !job.novelChat) continue;
    const id = novelSessionIdOf(job);
    const list = map.get(id);
    if (list) list.push(job);
    else map.set(id, [job]);
  }
  return [...map.entries()].map(([id, items]) => {
    const ordered = [...items].reverse();
    const first = ordered[0]?.instruction.replace(/\s+/g, ' ').trim();
    return {
      id,
      title: first || '新会话',
      jobs: ordered,
      updatedAt: items[0].createdAt,
      active: items.some(job => ['queued', 'running'].includes(job.status)),
    };
  });
}
export function removeNovelSession(state: Workspace, projectId: string, sessionId: string) {
  const targets = state.jobs.filter(job => job.projectId === projectId && job.novelChat && novelSessionIdOf(job) === sessionId);
  if (!targets.length) return;
  if (targets.some(job => ['queued', 'running'].includes(job.status))) throw new Error('请先停止当前会话的回复');
  const ids = new Set(targets.map(job => job.id));
  state.jobs = state.jobs.filter(job => !ids.has(job.id));
}

export const editableNoteKinds = ['character', 'relation', 'world', 'volume', 'scene', 'branch'] as const;
const text = z.string().trim().min(1);
const projectPatch = z.object({ title: text.optional(), genre: text.optional(), form: z.enum(['long', 'short']).optional(), targetWords: z.number().int().positive().optional(), theme: text.optional(), synopsis: text.optional(), outline: text.optional() }).strict();
const resultSchema = z.object({
  reply: text,
  project: projectPatch.optional(),
  notes: z.array(z.object({ id: text.optional(), kind: z.enum(editableNoteKinds), title: text, body: text, source: text.optional(), target: text.optional() }).strict()).default([]),
  removeNoteIds: z.array(text).default([]),
  chapters: z.array(z.object({ id: text.optional(), title: text.optional(), plan: z.string().trim() }).strict()).default([]),
  removeChapterIds: z.array(text).default([]),
}).strict();
export type NovelResult = z.infer<typeof resultSchema>;
const invalidResultMessage = 'AI 返回的调整格式无效，请重新生成';
export function parseNovelResult(output: string) {
  try { return resultSchema.parse(parseJSON(output)); }
  catch { throw new Error(invalidResultMessage); }
}
export const hasNovelChanges = (result: NovelResult) => !!Object.keys(result.project ?? {}).length || !!result.notes.length || !!result.removeNoteIds.length || !!result.chapters.length || !!result.removeChapterIds.length;
export const novelFields = { ...preparationFields, outline: '故事总纲' } as const;

function editableContent(project: Project) {
  return { ...Object.fromEntries(Object.keys(novelFields).map(key => [key, project[key as keyof typeof novelFields]])), notes: project.notes.filter(note => editableNoteKinds.includes(note.kind as typeof editableNoteKinds[number])).map(({ graphPosition: _, ...note }) => note), chapters: project.chapters.map(({ id, title, plan }) => ({ id, title, plan })) };
}
export const novelBefore = (project: Project) => JSON.stringify(editableContent(project));
function canRemoveChapter(project: Project, chapter: Chapter) {
  return !chapter.content.trim() && !chapter.summary.trim() && !chapter.versions.length && !chapter.memoryHash && !project.notes.some(note => note.chapterId === chapter.id && !editableNoteKinds.includes(note.kind as typeof editableNoteKinds[number]));
}
export function novelSnapshot(project: Project) {
  return contentHash(JSON.stringify({ ...editableContent(project), references: project.referenceIds, skills: project.skillIds, continuity: project.notes.filter(note => !editableNoteKinds.includes(note.kind as typeof editableNoteKinds[number])), manuscripts: project.chapters.map(({ id, content, summary }) => ({ id, content: contentHash(content), summary })) }));
}

export function recoverNovelJobs(state: Workspace) {
  for (const job of state.jobs) {
    if (!job.novelChat || job.status !== 'failed' || job.error !== invalidResultMessage || job.steps.length !== 1) continue;
    const project = state.projects.find(value => value.id === job.projectId);
    if (!project || novelSnapshot(project) !== job.novelChat.base) continue;
    try {
      const result = parseNovelResult(job.steps[0].output);
      applyNovelResult(project, result);
      job.steps[0].status = hasNovelChanges(result) ? 'ready' : 'accepted';
      job.status = job.steps[0].status;
      job.error = '';
    } catch { /* Invalid or conflicting proposals still require a new reply. */ }
  }
}

export function novelContext(state: Workspace, job: Job, budget?: number) {
  const project = state.projects.find(value => value.id === job.projectId);
  if (!project || !job.novelChat) throw new Error('小说已移除');
  const history = job.novelChat.previousJobIds.map(id => state.jobs.find(value => value.id === id && value.projectId === project.id && value.novelChat)).filter((value): value is Job => !!value);
  const latestProposal = [...history].reverse().find(value => value.status === 'ready');
  const editable = editableContent(project);
  const removableChapterIds = project.chapters.filter(chapter => canRemoveChapter(project, chapter)).map(chapter => chapter.id);
  const allContinuity = project.notes.filter(note => !editableNoteKinds.includes(note.kind as typeof editableNoteKinds[number]));
  const allReferences = state.references.filter(reference => project.referenceIds.includes(reference.id)).map(({ title, content }) => ({ title, content }));
  const makeManuscripts = (excerptChars: number, includeSummary: boolean) => project.chapters.map(chapter => {
    const hasExcerpt = excerptChars > 0 && chapter.content.length > 0;
    const excerpted = chapter.content.length > excerptChars * 2;
    const excerpt = !hasExcerpt ? '' : excerpted ? chapter.content.slice(0, excerptChars) + '\n[正文中段省略]\n' + chapter.content.slice(chapter.content.length - excerptChars) : chapter.content;
    return { id: chapter.id, summary: includeSummary ? chapter.summary : '', contentHash: contentHash(chapter.content), excerpt, excerpted: excerpted || (!hasExcerpt && chapter.content.length > 0) };
  });
  const makeHistory = (items: Job[], keepLatestFull: boolean) => items.map(value => {
    const full = keepLatestFull && value === latestProposal;
    return {
      author: full ? value.instruction : value.instruction.slice(0, 800),
      authorExcerpted: !full && value.instruction.length > 800,
      response: full ? value.steps[0].output : (() => { try { return parseNovelResult(value.steps[0].output).reply; } catch { return ''; } })(),
      adopted: value.status === 'accepted' && !value.novelChat?.undone,
      undone: !!value.novelChat?.undone,
    };
  });
  const makeRefs = (maxCharsPerRef: number | null) => maxCharsPerRef === 0 ? [] : allReferences.map(ref => ({
    title: ref.title,
    content: maxCharsPerRef === null || ref.content.length <= maxCharsPerRef ? ref.content : ref.content.slice(0, maxCharsPerRef) + '\n[参考内容已省略]',
  }));
  const render = (opts: { excerptChars: number; includeSummary: boolean; historyCount: number; keepLatestFull: boolean; refChars: number | null; includeContinuity: boolean }) =>
    '\n当前小说：\n' + JSON.stringify({ ...editable, removableChapterIds, continuity: opts.includeContinuity ? allContinuity : [], manuscripts: makeManuscripts(opts.excerptChars, opts.includeSummary) })
    + '\n此前对话（当前小说为已采用内容，完整保留最近的待采用方案，其余为历史摘要）：\n' + JSON.stringify(makeHistory(opts.historyCount > 0 ? history.slice(-opts.historyCount) : [], opts.keepLatestFull))
    + '\n选用参考资料：\n' + JSON.stringify(makeRefs(opts.refChars));
  const opts = { excerptChars: 1200, includeSummary: true, historyCount: history.length, keepLatestFull: true, refChars: null as number | null, includeContinuity: true };
  let output = render(opts);
  if (budget === undefined || output.length <= budget) return output;
  const steps: Partial<typeof opts>[] = [
    { excerptChars: 400 },
    { excerptChars: 150 },
    { excerptChars: 0 },
    { refChars: 2000 },
    { refChars: 500 },
    { keepLatestFull: false },
    { refChars: 0 },
    { historyCount: Math.min(history.length, 3) },
    { includeSummary: false },
    { historyCount: Math.min(history.length, 1) },
    { historyCount: 0 },
    { includeContinuity: false },
  ];
  for (const step of steps) {
    Object.assign(opts, step);
    output = render(opts);
    if (output.length <= budget) return output;
  }
  return output;
}

// Build on a detached project so validation failures cannot partially change live data.
export function applyNovelResult(project: Project, result: NovelResult): Project {
  const next = structuredClone(project);
  const seen = new Set<string>();
  for (const id of [...result.notes.flatMap(note => note.id ? [note.id] : []), ...result.removeNoteIds, ...result.chapters.flatMap(chapter => chapter.id ? [chapter.id] : []), ...result.removeChapterIds]) {
    if (seen.has(id)) throw new Error('调整结果包含重复记录');
    seen.add(id);
  }
  for (const id of result.removeNoteIds) {
    const note = next.notes.find(value => value.id === id);
    if (!note || !editableNoteKinds.includes(note.kind as typeof editableNoteKinds[number])) throw new Error('不能移除该记录');
  }
  for (const id of result.removeChapterIds) {
    const chapter = next.chapters.find(value => value.id === id);
    if (!chapter) throw new Error('章节已移除，请重新调整');
    if (!canRemoveChapter(next, chapter)) throw new Error(`章节「${chapter.title}」已有正文、历史版本或关联记录，请仅清空计划`);
  }
  // Pin legacy name-based links before renaming characters.
  const originalCharacters = next.notes.filter(note => note.kind === 'character');
  next.notes.forEach(note => { if (note.kind === 'relation' && !note.relation) note.relation = resolveCharacterRelation(note, originalCharacters); });
  next.notes = next.notes.filter(note => !result.removeNoteIds.includes(note.id));
  Object.assign(next, result.project);
  const relations: { note: Note; source?: string; target?: string }[] = [];
  for (const patch of result.notes) {
    let note = patch.id ? next.notes.find(value => value.id === patch.id) : undefined;
    if (patch.id && (!note || note.kind !== patch.kind)) throw new Error('设定记录已变更，请重新调整');
    if (!note) {
      if (next.notes.some(value => value.kind === patch.kind && value.title === patch.title && patch.kind !== 'relation')) throw new Error(`已有同名${patch.kind === 'character' ? '人物' : '卡片'}：${patch.title}，请沿用原记录`);
      note = { id: uid(), kind: patch.kind, title: patch.title, body: patch.body, chapterId: '', status: 'planned' };
      next.notes.push(note);
    } else Object.assign(note, { title: patch.title, body: patch.body });
    if (patch.kind === 'relation') relations.push({ note, source: patch.source, target: patch.target });
    else if (patch.source || patch.target) throw new Error('只有人物关系可指定关系双方');
  }
  const characters = next.notes.filter(note => note.kind === 'character');
  for (const patch of result.notes.filter(note => note.kind === 'character')) {
    if (characters.filter(note => note.title === patch.title).length !== 1) throw new Error(`人物姓名重复：${patch.title}`);
  }
  for (const { note, source, target } of relations) {
    const from = characters.filter(value => value.title === source), to = characters.filter(value => value.title === target);
    if (from.length !== 1 || to.length !== 1 || from[0].id === to[0].id) throw new Error(`人物关系「${note.title}」的双方无效`);
    note.relation = { sourceId: from[0].id, targetId: to[0].id };
  }
  for (const note of next.notes.filter(note => note.kind === 'relation')) {
    if (note.relation && [note.relation.sourceId, note.relation.targetId].some(id => !characters.some(character => character.id === id))) throw new Error(`请同步调整人物关系「${note.title}」`);
  }
  for (const patch of result.chapters) {
    const chapter = patch.id ? next.chapters.find(value => value.id === patch.id) : newChapter(patch.title);
    if (!chapter) throw new Error('章节已移除，请重新调整');
    if (!patch.id && !patch.title) throw new Error('新章节需要标题');
    chapter.plan = patch.plan;
    if (patch.title) chapter.title = patch.title;
    chapter.updatedAt = now();
    if (!patch.id) next.chapters.push(chapter);
  }
  next.chapters = next.chapters.filter(chapter => !result.removeChapterIds.includes(chapter.id));
  for (const note of next.notes) if (result.removeChapterIds.includes(note.chapterId)) note.chapterId = '';
  next.updatedAt = now();
  return next;
}

export function acceptNovel(state: Workspace, job: Job) {
  const project = state.projects.find(value => value.id === job.projectId);
  if (!project || !job.novelChat) throw new Error('小说已移除');
  if (novelSnapshot(project) !== job.novelChat.base) throw new Error('小说内容已更新，请重新调整');
  const result = parseNovelResult(job.steps[0].output);
  if (!hasNovelChanges(result)) throw new Error('暂无可采用的调整');
  requireIdleChapters(state, project.id, result.removeChapterIds);
  const next = applyNovelResult(project, result);
  job.novelChat.before = JSON.stringify({ ...editableContent(project), removedChapters: project.chapters.filter(chapter => result.removeChapterIds.includes(chapter.id)) });
  for (const id of result.removeChapterIds) removeChapter(state, project.id, id);
  Object.assign(project, next);
  job.novelChat.appliedBase = novelSnapshot(project);
}

export function undoNovel(state: Workspace, job: Job) {
  const project = state.projects.find(value => value.id === job.projectId), chat = job.novelChat;
  if (!project || job.status !== 'accepted' || !chat?.before || chat.undone) throw new Error('暂无可撤销的调整');
  if (novelSnapshot(project) !== chat.appliedBase) throw new Error('小说内容已更新，无法撤销此次调整');
  const saved = JSON.parse(chat.before) as ReturnType<typeof editableContent> & { removedChapters?: Chapter[] };
  const { notes, chapters, removedChapters = [], ...fields } = saved;
  const addedIds = project.chapters.filter(chapter => !chapters.some(saved => saved.id === chapter.id)).map(chapter => chapter.id);
  requireIdleChapters(state, project.id, addedIds);
  if (project.chapters.some(chapter => addedIds.includes(chapter.id) && !canRemoveChapter(project, chapter))) throw new Error('新增章节已有正文或关联记录，无法撤销此次调整');
  const restoredChapters = chapters.map(chapter => {
    const original = project.chapters.find(value => value.id === chapter.id) ?? removedChapters.find(value => value.id === chapter.id);
    if (!original) throw new Error('章节已变更，无法撤销此次调整');
    return { ...structuredClone(original), ...chapter, updatedAt: now() };
  });
  for (const c of removedChapters) if (state.deletedChapters?.some(d => d.projectId === project.id && d.chapter.id === c.id)) restoreDeleted(state, project.id, c.id);
  for (const id of addedIds) removeChapter(state, project.id, id);
  const positions = new Map(project.notes.map(note => [note.id, note.graphPosition]));
  project.notes = [...notes.map(note => ({ ...note, graphPosition: positions.get(note.id) })), ...project.notes.filter(note => !editableNoteKinds.includes(note.kind as typeof editableNoteKinds[number]))];
  project.chapters = restoredChapters;
  Object.assign(project, fields, { updatedAt: now() });
  chat.undone = true;
}
