/**
 * Every `clara …` that Clara's own code tells a person to run names a command that exists,
 * with flags that command takes (CLA-11). A hint is the one line a person reads after an
 * error, so a hint that names a renamed command or a flag that was never there sends them
 * from one error to the next. The source is read as text, the way a person reads the
 * output, and each command line is resolved the way `clara` resolves the words typed.
 * The README is read too: it may only tell a person to run what exists (CLA-3).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { commandFlags } from '../../../cli/flags.js';
import { pick, splitGlobals } from '../../../cli/run.js';

const ROOT = join(import.meta.dirname, '../../..');

/** Stands for a value the code fills in: `${ticket.id}`, `<id>`, `<value>`. */
const FILLED = '\u0001';

/**
 * Text that has "clara" and a word after it and is not a command line, each with the reason.
 * Every entry must still be in the source, so this list cannot outlive what it excuses.
 */
const NOT_COMMANDS: ReadonlyArray<{ file: string; text: string; why: string }> = [
  {
    file: 'mcp/tools.ts',
    text: 'text.replace(/`clara ([a-z-]+)',
    why: 'the pattern that finds commands in a hint, to name the tool instead',
  },
  {
    file: 'cli/help.ts',
    text: 'clara on its own shows',
    why: 'prose in the main help, about running bare `clara`',
  },
  {
    file: 'cli/hooks.ts',
    text: 'command -v clara',
    why: 'the git hook asks the shell whether a clara is on the PATH',
  },
  {
    file: 'cli/completion.ts',
    text: 'clara clara-ipm',
    why: 'the completion scripts register both program names',
  },
  {
    file: 'cli/completion.ts',
    text: 'complete -c clara -f',
    why: 'a fish completion line: -f is fish’s flag',
  },
  {
    file: 'mcp/channels.ts',
    text: 'claude mcp add clara --',
    why: 'Claude Code’s own command, which names the server it adds clara',
  },
];

interface Mention {
  where: string;
  line: string;
  words: string[];
}

function sources(): Array<{ path: string; text: string }> {
  const out: Array<{ path: string; text: string }> = [];
  const walk = (dir: string) => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      const path = `${dir}/${entry.name}`;
      if (entry.isDirectory()) walk(path);
      else if (entry.name.endsWith('.ts'))
        out.push({ path, text: readFileSync(join(ROOT, path), 'utf8') });
    }
  };
  walk('library');
  walk('cli');
  walk('mcp');
  out.push({ path: 'README.md', text: readFileSync(join(ROOT, 'README.md'), 'utf8') });
  return out;
}

/** The words of a command line as written in a string: placeholders become FILLED. */
function wordsOf(written: string): string[] {
  const words: string[] = [];
  const text = written.replace(/\$\{[^}]*\}/g, FILLED).replace(/<[^>\s]+>/g, FILLED);
  // `p.bold(…)` and the like wrap a command in a call: the call's parenthesis ends it.
  for (const raw of text.split(/\s+/)) {
    if (raw === '' || raw === '[flags]') continue;
    // A word that ends a sentence or a clause ends the command line: "Run clara doctor."
    const word = raw.replace(/\\$/, '');
    const bare = word.replace(/[.,:;)]+$/, '');
    if (bare !== '') words.push(bare);
    if (bare !== word) break;
  }
  return words;
}

function mentions(): Mention[] {
  const found: Mention[] = [];
  for (const { path, text } of sources()) {
    text.split('\n').forEach((line, index) => {
      const trimmed = line.trim();
      const comment = /^(\*|\/\/|\/\*)/.test(trimmed) && !path.endsWith('.md');
      if (comment) return;
      if (NOT_COMMANDS.some((known) => known.file === path && line.includes(known.text))) return;
      // A filled-in value can hold quotes of its own, so it is replaced before the command
      // line is cut at the quote or backtick that closes it.
      const filled = line.replace(/\$\{([^}]*)\}/g, (whole, inner: string) =>
        inner.includes('clara') ? whole : FILLED,
      );
      for (const match of filled.matchAll(/(?<![\w@/.-])clara ([^`'"]*)/g)) {
        found.push({
          where: `${path}:${index + 1}`,
          line: trimmed,
          words: wordsOf(match[1] ?? ''),
        });
      }
    });
  }
  return found;
}

/** Why a command line would not run as written, or undefined when it would. */
function problemWith(words: readonly string[]): string | undefined {
  const { rest } = splitGlobals(words);
  if (rest.length === 0 || rest[0] === FILLED) return undefined;
  if (['--version', '-v', '-V', '__complete'].includes(rest[0] as string)) return undefined;
  const named = rest[0] === 'help' ? rest.slice(1) : rest;
  // `clara ${parent} <command>` names no command of its own; the code checks it fills in.
  if (named.length === 0 || named[0] === FILLED) return undefined;
  let found: ReturnType<typeof pick>;
  try {
    found = pick(named);
  } catch (error) {
    return (error as Error).message;
  }
  if (found.spec === undefined || rest[0] === 'help') return undefined;
  const flags = commandFlags(found.spec);
  for (const word of found.rest) {
    if (word === '--') break;
    // A lone `-` is a value, standard input (`--from -`), and so is a negative number.
    if (!word.startsWith('-') || word === '-' || /^-\d/.test(word)) continue;
    const name = word.replace(/=.*$/, '');
    const known = name.startsWith('--')
      ? flags.some(
          (flag) =>
            `--${flag.name}` === name || (flag.kind === 'switch' && `--no-${flag.name}` === name),
        )
      : flags.some((flag) => flag.short !== undefined && `-${flag.short}` === name.slice(0, 2));
    if (!known) return `\`clara ${found.spec.name}\` has no flag ${name}.`;
  }
  return undefined;
}

describe('hints that name a clara command (CLA-11)', () => {
  const all = mentions();

  it('finds the hints to check', () => {
    // A scan that matched nothing would pass whatever the hints say.
    expect(all.length).toBeGreaterThan(150);
    expect(all.some((mention) => mention.words.join(' ') === 'migrate --dry-run')).toBe(true);
  });

  it('names commands that exist, with flags they take', () => {
    const wrong = all
      .map((mention) => ({ ...mention, problem: problemWith(mention.words) }))
      .filter((mention) => mention.problem !== undefined)
      .map((mention) => `${mention.where}: ${mention.problem}\n    ${mention.line}`);
    expect(wrong).toEqual([]);
  });

  it('catches a hint that names a command or a flag that does not exist', () => {
    expect(problemWith(wordsOf('doctor --fix'))).toBeUndefined();
    expect(problemWith(wordsOf(`sprint start \${sprint.id}\\`))).toBeUndefined();
    expect(problemWith(wordsOf(`release \${id}\\`))).toBeUndefined();
    expect(problemWith(wordsOf(`edit \${ticket.id} --sprint none`))).toBeUndefined();
    expect(problemWith(wordsOf(`help \${parent} <command>`))).toBeUndefined();
    expect(problemWith(wordsOf('list --all'))).toBe('`clara list` has no flag --all.');
    expect(problemWith(wordsOf('help sprint create'))).toBeUndefined();
    expect(problemWith(wordsOf('doctor.'))).toBeUndefined();
    expect(problemWith(wordsOf('docter'))).toBe('Unknown command "docter".');
    expect(problemWith(wordsOf('sprint begin S1'))).toBe('Unknown command "sprint begin".');
    expect(problemWith(wordsOf('help sprint begin'))).toBe('Unknown command "sprint begin".');
    expect(problemWith(wordsOf('doctor --repair'))).toBe('`clara doctor` has no flag --repair.');
    expect(problemWith(wordsOf('list --no-archived'))).toBeUndefined();
    expect(problemWith(wordsOf('idea --from -'))).toBeUndefined();
    expect(problemWith(wordsOf('plan asks an agent'))).toBe('Unknown command "plan asks".');
    expect(problemWith(wordsOf('list --no-view'))).toBe('`clara list` has no flag --no-view.');
    expect(problemWith(wordsOf('add <title> -x 3'))).toBe('`clara add` has no flag -x.');
    // The live views are built now, so a hint may name them, and only what they really take.
    expect(problemWith(wordsOf('top'))).toBeUndefined();
    expect(problemWith(wordsOf('board --watch'))).toBeUndefined();
    expect(problemWith(wordsOf('top --all'))).toBe('`clara top` has no flag --all.');
    expect(problemWith(wordsOf('board --follow'))).toBe('`clara board` has no flag --follow.');
  });

  it('excuses only text that is still there', () => {
    const texts = new Map(sources().map((source) => [source.path, source.text]));
    for (const known of NOT_COMMANDS) {
      expect(texts.get(known.file), `${known.file}: ${known.why}`).toContain(known.text);
    }
  });

  it('resolves nested Program view commands without changing existing parent fallbacks', () => {
    expect(pick(['program', 'view', 'list']).spec?.name).toBe('program view list');
    expect(pick(['program', 'view', 'save', 'payments', 'program.kind:task'])).toMatchObject({
      spec: { name: 'program view save' },
      rest: ['payments', 'program.kind:task'],
    });
    expect(pick(['program', 'view'])).toMatchObject({ parent: 'program view', rest: [] });
    expect(pick(['release', 'GEN-12'])).toMatchObject({
      spec: { name: 'release' },
      rest: ['GEN-12'],
    });
    expect(pick(['release', 'show', 'GEN-12'])).toMatchObject({
      spec: { name: 'release show' },
      rest: ['GEN-12'],
    });
    expect(pick(['plan'])).toMatchObject({ spec: { name: 'plan' }, rest: [] });
  });
});
