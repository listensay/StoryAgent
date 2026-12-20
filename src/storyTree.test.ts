import { describe, expect, it } from 'vitest';
import {
  MAX_STORY_TREE_DEPTH,
  addStoryNode,
  countDescendants,
  formatStoryTree,
  moveStoryNode,
  parseStoryTree,
  removeStoryNode,
  storyAncestorIds,
  updateStoryNode,
} from './storyTree';

const journeyOutline = `# [终局] 西天取经，取得真经

师徒四人历经磨难抵达灵山，取得真经。

## [阶段] 缘起与建队

### [事件] 大闹天宫，被压五行山

### [事件] 收服悟空、八戒、沙僧与白龙马

## [阶段] 八十一难历练

### [事件] 三打白骨精

团队爆发第一次信任危机。

#### [支线] 悟空被逐，团队失衡后重聚

### [转折] 真假美猴王

## [阶段] 灵山终局

### [结果] 取得真经，各归果位`;

describe('storyTree', () => {
  it('handles empty outlines', () => {
    expect(parseStoryTree('')).toEqual([]);
    expect(parseStoryTree('   \n\n  ')).toEqual([]);
    expect(formatStoryTree([])).toBe('');
  });

  it('parses and round-trips a goal-driven story tree', () => {
    const roots = parseStoryTree(journeyOutline);
    expect(roots).toHaveLength(1);
    expect(roots[0].kind).toBe('goal');
    expect(roots[0].title).toBe('西天取经，取得真经');
    expect(roots[0].children.map(node => node.title)).toEqual(['缘起与建队', '八十一难历练', '灵山终局']);
    expect(roots[0].children[1].children[0].children[0].kind).toBe('branch');
    expect(roots[0].children[1].children[1].kind).toBe('turn');
    expect(roots[0].children[2].children[0].kind).toBe('outcome');
    expect(formatStoryTree(roots)).toBe(journeyOutline);
  });

  it('accepts fullwidth brackets, bold type labels, colons, and heading spacing', () => {
    const roots = parseStoryTree([
      '#【终局】：阻止记忆交易',
      '',
      '##  **［阶段］**：调查失踪案',
      '',
      '###   [事件] 发现被删除的证据',
      '',
      '#### **【支线】** 追查档案员',
      '',
      '支线揭开幕后交易。',
    ].join('\n'));

    expect(roots).toHaveLength(1);
    expect(roots[0]).toMatchObject({ kind: 'goal', title: '阻止记忆交易' });
    expect(roots[0].children[0]).toMatchObject({ kind: 'stage', title: '调查失踪案' });
    expect(roots[0].children[0].children[0]).toMatchObject({ kind: 'event', title: '发现被删除的证据' });
    expect(roots[0].children[0].children[0].children[0]).toMatchObject({ kind: 'branch', title: '追查档案员', body: '支线揭开幕后交易。' });
  });

  it('preserves legacy outlines without tags, leading prose, bullet lists, and code blocks', () => {
    const legacy = [
      '全书围绕少年复仇展开。',
      '',
      '## 人物',
      '',
      '- 主角：林深',
      '- 对手：陆渊',
      '',
      '## 分卷',
      '',
      '### 第一卷 潜入',
      '',
      '```md',
      '# 代码里的标题不应切分节点',
      '```',
    ].join('\n');

    const roots = parseStoryTree(legacy);
    expect(roots).toHaveLength(1);
    expect(roots[0].kind).toBe('goal');
    expect(roots[0].body).toBe('全书围绕少年复仇展开。');
    expect(roots[0].children).toHaveLength(2);
    expect(roots[0].children[0].kind).toBe('stage');
    expect(roots[0].children[0].body).toBe('- 主角：林深\n- 对手：陆渊');
    expect(roots[0].children[1].children[0].body).toContain('# 代码里的标题不应切分节点');
  });

  it('handles plain text outlines without headings', () => {
    const shortLine = parseStoryTree('主角西天取经');
    expect(shortLine).toEqual([{ id: '0', kind: 'goal', title: '主角西天取经', body: '', children: [] }]);

    const multiLine = parseStoryTree('第一段主线描述。\n\n第二段转折与结局。');
    expect(multiLine[0].title).toBe('故事总纲');
    expect(multiLine[0].body).toBe('第一段主线描述。\n\n第二段转折与结局。');
  });

  it('handles non-contiguous heading jumps', () => {
    const roots = parseStoryTree('# 终局\n\n### 事件\n\n## 阶段');
    expect(roots[0].children.map(node => node.title)).toEqual(['事件', '阶段']);
  });

  it('supports add, update, move, remove, and respects max depth', () => {
    let result = addStoryNode([], undefined, { kind: 'goal', title: '西天取经' });
    let roots = result.roots;
    expect(result.id).toBe('0');

    result = addStoryNode(roots, '0', { kind: 'stage', title: '第一阶段' });
    roots = result.roots;
    result = addStoryNode(roots, '0', { kind: 'stage', title: '第二阶段' });
    roots = result.roots;
    expect(roots[0].children.map(node => node.title)).toEqual(['第一阶段', '第二阶段']);

    const moved = moveStoryNode(roots, '0-1', -1);
    expect(moved.id).toBe('0-0');
    expect(moved.roots[0].children.map(node => node.title)).toEqual(['第二阶段', '第一阶段']);

    roots = updateStoryNode(moved.roots, '0-0', { title: '缘起', body: '建队' });
    expect(roots[0].children[0].title).toBe('缘起');
    expect(roots[0].children[0].body).toBe('建队');

    // Enforce MAX_STORY_TREE_DEPTH
    let parentId = '0-0';
    for (let depth = 2; depth < MAX_STORY_TREE_DEPTH; depth += 1) {
      const added = addStoryNode(roots, parentId, { kind: 'event', title: `层级${depth}` });
      roots = added.roots;
      parentId = added.id;
    }
    const blocked = addStoryNode(roots, parentId, { kind: 'outcome', title: '超深节点' });
    expect(blocked.roots).toBe(roots);

    roots = removeStoryNode(roots, '0-0');
    expect(roots[0].children.map(node => node.title)).toEqual(['第一阶段']);
  });

  it('computes ancestor paths and descendant counts', () => {
    const roots = parseStoryTree(journeyOutline);
    const branchId = '0-1-0-0';
    expect([...storyAncestorIds(roots, branchId)]).toEqual(['0', '0-1', '0-1-0', '0-1-0-0']);
    expect(countDescendants(roots[0].children[1])).toBe(3);
  });
});
