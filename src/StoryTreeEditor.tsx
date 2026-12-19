import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActionIcon, Box, Group, Stack, Text, UnstyledButton } from '@mantine/core';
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
  goal: { backgroundColor: '#f8e1d2', color: '#a24000' },
  stage: { backgroundColor: '#ffeed5', color: '#8a5200' },
  event: { backgroundColor: 'rgba(0, 0, 0, 0.06)', color: '#454545' },
  turn: { backgroundColor: '#ffeed5', color: '#7a4900' },
  branch: { backgroundColor: '#efefef', color: '#525252' },
  outcome: { backgroundColor: '#e6eee6', color: '#35523b' },
};

function KindBadge({ kind }: { kind: StoryNodeKind }) {
  return <Badge styles={{ root: { ...badgeStyles[kind], flexShrink: 0 } }}>{storyNodeNames[kind]}</Badge>;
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
    const row = (
      <div
        className="story-tree-outline-row"
        data-selected={selectedId === node.id ? 'true' : 'false'}
      >
        {hasChildren ? (
          <ActionIcon
            size={28}
            variant="subtle"
            color="gray"
            aria-label={collapsed ? `展开${node.title}` : `折叠${node.title}`}
            onClick={() => onToggleCollapse(node.id)}
          >
            {collapsed ? <ChevronRight size={17} /> : <ChevronDown size={17} />}
          </ActionIcon>
        ) : (
          <Box w={28} style={{ flexShrink: 0 }} />
        )}
        <KindBadge kind={node.kind} />
        <UnstyledButton className="story-tree-outline-main" onClick={() => onSelect(node.id)} aria-label={`编辑${storyNodeNames[node.kind]}${node.title}`}>
          <Group gap="sm" wrap="nowrap" miw={0}>
            <Text size={depth === 0 ? 'md' : 'sm'} fw={depth <= 1 ? 500 : 400} truncate style={{ flexShrink: 0, maxWidth: '100%' }}>
              {node.title}
            </Text>
            {bodyPreview && (
              <Text size="sm" c="dimmed" truncate style={{ flex: 1, minWidth: 0 }}>
                {bodyPreview}
              </Text>
            )}
            {collapsed && hasChildren && (
              <Badge styles={{ root: { backgroundColor: 'rgba(0, 0, 0, 0.05)', color: '#595959', flexShrink: 0 } }}>
                {countDescendants(node)} 项
              </Badge>
            )}
          </Group>
        </UnstyledButton>
        <Group gap={2} wrap="nowrap" style={{ flexShrink: 0 }}>
          {canAddChild && <IconButton icon={Plus} label={`为${node.title}添加子节点`} onClick={() => onAddChild(node.id)} />}
          <IconButton icon={ArrowUp} label={`上移${node.title}`} disabled={index === 0} onClick={() => onMove(node.id, -1)} />
          <IconButton icon={ArrowDown} label={`下移${node.title}`} disabled={index === nodes.length - 1} onClick={() => onMove(node.id, 1)} />
          <IconButton icon={Trash2} label={`删除${node.title}`} onClick={() => onRequestRemove(node)} />
        </Group>
      </div>
    );

    if (!hasChildren || collapsed) return <Box key={node.id}>{row}</Box>;
    return (
      <Box key={node.id}>
        {row}
        <Box className="story-tree-outline-guide" data-on-path={onPath ? 'true' : 'false'} pl={24}>
          {renderNodes(node.children, depth + 1)}
        </Box>
      </Box>
    );
  });

  return <Stack gap={2} className="story-tree-outline">{renderNodes(roots, 0)}</Stack>;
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
    <Paper component="aside" className="story-tree-inspector" p="lg" aria-label="节点详情">
      <Stack gap="md">
        <Group justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            <Title order={3}>节点详情</Title>
            <KindBadge kind={node.kind} />
          </Group>
          <IconButton icon={X} label="关闭详情" onClick={onClose} />
        </Group>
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
          minRows={5}
          maxRows={14}
          value={node.body}
          onChange={event => onUpdate({ body: event.currentTarget.value })}
        />
        <Group gap="sm">
          <Button icon={Plus} disabled={!canAddChild} onClick={onAddChild}>添加子节点</Button>
          <IconButton icon={ArrowUp} label="上移节点" disabled={!canMoveUp} onClick={() => onMove(-1)} />
          <IconButton icon={ArrowDown} label="下移节点" disabled={!canMoveDown} onClick={() => onMove(1)} />
        </Group>
        <Group justify="flex-end" pt="xs" style={{ borderTop: '1px solid var(--mantine-color-gray-2)' }}>
          <Button danger icon={Trash2} onClick={onRemove}>删除节点</Button>
        </Group>
      </Stack>
    </Paper>
  );
}

export function StoryTreeEditor({ outline, onChange }: { outline: string; onChange: (outline: string) => void }) {
  const [selectedId, setSelectedId] = useState<string>();
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [focusTitleId, setFocusTitleId] = useState<string>();
  const [removeTarget, setRemoveTarget] = useState<StoryTreeNode>();
  const [rawOpen, setRawOpen] = useState(false);
  const [rawText, setRawText] = useState('');

  const roots = useMemo(() => parseStoryTree(outline), [outline]);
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
    onChange(rawText);
    setSelectedId(undefined);
    setCollapsedIds(new Set());
    setRawOpen(false);
  };

  const clearFocusTitle = useCallback(() => setFocusTitleId(undefined), []);

  const removeDescendants = removeTarget ? countDescendants(removeTarget) : 0;

  return (
    <Stack gap="lg" style={{ flex: 1 }}>
      <Group justify="flex-end" gap="sm">
        {collapsedIds.size > 0 && <Button onClick={handleExpandAll}>展开全部</Button>}
        <Button icon={FileText} onClick={openRawEditor}>编辑文本</Button>
        <Button primary icon={Plus} onClick={handleAddRoot}>添加终局</Button>
      </Group>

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
          <Paper component="section" className="surface" p="lg">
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
