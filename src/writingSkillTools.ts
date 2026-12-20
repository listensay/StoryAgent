import type { Skill } from './domain';
import type { WritingTools } from './toolGeneration';

type File = Skill['files'][number];
const isSkillEntry = (file: File) => /(^|\/)SKILL\.md$/i.test(file.path);
export const skillEntry = (skill: Skill) => skill.files.find(isSkillEntry);
const isSkillReference = (file: File) => !isSkillEntry(file) && /\.(md|txt|json|ya?ml|toml|csv)$/i.test(file.path);
const fail = (message: string) => JSON.stringify({ error: message });

export function inlineWritingSkills(
  skills: Skill[],
  requiredIds: string[],
  budget: number,
  onRead: (id: string, file: File) => void,
): string {
  if (!skills.length || budget <= 0) return '';
  const required = new Set(requiredIds);
  const ordered = [
    ...skills.filter(skill => required.has(skill.id)),
    ...skills.filter(skill => !required.has(skill.id)),
  ];
  let room = budget;
  const blocks: string[] = [];
  for (const skill of ordered) {
    const entry = skillEntry(skill);
    if (!entry?.content.trim()) continue;
    const label = required.has(skill.id) ? '作者选用' : '自动启用';
    const header = `\n### Skill：${skill.name}（${label} · ${entry.path}）\n`;
    if (header.length >= room) continue;
    const maxContent = room - header.length;
    const content = entry.content.length <= maxContent ? entry.content : entry.content.slice(0, maxContent);
    if (content.length < 100 && entry.content.length >= 100) continue;
    blocks.push(`${header}${content}`);
    room -= header.length + content.length;
    onRead(skill.id, { path: entry.path, content });
  }
  if (!blocks.length) return '';
  return `\n已加载的 Skill 规则（直接按以下内容执行）：\n${blocks.join('\n')}`;
}

// Virtual files only: exact matches against the selected Skill snapshot. No host
// filesystem, path resolution, scripts, external URLs, or other workspace data.
export function createWritingSkillTools(skills: Skill[], onRead: (id: string, file: File) => void, requiredIds: string[] = []): WritingTools {
  const libraries = new Map(skills.map(skill => [skill.id, {
    entry: skillEntry(skill), refs: skill.files.filter(isSkillReference), name: skill.name,
  }]));
  const active = new Set<string>();
  const pendingRequired = () => requiredIds.filter(id => !active.has(id)).map(id => libraries.get(id)?.name ?? id);
  const pages = new Map<File, { start: number; end: number }[]>();
  function record(id: string, file: File, start: number, end: number) {
    const ranges = pages.get(file) ?? [];
    if (ranges.some(range => range.start <= start && range.end >= end)) return;
    const merged: typeof ranges = [];
    for (const r of [...ranges, { start, end }].sort((a, b) => a.start - b.start)) {
      const last = merged[merged.length - 1];
      if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
      else merged.push({ ...r });
    }
    pages.set(file, merged);
    onRead(id, { path: file.path, content: merged.map(r => file.content.slice(r.start, r.end)).join('\n[…]\n') });
  }
  function page(id: string, file: File, offset: unknown, maxChars: number) {
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > file.content.length) return fail('读取位置无效');
    const result = (size: number) => JSON.stringify({ path: file.path, content: file.content.slice(offset, offset + size), nextOffset: offset + size < file.content.length ? offset + size : null });
    let lo = 0, hi = Math.min(maxChars, file.content.length - offset);
    while (lo < hi) { const n = Math.ceil((lo + hi) / 2); if (result(n).length <= maxChars) lo = n; else hi = n - 1; }
    if (!lo && offset < file.content.length) return fail('剩余上下文不足');
    const output = result(lo);
    if (output.length > maxChars) return fail('剩余上下文不足');
    if (lo || !file.content.length) record(id, file, offset, offset + lo);
    return output;
  }
  return { pendingRequired, execute(name, args, maxChars) {
    if (!args || typeof args !== 'object' || Array.isArray(args)) return fail('无效参数');
    const { skill, path, query, offset = 0 } = args as Record<string, unknown>;
    if (typeof skill !== 'string') return fail('请提供 Skill ID');
    const library = libraries.get(skill);
    if (!library) return fail('此 Skill 不在当前目录');
    if (name === 'activate_skill') {
      const file = library.entry;
      if (!file?.content.trim()) return fail('缺少有效的 SKILL.md');
      const output = page(skill, file, offset, maxChars);
      const ranges = pages.get(file);
      if (ranges?.[0]?.start === 0 && ranges[0].end === file.content.length) active.add(skill);
      return output;
    }
    if (!active.has(skill)) return fail('请先调用 activate_skill，完整读取 SKILL.md');
    const files = library.refs;
    if (name === 'search_skill_files') {
      if (typeof query !== 'string' || !query.trim() || query.length > 160) return fail('请输入简短关键词或目录名');
      const terms = query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? [];
      const pairs = [...new Set(terms.flatMap(t => t.match(/\p{Script=Han}{2,}/gu)?.flatMap(s => Array.from({ length: s.length - 1 }, (_, i) => s.slice(i, i + 2))) ?? []))];
      const hits = files.filter(f => !/(^|\/)index\.md$/i.test(f.path)).map(f => {
        const lead = f.content.slice(0, 500).split(/\n\n(?:###|\d+\.)/)[0];
        const haystack = `${f.path} ${lead}`.toLowerCase();
        const score = terms.reduce((n, t) => n + (haystack.includes(t) ? 8 : 0), 0) + pairs.reduce((n, t) => n + Number(haystack.includes(t)), 0);
        return { path: f.path, summary: lead.replace(/\s+/g, ' ').slice(0, 150), score };
      }).filter(f => f.score > 0).sort((a, b) => b.score - a.score || a.path.localeCompare(b.path));
      const matches: { path: string; summary: string }[] = [];
      for (const { path, summary } of hits.slice(0, 8)) {
        const hit = { path, summary };
        if (JSON.stringify({ matches: [...matches, hit] }).length > maxChars) break;
        matches.push(hit);
      }
      return JSON.stringify({ matches });
    }
    if (name !== 'read_skill_file') return fail('未知工具');
    const file = files.find(f => f.path === path);
    return file ? page(skill, file, offset, maxChars) : fail('该 Skill 没有此资料文件');
  } };
}
