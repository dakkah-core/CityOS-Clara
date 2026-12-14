import type { Program, ProgramItem } from './model.js';
import {
  calculateProgramProgress,
  formatProgramProgress,
  type ProgressReason,
} from './progress.js';
import type { ProjectedProgramItem } from './projection.js';

export const PROGRAM_QUERY_LIMIT = 2_000;

export const PROGRAM_QUERY_FIELDS = [
  'program.id',
  'program.title',
  'program.kind',
  'program.status',
  'program.health',
  'program.owner',
  'program.progress',
  'program.schedule',
  'program.source',
  'program.relationship',
  'program.progress_recorded',
  'ticket.id',
  'ticket.title',
  'ticket.type',
  'ticket.status',
  'ticket.priority',
  'ticket.assignee',
] as const;

export type ProgramQueryField = (typeof PROGRAM_QUERY_FIELDS)[number];

export type ProgramQueryUnknown =
  | {
      kind: 'ticket';
      state: ProjectedProgramItem['state'] | 'not_projected';
      reason?: NonNullable<ProjectedProgramItem['reason']>;
    }
  | { kind: 'progress'; reason: ProgressReason };

interface Term {
  field?: ProgramQueryField;
  value: string;
}

interface ParsedQuery {
  terms: Term[];
  error?: string;
}

type Truth = 'match' | 'no_match' | 'unknown';

export interface ProgramSelection {
  valid: boolean;
  error?: string;
  query: string;
  /** All known matches, in portfolio order. */
  matches: ProgramItem[];
  matchIds: ReadonlySet<string>;
  /** Items whose requested ticket or effective progress facts remain unknown. */
  unknownIds: ReadonlySet<string>;
  /** Stable reasons for each unknown candidate, without filesystem paths. */
  unknownReasons: ReadonlyMap<string, readonly ProgramQueryUnknown[]>;
  /** Search results can come from Program-owned facts, resolved ticket facts, or both. */
  matchSources: ReadonlyMap<string, ReadonlySet<'program' | 'ticket'>>;
}

interface PreparedItem {
  fields: Partial<Record<ProgramQueryField, readonly string[] | undefined>>;
  unknownFields: Partial<Record<ProgramQueryField, ProgramQueryUnknown>>;
  programText: readonly string[];
  ticketText: readonly string[];
  freeTextUnknown: boolean;
  freeTextUnknownReason?: ProgramQueryUnknown;
}

function parseQuery(query: string): ParsedQuery {
  if (query.length > PROGRAM_QUERY_LIMIT) {
    return { terms: [], error: `Program search is limited to ${PROGRAM_QUERY_LIMIT} characters.` };
  }
  const terms: Term[] = [];
  const fields = new Set<string>(PROGRAM_QUERY_FIELDS);
  let index = 0;
  while (index < query.length) {
    while (/\s/.test(query[index] ?? '')) index += 1;
    if (index >= query.length) break;

    const start = index;
    while (index < query.length && !/[\s:]/.test(query[index] ?? '')) index += 1;
    let field: ProgramQueryField | undefined;
    if (query[index] === ':') {
      const candidate = query.slice(start, index).toLowerCase();
      index += 1;
      if (!fields.has(candidate)) {
        return {
          terms,
          error: `Unknown Program search field “${candidate}”. Use one of ${PROGRAM_QUERY_FIELDS.join(', ')}.`,
        };
      }
      field = candidate as ProgramQueryField;
    } else {
      index = start;
    }

    let value = '';
    if (query[index] === '"') {
      index += 1;
      const valueStart = index;
      while (index < query.length && query[index] !== '"') index += 1;
      if (index >= query.length)
        return { terms, error: 'Close the quoted search value with a double quote.' };
      value = query.slice(valueStart, index);
      index += 1;
      if (index < query.length && !/\s/.test(query[index] ?? '')) {
        return { terms, error: 'Put a space after a quoted search value.' };
      }
    } else {
      const valueStart = index;
      while (index < query.length && !/\s/.test(query[index] ?? '')) index += 1;
      value = query.slice(valueStart, index);
    }
    if (value.trim() === '') return { terms, error: 'Search terms cannot be empty.' };
    terms.push({ ...(field === undefined ? {} : { field }), value: value.toLowerCase() });
  }
  return { terms };
}

/** Check syntax and length before a caller reads or evaluates a board. */
export function programQueryError(query: string): string | undefined {
  return parseQuery(query).error;
}

function ticketIsResolved(link: ProjectedProgramItem | undefined): boolean {
  return (
    link?.ticket !== undefined &&
    (link.state === 'resolved_live' || link.state === 'resolved_archived')
  );
}

function prepareItems(
  program: Program,
  projection: readonly ProjectedProgramItem[],
): Map<string, PreparedItem> {
  const links = new Map(projection.map((entry) => [entry.item_id, entry]));
  const sources = new Map(program.sources.map((source) => [source.id, source]));
  const relations = new Map<string, string[]>();
  for (const relation of program.relationships) {
    const values = [relation.id, relation.kind, relation.from_id, relation.to_id];
    for (const id of new Set([relation.from_id, relation.to_id])) {
      const current = relations.get(id) ?? [];
      current.push(...values);
      relations.set(id, current);
    }
  }
  const prepared = new Map<string, PreparedItem>();
  const progressById = calculateProgramProgress(program);
  for (const item of program.items) {
    const linked = item.ticket_id != null && item.ticket_id.trim() !== '';
    const link = links.get(item.id);
    const ticket = ticketIsResolved(link) ? link?.ticket : undefined;
    const ticketUnknown: ProgramQueryUnknown | undefined =
      linked && ticket === undefined
        ? {
            kind: 'ticket',
            state: link?.state ?? 'not_projected',
            ...(link?.reason === undefined ? {} : { reason: link.reason }),
          }
        : undefined;
    const sourceValues = (item.source_ids ?? []).flatMap((id) => {
      const source = sources.get(id);
      return source === undefined
        ? [id]
        : [
            source.id,
            source.title,
            source.owner ?? '',
            source.uri ?? '',
            source.revision ?? '',
            source.observed_at ?? '',
            source.classification ?? '',
          ];
    });
    const relationshipValues = relations.get(item.id) ?? [];
    const recordedProgress =
      item.progress == null ? undefined : [String(item.progress), `${item.progress}%`];
    const effectiveProgress = progressById[item.id];
    const progressValues =
      effectiveProgress === undefined || effectiveProgress.value === null
        ? undefined
        : [formatProgramProgress(effectiveProgress)];
    const schedule = [item.schedule_state ?? '', item.start_date ?? '', item.due_date ?? ''];
    const knownProgressText =
      effectiveProgress === undefined || effectiveProgress.value === null
        ? []
        : [formatProgramProgress(effectiveProgress)];
    const programText = [
      item.id,
      item.kind,
      item.health ?? '',
      item.child_inventory,
      item.parent_id ?? '',
      ...knownProgressText,
      ...(recordedProgress ?? []),
      ...schedule,
      ...sourceValues,
      ...relationshipValues,
      item.ticket_id ?? '',
      ...(linked ? [] : [item.title, item.status ?? '', item.owner ?? '']),
    ];
    const ticketText =
      ticket === undefined
        ? []
        : [
            ticket.id,
            ticket.title,
            ticket.type,
            ticket.status,
            ticket.priority,
            ticket.assignee ?? '',
          ];
    const fields: Partial<Record<ProgramQueryField, readonly string[] | undefined>> = {
      'program.id': [item.id],
      'program.title': linked ? [] : [item.title],
      'program.kind': [item.kind],
      'program.status': linked ? [] : item.status === undefined ? [] : [item.status],
      'program.health': item.health === undefined ? [] : [item.health],
      'program.owner': linked ? [] : item.owner == null ? [] : [item.owner],
      'program.progress': progressValues,
      'program.schedule': schedule,
      'program.source': sourceValues,
      'program.relationship': relationshipValues,
      'program.progress_recorded': recordedProgress,
      'ticket.id': item.ticket_id == null ? [] : [item.ticket_id, ticket?.id ?? ''],
      'ticket.title': !linked ? [] : ticket === undefined ? undefined : [ticket.title],
      'ticket.type': !linked ? [] : ticket === undefined ? undefined : [ticket.type],
      'ticket.status': !linked ? [] : ticket === undefined ? undefined : [ticket.status],
      'ticket.priority': !linked ? [] : ticket === undefined ? undefined : [ticket.priority],
      'ticket.assignee': !linked
        ? []
        : ticket === undefined
          ? undefined
          : ticket.assignee == null
            ? []
            : [ticket.assignee],
    };
    const unknownFields: Partial<Record<ProgramQueryField, ProgramQueryUnknown>> = {};
    for (const field of [
      'ticket.title',
      'ticket.type',
      'ticket.status',
      'ticket.priority',
      'ticket.assignee',
    ] as const) {
      if (fields[field] === undefined && ticketUnknown !== undefined) {
        unknownFields[field] = ticketUnknown;
      }
    }
    if (progressValues === undefined) {
      unknownFields['program.progress'] = {
        kind: 'progress',
        reason: effectiveProgress?.reason ?? 'missing_progress',
      };
    }
    if (recordedProgress === undefined) {
      unknownFields['program.progress_recorded'] = { kind: 'progress', reason: 'missing_progress' };
    }
    prepared.set(item.id, {
      fields,
      unknownFields,
      programText,
      ticketText,
      freeTextUnknown: linked && ticket === undefined,
      ...(ticketUnknown === undefined ? {} : { freeTextUnknownReason: ticketUnknown }),
    });
  }
  return prepared;
}

function evaluate(
  terms: readonly Term[],
  item: PreparedItem,
): {
  truth: Truth;
  sources: Set<'program' | 'ticket'>;
  unknownReasons: ProgramQueryUnknown[];
} {
  let unknown = false;
  const matchSources = new Set<'program' | 'ticket'>();
  const unknownReasons = new Map<string, ProgramQueryUnknown>();
  const recordUnknown = (reason: ProgramQueryUnknown | undefined) => {
    if (reason !== undefined) unknownReasons.set(JSON.stringify(reason), reason);
  };
  for (const term of terms) {
    if (term.field === undefined) {
      const programMatch = item.programText.some((value) =>
        value.toLowerCase().includes(term.value),
      );
      const ticketMatch = item.ticketText.some((value) => value.toLowerCase().includes(term.value));
      if (programMatch) matchSources.add('program');
      if (ticketMatch) matchSources.add('ticket');
      if (programMatch || ticketMatch) continue;
      if (item.freeTextUnknown) {
        unknown = true;
        recordUnknown(item.freeTextUnknownReason);
      } else return { truth: 'no_match', sources: matchSources, unknownReasons: [] };
      continue;
    }
    const values = item.fields[term.field];
    if (values === undefined) {
      unknown = true;
      recordUnknown(item.unknownFields[term.field]);
      continue;
    }
    if (!values.some((value) => value.toLowerCase().includes(term.value))) {
      return { truth: 'no_match', sources: matchSources, unknownReasons: [] };
    }
    matchSources.add(
      term.field.startsWith('ticket.') && term.field !== 'ticket.id' ? 'ticket' : 'program',
    );
  }
  return {
    truth: unknown ? 'unknown' : 'match',
    sources: matchSources,
    unknownReasons: [...unknownReasons.values()],
  };
}

/**
 * Search the complete loaded Program file, never just the first projected-ticket page.
 * Ticket-specific values are searchable only when the selected-board projection resolved them.
 * Unknown links are reported separately instead of being treated as false matches.
 */
export function selectProgramItems(input: {
  program: Program;
  projection: readonly ProjectedProgramItem[];
  query: string;
}): ProgramSelection {
  const { program, query } = input;
  const parsed = parseQuery(query);
  if (parsed.error !== undefined) {
    const matchIds = new Set(program.items.map((item) => item.id));
    return {
      valid: false,
      error: parsed.error,
      query,
      matches: program.items,
      matchIds,
      unknownIds: new Set(),
      unknownReasons: new Map(),
      matchSources: new Map(),
    };
  }

  const prepared = prepareItems(program, input.projection);
  const matches: ProgramItem[] = [];
  const matchIds = new Set<string>();
  const unknownIds = new Set<string>();
  const unknownReasons = new Map<string, readonly ProgramQueryUnknown[]>();
  const matchSources = new Map<string, ReadonlySet<'program' | 'ticket'>>();
  for (const item of program.items) {
    const result = evaluate(
      parsed.terms,
      prepared.get(item.id) ?? {
        fields: {},
        unknownFields: {},
        programText: [],
        ticketText: [],
        freeTextUnknown: false,
      },
    );
    if (result.truth === 'match') {
      matches.push(item);
      matchIds.add(item.id);
      matchSources.set(item.id, result.sources);
    } else if (result.truth === 'unknown') {
      unknownIds.add(item.id);
      unknownReasons.set(item.id, result.unknownReasons);
    }
  }
  return {
    valid: true,
    query,
    matches,
    matchIds,
    unknownIds,
    unknownReasons,
    matchSources,
  };
}

/** Render a short, path-free explanation for a query result that could not be decided. */
export function formatProgramQueryUnknown(unknown: ProgramQueryUnknown): string {
  if (unknown.kind === 'progress') {
    return formatProgramProgress({
      value: null,
      reason: unknown.reason,
      child_count: 0,
      total_weight: null,
    }).replace(/^Unknown — /u, '');
  }
  const projectionReasons: Partial<Record<NonNullable<ProjectedProgramItem['reason']>, string>> = {
    invalid_ticket_id: 'ticket reference has an invalid ID',
    foreign_board_reference: 'ticket reference belongs to another board',
    not_found_in_selected_board: 'ticket was not found in the selected board',
    ticket_file_unreadable: 'ticket file could not be read',
    ticket_file_unavailable: 'ticket file is unavailable',
    duplicate_live_archive_files: 'live and archived ticket files are ambiguous',
    ticket_file_appeared_after_snapshot: 'ticket changed after the board snapshot',
    ticket_file_changed_since_snapshot: 'ticket changed since the board snapshot',
    ticket_file_changed_during_projection: 'ticket changed during projection',
  };
  if (unknown.reason !== undefined)
    return projectionReasons[unknown.reason] ?? 'ticket is unresolved';
  if (unknown.state === 'not_projected') return 'ticket is outside the 200-item projection';
  return `ticket link is ${unknown.state}`;
}
