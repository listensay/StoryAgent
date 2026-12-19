import { Divider, Group, MultiSelect, SimpleGrid, Stack, Table, TagsInput, Text, UnstyledButton } from '@mantine/core';
import { useState } from 'react';
import { Plus, Sparkles, Trash2, Upload } from '../icons';
import { type Chapter, type Note, type NoteKind, type Project, newChapter, noteNames, now, uid } from '../domain';
import { removeChapter, requireIdleChapters } from '../chapterOperations';
import { Checkbox, NumberInput, Paper, TextInput, Textarea, Title, Button, Confirm, EmptyState, ModalPresence, Modal, Select, Badge, OptionTabs, IconButton } from '../components';
import { selectionState, toggleAllSelectedIds, toggleSelectedId } from '../tableSelection';
import { type Store } from '../useWorkspace';
import { JobCard } from '../JobCard';
import { Markdown } from '../Markdown';
import { PlanningChat } from '../PlanningChat';
import { ProjectCover } from '../ProjectCover';
import { CoverStudio } from '../CoverStudio';
import { pickCover } from '../platform';
import { imageDataUrl, validateCoverImage } from '../coverData';
import { MemoryPanel } from '../MemoryPanel';
import { StoryTreeEditor } from '../StoryTreeEditor';
import type { OpenChapter } from '../memory';
import { genreTags, preparationFields } from '../writingRequirements';

export function Knowledge({ project, store, mode, onSettings, focusJobId, onOpenChapter }: { project: Project; store: Store; onSettings: () => void; mode: 'details' | 'world' | 'masterOutline' | 'outline' | 'memory'; focusJobId?: string; onOpenChapter?: OpenChapter }) {
  const [editing, setEditing] = useState<Note>();
  const [remove, setRemove] = useState<Note>();
  const [filter, setFilter] = useState('');
  const [aiOpen, setAIOpen] = useState(!!focusJobId && !!store.state.jobs.find(job => job.id === focusJobId)?.planningChat);
  const [outlineEditing, setOutlineEditing] = useState(false);
  const [detail, setDetail] = useState<{ kind: 'outline' | 'note' | 'chapter'; id?: string }>();
  const [chapterEdit, setChapterEdit] = useState<{ id?: string; title: string; plan: string }>();
  const [chapterRemove, setChapterRemove] = useState<Chapter>();
  const [selectedNoteIds, setSelectedNoteIds] = useState<Set<string>>(() => new Set());
  const [selectedChapterIds, setSelectedChapterIds] = useState<Set<string>>(() => new Set());
  const [notesBatchRemove, setNotesBatchRemove] = useState(false);
  const [chaptersBatchRemove, setChaptersBatchRemove] = useState(false);
  const [coverOpen, setCoverOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const kinds: NoteKind[] = mode === 'world' ? ['world'] : mode === 'outline' ? ['volume', 'scene', 'branch'] : ['fact', 'state', 'timeline', 'foreshadow', 'knowledge'];
  const patch = (data: Partial<Project>) => store.update(s => { const p = s.projects.find(p => p.id === project.id)!; Object.assign(p, data); p.updatedAt = now(); });
  const uploadCover = async () => {
    if (uploading) return;
    setUploading(true);
    try { const file = await pickCover(); if (file) { const cover = imageDataUrl(file.bytes); await validateCoverImage(cover); patch({ cover, coverDraft: undefined }); store.notify('封面已上传'); } }
    catch (e) { store.notify(e instanceof Error ? e.message : String(e)); }
    finally { setUploading(false); }
  };
  const notes = project.notes.filter(n => kinds.includes(n.kind) && (!filter || n.kind === filter));
  const noteSelection = selectionState(selectedNoteIds, notes.map(n => n.id));
  const chapterSelection = selectionState(selectedChapterIds, project.chapters.map(c => c.id));
  const editNote = (note: Note) => setEditing({ ...note });
  const add = () => setEditing({ id: uid(), kind: (filter || kinds[0]) as NoteKind, title: '', body: '', chapterId: '', status: mode === 'outline' ? 'planned' : 'confirmed' });
  const save = () => { if (!editing?.title.trim()) return; store.update(s => { const p = s.projects.find(p => p.id === project.id)!; const index = p.notes.findIndex(n => n.id === editing.id); if (index < 0) p.notes.push(editing); else p.notes[index] = editing; p.updatedAt = now(); }); setEditing(undefined); };
  const saveChapter = () => {
    const title = chapterEdit?.title.trim();
    if (!chapterEdit || !title) return;
    store.update(s => {
      const p = s.projects.find(p => p.id === project.id)!;
      if (chapterEdit.id) {
        const chapter = p.chapters.find(c => c.id === chapterEdit.id);
        if (chapter) { chapter.title = title; chapter.plan = chapterEdit.plan; chapter.updatedAt = now(); }
      } else {
        p.chapters.push({ ...newChapter(title), plan: chapterEdit.plan });
      }
      p.updatedAt = now();
    });
    setChapterEdit(undefined);
  };
  const deleteChapter = (chapter: Chapter) => {
    try { store.update(s => { removeChapter(s, project.id, chapter.id); }); setSelectedChapterIds(previous => new Set([...previous].filter(id => id !== chapter.id))); }
    catch (e) { store.notify(e instanceof Error ? e.message : String(e)); }
  };
  const deleteChapters = (ids: readonly string[]) => {
    try {
      store.update(s => {
        requireIdleChapters(s, project.id, [...ids]);
        for (const id of ids) removeChapter(s, project.id, id);
      });
      const removed = new Set(ids);
      setSelectedChapterIds(previous => new Set([...previous].filter(id => !removed.has(id))));
    } catch (e) {
      store.notify(e instanceof Error ? e.message : String(e));
    }
  };
  const deleteNotes = (ids: readonly string[]) => {
    const removed = new Set(ids);
    store.update(s => {
      const p = s.projects.find(p => p.id === project.id)!;
      p.notes = p.notes.filter(n => !removed.has(n.id));
      p.chapters.forEach(c => { if (c.materialIds) c.materialIds = c.materialIds.filter(id => !removed.has(id)); });
      p.updatedAt = now();
    });
    setSelectedNoteIds(previous => new Set([...previous].filter(id => !removed.has(id))));
  };
  const detailNote = detail?.kind === 'note' ? project.notes.find(note => note.id === detail.id) : undefined;
  const detailChapter = detail?.kind === 'chapter' ? project.chapters.find(chapter => chapter.id === detail.id) : undefined;
  return <div className="page knowledge-page">
    {mode === 'details' && <>
      <Paper component="section" className="surface">
        <div className="novel-information">
          <Stack gap="md" align="center">
            <ProjectCover source={project.cover} title={project.title} />
            <Stack gap="sm" w="100%">
              <Button icon={Upload} disabled={uploading} onClick={() => void uploadCover()}>{uploading ? '上传中…' : '上传封面'}</Button>
              <Button icon={Sparkles} onClick={() => setCoverOpen(true)}>生成封面</Button>
            </Stack>
          </Stack>
          <Stack gap="lg" miw={0}>
            <div className="novel-meta-row">
              <TextInput label={preparationFields.title} required value={project.title} onChange={e => patch({ title: e.target.value })} />
              <Select label={preparationFields.form} required value={project.form} onChange={v => patch({ form: v as Project['form'] })} options={[{ value: 'long', label: '长篇' }, { value: 'short', label: '短篇' }]} />
              <NumberInput label={preparationFields.targetWords} required min={1} allowNegative={false} allowDecimal={false} thousandSeparator
                value={project.targetWords || ''} onChange={value => {
                  const words = Number(value);
                  patch({ targetWords: Number.isInteger(words) && words > 0 ? words : 0 });
                }} />
            </div>
            <TagsInput label={preparationFields.genre} required placeholder="添加题材" value={genreTags(project.genre)} onChange={values => patch({ genre: values.join('、') })} splitChars={['、', '，', ',', '；', ';']} />
            <Textarea label={preparationFields.theme} required autosize minRows={2} maxRows={6} value={project.theme} onChange={e => patch({ theme: e.target.value })} />
            <Textarea label={preparationFields.synopsis} required autosize minRows={5} maxRows={12} value={project.synopsis} onChange={e => patch({ synopsis: e.target.value })} />
            <Divider />
            <SimpleGrid cols={{ base: 1, md: 2 }} spacing="md">
              <MultiSelect label="参考资料" placeholder="选择参考资料" value={project.referenceIds} onChange={referenceIds => patch({ referenceIds })} data={store.state.references.map(r => ({ value: r.id, label: r.title }))} searchable clearable nothingFoundMessage="暂无资料" styles={{ input: { minHeight: 38 } }} />
              <MultiSelect label="创作 Skill" placeholder="选择 Skill" value={project.skillIds} onChange={skillIds => patch({ skillIds })} data={[...store.state.skills.filter(s => !s.builtin || project.skillIds.includes(s.id)), ...(project.skillPins ?? []).filter(pin => !store.state.skills.some(s => s.id === pin.id))].map(s => ({ value: s.id, label: s.name }))} searchable clearable nothingFoundMessage="暂无 Skill" styles={{ input: { minHeight: 38 } }} />
            </SimpleGrid>
          </Stack>
        </div>
      </Paper>
    </>}
    {mode === 'masterOutline' && <StoryTreeEditor outline={project.outline} onChange={outline => patch({ outline })} />}
    {mode === 'outline' && <Stack gap="lg">
      <Group justify="space-between"><Title order={3}>章节计划</Title><Group gap="sm">{chapterSelection.count > 0 && <Button danger icon={Trash2} onClick={() => setChaptersBatchRemove(true)}>删除所选（{chapterSelection.count}）</Button>}<Button primary icon={Plus} onClick={() => setChapterEdit({ title: `第${project.chapters.length + 1}章`, plan: '' })}>添加章节</Button></Group></Group>
      {project.chapters.length ? <Paper component="section" className="surface">
        <Table.ScrollContainer minWidth={460}><Table verticalSpacing="md" horizontalSpacing="sm" highlightOnHover>
          <Table.Thead><Table.Tr><Table.Th w={44}><Checkbox aria-label="全选章节计划" checked={chapterSelection.allSelected} indeterminate={chapterSelection.indeterminate} onChange={() => setSelectedChapterIds(previous => toggleAllSelectedIds(previous, project.chapters.map(c => c.id)))} /></Table.Th><Table.Th>章节</Table.Th><Table.Th w={200}>操作</Table.Th></Table.Tr></Table.Thead>
          <Table.Tbody>{project.chapters.map(c => <Table.Tr key={c.id} bg={selectedChapterIds.has(c.id) ? 'story.0' : undefined}>
            <Table.Td><Checkbox aria-label={`选择${c.title}`} checked={selectedChapterIds.has(c.id)} onChange={() => setSelectedChapterIds(previous => toggleSelectedId(previous, c.id))} /></Table.Td>
            <Table.Td><UnstyledButton fw={500} fz="sm" onClick={() => setDetail({ kind: 'chapter', id: c.id })} style={{ overflowWrap: 'anywhere' }}>{c.title}</UnstyledButton></Table.Td>
            <Table.Td><Group gap="xs" wrap="nowrap"><Button aria-label={`查看${c.title}计划`} onClick={() => setDetail({ kind: 'chapter', id: c.id })}>查看</Button><Button aria-label={`编辑${c.title}计划`} onClick={() => setChapterEdit({ id: c.id, title: c.title, plan: c.plan })}>编辑</Button><IconButton icon={Trash2} label={`删除${c.title}`} onClick={() => setChapterRemove(c)} /></Group></Table.Td>
          </Table.Tr>)}</Table.Tbody>
        </Table></Table.ScrollContainer>
      </Paper> : <EmptyState>暂无章节计划</EmptyState>}
    </Stack>}
    {mode === 'memory' ? <MemoryPanel project={project} store={store} onOpenChapter={onOpenChapter} /> : mode !== 'details' && mode !== 'masterOutline' && <Stack component="section" gap="lg" style={{ flex: 1 }}>
      <Group justify={mode === 'world' ? 'flex-end' : 'space-between'}>{mode !== 'world' && <OptionTabs label="记录类型" value={filter || 'all'} onChange={v => { setFilter(v === 'all' ? '' : v); setSelectedNoteIds(new Set()); }} options={[{ value: 'all', label: '全部' }, ...kinds.map(kind => ({ value: kind, label: noteNames[kind] }))]} />}<Group gap="sm">{noteSelection.count > 0 && <Button danger icon={Trash2} onClick={() => setNotesBatchRemove(true)}>删除所选（{noteSelection.count}）</Button>}<Button primary icon={Plus} onClick={add}>{mode === 'outline' ? '添加计划' : '添加设定'}</Button></Group></Group>
      {notes.length ? <Paper component="section" className="surface">
        <Table.ScrollContainer minWidth={460}><Table verticalSpacing="md" horizontalSpacing="sm" highlightOnHover>
          <Table.Thead><Table.Tr>
            <Table.Th w={44}><Checkbox aria-label={mode === 'world' ? '全选世界观设定' : '全选计划记录'} checked={noteSelection.allSelected} indeterminate={noteSelection.indeterminate} onChange={() => setSelectedNoteIds(previous => toggleAllSelectedIds(previous, notes.map(n => n.id)))} /></Table.Th>
            <Table.Th>名称</Table.Th>
            {mode !== 'world' && <Table.Th w={110}>类型</Table.Th>}
            <Table.Th w={200}>操作</Table.Th>
          </Table.Tr></Table.Thead>
          <Table.Tbody>{notes.map(n => <Table.Tr key={n.id} bg={selectedNoteIds.has(n.id) ? 'story.0' : undefined}>
            <Table.Td><Checkbox aria-label={`选择${n.title}`} checked={selectedNoteIds.has(n.id)} onChange={() => setSelectedNoteIds(previous => toggleSelectedId(previous, n.id))} /></Table.Td>
            <Table.Td><UnstyledButton fw={500} fz="sm" onClick={() => setDetail({ kind: 'note', id: n.id })} style={{ overflowWrap: 'anywhere' }}>{n.title}</UnstyledButton></Table.Td>
            {mode !== 'world' && <Table.Td><Badge>{noteNames[n.kind]}</Badge></Table.Td>}
            <Table.Td><Group gap="xs" wrap="nowrap"><Button aria-label={`查看${n.title}`} onClick={() => setDetail({ kind: 'note', id: n.id })}>查看</Button><Button aria-label={`编辑${n.title}`} onClick={() => editNote(n)}>编辑</Button><IconButton icon={Trash2} label={`删除${n.title}`} onClick={() => setRemove(n)} /></Group></Table.Td>
          </Table.Tr>)}</Table.Tbody>
        </Table></Table.ScrollContainer>
      </Paper> : <EmptyState>暂无{mode === 'outline' ? '计划' : '设定'}</EmptyState>}
    </Stack>}
    {mode !== 'world' && mode !== 'masterOutline' && store.state.jobs.filter(j => !j.creationTask && !j.planningChat && j.projectId === project.id && j.kind === (mode === 'outline' ? 'plan' : mode === 'memory' ? 'memory' : 'prepare')).reverse().map(j => <JobCard focused={j.id === focusJobId} key={j.id} job={j} store={store} />)}
    {mode === 'outline' && <PlanningChat project={project} store={store} opened={aiOpen} onClose={() => setAIOpen(false)} onSettings={onSettings} />}
    <ModalPresence>{coverOpen && <CoverStudio project={project} store={store} onClose={() => setCoverOpen(false)} onSettings={onSettings} />}</ModalPresence>
    <ModalPresence>{detail && <Modal title={detail.kind === 'outline' ? '故事总纲' : detailNote?.title ?? detailChapter?.title ?? '详细内容'} wide onClose={() => setDetail(undefined)} footer={<><Button onClick={() => setDetail(undefined)}>关闭</Button>{detail.kind === 'outline' && <Button onClick={() => setOutlineEditing(value => !value)}>{outlineEditing ? '完成编辑' : '编辑总纲'}</Button>}{detailNote && mode !== 'memory' && <Button onClick={() => { editNote(detailNote); setDetail(undefined); }}>编辑</Button>}{detailChapter && <Button onClick={() => { setChapterEdit({ id: detailChapter.id, title: detailChapter.title, plan: detailChapter.plan }); setDetail(undefined); }}>编辑</Button>}</>}>
      {detail.kind === 'outline' ? outlineEditing ? <Textarea aria-label="故事总纲" autosize minRows={12} maxRows={30} placeholder="主线、人物弧线与关键转折" value={project.outline} onChange={e => patch({ outline: e.target.value })} /> : project.outline.trim() ? <Markdown onError={store.notify}>{project.outline}</Markdown> : <EmptyState>暂无总纲</EmptyState> : detailNote ? <Stack gap="lg">{mode !== 'world' && <Group gap="xs"><Badge>{noteNames[detailNote.kind]}</Badge></Group>}{detailNote.body.trim() ? <Markdown onError={store.notify}>{detailNote.body}</Markdown> : <EmptyState>暂无内容</EmptyState>}</Stack> : detailChapter ? <ChapterPlan title={detailChapter.title} value={detailChapter.plan} onError={store.notify} onChange={plan => store.update(s => { const p = s.projects.find(p => p.id === project.id)!; p.chapters.find(ch => ch.id === detailChapter.id)!.plan = plan; p.updatedAt = now(); })} /> : <EmptyState>暂无内容</EmptyState>}
    </Modal>}</ModalPresence>
    <ModalPresence>{editing && <Modal title={noteNames[editing.kind]} wide onClose={() => setEditing(undefined)} footer={<><Button onClick={() => setEditing(undefined)}>取消</Button><Button primary disabled={!editing.title.trim()} onClick={save}>保存</Button></>}><Stack gap="lg">{mode !== 'world' && <Select label="类型" value={editing.kind} onChange={v => { setEditing({ ...editing, kind: v as NoteKind }); }} options={kinds.map(k => ({ value: k, label: noteNames[k] }))} />}<TextInput label="名称" data-autofocus value={editing.title} onChange={e => setEditing({ ...editing, title: e.target.value })} /><Textarea label="内容" autosize minRows={8} maxRows={20} value={editing.body} onChange={e => setEditing({ ...editing, body: e.target.value })} /></Stack></Modal>}</ModalPresence>
    <ModalPresence>{remove && <Confirm title="删除记录" content={`确认删除「${remove.title}」？`} onClose={() => setRemove(undefined)} onConfirm={() => deleteNotes([remove.id])} />}</ModalPresence>
    <ModalPresence>{notesBatchRemove && <Confirm title={mode === 'world' ? '删除设定' : '删除记录'} content={`确认删除已选的 ${noteSelection.count} ${mode === 'world' ? '条设定' : '条计划记录'}？`} onClose={() => setNotesBatchRemove(false)} onConfirm={() => deleteNotes(noteSelection.selectedIds)} />}</ModalPresence>
    <ModalPresence>{chapterEdit && <Modal title={chapterEdit.id ? '编辑章节计划' : '添加章节计划'} wide onClose={() => setChapterEdit(undefined)} footer={<><Button onClick={() => setChapterEdit(undefined)}>取消</Button><Button primary disabled={!chapterEdit.title.trim()} onClick={saveChapter}>保存</Button></>}><Stack gap="lg"><TextInput label="章节标题" required data-autofocus value={chapterEdit.title} onChange={e => setChapterEdit({ ...chapterEdit, title: e.currentTarget.value })} /><Textarea label="章节计划" autosize minRows={8} maxRows={20} placeholder="本章的事件与场景" value={chapterEdit.plan} onChange={e => setChapterEdit({ ...chapterEdit, plan: e.currentTarget.value })} /></Stack></Modal>}</ModalPresence>
    <ModalPresence>{chapterRemove && <Confirm title="删除章节" content={`确认删除「${chapterRemove.title}」？`} onClose={() => setChapterRemove(undefined)} onConfirm={() => deleteChapter(chapterRemove)} />}</ModalPresence>
    <ModalPresence>{chaptersBatchRemove && <Confirm title="删除章节" content={`确认删除已选的 ${chapterSelection.count} 个章节？`} onClose={() => setChaptersBatchRemove(false)} onConfirm={() => deleteChapters(chapterSelection.selectedIds)} />}</ModalPresence>
  </div>;
}

function ChapterPlan({ title, value, onChange, onError }: { title: string; value: string; onChange: (value: string) => void; onError: (message: string) => void }) {
  const [editing, setEditing] = useState(false);
  return <Stack gap="sm" miw={0}><Group justify="space-between" wrap="nowrap"><Text fw={500} style={{ overflowWrap: 'anywhere' }}>{title}</Text><Button aria-label={`${editing ? '完成编辑' : '编辑'}${title}计划`} onClick={() => setEditing(previous => !previous)}>{editing ? '完成编辑' : '编辑'}</Button></Group>
    {editing ? <Textarea aria-label={`${title}计划`} autosize minRows={3} maxRows={16} value={value} onChange={e => onChange(e.target.value)} placeholder="本章的事件与场景" /> : value.trim() ? <Markdown onError={onError}>{value}</Markdown> : <EmptyState minHeight={88}>暂无计划</EmptyState>}
  </Stack>;
}
