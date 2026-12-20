import { useEffect, useMemo, useState } from 'react';
import { Accordion, Alert, Box, Center, Group, Loader, NavLink, ScrollArea, Spoiler, Stack, Text } from '@mantine/core';
import { AIControls } from './AIControls';
import { Badge, Button, Confirm, Diff, EmptyState, IconButton, Modal, ModalPresence, Paper, Textarea } from './components';
import { type Job, type Project, noteNames, uid } from './domain';
import { Pause, Plus, RefreshCw, Settings2, Trash2 } from './icons';
import { Markdown } from './Markdown';
import { DEFAULT_NOVEL_SESSION_ID, groupNovelSessions, hasNovelChanges, novelSnapshot, parseNovelResult, removeNovelSession, type NovelSession } from './novelAssistant';
import { novelChanges } from './novelComparison';
import { StoryTreePreview } from './StoryTreeEditor';
import { useAIScroll } from './useAIScroll';
import { type Store } from './useWorkspace';

export function NovelAssistant({ project, store, opened, onClose, onSettings }: { project: Project; store: Store; opened: boolean; onClose: () => void; onSettings: () => void }) {
  const [message, setMessage] = useState('');
  const [settings, setSettings] = useState(false);
  const [selectedSessionId, setSelectedSessionId] = useState<string>();
  const [draftSessionId, setDraftSessionId] = useState<string>();
  const [deleteTarget, setDeleteTarget] = useState<NovelSession>();
  const sessions = useMemo(() => groupNovelSessions(store.state.jobs, project.id), [store.state.jobs, project.id]);
  const activeSessionId = useMemo(() => {
    if (selectedSessionId && (selectedSessionId === draftSessionId || sessions.some(session => session.id === selectedSessionId))) return selectedSessionId;
    return sessions[0]?.id ?? draftSessionId ?? DEFAULT_NOVEL_SESSION_ID;
  }, [selectedSessionId, draftSessionId, sessions]);
  const currentSession = sessions.find(session => session.id === activeSessionId);
  const jobs = currentSession?.jobs ?? [];
  const active = store.state.jobs.find(job => job.projectId === project.id && job.novelChat && ['queued', 'running'].includes(job.status));
  const { contentRef, scrollToBottom } = useAIScroll(!!active && jobs.some(job => job.id === active.id));
  const configured = !!store.state.aiSelection.providerId && !!store.state.aiSelection.model;
  const isDraftSelected = !!draftSessionId && activeSessionId === draftSessionId && !sessions.some(session => session.id === draftSessionId);
  useEffect(() => { if (opened) scrollToBottom(); }, [opened, activeSessionId, jobs.length, active?.id, scrollToBottom]);
  useEffect(() => {
    if (draftSessionId && sessions.some(session => session.id === draftSessionId)) setDraftSessionId(undefined);
  }, [draftSessionId, sessions]);
  const createSession = () => {
    const id = uid();
    setDraftSessionId(id);
    setSelectedSessionId(id);
    setMessage('');
  };
  const selectSession = (id: string) => {
    setSelectedSessionId(id);
    if (id !== draftSessionId) setDraftSessionId(undefined);
  };
  const confirmDelete = (id: string) => {
    try {
      store.update(state => removeNovelSession(state, project.id, id));
      if (selectedSessionId === id) setSelectedSessionId(undefined);
      if (draftSessionId === id) setDraftSessionId(undefined);
      store.notify('会话已删除');
    } catch (error) { store.notify(error instanceof Error ? error.message : String(error)); }
  };
  const send = (instruction = message.trim()) => {
    if (!instruction || active) return;
    try {
      store.launch({ kind: 'revise', projectId: project.id, instruction, novelSessionId: activeSessionId });
      setMessage('');
    } catch (error) { store.notify(error instanceof Error ? error.message : String(error)); }
  };
  return <>
    <Modal title="小说 AI" bounded opened={opened} onClose={onClose}>
      <Box style={{ flex: 1, minHeight: 0, display: 'flex', gap: 'var(--mantine-spacing-md)', overflow: 'hidden' }}>
        <Box component="aside" aria-label="会话管理" style={{ width: 248, flexShrink: 0, minHeight: 0, display: 'flex', flexDirection: 'column', borderInlineEnd: '1px solid var(--mantine-color-gray-2)', paddingInlineEnd: 'var(--mantine-spacing-md)' }}>
          <Group justify="space-between" mb="sm" style={{ flexShrink: 0 }}>
            <Text size="sm" fw={600}>会话管理</Text>
            <IconButton icon={Plus} label="新建会话" onClick={createSession} />
          </Group>
          <ScrollArea style={{ flex: 1, minHeight: 0 }} type="auto">
            {!sessions.length && !isDraftSelected ? <EmptyState minHeight={120}>暂无会话</EmptyState> : <Stack gap={4} pr={4}>
              {isDraftSelected && <NavLink component="button" active label={<Text size="sm" truncate>新会话</Text>} description="0 轮" onClick={() => selectSession(draftSessionId)} />}
              {sessions.map(session => <Group key={session.id} gap={4} wrap="nowrap" align="center">
                <NavLink component="button" active={session.id === activeSessionId} label={<Text size="sm" truncate title={session.title}>{session.title}</Text>} description={`${session.jobs.length} 轮`} onClick={() => selectSession(session.id)} style={{ flex: 1, minWidth: 0 }} />
                <IconButton icon={Trash2} label="删除会话" disabled={session.active} onClick={() => setDeleteTarget(session)} />
              </Group>)}
            </Stack>}
          </ScrollArea>
        </Box>
        <Stack gap="sm" style={{ flex: 1, minWidth: 0, minHeight: 0, overflow: 'hidden' }}>
          <Box style={{ flex: 1, minHeight: 0, overflowY: 'auto' }} role="log" aria-label="小说 AI 对话">
            <Stack ref={contentRef} gap="lg" mih="100%" pr="xs">
              {!jobs.length && <EmptyState>暂无对话</EmptyState>}
              {jobs.map(job => <Stack key={job.id} gap="sm">
                <Group justify="flex-end"><Paper p="md" shadow="none" bg="story.0" maw="90%"><Spoiler maxHeight={112} showLabel="展开" hideLabel="收起"><Text size="sm" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{job.instruction}</Text></Spoiler></Paper></Group>
                <NovelReply job={job} project={project} store={store} busy={!!active} onRegenerate={() => send(job.instruction)} />
              </Stack>)}
            </Stack>
          </Box>
          <Stack gap="sm" pt="md" className="modal-footer" style={{ flexShrink: 0 }}>
            <Textarea label="修改要求" placeholder="粘贴新总纲，或描述需要统一调整的内容" value={message} onChange={event => setMessage(event.currentTarget.value)} autosize minRows={2} maxRows={5} maxLength={100000} data-autofocus onKeyDown={event => { if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && configured) { event.preventDefault(); send(); } }} />
            <Group justify="space-between" gap="sm" wrap="wrap">
              <Group gap="sm" wrap="wrap">
                <Button disabled={!!active || !configured || !project.outline.trim() || !!message.trim()} onClick={() => send('以当前故事总纲为准，统一更新简介、主题、全部卷纲、人物及关系、世界设定、场景、分支和已有章节计划，处理与总纲冲突的旧内容。')}>按总纲同步</Button>
                <Button icon={Settings2} onClick={() => setSettings(true)}>AI 设置</Button>
              </Group>
              {active ? <Button icon={Pause} onClick={() => store.stop(active.id)}>停止回复</Button> : <Button primary disabled={!message.trim() || !configured} onClick={() => send()}>发送</Button>}
            </Group>
          </Stack>
        </Stack>
      </Box>
    </Modal>
    <ModalPresence>{settings && <Modal title="AI 设置" onClose={() => setSettings(false)} footer={<Button primary onClick={() => setSettings(false)}>完成</Button>}><AIControls providers={store.state.providers} value={store.state.aiSelection} onChange={store.setAISelection} onSettings={() => { setSettings(false); onSettings(); }} columns={2} /></Modal>}</ModalPresence>
    <ModalPresence>{deleteTarget && <Confirm title="删除会话" content="删除该会话的全部对话记录？已采用的小说修改将保留。" onClose={() => setDeleteTarget(undefined)} onConfirm={() => confirmDelete(deleteTarget.id)} />}</ModalPresence>
  </>;
}

function NovelReply({ job, project, store, busy, onRegenerate }: { job: Job; project: Project; store: Store; busy: boolean; onRegenerate: () => void }) {
  const step = job.steps[0];
  const pending = ['running', 'queued'].includes(job.status);
  const result = useMemo(() => {
    if (!['ready', 'accepted'].includes(job.status)) return;
    try { return parseNovelResult(step.output); } catch { return; }
  }, [step.output, job.status]);
  const current = novelSnapshot(project);
  const stale = job.novelChat?.base !== current;
  const changes = result && hasNovelChanges(result);
  const fields = Object.entries(result?.project ?? {});
  const preview = useMemo(() => result ? novelChanges(job, project, result) : [], [job, project, result]);
  return <Paper p="md" shadow="none"><Stack gap="md">
    <Group justify="space-between"><Text size="sm" fw={500}>小说 AI</Text>{job.status === 'accepted' && changes && <Badge color={job.novelChat?.undone ? 'gray' : 'green'}>{job.novelChat?.undone ? '已撤销' : '已采用'}</Badge>}</Group>
    {pending ? <Center mih={100} role="status"><Group gap="sm"><Loader size="sm" /><Text size="sm">{job.status === 'queued' ? '等待回复' : '正在调整小说'}</Text></Group></Center> : result ? <>
      <Markdown onError={store.notify}>{result.reply}</Markdown>
      {changes && <><Group gap="xs">{fields.length > 0 && <Badge>小说信息 {fields.length}</Badge>}{[...new Set(result.notes.map(note => note.kind))].map(kind => <Badge key={kind}>{noteNames[kind]} {result.notes.filter(note => note.kind === kind).length}</Badge>)}{result.chapters.length > 0 && <Badge>章节 {result.chapters.length}</Badge>}{result.removeNoteIds.length > 0 && <Badge color="red">移除设定 {result.removeNoteIds.length}</Badge>}{result.removeChapterIds.length > 0 && <Badge color="red">移除章节 {result.removeChapterIds.length}</Badge>}</Group><Accordion variant="separated">{preview.map(item => <Accordion.Item key={item.id} value={item.id}><Accordion.Control>{item.title}</Accordion.Control><Accordion.Panel>{item.id === 'outline' ? <StoryTreePreview outline={item.right} /> : <Box h="clamp(240px, 38dvh, 380px)" style={{ display: 'flex' }}><Diff left={item.left} right={item.right} leftTitle="更新前" rightTitle="更新后" highlightChanges leftAvailable={item.available} onError={store.notify} /></Box>}</Accordion.Panel></Accordion.Item>)}</Accordion></>}
      {changes && job.status !== 'accepted' && <Group justify="flex-end">{stale && <Text size="sm" c="dimmed">小说内容已更新</Text>}<Button disabled={busy} onClick={onRegenerate}>重新调整</Button><Button primary disabled={busy || stale} onClick={() => store.accept(job.id, step.id)}>采用全部调整</Button></Group>}
      {job.status === 'accepted' && job.novelChat?.before && !job.novelChat.undone && <Group justify="flex-end"><Button disabled={busy || current !== job.novelChat.appliedBase} onClick={() => store.undoNovelAdjustment(job.id)}>撤销此次调整</Button></Group>}
    </> : <Alert color={job.status === 'failed' ? 'red' : 'gray'} title={job.status === 'failed' ? '调整失败' : '回复已停止'}>{job.error && <Text size="sm">{job.error}</Text>}</Alert>}
    {['paused', 'failed'].includes(job.status) && <Group><Button icon={RefreshCw} disabled={busy} onClick={() => store.resumeJob(job.id, true)}>重新回复</Button></Group>}
  </Stack></Paper>;
}
