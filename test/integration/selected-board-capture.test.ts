import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  boundedCaptureEntries,
  captureAuthorizedBoard,
} from '../../library/node/selected-board-capture.js';
import { byteHash } from '../../library/program/exchange-json.js';
import { projectSelectedTicketCandidate } from '../../library/program/selected-board-candidate.js';
import { tempDir } from '../helpers/tmp.js';

const boardId = '11111111-1111-4111-8111-111111111111';
function fixture() {
  const root = tempDir('clara-board-capture-');
  const board = join(root, 'first', '.clara');
  cpSync(resolve('test/fixtures/program-demo/clara'), board, { recursive: true });
  const configPath = join(board, 'config.json');
  const config = JSON.parse(readFileSync(configPath, 'utf8'));
  config.board_id = boardId;
  writeFileSync(configPath, JSON.stringify(config));
  const expected = {
    locator: 'first',
    board_id: boardId,
    revision: '0',
    config_tag: byteHash(readFileSync(configPath)),
  };
  const allowed = new Map([['first', board]]);
  return { root, board, configPath, expected, allowed };
}

describe('explicitly authorized board capture', () => {
  it('bounds directory enumeration including non-ticket entries', () => {
    const { board } = fixture();
    const directory = join(board, 'extra-inventory');
    mkdirSync(directory);
    for (const name of ['a.txt', 'b.txt', 'c.txt']) writeFileSync(join(directory, name), 'x');
    expect(boundedCaptureEntries(directory, 3).map((entry) => entry.name)).toEqual([
      'a.txt',
      'b.txt',
      'c.txt',
    ]);
    expect(() => boundedCaptureEntries(directory, 2)).toThrow('Incomplete inventory');
    expect(() => boundedCaptureEntries(directory, 10_001)).toThrow('Invalid inventory limit');
  });
  it('captures real fixture records without changing files and feeds the selected-board join', () => {
    const { board, configPath, expected, allowed } = fixture();
    const before = readFileSync(configPath);
    const captured = captureAuthorizedBoard({ locator: 'first', expected, allowed });
    expect(captured.state).toBe('captured');
    if (captured.state !== 'captured') throw new Error('Expected capture');
    expect(
      projectSelectedTicketCandidate({
        registry: [expected],
        allowed: new Set(['first']),
        snapshots: [captured.snapshot],
        board_id: boardId,
        ticket_id: '1',
      }),
    ).toMatchObject({
      state: 'resolved',
      ticket_id: 'DEM-1',
      archived: false,
    });
    expect(readFileSync(configPath)).toEqual(before);
    expect(existsSync(join(board, '.local', 'storage', 'journal.json'))).toBe(false);
    expect(existsSync(join(board, '.local', 'storage', 'lock'))).toBe(false);
  });

  it('refuses unauthorized, unbound, stale and unsafe paths without disclosing them', () => {
    const { root, board, expected, allowed } = fixture();
    expect(captureAuthorizedBoard({ locator: 'other', expected, allowed })).toEqual({
      state: 'denied',
    });
    expect(
      captureAuthorizedBoard({
        locator: 'first',
        expected: { ...expected, board_id: null },
        allowed,
      }),
    ).toEqual({ state: 'changed' });
    const configPath = join(board, 'config.json');
    const config = JSON.parse(readFileSync(configPath, 'utf8'));
    delete config.board_id;
    writeFileSync(configPath, JSON.stringify(config));
    expect(
      captureAuthorizedBoard({
        locator: 'first',
        expected: { ...expected, board_id: null, config_tag: byteHash(readFileSync(configPath)) },
        allowed,
      }),
    ).toEqual({ state: 'unbound' });
    writeFileSync(configPath, JSON.stringify({ ...config, board_id: boardId }));
    expect(
      captureAuthorizedBoard({
        locator: 'first',
        expected: { ...expected, config_tag: 'stale' },
        allowed,
      }),
    ).toEqual({ state: 'changed' });
    expect(
      captureAuthorizedBoard({
        locator: 'first',
        expected: { ...expected, revision: 'stale' },
        allowed,
      }),
    ).toEqual({ state: 'changed' });
    const linked = join(root, 'linked');
    symlinkSync(join(root, 'first'), linked, process.platform === 'win32' ? 'junction' : 'dir');
    expect(
      captureAuthorizedBoard({
        locator: 'first',
        expected,
        allowed: new Map([['first', join(linked, '.clara')]]),
      }),
    ).toEqual({ state: 'unavailable' });
    expect(
      captureAuthorizedBoard({
        locator: 'first',
        expected,
        allowed: new Map([['first', `${board}-missing`]]),
      }),
    ).toEqual({ state: 'unavailable' });
  });

  it('detects external ticket, config and inventory changes without recovering a journal', () => {
    const { board, configPath, expected, allowed } = fixture();
    const ticket = join(board, 'tickets', 'DEM-1.md');
    const run = (afterInitial: () => void) =>
      captureAuthorizedBoard({ locator: 'first', expected, allowed, afterInitial });
    expect(run(() => writeFileSync(ticket, `${readFileSync(ticket, 'utf8')}\nchanged`))).toEqual({
      state: 'changed',
    });
    const added = join(board, 'tickets', 'DEM-99.md');
    expect(run(() => writeFileSync(added, 'invalid'))).toEqual({ state: 'changed' });
    const journal = join(board, '.local', 'storage', 'journal.json');
    expect(
      run(() => {
        mkdirSync(join(board, '.local', 'storage'), { recursive: true });
        writeFileSync(journal, '{"pending":true}');
      }),
    ).toEqual({ state: 'unavailable' });
    expect(readFileSync(journal, 'utf8')).toBe('{"pending":true}');
    expect(readFileSync(configPath).length).toBeGreaterThan(0);
  });

  it('refuses a substituted board directory even when its bytes match', () => {
    const { root, board, expected, allowed } = fixture();
    const old = join(root, 'old-board');
    const result = captureAuthorizedBoard({
      locator: 'first',
      expected,
      allowed,
      afterInitial: () => {
        renameSync(board, old);
        cpSync(old, board, { recursive: true });
      },
    });
    expect(result).toEqual({ state: 'changed' });
  });

  it('preserves duplicate live and archive records as an ambiguous ticket', () => {
    const { board, expected, allowed } = fixture();
    mkdirSync(join(board, 'archive'));
    cpSync(join(board, 'tickets', 'DEM-1.md'), join(board, 'archive', 'DEM-1.md'));
    const captured = captureAuthorizedBoard({ locator: 'first', expected, allowed });
    if (captured.state !== 'captured') throw new Error('Expected capture');
    expect(
      projectSelectedTicketCandidate({
        registry: [expected],
        allowed: new Set(['first']),
        snapshots: [captured.snapshot],
        board_id: boardId,
        ticket_id: '1',
      }),
    ).toEqual({ state: 'ambiguous_ticket' });
  });

  it('detects version, configuration and renamed file changes between samples', () => {
    const first = fixture();
    expect(
      captureAuthorizedBoard({
        locator: 'first',
        ...first,
        afterInitial: () => {
          mkdirSync(join(first.board, '.local', 'storage'), { recursive: true });
          writeFileSync(join(first.board, '.local', 'storage', 'version'), '1');
        },
      }),
    ).toEqual({ state: 'changed' });
    const second = fixture();
    expect(
      captureAuthorizedBoard({
        locator: 'first',
        ...second,
        afterInitial: () => {
          const config = JSON.parse(readFileSync(second.configPath, 'utf8'));
          writeFileSync(second.configPath, JSON.stringify({ ...config, name: 'Changed' }));
        },
      }),
    ).toEqual({ state: 'changed' });
    const third = fixture();
    expect(
      captureAuthorizedBoard({
        locator: 'first',
        ...third,
        afterInitial: () => {
          renameSync(
            join(third.board, 'tickets', 'DEM-1.md'),
            join(third.board, 'tickets', 'DEM-99.md'),
          );
        },
      }),
    ).toEqual({ state: 'changed' });
  });
});
