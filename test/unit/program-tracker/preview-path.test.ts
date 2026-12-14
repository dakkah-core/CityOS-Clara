import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { resolvePreviewBoardPath } from '../../../scripts/program-tracker/preview-path.js';

const roots: string[] = [];

function temporaryRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'clara-preview-path-test-'));
  roots.push(root);
  return root;
}

function makeBoard(root: string, previewName = 'clara-dev-preview-test'): string {
  const board = join(root, previewName, '.clara');
  mkdirSync(board, { recursive: true });
  return board;
}

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('resolvePreviewBoardPath', () => {
  it('accepts a real .clara folder directly inside a dev:preview temp folder', () => {
    const root = temporaryRoot();
    const board = makeBoard(root);
    expect(resolvePreviewBoardPath(board, root)).toBe(board);
  });

  it('rejects a board outside the supplied temporary root', () => {
    const tempRoot = temporaryRoot();
    const otherRoot = temporaryRoot();
    const board = makeBoard(otherRoot);
    expect(() => resolvePreviewBoardPath(board, tempRoot)).toThrow(/outside/u);
  });

  it('rejects a direct temp child whose folder name is not a dev:preview root', () => {
    const root = temporaryRoot();
    const board = makeBoard(root, 'clara-other-temp-root');
    expect(() => resolvePreviewBoardPath(board, root)).toThrow(/outside/u);
  });

  it('rejects a dev:preview folder that is a symlink or junction', () => {
    const root = temporaryRoot();
    const outside = temporaryRoot();
    const outsideBoard = makeBoard(outside);
    const linkedPreview = join(root, 'clara-dev-preview-link');
    symlinkSync(
      join(outside, 'clara-dev-preview-test'),
      linkedPreview,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    expect(() => resolvePreviewBoardPath(join(linkedPreview, '.clara'), root)).toThrow(
      /symbolic link or junction/u,
    );
    expect(outsideBoard).toContain('.clara');
  });

  it('rejects a .clara board path that is a symlink or junction', () => {
    const root = temporaryRoot();
    const target = temporaryRoot();
    const targetBoard = makeBoard(target, 'clara-dev-preview-target');
    const preview = join(root, 'clara-dev-preview-link');
    mkdirSync(preview);
    const linkedBoard = join(preview, '.clara');
    symlinkSync(targetBoard, linkedBoard, process.platform === 'win32' ? 'junction' : 'dir');
    expect(() => resolvePreviewBoardPath(linkedBoard, root)).toThrow(/symbolic link or junction/u);
  });

  it('accepts case variants of the required folder prefix on Windows', () => {
    if (process.platform !== 'win32') return;
    const root = temporaryRoot();
    const board = makeBoard(root, 'CLARA-DEV-PREVIEW-CASE');
    expect(resolvePreviewBoardPath(board, root)).toBe(board);
  });
});
