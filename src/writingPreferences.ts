import { z } from 'zod';

export const DEFAULT_EDITOR_FONT_SIZE = 18;
export const MIN_EDITOR_FONT_SIZE = 14;
export const MAX_EDITOR_FONT_SIZE = 32;
export const DEFAULT_EDITOR_BACKGROUND = '#E8F1E6';
export const DEFAULT_DIRECTORY_WIDTH = 220;
export const MIN_DIRECTORY_WIDTH = 160;
export const MAX_DIRECTORY_WIDTH = 560;
export const DEFAULT_TOOLS_WIDTH = 420;
export const MIN_TOOLS_WIDTH = 300;
export const MAX_TOOLS_WIDTH = 1600;
export const MIN_EDITOR_WIDTH = 280;

export const EDITOR_BACKGROUND_PRESETS = [
  { value: '#E8F1E6', label: '护眼绿' },
  { value: '#F5EFE0', label: '羊皮纸' },
  { value: '#E8EFF7', label: '静谧蓝' },
  { value: '#F2F3F5', label: '淡雅灰' },
  { value: '#FFFFFF', label: '纯净白' },
  { value: '#1F2328', label: '夜间灰' },
] as const;

export function normalizeHexColor(input: string): string | undefined {
  const trimmed = input.trim();
  const raw = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (/^[0-9a-fA-F]{3}$/.test(raw)) {
    return `#${raw.split('').map(c => c + c).join('').toUpperCase()}`;
  }
  if (/^[0-9a-fA-F]{6}$/.test(raw)) {
    return `#${raw.toUpperCase()}`;
  }
  return undefined;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, Math.round(value)));

export const writingPreferencesSchema = z.object({
  fontSize: z.number().finite().min(MIN_EDITOR_FONT_SIZE).max(MAX_EDITOR_FONT_SIZE).default(DEFAULT_EDITOR_FONT_SIZE),
  backgroundColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).transform(v => v.toUpperCase()).default(DEFAULT_EDITOR_BACKGROUND),
  directoryWidth: z.number().finite().min(MIN_DIRECTORY_WIDTH).max(MAX_DIRECTORY_WIDTH).default(DEFAULT_DIRECTORY_WIDTH),
  toolsWidth: z.number().finite().min(MIN_TOOLS_WIDTH).max(MAX_TOOLS_WIDTH).default(DEFAULT_TOOLS_WIDTH),
});

export type WritingPreferences = z.infer<typeof writingPreferencesSchema>;

export const defaultWritingPreferences = (): WritingPreferences => ({
  fontSize: DEFAULT_EDITOR_FONT_SIZE,
  backgroundColor: DEFAULT_EDITOR_BACKGROUND,
  directoryWidth: DEFAULT_DIRECTORY_WIDTH,
  toolsWidth: DEFAULT_TOOLS_WIDTH,
});

function mixHex(first: string, second: string, ratio: number) {
  const parse = (hex: string) => [1, 3, 5].map(offset => parseInt(hex.slice(offset, offset + 2), 16));
  const [r1, g1, b1] = parse(first);
  const [r2, g2, b2] = parse(second);
  const channel = (a: number, b: number) => Math.round(a * ratio + b * (1 - ratio)).toString(16).padStart(2, '0');
  return `#${channel(r1, r2)}${channel(g1, g2)}${channel(b1, b2)}`.toUpperCase();
}

export function manuscriptContrast(backgroundColor: string) {
  const normalized = normalizeHexColor(backgroundColor) ?? DEFAULT_EDITOR_BACKGROUND;
  const r = parseInt(normalized.slice(1, 3), 16) / 255;
  const g = parseInt(normalized.slice(3, 5), 16) / 255;
  const b = parseInt(normalized.slice(5, 7), 16) / 255;
  const linear = (c: number) => c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  const luminance = 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  const isDark = luminance < 0.35;
  const textColor = isDark ? '#E6E8EB' : '#222222';
  return isDark ? {
    isDark: true,
    colorScheme: 'dark' as const,
    textColor,
    mutedColor: '#9AA4B2',
    placeholderColor: '#7D8694',
    lineColor: 'rgba(255, 255, 255, 0.10)',
    buttonBg: 'rgba(255, 255, 255, 0.08)',
    buttonHover: 'rgba(255, 255, 255, 0.14)',
    buttonBorder: 'rgba(255, 255, 255, 0.14)',
    primaryBg: mixHex(textColor, normalized, 0.84),
    primaryHover: mixHex(textColor, normalized, 0.94),
    primaryFg: '#1A1D21',
    floatingBg: mixHex(textColor, normalized, 0.12),
    floatingHover: mixHex(textColor, normalized, 0.20),
    scrollThumb: 'rgba(255, 255, 255, 0.20)',
    scrollThumbHover: 'rgba(255, 255, 255, 0.34)',
  } : {
    isDark: false,
    colorScheme: 'light' as const,
    textColor,
    mutedColor: '#5C645E',
    placeholderColor: '#6E7770',
    lineColor: 'rgba(0, 0, 0, 0.06)',
    buttonBg: 'rgba(0, 0, 0, 0.045)',
    buttonHover: 'rgba(0, 0, 0, 0.085)',
    buttonBorder: 'rgba(0, 0, 0, 0.10)',
    primaryBg: mixHex(textColor, normalized, 0.82),
    primaryHover: mixHex(textColor, normalized, 0.92),
    primaryFg: '#FFFFFF',
    floatingBg: mixHex(textColor, normalized, 0.06),
    floatingHover: mixHex(textColor, normalized, 0.11),
    scrollThumb: 'rgba(0, 0, 0, 0.16)',
    scrollThumbHover: 'rgba(0, 0, 0, 0.28)',
  };
}

export function clampDirectoryWidth(width: number, deskWidth: number, reservedToolsWidth: number) {
  const maxBySpace = deskWidth > 0 ? deskWidth - reservedToolsWidth - MIN_EDITOR_WIDTH : MAX_DIRECTORY_WIDTH;
  return clamp(width, MIN_DIRECTORY_WIDTH, Math.max(MIN_DIRECTORY_WIDTH, Math.min(MAX_DIRECTORY_WIDTH, maxBySpace)));
}

export function clampToolsWidth(width: number, deskWidth: number, reservedDirectoryWidth: number) {
  const maxBySpace = deskWidth > 0 ? deskWidth - reservedDirectoryWidth - MIN_EDITOR_WIDTH : MAX_TOOLS_WIDTH;
  return clamp(width, MIN_TOOLS_WIDTH, Math.max(MIN_TOOLS_WIDTH, Math.min(MAX_TOOLS_WIDTH, maxBySpace)));
}

export function resolveSidebarWidths(options: {
  deskWidth: number;
  showDirectory: boolean;
  showTools: boolean;
  directoryWidth: number;
  toolsWidth: number;
}) {
  const { deskWidth, showDirectory, showTools, directoryWidth, toolsWidth } = options;
  if (deskWidth <= 0) {
    return {
      directoryWidth: clamp(directoryWidth, MIN_DIRECTORY_WIDTH, MAX_DIRECTORY_WIDTH),
      toolsWidth: clamp(toolsWidth, MIN_TOOLS_WIDTH, MAX_TOOLS_WIDTH),
    };
  }
  const effectiveDirectory = showDirectory
    ? clampDirectoryWidth(directoryWidth, deskWidth, showTools ? MIN_TOOLS_WIDTH : 0)
    : clamp(directoryWidth, MIN_DIRECTORY_WIDTH, MAX_DIRECTORY_WIDTH);
  const effectiveTools = showTools
    ? clampToolsWidth(toolsWidth, deskWidth, showDirectory ? effectiveDirectory : 0)
    : clamp(toolsWidth, MIN_TOOLS_WIDTH, MAX_TOOLS_WIDTH);
  return { directoryWidth: effectiveDirectory, toolsWidth: effectiveTools };
}
