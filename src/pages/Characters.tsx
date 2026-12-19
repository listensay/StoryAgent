import { Group, SimpleGrid, Stack, Table, TextInput, UnstyledButton } from '@mantine/core';
import { useCallback, useState } from 'react';
import { Plus, Trash2 } from '../icons';
import { now, uid, type Note, type Project } from '../domain';
import { Button, Checkbox, Confirm, EmptyState, IconButton, Modal, ModalPresence, OptionTabs, Paper, Select, Textarea } from '../components';
import { selectionState, toggleAllSelectedIds, toggleSelectedId } from '../tableSelection';
import { CharacterProfileEditor } from '../CharacterProfileEditor';
import { formatCharacterProfile, parseCharacterProfile, type CharacterProfile } from '../characterProfile';
import { newCharacterRelation, resolveCharacterRelation, retainCharacterRelations } from '../characterRelations';
import type { Store } from '../useWorkspace';

export function Characters({ project, store }: { project: Project; store: Store }) {
  const [view, setView] = useState('profiles');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<{ note: Note; profile: CharacterProfile }>();
  const [remove, setRemove] = useState<Note>();
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [batchRemove, setBatchRemove] = useState(false);
  const characters = project.notes.filter(note => note.kind === 'character');
  const edit = useCallback((note: Note) => setEditing({ note: { ...note, ...(note.kind === 'relation' ? { relation: resolveCharacterRelation(note, project.notes.filter(value => value.kind === 'character')) ?? { sourceId: '', targetId: '' } } : {}) }, profile: parseCharacterProfile(note.body) }), [project.notes]);
  const patch = (value: Partial<Note>) => setEditing(current => current && ({ ...current, note: { ...current.note, ...value } }));
  const note = editing?.note;
  const duplicate = note?.kind === 'character' && characters.some(value => value.id !== note.id && value.title.trim() === note.title.trim());
  const valid = note?.title.trim() && !duplicate && (note.kind !== 'relation' || (note.relation && note.relation.sourceId !== note.relation.targetId && [note.relation.sourceId, note.relation.targetId].every(id => characters.some(value => value.id === id))));
  const save = () => {
    if (!editing || !valid) return;
    store.update(state => {
      const current = state.projects.find(value => value.id === project.id)!;
      const original = current.notes.find(value => value.id === editing.note.id);
      const saved = { ...editing.note, title: editing.note.title.trim() };
      if (saved.kind === 'character') {
        if (original && original.title !== saved.title) current.notes = retainCharacterRelations(current.notes, saved.id);
        saved.body = formatCharacterProfile(editing.profile, saved.title);
      }
      const index = current.notes.findIndex(value => value.id === saved.id);
      if (index < 0) current.notes.push(saved); else current.notes[index] = saved;
      current.updatedAt = now();
    });
    setEditing(undefined);
  };
  const notes = project.notes.filter(value => value.kind === (view === 'relations' ? 'relation' : 'character') && (!search.trim() || `${value.title}\n${value.body}`.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase())));
  const selection = selectionState(selectedIds, notes.map(value => value.id));
  const deleteNotes = (ids: readonly string[]) => {
    const removed = new Set(ids);
    const isCharacters = view === 'profiles';
    store.update(state => {
      const current = state.projects.find(value => value.id === project.id)!;
      const people = current.notes.filter(value => value.kind === 'character');
      current.notes = current.notes.filter(value => {
        if (removed.has(value.id)) return false;
        if (!isCharacters || value.kind !== 'relation') return true;
        const relation = resolveCharacterRelation(value, people);
        return !relation || (!removed.has(relation.sourceId) && !removed.has(relation.targetId));
      });
      current.updatedAt = now();
    });
    setSelectedIds(previous => new Set([...previous].filter(id => !removed.has(id))));
  };
  return <Stack className="page" gap="lg">
    <Group justify="space-between" gap="md"><OptionTabs label="人物视图" value={view} onChange={next => { setView(next); setSelectedIds(new Set()); }} options={[{ value: 'profiles', label: '人物档案' }, { value: 'relations', label: '人物关系' }]} /><Group gap="sm"><TextInput aria-label="搜索人物档案" placeholder="搜索人物或设定" value={search} onChange={e => setSearch(e.target.value)} />{selection.count > 0 && <Button danger icon={Trash2} onClick={() => setBatchRemove(true)}>删除所选（{selection.count}）</Button>}<Button disabled={characters.length < 2} onClick={() => edit(newCharacterRelation())}>添加关系</Button><Button primary icon={Plus} onClick={() => edit({ id: uid(), kind: 'character', title: '', body: '', chapterId: '', status: 'confirmed' })}>添加人物</Button></Group></Group>
    {notes.length ? <Paper component="section" className="surface">
      <Table.ScrollContainer minWidth={420}><Table verticalSpacing="md" horizontalSpacing="sm" highlightOnHover>
        <Table.Thead><Table.Tr><Table.Th w={44}><Checkbox aria-label="全选" checked={selection.allSelected} indeterminate={selection.indeterminate} onChange={() => setSelectedIds(previous => toggleAllSelectedIds(previous, notes.map(value => value.id)))} /></Table.Th><Table.Th>名称</Table.Th><Table.Th w={200}>操作</Table.Th></Table.Tr></Table.Thead>
        <Table.Tbody>{notes.map(value => <Table.Tr key={value.id} bg={selectedIds.has(value.id) ? 'story.0' : undefined}>
          <Table.Td><Checkbox aria-label={`选择${value.title}`} checked={selectedIds.has(value.id)} onChange={() => setSelectedIds(previous => toggleSelectedId(previous, value.id))} /></Table.Td>
          <Table.Td><UnstyledButton fw={500} fz="sm" onClick={() => edit(value)} style={{ overflowWrap: 'anywhere' }}>{value.title}</UnstyledButton></Table.Td>
          <Table.Td><Group gap="xs" wrap="nowrap"><Button aria-label={`查看${value.title}`} onClick={() => edit(value)}>查看</Button><Button aria-label={`编辑${value.title}`} onClick={() => edit(value)}>编辑</Button><IconButton icon={Trash2} label={`删除${value.title}`} onClick={() => setRemove(value)} /></Group></Table.Td>
        </Table.Tr>)}</Table.Tbody>
      </Table></Table.ScrollContainer>
    </Paper> : <EmptyState>{search.trim() ? '暂无匹配结果' : view === 'relations' ? '暂无人物关系' : '暂无人物档案'}</EmptyState>}
    <ModalPresence>{editing && <Modal title={note!.kind === 'character' ? note!.title || '添加人物' : '人物关系'} bounded={note!.kind === 'character'} wide onClose={() => setEditing(undefined)} footer={<><Button onClick={() => setEditing(undefined)}>取消</Button><Button primary disabled={!valid} onClick={save}>保存</Button></>}>
      {note!.kind === 'character' ? <CharacterProfileEditor name={note!.title} profile={editing.profile} onName={title => patch({ title })} onChange={profile => setEditing({ ...editing, profile })} metadata={duplicate ? <div className="error">已有同名人物</div> : undefined} /> : <Stack gap="lg"><TextInput label="关系名称" required value={note!.title} onChange={e => patch({ title: e.target.value })} /><SimpleGrid cols={{ base: 1, sm: 2 }}>{(['sourceId', 'targetId'] as const).map((key, index) => <Select key={key} label={index ? '人物二' : '人物一'} value={note!.relation?.[key] ?? ''} onChange={id => patch({ relation: { sourceId: note!.relation?.sourceId ?? '', targetId: note!.relation?.targetId ?? '', [key]: id } })} options={characters.filter(value => value.id !== note!.relation?.[index ? 'sourceId' : 'targetId']).map(value => ({ value: value.id, label: value.title }))} />)}</SimpleGrid><Textarea label="关系内容" autosize minRows={6} value={note!.body} onChange={e => patch({ body: e.target.value })} /></Stack>}
    </Modal>}</ModalPresence>
    <ModalPresence>{remove && <Confirm title={remove.kind === 'character' ? '删除人物' : '删除关系'} content={remove.kind === 'character' ? `确认删除「${remove.title}」及其人物关系？` : `确认删除「${remove.title}」？`} onClose={() => setRemove(undefined)} onConfirm={() => deleteNotes([remove.id])} />}</ModalPresence>
    <ModalPresence>{batchRemove && <Confirm title={view === 'profiles' ? '删除人物' : '删除关系'} content={view === 'profiles' ? `确认删除已选的 ${selection.count} 名人物及其人物关系？` : `确认删除已选的 ${selection.count} 条人物关系？`} onClose={() => setBatchRemove(false)} onConfirm={() => deleteNotes(selection.selectedIds)} />}</ModalPresence>
  </Stack>;
}
