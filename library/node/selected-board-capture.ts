/** Read-only capture for an explicitly authorized board locator. No discovery or recovery. */
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  opendirSync,
  openSync,
  readSync,
  realpathSync,
} from 'node:fs';
import { basename, dirname, isAbsolute, join, parse, resolve } from 'node:path';
import { parseConfig } from '../format/config.js';
import { parseTicket } from '../format/ticket.js';
import {
  type BoardReplicaCandidate,
  resolveBoardCandidate,
} from '../program/board-identity-candidate.js';
import { byteHash, parseExchangeJson } from '../program/exchange-json.js';
import type {
  CandidateBoardSnapshot,
  CandidateTicketFile,
} from '../program/selected-board-candidate.js';

const FILE_LIMIT = 2_000_000;
const INVENTORY_LIMIT = 10_000;
const TOTAL_LIMIT = 64_000_000;
const decoder = new TextDecoder('utf-8', { fatal: true });
const samePath = (a: string, b: string) =>
  process.platform === 'win32'
    ? resolve(a).toLowerCase() === resolve(b).toLowerCase()
    : resolve(a) === resolve(b);

/** Bound all directory entries, including non-ticket names, before sorting or retaining them. */
export function boundedCaptureEntries(path: string, limit = INVENTORY_LIMIT) {
  if (!Number.isSafeInteger(limit) || limit < 0 || limit > INVENTORY_LIMIT)
    throw new Error('Invalid inventory limit');
  const directory = opendirSync(path);
  const entries: NonNullable<ReturnType<typeof directory.readSync>>[] = [];
  try {
    for (;;) {
      const entry = directory.readSync();
      if (entry === null) break;
      if (entries.length >= limit) throw new Error('Incomplete inventory');
      entries.push(entry);
    }
  } finally {
    directory.closeSync();
  }
  return entries.sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/** Refuse links in every existing component, including Windows junctions. */
function realDirectory(path: string): string {
  if (!isAbsolute(path) || /^[\\/]{2}/.test(path)) throw new Error('Unsupported path');
  const absolute = resolve(path);
  const components: string[] = [];
  for (let part = absolute; ; part = dirname(part)) {
    components.push(part);
    if (samePath(part, parse(part).root)) break;
  }
  for (const part of components.reverse()) {
    const stat = lstatSync(part);
    if (!stat.isDirectory() || stat.isSymbolicLink() || !samePath(realpathSync.native(part), part))
      throw new Error('Unsafe directory');
  }
  return absolute;
}

function readFile(root: string, parts: string[], limit: number): Uint8Array | null {
  let parent = root;
  for (const part of parts.slice(0, -1)) {
    const next = join(parent, part);
    const stat = lstatSync(next, { throwIfNoEntry: false });
    if (!stat) return null;
    parent = realDirectory(next);
  }
  const name = parts.at(-1);
  if (!name) throw new Error('Missing filename');
  const path = join(parent, name);
  const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
  if (!stat) return null;
  if (
    !stat.isFile() ||
    stat.isSymbolicLink() ||
    stat.nlink !== 1n ||
    stat.size > BigInt(limit) ||
    !samePath(realpathSync.native(path), path)
  )
    throw new Error('Unsafe file');
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const opened = fstatSync(fd, { bigint: true });
    if (
      !opened.isFile() ||
      opened.dev !== stat.dev ||
      opened.ino !== stat.ino ||
      opened.size > BigInt(limit)
    )
      throw new Error('File changed');
    const buffer = Buffer.alloc(Number(opened.size));
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, buffer.length - offset, null);
      if (!count) throw new Error('File changed');
      offset += count;
    }
    const after = fstatSync(fd, { bigint: true });
    if (
      after.size !== opened.size ||
      after.mtimeNs !== opened.mtimeNs ||
      after.ctimeNs !== opened.ctimeNs
    )
      throw new Error('File changed');
    return buffer;
  } finally {
    closeSync(fd);
  }
}

function assertIdle(root: string) {
  // Clara's disk version reader can recover a journal. Refuse pending work instead.
  if (
    readFile(root, ['.local', 'storage', 'journal.json'], FILE_LIMIT) !== null ||
    readFile(root, ['.local', 'storage', 'lock'], 4096) !== null ||
    readFile(root, ['.local', 'storage', 'lock.steal'], 4096) !== null
  )
    throw new Error('Board recovery is pending');
}

function header(root: string) {
  assertIdle(root);
  const versionBytes = readFile(root, ['.local', 'storage', 'version'], 256);
  const version = versionBytes === null ? '0' : decoder.decode(versionBytes).trim() || '0';
  const config = readFile(root, ['config.json'], FILE_LIMIT);
  if (!config) throw new Error('Missing configuration');
  const raw = parseExchangeJson(config) as Record<string, unknown>;
  const key = parseConfig(decoder.decode(config)).key;
  const config_tag = byteHash(config);
  return { board_id: raw.board_id ?? null, key, version, config_tag };
}

function sample(root: string) {
  const initial = header(root);
  const { version, config_tag } = initial;
  const files: CandidateTicketFile[] = [];
  let total = 0;
  const inventory = (directory: 'tickets' | 'archive') => {
    const result: Record<string, string> = {};
    const path = join(root, directory);
    const stat = lstatSync(path, { throwIfNoEntry: false });
    if (!stat) return result;
    realDirectory(path);
    const entries = boundedCaptureEntries(path);
    for (const entry of entries) {
      if (entry.isSymbolicLink() || entry.isDirectory()) throw new Error('Incomplete inventory');
      if (!entry.name.endsWith('.md')) continue;
      if (!entry.isFile() || files.length >= INVENTORY_LIMIT)
        throw new Error('Incomplete inventory');
      const bytes = readFile(root, [directory, entry.name], FILE_LIMIT);
      if (!bytes) throw new Error('Incomplete inventory');
      total += bytes.byteLength;
      if (total > TOTAL_LIMIT) throw new Error('Incomplete inventory');
      const path = `${directory}/${entry.name}`;
      const tag = byteHash(bytes);
      result[path] = tag;
      let ticket: CandidateTicketFile['ticket'] = null;
      try {
        const parsed = parseTicket(decoder.decode(bytes));
        ticket = {
          id: parsed.id,
          title: parsed.title,
          status: parsed.status,
          ...(parsed.assignee === undefined ? {} : { assignee: parsed.assignee }),
        };
      } catch {
        /* A stable unreadable ticket remains a parse problem. */
      }
      files.push({ path, read_tag: tag, ticket });
    }
    return result;
  };
  const live = inventory('tickets');
  const archive = inventory('archive');
  const final = header(root);
  if (JSON.stringify(final) !== JSON.stringify(initial)) throw new Error('Board changed');
  return {
    board_id: initial.board_id,
    key: initial.key,
    manifest: { version, config_tag, live, archive },
    files,
  };
}

/** The caller supplies authorization separately from the registry and selects one locator. */
export function captureAuthorizedBoard(input: {
  locator: string;
  allowed: ReadonlyMap<string, string>;
  expected: BoardReplicaCandidate;
  /** Test hook for deterministic external changes between observations. */
  afterInitial?: () => void;
}):
  | { state: 'captured'; snapshot: CandidateBoardSnapshot }
  | { state: 'denied' | 'unavailable' | 'changed' | 'unbound' } {
  const path = input.allowed.get(input.locator);
  if (path === undefined) return { state: 'denied' };
  if (input.expected.locator !== input.locator) return { state: 'unavailable' };
  try {
    if (input.expected.board_id !== null) {
      const resolved = resolveBoardCandidate(
        [input.expected],
        new Set([input.locator]),
        input.expected.board_id,
        input.locator,
      );
      if (resolved.state !== 'resolved') return { state: 'unavailable' };
    }
    const root = realDirectory(path);
    if (basename(root).toLowerCase() !== '.clara') return { state: 'unavailable' };
    const rootIdentity = lstatSync(root, { bigint: true });
    const observed = header(root);
    if (
      observed.board_id !== input.expected.board_id ||
      observed.version !== input.expected.revision ||
      observed.config_tag !== input.expected.config_tag
    )
      return { state: 'changed' };
    if (input.expected.board_id === null) return { state: 'unbound' };
    const initial = sample(root);
    if (
      initial.board_id !== observed.board_id ||
      initial.key !== observed.key ||
      initial.manifest.version !== observed.version ||
      initial.manifest.config_tag !== observed.config_tag
    )
      return { state: 'changed' };
    input.afterInitial?.();
    const final = sample(realDirectory(root));
    const finalIdentity = lstatSync(root, { bigint: true });
    if (rootIdentity.dev !== finalIdentity.dev || rootIdentity.ino !== finalIdentity.ino)
      return { state: 'changed' };
    const snapshot: CandidateBoardSnapshot = {
      locator: input.locator,
      board_id: input.expected.board_id,
      revision: input.expected.revision,
      key: initial.key,
      observed_at: new Date().toISOString(),
      initial: initial.manifest,
      final: final.manifest,
      live_complete: true,
      archive_complete: true,
      files: initial.files,
    };
    if (
      final.board_id !== initial.board_id ||
      final.key !== initial.key ||
      JSON.stringify(initial.manifest) !== JSON.stringify(final.manifest)
    )
      return { state: 'changed' };
    return { state: 'captured', snapshot };
  } catch {
    return { state: 'unavailable' };
  }
}
