import { Group, Stack, Table, Text } from '@mantine/core';
import { useState } from 'react';
import { Plus, FileUp, FolderOpen, Github, RefreshCw, Trash2 } from '../icons';
import { Paper, TextInput, UnstyledButton, Title, Button, Confirm, EmptyState, Field, IconButton, ModalPresence, Modal, Badge, Switch } from '../components';
import { type Skill, taskNames } from '../domain';
import { sameEdition } from '../skillVersions';
import { expandFiles, githubSkills, mergeSkills, parseSkills } from '../skills';
import { pickFiles } from '../platform';
import { type Store } from '../useWorkspace';
import { CreateSkill } from '../CreateSkill';
import { skillSourceLabel } from '../manualSkill';
import { Markdown } from '../Markdown';
import { SkillEditor } from '../SkillEditor';

export function Skills({ store }: { store: Store }) {
  const [editingId, setEditingId] = useState<string>(), [remove, setRemove] = useState<Skill>();
  const [github, setGithub] = useState(false), [url, setUrl] = useState(''), [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const report = (e: unknown) => store.notify(e instanceof Error ? e.message : String(e));
  const imported = (skills: Skill[]) => {
    store.update(s => {
      for (const incoming of skills) {
        const match = (skill: Skill) => !skill.builtin && skill.name === incoming.name && skill.source === incoming.source;
        if (!sameEdition(store.state.skills.find(match), s.skills.find(match))) throw new Error('导入期间 Skill 已变更，请重新导入');
      }
      s.skills = mergeSkills(s.skills, skills);
    });
    store.notify(`已导入 ${skills.length} 个 Skill`);
  };
  const importFiles = async (folder = false) => { if (busy) return; setBusy(true); try { const files = await pickFiles({ folder, skills: true }); if (files.length) imported(parseSkills(expandFiles(files), '文件导入')); } catch (e) { report(e); } finally { setBusy(false); } };
  const fromGithub = async (source = url) => { if (busy) return; setBusy(true); try { imported(await githubSkills(source)); setGithub(false); } catch (e) { report(e); } finally { setBusy(false); } };
  const editing = editingId ? store.state.skills.find(s => s.id === editingId) : undefined;
  if (editing && editing.id !== 'builtin-revise') {
    return <SkillEditor key={editing.id} store={store} skill={editing} onClose={() => setEditingId(undefined)} />;
  }
  return <div className="page"><div className="section-heading"><div><Title order={2}>技能管理</Title><p className="muted">{store.state.skills.filter(s => s.enabled).length} 个已启用</p></div><div className="row"><Button icon={Github} disabled={busy} onClick={() => setGithub(true)}>GitHub 导入</Button><Button icon={FolderOpen} disabled={busy} onClick={() => void importFiles(true)}>选择文件夹</Button><Button icon={FileUp} disabled={busy} onClick={() => void importFiles()}>导入文件</Button><Button primary icon={Plus} onClick={() => setCreating(true)}>新建 Skill</Button></div></div>{!store.state.skills.length ? <EmptyState>暂无 Skill</EmptyState> : <Paper p={0} style={{ overflow: 'hidden' }}><Table.ScrollContainer minWidth={820}><Table verticalSpacing="md" horizontalSpacing="lg" highlightOnHover>
      <Table.Thead><Table.Tr><Table.Th w="36%">Skill</Table.Th><Table.Th w="24%">适用任务</Table.Th><Table.Th>来源与版本</Table.Th><Table.Th>启用</Table.Th><Table.Th ta="right">操作</Table.Th></Table.Tr></Table.Thead>
      <Table.Tbody>{store.state.skills.map(skill => <Table.Tr key={skill.id}>
        <Table.Td><UnstyledButton w="100%" onClick={() => setEditingId(skill.id)}><Stack gap={4}><Text fw={600} size="sm">{skill.name}</Text><Text c="dimmed" size="sm" style={{ overflowWrap: 'anywhere' }}>{skill.description}</Text></Stack></UnstyledButton></Table.Td>
        <Table.Td><Group gap={6}>{skill.tasks.map(t => <Badge key={t}>{taskNames[t]}</Badge>)}</Group></Table.Td>
        <Table.Td><Stack gap={4}><Text size="sm">{skillSourceLabel(skill)}</Text><Text size="xs" c="dimmed" title={skill.version}>{skill.version.slice(0, 20)} · {skill.files.length} 个文件</Text></Stack></Table.Td>
        <Table.Td><Switch aria-label={`启用${skill.name}`} disabled={skill.id === 'builtin-revise'} checked={skill.enabled} onChange={e => store.update(s => { s.skills.find(k => k.id === skill.id)!.enabled = e.target.checked; })} /></Table.Td>
        <Table.Td><Group gap={4} justify="flex-end" wrap="nowrap">{skill.source.startsWith('https://github.com/') && <IconButton icon={RefreshCw} label={`更新${skill.name}`} disabled={busy} onClick={() => void fromGithub(skill.source.split('#')[0])} />}<Button onClick={() => setEditingId(skill.id)}>{skill.id === 'builtin-revise' ? '查看' : '编辑'}</Button>{!skill.builtin && <IconButton icon={Trash2} label={`删除${skill.name}`} onClick={() => setRemove(skill)} />}</Group></Table.Td>
      </Table.Tr>)}</Table.Tbody>
    </Table></Table.ScrollContainer></Paper>}
    <ModalPresence>{creating && <CreateSkill store={store} onClose={() => setCreating(false)} />}</ModalPresence>
    <ModalPresence>{github && <Modal title="GitHub 导入" onClose={() => { if (!busy) setGithub(false); }} footer={<><Button disabled={busy} onClick={() => setGithub(false)}>取消</Button><Button primary disabled={busy || !url.trim()} onClick={() => void fromGithub()}>{busy ? '导入中…' : '导入'}</Button></>}><Field label="仓库或子目录地址"><TextInput data-autofocus value={url} onChange={e => setUrl(e.target.value)} placeholder="https://github.com/owner/repository" /></Field></Modal>}</ModalPresence>
    <ModalPresence>{editing?.id === 'builtin-revise' && <Modal title="小说 AI Skill" wide onClose={() => setEditingId(undefined)}><Markdown onError={store.notify}>{(editing.files[0]?.content ?? '').replace(/^\uFEFF?---\s*\n[\s\S]*?\n---(?:\s*\n|$)/, '')}</Markdown></Modal>}</ModalPresence>
    <ModalPresence>{remove && <Confirm title="删除 Skill" content={`确认删除「${remove.name}」？`} onClose={() => setRemove(undefined)} onConfirm={() => store.update(s => { s.skills = s.skills.filter(k => k.id !== remove.id); })} />}</ModalPresence>
  </div>;
}
