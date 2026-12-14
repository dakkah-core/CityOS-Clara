/** Scoped, bounded portfolio information for ticket context and planning prompts. */

import { CONFIG_PATH } from '../format/paths.js';
import { normalizeTicketId } from '../model/ids.js';
import { PROGRAM_PATH, type ProgramItem, parseProgramText } from '../program/model.js';
import { calculateProgramProgress } from '../program/progress.js';
import type { Storage } from '../storage/types.js';

const MAX_FILE_CHARS = 2_000_000;
const MAX_ITEMS = 8;
const MAX_SOURCES = 3;
const MAX_CONTEXT_CHARS = 3_000;
const UNREADABLE = `The program portfolio could not be read; program context is unavailable. Inspect .clara/${PROGRAM_PATH}.`;
const CHANGED =
  'The program portfolio or board changed, or could not be verified while context was read; Program context is unavailable. Try again.';

export interface ProgramTicketContext {
  /** Each entry is untrusted JSON text for one exactly linked ticket and program item. */
  entries: string[];
  omitted: number;
  warning?: string;
}

/** Keep large source-provided text bounded without splitting Unicode characters. */
function excerpt(value: string | undefined | null, limit: number): string | null {
  if (value == null) return null;
  const chars = Array.from(value);
  return chars.length > limit ? `${chars.slice(0, limit).join('')}… [truncated]` : value;
}

/**
 * Reads only the board's program file and returns summaries for exact ticket_id links. A
 * missing file is normal. Invalid, inaccessible, oversized or concurrently changed files are
 * reported as warnings, without hiding or blocking the ordinary ticket context.
 */
export async function readProgramTicketContext(
  storage: Storage,
  ticketIds: readonly string[],
  expectedVersion: string,
  boardKey: string,
  expectedConfigTag: string | undefined,
): Promise<ProgramTicketContext> {
  const empty = { entries: [], omitted: 0 };
  if (ticketIds.length === 0) return empty;
  let file: Awaited<ReturnType<Storage['read']>>;
  try {
    if ((await storage.version()) !== expectedVersion) return { ...empty, warning: CHANGED };
    file = await storage.read(PROGRAM_PATH);
  } catch {
    return { ...empty, warning: UNREADABLE };
  }
  const finish = async (result: ProgramTicketContext): Promise<ProgramTicketContext> => {
    try {
      const [version, current, config] = await Promise.all([
        storage.version(),
        storage.read(PROGRAM_PATH),
        storage.read(CONFIG_PATH),
      ]);
      if (
        expectedConfigTag === undefined ||
        version !== expectedVersion ||
        (current?.tag ?? null) !== (file?.tag ?? null) ||
        config?.tag !== expectedConfigTag
      ) {
        return { ...empty, warning: CHANGED };
      }
      return result;
    } catch {
      return { ...empty, warning: CHANGED };
    }
  };
  if (file === null) return finish(empty);
  if (file.content.length > MAX_FILE_CHARS) return finish({ ...empty, warning: UNREADABLE });
  try {
    const program = parseProgramText(file.content);
    const wanted = new Set(ticketIds.map((id) => normalizeTicketId(id, boardKey)));
    const canonicalIds = new Map<string, string>();
    for (const item of program.items) {
      if (item.ticket_id == null) continue;
      try {
        canonicalIds.set(item.id, normalizeTicketId(item.ticket_id, boardKey));
      } catch {
        // Malformed and foreign-board references stay unresolved in this board's context.
      }
    }
    const matched = program.items.filter((item) => {
      const canonicalId = canonicalIds.get(item.id);
      return canonicalId !== undefined && wanted.has(canonicalId);
    });
    if (matched.length === 0) return finish(empty);
    const progress = calculateProgramProgress(program);
    const sources = new Map(program.sources.map((source) => [source.id, source]));
    const children = new Map<string, ProgramItem[]>();
    for (const item of program.items) {
      if (item.parent_id == null) continue;
      const siblings = children.get(item.parent_id) ?? [];
      siblings.push(item);
      children.set(item.parent_id, siblings);
    }
    const entries: string[] = [];
    let size = 0;
    for (const item of matched) {
      if (entries.length === MAX_ITEMS) break;
      const refs = item.source_ids ?? [];
      const sourceRecords = refs.slice(0, MAX_SOURCES).map((id) => {
        const source = sources.get(id);
        return {
          id,
          title: excerpt(source?.title, 100),
          classification: excerpt(source?.classification, 80) ?? 'unknown',
          revision: excerpt(source?.revision, 80),
          observed_at: excerpt(source?.observed_at, 80),
        };
      });
      // A rollup could otherwise reveal the progress of descendants that are not linked to
      // this ticket. Scope every contributor, not only the parent named in the context.
      let scopeComplete = true;
      const pending = [...(children.get(item.id) ?? [])];
      while (pending.length > 0) {
        const child = pending.pop();
        if (child === undefined) break;
        if (canonicalIds.get(child.id) !== canonicalIds.get(item.id)) {
          scopeComplete = false;
          break;
        }
        for (const grandchild of children.get(child.id) ?? []) pending.push(grandchild);
      }
      const text = JSON.stringify({
        ticket_id: item.ticket_id,
        ticket_id_canonical: canonicalIds.get(item.id),
        item_id: item.id,
        title: excerpt(item.title, 160),
        kind: excerpt(item.kind, 100),
        status: excerpt(item.status, 80),
        owner: excerpt(item.owner, 100),
        child_inventory: item.child_inventory,
        progress: scopeComplete
          ? (progress[item.id] ?? { value: null, reason: 'unknown' })
          : { value: null, reason: 'outside_ticket_context' },
        sources: sourceRecords,
        sources_omitted: refs.length - sourceRecords.length,
      });
      if (size + text.length > MAX_CONTEXT_CHARS) break;
      size += text.length;
      entries.push(text);
    }
    return finish({ entries, omitted: matched.length - entries.length });
  } catch {
    return finish({ ...empty, warning: UNREADABLE });
  }
}
