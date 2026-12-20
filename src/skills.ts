import { unzipSync, strFromU8 } from 'fflate';
import { parse } from 'yaml';
import { archiveSkill } from './skillVersions';
import { type InputFile, http } from './platform';
import { type Skill, type TaskKind, uid, now } from './domain';

const textExtension = /(?:\.(md|txt|json|ya?ml|toml|csv|js|ts|py|sh|ps1|cmd|bat)|LICENSE)$/i;
export function expandFiles(inputs: InputFile[]): { path: string; content: string }[] {
  const files: { path: string; content: string }[] = [];
  let total = 0;
  const add = (path: string, bytes: Uint8Array) => {
    const normalized = path.replace(/\\/g, '/');
    if (normalized.startsWith('/') || normalized.split('/').some(p => p === '..') || normalized.includes('\0')) throw new Error('文件路径无效');
    total += bytes.length;
    if (total > 20 * 1024 * 1024 || files.length >= 2000) throw new Error('导入内容超过 20 MB 或 2000 个文件');
    if (textExtension.test(normalized) && !normalized.split('/').some(p => ['.git', 'node_modules', 'target'].includes(p))) files.push({ path: normalized, content: strFromU8(bytes) });
  };
  for (const input of inputs) {
    if (input.bytes.length > 20 * 1024 * 1024) throw new Error('文件超过 20 MB');
    if (/\.zip$/i.test(input.name)) {
      let expandedSize = 0, count = 0;
      const expanded = unzipSync(input.bytes, { filter: file => { expandedSize += file.originalSize; count++; if (expandedSize > 20 * 1024 * 1024 || count > 2000) throw new Error('压缩包超过导入限制'); return !file.name.endsWith('/'); } });
      for (const [path, bytes] of Object.entries(expanded)) add(path, bytes);
    } else add(input.name, input.bytes);
  }
  return files;
}
export function resourcePaths(content: string): string[] {
  return [...content.matchAll(/(?:`([^`\n]+\.(?:md|txt|json|ya?ml|toml|csv))`|\]\(([^)\s]+\.(?:md|txt|json|ya?ml|toml|csv))(?:#[^\s)]*)?\))/gi)].map(match => match[1] || match[2]).filter(path => !/^(?:https?:|\/|\$)/i.test(path));
}
function normalizePath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split('/')) { if (part === '..') parts.pop(); else if (part && part !== '.') parts.push(part); }
  return parts.join('/');
}
function relativePath(from: string, to: string): string {
  const a = from.split('/').filter(Boolean), b = to.split('/');
  while (a.length && a[0] === b[0]) { a.shift(); b.shift(); }
  return [...a.map(() => '..'), ...b].join('/');
}
export function parseSkills(files: { path: string; content: string }[], source: string, version = now(), subdir = ''): Skill[] {
  const definitions = files.filter(f => /(^|\/)SKILL\.md$/i.test(f.path) && (!subdir || f.path.startsWith(subdir + '/')));
  if (!definitions.length) throw new Error('未找到 SKILL.md');
  return definitions.map(file => {
    const frontmatter = file.content.match(/^\uFEFF?---\s*\n([\s\S]*?)\n---(?:\s*\n|$)/);
    if (!frontmatter) throw new Error(`${file.path} 缺少 Skill 元数据`);
    const metadata = parse(frontmatter[1]);
    if (!metadata || typeof metadata.name !== 'string' || typeof metadata.description !== 'string') throw new Error(`${file.path} 需要 name 与 description`);
    const dir = file.path.slice(0, -'SKILL.md'.length);
    const resources = files.filter(f => f.path.startsWith(dir) && (!/SKILL\.md$/i.test(f.path) || f.path === file.path));
    const included = new Set(resources.map(f => f.path));
    // Follow resource references while the complete archive is still available.
    for (let index = 0; index < resources.length; index++) {
      const resource = resources[index], parent = resource.path.slice(0, resource.path.lastIndexOf('/') + 1);
      for (const path of resourcePaths(resource.content)) {
        const resolved = normalizePath(parent + path);
        let linked = files.find(f => f.path === resolved);
        if (!linked && !path.includes('/')) {
          const shared = files.filter(f => /(^|\/)(?:_shared|shared)\//.test(f.path) && f.path.endsWith('/' + path));
          if (shared.length === 1) linked = shared[0];
        }
        if (linked && !included.has(linked.path) && !/SKILL\.md$/i.test(linked.path)) { included.add(linked.path); resources.push(linked); }
      }
    }
    const name = metadata.name.toLowerCase();
    const tasks: TaskKind[] = /scan|扫榜/.test(name) ? ['scan'] : /analy|拆文/.test(name) ? ['analyze', 'style'] : /style|风格/.test(name) ? ['style', 'draft', 'continue', 'rewrite'] : /review|deslop|审稿/.test(name) ? ['review', 'rewrite'] : /write|写作/.test(name) ? ['draft', 'continue', 'rewrite', 'plan'] : ['draft', 'continue', 'rewrite', 'plan', 'review', 'memory', 'scan', 'analyze', 'style'];
    return { id: uid(), name: metadata.name, description: metadata.description, source: `${source}${definitions.length > 1 ? '#' + dir.replace(/\/$/, '') : ''}`, version: String(metadata.metadata?.version ?? metadata.version ?? version), enabled: true, builtin: false, tasks, ...(metadata.metadata?.storyagent?.resourceMode === 'relevant' ? { resourceMode: 'relevant' as const } : {}), files: resources.map(f => ({ path: relativePath(dir, f.path), content: f.content })), revisions: [] };
  });
}
export function mergeSkills(current: Skill[], incoming: Skill[]): Skill[] {
  const result = [...current];
  for (const skill of incoming) {
    const index = result.findIndex(s => !s.builtin && s.name === skill.name && s.source === skill.source);
    if (index === -1) result.push(skill);
    else { const old = result[index]; result[index] = { ...skill, id: old.id, enabled: old.enabled, tasks: old.tasks, revisions: archiveSkill(old) }; }
  }
  return result;
}
export type SkillInstallSpec = { command: string; url: string; skills: string[] };
export type SkillInstallResult =
  | { upToDate: true; commit: string }
  | { upToDate: false; commit: string; skills: Skill[] };

function tokenizeCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = '', quote: '"' | "'" | '' = '';
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === quote) quote = '';
      else current += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) { tokens.push(current); current = ''; }
    } else {
      current += ch;
    }
  }
  if (quote) throw new Error('安装命令引号未闭合');
  if (current) tokens.push(current);
  return tokens;
}

function normalizeGitHubSource(raw: string): { url: string; skill?: string } {
  const trimmed = raw.trim();
  if (/^https?:\/\/github\.com\//i.test(trimmed)) {
    const parsed = new URL(trimmed.replace(/^http:\/\//i, 'https://'));
    parsed.search = ''; parsed.hash = '';
    const segments = parsed.pathname.split('/').filter(Boolean);
    if (segments.length < 2 || (segments[2] && segments[2] !== 'tree')) throw new Error('GitHub 地址无效');
    segments[1] = segments[1].replace(/\.git$/i, '');
    return { url: `https://github.com/${segments.join('/')}` };
  }
  if (/^github:/i.test(trimmed)) {
    const spec = trimmed.slice('github:'.length);
    const [repoPath, ref] = spec.split('#');
    const segments = repoPath.split('/').filter(Boolean);
    if (segments.length < 2) throw new Error('GitHub 地址无效');
    const owner = segments[0], repo = segments[1].replace(/\.git$/i, '');
    const subdir = segments.slice(2).join('/');
    return { url: `https://github.com/${owner}/${repo}${ref ? `/tree/${ref}${subdir ? '/' + subdir : ''}` : ''}` };
  }
  const shorthand = trimmed.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:@([A-Za-z0-9_.-]+))?$/);
  if (shorthand) {
    const [, owner, repo, skill] = shorthand;
    return { url: `https://github.com/${owner}/${repo.replace(/\.git$/i, '')}`, ...(skill ? { skill } : {}) };
  }
  throw new Error('仅支持 GitHub 仓库或子目录来源');
}

export function parseSkillInstallCommand(raw: string): SkillInstallSpec {
  const command = raw.trim();
  if (!command) throw new Error('请输入安装命令');
  const tokens = tokenizeCommand(command);
  let index = 0;
  const runner = tokens[index];
  if (runner === 'npx' || runner === 'bunx') {
    index++;
    while (index < tokens.length && tokens[index].startsWith('-')) {
      const flag = tokens[index++];
      if (['-p', '--package', '-c', '--call'].includes(flag)) index++;
    }
  } else if (runner === 'pnpm' && tokens[index + 1] === 'dlx') {
    index += 2;
    while (index < tokens.length && tokens[index].startsWith('-')) {
      const flag = tokens[index++];
      if (flag === '--package') index++;
    }
  } else if (runner === 'npm' && tokens[index + 1] === 'exec') {
    index += 2;
    while (index < tokens.length && tokens[index].startsWith('-')) {
      if (tokens[index] === '--') { index++; break; }
      const flag = tokens[index++];
      if (['-p', '--package', '-c', '--call'].includes(flag)) index++;
    }
  }
  const pkg = tokens[index] ?? '';
  if (!/^skills(?:@[^\s]+)?$/.test(pkg)) throw new Error('请输入有效的技能安装命令');
  index++;
  if (tokens[index] !== 'add') throw new Error('安装命令需包含 add 子命令');
  index++;
  let sourceToken = '';
  const skills: string[] = [];
  for (; index < tokens.length; index++) {
    const token = tokens[index];
    if (token === '--skill' || token === '-s') {
      const name = tokens[++index];
      if (!name) throw new Error('缺少 --skill 参数值');
      skills.push(name);
    } else if (token.startsWith('--skill=')) {
      const name = token.slice('--skill='.length);
      if (!name) throw new Error('缺少 --skill 参数值');
      skills.push(name);
    } else if (token === '-a' || token === '--agent') {
      index++;
    } else if (token.startsWith('-')) {
      continue;
    } else if (!sourceToken) {
      sourceToken = token;
    }
  }
  if (!sourceToken) throw new Error('安装命令缺少技能来源');
  const normalized = normalizeGitHubSource(sourceToken);
  if (normalized.skill) skills.push(normalized.skill);
  return { command, url: normalized.url, skills: [...new Set(skills.map(s => s.trim()).filter(Boolean))] };
}

function matchesSelectedSkill(skill: Skill, selected: string[]): boolean {
  if (!selected.length) return true;
  const name = skill.name.toLowerCase();
  const dir = (skill.source.split('#')[1] ?? '').split('/').pop()?.toLowerCase() ?? '';
  return selected.some(item => {
    const target = item.toLowerCase();
    return name === target || dir === target;
  });
}

const githubHeaders = { Accept: 'application/vnd.github+json', 'User-Agent': 'StoryAgent' };

async function resolveGitHubArchive(url: string): Promise<{ owner: string; repo: string; ref: string; subdir: string; sha: string; source: string }> {
  const parsed = new URL(url);
  if (parsed.hostname !== 'github.com') throw new Error('请输入 GitHub 仓库或子目录地址');
  const [owner, repoName, mode, ...segments] = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  const repo = repoName?.replace(/\.git$/, '');
  if (!owner || !repo || (mode && mode !== 'tree')) throw new Error('GitHub 地址无效');
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  let ref = '', subdir = '', sha = '';
  if (mode === 'tree') {
    for (let i = segments.length; i >= 1; i--) {
      const candidate = segments.slice(0, i).join('/');
      try { const commit = JSON.parse((await http({ url: base + '/commits/' + encodeURIComponent(candidate), headers: githubHeaders })).text); ref = candidate; sha = commit.sha; subdir = segments.slice(i).join('/'); break; }
      catch (error) { if (!String(error).includes('HTTP 404')) throw error; }
    }
    if (!ref) throw new Error('未找到仓库分支');
  } else {
    const repository = JSON.parse((await http({ url: base, headers: githubHeaders })).text); ref = repository.default_branch;
    sha = JSON.parse((await http({ url: base + '/commits/' + encodeURIComponent(ref), headers: githubHeaders })).text).sha;
  }
  return { owner, repo, ref, subdir, sha, source: `https://github.com/${owner}/${repo}${subdir ? '/tree/' + ref + '/' + subdir : ''}` };
}

export async function installSkillsFromCommand(command: string, options?: { knownCommit?: string }): Promise<SkillInstallResult> {
  const spec = parseSkillInstallCommand(command);
  const resolved = await resolveGitHubArchive(spec.url);
  if (options?.knownCommit && options.knownCommit === resolved.sha) {
    return { upToDate: true, commit: resolved.sha };
  }
  const response = await http({ url: `https://codeload.github.com/${encodeURIComponent(resolved.owner)}/${encodeURIComponent(resolved.repo)}/zip/${encodeURIComponent(resolved.sha)}`, headers: { 'User-Agent': 'StoryAgent' }, binary: true });
  let files = expandFiles([{ name: 'skills.zip', bytes: response.bytes }]);
  files = files.map(f => ({ ...f, path: f.path.split('/').slice(1).join('/') }));
  const parsed = parseSkills(files, resolved.source, resolved.sha.slice(0, 12), resolved.subdir);
  const selected = parsed.filter(skill => matchesSelectedSkill(skill, spec.skills));
  if (!selected.length) throw new Error(`未找到指定 Skill：${spec.skills.join('、')}`);
  return {
    upToDate: false,
    commit: resolved.sha,
    skills: selected.map(skill => ({ ...skill, installCommand: spec.command, installCommit: resolved.sha })),
  };
}
