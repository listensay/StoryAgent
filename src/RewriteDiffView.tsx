import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Badge, Group, ScrollArea, Stack, Text, Tooltip } from '@mantine/core';
import type { Chapter, Job, JobStep } from './domain';
import { Button, OptionTabs, Textarea } from './components';
import { Check, ChevronDown, ChevronLeft, ChevronUp, Minus } from './icons';
import { adoptPassages, passageChanges, previousChoices, type Choices } from './paragraphAdoption';
import type { Store } from './useWorkspace';
import './ReviewIssues.css';

type Filter = 'all' | 'pending' | 'done';

const errorText = (e: unknown) => e instanceof Error ? e.message : String(e);

function diffInline(left: string, right: string): { left: ReactNode; right: ReactNode } {
  if (left === right) return { left: left || ' ', right: right || ' ' };
  let start = 0;
  const minLen = Math.min(left.length, right.length);
  while (start < minLen && left[start] === right[start]) start++;
  let endLeft = left.length;
  let endRight = right.length;
  while (endLeft > start && endRight > start && left[endLeft - 1] === right[endRight - 1]) {
    endLeft--;
    endRight--;
  }
  const prefix = left.slice(0, start);
  const delText = left.slice(start, endLeft);
  const insText = right.slice(start, endRight);
  const suffix = left.slice(endLeft);
  return {
    left: (
      <>
        {prefix}
        {delText ? <span className="review-diff-del">{delText}</span> : null}
        {suffix}
      </>
    ),
    right: (
      <>
        {prefix}
        {insText ? <span className="review-diff-ins">{insText}</span> : <span className="review-diff-ins-empty">删除</span>}
        {suffix}
      </>
    ),
  };
}

export function RewriteDiffView({
  job,
  step,
  chapter,
  store,
  onClose,
}: {
  job: Job;
  step: JobStep;
  chapter: Chapter;
  store: Store;
  onClose: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [activeIndex, setActiveIndex] = useState<number>();
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  const rowRefs = useRef<Record<number, HTMLDivElement | null>>({});

  const rows = useMemo(() => passageChanges(job, step), [job, step]);
  const adopted = useMemo(() => previousChoices(step), [step]);
  const expected = step.paragraphAdoption?.content ?? step.baseContent;
  const stale = chapter.content !== expected;

  const changedIndices = useMemo(
    () => rows.flatMap((row, i) => (row.changed ? [i] : [])),
    [rows],
  );
  const pendingIndices = useMemo(
    () => changedIndices.filter(i => !adopted.has(i)),
    [changedIndices, adopted],
  );
  const doneIndices = useMemo(
    () => changedIndices.filter(i => adopted.has(i)),
    [changedIndices, adopted],
  );

  const jumpTargets = useMemo(() => {
    if (filter === 'pending') return pendingIndices;
    if (filter === 'done') return doneIndices;
    return changedIndices;
  }, [filter, pendingIndices, doneIndices, changedIndices]);

  const jump = (delta: 1 | -1) => {
    if (!jumpTargets.length) return;
    const currentPos = activeIndex !== undefined ? jumpTargets.indexOf(activeIndex) : -1;
    const nextPos = currentPos === -1
      ? (delta === 1 ? 0 : jumpTargets.length - 1)
      : (currentPos + delta + jumpTargets.length) % jumpTargets.length;
    const target = jumpTargets[nextPos];
    setActiveIndex(target);
    rowRefs.current[target]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const applyChoices = (choices: Choices, notice: string) => {
    try {
      store.update(state => adoptPassages(state, job, step, choices, false));
      store.notify(notice);
    } catch (error) {
      store.notify(errorText(error));
    }
  };

  const applyOne = (rowIndex: number) => {
    const row = rows[rowIndex];
    if (!row?.changed || adopted.has(rowIndex) || stale) return;
    const edited = drafts[rowIndex];
    if (edited !== undefined && !edited.trim()) {
      store.notify('候选段落不能为空');
      return;
    }
    const choices: Choices = new Map([[rowIndex, row.after ? edited : undefined]]);
    applyChoices(choices, '已应用修改');
    setDrafts(prev => {
      const next = { ...prev };
      delete next[rowIndex];
      return next;
    });
  };

  const applyAll = () => {
    if (!pendingIndices.length || stale) return;
    const choices: Choices = new Map();
    for (const i of pendingIndices) {
      const row = rows[i];
      const edited = drafts[i];
      if (edited !== undefined && !edited.trim()) {
        store.notify('存在空的候选段落');
        return;
      }
      choices.set(i, row.after ? edited : undefined);
    }
    applyChoices(choices, `已应用 ${choices.size} 处修改`);
    setDrafts({});
  };

  const visibleRows = useMemo(() => {
    return rows.map((row, i) => ({ row, index: i })).filter(({ row, index }) => {
      if (filter === 'all') return true;
      if (filter === 'pending') return !row.changed || !adopted.has(index);
      return !row.changed || adopted.has(index);
    });
  }, [rows, filter, adopted]);

  const currentJumpPos = activeIndex !== undefined ? jumpTargets.indexOf(activeIndex) : -1;

  return (
    <div className="review-diff-shell" role="region" aria-label="改写对比视图">
      <div className="review-diff-toolbar">
        <Group gap="sm" wrap="wrap">
          <Text size="sm" fw={600}>改写对比</Text>
          <Badge size="sm" color={pendingIndices.length ? 'story' : 'gray'}>
            待采用 {pendingIndices.length}
          </Badge>
          <Badge size="sm" color={doneIndices.length ? 'teal' : 'gray'}>
            已采用 {doneIndices.length}
          </Badge>
          {stale && <Badge size="sm" color="red">正文已更新</Badge>}
        </Group>

        <Group gap="xs" wrap="wrap">
          <OptionTabs
            label="筛选改写差异"
            value={filter}
            onChange={v => setFilter(v as Filter)}
            options={[
              { value: 'all', label: '全部' },
              { value: 'pending', label: '待采用' },
              { value: 'done', label: '已采用' },
            ]}
          />
          {jumpTargets.length > 0 && (
            <Text size="xs" c="dimmed">
              {currentJumpPos >= 0 ? `${currentJumpPos + 1} / ${jumpTargets.length}` : `${jumpTargets.length} 处`}
            </Text>
          )}
          <Tooltip label="上一处">
            <ActionIcon variant="default" size={30} disabled={!jumpTargets.length} aria-label="上一处" onClick={() => jump(-1)}>
              <ChevronUp size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="下一处">
            <ActionIcon variant="default" size={30} disabled={!jumpTargets.length} aria-label="下一处" onClick={() => jump(1)}>
              <ChevronDown size={16} />
            </ActionIcon>
          </Tooltip>
          <Button
            primary
            icon={Check}
            disabled={stale || !pendingIndices.length || store.polishingChapters.includes(chapter.id)}
            onClick={applyAll}
          >
            应用全部（{pendingIndices.length}）
          </Button>
          <Button onClick={onClose}>返回编辑</Button>
        </Group>
      </div>

      <div className="review-diff-columns-header">
        <div className="review-diff-col-title">当前正文</div>
        <div className="review-diff-gutter-header" />
        <div className="review-diff-col-title review-diff-col-title-right">改写结果</div>
      </div>

      <ScrollArea type="auto" scrollbars="y" offsetScrollbars className="review-diff-scroll">
        <div className="review-diff-rows">
          {visibleRows.map(({ row, index }) => {
            const isAdopted = adopted.has(index);
            const isPending = row.changed && !isAdopted;
            const active = activeIndex === index && row.changed;
            const leftText = row.before?.body ?? '';
            const rightText = isAdopted
              ? (adopted.get(index) ?? row.after?.body ?? '')
              : (drafts[index] ?? row.after?.body ?? '');
            const lineLeft = row.before ? row.before.index + 1 : '';
            const lineRight = row.after ? row.after.index + 1 : '';
            const diff = row.changed ? diffInline(leftText, rightText) : { left: leftText || ' ', right: rightText || ' ' };
            const kind = isPending ? 'changed' : isAdopted ? 'resolved' : undefined;

            return (
              <div
                key={index}
                ref={el => { rowRefs.current[index] = el; }}
                className="review-diff-block"
                data-active={active ? 'true' : undefined}
              >
                <div
                  className="review-diff-pair"
                  onClick={row.changed ? () => setActiveIndex(active ? undefined : index) : undefined}
                >
                  <div className="review-diff-cell review-diff-cell-left" data-kind={kind}>
                    <span className="review-diff-line-no">{lineLeft}</span>
                    <div className="review-diff-text">{diff.left}</div>
                  </div>

                  <div className="review-diff-gutter" data-changed={isPending ? 'true' : undefined} onClick={e => e.stopPropagation()}>
                    {isPending ? (
                      <Tooltip label="应用此修改">
                        <ActionIcon
                          size={26}
                          radius="sm"
                          variant="light"
                          color="story"
                          disabled={stale || store.polishingChapters.includes(chapter.id)}
                          aria-label="应用此修改"
                          onClick={() => applyOne(index)}
                        >
                          <ChevronLeft size={16} />
                        </ActionIcon>
                      </Tooltip>
                    ) : isAdopted ? (
                      <Tooltip label="已采用">
                        <ActionIcon size={24} variant="transparent" color="teal" aria-label="已采用" onClick={() => setActiveIndex(index)}>
                          <Check size={15} />
                        </ActionIcon>
                      </Tooltip>
                    ) : row.changed ? (
                      <Minus size={14} />
                    ) : null}
                  </div>

                  <div className="review-diff-cell review-diff-cell-right" data-kind={kind}>
                    <span className="review-diff-line-no">{lineRight}</span>
                    <div className="review-diff-text">{diff.right}</div>
                  </div>
                </div>

                {active && isPending && row.after && (
                  <div className="review-diff-note" onClick={e => e.stopPropagation()}>
                    <Stack gap="xs">
                      <Textarea
                        label="修改后正文"
                        autosize
                        minRows={2}
                        maxRows={8}
                        value={drafts[index] ?? row.after.body}
                        onChange={e => {
                          const val = e.currentTarget.value;
                          setDrafts(prev => ({ ...prev, [index]: val }));
                        }}
                      />
                      <Group justify="flex-end" gap="xs">
                        {drafts[index] !== undefined && (
                          <Button onClick={() => setDrafts(prev => { const next = { ...prev }; delete next[index]; return next; })}>
                            重置
                          </Button>
                        )}
                        <Button primary icon={Check} disabled={stale || !(drafts[index] ?? row.after.body).trim()} onClick={() => applyOne(index)}>
                          应用
                        </Button>
                      </Group>
                    </Stack>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </ScrollArea>
    </div>
  );
}
