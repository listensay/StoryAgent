import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ActionIcon, Badge, Group, Text, Tooltip } from '@mantine/core';
import { Button } from './components';
import { ChevronDown, ChevronRight, ChevronUp, RefreshCw, X } from './icons';
import { textDiff } from './textDiff';
import './ManuscriptDiffMode.css';

type LeftRow =
  | { kind: 'equal'; leftLine: number; text: string }
  | { kind: 'modified'; leftLine: number; rightLine: number; text: string; rightText: string }
  | { kind: 'deleted'; leftLine: number; rightInsertAt: number; text: string }
  | { kind: 'inserted'; text: string };

function alignDiff(base: string, current: string): { rows: LeftRow[]; added: number; deleted: number; modified: number } {
  const [left, right] = textDiff(base, current);
  const rows: LeftRow[] = [];
  let i = 0;
  let j = 0;
  let added = 0;
  let deleted = 0;
  let modified = 0;

  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && !left[i].changed && !right[j].changed) {
      rows.push({ kind: 'equal', leftLine: i + 1, text: left[i].text });
      i++;
      j++;
      continue;
    }

    const leftStart = i;
    const rightStart = j;
    while (i < left.length && left[i].changed) i++;
    while (j < right.length && right[j].changed) j++;

    const leftCount = i - leftStart;
    const rightCount = j - rightStart;
    const paired = Math.min(leftCount, rightCount);

    for (let k = 0; k < paired; k++) {
      rows.push({
        kind: 'modified',
        leftLine: leftStart + k + 1,
        rightLine: rightStart + k,
        text: left[leftStart + k].text,
        rightText: right[rightStart + k].text,
      });
      modified++;
    }
    for (let k = paired; k < leftCount; k++) {
      rows.push({
        kind: 'deleted',
        leftLine: leftStart + k + 1,
        rightInsertAt: rightStart + paired + (k - paired),
        text: left[leftStart + k].text,
      });
      deleted++;
    }
    for (let k = paired; k < rightCount; k++) {
      rows.push({
        kind: 'inserted',
        text: right[rightStart + k].text,
      });
      added++;
    }
  }

  return { rows, added, deleted, modified };
}

function inlineLeftHighlight(left: string, right: string): ReactNode {
  if (left === right) return left || ' ';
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
  const removed = left.slice(start, endLeft);
  const inserted = right.slice(start, endRight);
  const suffix = left.slice(endLeft);
  return (
    <>
      {prefix}
      {removed ? <span className="ms-diff-del">{removed}</span> : null}
      {inserted ? <span className="ms-diff-ins">{inserted}</span> : null}
      {suffix || (start === 0 && endLeft === 0 && !inserted ? ' ' : null)}
    </>
  );
}

export function ManuscriptDiffMode({
  baseContent,
  content,
  fontSize,
  readOnly,
  onChange,
  onResetBase,
  onClose,
}: {
  baseContent: string;
  content: string;
  fontSize: number;
  readOnly?: boolean;
  onChange: (next: string) => void;
  onResetBase: () => void;
  onClose: () => void;
}) {
  const leftRef = useRef<HTMLDivElement | null>(null);
  const rightRef = useRef<HTMLTextAreaElement | null>(null);
  const rowRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const ignoreScrollRef = useRef<{ left: number | null; right: number | null }>({ left: null, right: null });
  const [activeRow, setActiveRow] = useState<number>();

  const { rows, added, deleted, modified } = useMemo(
    () => alignDiff(baseContent, content),
    [baseContent, content],
  );
  const changeIndices = useMemo(
    () => rows.flatMap((row, idx) => (row.kind === 'equal' ? [] : [idx])),
    [rows],
  );

  const syncScroll = (source: 'left' | 'right') => {
    const target = source === 'left' ? 'right' : 'left';
    const from = source === 'left' ? leftRef.current : rightRef.current;
    const to = source === 'left' ? rightRef.current : leftRef.current;
    if (!from || !to) return;
    const expected = ignoreScrollRef.current[source];
    if (expected !== null && Math.abs(from.scrollTop - expected) <= 1) {
      ignoreScrollRef.current[source] = null;
      return;
    }
    ignoreScrollRef.current[source] = null;
    const maxFrom = from.scrollHeight - from.clientHeight;
    const maxTo = to.scrollHeight - to.clientHeight;
    if (maxFrom <= 0 || maxTo <= 0) return;
    const nextTop = (from.scrollTop / maxFrom) * maxTo;
    if (Math.abs(to.scrollTop - nextTop) <= 0.5) return;
    ignoreScrollRef.current[target] = nextTop;
    to.scrollTop = nextTop;
  };

  const jumpTo = (rowIndex: number) => {
    setActiveRow(rowIndex);
    rowRefs.current[rowIndex]?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  };

  const jump = (delta: 1 | -1) => {
    if (!changeIndices.length) return;
    const cur = activeRow !== undefined ? changeIndices.indexOf(activeRow) : -1;
    const next = cur === -1
      ? (delta === 1 ? 0 : changeIndices.length - 1)
      : (cur + delta + changeIndices.length) % changeIndices.length;
    jumpTo(changeIndices[next]);
  };

  const restoreLine = (row: Extract<LeftRow, { kind: 'modified' | 'deleted' }>) => {
    if (readOnly) return;
    const normalized = content.replace(/\r\n/g, '\n');
    const lines = normalized ? normalized.split('\n') : [];
    if (row.kind === 'modified') {
      if (row.rightLine < lines.length) lines[row.rightLine] = row.text;
    } else {
      const insertAt = Math.min(row.rightInsertAt, lines.length);
      lines.splice(insertAt, 0, row.text);
    }
    onChange(lines.join('\n'));
  };

  const currentPos = activeRow !== undefined ? changeIndices.indexOf(activeRow) : -1;
  const totalChanges = modified + added + deleted;

  return (
    <div className="ms-diff-shell" role="region" aria-label="正文 Diff 模式">
      <div className="ms-diff-toolbar">
        <Group gap="sm" wrap="wrap">
          <Text size="sm" fw={600}>Diff 模式</Text>
          {totalChanges ? (
            <>
              {modified > 0 && <Badge size="sm" color="orange">修改 {modified}</Badge>}
              {added > 0 && <Badge size="sm" color="teal">新增 {added}</Badge>}
              {deleted > 0 && <Badge size="sm" color="red">删除 {deleted}</Badge>}
            </>
          ) : (
            <Badge size="sm" color="gray">无变更</Badge>
          )}
        </Group>

        <Group gap="xs" wrap="wrap">
          {changeIndices.length > 0 && (
            <Text size="xs" c="dimmed">
              {currentPos >= 0 ? `${currentPos + 1} / ${changeIndices.length}` : `${changeIndices.length} 处`}
            </Text>
          )}
          <Tooltip label="上一处">
            <ActionIcon variant="default" size={30} disabled={!changeIndices.length} aria-label="上一处" onClick={() => jump(-1)}>
              <ChevronUp size={16} />
            </ActionIcon>
          </Tooltip>
          <Tooltip label="下一处">
            <ActionIcon variant="default" size={30} disabled={!changeIndices.length} aria-label="下一处" onClick={() => jump(1)}>
              <ChevronDown size={16} />
            </ActionIcon>
          </Tooltip>
          <Button icon={RefreshCw} disabled={!totalChanges} onClick={onResetBase}>重置原稿</Button>
          <Button icon={X} onClick={onClose}>退出 Diff</Button>
        </Group>
      </div>

      <div className="ms-diff-headers">
        <div className="ms-diff-header-cell">原稿（只读）</div>
        <div className="ms-diff-header-cell ms-diff-header-right">当前正文（编辑）</div>
        <div />
      </div>

      <div className="ms-diff-body">
        <div
          ref={leftRef}
          className="ms-diff-left"
          style={{ fontSize }}
          onScroll={() => syncScroll('left')}
          aria-label="原稿对比"
        >
          {rows.map((row, idx) => {
            if (row.kind === 'inserted') {
              return (
                <div
                  key={idx}
                  ref={el => { rowRefs.current[idx] = el; }}
                  className="ms-diff-row-hatch"
                  data-active={activeRow === idx ? 'true' : undefined}
                >
                  <span className="ms-diff-row-num" />
                  <span className="ms-diff-hatch-sign">+</span>
                  <span className="ms-diff-hatch-label">{row.text || '（空行）'}</span>
                </div>
              );
            }
            const changed = row.kind !== 'equal';
            const pureInsert = row.kind === 'modified' && !row.text && !!row.rightText;
            const visualKind = pureInsert ? 'inserted-inline' : changed ? row.kind : undefined;
            return (
              <div
                key={idx}
                ref={el => { rowRefs.current[idx] = el; }}
                className="ms-diff-row"
                data-kind={visualKind}
                data-active={activeRow === idx ? 'true' : undefined}
              >
                <span className="ms-diff-row-num">{row.leftLine}</span>
                <span className="ms-diff-row-sign">{pureInsert ? '+' : changed ? '−' : ''}</span>
                <div className="ms-diff-row-text">
                  {row.kind === 'modified' ? inlineLeftHighlight(row.text, row.rightText) : (row.text || ' ')}
                </div>
                {changed && (
                  <Tooltip label={row.kind === 'deleted' ? '恢复此行' : '还原此行'}>
                    <ActionIcon
                      size={22}
                      variant="subtle"
                      color="gray"
                      disabled={readOnly}
                      aria-label={row.kind === 'deleted' ? '恢复此行' : '还原此行'}
                      onClick={() => restoreLine(row)}
                    >
                      <ChevronRight size={14} />
                    </ActionIcon>
                  </Tooltip>
                )}
              </div>
            );
          })}
        </div>

        <div className="ms-diff-right">
          <textarea
            ref={rightRef}
            className="ms-diff-editor"
            style={{ fontSize }}
            aria-label="当前正文"
            placeholder="输入正文"
            value={content}
            readOnly={readOnly}
            spellCheck={false}
            onScroll={() => syncScroll('right')}
            onChange={e => onChange(e.currentTarget.value)}
          />
        </div>

        <div className="ms-diff-overview" aria-hidden="true">
          {rows.length > 0 && changeIndices.map(idx => (
            <button
              key={idx}
              type="button"
              tabIndex={-1}
              className="ms-diff-tick"
              data-kind={rows[idx].kind}
              style={{ top: `${(idx / rows.length) * 100}%`, height: `${Math.max(0.8, 100 / rows.length)}%` }}
              onClick={() => jumpTo(idx)}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
