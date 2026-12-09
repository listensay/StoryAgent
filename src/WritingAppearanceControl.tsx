import { ColorPicker, ColorSwatch, Group, Popover, Slider, Stack, Text, Tooltip } from '@mantine/core';
import { useEffect, useState } from 'react';
import { Button, IconButton, TextInput, UnstyledButton } from './components';
import { Check, Minus, Plus, TextFont } from './icons';
import {
  DEFAULT_EDITOR_BACKGROUND,
  DEFAULT_EDITOR_FONT_SIZE,
  EDITOR_BACKGROUND_PRESETS,
  MAX_EDITOR_FONT_SIZE,
  MIN_EDITOR_FONT_SIZE,
  manuscriptContrast,
  normalizeHexColor,
} from './writingPreferences';

export function WritingAppearanceControl({
  fontSize,
  backgroundColor,
  onFontSizePreview,
  onFontSizeCommit,
  onBackgroundPreview,
  onBackgroundCommit,
  onReset,
}: {
  fontSize: number;
  backgroundColor: string;
  onFontSizePreview: (size: number) => void;
  onFontSizeCommit: (size: number) => void;
  onBackgroundPreview: (color: string) => void;
  onBackgroundCommit: (color: string) => void;
  onReset: () => void;
}) {
  const [opened, setOpened] = useState(false);
  const [customPickerOpen, setCustomPickerOpen] = useState(false);
  const normalizedBg = normalizeHexColor(backgroundColor) ?? DEFAULT_EDITOR_BACKGROUND;
  const [hexValue, setHexValue] = useState(normalizedBg);
  useEffect(() => { setHexValue(normalizedBg); }, [normalizedBg]);

  const isDefault = fontSize === DEFAULT_EDITOR_FONT_SIZE && normalizedBg === DEFAULT_EDITOR_BACKGROUND;

  return (
    <Popover opened={opened} onChange={setOpened} position="bottom-end" withinPortal shadow="md" width={300}>
      <Popover.Target>
        <Button icon={TextFont} aria-expanded={opened} onClick={() => setOpened(value => !value)}>外观</Button>
      </Popover.Target>
      <Popover.Dropdown p="md" aria-label="编辑外观设置">
        <Stack gap="md">
          <Stack gap={6}>
            <Group justify="space-between">
              <Text size="sm" fw={600}>字体大小</Text>
              <Text size="sm" c="dimmed">{fontSize} px</Text>
            </Group>
            <Group gap="xs" wrap="nowrap">
              <IconButton
                icon={Minus}
                label="减小字号"
                disabled={fontSize <= MIN_EDITOR_FONT_SIZE}
                onClick={() => onFontSizeCommit(Math.max(MIN_EDITOR_FONT_SIZE, fontSize - 1))}
              />
              <Slider
                style={{ flex: 1 }}
                aria-label="字体大小"
                min={MIN_EDITOR_FONT_SIZE}
                max={MAX_EDITOR_FONT_SIZE}
                step={1}
                label={null}
                value={fontSize}
                onChange={onFontSizePreview}
                onChangeEnd={onFontSizeCommit}
              />
              <IconButton
                icon={Plus}
                label="增大字号"
                disabled={fontSize >= MAX_EDITOR_FONT_SIZE}
                onClick={() => onFontSizeCommit(Math.min(MAX_EDITOR_FONT_SIZE, fontSize + 1))}
              />
            </Group>
          </Stack>
          <Stack gap="xs">
            <Group justify="space-between">
              <Text size="sm" fw={600}>背景颜色</Text>
              <UnstyledButton
                disabled={isDefault}
                onClick={onReset}
                style={{
                  fontSize: 12,
                  color: 'var(--mantine-color-story-7)',
                  opacity: isDefault ? 0.45 : 1,
                  cursor: isDefault ? 'default' : 'pointer',
                }}
              >
                恢复默认
              </UnstyledButton>
            </Group>
            <Group gap="xs">
              {EDITOR_BACKGROUND_PRESETS.map(preset => {
                const active = normalizedBg === preset.value;
                const contrast = manuscriptContrast(preset.value);
                return (
                  <Tooltip key={preset.value} label={preset.label}>
                    <ColorSwatch
                      component="button"
                      type="button"
                      color={preset.value}
                      size={30}
                      aria-label={preset.label}
                      aria-pressed={active}
                      onClick={() => {
                        setHexValue(preset.value);
                        onBackgroundCommit(preset.value);
                      }}
                      style={{
                        cursor: 'pointer',
                        border: active ? '2px solid var(--mantine-color-story-6)' : '1px solid rgba(0, 0, 0, 0.18)',
                        color: contrast.textColor,
                      }}
                    >
                      {active && <Check size={16} />}
                    </ColorSwatch>
                  </Tooltip>
                );
              })}
            </Group>
            <Group gap="xs" wrap="nowrap">
              <TextInput
                aria-label="自定义背景颜色"
                placeholder={DEFAULT_EDITOR_BACKGROUND}
                value={hexValue}
                maxLength={7}
                style={{ flex: 1 }}
                leftSection={<ColorSwatch color={normalizedBg} size={18} style={{ border: '1px solid rgba(0, 0, 0, 0.16)' }} />}
                onChange={event => {
                  const next = event.currentTarget.value;
                  setHexValue(next);
                  const parsed = normalizeHexColor(next);
                  if (parsed) onBackgroundCommit(parsed);
                }}
                onBlur={() => setHexValue(normalizedBg)}
              />
              <Button aria-expanded={customPickerOpen} onClick={() => setCustomPickerOpen(value => !value)}>
                {customPickerOpen ? '收起' : '调色'}
              </Button>
            </Group>
            {customPickerOpen && (
              <ColorPicker
                format="hex"
                fullWidth
                saturationLabel="饱和度与明度"
                hueLabel="色相"
                value={normalizedBg}
                onChange={color => {
                  const parsed = normalizeHexColor(color);
                  if (parsed) {
                    setHexValue(parsed);
                    onBackgroundPreview(parsed);
                  }
                }}
                onChangeEnd={color => {
                  const parsed = normalizeHexColor(color);
                  if (parsed) {
                    setHexValue(parsed);
                    onBackgroundCommit(parsed);
                  }
                }}
              />
            )}
          </Stack>
        </Stack>
      </Popover.Dropdown>
    </Popover>
  );
}
