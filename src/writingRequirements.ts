import type { NoteKind, Project } from './domain';

export const writingSectionNames = { details: '创作准备', world: '世界设定', characters: '人物档案', outline: '故事规划' } as const;
export const preparationFields = { title: '书名', genre: '题材', form: '形式', targetWords: '目标字数', theme: '主题', audience: '读者定位', synopsis: '简介' } as const;
const fieldKeys = Object.keys(preparationFields) as (keyof typeof preparationFields)[];
type MissingRequirement = { section: keyof typeof writingSectionNames; action: string };

export const genreTags = (genre: string) => genre.split(/[、，,；;\n]+/).map(value => value.trim()).filter(Boolean);

export function missingWritingRequirements(project: Project): MissingRequirement[] {
  const missing: MissingRequirement[] = [];
  const fields = fieldKeys.filter(key => {
    if (key === 'genre') return !genreTags(project.genre).length;
    if (key === 'form') return project.form !== 'long' && project.form !== 'short';
    if (key === 'targetWords') return !Number.isInteger(project.targetWords) || project.targetWords < 1;
    return !project[key].trim();
  });
  if (fields.length) missing.push({ section: 'details', action: `填写${fields.map(key => preparationFields[key]).join('、')}` });

  const hasNote = (...kinds: NoteKind[]) => project.notes.some(note => kinds.includes(note.kind) && note.title.trim());
  if (!hasNote('world')) missing.push({ section: 'world', action: '添加一条世界设定' });
  if (!hasNote('character')) missing.push({ section: 'characters', action: '添加一名人物' });
  if (!project.outline.trim() && !project.chapters.some(chapter => chapter.plan.trim()) && !hasNote('volume', 'scene', 'branch')) {
    missing.push({ section: 'outline', action: '填写故事总纲、章节计划或添加一条计划记录' });
  }
  return missing;
}

export function writingIssue(project: Project): string {
  const missing = missingWritingRequirements(project);
  return missing.length ? `写作前请补全${missing.map(({ section }) => writingSectionNames[section]).join('、')}` : '';
}

export function requireWritingReady(project?: Project): asserts project is Project {
  if (!project) throw new Error('小说已移除');
  const issue = writingIssue(project);
  if (issue) throw new Error(issue);
}
