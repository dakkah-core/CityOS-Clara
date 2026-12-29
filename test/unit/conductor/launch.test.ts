/**
 * Starting an agent's program without a shell (D-114): found on PATH as each system finds it,
 * and on Windows a `.cmd` script started through cmd.exe with every word escaped, so a word can
 * only ever stand for itself.
 */
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  cmdArgument,
  cmdCommand,
  envValue,
  launch,
  locate,
} from '../../../library/conductor/launch.js';
import { tempDir } from '../../helpers/tmp.js';

/** A system with exactly these files on it. */
const files =
  (...paths: string[]) =>
  (path: string): boolean =>
    paths.includes(path);

const META = '()[]%!^"`<>&|;, *?';

/** What one of cmd.exe's passes over a line leaves of it: each caret gives up the next character. */
function caretPass(line: string): string {
  return line.replace(/\^([\s\S])/g, '$1');
}

/** A line with nothing for cmd.exe to act on: every special character has a caret before it. */
function inert(line: string): boolean {
  for (let i = 0; i < line.length; i++) {
    const char = line[i] as string;
    if (char === '^') i++;
    else if (META.includes(char)) return false;
  }
  return true;
}

/** How a program reads one quoted word of its command line (CommandLineToArgvW). */
function readQuoted(word: string): string {
  expect(word.startsWith('"') && word.endsWith('"')).toBe(true);
  const inner = word.slice(1, -1);
  let out = '';
  for (let i = 0; i < inner.length; ) {
    let slashes = 0;
    while (inner[i] === '\\') {
      slashes++;
      i++;
    }
    if (inner[i] === '"') {
      // Inside the word a quote is always escaped: an odd run of backslashes before it.
      expect(slashes % 2).toBe(1);
      out += '\\'.repeat((slashes - 1) / 2);
      out += '"';
      i++;
    } else {
      // Backslashes not before a quote are as written, and the doubled ones at the end halve.
      out += '\\'.repeat(i >= inner.length ? slashes / 2 : slashes);
      if (i < inner.length) out += inner[i++];
    }
  }
  return out;
}

describe('locate', () => {
  it('finds a program by path or on PATH, in order, on Linux and macOS', () => {
    const env = { PATH: '/opt/bin:/usr/bin' };
    const here = files('/usr/bin/codex', '/opt/bin/claude', '/usr/bin/claude');
    expect(locate('codex', env, 'linux', here)).toBe('/usr/bin/codex');
    expect(locate('claude', env, 'darwin', here)).toBe('/opt/bin/claude');
    expect(locate('gemini', env, 'linux', here)).toBeUndefined();
    expect(locate('/usr/bin/codex', {}, 'linux', here)).toBe('/usr/bin/codex');
    expect(locate('./codex', env, 'linux', here)).toBeUndefined();
  });

  it('tries PATHEXT in each folder in turn on Windows, as cmd.exe does', () => {
    const env = { Path: 'C:\\npm;C:\\tools', PATHEXT: '.COM;.EXE;.BAT;.CMD' };
    const here = files('C:\\npm\\codex.cmd', 'C:\\tools\\codex.exe', 'C:\\tools\\claude.exe');
    // The first folder with any match wins, whatever its kind.
    expect(locate('codex', env, 'win32', here)).toBe('C:\\npm\\codex.cmd');
    expect(locate('claude', env, 'win32', here)).toBe('C:\\tools\\claude.exe');
    // A name with an extension is only that file.
    expect(locate('codex.exe', env, 'win32', here)).toBe('C:\\tools\\codex.exe');
    expect(locate('C:\\npm\\codex', {}, 'win32', here)).toBe('C:\\npm\\codex.cmd');
    // Without PATHEXT, Windows' own default list.
    expect(locate('codex', { Path: 'C:\\npm' }, 'win32', here)).toBe('C:\\npm\\codex.cmd');
  });

  it('reads PATH on Windows as the program started will: any case, the first name sorted', () => {
    // Node passes one of two names that differ in case, the first in sorted order.
    const both = { Path: 'C:\\mine', PATH: 'C:\\runner', PATHEXT: '.CMD' };
    expect(envValue(both, 'PATH', 'win32')).toBe('C:\\runner');
    expect(envValue({ Path: 'C:\\mine' }, 'PATH', 'win32')).toBe('C:\\mine');
    expect(envValue({ path: 'C:\\low' }, 'PATH', 'win32')).toBe('C:\\low');
    expect(envValue({ COMSPEC: 'C:\\cmd.exe' }, 'ComSpec', 'win32')).toBe('C:\\cmd.exe');
    // A name that is there but unset is passed over.
    expect(envValue({ PATH: undefined, Path: 'C:\\set' }, 'PATH', 'win32')).toBe('C:\\set');
    const here = files('C:\\runner\\codex.cmd', 'C:\\mine\\codex.cmd');
    expect(locate('codex', both, 'win32', here)).toBe('C:\\runner\\codex.cmd');
    // Elsewhere a name is its case.
    expect(envValue({ Path: '/mine' }, 'PATH', 'linux')).toBeUndefined();
    expect(locate('codex', { Path: '/usr/bin' }, 'linux', files('/usr/bin/codex'))).toBeUndefined();
  });

  it("passes over npm's extensionless shell script on Windows for the .cmd beside it", () => {
    const here = files('C:\\npm\\gemini', 'C:\\npm\\gemini.cmd', 'C:\\npm\\gemini.ps1');
    expect(locate('gemini', { Path: 'C:\\npm' }, 'win32', here)).toBe('C:\\npm\\gemini.cmd');
    // Only a file Windows can start is found at all.
    expect(
      locate('gemini', { Path: 'C:\\npm' }, 'win32', files('C:\\npm\\gemini')),
    ).toBeUndefined();
  });
});

describe('launch', () => {
  it('starts the program as it is, anywhere but Windows', () => {
    expect(launch('claude', ['-p', 'a & b'], { PATH: '/usr/bin' }, 'linux', files())).toEqual({
      command: 'claude',
      args: ['-p', 'a & b'],
    });
  });

  it('starts a program Windows can start by its path, with its words as they are', () => {
    const here = files('C:\\tools\\claude.exe');
    expect(launch('claude', ['-p', 'a & b'], { Path: 'C:\\tools' }, 'win32', here)).toEqual({
      command: 'C:\\tools\\claude.exe',
      args: ['-p', 'a & b'],
    });
    // Not found: started by name, to fail as it would have.
    expect(launch('gemini', ['-p'], { Path: 'C:\\tools' }, 'win32', here)).toEqual({
      command: 'gemini',
      args: ['-p'],
    });
  });

  it('starts a .cmd script through cmd.exe, with every word escaped', () => {
    const here = files('C:\\Program Files\\nodejs\\codex.cmd');
    const env = { Path: 'C:\\Program Files\\nodejs', ComSpec: 'C:\\Windows\\system32\\cmd.exe' };
    const started = launch('codex', ['exec', 'a & calc'], env, 'win32', here);
    expect(started).toEqual({
      command: 'C:\\Windows\\system32\\cmd.exe',
      args: [
        '/d',
        '/s',
        '/c',
        `"C:\\Program^ Files\\nodejs\\codex.cmd ^^^"exec^^^" ^^^"a^^^ ^^^&^^^ calc^^^""`,
      ],
      windowsVerbatimArguments: true,
    });
    expect(cmdCommand('C:\\a (x86)\\b.cmd')).toBe('C:\\a^ ^(x86^)\\b.cmd');
  });

  it('refuses a word with a line break for a .cmd script, which cmd.exe would cut there', () => {
    expect(() => cmdArgument('one\ntwo')).toThrow(/line break/);
    expect(() =>
      launch('codex', ['a\r\nb'], { Path: 'C:\\npm' }, 'win32', files('C:\\npm\\codex.cmd')),
    ).toThrow(/line break/);
  });

  it('leaves cmd.exe nothing to act on in a word, through both of its passes', () => {
    const word = fc.string({ unit: 'binary', maxLength: 40 }).filter((w) => !/[\r\n\0]/.test(w));
    fc.assert(
      fc.property(word, (text) => {
        const escaped = cmdArgument(text);
        // cmd.exe reads the line once, and the script reads `%*` again.
        expect(inert(escaped)).toBe(true);
        const once = caretPass(escaped);
        expect(inert(once)).toBe(true);
        // What the program then reads is the word itself.
        expect(readQuoted(caretPass(once))).toBe(text);
      }),
      { numRuns: 500 },
    );
  });

  it.runIf(process.platform === 'win32')(
    'passes every word through a real .cmd script exactly, on Windows',
    () => {
      const dir = tempDir('clara-launch-');
      const echo = join(dir, 'echo.mjs');
      writeFileSync(echo, 'process.stdout.write(JSON.stringify(process.argv.slice(2)));\n');
      writeFileSync(join(dir, 'agent.cmd'), `@echo off\r\n"${process.execPath}" "${echo}" %*\r\n`);
      const words = [
        'plain',
        'two words',
        'quote"inside',
        'trailing\\',
        'back\\"slash',
        '%PATH%',
        '!PATH!',
        '^caret',
        'a&b|c<d>e',
        '(paren) [square]',
        'semi;colon,comma=equals',
        '',
        'café',
      ];
      // One PATH, whatever case the runner's own has, so it is the one the search reads.
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([key]) => key.toUpperCase() !== 'PATH'),
      );
      const started = launch('agent', words, { ...env, Path: dir });
      expect(started.windowsVerbatimArguments).toBe(true);
      const done = spawnSync(started.command, started.args, {
        encoding: 'utf8',
        windowsVerbatimArguments: true,
        windowsHide: true,
      });
      expect(done.stderr).toBe('');
      expect(JSON.parse(done.stdout)).toEqual(words);
    },
  );
});
