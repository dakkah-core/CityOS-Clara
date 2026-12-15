/** Non-secret, user-machine model preference. Provider credentials never live in this file. */
import { createHash, randomUUID } from 'node:crypto';
import { constants, type Stats } from 'node:fs';
import { type FileHandle, lstat, mkdir, open, realpath, rename, rm } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { z } from 'zod';
import {
  type AssistantProviderId,
  assistantProviderSchema,
} from '../../library/assistant/types.js';

const LIMIT = 16_384;
const preferenceSchema = z
  .object({ v: z.literal(1), provider: assistantProviderSchema, model: z.string().min(1).max(200) })
  .strict();

export interface AssistantPreference {
  provider: AssistantProviderId;
  model: string | null;
  tag: string | null;
}

interface Location {
  root: string;
  directory: string;
  file: string;
}

function inside(parent: string, child: string): boolean {
  const rel = relative(parent, child);
  return (
    rel === '' ||
    (rel !== '..' &&
      !rel.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`) &&
      !isAbsolute(rel))
  );
}

function tag(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === 'ENOENT';
}

async function location(home: string, create: boolean): Promise<Location | undefined> {
  const candidate = resolve(home);
  if (create) await mkdir(candidate, { recursive: true, mode: 0o700 });
  let root: string;
  try {
    root = await realpath(candidate);
  } catch (error) {
    if (missing(error)) return undefined;
    throw new Error('The local model preference folder is unavailable.');
  }
  const directory = join(root, 'assistant');
  if (create) {
    try {
      await mkdir(directory, { mode: 0o700 });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw new Error('The local model preference folder is unavailable.');
      }
    }
  }
  let dirInfo: Stats;
  try {
    dirInfo = await lstat(directory);
  } catch (error) {
    if (missing(error) && !create) return undefined;
    throw new Error('The local model preference folder is unavailable.');
  }
  if (!dirInfo.isDirectory() || dirInfo.isSymbolicLink()) {
    throw new Error('The local model preference folder is not a safe directory.');
  }
  const resolvedDirectory = await realpath(directory);
  if (!inside(root, resolvedDirectory)) {
    throw new Error('The local model preference folder resolves outside CLARA_HOME.');
  }
  const file = join(resolvedDirectory, 'model-provider.json');
  if (!inside(root, file)) throw new Error('The local model preference path is unsafe.');
  return { root, directory: resolvedDirectory, file };
}

async function readDocument(path: string): Promise<string | undefined> {
  let before: Stats;
  try {
    before = await lstat(path);
  } catch (error) {
    if (missing(error)) return undefined;
    throw new Error('The local model preference is unavailable.');
  }
  if (!before.isFile() || before.isSymbolicLink()) {
    throw new Error('The local model preference is not a regular file.');
  }
  if (before.size > LIMIT) throw new Error('Local model preference is too large.');

  const noFollow = constants.O_NOFOLLOW ?? 0;
  let handle: FileHandle | undefined;
  try {
    handle = await open(path, constants.O_RDONLY | noFollow);
    const opened = await handle.stat();
    if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino) {
      throw new Error('The local model preference changed while it was being read.');
    }
    const chunks: Buffer[] = [];
    let total = 0;
    for (;;) {
      const chunk = Buffer.alloc(Math.min(4096, LIMIT + 1 - total));
      const { bytesRead } = await handle.read(chunk, 0, chunk.length, null);
      if (bytesRead === 0) break;
      total += bytesRead;
      if (total > LIMIT) throw new Error('Local model preference is too large.');
      chunks.push(chunk.subarray(0, bytesRead));
    }
    const after = await handle.stat();
    const finalPath = await lstat(path);
    if (
      after.dev !== opened.dev ||
      after.ino !== opened.ino ||
      after.size !== opened.size ||
      finalPath.isSymbolicLink() ||
      finalPath.dev !== opened.dev ||
      finalPath.ino !== opened.ino
    ) {
      throw new Error('The local model preference changed while it was being read.');
    }
    return Buffer.concat(chunks, total).toString('utf8');
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('The local model preference'))
      throw error;
    throw new Error('The local model preference is unavailable.');
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function readAt(path: string): Promise<AssistantPreference> {
  const text = await readDocument(path);
  if (text === undefined) return { provider: 'opencodex', model: null, tag: null };
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Local model preference is not valid JSON.');
  }
  const result = preferenceSchema.safeParse(parsed);
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  if (!result.success || /[\u0000-\u0020\u007f]/u.test(result.data?.model ?? '')) {
    throw new Error('Local model preference has unsupported fields or values.');
  }
  return { provider: result.data.provider, model: result.data.model, tag: tag(text) };
}

export async function readAssistantPreference(home: string): Promise<AssistantPreference> {
  const locationFound = await location(home, false);
  if (locationFound === undefined) return { provider: 'opencodex', model: null, tag: null };
  const current = await readAt(locationFound.file);
  const repeatedLocation = await location(home, false);
  if (
    repeatedLocation === undefined ||
    repeatedLocation.root !== locationFound.root ||
    repeatedLocation.directory !== locationFound.directory
  ) {
    throw new Error('The local model preference folder changed while it was being read.');
  }
  return current;
}

export async function saveAssistantPreference(
  home: string,
  model: string,
  expectedTag: string | null,
  provider: AssistantProviderId = 'opencodex',
): Promise<AssistantPreference> {
  if (!assistantProviderSchema.safeParse(provider).success)
    throw new Error('Choose a supported provider.');
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are what is refused
  if (model.length < 1 || model.length > 200 || /[\u0000-\u0020\u007f]/u.test(model)) {
    throw new Error('Choose one of the available OpenCodex models.');
  }
  const safeLocation = await location(home, true);
  if (safeLocation === undefined)
    throw new Error('The local model preference folder is unavailable.');
  const current = await readAt(safeLocation.file);
  if (current.tag !== expectedTag)
    throw new Error('The local model preference changed; reload Settings.');
  const document = `${JSON.stringify({ v: 1, provider, model }, null, 2)}\n`;
  if (Buffer.byteLength(document, 'utf8') > LIMIT)
    throw new Error('Local model preference is too large.');
  const temp = join(safeLocation.directory, `model-provider.${randomUUID()}.tmp`);
  if (!inside(safeLocation.root, temp))
    throw new Error('The local model preference path is unsafe.');
  let handle: FileHandle | undefined;
  try {
    const noFollow = constants.O_NOFOLLOW ?? 0;
    handle = await open(
      temp,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | noFollow,
      0o600,
    );
    await handle.writeFile(document, 'utf8');
    await handle.close();
    handle = undefined;

    const finalLocation = await location(home, false);
    if (
      finalLocation === undefined ||
      finalLocation.root !== safeLocation.root ||
      finalLocation.directory !== safeLocation.directory
    ) {
      throw new Error('The local model preference folder changed; reload Settings.');
    }
    const repeated = await readAt(finalLocation.file);
    if (repeated.tag !== expectedTag) {
      throw new Error('The local model preference changed; reload Settings.');
    }
    await rename(temp, finalLocation.file);
  } finally {
    await handle?.close().catch(() => undefined);
    await rm(temp, { force: true }).catch(() => undefined);
  }
  return readAssistantPreference(home);
}
