import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Box, Group, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, FileText, Plus, Trash2, X } from './icons';
import { Badge, Button, Confirm, IconButton, Modal, ModalPresence, Paper, Select, TextInput, Textarea, Title } from './components';
import {
  MAX_STORY_TREE_DEPTH,
  addStoryNode,
  countDescendants,
  defaultChildKind,
  findStoryNode,
  formatStoryTree,
  moveStoryNode,
  parseStoryTree,
  removeStoryNode,
  siblingPosition,
  storyAncestorIds,
  storyNodeDepth,
  storyNodeKinds,
  storyNodeNames,
  updateStoryNode,
  type StoryNodeKind,
  type StoryTreeNode,
} from './storyTree';
import './StoryTreeEditor.css';

const badgeStyles: Record<StoryNodeKind, { backgroundColor: string; color: string }> = {
  goal: { backgroundColor: '#fdf0e7', color: '#a83c00' },
  stage: { backgroundColor: '#fdf3e1', color: '#8c5300' },
  event: { backgroundColor: '#f2f2ef', color: '#4a4a46' },
  turn: { backgroundColor: '#f9edf1', color: '#8c3450' },
  branch: { backgroundColor: '#f2f3f5', color: '#565b66' },
  outcome: { backgroundColor: '#e9f2eb', color: '#2e5d38' },
};

function KindBadge({ kind }: { kind: StoryNodeKind }) {
  return (
    <Badge
      size="sm"
      radius="sm"
      styles={{
        root: {
          ...badgeStyles[kind],
          height: 22,
          paddingInline: 8,
          fontSize: 12,
          fontWeight: 500,
          lineHeight: 1,
          flexShrink: 0,
        },
      }}
    >
      {storyNodeNames[kind]}
    </Badge>
  );
}

function RowIconButton({
  icon: Icon,
  label,
  disabled,
  danger = false,
  onClick,
}: {
  icon: typeof Plus;
  label: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip label={label} openDelay={350}>
      <ActionIcon
        className="story-tree-icon-btn"
        data-danger={danger ? 'true' : undefined}
        size={26}
        variant="subtle"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        <Icon size={15} />
      </ActionIcon>
    </Tooltip>
  );
}

function collectCollapsibleIds(nodes: StoryTreeNode[], minDepth = 0, depth = 0): string[] {
  const ids: string[] = [];
  for (const node of nodes) {
    if (node.children.length > 0) {
      if (depth >= minDepth) ids.push(node.id);
      ids.push(...collectCollapsibleIds(node.children, minDepth, depth + 1));
    }
  }
  return ids;
}

function countAllNodes(nodes: StoryTreeNode[]): number {
  let total = 0;
  for (const node of nodes) {
    total += 1 + countAllNodes(node.children);
  }
  return total;
}

type OutlineListProps = {
  roots: StoryTreeNode[];
  collapsedIds: ReadonlySet<string>;
  selectedId?: string;
  onSelect: (id: string) => void;
  onToggleCollapse: (id: string) => void;
  onAddChild: (parentId: string) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  onRequestRemove: (node: StoryTreeNode) => void;
};

function StoryOutlineList({ roots, collapsedIds, selectedId, onSelect, onToggleCollapse, onAddChild, onMove, onRequestRemove }: OutlineListProps) {
  const pathIds = useMemo(() => storyAncestorIds(roots, selectedId), [roots, selectedId]);

  const renderNodes = (nodes: StoryTreeNode[], depth: number) => nodes.map((node, index) => {
    const collapsed = collapsedIds.has(node.id);
    const hasChildren = node.children.length > 0;
    const canAddChild = depth < MAX_STORY_TREE_DEPTH - 1;
    const onPath = pathIds.has(node.id);
    const bodyPreview = node.body.replace(/\s+/g, ' ').trim();
    const isRoot = depth === 0;
    const row = (
      <div
        className="story-tree-outline-row"
        data-depth={depth}
        data-selected={selectedId === node.id ? 'true' : 'false'}
      >
        <div className="story-tree-chevron">
          {hasChildren && (
            <ActionIcon
              className="story-tree-icon-btn"
              size={26}
              variant="subtle"
              aria-label={collapsed ? `展开${node.title}` : `折叠${node.title}`}
              onClick={() => onToggleCollapse(node.id)}
            >
              {collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
            </ActionIcon>
          )}
        </div>

        <UnstyledButton
          className="story-tree-outline-main"
          onClick={() => onSelect(node.id)}
          aria-label={`编辑${storyNodeNames[node.kind]}${node.title}`}
        >
          <div className="story-tree-outline-head">
            <KindBadge kind={node.kind} />
            <Text
              size={isRoot ? 'md' : 'sm'}
              fw={isRoot ? 600 : depth === 1 ? 500 : 400}
              c={isRoot ? 'dark.8' : 'dark.7'}
              truncate
              style={{ flex: 1, minWidth: 0 }}
            >
              {node.title}
            </Text>
          </div>
          {bodyPreview && (
            <Text
              className="story-tree-outline-preview"
              size="xs"
              c="dimmed"
              truncate
            >
              {bodyPreview}
            </Text>
          )}
        </UnstyledButton>

        {collapsed && hasChildren && (
          <div className="story-tree-outline-trailing">
            <span className="story-tree-outline-count">{countDescendants(node)} 项</span>
          </div>
        )}

        <div className="story-tree-outline-actions">
          {canAddChild && (
            <RowIconButton icon={Plus} label={`为${node.title}添加子节点`} onClick={() => onAddChild(node.id)} />
          )}
          <RowIconButton icon={ArrowUp} label={`上移${node.title}`} disabled={index === 0} onClick={() => onMove(node.id, -1)} />
          <RowIconButton icon={ArrowDown} label={`下移${node.title}`} disabled={index === nodes.length - 1} onClick={() => onMove(node.id, 1)} />
          <RowIconButton icon={Trash2} label={`删除${node.title}`} danger onClick={() => onRequestRemove(node)} />
        </div>
      </div>
    );

    if (!hasChildren || collapsed) {
      return (
        <Box key={node.id} className="story-tree-outline-group" data-depth={depth}>
          {row}
        </Box>
      );
    }

    return (
      <Box key={node.id} className="story-tree-outline-group" data-depth={depth}>
        {row}
        <Box className="story-tree-outline-guide" data-on-path={onPath ? 'true' : 'false'}>
          {renderNodes(node.children, depth + 1)}
        </Box>
      </Box>
    );
  });

  return <div className="story-tree-outline">{renderNodes(roots, 0)}</div>;
}

export function StoryTreePreview({ outline }: { outline: string }) {
  const roots = useMemo(() => parseStoryTree(outline), [outline]);
  const totalNodes = useMemo(() => countAllNodes(roots), [roots]);
  const collapsibleIds = useMemo(() => collectCollapsibleIds(roots), [roots]);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(
    () => new Set(collectCollapsibleIds(parseStoryTree(outline), 1)),
  );
  const [expandedBodyId, setExpandedBodyId] = useState<string>();

  const handleToggleCollapse = useCallback((id: string) => {
    setCollapsedIds(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  if (!roots.length) {
    return (
      <Stack align="center" justify="center" mih={120}>
        <Text size="sm" c="dimmed">暂无总纲</Text>
      </Stack>
    );
  }

  const renderNodes = (nodes: StoryTreeNode[], depth: number) => nodes.map(node => {
    const collapsed = collapsedIds.has(node.id);
    const hasChildren = node.children.length > 0;
    const bodyText = node.body.replace(/\s+/g, ' ').trim();
    const isBodyExpanded = expandedBodyId === node.id;
    const isRoot = depth === 0;
    const row = (
      <div
        className="story-tree-outline-row"
        data-depth={depth}
        data-selected={isBodyExpanded ? 'true' : 'false'}
      >
        <div className="story-tree-chevron">
          {hasChildren && (
            <ActionIcon
              className="story-tree-icon-btn"
              size={26}
              variant="subtle"
              aria-label={collapsed ? `展开${node.title}` : `折叠${node.title}`}
              onClick={() => handleToggleCollapse(node.id)}
            >
              {collapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
            </ActionIcon>
          )}
        </div>
        <UnstyledButton
          className="story-tree-outline-main"
          onClick={() => {
            if (hasChildren) {
              const willExpand = collapsedIds.has(node.id);
              handleToggleCollapse(node.id);
              setExpandedBodyId(willExpand ? node.id : undefined);
            } else if (bodyText) {
              setExpandedBodyId(previous => (previous === node.id ? undefined : node.id));
            }
          }}
        >
          <div className="story-tree-outline-head">
            <KindBadge kind={node.kind} />
            <Text
              size={isRoot ? 'md' : 'sm'}
              fw={isRoot ? 600 : depth === 1 ? 500 : 400}
              c={isRoot ? 'dark.8' : 'dark.7'}
              truncate={!isBodyExpanded}
              style={{ flex: 1, minWidth: 0 }}
            >
              {node.title}
            </Text>
          </div>
          {bodyText && (
            <Text
              className="story-tree-outline-preview"
              size="xs"
              c="dimmed"
              truncate={!isBodyExpanded}
              style={isBodyExpanded ? { whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } : undefined}
            >
              {isBodyExpanded ? node.body.trim() : bodyText}
            </Text>
          )}
        </UnstyledButton>
        {collapsed && hasChildren && (
          <div className="story-tree-outline-trailing">
            <span className="story-tree-outline-count">{countDescendants(node)} 项</span>
          </div>
        )}
      </div>
    );

    if (!hasChildren || collapsed) {
      return (
        <Box key={node.id} className="story-tree-outline-group" data-depth={depth}>
          {row}
        </Box>
      );
    }

    return (
      <Box key={node.id} className="story-tree-outline-group" data-depth={depth}>
        {row}
        <Box className="story-tree-outline-guide" data-on-path="false">
          {renderNodes(node.children, depth + 1)}
        </Box>
      </Box>
    );
  });

  return (
    <Stack gap="sm" className="story-tree-preview">
      <div className="story-tree-toolbar">
        <Text size="xs" c="dimmed">{totalNodes} 个节点</Text>
        {collapsibleIds.length > 0 && (
          collapsedIds.size > 0
            ? <Button onClick={() => setCollapsedIds(new Set())}>展开全部</Button>
            : <Button onClick={() => setCollapsedIds(new Set(collapsibleIds))}>折叠全部</Button>
        )}
      </div>
      <div className="story-tree-outline">{renderNodes(roots, 0)}</div>
    </Stack>
  );
}

type InspectorProps = {
  node: StoryTreeNode;
  depth: number;
  position?: { index: number; total: number };
  focusTitle: boolean;
  onTitleFocused: () => void;
  onUpdate: (patch: Partial<Pick<StoryTreeNode, 'kind' | 'title' | 'body'>>) => void;
  onAddChild: () => void;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
  onClose: () => void;
};

function StoryNodeInspector({ node, depth, position, focusTitle, onTitleFocused, onUpdate, onAddChild, onMove, onRemove, onClose }: InspectorProps) {
  const [title, setTitle] = useState(node.title);
  const committedRef = useRef(node.title);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (node.title !== committedRef.current) {
      committedRef.current = node.title;
      setTitle(node.title);
    }
  }, [node.title]);

  useEffect(() => {
    if (!focusTitle) return;
    inputRef.current?.focus();
    inputRef.current?.select();
    onTitleFocused();
  }, [focusTitle, onTitleFocused]);

  const handleTitleChange = (value: string) => {
    setTitle(value);
    if (value.trim()) {
      committedRef.current = value;
      onUpdate({ title: value });
    }
  };

  const handleTitleBlur = () => {
    if (!title.trim()) {
      setTitle(committedRef.current || '未命名节点');
      onUpdate({ title: committedRef.current || '未命名节点' });
    }
  };

  const canAddChild = depth < MAX_STORY_TREE_DEPTH - 1;
  const canMoveUp = !!position && position.index > 0;
  const canMoveDown = !!position && position.index < position.total - 1;

  return (
    <Paper component="aside" className="story-tree-inspector" p={0} aria-label="节点详情">
      <div className="story-tree-inspector-header">
        <Group gap="sm" wrap="nowrap">
          <Title order={3}>节点详情</Title>
          <KindBadge kind={node.kind} />
        </Group>
        <IconButton icon={X} label="关闭详情" onClick={onClose} />
      </div>

      <Stack gap="md" className="story-tree-inspector-body">
        <Select
          label="类型"
          value={node.kind}
          onChange={value => onUpdate({ kind: value as StoryNodeKind })}
          options={storyNodeKinds.map(kind => ({ value: kind, label: storyNodeNames[kind] }))}
        />
        <TextInput
          ref={inputRef}
          label="标题"
          required
          value={title}
          onChange={event => handleTitleChange(event.currentTarget.value)}
          onBlur={handleTitleBlur}
        />
        <Textarea
          label="内容"
          placeholder="核心冲突、变化或结果"
          autosize
          minRows={6}
          maxRows={14}
          value={node.body}
          onChange={event => onUpdate({ body: event.currentTarget.value })}
        />
      </Stack>

      <div className="story-tree-inspector-footer">
        <Button icon={Plus} disabled={!canAddChild} onClick={onAddChild}>添加子节点</Button>
        <RowIconButton icon={ArrowUp} label="上移节点" disabled={!canMoveUp} onClick={() => onMove(-1)} />
        <RowIconButton icon={ArrowDown} label="下移节点" disabled={!canMoveDown} onClick={() => onMove(1)} />
        <Box style={{ marginLeft: 'auto' }}>
          <RowIconButton icon={Trash2} label="删除节点" danger onClick={onRemove} />
        </Box>
      </div>
    </Paper>
  );
}

export function StoryTreeEditor({ outline, onChange }: { outline: string; onChange: (outline: string) => void }) {
  const [selectedId, setSelectedId] = useState<string | undefined>(() => parseStoryTree(outline)[0]?.id);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(
    () => new Set(collectCollapsibleIds(parseStoryTree(outline), 1)),
  );
  const [focusTitleId, setFocusTitleId] = useState<string>();
  const [removeTarget, setRemoveTarget] = useState<StoryTreeNode>();
  const [rawOpen, setRawOpen] = useState(false);
  const [rawText, setRawText] = useState('');

  const roots = useMemo(() => parseStoryTree(outline), [outline]);
  const totalNodes = useMemo(() => countAllNodes(roots), [roots]);
  const collapsibleIds = useMemo(() => collectCollapsibleIds(roots), [roots]);
  const selectedNode = useMemo(() => findStoryNode(roots, selectedId), [roots, selectedId]);
  const selectedDepth = useMemo(() => storyNodeDepth(roots, selectedId), [roots, selectedId]);
  const selectedPos = useMemo(() => (selectedId ? siblingPosition(roots, selectedId) : undefined), [roots, selectedId]);

  const commit = useCallback((nextRoots: StoryTreeNode[]) => {
    onChange(formatStoryTree(nextRoots));
  }, [onChange]);

  const handleToggleCollapse = useCallback((id: string) => {
    setCollapsedIds(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleExpandAll = useCallback(() => {
    setCollapsedIds(new Set());
  }, []);

  const handleCollapseAll = useCallback(() => {
    setCollapsedIds(new Set(collapsibleIds));
  }, [collapsibleIds]);

  const handleAddRoot = useCallback(() => {
    const result = addStoryNode(roots, undefined, { kind: 'goal', title: '新终局目标' });
    commit(result.roots);
    setSelectedId(result.id);
    setFocusTitleId(result.id);
  }, [roots, commit]);

  const handleAddChild = useCallback((parentId: string) => {
    const parent = findStoryNode(roots, parentId);
    if (!parent) return;
    const childKind = defaultChildKind(parent.kind);
    const result = addStoryNode(roots, parentId, { kind: childKind, title: `新${storyNodeNames[childKind]}` });
    if (result.roots === roots) return;
    setCollapsedIds(previous => {
      if (!previous.has(parentId)) return previous;
      const next = new Set(previous);
      next.delete(parentId);
      return next;
    });
    commit(result.roots);
    setSelectedId(result.id);
    setFocusTitleId(result.id);
  }, [roots, commit]);

  const handleUpdate = useCallback((id: string, patch: Partial<Pick<StoryTreeNode, 'kind' | 'title' | 'body'>>) => {
    commit(updateStoryNode(roots, id, patch));
  }, [roots, commit]);

  const handleMove = useCallback((id: string, direction: -1 | 1) => {
    const result = moveStoryNode(roots, id, direction);
    if (result.roots === roots) return;
    commit(result.roots);
    setSelectedId(result.id);
    setCollapsedIds(previous => {
      if (!previous.size) return previous;
      const swap = (value: string) => {
        if (value === id) return result.id;
        if (value.startsWith(`${id}-`)) return `${result.id}${value.slice(id.length)}`;
        if (value === result.id) return id;
        if (value.startsWith(`${result.id}-`)) return `${id}${value.slice(result.id.length)}`;
        return value;
      };
      return new Set([...previous].map(swap));
    });
  }, [roots, commit]);

  const handleConfirmRemove = useCallback(() => {
    if (!removeTarget) return;
    const targetId = removeTarget.id;
    commit(removeStoryNode(roots, targetId));
    if (selectedId === targetId || selectedId?.startsWith(`${targetId}-`)) setSelectedId(undefined);
    setCollapsedIds(new Set());
  }, [removeTarget, roots, selectedId, commit]);

  const openRawEditor = () => {
    setRawText(outline);
    setRawOpen(true);
  };

  const saveRawEditor = () => {
    const nextRoots = parseStoryTree(rawText);
    onChange(rawText);
    setSelectedId(nextRoots[0]?.id);
    setCollapsedIds(new Set(collectCollapsibleIds(nextRoots, 1)));
    setRawOpen(false);
  };

  const clearFocusTitle = useCallback(() => setFocusTitleId(undefined), []);

  const removeDescendants = removeTarget ? countDescendants(removeTarget) : 0;

  return (
    <Stack gap="md" style={{ flex: 1 }}>
      <div className="story-tree-toolbar">
        <Group gap="sm" align="baseline">
          <Title order={3}>总纲结构</Title>
          {totalNodes > 0 && <Text size="xs" c="dimmed">{totalNodes} 个节点</Text>}
        </Group>
        <Group gap="sm">
          {collapsibleIds.length > 0 && (
            collapsedIds.size > 0
              ? <Button onClick={handleExpandAll}>展开全部</Button>
              : <Button onClick={handleCollapseAll}>折叠全部</Button>
          )}
          <Button icon={FileText} onClick={openRawEditor}>编辑文本</Button>
          <Button primary icon={Plus} onClick={handleAddRoot}>添加终局</Button>
        </Group>
      </div>

      {!roots.length ? (
        <Stack align="center" justify="center" gap="md" mih={360} style={{ flex: 1 }}>
          <Text size="sm" c="dimmed" ta="center">暂无总纲</Text>
          <Group gap="sm">
            <Button primary icon={Plus} onClick={handleAddRoot}>添加终局</Button>
            <Button icon={FileText} onClick={openRawEditor}>编辑文本</Button>
          </Group>
        </Stack>
      ) : (
        <Box className="story-tree-workspace" data-inspector={selectedNode ? 'open' : 'closed'}>
          <Paper component="section" className="story-tree-surface" p="md">
            <StoryOutlineList
              roots={roots}
              collapsedIds={collapsedIds}
              selectedId={selectedNode?.id}
              onSelect={setSelectedId}
              onToggleCollapse={handleToggleCollapse}
              onAddChild={handleAddChild}
              onMove={handleMove}
              onRequestRemove={setRemoveTarget}
            />
          </Paper>

          {selectedNode && (
            <StoryNodeInspector
              key={selectedNode.id}
              node={selectedNode}
              depth={selectedDepth}
              position={selectedPos}
              focusTitle={focusTitleId === selectedNode.id}
              onTitleFocused={clearFocusTitle}
              onUpdate={patch => handleUpdate(selectedNode.id, patch)}
              onAddChild={() => handleAddChild(selectedNode.id)}
              onMove={direction => handleMove(selectedNode.id, direction)}
              onRemove={() => setRemoveTarget(selectedNode)}
              onClose={() => setSelectedId(undefined)}
            />
          )}
        </Box>
      )}

      <ModalPresence>
        {removeTarget && (
          <Confirm
            title="删除节点"
            content={
              removeDescendants > 0
                ? `确认删除「${removeTarget.title}」及其 ${removeDescendants} 个子节点？`
                : `确认删除「${removeTarget.title}」？`
            }
            onClose={() => setRemoveTarget(undefined)}
            onConfirm={handleConfirmRemove}
          />
        )}
      </ModalPresence>

      <ModalPresence>
        {rawOpen && (
          <Modal
            title="编辑总纲文本"
            wide
            onClose={() => setRawOpen(false)}
            footer={(
              <>
                <Button onClick={() => setRawOpen(false)}>取消</Button>
                <Button primary onClick={saveRawEditor}>保存</Button>
              </>
            )}
          >
            <Textarea
              aria-label="故事总纲文本"
              autosize
              minRows={12}
              maxRows={28}
              placeholder="# [终局] 故事终局目标"
              value={rawText}
              onChange={event => setRawText(event.currentTarget.value)}
            />
          </Modal>
        )}
      </ModalPresence>
    </Stack>
  );
}
