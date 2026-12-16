import { type ReactNode } from 'react';

type TokenStyle = { color: string; background?: string };

type Palette = {
  heading: string;
  marker: string;
  code: string;
  codeBg: string;
  strong: string;
  quote: string;
  link: string;
  key: string;
  muted: string;
};

const LIGHT_PALETTE: Palette = {
  heading: '#0550AE',
  marker: '#953800',
  code: '#9A6700',
  codeBg: 'rgba(175, 184, 193, 0.18)',
  strong: '#8250DF',
  quote: '#116329',
  link: '#0969DA',
  key: '#0550AE',
  muted: '#6E7781',
};

const DARK_PALETTE: Palette = {
  heading: '#79C0FF',
  marker: '#FFA657',
  code: '#F2CC60',
  codeBg: 'rgba(110, 118, 129, 0.28)',
  strong: '#D2A8FF',
  quote: '#7EE787',
  link: '#58A6FF',
  key: '#79C0FF',
  muted: '#8B949E',
};

function span(key: string, text: string, style: TokenStyle): ReactNode {
  return <span key={key} style={style}>{text}</span>;
}

function highlightInline(line: string, palette: Palette, prefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(\*[^*\n]+\*|_[^_\n]+_)|(\[[^\]\n]+\]\([^)\n]+\))/g;
  let last = 0;
  let idx = 0;
  for (const match of line.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) nodes.push(line.slice(last, start));
    const full = match[0];
    const k = `${prefix}-${idx++}`;
    if (match[1]) {
      nodes.push(span(k, full, { color: palette.code, background: palette.codeBg }));
    } else if (match[2]) {
      nodes.push(span(k, full, { color: palette.strong }));
    } else if (match[3]) {
      nodes.push(span(k, full, { color: palette.marker }));
    } else if (match[4]) {
      nodes.push(span(k, full, { color: palette.link }));
    }
    last = start + full.length;
  }
  if (last < line.length) nodes.push(line.slice(last));
  return nodes;
}

export function highlightMarkdown(text: string, isDark: boolean): ReactNode[] {
  const palette = isDark ? DARK_PALETTE : LIGHT_PALETTE;
  const lines = text.split('\n');
  const out: ReactNode[] = [];
  let inFrontmatter = false;
  let inCodeBlock = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const key = `l-${i}`;

    if (i === 0 && /^\uFEFF?---\s*$/.test(line)) {
      inFrontmatter = true;
      out.push(span(key, line, { color: palette.muted }));
    } else if (inFrontmatter) {
      if (/^---\s*$/.test(line)) {
        inFrontmatter = false;
        out.push(span(key, line, { color: palette.muted }));
      } else {
        const kv = line.match(/^(\s*[\w.-]+:)(\s*.*)$/);
        if (kv) {
          out.push(<span key={key}>{span(`${key}-k`, kv[1], { color: palette.key })}{kv[2]}</span>);
        } else {
          out.push(span(key, line, { color: palette.muted }));
        }
      }
    } else if (/^\s*```/.test(line)) {
      inCodeBlock = !inCodeBlock;
      out.push(span(key, line, { color: palette.muted, background: palette.codeBg }));
    } else if (inCodeBlock) {
      out.push(span(key, line, { color: palette.code, background: palette.codeBg }));
    } else if (/^\s{0,3}#{1,6}\s/.test(line)) {
      out.push(span(key, line, { color: palette.heading }));
    } else if (/^\s{0,3}(?:---+|\*\*\*+|___+)\s*$/.test(line)) {
      out.push(span(key, line, { color: palette.muted }));
    } else if (/^\s{0,3}>\s?/.test(line)) {
      out.push(span(key, line, { color: palette.quote }));
    } else {
      const listMatch = line.match(/^(\s*(?:[-*+]|\d+\.)\s+)(.*)$/);
      if (listMatch) {
        out.push(<span key={key}>{span(`${key}-m`, listMatch[1], { color: palette.marker })}{highlightInline(listMatch[2], palette, key)}</span>);
      } else {
        out.push(<span key={key}>{highlightInline(line, palette, key)}</span>);
      }
    }

    if (i < lines.length - 1) out.push('\n');
  }

  // Keep trailing newline height matched with textarea when text ends with \n.
  if (text.endsWith('\n')) out.push('\n');
  return out;
}
