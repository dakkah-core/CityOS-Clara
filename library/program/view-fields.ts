/** Pure Program Table sort keys shared with the browser; keep schemas in `view.ts`. */
export const PROGRAM_TABLE_SORT_KEYS = [
  'title',
  'kind',
  'status',
  'progress',
  'owner',
  'ticket',
] as const;

export type ProgramTableSortKey = (typeof PROGRAM_TABLE_SORT_KEYS)[number];
export type ProgramTableSortDirection = 'asc' | 'desc';
