/**
 * The `custom` adapter: how a profile's command template becomes a process, what it refuses,
 * and how it reads a command that prints plain text.
 */
import { chmodSync, writeFileSync } from 'node:fs';
import { delimiter, join } from 'node:path';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { AgentRequest } from '../../../library/conductor/adapter.js';
import {
  commandWords,
  customAdapter,
  customParser,
  fillTemplate,
  findProgram,
  templateProblem,
} from '../../../library/conductor/adapters/custom.js';
import { builtInAdapters } from '../../../library/conductor/adapters/index.js';
import { redact } from '../../../library/conductor/redact.js';
import { tempDir } from '../../helpers/tmp.js';

const scratch = join('/', 'clara-home', 'runs', '01J0000000000000000000000A');
const INSTRUCTIONS = '# Working agreement\n\n1. Claim before you start.\n';
const PROMPT = 'Work on CLA-12.';
const TEXT = `${INSTRUCTIONS}\n\n---\n\n${PROMPT}`;

function request(command: string | undefined, change: Partial<AgentRequest> = {}): AgentRequest {
  return {
    run: '01J0000000000000000000000A',
    ticket: 'CLA-12',
    cwd: join('/', 'clara-home', 'worktrees', 'app', 'CLA-12'),
    scratch,
    prompt: PROMPT,
    instructions: INSTRUCTIONS,
    model: null,
    permissions: 'guarded',
    commands: ['npm test'],
    bridge: true,
    limits: { maxTurns: 60, maxBudgetUsd: 5 },
    mcp: { command: 'node', args: ['cli.js', 'mcp'], env: {} },
    session: 'unused',
    env: { CLARA_ACTOR: 'agent:aider', CLARA_RUN: '01J0000000000000000000000A' },
    ...(command !== undefined && { command }),
    ...change,
  };
}

const parse = (lines: string[], exit: number | null, stderr = '') => {
  const read = customParser({ cwd: '/', mask: (text) => redact(text) });
  const events = lines.flatMap((line) => read(line));
  return [...events, ...(read.end?.(exit, stderr) ?? [])];
};

describe('splitting a command template into words', () => {
  it('parts words on spaces and keeps quoted text whole, without expanding anything', () => {
    expect(commandWords('aider  --yes --message {prompt}')).toEqual([
      'aider',
      '--yes',
      '--message',
      '{prompt}',
    ]);
    expect(commandWords(`run --title 'two words' --say "a \\"b\\" \\\\ c" one\\ word`)).toEqual([
      'run',
      '--title',
      'two words',
      '--say',
      'a "b" \\ c',
      'one word',
    ]);
    // A shell would expand these; here they are only text.
    expect(commandWords('echo $HOME `id` $(id) ; rm -rf / && x | y')).toEqual([
      'echo',
      '$HOME',
      '`id`',
      '$(id)',
      ';',
      'rm',
      '-rf',
      '/',
      '&&',
      'x',
      '|',
      'y',
    ]);
    expect(commandWords(`agent '' ""`)).toEqual(['agent', '', '']);
  });

  it('refuses a template it cannot read', () => {
    expect(() => commandWords('')).toThrow('empty');
    expect(() => commandWords('   ')).toThrow('empty');
    expect(() => commandWords(`aider 'open`)).toThrow("' that is never closed");
    expect(() => commandWords('aider "open')).toThrow('" that is never closed');
    expect(() => commandWords('aider \\')).toThrow('lone');
  });

  it('gives back any list of words it was given, quoted', () => {
    const quote = (word: string) => `'${word.replaceAll("'", `'\\''`)}'`;
    fc.assert(
      fc.property(fc.array(fc.string(), { minLength: 1, maxLength: 6 }), (words) => {
        expect(commandWords(words.map(quote).join(' '))).toEqual(words);
      }),
    );
  });
});

describe('a template’s problems', () => {
  it('needs a command, made of placeholders Clara fills, starting with a program', () => {
    expect(templateProblem(undefined)).toContain('needs a `command`');
    expect(templateProblem('aider --message {prompt} {ticket} {model} {prompt_file}')).toBe(
      undefined,
    );
    expect(templateProblem('aider --message {promt}')).toBe(
      'The command uses {promt}, which Clara does not fill. It fills {prompt}, {prompt_file}, {ticket}, {model}.',
    );
    expect(templateProblem('{prompt} --yes')).toContain('must start with the program');
    expect(templateProblem(`aider 'open`)).toContain('never closed');
  });
});

describe('filling a template', () => {
  const values = { prompt: 'P', prompt_file: '/s/prompt.md', ticket: 'CLA-12', model: null };

  it('fills each placeholder inside its own word', () => {
    expect(
      fillTemplate(commandWords('a --m={model} --t {ticket}-x {prompt}'), {
        ...values,
        model: 'sonnet',
      }),
    ).toEqual(['a', '--m=sonnet', '--t', 'CLA-12-x', 'P']);
  });

  it('leaves out a lone {model}, and its option, when the run has no model', () => {
    expect(fillTemplate(commandWords('a --model {model} {prompt}'), values)).toEqual(['a', 'P']);
    expect(fillTemplate(commandWords('a {model} {prompt}'), values)).toEqual(['a', 'P']);
    // Never the program itself, even when it looks like an option.
    expect(fillTemplate(commandWords('-a {model}'), values)).toEqual(['-a']);
  });

  it('keeps hostile text in one word, whatever it holds', () => {
    fc.assert(
      fc.property(fc.string(), (hostile) => {
        const filled = fillTemplate(commandWords('agent --message {prompt}'), {
          ...values,
          prompt: hostile,
        });
        expect(filled).toEqual(['agent', '--message', hostile]);
      }),
    );
  });
});

describe('the command it starts', () => {
  const adapter = customAdapter();

  it('gives the run’s rules and the message as one argument, with nothing on stdin', () => {
    const spec = adapter.start(request('aider --yes --message {prompt}'));
    expect(spec).toEqual({
      command: 'aider',
      args: ['--yes', '--message', TEXT],
      cwd: join('/', 'clara-home', 'worktrees', 'app', 'CLA-12'),
      env: { CLARA_ACTOR: 'agent:aider', CLARA_RUN: '01J0000000000000000000000A' },
      stdin: '',
      files: [],
    });
    // The text starts with the agreement, so no agent reads it as an option.
    expect(TEXT.startsWith('-')).toBe(false);
  });

  it('writes the text to a file in the run’s scratch folder for {prompt_file}', () => {
    const spec = adapter.start(
      request('agent --model {model} --file {prompt_file}', { model: 'm1' }),
    );
    const file = join(scratch, 'prompt.md');
    expect(spec.args).toEqual(['--model', 'm1', '--file', file]);
    expect(spec.files).toEqual([{ path: file, content: TEXT }]);
    expect(spec.stdin).toBe('');
  });

  it('pipes the text to a command with no prompt placeholder', () => {
    const spec = adapter.start(request('agent --stdin'));
    expect(spec.args).toEqual(['--stdin']);
    expect(spec.stdin).toBe(TEXT);
  });

  it('refuses to start without a usable command, or as a read-only reviewer', () => {
    expect(() => adapter.start(request(undefined))).toThrow('needs a `command`');
    expect(() => adapter.start(request('aider {nope}'))).toThrow('{nope}');
    expect(() => adapter.start(request('aider {prompt}', { permissions: 'read-only' }))).toThrow(
      'read-only',
    );
    expect(() => adapter.resume(request('aider {prompt}'), 'session')).toThrow('cannot resume');
    expect(adapter.problem?.({ command: 'aider {prompt}' })).toBe(undefined);
    expect(adapter.problem?.({})).toContain('needs a `command`');
  });

  it('says plainly what Clara can and cannot do with it', () => {
    expect(adapter.capabilities).toEqual({
      resume: false,
      stream: true,
      usage: false,
      mcp: false,
      approvalBridge: false,
      structuredOutput: false,
      permissions: false,
    });
    expect(builtInAdapters().map((each) => each.id)).toContain('custom');
  });
});

describe('finding the program', () => {
  it('finds a program on PATH or at a path, and only one that can run', async () => {
    const dir = tempDir('clara-custom-');
    // Windows starts only a file with one of PATHEXT's extensions, such as npm's `.cmd` scripts.
    const windows = process.platform === 'win32';
    const program = join(dir, windows ? 'my-agent.cmd' : 'my-agent');
    writeFileSync(program, windows ? '@exit /b 0\r\n' : '#!/bin/sh\nexit 0\n');
    chmodSync(program, 0o755);
    const env = { PATH: `${join(dir, 'nowhere')}${delimiter}${dir}` };
    expect(findProgram('my-agent', env)).toBe(true);
    expect(findProgram(program, {})).toBe(true);
    expect(findProgram('my-agent', { PATH: '/nowhere' })).toBe(false);
    expect(findProgram('my-agent', {})).toBe(false);
    expect(findProgram(join(dir, 'missing'), env)).toBe(false);
    // A folder is not a program.
    expect(findProgram(dir, env)).toBe(false);
    if (process.platform !== 'win32') {
      chmodSync(program, 0o644);
      expect(findProgram('my-agent', env)).toBe(false);
      chmodSync(program, 0o755);
    }

    const adapter = customAdapter();
    expect(await adapter.detect(env, { command: 'my-agent {prompt}' })).toEqual({
      installed: true,
    });
    expect(await adapter.detect(env, { command: 'other {prompt}' })).toEqual({ installed: false });
    expect(await adapter.detect(env, { command: `my-agent 'open` })).toEqual({ installed: false });
    expect(await adapter.detect(env)).toEqual({ installed: false });
  });
});

describe('reading what it prints', () => {
  it('shows each line as text, without terminal escapes or secrets', () => {
    const token = `ghp_${'a1B2'.repeat(9)}`;
    expect(
      parse(
        [
          '\u001b[1;32mEditing\u001b[0m src/money.js\r',
          '',
          '   ',
          '\u001b]0;title\u0007Tests pass',
          `token ${token}`,
        ],
        0,
      ),
    ).toEqual([
      { type: 'text', text: 'Editing src/money.js' },
      { type: 'text', text: 'Tests pass' },
      { type: 'text', text: expect.not.stringContaining(token) },
      { type: 'result', ok: true, text: '' },
    ]);
  });

  it('cuts a very long line', () => {
    const [event] = parse(['x'.repeat(5000)], 0);
    expect(event).toEqual({ type: 'text', text: `${'x'.repeat(1999)}…` });
  });

  it('reads a nonzero exit as a failure that keeps the last lines', () => {
    expect(parse(['Working', 'Who gets the extra cent?'], 2).at(-1)).toEqual({
      type: 'result',
      ok: false,
      stop: 'error',
      text: 'Exit code 2. Its last lines: Working\nWho gets the extra cent?',
    });
    expect(parse([], null).at(-1)).toEqual({
      type: 'result',
      ok: false,
      stop: 'error',
      text: 'Exit code none.',
    });
    expect(parse(['Working'], 1, `${'x'.repeat(400)}\u001b[31mTypeError: no\n`).at(-1)).toEqual({
      type: 'result',
      ok: false,
      stop: 'error',
      text: `Exit code 1. Its errors: ${'x'.repeat(286)} TypeError: no Its last lines: Working`,
    });
  });

  it('keeps only the end of a long output for the reason', () => {
    const lines = Array.from({ length: 400 }, (_, n) => `line ${n}`);
    const last = parse(lines, 1).at(-1) as { text: string };
    expect(last.text).toContain('line 399');
    expect(last.text).not.toContain('line 1\n');
    expect(last.text.length).toBeLessThan(1600);
  });
});
