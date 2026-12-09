import { useEffect, useState } from 'react';
import { PasswordInput } from '@mantine/core';
import type { Provider } from '../domain';
import { Eye, EyeOff } from '../icons';
import { readCredential } from '../platform';

function VisibilityIcon({ reveal }: { reveal: boolean }) {
  return reveal ? <EyeOff size={18} /> : <Eye size={18} />;
}

type ProviderKeyInputProps = {
  provider: Pick<Provider, 'id' | 'hasKey'>;
  editedKey?: string;
  onChange: (key: string) => void;
  disabled: boolean;
  opened?: boolean;
};

export function ProviderKeyInput({ provider: { id, hasKey }, editedKey, onChange, disabled, opened = true }: ProviderKeyInputProps) {
  const [savedKey, setSavedKey] = useState<string>();
  const [readFailed, setReadFailed] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(false);
    setSavedKey(undefined);
    setReadFailed(false);
    if (!opened || !hasKey) return;
    let active = true;
    readCredential(id).then(
      key => { if (active) setSavedKey(key ?? ''); },
      () => { if (active) setReadFailed(true); },
    );
    return () => { active = false; };
  }, [opened, id, hasKey]);

  const loading = opened && hasKey && savedKey === undefined && !readFailed;
  return <PasswordInput
    label="API 密钥"
    value={editedKey ?? savedKey ?? ''}
    onChange={event => onChange(event.currentTarget.value)}
    autoComplete="new-password" autoCapitalize="none" spellCheck={false}
    disabled={disabled || loading} loading={loading}
    error={readFailed && editedKey === undefined ? '读取密钥失败' : undefined}
    visible={opened && visible} onVisibilityChange={setVisible}
    visibilityToggleFocusable visibilityToggleIcon={VisibilityIcon}
    visibilityToggleButtonProps={{ 'aria-label': visible ? '隐藏密钥' : '显示密钥' }}
  />;
}
