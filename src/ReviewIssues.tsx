import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Badge, Group, ScrollArea, Stack, Text, Tooltip, UnstyledButton } from '@mantine/core';
import type { Chapter, Job, JobStep, Project } from './domain';
import { Button, EmptyState, OptionTabs, Textarea } from './components';
import { Check, ChevronDown, ChevronLeft, ChevronUp, GitCompare, Minus, RefreshCw } from './icons';
import { contentHash } from './memoryData';
import { reviewLabels, reviewRange, type ReviewIssue } from './reviewData';
import type { TextSelection } from './selectionPolish';
import type { Store } from './useWorkspace';
import './ReviewIssues.css';

const states = { open: '待处理', editing: '修改中', later: '稍后处理', ignored: '已忽略', resolved: '已应用' } as const;
const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);
type Props = {
  job: Job;
  chapterId: string;
  project: Project;
  store: Store;
  diffActive?: boolean;
  activeIssueId?: string;
  onOpenDiff?: (issueId?: string) => void;
  onCloseDiff?: () => void;
  onLocate?: (start: number, end: number) => void;
};
type Filter = 'all' | 'pending' | 'done';

type LocatedIssue = { issue: ReviewIssue; range: TextSelection; original: string };
type ParagraphSpan = { index: number; start: number; end: number; text: string };
type DiffRow = {
  paragraph: ParagraphSpan;
  items: LocatedIssue[];
  hasPending: boolean;
  allResolved: boolean;
  active: boolean;
};

function parseParagraphs(content: string): ParagraphSpan[] {
  const spans: ParagraphSpan[] = [];
  let cursor = 0;
  let index = 0;
  while (cursor <= content.length) {
    const newline = content.indexOf('\n', cursor);
    const end = newline === -1 ? content.length : newline;
    spans.push({ index: index++, start: cursor, end, text: content.slice(cursor, end) });
    if (newline === -1) break;
    cursor = newline + 1;
  }
  return spans;
}

function isPendingStatus(status: ReviewIssue['status']) {
  return status === 'open' || status === 'editing' || status === 'later';
}

function buildLeftNodes(
  text: string,
  baseStart: number,
  items: LocatedIssue[],
  onClickIssue: (issueId: string) => void,
): ReactNode {
  const sorted = [...items].sort((a, b) => a.range.start - b.range.start);
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const item of sorted) {
    const localStart = Math.max(0, item.range.start - baseStart);
    const localEnd = Math.min(text.length, item.range.end - baseStart);
    if (localStart < cursor || localStart >= localEnd) continue;
    if (localStart > cursor) parts.push(text.slice(cursor, localStart));
    const pending = isPendingStatus(item.issue.status);
    parts.push(
      <mark
        key={item.issue.id}
        className="review-diff-del"
        data-muted={pending ? undefined : 'true'}
        onClick={() => onClickIssue(item.issue.id)}
      >
        {text.slice(localStart, localEnd)}
      </mark>,
    );
    cursor = localEnd;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts.length ? parts : text || ' ';
}

function buildRightNodes(
  text: string,
  baseStart: number,
  items: LocatedIssue[],
  drafts: Record<string, string>,
  onClickIssue: (issueId: string) => void,
): ReactNode {
  const sorted = [...items].sort((a, b) => a.range.start - b.range.start);
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const item of sorted) {
    const localStart = Math.max(0, item.range.start - baseStart);
    const localEnd = Math.min(text.length, item.range.end - baseStart);
    if (localStart < cursor || localStart >= localEnd) continue;
    if (localStart > cursor) parts.push(text.slice(cursor, localStart));
    const pending = isPendingStatus(item.issue.status);
    const suggested = drafts[item.issue.id] ?? item.issue.replacement;
    if (pending && suggested !== undefined) {
      if (suggested === '') {
        parts.push(
          <span
            key={item.issue.id}
            className="review-diff-ins-empty"
            onClick={() => onClickIssue(item.issue.id)}
          >
            （删除）
          </span>,
        );
      } else {
        parts.push(
          <mark
            key={item.issue.id}
            className="review-diff-ins"
            onClick={() => onClickIssue(item.issue.id)}
          >
            {suggested}
          </mark>,
        );
      }
    } else {
      parts.push(text.slice(localStart, localEnd));
    }
    cursor = localEnd;
  }
  if (cursor < text.length) parts.push(text.slice(cursor));
  return parts.length ? parts : text || ' ';
}

function canApplySingle(item: LocatedIssue, draft?: string): boolean {
  if (!isPendingStatus(item.issue.status)) return false;
  const replacement = draft ?? item.issue.replacement;
  return replacement !== undefined && replacement !== item.original;
}

export function ReviewIssues({
  job,
  chapterId,
  project,
  diffActive = false,
  activeIssueId,
  onOpenDiff,
  onCloseDiff,
}: Props) {
  const step = job.steps.find(s => !s.intermediate && s.chapterId === chapterId);
  const chapter = project.chapters.find(c => c.id === chapterId);

  if (!step || !chapter) return null;
  if (!step.reviewIssues) {
    return <Text size="sm" c="dimmed" mb="md">历史审稿保留原报告。重新审稿可逐项修订。</Text>;
  }

  const issues = step.reviewIssues;
  const hash = contentHash(chapter.content);
  const pendingCount = issues.filter(i => isPendingStatus(i.status)).length;
  const factCount = issues.filter(i => i.category === 'fact').length;
  const expressionCount = issues.filter(i => i.category === 'expression').length;
  const resolvedCount = issues.filter(i => i.status === 'resolved').length;

  if (!issues.length) return <EmptyState>本次审稿未列出问题</EmptyState>;

  return (
    <Stack gap="sm" className="review-summary-card">
      <Group justify="space-between" gap="xs" wrap="wrap">
        <Group gap={6} wrap="wrap">
          {factCount > 0 && <Badge color="red">{reviewLabels.fact} {factCount}</Badge>}
          {expressionCount > 0 && <Badge color="gray">{reviewLabels.expression} {expressionCount}</Badge>}
          {resolvedCount > 0 && <Badge color="teal">已应用 {resolvedCount}</Badge>}
        </Group>
        {diffActive ? (
          <Button onClick={onCloseDiff}>返回编辑</Button>
        ) : (
          <Button primary icon={GitCompare} onClick={() => onOpenDiff?.()}>
            {pendingCount > 0 ? `在正文对照 (${pendingCount})` : '查看对照'}
          </Button>
        )}
      </Group>

      <Stack gap={6}>
        {issues.map(issue => {
          const statusLabel = issue.status === 'resolved' && issue.resolvedHash !== hash
            ? '待复核'
            : states[issue.status];
          return (
            <UnstyledButton
              key={issue.id}
              className="review-issue-row"
              data-status={issue.status}
              data-active={activeIssueId === issue.id ? 'true' : undefined}
              onClick={() => onOpenDiff?.(issue.id)}
            >
              <Stack gap={4} style={{ flex: 1, minWidth: 0 }}>
                <Group gap={6} wrap="nowrap">
                  <Badge
                    size="xs"
                    radius="sm"
                    color={issue.category === 'fact' ? 'red' : 'gray'}
                    styles={{ root: { flexShrink: 0 } }}
                  >
                    {issue.paragraph ? `P${issue.paragraph}` : reviewLabels[issue.category]}
                  </Badge>
                  <Text size="sm" fw={500} truncate style={{ flex: 1, minWidth: 0 }}>
                    {issue.reason}
                  </Text>
                </Group>
                <Group gap="xs" wrap="nowrap">
                  <Text size="xs" c="dimmed" truncate style={{ flex: 1, minWidth: 0 }}>
                    {issue.quote}
                  </Text>
                  <Text
                    size="xs"
                    c={issue.status === 'resolved' ? 'teal.7' : isPendingStatus(issue.status) ? 'story.7' : 'dimmed'}
                    style={{ flexShrink: 0 }}
                  >
                    {statusLabel}
                  </Text>
                </Group>
              </Stack>
            </UnstyledButton>
          );
        })}
      </Stack>
    </Stack>
  );
}

export function ReviewDiffView({
  job,
  step,
  chapter,
  project,
  store,
  focusIssueId,
  focusNonce,
  onSelectIssue,
  onLocate,
  onClose,
}: {
  job: Job;
  step: JobStep;
  chapter: Chapter;
  project: Project;
  store: Store;
  focusIssueId?: string;
  focusNonce?: number;
  onSelectIssue?: (issueId?: string) => void;
  onLocate?: (start: number, end: number) => void;
  onClose: () => void;
}) {
  const issues = step.reviewIssues ?? [];
  const hash = contentHash(chapter.content);
  const [filter, setFilter] = useState<Filter>('all');
  const [activeIssueId, setActiveIssueId] = useState<string | undefined>(focusIssueId);
  const [editingId, setEditingId] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string>();
  const controllerRef = useRef<AbortController | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => () => controllerRef.current?.abort(), []);

  const paragraphs = useMemo(() => parseParagraphs(chapter.content), [chapter.content]);

  const { located, unlocated } = useMemo(() => {
    const loc: LocatedIssue[] = [];
    const unloc: ReviewIssue[] = [];
    for (const issue of issues) {
      const range = reviewRange(step.baseContent, chapter.content, issue);
      if (range) {
        loc.push({ issue, range, original: chapter.content.slice(range.start, range.end) });
      } else {
        unloc.push(issue);
      }
    }
    return { located: loc, unlocated: unloc };
  }, [issues, step.baseContent, chapter.content]);

  const rows = useMemo<DiffRow[]>(() => {
    const byParagraph = new Map<number, LocatedIssue[]>();
    for (const item of located) {
      const p = paragraphs.find(span => item.range.start >= span.start && item.range.start <= span.end);
      if (!p) continue;
      const list = byParagraph.get(p.index) ?? [];
      list.push(item);
      byParagraph.set(p.index, list);
    }
    return paragraphs.map(paragraph => {
      const items = byParagraph.get(paragraph.index) ?? [];
      const visibleItems = filter === 'all'
        ? items
        : filter === 'pending'
          ? items.filter(x => isPendingStatus(x.issue.status))
          : items.filter(x => !isPendingStatus(x.issue.status));
      const hasPending = items.some(x => isPendingStatus(x.issue.status));
      const allResolved = items.length > 0 && items.every(x => x.issue.status === 'resolved');
      const active = visibleItems.some(x => x.issue.id === activeIssueId);
      return { paragraph, items: visibleItems, hasPending, allResolved, active };
    });
  }, [paragraphs, located, filter, activeIssueId]);

  const changedIssues = useMemo(
    () => located
      .filter(item => {
        if (filter === 'pending') return isPendingStatus(item.issue.status);
        if (filter === 'done') return !isPendingStatus(item.issue.status);
        return true;
      })
      .sort((a, b) => a.range.start - b.range.start),
    [located, filter],
  );

  const pendingApplicable = useMemo(
    () => located
      .filter(item => canApplySingle(item, drafts[item.issue.id]))
      .sort((a, b) => b.range.start - a.range.start),
    [located, drafts],
  );

  const activeIndex = changedIssues.findIndex(item => item.issue.id === activeIssueId);

  const selectIssue = (issueId?: string) => {
    setActiveIssueId(issueId);
    onSelectIssue?.(issueId);
  };

  const scrollToIssue = (issueId: string) => {
    selectIssue(issueId);
    requestAnimationFrame(() => {
      const item = located.find(x => x.issue.id === issueId);
      if (!item) return;
      const p = paragraphs.find(span => item.range.start >= span.start && item.range.start <= span.end);
      if (p) rowRefs.current[p.index]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
  };

  useEffect(() => {
    const target = focusIssueId ?? changedIssues[0]?.issue.id;
    if (target) scrollToIssue(target);
  }, [focusIssueId, focusNonce]); // eslint-disable-line react-hooks/exhaustive-deps

  const jump = (delta: -1 | 1) => {
    if (!changedIssues.length) return;
    const nextIdx = activeIndex < 0
      ? 0
      : (activeIndex + delta + changedIssues.length) % changedIssues.length;
    scrollToIssue(changedIssues[nextIdx].issue.id);
  };

  const updateIssue = (id: string, patch: Partial<ReviewIssue>, expectedHash?: string) => {
    try {
      store.update(s => {
        const c = s.projects.find(p => p.id === project.id)?.chapters.find(c => c.id === chapter.id);
        const target = s.jobs.find(j => j.id === job.id && j.projectId === project.id)
          ?.steps.find(v => v.id === step.id)?.reviewIssues?.find(i => i.id === id);
        if (!target || !c) throw new Error('审稿或章节已移除');
        if (expectedHash && contentHash(c.content) !== expectedHash) throw new Error('正文已更新，请重新查看');
        Object.assign(target, patch);
      });
    } catch (e) {
      store.notify(errorText(e));
    }
  };

  const applyOne = (item: LocatedIssue) => {
    const replacement = drafts[item.issue.id] ?? item.issue.replacement;
    if (replacement === undefined) {
      setEditingId(item.issue.id);
      selectIssue(item.issue.id);
      setDrafts(prev => ({ ...prev, [item.issue.id]: prev[item.issue.id] ?? item.original }));
      return;
    }
    try {
      store.applyReviewIssue(
        project.id,
        chapter.id,
        job.id,
        step.id,
        item.issue.id,
        item.range,
        chapter.content,
        replacement,
      );
      setEditingId(prev => (prev === item.issue.id ? undefined : prev));
      setDrafts(prev => {
        if (!(item.issue.id in prev)) return prev;
        const next = { ...prev };
        delete next[item.issue.id];
        return next;
      });
      void store.saveChapter(project.id, chapter.id);
      store.notify('已应用修改');
    } catch (e) {
      store.notify(errorText(e));
    }
  };

  const applyAll = () => {
    if (!pendingApplicable.length) return;
    // Skip overlapping spans to keep character offsets exact.
    const accepted: LocatedIssue[] = [];
    let lastStart = Infinity;
    for (const item of pendingApplicable) {
      if (item.range.end > lastStart) continue;
      accepted.push(item);
      lastStart = item.range.start;
    }
    let applied = 0;
    try {
      for (const item of accepted) {
        const latestChapter = store.stateRef.current.projects
          .find(p => p.id === project.id)?.chapters.find(c => c.id === chapter.id);
        if (!latestChapter) throw new Error('章节已移除');
        const replacement = drafts[item.issue.id] ?? item.issue.replacement!;
        store.applyReviewIssue(
          project.id,
          chapter.id,
          job.id,
          step.id,
          item.issue.id,
          item.range,
          latestChapter.content,
          replacement,
        );
        applied += 1;
      }
      setEditingId(undefined);
      setDrafts({});
      void store.saveChapter(project.id, chapter.id);
      store.notify(`已应用 ${applied} 处修改`);
    } catch (e) {
      store.notify(errorText(e));
    }
  };

  const recheck = async (issue: ReviewIssue) => {
    if (controllerRef.current) return;
    const request = new AbortController();
    controllerRef.current = request;
    setBusyId(issue.id);
    try {
      const checked = await store.recheckIssue(project.id, chapter.id, issue, request);
      if (!request.signal.aborted) updateIssue(issue.id, { checked }, checked.hash);
    } catch (e) {
      if (!request.signal.aborted) store.notify(errorText(e));
    } finally {
      if (controllerRef.current === request) controllerRef.current = null;
      setBusyId(undefined);
    }
  };

  const pendingCount = located.filter(x => isPendingStatus(x.issue.status)).length;
  const doneCount = located.filter(x => !isPendingStatus(x.issue.status)).length;

  return (
    <div className="review-diff-shell">
      <div className="review-diff-toolbar">
        <OptionTabs
          label="审稿筛选"
          value={filter}
          onChange={v => setFilter(v as Filter)}
          options={[
            { value: 'all', label: `全部 (${located.length})` },
            { value: 'pending', label: `待处理 (${pendingCount})` },
            { value: 'done', label: `已处理 (${doneCount})` },
          ]}
        />
        <Group gap="xs" wrap="wrap">
          <Text size="xs" c="dimmed">
            {changedIssues.length ? `${activeIndex >= 0 ? activeIndex + 1 : 0} / ${changedIssues.length}` : '0 / 0'}
          </Text>
          <Tooltip label="上一处">
            <ActionIcon variant="default" size={30} disabled={!changedIssues.length} aria-label="上一处" onClick={() => jump(-1)}>
              <ChevronUp size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="下一处">
            <ActionIcon variant="default" size={30} disabled={!changedIssues.length} aria-label="下一处" onClick={() => jump(1)}>
              <ChevronDown size={16} />
            </ActionIcon>
          </Tooltip>
          <Button
            primary
            icon={Check}
            disabled={!pendingApplicable.length}
            onClick={applyAll}
          >
            应用全部（{pendingApplicable.length}）
          </Button>
          <Button onClick={onClose}>返回编辑</Button>
        </Group>
      </div>

      <div className="review-diff-columns-header">
        <div className="review-diff-col-title">当前正文</div>
        <div className="review-diff-gutter-header" />
        <div className="review-diff-col-title review-diff-col-title-right">建议修改</div>
      </div>

      <ScrollArea type="auto" scrollbars="y" offsetScrollbars className="review-diff-scroll">
        <div className="review-diff-rows">
          {rows.map(row => {
            const { paragraph, items, active } = row;
            const hasDiff = items.some(x => isPendingStatus(x.issue.status));
            const isResolved = items.length > 0 && items.every(x => x.issue.status === 'resolved');
            const leftKind = hasDiff ? 'changed' : isResolved ? 'resolved' : undefined;
            const rightKind = hasDiff ? 'changed' : isResolved ? 'resolved' : undefined;

            return (
              <div
                key={paragraph.index}
                ref={el => { rowRefs.current[paragraph.index] = el; }}
                className="review-diff-block"
                data-active={active ? 'true' : undefined}
              >
                <div className="review-diff-pair">
                  <div className="review-diff-cell review-diff-cell-left" data-kind={leftKind}>
                    <span className="review-diff-line-no">{paragraph.index + 1}</span>
                    <div className="review-diff-text">
                      {items.length
                        ? buildLeftNodes(paragraph.text, paragraph.start, items, id => selectIssue(activeIssueId === id ? undefined : id))
                        : paragraph.text || ' '}
                    </div>
                  </div>

                  <div className="review-diff-gutter" data-changed={hasDiff ? 'true' : undefined}>
                    {items.map(item => {
                      if (isPendingStatus(item.issue.status)) {
                        const applicable = canApplySingle(item, drafts[item.issue.id]);
                        return (
                          <Tooltip key={item.issue.id} label={applicable ? '应用此修改' : '编辑并应用'}>
                            <ActionIcon
                              size={26}
                              radius="sm"
                              variant={applicable ? 'light' : 'subtle'}
                              color={applicable ? 'story' : 'gray'}
                              aria-label="应用此修改"
                              onClick={() => applyOne(item)}
                            >
                              <ChevronLeft size={16} />
                            </ActionIcon>
                          </Tooltip>
                        );
                      }
                      if (item.issue.status === 'resolved') {
                        return (
                          <Tooltip key={item.issue.id} label="已应用">
                            <ActionIcon size={24} variant="transparent" color="teal" aria-label="已应用" onClick={() => selectIssue(item.issue.id)}>
                              <Check size={15} />
                            </ActionIcon>
                          </Tooltip>
                        );
                      }
                      return (
                        <Tooltip key={item.issue.id} label={states[item.issue.status]}>
                          <ActionIcon size={24} variant="transparent" color="gray" aria-label={states[item.issue.status]} onClick={() => selectIssue(item.issue.id)}>
                            <Minus size={14} />
                          </ActionIcon>
                        </Tooltip>
                      );
                    })}
                  </div>

                  <div className="review-diff-cell review-diff-cell-right" data-kind={rightKind}>
                    <span className="review-diff-line-no">{paragraph.index + 1}</span>
                    <div className="review-diff-text">
                      {items.length
                        ? buildRightNodes(paragraph.text, paragraph.start, items, drafts, id => selectIssue(activeIssueId === id ? undefined : id))
                        : paragraph.text || ' '}
                    </div>
                  </div>
                </div>

                {active && (
                  <div className="review-diff-note">
                    {items.map(item => {
                      const { issue } = item;
                      const isEditing = editingId === issue.id;
                      const currentDraft = drafts[issue.id] ?? issue.replacement ?? item.original;
                      const pending = isPendingStatus(issue.status);
                      return (
                        <div key={issue.id} className="review-diff-note-item">
                          <Stack gap="xs">
                            <Group justify="space-between" gap="xs" wrap="wrap">
                              <Group gap="xs">
                                <Badge size="sm" radius="sm" color={issue.category === 'fact' ? 'red' : 'gray'}>
                                  {reviewLabels[issue.category]}
                                </Badge>
                                <Text size="sm" fw={600}>{issue.reason}</Text>
                              </Group>
                              <Text size="xs" c={issue.status === 'resolved' ? 'teal.7' : 'dimmed'}>
                                {issue.status === 'resolved' && issue.resolvedHash !== hash ? '待复核' : states[issue.status]}
                              </Text>
                            </Group>

                            <Text size="sm" c="dimmed">{issue.suggestion}</Text>

                            {issue.checked && (
                              <Group gap="xs" wrap="nowrap">
                                <Badge size="xs" color={issue.checked.hash === hash ? 'teal' : 'gray'}>
                                  {issue.checked.hash === hash ? '复查意见' : '基于旧正文'}
                                </Badge>
                                <Text size="xs">{issue.checked.text}</Text>
                              </Group>
                            )}

                            {isEditing && (
                              <Textarea
                                label="修改后正文"
                                autosize
                                minRows={2}
                                maxRows={8}
                                value={currentDraft}
                                onChange={e => {
                                  const val = e.currentTarget.value;
                                  setDrafts(prev => ({ ...prev, [issue.id]: val }));
                                }}
                              />
                            )}

                            <Group gap="xs" justify="flex-end" wrap="wrap">
                              {onLocate && (
                                <Button onClick={() => onLocate(item.range.start, item.range.end)}>定位原文</Button>
                              )}
                              <Button
                                icon={RefreshCw}
                                disabled={!!busyId}
                                onClick={() => void recheck(issue)}
                              >
                                {busyId === issue.id ? '复查中…' : 'AI 复查'}
                              </Button>
                              {pending ? (
                                <>
                                  <Button onClick={() => updateIssue(issue.id, { status: 'ignored', resolvedHash: undefined })}>忽略</Button>
                                  {isEditing ? (
                                    <Button onClick={() => setEditingId(undefined)}>取消编辑</Button>
                                  ) : (
                                    <Button
                                      onClick={() => {
                                        setDrafts(prev => ({ ...prev, [issue.id]: prev[issue.id] ?? issue.replacement ?? item.original }));
                                        setEditingId(issue.id);
                                      }}
                                    >
                                      编辑
                                    </Button>
                                  )}
                                  <Button
                                    primary
                                    icon={Check}
                                    disabled={currentDraft === item.original}
                                    onClick={() => applyOne(item)}
                                  >
                                    应用修改
                                  </Button>
                                </>
                              ) : (
                                <Button onClick={() => updateIssue(issue.id, { status: 'open', resolvedHash: undefined })}>
                                  重新打开
                                </Button>
                              )}
                            </Group>
                          </Stack>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </ScrollArea>

      {unlocated.length > 0 && (
        <div className="review-diff-unlocated">
          <Text size="xs" fw={600} c="dimmed" mb={6}>无法自动定位的问题（{unlocated.length}）</Text>
          <Stack gap={6}>
            {unlocated.map(issue => (
              <Group key={issue.id} justify="space-between" gap="xs" wrap="nowrap">
                <Text size="xs" truncate style={{ flex: 1, minWidth: 0 }}>
                  {issue.reason} · {issue.quote}
                </Text>
                <Button
                  onClick={() => updateIssue(issue.id, { status: issue.status === 'ignored' ? 'open' : 'ignored' })}
                >
                  {issue.status === 'ignored' ? '重新打开' : '忽略'}
                </Button>
              </Group>
            ))}
          </Stack>
        </div>
      )}
    </div>
  );
}
