import { describe, expect, it } from 'vitest';
import { buildCliInvocation, defaultCliConfig, isPermanentCliFailure, parseCliArgs } from './cliProvider';
import { defaultAdvanced, validateProvider, type AIConfig, type Provider } from './domain';

function makeCliProvider(overrides: Partial<Provider> = {}): Provider {
  return {
    id: 'cli-1',
    name: 'Claude CLI',
    protocol: 'cli',
    baseUrl: '',
    cli: defaultCliConfig('claude'),
    hasKey: false,
    models: ['sonnet'],
    enabled: true,
    maxRetries: 2,
    advanced: defaultAdvanced(),
    ...overrides,
  };
}

function makeConfig(provider: Provider, overrides: Partial<AIConfig> = {}): AIConfig {
  return {
    providerId: provider.id,
    model: 'sonnet',
    effort: 'medium',
    ...defaultAdvanced(),
    ...overrides,
  };
}

describe('cliProvider', () => {
  it('parses quoted arguments and escapes without a shell', () => {
    expect(parseCliArgs('-p --model "claude 4" --flag=\'a b\' test\\ value')).toEqual([
      '-p',
      '--model',
      'claude 4',
      '--flag=a b',
      'test value',
    ]);
  });

  it('rejects unclosed quotes', () => {
    expect(() => parseCliArgs('-p --model "sonnet')).toThrow('未闭合的引号');
  });

  it('builds stdin invocation by default with model substitution', () => {
    const provider = makeCliProvider();
    const invocation = buildCliInvocation(provider, makeConfig(provider), '系统提示', '正文内容');
    expect(invocation).toEqual({
      command: 'claude',
      args: ['--tools', '', '--print', '--model', 'sonnet', '--output-format', 'text'],
      stdin: '系统提示\n\n正文内容',
    });
  });

  it('passes prompt and system as args when placeholders are used', () => {
    const provider = makeCliProvider({
      cli: { preset: 'custom', command: 'my-ai', args: '--sys {{system}} --effort {{effort}} {{prompt}}' },
    });
    const invocation = buildCliInvocation(provider, makeConfig(provider), '系统', '用户');
    expect(invocation).toEqual({
      command: 'my-ai',
      args: ['--sys', '系统', '--effort', 'medium', '用户'],
      stdin: undefined,
    });
  });

  it('validates CLI providers without requiring API URL', () => {
    expect(() => validateProvider(makeCliProvider())).not.toThrow();
    expect(() => validateProvider(makeCliProvider({ cli: { preset: 'custom', command: '  ', args: '' } }))).toThrow('请填写 CLI 命令');
  });

  it('passes prompt inline to agy --print and migrates legacy agy args', () => {
    const agyProvider = makeCliProvider({
      name: 'Antigravity CLI',
      cli: defaultCliConfig('agy'),
    });
    expect(buildCliInvocation(agyProvider, makeConfig(agyProvider), '系统', '用户')).toEqual({
      command: 'agy',
      args: ['--model', 'sonnet', '--output-format', 'text', '--print=系统\n\n用户'],
      stdin: undefined,
    });

    const legacyAgy = makeCliProvider({
      name: 'Antigravity CLI',
      cli: { preset: 'agy', command: 'agy', args: '--print --model {{model}} --output-format text' },
    });
    expect(buildCliInvocation(legacyAgy, makeConfig(legacyAgy), '系统', '用户')).toEqual({
      command: 'agy',
      args: ['--model', 'sonnet', '--output-format', 'text', '--print=系统\n\n用户'],
      stdin: undefined,
    });
  });

  it('classifies permanent CLI errors without retrying auth or quota failures', () => {
    expect(isPermanentCliFailure('API Error: Unauthorized / 未登录')).toBe(true);
    expect(isPermanentCliFailure('insufficient_quota: credit balance is too low')).toBe(true);
    expect(isPermanentCliFailure('未找到命令：claude')).toBe(true);
    expect(isPermanentCliFailure('ECONNRESET: upstream timeout')).toBe(false);
  });
});
