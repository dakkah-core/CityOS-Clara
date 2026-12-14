/** Scoped, bounded portfolio information for ticket context and planning prompts. */
import { PROGRAM_PATH, type ProgramItem, parseProgramText } from '../program/model.js';
import { calculateProgramProgress } from '../program/progress.js';
import type { Storage } from '../storage/types.js';

const MAX_FILE_CHARS = 2_000_000;
const MAX_ITEMS = 8;
const MAX_SOURCES = 3;
const MAX_CONTEXT_CHARS = 3_000;
const UNREADABLE = `The program portfolio could not be read; program context is unavailable. Inspect .clara/${PROGRAM_PATH}.`;
const CHANGED =
  'The board changed while program context was read; program context is unavailable. Try again.';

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
): Promise<ProgramTicketContext> {
  const empty = { entries: [], omitted: 0 };
  if (ticketIds.length === 0) return empty;
  try {
    if ((await storage.version()) !== expectedVersion) return { ...empty, warning: CHANGED };
    const file = await storage.read(PROGRAM_PATH);
    if ((await storage.version()) !== expectedVersion) return { ...empty, warning: CHANGED };
    if (file === null) return empty;
    if (file.content.length > MAX_FILE_CHARS) return { ...empty, warning: UNREADABLE };
    const program = parseProgramText(file.content);
    const wanted = new Set(ticketIds);
    const matched = program.items.filter(
      (item) => item.ticket_id != null && wanted.has(item.ticket_id),
    );
    if (matched.length === 0) return empty;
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
        if (child.ticket_id !== item.ticket_id) {
          scopeComplete = false;
          break;
        }
        for (const grandchild of children.get(child.id) ?? []) pending.push(grandchild);
      }
      const text = JSON.stringify({
        ticket_id: item.ticket_id,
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
    return { entries, omitted: matched.length - entries.length };
  } catch {
    return { ...empty, warning: UNREADABLE };
  }
}
