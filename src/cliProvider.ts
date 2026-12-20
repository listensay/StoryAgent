import type { AIConfig, CliConfig, Provider } from './domain';

export type CliPreset = CliConfig['preset'];

export const cliPresets: Record<CliPreset, { label: string; command: string; args: string }> = {
  claude: {
    label: 'Claude Code',
    command: 'claude',
    args: '--tools "" --print --model {{model}} --output-format text',
  },
  codex: {
    label: 'Codex CLI',
    command: 'codex',
    args: 'exec -m {{model}} -',
  },
  gemini: {
    label: 'Gemini CLI',
    command: 'gemini',
    args: '-m {{model}}',
  },
  agy: {
    label: 'Antigravity CLI',
    command: 'agy',
    args: '--model {{model}} --output-format text --print={{prompt}}',
  },
  custom: {
    label: '自定义命令',
    command: '',
    args: '',
  },
};

export const cliPresetOptions = (Object.entries(cliPresets) as [CliPreset, (typeof cliPresets)[CliPreset]][]).map(
  ([value, preset]) => ({ value, label: preset.label }),
);

export function defaultCliConfig(preset: CliPreset = 'claude'): CliConfig {
  const item = cliPresets[preset];
  return { preset, command: item.command, args: item.args };
}

export function parseCliArgs(template: string): string[] {
  const args: string[] = [];
  let current = '';
  let quote: '"' | "'" | null = null;
  let hasToken = false;

  for (let i = 0; i < template.length; i++) {
    const ch = template[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else if (ch === '\\' && quote === '"' && i + 1 < template.length) {
        current += template[++i];
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      hasToken = true;
      continue;
    }
    if (ch === '\\' && i + 1 < template.length) {
      current += template[++i];
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        args.push(current);
        current = '';
        hasToken = false;
      }
      continue;
    }
    current += ch;
    hasToken = true;
  }

  if (quote) throw new Error('命令参数存在未闭合的引号');
  if (hasToken) args.push(current);
  return args;
}

export function buildCliInvocation(
  provider: Provider,
  config: AIConfig,
  system: string,
  user: string,
): { command: string; args: string[]; stdin?: string } {
  const cli = provider.cli;
  const command = cli?.command.trim() ?? '';
  if (!command) throw new Error('请填写 CLI 命令');
  if (command.includes('\0')) throw new Error('CLI 命令包含无效字符');

  const rawArgs = parseCliArgs(cli?.args ?? '');
  const usesPrompt = rawArgs.some(arg => arg.includes('{{prompt}}'));
  const usesSystem = rawArgs.some(arg => arg.includes('{{system}}'));
  const combinedPrompt = [system.trim(), user.trim()].filter(Boolean).join('\n\n');
  const promptForTemplate = usesSystem ? user : combinedPrompt;

  const replacements: Record<string, string> = {
    model: config.model,
    effort: config.effort,
    system,
    prompt: promptForTemplate,
  };
  const args = rawArgs.map(arg =>
    arg.replace(/\{\{(model|effort|system|prompt)\}\}/g, (_, key: string) => replacements[key] ?? ''),
  );

  const isAgy = cli?.preset === 'agy' || /(?:^|[/\\])agy(?:\.exe)?$/i.test(command);
  if (isAgy && !usesPrompt) {
    const flagIndex = args.findIndex(arg => arg === '--print' || arg === '-p' || arg === '--prompt');
    if (flagIndex !== -1) {
      const flag = args.splice(flagIndex, 1)[0];
      args.push(`${flag}=${promptForTemplate}`);
      if (args.some(arg => arg.includes('\0'))) throw new Error('命令参数包含无效字符');
      return { command, args, stdin: undefined };
    }
  }

  if (args.some(arg => arg.includes('\0'))) throw new Error('命令参数包含无效字符');

  const stdin = usesPrompt ? undefined : usesSystem ? user : combinedPrompt;
  return { command, args, stdin };
}

export function isPermanentCliFailure(message: string): boolean {
  const text = message.trim().toLowerCase();
  const cues = [
    'unauthorized',
    'forbidden',
    'authentication',
    'invalid_api_key',
    'invalid api key',
    'permission denied',
    'insufficient_quota',
    'quota exceeded',
    'over_quota',
    'out of credits',
    'usage limit',
    'billing',
    'credit balance',
    'context_length_exceeded',
    'context window',
    '未登录',
    '额度不足',
    '额度已用完',
    '配额不足',
    '权限不足',
    '认证失败',
    '未找到命令',
    '未找到可执行命令',
    '无法启动命令',
    '请填写 cli 命令',
    '命令参数存在未闭合的引号',
    '命令参数包含无效字符',
  ];
  return cues.some(cue => text.includes(cue));
}
