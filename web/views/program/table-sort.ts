import type { ProgramItem } from '../../../library/program/model.js';
import type { ProgramProgress } from '../../../library/program/progress.js';
import type { ProjectedProgramItem } from '../../../library/program/projection.js';
import type { ProgramTableSort, ProgramTableSortKey } from '../../../library/program/view.js';
import { PROGRAM_TABLE_SORT_KEYS } from '../../../library/program/view-fields.js';

export type {
  ProgramTableSort,
  ProgramTableSortDirection,
  ProgramTableSortKey,
} from '../../../library/program/view.js';
export { PROGRAM_TABLE_SORT_KEYS };

export interface ParsedProgramTableSort {
  sort?: ProgramTableSort;
  invalid: boolean;
}

const tableKeys = new Set<string>(PROGRAM_TABLE_SORT_KEYS);
const textOrder = new Intl.Collator('en', {
  usage: 'sort',
  sensitivity: 'base',
  numeric: true,
});

/** Invalid URL state is ignored and should be removed by the caller. */
export function parseProgramTableSort(
  key: string | undefined,
  direction: string | undefined,
): ParsedProgramTableSort {
  if (key === undefined && direction === undefined) return { invalid: false };
  if (key === undefined || !tableKeys.has(key) || (direction !== 'asc' && direction !== 'desc')) {
    return { invalid: true };
  }
  return {
    sort: { key: key as ProgramTableSortKey, direction },
    invalid: false,
  };
}

/** First activation sorts ascending; activating the same key toggles its direction. */
export function nextProgramTableSort(
  current: ProgramTableSort | undefined,
  key: ProgramTableSortKey,
): ProgramTableSort {
  return {
    key,
    direction: current?.key === key && current.direction === 'asc' ? 'desc' : 'asc',
  };
}

function compareStableId(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function valueFor(
  item: ProgramItem,
  key: ProgramTableSortKey,
  projection: ReadonlyMap<string, ProjectedProgramItem>,
  progress: Readonly<Record<string, ProgramProgress>>,
): string | number | null {
  const link = projection.get(item.id);
  const ticket =
    link?.ticket !== undefined &&
    (link.state === 'resolved_live' || link.state === 'resolved_archived')
      ? link.ticket
      : undefined;

  switch (key) {
    case 'title':
      // The caller passes displayed Program items, whose title is live for resolved links.
      return item.title;
    case 'kind':
      return item.kind;
    case 'status':
      if (ticket !== undefined) return ticket.status;
      return item.ticket_id != null && item.status != null
        ? `Recorded snapshot: ${item.status}`
        : (item.status ?? null);
    case 'progress':
      return progress[item.id]?.value ?? null;
    case 'owner':
      if (ticket !== undefined) return ticket.assignee ?? null;
      return item.ticket_id != null && item.owner != null
        ? `Recorded snapshot: ${item.owner}`
        : (item.owner ?? null);
    case 'ticket':
      return item.ticket_id?.trim() || null;
  }
}

function compareKnown(a: string | number, b: string | number): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return textOrder.compare(String(a), String(b));
}

/**
 * Sorts only the already-selected table rows. Unknown values remain last in both directions;
 * equal values always use ascending Program ID as the stable tie-breaker.
 */
export function sortProgramTableItems(
  items: readonly ProgramItem[],
  projection: ReadonlyMap<string, ProjectedProgramItem>,
  progress: Readonly<Record<string, ProgramProgress>>,
  sort: ProgramTableSort | undefined,
): ProgramItem[] {
  if (sort === undefined) return [...items];
  return items
    .map((item, index) => ({ item, index, value: valueFor(item, sort.key, projection, progress) }))
    .sort((a, b) => {
      const aUnknown = a.value === null || (typeof a.value === 'string' && a.value.trim() === '');
      const bUnknown = b.value === null || (typeof b.value === 'string' && b.value.trim() === '');
      if (aUnknown !== bUnknown) return aUnknown ? 1 : -1;
      if (!aUnknown && !bUnknown) {
        const primary = compareKnown(a.value as string | number, b.value as string | number);
        if (primary !== 0) return sort.direction === 'asc' ? primary : -primary;
      }
      return compareStableId(a.item.id, b.item.id) || a.index - b.index;
    })
    .map(({ item }) => item);
}
