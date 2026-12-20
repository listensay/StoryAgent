export const storyNodeKinds = ['goal', 'stage', 'event', 'turn', 'branch', 'outcome'] as const;
export type StoryNodeKind = (typeof storyNodeKinds)[number];

export const storyNodeNames: Record<StoryNodeKind, string> = {
  goal: '终局',
  stage: '阶段',
  event: '事件',
  turn: '转折',
  branch: '支线',
  outcome: '结果',
};

export const MAX_STORY_TREE_DEPTH = 6;

export const storyTreeRules = `故事总纲（outline）按故事树 Markdown 层级编写，供故事树编辑器直接解析展示：
- 使用 1–${MAX_STORY_TREE_DEPTH} 级 Markdown 标题（# 至 ######），标题格式固定为“# [类型] 节点标题”，使用半角方括号且不加粗标题。
- 节点类型仅限 6 种：${storyNodeKinds.map(kind => `[${storyNodeNames[kind]}]`).join('、')}。
- 顶层以“# [终局] 核心终局目标”作为根节点，其下按主线推进拆分为“## [阶段] 阶段名”，再按因果展开“### [事件]”、“### [转折]”、“#### [支线]”、“### [结果]”等子节点。
- 节点标题简短明确，正文紧跟对应标题下方，写清核心冲突、因果变化、伏笔或结果；不要在节点正文内使用其他 Markdown 标题，不要把人物档案模板或纯分卷清单写入故事总纲。
- 必须完整呈现主线推进、关键转折、高潮与结局。`;

export type StoryTreeNode = {
  id: string;
  kind: StoryNodeKind;
  title: string;
  body: string;
  children: StoryTreeNode[];
};

const kindByLabel = new Map<string, StoryNodeKind>(
  storyNodeKinds.map(kind => [storyNodeNames[kind], kind]),
);

const headingPattern = /^\s{0,3}(#{1,6})(?:\s+|(?=[【［\[]))(.*?)\s*#*\s*$/;
const taggedTitlePattern = /^(?:\*\*|__)?[\[【［]\s*([^\]】］]+?)\s*[\]】］](?:\*\*|__)?\s*(?:[：:]\s*)?(.*)$/;
const fencePattern = /^\s*(```|~~~)/;

function unwrapBold(value: string): string {
  const trimmed = value.trim();
  if (
    trimmed.length > 4
    && (
      (trimmed.startsWith('**') && trimmed.endsWith('**') && !trimmed.slice(2, -2).includes('**'))
      || (trimmed.startsWith('__') && trimmed.endsWith('__') && !trimmed.slice(2, -2).includes('__'))
    )
  ) {
    return trimmed.slice(2, -2).trim();
  }
  return trimmed;
}

function defaultKindForDepth(depth: number): StoryNodeKind {
  if (depth === 0) return 'goal';
  if (depth === 1) return 'stage';
  return 'event';
}

export function defaultChildKind(parentKind: StoryNodeKind): StoryNodeKind {
  switch (parentKind) {
    case 'goal': return 'stage';
    case 'stage': return 'event';
    case 'event': return 'turn';
    case 'turn': return 'branch';
    case 'branch': return 'outcome';
    case 'outcome': return 'event';
  }
}

function parseHeadingTitle(rawTitle: string): { kind?: StoryNodeKind; title: string } {
  const unwrapped = unwrapBold(rawTitle);
  const tagged = unwrapped.match(taggedTitlePattern);
  if (tagged) {
    const kind = kindByLabel.get(tagged[1].trim());
    if (kind) {
      const title = unwrapBold(tagged[2]);
      return { kind, title: title || storyNodeNames[kind] };
    }
  }
  return { title: unwrapped };
}

function finalizeTree(nodes: StoryTreeNode[], taggedIds: ReadonlySet<string>, depth = 0, prefix = ''): StoryTreeNode[] {
  return nodes.map((node, index) => {
    const id = prefix ? `${prefix}-${index}` : String(index);
    const kind = taggedIds.has(node.id) ? node.kind : defaultKindForDepth(depth);
    return { ...node, id, kind, children: finalizeTree(node.children, taggedIds, depth + 1, id) };
  });
}

function reindex(nodes: StoryTreeNode[], prefix = ''): StoryTreeNode[] {
  return nodes.map((node, index) => {
    const id = prefix ? `${prefix}-${index}` : String(index);
    return { ...node, id, children: reindex(node.children, id) };
  });
}

function cloneTree(nodes: StoryTreeNode[]): StoryTreeNode[] {
  return nodes.map(node => ({ ...node, children: cloneTree(node.children) }));
}

function trimBody(lines: string[]): string {
  let start = 0;
  let end = lines.length;
  while (start < end && !lines[start].trim()) start += 1;
  while (end > start && !lines[end - 1].trim()) end -= 1;
  return lines.slice(start, end).join('\n');
}

function leadingProseTitle(prose: string): { title: string; body: string } {
  const lines = prose.split('\n');
  const firstIndex = lines.findIndex(line => line.trim());
  if (firstIndex < 0) return { title: '故事总纲', body: '' };
  const first = lines[firstIndex].trim();
  const rest = trimBody(lines.slice(firstIndex + 1));
  if (!rest && first.length <= 40) return { title: first, body: '' };
  return { title: '故事总纲', body: prose };
}

// Project outlines remain clean Markdown so AI prompts, backups and diffs share one source.
export function parseStoryTree(outline: string): StoryTreeNode[] {
  const normalized = outline.replace(/\r\n?/g, '\n');
  if (!normalized.trim()) return [];

  const lines = normalized.split('\n');
  const roots: StoryTreeNode[] = [];
  const stack: Array<{ level: number; node: StoryTreeNode }> = [];
  const leadingLines: string[] = [];
  const taggedIds = new Set<string>();
  let nextTempId = 0;
  let currentBody: string[] | undefined;
  let activeFence: string | undefined;
  let hasTopLevelH1 = false;

  const flushBody = () => {
    if (stack.length && currentBody) {
      stack[stack.length - 1].node.body = trimBody(currentBody);
    }
    currentBody = undefined;
  };

  for (const line of lines) {
    const fence = line.match(fencePattern);
    if (fence) {
      const marker = fence[1];
      if (!activeFence) activeFence = marker;
      else if (activeFence === marker) activeFence = undefined;
    }

    const heading = !activeFence ? line.match(headingPattern) : null;
    if (heading) {
      flushBody();
      const level = heading[1].length;
      if (level === 1) hasTopLevelH1 = true;
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      const depth = stack.length;
      const { kind, title } = parseHeadingTitle(heading[2]);
      const tempId = String(nextTempId++);
      if (kind) taggedIds.add(tempId);
      const node: StoryTreeNode = { id: tempId, kind: kind ?? defaultKindForDepth(depth), title, body: '', children: [] };
      if (stack.length) stack[stack.length - 1].node.children.push(node);
      else roots.push(node);
      stack.push({ level, node });
      currentBody = [];
      continue;
    }

    if (currentBody) currentBody.push(line);
    else leadingLines.push(line);
  }
  flushBody();

  const leadingProse = trimBody(leadingLines);
  if (!roots.length) {
    if (!leadingProse) return [];
    const { title, body } = leadingProseTitle(leadingProse);
    return reindex([{ id: '', kind: 'goal', title, body, children: [] }]);
  }

  if (leadingProse) {
    if (!hasTopLevelH1) {
      const root: StoryTreeNode = {
        id: String(nextTempId++),
        kind: 'goal',
        title: '故事总纲',
        body: leadingProse,
        children: roots,
      };
      return finalizeTree([root], taggedIds);
    }
    return finalizeTree([
      { id: String(nextTempId++), kind: 'goal', title: '故事总纲', body: leadingProse, children: [] },
      ...roots,
    ], taggedIds);
  }

  return finalizeTree(roots, taggedIds);
}

export function formatStoryTree(roots: StoryTreeNode[]): string {
  const sections: string[] = [];
  const visit = (nodes: StoryTreeNode[], depth: number) => {
    for (const node of nodes) {
      const hashes = '#'.repeat(Math.min(depth + 1, MAX_STORY_TREE_DEPTH));
      const title = node.title.trim() || '未命名节点';
      sections.push(`${hashes} [${storyNodeNames[node.kind]}] ${title}`);
      const body = node.body.replace(/\r\n?/g, '\n').trim();
      if (body) sections.push(body);
      visit(node.children, depth + 1);
    }
  };
  visit(roots, 0);
  return sections.join('\n\n');
}

export function findStoryNode(roots: StoryTreeNode[], id?: string): StoryTreeNode | undefined {
  if (!id) return undefined;
  for (const node of roots) {
    if (node.id === id) return node;
    const found = findStoryNode(node.children, id);
    if (found) return found;
  }
  return undefined;
}

export function storyNodeDepth(roots: StoryTreeNode[], id?: string, depth = 0): number {
  if (!id) return -1;
  for (const node of roots) {
    if (node.id === id) return depth;
    const found = storyNodeDepth(node.children, id, depth + 1);
    if (found >= 0) return found;
  }
  return -1;
}

export function storyAncestorIds(roots: StoryTreeNode[], targetId?: string): Set<string> {
  const path: string[] = [];
  if (!targetId) return new Set(path);
  const walk = (nodes: StoryTreeNode[]): boolean => {
    for (const node of nodes) {
      path.push(node.id);
      if (node.id === targetId || walk(node.children)) return true;
      path.pop();
    }
    return false;
  };
  walk(roots);
  return new Set(path);
}

export function countDescendants(node: StoryTreeNode): number {
  let count = node.children.length;
  for (const child of node.children) count += countDescendants(child);
  return count;
}

export function siblingPosition(roots: StoryTreeNode[], id: string): { index: number; total: number } | undefined {
  const find = (nodes: StoryTreeNode[]): { index: number; total: number } | undefined => {
    const index = nodes.findIndex(node => node.id === id);
    if (index >= 0) return { index, total: nodes.length };
    for (const node of nodes) {
      const nested = find(node.children);
      if (nested) return nested;
    }
    return undefined;
  };
  return find(roots);
}

const TEMP_ID = '__story_tree_target__';

function findId(roots: StoryTreeNode[], marker: string): string | undefined {
  for (const node of roots) {
    if (node.id === marker) return node.id;
    const found = findId(node.children, marker);
    if (found) return found;
  }
  return undefined;
}

function reindexWithTarget(nodes: StoryTreeNode[], marker: string, prefix = ''): { nodes: StoryTreeNode[]; targetId?: string } {
  let targetId: string | undefined;
  const mapped = nodes.map((node, index) => {
    const id = prefix ? `${prefix}-${index}` : String(index);
    if (node.id === marker) targetId = id;
    const childResult = reindexWithTarget(node.children, marker, id);
    if (childResult.targetId) targetId = childResult.targetId;
    return { ...node, id, children: childResult.nodes };
  });
  return { nodes: mapped, targetId };
}

export function addStoryNode(
  roots: StoryTreeNode[],
  parentId: string | undefined,
  data: { kind: StoryNodeKind; title: string; body?: string },
): { roots: StoryTreeNode[]; id: string } {
  const next = cloneTree(roots);
  const created: StoryTreeNode = {
    id: TEMP_ID,
    kind: data.kind,
    title: data.title,
    body: data.body ?? '',
    children: [],
  };
  if (!parentId) {
    next.push(created);
  } else {
    const parentDepth = storyNodeDepth(next, parentId);
    const parent = findStoryNode(next, parentId);
    if (!parent || parentDepth < 0 || parentDepth >= MAX_STORY_TREE_DEPTH - 1) {
      return { roots, id: parentId };
    }
    parent.children.push(created);
  }
  const result = reindexWithTarget(next, TEMP_ID);
  return { roots: result.nodes, id: result.targetId ?? findId(result.nodes, TEMP_ID) ?? '0' };
}

export function updateStoryNode(
  roots: StoryTreeNode[],
  id: string,
  patch: Partial<Pick<StoryTreeNode, 'kind' | 'title' | 'body'>>,
): StoryTreeNode[] {
  const next = cloneTree(roots);
  const target = findStoryNode(next, id);
  if (!target) return roots;
  if (patch.kind !== undefined) target.kind = patch.kind;
  if (patch.title !== undefined) target.title = patch.title;
  if (patch.body !== undefined) target.body = patch.body;
  return reindex(next);
}

export function removeStoryNode(roots: StoryTreeNode[], id: string): StoryTreeNode[] {
  const filter = (nodes: StoryTreeNode[]): StoryTreeNode[] =>
    nodes.filter(node => node.id !== id).map(node => ({ ...node, children: filter(node.children) }));
  return reindex(filter(roots));
}

export function moveStoryNode(
  roots: StoryTreeNode[],
  id: string,
  direction: -1 | 1,
): { roots: StoryTreeNode[]; id: string } {
  const next = cloneTree(roots);
  let moved = false;
  const swapIn = (nodes: StoryTreeNode[]): boolean => {
    const index = nodes.findIndex(node => node.id === id);
    if (index >= 0) {
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= nodes.length) return true;
      const [item] = nodes.splice(index, 1);
      item.id = TEMP_ID;
      nodes.splice(targetIndex, 0, item);
      moved = true;
      return true;
    }
    return nodes.some(node => swapIn(node.children));
  };
  swapIn(next);
  if (!moved) return { roots, id };
  const result = reindexWithTarget(next, TEMP_ID);
  return { roots: result.nodes, id: result.targetId ?? id };
}
