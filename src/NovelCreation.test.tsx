import { MantineProvider } from '@mantine/core';
import type { Dispatch, SetStateAction } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { emptyWorkspace } from './domain';
import { newCreationDraft } from './novelCreation';
import { NovelCreation } from './pages/NovelCreation';
import type { Store } from './useWorkspace';

const modeState = vi.hoisted(() => ({ initial: 'ai' as 'ai' | 'manual' }));
vi.mock('react', async importOriginal => {
  const react = await importOriginal<typeof import('react')>();
  return {
    ...react,
    useState: <T,>(initial: T | (() => T)) => react.useState(initial === 'ai' ? modeState.initial as T : initial) as [T, Dispatch<SetStateAction<T>>],
  };
});

describe('新建小说页面', () => {
  const renderPage = (options: { draft?: ReturnType<typeof newCreationDraft>; mode?: 'ai' | 'manual' } = {}) => {
    modeState.initial = options.mode ?? 'ai';
    const state = emptyWorkspace();
    state.creationDraft = options.draft;
    const store = {
      state,
      stateRef: { current: state },
      notify: vi.fn(),
      setAISelection: vi.fn(),
      createManualNovel: vi.fn(),
    } as unknown as Store;
    return renderToStaticMarkup(
      <MantineProvider>
        <NovelCreation
          store={store}
          genre="悬疑"
          onGenreChange={vi.fn()}
          idea=""
          onIdeaChange={vi.fn()}
          onBack={vi.fn()}
          onOpen={vi.fn()}
          onSettings={vi.fn()}
        />
      </MantineProvider>,
    );
  };

  it('顶部提供创建方式切换，默认选中 AI 生成并展示三步向导与 AI 操作', () => {
    const html = renderPage();
    for (const text of ['新建小说', 'aria-label="创建方式"', 'AI 生成', '手动输入', 'AI 设置', '返回小说', '创作方向', '核心设定', '总纲', '生成核心设定']) {
      expect(html).toContain(text);
    }
    expect(html).toMatch(/aria-selected="true"[^>]*>[\s\S]*?AI 生成/);
    expect(html).toMatch(/aria-selected="false"[^>]*>[\s\S]*?手动输入/);
    expect(html).not.toContain('添加人物');
    expect(html).not.toContain('重新开始');
  });

  it('AI 模式存在草稿时显示重新开始操作', () => {
    const html = renderPage({ draft: newCreationDraft('科幻', '旧城调查') });
    expect(html).toContain('重新开始');
    expect(html).toContain('AI 设置');
    expect(html).toContain('旧城调查');
  });

  it('手动输入模式隐藏 AI 专属操作与三步向导，展示完整手动录入表单', () => {
    const html = renderPage({ draft: newCreationDraft('科幻', '旧城调查'), mode: 'manual' });
    for (const text of ['新建小说', '返回小说', '书名', '题材', '形式', '长篇', '目标字数', '300,000', '主题', '简介', '核心设定', '故事总纲', '主要人物', '添加人物', '创建小说']) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain('读者定位');
    expect(html).toMatch(/aria-selected="false"[^>]*>[\s\S]*?AI 生成/);
    expect(html).toMatch(/aria-selected="true"[^>]*>[\s\S]*?手动输入/);
    for (const hidden of ['重新开始', 'AI 设置', '创作方向', '生成核心设定', '旧城调查']) {
      expect(html).not.toContain(hidden);
    }
  });
});
