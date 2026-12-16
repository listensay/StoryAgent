import { type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Accordion, Box, Checkbox, Drawer, Group, NavLink, ScrollArea, SimpleGrid, Stack, Text, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { Check, ChevronLeft, FileText, FolderOpen, List, X } from './icons';
import { Button, EmptyState, IconButton } from './components';
import { type Skill, type TaskKind, taskNames } from './domain';
import { manualEntry, manualSource, rulesFromEntry, skillSourceLabel, validateManualSkill } from './manualSkill';
import { Markdown } from './Markdown';
import { highlightMarkdown } from './markdownHighlight';
import { archiveSkill } from './skillVersions';
import { type Store } from './useWorkspace';
import { WritingAppearanceControl } from './WritingAppearanceControl';
import {
  clampDirectoryWidth,
  DEFAULT_DIRECTORY_WIDTH,
  defaultWritingPreferences,
  manuscriptContrast,
  MAX_DIRECTORY_WIDTH,
  MIN_DIRECTORY_WIDTH,
  type WritingPreferences,
} from './writingPreferences';
import './pages/Writing.css';
import './SkillEditor.css';

type SkillFile = Skill['files'][number];
type TreeNode = { name: string; path: string; file?: SkillFile; children: TreeNode[] };

function fileLabel(skill: Skill, file: SkillFile) {
  if (skill.resourceMode === 'relevant' && file.path !== 'SKILL.md') {
    const heading = file.content.match(/^##[ \t]+(.+)$/m)?.[1] ?? file.content.match(/^#[ \t]+(.+)$/m)?.[1];
    if (heading) return heading;
  }
  return file.path.split('/').pop() ?? file.path;
}

function buildFileTree(files: SkillFile[]): TreeNode[] {
  const root: TreeNode[] = [];
  for (const file of files) {
    const parts = file.path.split('/').filter(Boolean);
    let level = root;
    let currentPath = '';
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const isFile = i === parts.length - 1;
      let node = level.find(n => n.name === part && !!n.file === isFile);
      if (!node) {
        node = { name: part, path: currentPath, file: isFile ? file : undefined, children: [] };
        level.push(node);
      }
      level = node.children;
    }
  }
  const sortNodes = (nodes: TreeNode[]) => {
    nodes.sort((a, b) => {
      if (a.path === 'SKILL.md') return -1;
      if (b.path === 'SKILL.md') return 1;
      if (!!a.file !== !!b.file) return a.file ? 1 : -1;
      return a.name.localeCompare(b.name, 'zh-CN');
    });
    for (const node of nodes) sortNodes(node.children);
  };
  sortNodes(root);
  return root;
}

function withMetadataInEntry(skill: Skill, files = skill.files): Skill['files'] {
  return files.map(f => {
    if (skill.source === manualSource && f.path === 'SKILL.md' && !/^\uFEFF?---\s*\n/.test(f.content)) {
      return { ...f, content: manualEntry({ ...skill, rules: rulesFromEntry(f.content) }) };
    }
    return { ...f };
  });
}

export function SkillEditor({ store, skill, onClose }: { store: Store; skill: Skill; onClose: () => void }) {
  const [draft, setDraft] = useState<Skill>(() => ({ ...structuredClone(skill), files: withMetadataInEntry(skill) }));
  const [activePath, setActivePath] = useState(() => skill.files[0]?.path ?? 'SKILL.md');
  const [showSidebar, setShowSidebar] = useState(true);
  const [taskDrawerOpen, setTaskDrawerOpen] = useState(false);
  const [selectedTasks, setSelectedTasks] = useState<TaskKind[]>(() => [...skill.tasks]);
  const [taskError, setTaskError] = useState('');
  const [draftFontSize, setDraftFontSize] = useState<number>();
  const [draftBackground, setDraftBackground] = useState<string>();
  const [deskWidth, setDeskWidth] = useState(0);
  const [draftSidebarWidth, setDraftSidebarWidth] = useState<number>();
  const [resizing, setResizing] = useState(false);
  const editorRef = useRef<HTMLDivElement>(null);
  const highlightRef = useRef<HTMLPreElement>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startWidth: number; deskWidth: number; latestWidth: number } | undefined>(undefined);
  const archivedRef = useRef(false);
  const desktop = useMediaQuery('(min-width: 768px)', true);

  const prefs = store.state.writingPreferences ?? defaultWritingPreferences();
  const activeFontSize = draftFontSize ?? prefs.fontSize;
  const activeBackground = draftBackground ?? prefs.backgroundColor;
  const contrast = manuscriptContrast(activeBackground);
  const effectiveSidebarWidth = clampDirectoryWidth(draftSidebarWidth ?? prefs.directoryWidth, deskWidth, 0);

  const savePreferences = useCallback((patchPrefs: Partial<WritingPreferences>) => {
    store.update(s => {
      s.writingPreferences = { ...(s.writingPreferences ?? defaultWritingPreferences()), ...patchPrefs };
    });
  }, [store]);

  useEffect(() => {
    const node = editorRef.current;
    if (!node) return;
    setDeskWidth(node.clientWidth);
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(entries => {
      const width = entries[0]?.contentRect.width ?? node.clientWidth;
      setDeskWidth(Math.round(width));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!resizing) return;
    const onMove = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      event.preventDefault();
      const next = clampDirectoryWidth(drag.startWidth + (event.clientX - drag.startX), drag.deskWidth, 0);
      drag.latestWidth = next;
      setDraftSidebarWidth(next);
    };
    const finish = (commit: boolean, event?: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      if (event && drag.pointerId !== event.pointerId) return;
      dragRef.current = undefined;
      setResizing(false);
      if (commit) savePreferences({ directoryWidth: drag.latestWidth });
      setDraftSidebarWidth(undefined);
    };
    const onUp = (event: PointerEvent) => finish(true, event);
    const onCancel = (event: PointerEvent) => finish(false, event);
    const onBlur = () => finish(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onBlur);
    };
  }, [resizing, savePreferences]);

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!desktop || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    const width = editorRef.current?.clientWidth || deskWidth;
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: effectiveSidebarWidth, deskWidth: width, latestWidth: effectiveSidebarWidth };
    setResizing(true);
  };

  const resizeByKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Home') {
      event.preventDefault();
      savePreferences({ directoryWidth: DEFAULT_DIRECTORY_WIDTH });
      return;
    }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const delta = event.key === 'ArrowRight' ? 16 : -16;
    const width = editorRef.current?.clientWidth || deskWidth;
    savePreferences({ directoryWidth: clampDirectoryWidth(effectiveSidebarWidth + delta, width, 0) });
  };

  const manuscriptStyle = {
    '--manuscript-bg': activeBackground,
    '--manuscript-fg': contrast.textColor,
    '--manuscript-muted': contrast.mutedColor,
    '--manuscript-line': contrast.lineColor,
    '--manuscript-btn-bg': contrast.buttonBg,
    '--manuscript-btn-hover': contrast.buttonHover,
    '--manuscript-btn-bd': contrast.buttonBorder,
    '--manuscript-primary-bg': contrast.primaryBg,
    '--manuscript-primary-hover': contrast.primaryHover,
    '--manuscript-primary-fg': contrast.primaryFg,
    '--manuscript-scheme': contrast.colorScheme,
    '--manuscript-scroll-thumb': contrast.scrollThumb,
    '--manuscript-scroll-thumb-hover': contrast.scrollThumbHover,
  } as CSSProperties;

  const persist = (next: Skill) => {
    store.update(s => {
      const i = s.skills.findIndex(k => k.id === next.id);
      if (i === -1) return;
      const old = s.skills[i];
      const revisions = archivedRef.current ? old.revisions : archiveSkill(old);
      archivedRef.current = true;
      s.skills[i] = {
        ...old,
        tasks: next.tasks,
        files: next.files,
        version: next.version,
        revisions,
      };
    });
  };

  const updateDraft = (patch: Partial<Skill>) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    persist(next);
  };

  const updateFileContent = (content: string) => {
    const files = draft.files.map(f => f.path === activePath ? { ...f, content } : f);
    updateDraft({ files });
  };

  const openTaskDrawer = () => {
    if (draft.source === manualSource) {
      const entry = draft.files.find(f => f.path === 'SKILL.md');
      if (!entry) {
        store.notify('缺少 Skill 规则文件');
        return;
      }
      const error = validateManualSkill({ ...draft, rules: rulesFromEntry(entry.content), tasks: draft.tasks.length ? draft.tasks : ['draft'] }, store.state.skills, draft.id);
      if (error) {
        store.notify(error);
        return;
      }
    }
    setSelectedTasks([...draft.tasks]);
    setTaskError('');
    setTaskDrawerOpen(true);
  };

  const confirmTasks = () => {
    if (draft.source === manualSource && !selectedTasks.length) {
      setTaskError('请选择适用任务');
      return;
    }
    if (selectedTasks.length !== draft.tasks.length || selectedTasks.some((t, i) => t !== draft.tasks[i])) {
      persist({ ...draft, tasks: selectedTasks });
    }
    setTaskDrawerOpen(false);
    onClose();
  };

  const tree = useMemo(() => buildFileTree(draft.files), [draft.files]);
  const activeFile = draft.files.find(f => f.path === activePath);
  const activeContent = activeFile?.content ?? '';
  const highlighted = useMemo(() => highlightMarkdown(activeContent, contrast.isDark), [activeContent, contrast.isDark]);
  const previewContent = useMemo(() => {
    const ext = activePath.split('.').pop()?.toLowerCase() ?? '';
    if (!['md', 'txt', ''].includes(ext)) return `\`\`\`${ext}\n${activeContent}\n\`\`\``;
    return activePath === 'SKILL.md' ? rulesFromEntry(activeContent) : activeContent;
  }, [activeContent, activePath]);

  const renderTree = (nodes: TreeNode[]): React.ReactNode => nodes.map(node => node.file ? (
    <NavLink
      key={node.path}
      component="button"
      label={<Text size="sm" truncate title={node.path}>{fileLabel(draft, node.file)}</Text>}
      description={draft.resourceMode === 'relevant' && node.path !== 'SKILL.md' ? <Text size="xs" c="dimmed" truncate>{node.path}</Text> : undefined}
      leftSection={<FileText size={16} />}
      active={activePath === node.path}
      onClick={() => setActivePath(node.path)}
    />
  ) : (
    <NavLink
      key={node.path}
      component="button"
      label={<Text size="sm" fw={500} truncate>{node.name}</Text>}
      leftSection={<FolderOpen size={16} />}
      defaultOpened
      childrenOffset={16}
    >
      {renderTree(node.children)}
    </NavLink>
  ));

  return (
    <div
      ref={editorRef}
      className="skill-editor"
      style={{ '--skill-sidebar-width': `${effectiveSidebarWidth}px` } as CSSProperties}
      data-sidebar={showSidebar || undefined}
      data-resizing={resizing || undefined}
    >
      {showSidebar && (
        <aside className="skill-editor-sidebar" aria-label="Skill 文件与元数据">
          <div className="panel-heading">
            <IconButton icon={ChevronLeft} label="返回" onClick={onClose} />
            <Stack gap={2} style={{ minWidth: 0, flex: 1 }}>
              <Title order={4} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{draft.name}</Title>
              <Text size="xs" c="dimmed">{skillSourceLabel(draft)} · {draft.files.length} 个文件</Text>
            </Stack>
          </div>
          <Box className="skill-editor-sidebar-scroll">
            <Accordion multiple defaultValue={['files', 'metadata']} variant="separated" p="xs">
              <Accordion.Item value="files">
                <Accordion.Control><Text size="sm" fw={600}>文件</Text></Accordion.Control>
                <Accordion.Panel><Stack gap={2}>{renderTree(tree)}</Stack></Accordion.Panel>
              </Accordion.Item>
              <Accordion.Item value="metadata">
                <Accordion.Control><Text size="sm" fw={600}>元数据</Text></Accordion.Control>
                <Accordion.Panel>
                  <Stack gap="xs">
                    <Stack gap={2}>
                      <Text size="xs" c="dimmed">名称</Text>
                      <Text size="sm" style={{ overflowWrap: 'anywhere' }}>{draft.name}</Text>
                    </Stack>
                    <Stack gap={2}>
                      <Text size="xs" c="dimmed">版本</Text>
                      <Text size="sm" style={{ overflowWrap: 'anywhere' }}>{draft.version}</Text>
                    </Stack>
                    <Stack gap={2}>
                      <Text size="xs" c="dimmed">描述</Text>
                      <Text size="sm" style={{ overflowWrap: 'anywhere' }}>{draft.description || '—'}</Text>
                    </Stack>
                  </Stack>
                </Accordion.Panel>
              </Accordion.Item>
              {draft.revisions.length > 0 && (
                <Accordion.Item value="history">
                  <Accordion.Control><Text size="sm" fw={600}>历史版本</Text></Accordion.Control>
                  <Accordion.Panel>
                    <Stack gap="xs">
                      {draft.revisions.map((r, i) => (
                        <Group key={i} justify="space-between" wrap="nowrap" gap="xs">
                          <Stack gap={0} style={{ minWidth: 0 }}>
                            <Text size="sm" truncate>{r.version}</Text>
                            <Text size="xs" c="dimmed">{new Date(r.savedAt).toLocaleString('zh-CN')}</Text>
                          </Stack>
                          <Button onClick={() => {
                            const restored = withMetadataInEntry({ ...draft, version: r.version }, r.files);
                            updateDraft({ version: r.version, files: restored });
                            setActivePath(restored[0]?.path ?? 'SKILL.md');
                          }}>恢复</Button>
                        </Group>
                      ))}
                    </Stack>
                  </Accordion.Panel>
                </Accordion.Item>
              )}
            </Accordion>
          </Box>
        </aside>
      )}
      {desktop && showSidebar && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="调整文件列表宽度"
          aria-valuemin={MIN_DIRECTORY_WIDTH}
          aria-valuemax={MAX_DIRECTORY_WIDTH}
          aria-valuenow={effectiveSidebarWidth}
          className="desk-resizer"
          data-active={resizing || undefined}
          style={{ left: effectiveSidebarWidth - 4 }}
          onPointerDown={startResize}
          onDoubleClick={() => savePreferences({ directoryWidth: DEFAULT_DIRECTORY_WIDTH })}
          onKeyDown={resizeByKey}
        />
      )}
      <section className="skill-editor-main manuscript" style={manuscriptStyle} aria-label="Skill 内容编辑">
        <div className="editor-toolbar">
          <Group gap="sm" wrap="nowrap" style={{ minWidth: 0 }}>
            <IconButton
              icon={List}
              label={showSidebar ? '收起文件列表' : '展开文件列表'}
              aria-expanded={showSidebar}
              onClick={() => setShowSidebar(v => !v)}
            />
            <FileText size={18} />
            <Text size="sm" fw={600} truncate title={activePath} style={{ color: contrast.textColor }}>{activePath}</Text>
            <Text size="xs" style={{ color: contrast.mutedColor }}>{store.saveStatus}</Text>
          </Group>
          <Group gap="xs" wrap="nowrap">
            <WritingAppearanceControl
              fontSize={activeFontSize}
              backgroundColor={activeBackground}
              onFontSizePreview={setDraftFontSize}
              onFontSizeCommit={fontSize => { setDraftFontSize(undefined); savePreferences({ fontSize }); }}
              onBackgroundPreview={setDraftBackground}
              onBackgroundCommit={backgroundColor => { setDraftBackground(undefined); savePreferences({ backgroundColor }); }}
              onReset={() => {
                setDraftFontSize(undefined);
                setDraftBackground(undefined);
                const defaults = defaultWritingPreferences();
                savePreferences({ fontSize: defaults.fontSize, backgroundColor: defaults.backgroundColor });
              }}
            />
            <Button primary icon={Check} onClick={openTaskDrawer}>完成</Button>
          </Group>
        </div>
        <Box className="skill-editor-split">
          <Box className="skill-editor-source" aria-label="Markdown 源代码">
            <div className="skill-md-editor">
              <pre
                ref={highlightRef}
                aria-hidden="true"
                className="skill-md-highlight"
                style={{ fontSize: `${activeFontSize}px` }}
              >
                {highlighted}
              </pre>
              <textarea
                className="skill-md-input"
                aria-label={draft.source === manualSource && activePath === 'SKILL.md' ? '写作规则' : 'Skill 文件内容'}
                style={{ fontSize: `${activeFontSize}px`, caretColor: contrast.textColor }}
                value={activeContent}
                onChange={e => updateFileContent(e.currentTarget.value)}
                onScroll={e => {
                  if (highlightRef.current) {
                    highlightRef.current.scrollTop = e.currentTarget.scrollTop;
                    highlightRef.current.scrollLeft = e.currentTarget.scrollLeft;
                  }
                }}
                spellCheck={false}
              />
            </div>
          </Box>
          <Box className="skill-editor-preview" aria-label="Markdown 预览" style={{ color: contrast.textColor, fontSize: `${activeFontSize}px` }}>
            {previewContent.trim() ? <Markdown size="md" onError={store.notify}>{previewContent}</Markdown> : <EmptyState>暂无内容</EmptyState>}
          </Box>
        </Box>
      </section>
      <Drawer
        opened={taskDrawerOpen}
        onClose={() => setTaskDrawerOpen(false)}
        position="right"
        title="适用任务"
        size="md"
        padding="lg"
        closeButtonProps={{ 'aria-label': '关闭适用任务', icon: <X size={20} /> }}
        styles={{ content: { display: 'flex', flexDirection: 'column' }, body: { flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: 16 } }}
      >
        <ScrollArea style={{ flex: 1, minHeight: 0 }}>
          <SimpleGrid cols={{ base: 2, sm: 3 }} spacing="md">
            {Object.entries(taskNames).map(([t, label]) => (
              <Checkbox
                key={t}
                label={label}
                checked={selectedTasks.includes(t as TaskKind)}
                onChange={e => {
                  const kind = t as TaskKind;
                  setTaskError('');
                  setSelectedTasks(prev => e.currentTarget.checked ? (prev.includes(kind) ? prev : [...prev, kind]) : prev.filter(k => k !== kind));
                }}
              />
            ))}
          </SimpleGrid>
        </ScrollArea>
        {taskError && <Text role="alert" size="sm" c="red.8">{taskError}</Text>}
        <Group justify="flex-end" pt="md" className="modal-footer">
          <Button primary icon={Check} onClick={confirmTasks}>确定</Button>
        </Group>
      </Drawer>
    </div>
  );
}
