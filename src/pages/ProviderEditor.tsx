import { useEffect, useRef, useState } from 'react';
import { Alert, Group, ScrollArea, SimpleGrid, Stack, Text } from '@mantine/core';
import { Badge, Button, Checkbox, EmptyState, Field, Modal, OptionTabs, Select, TextInput, type ModalVisibilityProps } from '../components';
import { type Provider, validateProvider } from '../domain';
import { getModels } from '../ai';
import { cliPresetOptions, defaultCliConfig, parseCliArgs, type CliPreset } from '../cliProvider';
import { checkCliCommand, getCliModels } from '../platform';
import { Check, Plus, RefreshCw } from '../icons';
import { ProviderKeyInput } from './ProviderKeyInput';

export const apiProtocols = [
  { value: 'chat', label: 'OpenAI 兼容' },
  { value: 'responses', label: 'OpenAI Responses' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'gemini', label: 'Gemini' },
];
export const protocols = [
  ...apiProtocols,
  { value: 'cli', label: 'CLI 命令' },
];

export function ProviderEditor({ initial, onSave, onClose, ...visibility }: { initial: Provider; onSave: (provider: Provider, apiKey?: string) => Promise<void>; onClose: () => void } & ModalVisibilityProps) {
  const [provider, setProvider] = useState(() => structuredClone(initial));
  const [available, setAvailable] = useState(initial.models);
  const [editedKey, setEditedKey] = useState<string>();
  const apiKey = editedKey?.trim();
  const [fetching, setFetching] = useState(false), [saving, setSaving] = useState(false), [checkingCli, setCheckingCli] = useState(false);
  const [cliStatus, setCliStatus] = useState<{ ok: boolean; text: string }>();
  const [error, setError] = useState(''), [query, setQuery] = useState(''), [manualModel, setManualModel] = useState('');
  const lastApiProtocol = useRef<Exclude<Provider['protocol'], 'cli'>>(initial.protocol === 'cli' ? 'chat' : initial.protocol);
  const request = useRef<AbortController | null>(null);
  const isCli = provider.protocol === 'cli';
  const cli = provider.cli ?? defaultCliConfig('claude');
  const cliLoadSeq = useRef(0);
  const cancel = () => { request.current?.abort(); request.current = null; cliLoadSeq.current += 1; setFetching(false); };
  useEffect(() => () => { request.current?.abort(); cliLoadSeq.current += 1; }, []);
  useEffect(() => { if (visibility.opened === false) { cancel(); setEditedKey(undefined); setCliStatus(undefined); } }, [visibility.opened]);
  const loadCliModels = async (preset: CliPreset, command: string) => {
    if (preset === 'custom') return;
    const seq = ++cliLoadSeq.current;
    setFetching(true); setError('');
    try {
      const models = await getCliModels(preset, command.trim());
      if (cliLoadSeq.current !== seq) return;
      setAvailable(items => [...new Set([...models, ...items])]);
      setQuery('');
      if (!models.length) setError('未检测到可用模型');
    } catch (e) {
      if (cliLoadSeq.current === seq) setError(e instanceof Error ? e.message : String(e));
    } finally {
      if (cliLoadSeq.current === seq) setFetching(false);
    }
  };
  useEffect(() => {
    if (visibility.opened !== false && isCli && cli.preset !== 'custom') {
      void loadCliModels(cli.preset, cli.command);
    }
    // Load real models when entering a CLI tool preset; manual refresh remains available.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visibility.opened, isCli, cli.preset]);
  const resetModelOptions = () => {
    cancel();
    setAvailable(provider.models);
    setQuery('');
    setError('');
  };
  const changeProtocol = (value: string) => {
    const nextProtocol = value as Provider['protocol'];
    resetModelOptions();
    setCliStatus(undefined);
    if (nextProtocol === 'cli') {
      const nextCli = provider.cli ?? defaultCliConfig('claude');
      setAvailable(initial.protocol === 'cli' ? initial.models : []);
      setProvider(p => ({ ...p, protocol: nextProtocol, cli: nextCli }));
    } else {
      lastApiProtocol.current = nextProtocol;
      setProvider(p => ({ ...p, protocol: nextProtocol }));
    }
  };
  const changeMode = (mode: string) => {
    if (mode === 'cli') {
      if (!isCli) changeProtocol('cli');
    } else if (isCli) {
      changeProtocol(lastApiProtocol.current);
    }
  };
  const changeCliPreset = (value: string) => {
    const preset = value as CliPreset;
    const nextCli = defaultCliConfig(preset);
    cancel();
    setCliStatus(undefined);
    setError('');
    setAvailable([]);
    setProvider(p => ({ ...p, cli: nextCli, models: [] }));
  };
  const verifyCli = async () => {
    const command = cli.command.trim();
    if (!command || checkingCli) return;
    setCheckingCli(true);
    setCliStatus(undefined);
    try {
      const result = await checkCliCommand(command);
      setCliStatus({ ok: true, text: `已找到${result.version ? `（v${result.version}）` : ''}：${result.path}` });
    } catch (e) {
      setCliStatus({ ok: false, text: e instanceof Error ? e.message : String(e) });
    } finally {
      setCheckingCli(false);
    }
  };
  const fetchModels = async () => {
    if (fetching) { cancel(); return; }
    if (isCli) {
      await loadCliModels(cli.preset, cli.command);
      return;
    }
    const active = new AbortController(); request.current = active;
    setFetching(true); setError('');
    try {
      const models = await getModels(provider, active.signal, apiKey);
      if (!active.signal.aborted) { setAvailable(models); setQuery(''); }
    } catch (e) { if (!active.signal.aborted) setError(e instanceof Error ? e.message : String(e)); }
    finally { if (request.current === active) { request.current = null; setFetching(false); } }
  };
  const save = async () => {
    if (saving) return;
    setError('');
    try {
      const value: Provider = {
        ...provider,
        name: provider.name.trim(),
        baseUrl: isCli ? '' : provider.baseUrl.trim(),
        cli: isCli ? { ...cli, command: cli.command.trim() } : provider.cli,
        models: [...new Set(provider.models.map(m => m.trim()).filter(Boolean))],
        hasKey: isCli ? provider.hasKey : apiKey === undefined ? provider.hasKey : !!apiKey,
      };
      if (isCli) parseCliArgs(value.cli?.args ?? '');
      validateProvider(value);
      cancel();
      setSaving(true);
      await onSave(value, isCli ? undefined : apiKey);
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setSaving(false); }
  };
  const toggleModel = (model: string, checked: boolean) => setProvider(p => ({ ...p, models: checked ? [...new Set([...p.models, model])] : p.models.filter(m => m !== model) }));
  const addModel = () => {
    const model = manualModel.trim();
    if (!model) return;
    setAvailable(items => [...new Set([...items, model])]); toggleModel(model, true); setManualModel(''); setQuery('');
  };
  const models = [...new Set([...available, ...provider.models])].filter(model => model.toLowerCase().includes(query.toLowerCase()));
  return <Modal title="AI 供应商" wide onClose={() => { if (!saving) { cancel(); onClose(); } }} {...visibility} footer={<><Button disabled={saving} onClick={() => { cancel(); onClose(); }}>取消</Button><Button primary disabled={saving} onClick={() => void save()}>{saving ? '保存中…' : '保存'}</Button></>}>
    <Stack gap="lg">
      <OptionTabs label="调用方式" value={isCli ? 'cli' : 'api'} onChange={changeMode} options={[{ value: 'api', label: 'API 接口' }, { value: 'cli', label: 'CLI 命令' }]} />
      {isCli ? (
        <Stack gap="md">
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <Field label="名称"><TextInput data-autofocus disabled={saving} value={provider.name} onChange={e => setProvider({ ...provider, name: e.target.value })} placeholder="供应商名称" /></Field>
            <Select label="CLI 工具" disabled={saving} value={cli.preset} onChange={changeCliPreset} options={cliPresetOptions} />
          </SimpleGrid>
          <Group align="flex-end" wrap="nowrap">
            <Field label="命令" className="item-main"><TextInput disabled={saving} value={cli.command} onChange={e => { setCliStatus(undefined); setProvider({ ...provider, cli: { ...cli, command: e.currentTarget.value } }); }} placeholder="claude" /></Field>
            <Button icon={Check} disabled={saving || checkingCli || !cli.command.trim()} onClick={() => void verifyCli()}>{checkingCli ? '检测中…' : '检测命令'}</Button>
          </Group>
          {cliStatus && <Text size="xs" c={cliStatus.ok ? 'teal.7' : 'red.7'} role="status" style={{ overflowWrap: 'anywhere' }}>{cliStatus.text}</Text>}
        </Stack>
      ) : (
        <>
          <SimpleGrid cols={{ base: 1, sm: 2 }} spacing="md">
            <Field label="名称"><TextInput data-autofocus disabled={saving} value={provider.name} onChange={e => setProvider({ ...provider, name: e.target.value })} placeholder="供应商名称" /></Field>
            <Select label="协议" disabled={saving} value={provider.protocol} onChange={changeProtocol} options={apiProtocols} />
          </SimpleGrid>
          <Field label="API 地址"><TextInput type="url" disabled={saving} value={provider.baseUrl} onChange={e => { resetModelOptions(); setProvider({ ...provider, baseUrl: e.currentTarget.value }); }} placeholder={provider.protocol === 'gemini' ? 'https://generativelanguage.googleapis.com/v1beta' : provider.protocol === 'anthropic' ? 'https://api.anthropic.com/v1' : 'https://api.openai.com/v1'} /></Field>
          <ProviderKeyInput provider={initial} opened={visibility.opened} disabled={saving} editedKey={editedKey} onChange={key => { resetModelOptions(); setEditedKey(key); }} />
        </>
      )}
      <Stack gap="sm">
        <Group justify="space-between"><Group gap="xs"><Text fw={500}>可用模型</Text><Badge>已选 {provider.models.length}</Badge></Group>{(!isCli || cli.preset !== 'custom') && <Button icon={RefreshCw} disabled={saving || (!isCli && !provider.baseUrl.trim())} onClick={() => void fetchModels()}>{fetching ? '停止获取' : '获取模型'}</Button>}</Group>
        <TextInput aria-label="搜索模型" placeholder="搜索模型" value={query} onChange={e => setQuery(e.target.value)} />
        <ScrollArea.Autosize mah={200} type="auto" offsetScrollbars><Stack gap="sm" py={4}>
          {models.map(model => <Checkbox key={model} label={model} checked={provider.models.includes(model)} disabled={saving} onChange={e => toggleModel(model, e.currentTarget.checked)} styles={{ label: { overflowWrap: 'anywhere' }, body: { alignItems: 'flex-start' } }} />)}
          {!models.length && <EmptyState minHeight={80}>{fetching ? '正在获取模型…' : query ? '暂无匹配模型' : '暂无模型'}</EmptyState>}
        </Stack></ScrollArea.Autosize>
        {!isCli && <Group align="flex-end" wrap="nowrap"><Field label="模型 ID" className="item-main"><TextInput placeholder="手动添加模型" value={manualModel} disabled={saving} onChange={e => setManualModel(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); addModel(); } }} /></Field><Button icon={Plus} disabled={saving || !manualModel.trim()} onClick={addModel}>添加</Button></Group>}
      </Stack>
      {error && <Alert color="red" role="alert">{error}</Alert>}
    </Stack>
  </Modal>;
}
