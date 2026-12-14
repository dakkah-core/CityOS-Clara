import { lstatSync, realpathSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

function samePath(left: string, right: string): boolean {
  const a = resolve(left);
  const b = resolve(right);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function directChild(parent: string, child: string): boolean {
  return samePath(dirname(child), parent);
}

/** Resolve only a real, direct dev:preview temp board; reject junctions and symlinks. */
export function resolvePreviewBoardPath(rawBoardPath: string, rawTempRoot: string): string {
  const requestedBoard = resolve(rawBoardPath);
  const requestedTemp = resolve(rawTempRoot);
  const requestedPreview = dirname(requestedBoard);
  const previewName = basename(requestedPreview);
  const windows = process.platform === 'win32';
  const normalizedPreviewName = windows ? previewName.toLowerCase() : previewName;

  if (
    (windows ? basename(requestedBoard).toLowerCase() : basename(requestedBoard)) !== '.clara' ||
    !directChild(requestedTemp, requestedPreview) ||
    !normalizedPreviewName.startsWith('clara-dev-preview-')
  ) {
    throw new Error('Refusing to access a board outside a clara-dev-preview temporary folder.');
  }

  const previewEntry = lstatSync(requestedPreview);
  const boardEntry = lstatSync(requestedBoard);
  if (previewEntry.isSymbolicLink() || boardEntry.isSymbolicLink()) {
    throw new Error('Refusing a preview board path that uses a symbolic link or junction.');
  }

  const realTemp = realpathSync.native(requestedTemp);
  const realPreview = realpathSync.native(requestedPreview);
  const realBoard = realpathSync.native(requestedBoard);
  const realBoardName = windows ? basename(realBoard).toLowerCase() : basename(realBoard);
  if (
    realBoardName !== '.clara' ||
    !directChild(realTemp, realPreview) ||
    !directChild(realPreview, realBoard)
  ) {
    throw new Error('Refusing a preview path that resolves outside its temporary board folder.');
  }
  return realBoard;
}
