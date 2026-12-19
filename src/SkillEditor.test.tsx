import { MantineProvider } from '@mantine/core';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { emptyWorkspace } from './domain';
import { makeManualSkill } from './manualSkill';
import { parseSkills } from './skills';
import { SkillEditor } from './SkillEditor';
import { Skills } from './pages/Skills';
import type { Store } from './useWorkspace';

describe('SkillEditor', () => {
  const skill = parseSkills([
    { path: 'SKILL.md', content: '---\nname: 对白规范\ndescription: 控制人物对白节奏\nmetadata:\n  version: "1.2"\n---\n使用短句与动作承接对白。' },
    { path: 'references/dialogue.md', content: '# 潜台词\n避免直接说出情绪。' },
  ], '文件导入')[0];

  const state = emptyWorkspace();
  state.skills.push(skill);
  const store = { state, saveStatus: '已保存', update: vi.fn(), notify: vi.fn() } as unknown as Store;
  const render = (element: React.ReactNode) => renderToStaticMarkup(<MantineProvider>{element}</MantineProvider>);

  it('renders VSCode-like layout with file tree, read-only metadata, content editor, shared theme & fontSize, resizable/collapsible sidebar, and only 完成 button', () => {
    state.writingPreferences.backgroundColor = '#1F2328';
    state.writingPreferences.fontSize = 24;
    const html = render(<SkillEditor store={store} skill={skill} onClose={vi.fn()} />);
    expect(html).toContain('skill-editor');
    expect(html).toContain('data-sidebar="true"');
    expect(html).toContain('收起文件列表');
    expect(html).toContain('调整文件列表宽度');
    expect(html).toContain('manuscript');
    expect(html).toContain('--manuscript-bg:#1F2328');
    expect(html).toContain('font-size:24px');
    expect(html).toContain('外观');
    expect(html).toContain('SKILL.md');
    expect(html).toContain('references');
    expect(html).toContain('dialogue.md');
    expect(html).toContain('名称');
    expect(html).toContain('版本');
    expect(html).toContain('描述');
    expect(html).toContain('对白规范');
    expect(html).toContain('控制人物对白节奏');
    expect(html).not.toContain('<input');
    expect(html).toContain('已保存');
    expect(html).toContain('返回');
    expect(html).toContain('完成');
    expect(html).not.toContain('取消');
    expect(html).not.toContain('关闭');
    expect(html).not.toContain('>保存<');
  });

  it('renders split Markdown source with syntax highlighting and live Markdown preview', () => {
    const manual = makeManualSkill({ name: '手动规则', description: '用于对白润色', version: '1.0', rules: '# 对白规则\n\n**重要**：多用动作描写。', tasks: ['draft'], enabled: true }, []);
    const html = render(<SkillEditor store={store} skill={manual} onClose={vi.fn()} />);
    expect(html).toContain('skill-editor-split');
    expect(html).toContain('skill-md-highlight');
    expect(html).toContain('skill-md-input');
    expect(html).toContain('skill-editor-preview');
    expect(html).toContain('name:');
    expect(html).toContain('description:');
    expect(html).toContain('<h1>对白规则</h1>');
    expect(html).toContain('<strong>重要</strong>');
  });

  it('writes name and description into SKILL.md for manual skills', () => {
    const manual = makeManualSkill({ name: '手动规则', description: '用于对白润色', version: '1.0', rules: '多用动作描写。', tasks: ['draft'], enabled: true }, []);
    const html = render(<SkillEditor store={store} skill={manual} onClose={vi.fn()} />);
    expect(html).toContain('name: 手动规则');
    expect(html).toContain('description: 用于对白润色');
    expect(html).toContain('多用动作描写。');
  });

  it('renders Skills list with 编辑 for custom skills and 查看 for builtin-revise', () => {
    const html = render(<Skills store={store} />);
    expect(html).not.toContain('技能管理');
    expect(html).toContain('新建 Skill');
    expect(html).toContain('编辑');
    expect(html).toContain('查看');
  });
});
