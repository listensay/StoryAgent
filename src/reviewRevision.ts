import { now, snapshot, type Chapter } from './domain';
import type { TextSelection } from './selectionPolish';

export function applyReviewRevision(chapter: Chapter | undefined, range: TextSelection, expectedContent: string, replacement: string): Chapter {
  if (!chapter) throw new Error('章节已移除');
  if (chapter.content !== expectedContent) throw new Error('正文已更新，请重新查看');
  if (!Number.isInteger(range.start) || !Number.isInteger(range.end) || range.start < 0 || range.end < range.start || range.end > chapter.content.length) {
    throw new Error('定位范围无效，请重新查看');
  }
  const content = chapter.content.slice(0, range.start) + replacement + chapter.content.slice(range.end);
  return content === chapter.content ? chapter : { ...snapshot(chapter, '审稿修改前'), content, updatedAt: now() };
}
