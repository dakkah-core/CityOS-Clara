import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function treeSnapshot(root: string): Record<string, string> {
  const result: Record<string, string> = {};
  const visit = (directory: string) => {
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
      a.name.localeCompare(b.name),
    )) {
      const path = join(directory, entry.name);
      const name = relative(root, path).replaceAll('\\', '/');
      if (entry.isDirectory()) {
        result[`${name}/`] = 'directory';
        visit(path);
      } else if (entry.isFile()) {
        result[name] = readFileSync(path).toString('base64');
      }
    }
  };
  visit(root);
  return result;
}

function newPreviewBoard(name = 'Development preview'): { root: string; board: string } {
  const root = mkdtempSync(join(tmpdir(), 'clara-dev-preview-dry-run-'));
  const board = join(root, '.clara');
  mkdirSync(board);
  const fixtureConfigPath = resolve(process.cwd(), 'test/fixtures/program-demo/clara/config.json');
  const config = JSON.parse(readFileSync(fixtureConfigPath, 'utf8')) as Record<string, unknown>;
  writeFileSync(
    join(board, 'config.json'),
    JSON.stringify({ ...config, key: 'DEV', name }, null, 2),
    'utf8',
  );
  return { root, board };
}

function dryRun(boardPath: string): string {
  return execFileSync(
    process.execPath,
    [
      resolve(process.cwd(), 'node_modules/tsx/dist/cli.mjs'),
      resolve(process.cwd(), 'scripts/program-tracker/seed-preview.ts'),
      '--dry-run',
      boardPath,
    ],
    { cwd: process.cwd(), encoding: 'utf8' },
  );
}

describe('Program preview seed safety', () => {
  it('runs dry-run through Clara reads without changing board bytes or paths', () => {
    const { root, board } = newPreviewBoard();
    const before = treeSnapshot(board);

    try {
      const output = dryRun(board);
      expect(JSON.parse(output.trim())).toMatchObject({
        mode: 'dry-run',
        project_key: 'DEV',
        portfolio_exists: false,
        portfolio_items: 0,
        writes: 0,
        ready_to_seed: true,
      });
      expect(treeSnapshot(board)).toEqual(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses a different DEV display name without changing the board', () => {
    const { root, board } = newPreviewBoard('Some other board');
    const before = treeSnapshot(board);
    try {
      expect(() => dryRun(board)).toThrow(/not the DEV Development preview board/u);
      expect(treeSnapshot(board)).toEqual(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses existing agent profiles without changing the board', () => {
    const { root, board } = newPreviewBoard();
    const agents = join(board, 'agents');
    mkdirSync(agents);
    writeFileSync(
      join(agents, 'codex.md'),
      '---\nname: codex\nadapter: codex\nmodel: null\nruntime: local\nmax_parallel: 1\npermissions: guarded\n---\n',
      'utf8',
    );
    const before = treeSnapshot(board);
    try {
      expect(() => dryRun(board)).toThrow(/agents or saved views/u);
      expect(treeSnapshot(board)).toEqual(before);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
