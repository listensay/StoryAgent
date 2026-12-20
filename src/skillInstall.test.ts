import { describe, expect, it, vi, beforeEach } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { http } from './platform';
import { installSkillsFromCommand, mergeSkills, parseSkillInstallCommand } from './skills';
import { skillSourceLabel } from './manualSkill';

vi.mock('./platform', async () => {
  const actual = await vi.importActual<typeof import('./platform')>('./platform');
  return { ...actual, http: vi.fn() };
});

const skillMd = (name = 'qu-ai-wei', version = '1.0.0') =>
  `---\nname: ${name}\ndescription: 去除文本中的 AI 味\nmetadata:\n  version: ${version}\n---\n\n保留自然表达。`;

const zipRepo = (entries: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(entries).map(([k, v]) => [`repo-sha/${k}`, strToU8(v)])));

beforeEach(() => {
  vi.resetAllMocks();
});

describe('技能安装命令解析', () => {
  it('解析带版本号的 npx skills add GitHub 地址', () => {
    const command = 'npx skills@1.10.1 add https://github.com/LifelongLazyLearner/qu-ai-wei';
    expect(parseSkillInstallCommand(command)).toEqual({
      command,
      url: 'https://github.com/LifelongLazyLearner/qu-ai-wei',
      skills: [],
    });
  });

  it('解析简写、--skill 参数与常见包管理器命令', () => {
    expect(parseSkillInstallCommand('npx -y skills add owner/repo@my-skill')).toEqual({
      command: 'npx -y skills add owner/repo@my-skill',
      url: 'https://github.com/owner/repo',
      skills: ['my-skill'],
    });
    expect(parseSkillInstallCommand('pnpm dlx skills add https://github.com/owner/repo.git --skill alpha -s beta --yes')).toEqual({
      command: 'pnpm dlx skills add https://github.com/owner/repo.git --skill alpha -s beta --yes',
      url: 'https://github.com/owner/repo',
      skills: ['alpha', 'beta'],
    });
    expect(parseSkillInstallCommand('bunx skills add https://github.com/owner/repo/tree/main/skills/foo')).toEqual({
      command: 'bunx skills add https://github.com/owner/repo/tree/main/skills/foo',
      url: 'https://github.com/owner/repo/tree/main/skills/foo',
      skills: [],
    });
  });

  it('拒绝空命令、非 skills add 命令与非 GitHub 来源', () => {
    expect(() => parseSkillInstallCommand('  ')).toThrow('请输入安装命令');
    expect(() => parseSkillInstallCommand('npm install lodash')).toThrow('有效的技能安装命令');
    expect(() => parseSkillInstallCommand('npx skills list')).toThrow('add 子命令');
    expect(() => parseSkillInstallCommand('npx skills add https://example.com/owner/repo')).toThrow('GitHub');
  });
});

describe('技能命令安装、更新与重装', () => {
  const command = 'npx skills@1.10.1 add https://github.com/LifelongLazyLearner/qu-ai-wei';

  it('安装时保存命令与 commit，并在更新且 commit 未变化时跳过下载', async () => {
    vi.mocked(http)
      .mockResolvedValueOnce({ text: JSON.stringify({ default_branch: 'main' }), bytes: new Uint8Array() } as never)
      .mockResolvedValueOnce({ text: JSON.stringify({ sha: 'abcdef1234567890' }), bytes: new Uint8Array() } as never)
      .mockResolvedValueOnce({ text: '', bytes: zipRepo({ 'SKILL.md': skillMd() }) } as never);

    const installed = await installSkillsFromCommand(command);
    expect(vi.mocked(http).mock.calls[0][0]).toMatchObject({
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'StoryAgent' },
    });
    expect(vi.mocked(http).mock.calls[2][0]).toMatchObject({
      headers: { 'User-Agent': 'StoryAgent' },
    });
    expect(installed.upToDate).toBe(false);
    if (installed.upToDate) return;
    expect(installed.skills).toHaveLength(1);
    const skill = installed.skills[0];
    expect(skill.installCommand).toBe(command);
    expect(skill.installCommit).toBe('abcdef1234567890');
    expect(skillSourceLabel(skill)).toBe('命令安装');

    vi.mocked(http)
      .mockResolvedValueOnce({ text: JSON.stringify({ default_branch: 'main' }), bytes: new Uint8Array() } as never)
      .mockResolvedValueOnce({ text: JSON.stringify({ sha: 'abcdef1234567890' }), bytes: new Uint8Array() } as never);

    const checked = await installSkillsFromCommand(command, { knownCommit: skill.installCommit });
    expect(checked).toEqual({ upToDate: true, commit: 'abcdef1234567890' });
    expect(http).toHaveBeenCalledTimes(5);
  });

  it('重装时即使 commit 未变化也重新下载，并保留原有 ID 与历史版本', async () => {
    vi.mocked(http)
      .mockResolvedValueOnce({ text: JSON.stringify({ default_branch: 'main' }), bytes: new Uint8Array() } as never)
      .mockResolvedValueOnce({ text: JSON.stringify({ sha: '1111111111111111' }), bytes: new Uint8Array() } as never)
      .mockResolvedValueOnce({ text: '', bytes: zipRepo({ 'SKILL.md': skillMd('qu-ai-wei', '1.0.0') }) } as never);

    const first = await installSkillsFromCommand(command);
    expect(first.upToDate).toBe(false);
    if (first.upToDate) return;

    vi.mocked(http)
      .mockResolvedValueOnce({ text: JSON.stringify({ default_branch: 'main' }), bytes: new Uint8Array() } as never)
      .mockResolvedValueOnce({ text: JSON.stringify({ sha: '1111111111111111' }), bytes: new Uint8Array() } as never)
      .mockResolvedValueOnce({ text: '', bytes: zipRepo({ 'SKILL.md': skillMd('qu-ai-wei', '1.0.1') }) } as never);

    const reinstalled = await installSkillsFromCommand(command);
    expect(reinstalled.upToDate).toBe(false);
    if (reinstalled.upToDate) return;

    const merged = mergeSkills(first.skills, reinstalled.skills);
    expect(merged).toHaveLength(1);
    expect(merged[0].id).toBe(first.skills[0].id);
    expect(merged[0].version).toBe('1.0.1');
    expect(merged[0].revisions).toHaveLength(1);
  });

  it('支持 --skill 筛选仓库中的指定 Skill', async () => {
    vi.mocked(http)
      .mockResolvedValueOnce({ text: JSON.stringify({ default_branch: 'main' }), bytes: new Uint8Array() } as never)
      .mockResolvedValueOnce({ text: JSON.stringify({ sha: '2222222222222222' }), bytes: new Uint8Array() } as never)
      .mockResolvedValueOnce({
        text: '',
        bytes: zipRepo({
          'skills/alpha/SKILL.md': skillMd('alpha'),
          'skills/beta/SKILL.md': skillMd('beta'),
        }),
      } as never);

    const result = await installSkillsFromCommand('npx skills add owner/repo --skill beta');
    expect(result.upToDate).toBe(false);
    if (result.upToDate) return;
    expect(result.skills.map(s => s.name)).toEqual(['beta']);
  });
});
