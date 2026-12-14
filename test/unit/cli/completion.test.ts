import { spawnSync } from 'node:child_process';
import { accessSync, constants, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { Flag } from '../../../cli/args.js';
import { COMMANDS, type CommandSpec } from '../../../cli/commands.js';
import { completeWords, completionScript, SHELLS, type Shell } from '../../../cli/completion.js';
import type * as FlagsModule from '../../../cli/flags.js';
import { fc } from '../../helpers/property.js';
import { tempDir } from '../../helpers/tmp.js';

/** The global flags offered when a word starts with a dash: only the long forms. */
const GLOBALS = ['--json', '--as', '--quiet', '--no-color', '--color', '--help'];
const STATUSES = ['backlog', 'todo', 'in_progress', 'blocked', 'in_review', 'done'];
const TICKETS = ['GEN-1', 'GEN-2', 'GEN-3', 'GEN-10', 'GEN-21'];

/** A board folder holding ticket files, and some files that are not tickets. */
function boardWithTickets(): string {
  const board = join(tempDir('clara-complete-'), '.clara');
  const tickets = join(board, 'tickets');
  mkdirSync(tickets, { recursive: true });
  for (const name of ['GEN-10', 'GEN-2', 'GEN-21', 'GEN-1', 'GEN-3']) {
    writeFileSync(join(tickets, `${name}.md`), '---\n---\n');
  }
  for (const name of ['README.md', 'gen-4.md', 'GEN-5.txt', 'GEN-.md', '.GEN-6.md', 'GEN-7.md~']) {
    writeFileSync(join(tickets, name), '');
  }
  return board;
}

describe('completeWords at the top level', () => {
  it('offers every first word of a command, its aliases and help, sorted', () => {
    const words = completeWords(['']);
    expect(words).toEqual([...words].sort());
    expect(new Set(words).size).toBe(words.length);
    for (const word of ['add', 'help', 'ls', 'sprint', 'release', 'view', 'request-changes']) {
      expect(words).toContain(word);
    }
    expect(words.some((word) => word.includes(' '))).toBe(false);
    const firsts = new Set(COMMANDS.map((command) => command.name.split(' ')[0]));
    for (const first of firsts) expect(words).toContain(first);
    expect(completeWords([])).toEqual(words);
  });

  it('offers only the words that start with what was typed', () => {
    expect(completeWords(['a'])).toEqual([
      'add',
      'agents',
      'allow',
      'answer',
      'approve',
      'archive',
      'ask',
      'assign',
      'attach',
    ]);
    expect(completeWords(['sp'])).toEqual(['split', 'sprint']);
    expect(completeWords(['zzz'])).toEqual([]);
  });

  it('offers the long global flags for a word that starts with a dash', () => {
    expect(completeWords(['-'])).toEqual(GLOBALS);
    expect(completeWords(['--c'])).toEqual(['--color']);
    expect(completeWords(['--no'])).toEqual(['--no-color']);
  });
});

describe('completeWords around global flags', () => {
  it('passes over global flags anywhere, with the values of -C and --as', () => {
    expect(completeWords(['--json', 'sh'])).toEqual(['show']);
    expect(completeWords(['-q', '--as', 'ada', '--no-color', 'sh'])).toEqual(['show']);
    expect(completeWords(['-C', '/some/folder', 'sprint', 'c'])).toEqual(['create', 'close']);
    expect(completeWords(['move', '--json', '12', '-q', 'in'])).toEqual([
      'in_progress',
      'in_review',
    ]);
  });

  it('offers nothing for the value of -C or --as', () => {
    const board = boardWithTickets();
    expect(completeWords(['-C', ''], board)).toEqual([]);
    expect(completeWords(['--as', 'a'], board)).toEqual([]);
    expect(completeWords(['show', '--as', ''], board)).toEqual([]);
    expect(completeWords(['show', '-C', 'G'], board)).toEqual([]);
  });

  it('passes over --as=<actor> like --as <actor>', () => {
    expect(completeWords(['--as=ada', 'sh'])).toEqual(['show']);
  });
});

describe('completeWords for commands with subcommands', () => {
  it('offers the subcommands of sprint and view', () => {
    expect(completeWords(['sprint', ''])).toEqual([
      'create',
      'edit',
      'start',
      'close',
      'show',
      'list',
    ]);
    expect(completeWords(['sprint', 's'])).toEqual(['start', 'show']);
    expect(completeWords(['view', ''])).toEqual(['list', 'save', 'delete']);
  });

  it('completes each level of nested Program view commands and flags after the full name', () => {
    expect(completeWords(['program', ''])).toEqual(['project', 'search', 'view']);
    expect(completeWords(['program', 'view', ''])).toEqual(['list', 'save', 'delete']);
    expect(completeWords(['program', 'view', 'l'])).toEqual(['list']);
    expect(completeWords(['program', 'view', 'list', '--'])).toContain('--json');
  });

  it('offers both the subcommands of release and ticket ids, as release is also a command', () => {
    const board = boardWithTickets();
    expect(completeWords(['release', ''], board)).toEqual([
      'create',
      'show',
      'ship',
      'list',
      ...TICKETS,
    ]);
    expect(completeWords(['release', 'GEN-2'], board)).toEqual(['GEN-2', 'GEN-21']);
    expect(completeWords(['release', 's'], board)).toEqual(['show', 'ship']);
    expect(completeWords(['sprint', ''], board)).not.toContain('GEN-1');
  });

  it('offers global flags after a parent when the word starts with a dash', () => {
    expect(completeWords(['sprint', '-'])).toEqual(GLOBALS);
  });

  it('completes the arguments of a subcommand', () => {
    const board = boardWithTickets();
    expect(completeWords(['release', 'ship', ''], board)).toEqual(TICKETS);
    expect(completeWords(['sprint', 'close', '--'])).toEqual(['--id', '--into', ...GLOBALS]);
    expect(completeWords(['view', 'save', 'mine', 'q', '--layout', ''])).toEqual(['board', 'list']);
  });

  it('completes the ticket command release once a ticket is named', () => {
    const board = boardWithTickets();
    expect(completeWords(['release', 'GEN-1', '--'], board)).toEqual([
      '--id',
      '--note',
      ...GLOBALS,
    ]);
    // The rest of the words are a free-text note.
    expect(completeWords(['release', 'GEN-1', ''], board)).toEqual([]);
  });

  it('offers nothing after an unknown subcommand or command', () => {
    expect(completeWords(['sprint', 'nope', ''])).toEqual([]);
    expect(completeWords(['frobnicate', ''])).toEqual([]);
    expect(completeWords(['frobnicate', '--'])).toEqual([]);
  });
});

describe('completeWords for flags', () => {
  it('offers the flag names of a command, then the global flags', () => {
    expect(completeWords(['list', '--'])).toEqual(['--query', '--archived', '--view', ...GLOBALS]);
    expect(completeWords(['add', '--p'])).toEqual(['--priority', '--points', '--parent']);
    expect(completeWords(['add', '--depends'])).toEqual(['--depends-on']);
  });

  it('knows a command by its alias', () => {
    expect(completeWords(['ls', '--a'])).toEqual(['--archived', '--as']);
  });

  it('offers --no-x only for a switch that can be cleared', () => {
    // No switch in the command table can be cleared today, so none has a --no- form here.
    expect(completeWords(['list', '--no'])).toEqual(['--no-color']);
  });

  it('offers the choices of the flag before the cursor', () => {
    expect(completeWords(['add', '--priority', ''])).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(completeWords(['add', 'Title', '-t', 'b'])).toEqual(['bug']);
    expect(completeWords(['add', '-p', 'p'])).toEqual(['p0', 'p1', 'p2', 'p3']);
    expect(completeWords(['move', '12', '--to', 'd'])).toEqual(['done']);
  });

  it('offers ticket ids for a flag whose value is a ticket', () => {
    const board = boardWithTickets();
    expect(completeWords(['add', 'x', '--depends-on', ''], board)).toEqual(TICKETS);
    expect(completeWords(['add', '--epic', 'GEN-1'], board)).toEqual(['GEN-1', 'GEN-10']);
    expect(completeWords(['log', '--ticket', ''], board)).toEqual(TICKETS);
  });

  it('offers nothing for the value of a flag that has no choices and is not a ticket', () => {
    const board = boardWithTickets();
    expect(completeWords(['add', '--title', ''], board)).toEqual([]);
    expect(completeWords(['log', '--actor', ''], board)).toEqual([]);
  });

  it('does not take a word after --x=value as the value of x', () => {
    const board = boardWithTickets();
    // The cursor stands on <id>, the first positional, not on another value of --to.
    expect(completeWords(['move', '--to=done', ''], board)).toEqual(TICKETS);
    expect(completeWords(['add', '--priority=p1', ''])).toEqual([]);
  });
});

describe('completeWords for positionals', () => {
  it('offers the choices of the positional under the cursor', () => {
    expect(completeWords(['move', '12', ''])).toEqual(STATUSES);
    expect(completeWords(['move', '12', 'in'])).toEqual(['in_progress', 'in_review']);
    expect(completeWords(['link', '13', ''])).toEqual(['depends_on', 'relates', 'duplicates']);
    expect(completeWords(['completion', ''])).toEqual(['bash', 'zsh', 'fish']);
    expect(completeWords(['completion', 'f'])).toEqual(['fish']);
  });

  it('reads ticket ids from the board, sorted by number, and nothing else', () => {
    const board = boardWithTickets();
    expect(completeWords(['show', ''], board)).toEqual(TICKETS);
    expect(completeWords(['show', 'GEN-1'], board)).toEqual(['GEN-1', 'GEN-10']);
    expect(completeWords(['link', '13', 'relates', ''], board)).toEqual(TICKETS);
    expect(completeWords(['log', ''], board)).toEqual(TICKETS);
  });

  it('offers no ticket ids without a board, or with a board that has no tickets folder', () => {
    expect(completeWords(['show', ''])).toEqual([]);
    expect(completeWords(['show', ''], tempDir())).toEqual([]);
    expect(completeWords(['show', ''], join(tempDir(), 'missing'))).toEqual([]);
  });

  it('counts positionals past flags, their values and --', () => {
    const board = boardWithTickets();
    expect(completeWords(['link', '13', '--target=12', ''])).toEqual([
      'depends_on',
      'relates',
      'duplicates',
    ]);
    expect(completeWords(['link', '--kind', 'relates', '13', ''])).toEqual([
      'depends_on',
      'relates',
      'duplicates',
    ]);
    expect(completeWords(['show', '--', ''], board)).toEqual(TICKETS);
  });

  it('offers nothing for free text or past the last positional', () => {
    const board = boardWithTickets();
    expect(completeWords(['comment', '12', ''], board)).toEqual([]);
    expect(completeWords(['show', '12', ''], board)).toEqual([]);
    expect(completeWords(['add', ''], board)).toEqual([]);
    expect(completeWords(['undo', ''], board)).toEqual([]);
  });
});

describe('completeWords after help', () => {
  it('offers the first words of commands', () => {
    expect(completeWords(['help', ''])).toEqual(completeWords(['']));
    expect(completeWords(['help', 'sp'])).toEqual(['split', 'sprint']);
    expect(completeWords(['--json', 'help', 'v'])).toEqual(['verify', 'view']);
  });

  it('offers nothing after the command named', () => {
    expect(completeWords(['help', 'show', ''])).toEqual([]);
  });

  it('offers the subcommands after help <parent>', () => {
    expect(completeWords(['help', 'sprint', ''])).toEqual([
      'create',
      'edit',
      'start',
      'close',
      'show',
      'list',
    ]);
  });
});

describe('completeWords on any input', () => {
  const word = fc.oneof(
    fc.string({ maxLength: 10 }),
    fc.constantFrom(
      '',
      '-',
      '--',
      '-C',
      '--as',
      '--json',
      'help',
      'sprint',
      'release',
      'view',
      'show',
      'move',
      'add',
      'link',
      'completion',
      '--priority',
      '-p',
      '--to=done',
      '--depends-on',
      'GEN-1',
      'create',
      'ship',
    ),
  );

  it('never throws, never repeats, and only offers words that start with the last one', () => {
    const board = boardWithTickets();
    fc.assert(
      fc.property(
        fc.array(word, { maxLength: 7 }),
        fc.boolean(),
        (words: string[], withBoard: boolean) => {
          const candidates = completeWords(words, withBoard ? board : undefined);
          const current = words.at(-1) ?? '';
          expect(new Set(candidates).size).toBe(candidates.length);
          for (const candidate of candidates) expect(candidate.startsWith(current)).toBe(true);
        },
      ),
    );
  });

  it('never throws on arbitrary text, whatever the board folder is', () => {
    fc.assert(
      fc.property(
        fc.array(fc.string({ unit: 'binary', maxLength: 12 }), { maxLength: 8 }),
        fc.option(fc.string({ maxLength: 12 }), { nil: undefined }),
        (words: string[], boardDir: string | undefined) => {
          expect(() => completeWords(words, boardDir)).not.toThrow();
        },
      ),
    );
  });
});

describe('completeWords with a switch that can be cleared', () => {
  it('offers both --x and --no-x for it, and only --x for other switches', async () => {
    vi.resetModules();
    vi.doMock('../../../cli/flags.js', async (importOriginal) => {
      const real = await importOriginal<typeof FlagsModule>();
      const flags: Flag[] = [
        { key: 'fix', name: 'fix', kind: 'switch', nullable: true, required: false },
        { key: 'dry_run', name: 'dry-run', kind: 'switch', nullable: false, required: false },
      ];
      return {
        ...real,
        commandFlags: (spec: CommandSpec): Flag[] =>
          spec.name === 'doctor' ? flags : real.commandFlags(spec),
      };
    });
    try {
      const fresh = await import('../../../cli/completion.js');
      expect(fresh.completeWords(['doctor', '--'])).toEqual([
        '--fix',
        '--no-fix',
        '--dry-run',
        ...GLOBALS,
      ]);
      expect(fresh.completeWords(['doctor', '--no'])).toEqual(['--no-fix', '--no-color']);
      // --no-fix is a switch, so the next word is not its value.
      expect(fresh.completeWords(['doctor', '--no-fix', '-'])).toEqual([
        '--fix',
        '--no-fix',
        '--dry-run',
        ...GLOBALS,
      ]);
    } finally {
      vi.doUnmock('../../../cli/flags.js');
      vi.resetModules();
    }
  });
});

/** A shell at one of the usual places, without searching the PATH. */
function shellAt(name: string): string | undefined {
  for (const dir of ['/bin', '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin']) {
    const path = join(dir, name);
    try {
      accessSync(path, constants.X_OK);
      return path;
    } catch {
      // Not here; try the next place.
    }
  }
  return undefined;
}

/** How each shell is asked to read a script without running it, and without any rc files. */
const SYNTAX_CHECK: Record<Shell, string[]> = {
  bash: ['--norc', '--noprofile', '-n'],
  zsh: ['-f', '-n'],
  fish: ['--no-config', '--no-execute'],
};

describe('completionScript', () => {
  it.each(SHELLS)('hands the words typed so far to clara __complete in %s', (shell) => {
    const script = completionScript(shell);
    expect(script).toContain('__complete');
    expect(script).toContain('clara');
    expect(script).toContain('clara-ipm');
    expect(script.endsWith('\n')).toBe(true);
  });

  it('names the shells it supports', () => {
    expect([...SHELLS]).toEqual(['bash', 'zsh', 'fish']);
  });

  for (const shell of SHELLS) {
    const binary = shellAt(shell);
    it.skipIf(binary === undefined)(`writes a ${shell} script that ${shell} can parse`, () => {
      const file = join(tempDir(), `clara.${shell}`);
      writeFileSync(file, completionScript(shell));
      const result = spawnSync(binary as string, [...SYNTAX_CHECK[shell], file], {
        encoding: 'utf8',
        env: { ...process.env, BASH_ENV: '', ENV: '' },
        timeout: 10_000,
      });
      expect(result.stderr).toBe('');
      expect(result.status).toBe(0);
    });
  }
});
