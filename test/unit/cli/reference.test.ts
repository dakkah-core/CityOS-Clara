import { describe, expect, it } from 'vitest';
import { COMMANDS, GROUPS } from '../../../cli/commands.js';
import { commandFlags, GLOBAL_HELP } from '../../../cli/flags.js';
import { anchor, cell, cliReference, prose } from '../../../cli/reference.js';
import { ClaraError, ERROR_CODES, type ErrorCode } from '../../../library/errors.js';
import { fc } from '../../helpers/property.js';

const doc = cliReference();
const lines = doc.split('\n');

/** The section of one command: its heading up to the next heading. */
function section(name: string): string {
  const start = lines.indexOf(`### clara ${name}`);
  if (start === -1) return '';
  const end = lines.findIndex((line, index) => index > start && line.startsWith('#'));
  return lines.slice(start, end === -1 ? undefined : end).join('\n');
}

describe('the CLI reference', () => {
  it('is the same text every time it is built', () => {
    expect(cliReference()).toBe(doc);
  });

  it('ends in one line feed, with no line ending in spaces', () => {
    expect(doc.endsWith('\n')).toBe(true);
    expect(doc.endsWith('\n\n')).toBe(false);
    expect(lines.filter((line) => / +$/.test(line))).toEqual([]);
  });

  it('has a section for every command, with every flag the command takes', () => {
    for (const command of COMMANDS) {
      const text = section(command.name);
      expect(text, command.name).not.toBe('');
      const positional = new Set((command.args ?? []).map((arg) => arg.key));
      for (const flag of commandFlags(command)) {
        if (positional.has(flag.key)) continue;
        expect(text, `${command.name} --${flag.name}`).toMatch(
          new RegExp(`^\\| \`(?:-${flag.short}, )?--${flag.name}[ \`]`, 'm'),
        );
      }
      for (const alias of command.aliases ?? []) expect(text).toContain(`clara ${alias}`);
      for (const example of command.examples ?? []) expect(text).toContain(example);
    }
  });

  it('describes no command that does not exist', () => {
    const described = lines
      .filter((line) => line.startsWith('### clara '))
      .map((line) => line.slice('### clara '.length));
    expect(described).toEqual(
      GROUPS.flatMap((group) =>
        COMMANDS.filter((command) => command.group === group).map((command) => command.name),
      ),
    );
  });

  it('lists every global flag', () => {
    for (const [flag] of GLOBAL_HELP) expect(doc).toContain(`| \`${flag}\` |`);
  });

  it('links only to headings it has, and no two headings share an anchor', () => {
    const anchors = lines
      .filter((line) => /^#{1,6} /.test(line))
      .map((line) => anchor(line.replace(/^#+ /, '')));
    expect(new Set(anchors).size).toBe(anchors.length);
    const links = [...doc.matchAll(/\]\(#([^)]+)\)/g)].map((match) => match[1]);
    expect(links.length).toBe(COMMANDS.length);
    for (const link of links) expect(anchors).toContain(link);
  });

  it('lists every error code with the exit code the CLI gives it', () => {
    for (const code of Object.keys(ERROR_CODES) as ErrorCode[]) {
      const error = new ClaraError(code, '', '');
      expect(doc).toContain(`| \`${code}\` | \`${error.kind}\` | ${error.exitCode} |`);
    }
  });

  it('gives each kind of error the exit code the table of exit codes says', () => {
    for (const code of Object.keys(ERROR_CODES) as ErrorCode[]) {
      const error = new ClaraError(code, '', '');
      expect(doc).toContain(`| ${error.exitCode} | \`${error.kind}\` |`);
    }
  });

  it('keeps every table row on one line with the cells it declares', () => {
    for (const line of lines.filter((l) => l.startsWith('| '))) {
      const cells = line.replaceAll('\\|', '').split('|').length - 2;
      expect([2, 3, 4], line).toContain(cells);
    }
  });
});

describe('anchor', () => {
  it('makes the anchors GitHub makes', () => {
    expect(anchor('clara sprint create')).toBe('clara-sprint-create');
    expect(anchor('clara request-changes')).toBe('clara-request-changes');
    expect(anchor('Sprints and releases')).toBe('sprints-and-releases');
    expect(anchor('Exit codes')).toBe('exit-codes');
  });
});

describe('prose', () => {
  it('writes < outside code spans as an entity, and leaves code spans alone', () => {
    expect(prose('an agent as agent:<name>')).toBe('an agent as agent:&lt;name>');
    expect(prose('run `clara add <title>` with agent:<name>')).toBe(
      'run `clara add <title>` with agent:&lt;name>',
    );
  });

  it('leaves no < outside a code span', () => {
    fc.assert(
      fc.property(fc.string({ unit: fc.constantFrom('a', ' ', '<', '>', '`', '&') }), (text) => {
        const outside = prose(text)
          .split(/(`[^`]*`)/)
          .filter((_, index) => index % 2 === 0);
        expect(outside.join('')).not.toContain('<');
      }),
    );
  });
});

describe('cell', () => {
  it('puts text on one line and escapes its pipes', () => {
    expect(cell('a | b\n  c')).toBe('a \\| b c');
    expect(cell('a \\| b')).toBe('a \\\\\\| b');
  });

  it('gives text that cannot end or split a table row', () => {
    // As GitHub reads a row: a backslash escapes the character after it, and any other pipe
    // ends the cell.
    const splits = (text: string): boolean => /(?:^|[^\\])(?:\\\\)*\|/.test(text);
    fc.assert(
      fc.property(
        fc.string({ unit: fc.constantFrom('a', ' ', '|', '\n', '\\', '`', '<') }),
        (text) => {
          const out = cell(text);
          expect(out).not.toContain('\n');
          expect(splits(out)).toBe(false);
        },
      ),
    );
  });
});
