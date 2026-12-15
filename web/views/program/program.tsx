/** A file-backed portfolio view. The operation supplies real data; this view invents none. */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type {
  Program,
  ProgramItem,
  ProgramRelationship,
  ProgramSource,
} from '../../../library/program/model.js';
import { calculateProgramProgress } from '../../../library/program/progress.js';
import { formatProgramQueryUnknown } from '../../../library/program/query.js';
import type { CallError, TicketDetail } from '../../client/types.js';
import { Button, EmptyState, Skeleton } from '../../components/ui.js';
import { isAgent } from '../../lib/format.js';
import { canChange, useClara } from '../../state/context.js';
import { formatRoute } from '../../state/router.js';
import { isRefusal } from '../../state/store.js';
import { ProgramAssistant } from './assistant.js';
import {
  type Draft,
  type ProgramReading,
  programDraftsFor,
  type RelationshipDraft,
  type SourceDraft,
} from './drafts.js';
import { putRelationship, putSource } from './edit.js';
import { hierarchyOf, type ProgramNode, progressText } from './facts.js';
import { ProgramMap } from './map.js';
import { selectMapBranches } from './map-branches.js';
import { MAP_NODE_LIMIT, type Viewport } from './map-facts.js';
import css from './program.module.css';
import { hierarchyProgramForSelection, selectProgramItems } from './query.js';
import { SavedProgramViews } from './saved-views.js';
import { ProgramSchedule } from './schedule.js';
import { dateMillis } from './schedule-facts.js';
import {
  nextProgramTableSort,
  type ProgramTableSortKey,
  parseProgramTableSort,
  sortProgramTableItems,
} from './table-sort.js';
import { LinkedTicketEdit } from './ticket-edit.js';
import { type ProgramImportReview, ProgramTransfer, transferFor } from './transfer.js';

type ProgressMap = ReturnType<typeof calculateProgramProgress>;

function projectionText(item: ProgramReading['items'][number] | undefined): string {
  if (item === undefined) return 'Not checked (projection limit)';
  if (item.state === 'unlinked') return 'No Clara ticket linked';
  if (item.state === 'resolved_live') return 'Resolved in selected board';
  if (item.state === 'resolved_archived') return 'Archived ticket in selected board';
  if (item.state === 'missing') return 'Ticket not found in selected board';
  if (item.state === 'ambiguous') return 'Multiple ticket files in selected board';
  if (item.state === 'unreadable') return 'Ticket file could not be parsed';
  if (item.state === 'unavailable') return 'Ticket file could not be checked';
  if (item.state === 'stale') return 'Ticket changed during this projection';
  if (item.reason === 'foreign_board_reference') return 'Ticket belongs to another board';
  return 'Ticket ID is malformed';
}

function SourcePicker({
  sources,
  selected,
  onChange,
  disabled,
}: {
  sources: ProgramSource[];
  selected: string[];
  onChange(next: string[]): void;
  disabled: boolean;
}) {
  return (
    <fieldset disabled={disabled}>
      <legend>Source references</legend>
      {sources.length === 0 ? (
        <p class={css.muted}>No sources recorded. Add a source first.</p>
      ) : (
        sources.map((source) => (
          <label key={source.id} class={css.sourceChoice}>
            <input
              type="checkbox"
              checked={selected.includes(source.id)}
              onChange={(event) =>
                onChange(
                  event.currentTarget.checked
                    ? [...selected, source.id]
                    : selected.filter((id) => id !== source.id),
                )
              }
            />
            {source.title} ({source.id})
          </label>
        ))
      )}
    </fieldset>
  );
}

function TreeNode({
  node,
  selected,
  onSelect,
  progress,
  expanded,
  toggle,
  path,
  matchedIds,
  autoExpandedIds,
}: {
  node: ProgramNode;
  selected: string | undefined;
  onSelect(id: string): void;
  progress: ProgressMap;
  expanded: ReadonlySet<string>;
  toggle(id: string): void;
  path: ReadonlySet<string>;
  matchedIds: ReadonlySet<string>;
  autoExpandedIds: ReadonlySet<string>;
}) {
  const { item, children } = node;
  if (path.has(item.id)) return <li>Hierarchy cycle at {item.id}; inspect the source.</li>;
  const next = new Set(path).add(item.id);
  const searchExpanded = autoExpandedIds.has(item.id);
  const open = expanded.has(item.id) || searchExpanded;
  return (
    <li>
      <div class={css.row}>
        {children.length > 0 && searchExpanded ? (
          <span class={css.muted}>Search path open</span>
        ) : children.length > 0 ? (
          <Button
            size="sm"
            kind="quiet"
            aria-expanded={open}
            aria-label={`${open ? 'Collapse' : 'Expand'} ${item.title}`}
            onClick={() => toggle(item.id)}
          >
            {open ? '−' : '+'}
          </Button>
        ) : null}
        <Button
          class={css.item}
          size="sm"
          kind={selected === item.id ? 'secondary' : 'quiet'}
          aria-pressed={selected === item.id}
          onClick={() => onSelect(item.id)}
        >
          {matchedIds.has(item.id) ? '' : 'Ancestor context · '}
          {item.title} · {progressText(progress[item.id])}
        </Button>
      </div>
      {open && children.length > 0 ? (
        <ul class={css.list} aria-label={`Children of ${item.title}`}>
          {children.map((child) => (
            <TreeNode
              key={child.item.id}
              node={child}
              selected={selected}
              onSelect={onSelect}
              progress={progress}
              expanded={expanded}
              toggle={toggle}
              path={next}
              matchedIds={matchedIds}
              autoExpandedIds={autoExpandedIds}
            />
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function initialDraft(reading: ProgramReading, item?: ProgramItem): Draft {
  return {
    base: reading.program,
    version: reading.portfolio_file_tag,
    boardVersion: reading.board_version,
    editing: item?.id,
    id: item?.id ?? '',
    title: item?.title ?? '',
    kind: item?.kind ?? 'task',
    parent: item?.parent_id ?? '',
    status: item?.status ?? '',
    owner: item?.owner ?? '',
    inventory: item?.child_inventory ?? 'unknown',
    progress: item?.progress == null ? '' : String(item.progress),
    weight: item === undefined ? '1' : item.weight == null ? '' : String(item.weight),
    ticket: item?.ticket_id ?? '',
    resolvedTicketId: item?.ticket_id ?? '',
    resolvedTicketArchived:
      item !== undefined &&
      reading.items.find((entry) => entry.item_id === item.id)?.ticket?.archived === true,
    sourceIds: item?.source_ids ?? [],
    scheduleState: item?.schedule_state ?? 'unknown',
    startDate: item?.start_date ?? '',
    dueDate: item?.due_date ?? '',
    scheduleEdited: false,
  };
}

function initialSource(reading: ProgramReading, source?: ProgramSource): SourceDraft {
  return {
    base: reading.program,
    version: reading.portfolio_file_tag,
    boardVersion: reading.board_version,
    editing: source?.id,
    id: source?.id ?? '',
    title: source?.title ?? '',
    owner: source?.owner ?? '',
    uri: source?.uri ?? '',
    revision: source?.revision ?? '',
    observed: source?.observed_at ?? '',
    classification: source?.classification ?? '',
  };
}

function initialRelationship(
  reading: ProgramReading,
  selected?: string,
  relation?: ProgramRelationship,
): RelationshipDraft {
  return {
    base: reading.program,
    version: reading.portfolio_file_tag,
    boardVersion: reading.board_version,
    editing: relation?.id,
    id: relation?.id ?? '',
    from: relation?.from_id ?? selected ?? '',
    to: relation?.to_id ?? '',
    kind: relation?.kind ?? '',
    sourceIds: relation?.source_ids ?? [],
  };
}

export function ProgramView() {
  const clara = useClara();
  const [again, setAgain] = useState(0);
  const draftStore = programDraftsFor(clara.ui);
  const [reading, setReading] = useState<ProgramReading | undefined>(
    () => draftStore.peek().reading,
  );
  const [problem, setProblem] = useState<CallError>();
  const [loading, setLoading] = useState(true);
  const [observation, setObservation] = useState(0);
  const version = clara.store.board.value?.version ?? '';
  useEffect(() => {
    let current = true;
    setLoading(true);
    void clara.store.read<ProgramReading>('program.project', {}).then((answer) => {
      if (!current) return;
      if (isRefusal(answer)) setProblem(answer);
      else {
        setReading(answer);
        setObservation((n) => n + 1);
        draftStore.value = { ...draftStore.peek(), reading: answer };
        setProblem(undefined);
      }
      setLoading(false);
    });
    return () => {
      current = false;
    };
  }, [clara.store, draftStore, version, again]);
  if (reading === undefined && problem === undefined)
    return (
      <div class={css.page} aria-busy="true">
        <Skeleton />
        <p>Loading program…</p>
      </div>
    );
  if (
    problem !== undefined &&
    (reading === undefined || problem.status === 401 || problem.status === 403)
  )
    return (
      <div class={css.page}>
        <EmptyState
          title={problem.message}
          action={<Button onClick={() => setAgain((n) => n + 1)}>Try again</Button>}
        >
          {problem.hint}
        </EmptyState>
      </div>
    );
  if (reading === undefined) return null;
  return (
    <>
      {problem === undefined ? null : (
        <div class={css.page} role="alert">
          <p>
            Could not refresh the portfolio: {problem.message} {problem.hint} The last successful
            reading and any draft are still shown; saving is paused.
          </p>
          <Button onClick={() => setAgain((n) => n + 1)}>Try again</Button>
        </div>
      )}
      {loading ? (
        <p class={css.muted} role="status">
          Refreshing the portfolio; drafts are kept.
        </p>
      ) : null}
      <Workspace
        reading={reading}
        observation={observation}
        fresh={!loading && problem === undefined}
        refresh={() => setAgain((n) => n + 1)}
      />
    </>
  );
}

function Workspace({
  reading,
  observation,
  fresh,
  refresh,
}: {
  reading: ProgramReading;
  observation: number;
  fresh: boolean;
  refresh(): void;
}) {
  const clara = useClara();
  const route = clara.router.route.value;
  const query = route.params.q ?? '';
  const parsedTableSort = parseProgramTableSort(
    route.params.programSort,
    route.params.programSortDir,
  );
  const tableSort = parsedTableSort.sort;
  useEffect(() => {
    if (parsedTableSort.invalid) {
      clara.router.setParams({ programSort: '', programSortDir: '' });
    }
  }, [
    clara.router,
    route.params.programSort,
    route.params.programSortDir,
    parsedTableSort.invalid,
  ]);
  const program = reading.program;
  const projectionByItem = useMemo(
    () => new Map(reading.items.map((item) => [item.item_id, item])),
    [reading.items],
  );
  const displayProgram = useMemo(() => {
    const items = program.items.map((item) => {
      const projected = projectionByItem.get(item.id);
      if (projected?.ticket === undefined) return item;
      return {
        ...item,
        title: projected.ticket.title,
        status: projected.ticket.status,
        owner: projected.ticket.assignee,
      };
    });
    return { ...program, items };
  }, [program, projectionByItem]);
  const selection = useMemo(
    () => selectProgramItems({ program, projection: reading.items, query }),
    [program, reading.items, query],
  );
  const autoExpandedIds =
    !selection.valid || query.trim() === '' ? new Set<string>() : selection.ancestorIds;
  const unknownItems = useMemo(
    () => program.items.filter((entry) => selection.unknownIds.has(entry.id)),
    [program.items, selection.unknownIds],
  );
  const unknownCount = selection.unknownIds.size;
  const unknownNoun = unknownCount === 1 ? 'item' : 'items';
  const unknownMatchText =
    unknownCount === 1 ? 'and is not counted as a match.' : 'and are not counted as matches.';
  const [mapCollapsed, setMapCollapsed] = useState<ReadonlySet<string>>(new Set());
  const [mapFocus, setMapFocus] = useState<string>();
  const mapSelection = useMemo(
    () =>
      selectMapBranches(
        displayProgram,
        selection,
        mapCollapsed,
        mapFocus,
        query.trim() !== '',
        MAP_NODE_LIMIT,
        route.params.programItem,
      ),
    [displayProgram, selection, mapCollapsed, mapFocus, query, route.params.programItem],
  );
  const hierarchyProgram = useMemo(
    () => hierarchyProgramForSelection(displayProgram, selection),
    [displayProgram, selection],
  );
  const matchingDisplayProgram = useMemo(
    () => ({
      ...displayProgram,
      items: displayProgram.items.filter((entry) => selection.matchIds.has(entry.id)),
      relationships: displayProgram.relationships.filter(
        (relation) =>
          selection.matchIds.has(relation.from_id) && selection.matchIds.has(relation.to_id),
      ),
    }),
    [displayProgram, selection],
  );
  const omittedScheduleRelationships =
    displayProgram.relationships.length - matchingDisplayProgram.relationships.length;
  const matchingProgramFactItems = [...selection.matchSources.values()].filter((sources) =>
    sources.has('program'),
  ).length;
  const matchingTicketFactItems = [...selection.matchSources.values()].filter((sources) =>
    sources.has('ticket'),
  ).length;
  const boardStoreVersion = clara.store.board.value?.version ?? '';
  const projectionFresh = fresh && reading.board_version === boardStoreVersion;
  const writable = canChange(clara) && !isAgent(clara.store.me.value);
  const canSave = writable && projectionFresh;
  const [view, setView] = useState<'map' | 'hierarchy' | 'table' | 'schedule'>('map');
  const [mapViewport, setMapViewport] = useState<Viewport>();
  useEffect(() => setMapViewport(undefined), [query]);
  const focusMap = (id: string | undefined) => {
    setMapFocus(id);
    if (id !== undefined)
      setMapCollapsed((old) => {
        const next = new Set(old);
        next.delete(id);
        return next;
      });
    setMapViewport(undefined);
  };
  const toggleMap = (id: string) => {
    setMapCollapsed((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setMapViewport(undefined);
  };
  const heading = useRef<HTMLHeadingElement>(null);
  const editorInput = useRef<HTMLInputElement>(null);
  const [focusEditor, setFocusEditor] = useState(false);
  const requestedProgramItem = route.params.programItem;
  const selected = program.items.find((entry) => entry.id === requestedProgramItem)?.id;
  const selectItem = (id: string | undefined) => {
    clara.router.setParams({ programItem: id ?? '' });
  };
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const draftStore = programDraftsFor(clara.ui);
  const { draft, sourceDraft, relationshipDraft, saving, error } = draftStore.value;
  const setDraft = (
    update: Draft | undefined | ((old: Draft | undefined) => Draft | undefined),
  ) => {
    const old = draftStore.peek();
    draftStore.value = { ...old, draft: typeof update === 'function' ? update(old.draft) : update };
  };
  const setSourceDraft = (
    update: SourceDraft | undefined | ((old: SourceDraft | undefined) => SourceDraft | undefined),
  ) => {
    const old = draftStore.peek();
    draftStore.value = {
      ...old,
      sourceDraft: typeof update === 'function' ? update(old.sourceDraft) : update,
    };
  };
  const setRelationshipDraft = (
    update:
      | RelationshipDraft
      | undefined
      | ((old: RelationshipDraft | undefined) => RelationshipDraft | undefined),
  ) => {
    const old = draftStore.peek();
    draftStore.value = {
      ...old,
      relationshipDraft: typeof update === 'function' ? update(old.relationshipDraft) : update,
    };
  };
  const setSaving = (next: boolean) => {
    draftStore.value = { ...draftStore.peek(), saving: next };
  };
  const setError = (next: string | undefined) => {
    draftStore.value = { ...draftStore.peek(), error: next };
  };
  const editing =
    draft !== undefined || sourceDraft !== undefined || relationshipDraft !== undefined;
  const transfer = transferFor(clara.ui).value;
  const transferActive = transfer.text !== undefined || transfer.pending !== undefined;
  useEffect(() => {
    if (!focusEditor || !editing || saving) return;
    editorInput.current?.focus();
    setFocusEditor(false);
  }, [focusEditor, editing, saving]);
  const draftVersion =
    draft !== undefined
      ? draft.version
      : sourceDraft !== undefined
        ? sourceDraft.version
        : relationshipDraft?.version;
  const draftBoardVersion =
    draft !== undefined
      ? draft.boardVersion
      : sourceDraft !== undefined
        ? sourceDraft.boardVersion
        : relationshipDraft?.boardVersion;
  const stale =
    editing &&
    (draftVersion !== reading.portfolio_file_tag || draftBoardVersion !== reading.board_version);
  const editingItem =
    draft?.editing === undefined
      ? undefined
      : program.items.find((entry) => entry.id === draft.editing);
  const linkedFieldsReadOnly = draft !== undefined && draft.ticket.trim() !== '';
  const originalTicketId = editingItem?.ticket_id ?? '';
  const needsTicketResolution =
    draft !== undefined &&
    draft.ticket.trim() !== '' &&
    draft.ticket.trim() !== originalTicketId &&
    draft.resolvedTicketId !== draft.ticket.trim();
  const roots = useMemo(() => hierarchyOf(hierarchyProgram), [hierarchyProgram]);
  const allRoots = useMemo(() => hierarchyOf(displayProgram), [displayProgram]);
  const progress = useMemo(() => calculateProgramProgress(program), [program]);
  const tableItems = useMemo(
    () =>
      sortProgramTableItems(matchingDisplayProgram.items, projectionByItem, progress, tableSort),
    [
      matchingDisplayProgram.items,
      projectionByItem,
      progress,
      tableSort?.key,
      tableSort?.direction,
    ],
  );
  const item = program.items.find((entry) => entry.id === selected);
  const displayedItem = displayProgram.items.find((entry) => entry.id === selected);
  const itemProjection = item === undefined ? undefined : projectionByItem.get(item.id);
  const tableColumn = (key: ProgramTableSortKey, label: string) => {
    const active = tableSort?.key === key;
    const direction = active ? tableSort.direction : undefined;
    return (
      <th
        scope="col"
        aria-sort={
          direction === undefined ? undefined : direction === 'asc' ? 'ascending' : 'descending'
        }
      >
        <Button
          size="sm"
          kind="quiet"
          aria-label={`Sort by ${label}${direction === undefined ? '' : `, currently ${direction === 'asc' ? 'ascending' : 'descending'}`}`}
          onClick={() => {
            const next = nextProgramTableSort(tableSort, key);
            clara.router.setParams({ programSort: next.key, programSortDir: next.direction });
          }}
        >
          {label}{' '}
          <span aria-hidden="true">
            {direction === undefined ? '↕' : direction === 'asc' ? '↑' : '↓'}
          </span>
        </Button>
      </th>
    );
  };
  const selectedSources = (item?.source_ids ?? []).map((id) =>
    program.sources.find((source) => source.id === id),
  );
  const relations =
    item === undefined
      ? []
      : program.relationships.filter(
          (relation) => relation.from_id === item.id || relation.to_id === item.id,
        );
  const change = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((old) => (old === undefined ? undefined : { ...old, [key]: value }));
  const changeSource = <K extends keyof SourceDraft>(key: K, value: SourceDraft[K]) =>
    setSourceDraft((old) => (old === undefined ? undefined : { ...old, [key]: value }));
  const changeRelationship = <K extends keyof RelationshipDraft>(
    key: K,
    value: RelationshipDraft[K],
  ) => setRelationshipDraft((old) => (old === undefined ? undefined : { ...old, [key]: value }));
  const openEditor = (edit?: ProgramItem) => {
    setError(undefined);
    setDraft(initialDraft(reading, edit));
    setFocusEditor(true);
  };
  const toggle = (id: string) =>
    setExpanded((old) => {
      const next = new Set(old);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const resolveTicket = async () => {
    if (draft === undefined || saving || draft.ticket.trim() === '') return;
    const requestedId = draft.ticket.trim();
    setSaving(true);
    setError(undefined);
    const result = await clara.store.read<TicketDetail>('ticket.get', { id: requestedId });
    setSaving(false);
    if (isRefusal(result)) {
      setError(
        `Could not resolve ${requestedId} in the selected board. ${result.message} ${result.hint}`,
      );
      return;
    }
    setDraft((current) =>
      current === undefined
        ? undefined
        : {
            ...current,
            ticket: result.ticket.id,
            resolvedTicketId: result.ticket.id,
            resolvedTicketArchived: result.archived,
            title: result.ticket.title,
            status: result.ticket.status,
            owner: result.ticket.assignee ?? '',
          },
    );
  };
  const save = async () => {
    if (draft === undefined || draftStore.peek().saving || !canSave) return;
    const id = draft.id.trim();
    const title = draft.title.trim();
    const kind = draft.kind.trim();
    const original = draft.base.items.find((entry) => entry.id === draft.editing);
    const requestedTicketId = draft.ticket.trim();
    const savedTicketId = original?.ticket_id ?? '';
    if (
      requestedTicketId !== '' &&
      requestedTicketId !== savedTicketId &&
      draft.resolvedTicketId !== requestedTicketId
    ) {
      setError(
        'Resolve this ticket in the selected board before saving the link. Remove the link to save this as standalone work.',
      );
      return;
    }
    const percentage = draft.progress.trim() === '' ? null : Number(draft.progress);
    const weight = draft.weight.trim() === '' ? null : Number(draft.weight);
    const startDate = draft.startDate || null;
    const dueDate = draft.dueDate || null;
    if (
      (startDate !== null && dateMillis(startDate) === undefined) ||
      (dueDate !== null && dateMillis(dueDate) === undefined) ||
      (startDate !== null && dueDate !== null && startDate > dueDate)
    ) {
      setError('Enter valid dates, with the start no later than the due date.');
      return;
    }
    if (
      (draft.scheduleState === 'unscheduled' && (startDate !== null || dueDate !== null)) ||
      (draft.scheduleState === 'scheduled' && startDate === null && dueDate === null)
    ) {
      setError('An unscheduled item cannot have dates; a scheduled item needs at least one date.');
      return;
    }
    if (
      !id ||
      !title ||
      !kind ||
      (percentage !== null &&
        (!Number.isFinite(percentage) || percentage < 0 || percentage > 100)) ||
      (weight !== null && (!Number.isFinite(weight) || weight <= 0))
    ) {
      setError(
        'Enter an ID, title and kind; progress must be 0–100 and weight must be greater than zero.',
      );
      return;
    }
    if (draft.editing === undefined && draft.base.items.some((entry) => entry.id === id)) {
      setError('This ID already exists. Choose a unique ID.');
      return;
    }
    const preserveLinkedFields =
      original !== undefined && requestedTicketId !== '' && requestedTicketId === savedTicketId;
    const updated: ProgramItem = {
      ...original,
      id,
      title,
      kind,
      parent_id: draft.parent || null,
      ...(draft.status.trim() ? { status: draft.status.trim() } : {}),
      owner: draft.owner.trim() || null,
      child_inventory: draft.inventory,
      progress: percentage,
      weight,
      ticket_id: draft.ticket.trim() || null,
      source_ids: draft.sourceIds,
      ...(draft.scheduleEdited
        ? { schedule_state: draft.scheduleState, start_date: startDate, due_date: dueDate }
        : {}),
    };
    if (!draft.status.trim()) delete updated.status;
    if (preserveLinkedFields && original !== undefined) {
      updated.title = original.title;
      if (Object.hasOwn(original, 'status')) updated.status = original.status;
      else delete updated.status;
      if (Object.hasOwn(original, 'owner')) updated.owner = original.owner;
      else delete updated.owner;
    }
    const items =
      original === undefined
        ? [...draft.base.items, updated]
        : draft.base.items.map((entry) => (entry.id === original.id ? updated : entry));
    setSaving(true);
    setError(undefined);
    const result = await clara.store.act(
      'program.save',
      {
        program: { ...draft.base, items },
        ...(draft.version === null ? {} : { version: draft.version }),
      },
      { quiet: true },
    );
    setSaving(false);
    if (isRefusal(result)) {
      setError(`${result.message} ${result.hint}`);
      return;
    }
    setDraft(undefined);
    selectItem(id);
    heading.current?.focus();
    refresh();
  };
  const saveSource = async () => {
    if (sourceDraft === undefined || draftStore.peek().saving || !canSave) return;
    const id = sourceDraft.id.trim();
    const title = sourceDraft.title.trim();
    if (!id || !title) {
      setError('Enter a source ID and title.');
      return;
    }
    const original = sourceDraft.base.sources.find((entry) => entry.id === sourceDraft.editing);
    const source: ProgramSource = {
      ...original,
      id,
      title,
      owner: sourceDraft.owner.trim() || null,
      revision: sourceDraft.revision.trim() || null,
      observed_at: sourceDraft.observed.trim() || null,
    };
    if (sourceDraft.uri.trim()) source.uri = sourceDraft.uri.trim();
    else delete source.uri;
    if (sourceDraft.classification.trim())
      source.classification = sourceDraft.classification.trim();
    else delete source.classification;
    let next: Program;
    try {
      next = putSource(sourceDraft.base, source, sourceDraft.editing);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update source.');
      return;
    }
    setSaving(true);
    setError(undefined);
    const result = await clara.store.act(
      'program.save',
      {
        program: next,
        ...(sourceDraft.version === null ? {} : { version: sourceDraft.version }),
      },
      { quiet: true },
    );
    setSaving(false);
    if (isRefusal(result)) {
      setError(`${result.message} ${result.hint}`);
      return;
    }
    setSourceDraft(undefined);
    heading.current?.focus();
    refresh();
  };
  const saveRelationship = async () => {
    if (relationshipDraft === undefined || draftStore.peek().saving || !canSave) return;
    const id = relationshipDraft.id.trim();
    const kind = relationshipDraft.kind.trim();
    const from = relationshipDraft.from;
    const to = relationshipDraft.to;
    if (!id || !kind || !from || !to || from === to) {
      setError('Enter a relationship ID and type, and choose two different endpoints.');
      return;
    }
    const original = relationshipDraft.base.relationships.find(
      (entry) => entry.id === relationshipDraft.editing,
    );
    const relationship: ProgramRelationship = {
      ...original,
      id,
      kind,
      from_id: from,
      to_id: to,
      source_ids: relationshipDraft.sourceIds,
    };
    let next: Program;
    try {
      next = putRelationship(relationshipDraft.base, relationship, relationshipDraft.editing);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to update relationship.');
      return;
    }
    setSaving(true);
    setError(undefined);
    const result = await clara.store.act(
      'program.save',
      {
        program: next,
        ...(relationshipDraft.version === null ? {} : { version: relationshipDraft.version }),
      },
      { quiet: true },
    );
    setSaving(false);
    if (isRefusal(result)) {
      setError(`${result.message} ${result.hint}`);
      return;
    }
    setRelationshipDraft(undefined);
    heading.current?.focus();
    refresh();
  };
  return (
    <div class={css.page}>
      <header class={css.toolbar}>
        <div>
          <h2 class={css.heading} ref={heading} tabIndex={-1}>
            Program tracker
          </h2>
          <p class={css.muted}>A file-backed portfolio for this board.</p>
        </div>
        {writable ? (
          <Button
            disabled={editing || transferActive || !projectionFresh}
            onClick={() => openEditor()}
          >
            Add work item
          </Button>
        ) : null}
      </header>
      {stale ? (
        <p class={css.error} role="status">
          The program file changed since this draft was opened. Your draft is preserved; reconcile
          it with the latest data before saving. A stale save will be refused.
        </p>
      ) : null}
      {!reading.exists ? (
        <EmptyState title="No portfolio has been initialized.">
          Add an item to create a program file. The scope and its completeness are not yet known.
        </EmptyState>
      ) : null}
      {reading.exists && program.items.length === 0 ? (
        <EmptyState title="The portfolio has no work items.">
          No conclusion about the completeness of the program can be drawn from an empty file.
        </EmptyState>
      ) : null}
      {program.items.length > 0 ? (
        <p class={css.summary}>
          {program.items.length} recorded items · {allRoots.length} top-level entries · Overall
          scope completeness is not established.
        </p>
      ) : null}
      <p class={css.muted}>
        Selected board: {reading.board_key}. Portfolio and CityOS completeness are unknown.
        {reading.all_recorded_items_projected
          ? ''
          : ` Showing ${reading.projected_items} of ${reading.total_items} recorded portfolio items; ${reading.omitted_items} were omitted by the projection limit.`}{' '}
        Unchecked links show recorded snapshots, not verified ticket values.
      </p>
      <details class={css.muted}>
        <summary>Board and projection details</summary>
        <p>
          Read-only ticket links are scoped to selected board {reading.board_key} at board revision{' '}
          {reading.board_version}; the portfolio file tag is{' '}
          {reading.portfolio_file_tag ?? 'absent'}. This board has no persistent cross-board ID yet.
          {reading.all_recorded_items_projected
            ? ` All ${reading.projected_items} recorded portfolio items were included in this read.`
            : ` ${reading.omitted_items} items were omitted from the ticket projection.`}
        </p>
      </details>
      <div class={css.search}>
        <label for="program-search">Search Program records and checked tickets</label>
        <input
          id="program-search"
          type="search"
          value={query}
          placeholder={'payment program.status:active ticket.status:"in progress"'}
          aria-describedby="program-search-help program-search-result"
          onInput={(event) => clara.router.setParams({ q: event.currentTarget.value })}
        />
        <Button
          size="sm"
          kind="quiet"
          disabled={query.trim() === ''}
          onClick={() => clara.router.setParams({ q: '' })}
        >
          Clear search
        </Button>
        <details id="program-search-help" class={css.muted}>
          <summary>Program search syntax and limits</summary>
          <p>
            Terms are combined with AND. Use fields such as program.status, program.owner,
            program.source, program.progress, program.progress_recorded, ticket.status or
            ticket.assignee; quote phrases with spaces. Program progress is the effective full-scope
            rollup shown in the views; progress_recorded searches only the stored input. Program
            fields apply to Program-owned facts; linked title/status/owner snapshots are not treated
            as live facts. Search covers all recorded items, including items beyond view and ticket
            projection limits. Ticket fields and text are searchable only when resolved in this
            selected board; otherwise they remain unknown. Unknown progress includes its reason.
            Filtering never changes the full-program progress denominator.
          </p>
        </details>
      </div>
      <p id="program-search-result" class={selection.valid ? css.summary : css.error} role="status">
        {query.trim() === ''
          ? `Showing all ${program.items.length} recorded items.`
          : selection.valid
            ? `${selection.matches.length} matching items among ${program.items.length} recorded items. ${matchingProgramFactItems} results match Program fields; ${matchingTicketFactItems} match checked Clara ticket fields (counts can overlap).`
            : `Search was not applied; showing all ${program.items.length} recorded items. ${selection.error}`}{' '}
        {selection.unknownIds.size > 0
          ? `${unknownCount} ${unknownNoun} could not be evaluated for requested ticket text, ticket fields or Program progress ${unknownMatchText}`
          : null}{' '}
        {selection.contextIds.size > 0
          ? `${selection.contextIds.size} primary ancestors may appear as context in Map and Hierarchy; they are not extra matches.`
          : null}
      </p>
      <SavedProgramViews query={query} sort={tableSort} />
      {selection.unknownIds.size > 0 ? (
        <details class={css.panel}>
          <summary>
            {unknownCount} {unknownNoun} could not be evaluated
          </summary>
          <p class={css.muted}>
            These records may match the requested ticket text, ticket fields or Program progress.
            Reasons distinguish unresolved selected-board links from unknown Program calculations.
          </p>
          <ul>
            {unknownItems.slice(0, 200).map((entry) => (
              <li key={entry.id}>
                <Button size="sm" kind="quiet" onClick={() => selectItem(entry.id)}>
                  {entry.ticket_id == null ? entry.id : `${entry.id} · ${entry.ticket_id}`}
                </Button>
                {(selection.unknownReasons.get(entry.id) ?? []).map((reason, index) => (
                  <span key={`${entry.id}-${index}`} class={css.muted}>
                    {' '}
                    · {formatProgramQueryUnknown(reason)}
                  </span>
                ))}
              </li>
            ))}
          </ul>
          {unknownItems.length > 200 ? (
            <p class={css.muted}>
              Showing 200 of {unknownItems.length} items that could not be evaluated; the remainder
              are not listed here.
            </p>
          ) : null}
        </details>
      ) : null}
      <nav class={css.views} aria-label="Program views">
        <Button size="sm" aria-pressed={view === 'map'} onClick={() => setView('map')}>
          Map
        </Button>
        <Button size="sm" aria-pressed={view === 'hierarchy'} onClick={() => setView('hierarchy')}>
          Hierarchy
        </Button>
        <Button size="sm" aria-pressed={view === 'table'} onClick={() => setView('table')}>
          Table
        </Button>
        <Button size="sm" aria-pressed={view === 'schedule'} onClick={() => setView('schedule')}>
          Schedule
        </Button>
      </nav>
      <div class={css.layout}>
        <section
          class={css.panel}
          aria-label={
            view === 'map'
              ? 'Program map'
              : view === 'hierarchy'
                ? 'Program hierarchy'
                : view === 'schedule'
                  ? 'Program schedule'
                  : 'Program table'
          }
        >
          {query.trim() !== '' && selection.valid && selection.matches.length === 0 ? (
            <EmptyState
              title={
                selection.unknownIds.size > 0
                  ? 'No confirmed matches.'
                  : 'No items match this Program search.'
              }
            >
              {selection.unknownIds.size > 0
                ? `${unknownCount} ${unknownCount === 1 ? 'item could' : 'items could'} match, but requested ticket text, ticket fields or Program progress could not be checked. ${unknownCount === 1 ? 'It is' : 'They are'} listed above.`
                : 'Clear the search to show all recorded items.'}
            </EmptyState>
          ) : view === 'map' ? (
            <ProgramMap
              program={mapSelection.program}
              selected={selected}
              onSelect={selectItem}
              progress={progress}
              matchedIds={selection.matchIds}
              branches={{
                fullProgram: displayProgram,
                collapsed: mapCollapsed,
                focus: mapSelection.root,
                breadcrumb: mapSelection.breadcrumb,
                children: mapSelection.children,
                forced: query.trim() === '' ? new Set<string>() : selection.ancestorIds,
                collapsedCount: mapSelection.collapsedCount,
                outsideFocus: mapSelection.outsideFocus,
                outsideSearch: mapSelection.outsideSearch,
                omittedByLimit: mapSelection.omittedByLimit,
                matchesByLimit: mapSelection.matchesByLimit,
                focusedMatches: mapSelection.focusedMatches,
                onFocus: focusMap,
                onToggle: toggleMap,
                onExpandAll: () => {
                  setMapCollapsed(new Set());
                  setMapViewport(undefined);
                },
                onCollapseAll: () => {
                  setMapCollapsed(new Set(mapSelection.children.keys()));
                  setMapViewport(undefined);
                },
              }}
              coverage={{
                matchingItems: selection.matches.length,
                renderedMatches: mapSelection.renderedMatches,
                contextItems: mapSelection.context,
                omittedMatches: selection.matches.length - mapSelection.renderedMatches,
                omittedAncestors: mapSelection.omittedAncestors,
              }}
              viewport={mapViewport}
              onViewport={setMapViewport}
            />
          ) : view === 'schedule' ? (
            <ProgramSchedule
              program={matchingDisplayProgram}
              selected={selected}
              onSelect={selectItem}
              omittedRelationships={omittedScheduleRelationships}
            />
          ) : view === 'hierarchy' ? (
            <ul class={css.list}>
              {roots.map((node) => (
                <TreeNode
                  key={node.item.id}
                  node={node}
                  selected={selected}
                  onSelect={selectItem}
                  progress={progress}
                  expanded={expanded}
                  toggle={toggle}
                  path={new Set()}
                  matchedIds={selection.matchIds}
                  autoExpandedIds={autoExpandedIds}
                />
              ))}
            </ul>
          ) : (
            <table class={css.table}>
              <caption class={css.muted}>
                Flat list of matching Program items. Sorting affects this table only; hierarchy is
                available in Map and Hierarchy. When a linked ticket cannot be checked, its title,
                status and owner are recorded portfolio snapshots, not live Clara values.
              </caption>
              <thead>
                <tr>
                  {tableColumn('title', 'Item')}
                  {tableColumn('kind', 'Kind')}
                  {tableColumn('status', 'Program status / Clara status')}
                  {tableColumn('progress', 'Progress')}
                  {tableColumn('owner', 'Program owner / Clara assignee')}
                  {tableColumn('ticket', 'Clara ticket')}
                </tr>
              </thead>
              <tbody>
                {tableItems.map((entry) => {
                  const projection = projectionByItem.get(entry.id);
                  const unresolved = entry.ticket_id != null && projection?.ticket === undefined;
                  const status =
                    unresolved && entry.status != null
                      ? `Recorded snapshot: ${entry.status}`
                      : (entry.status ?? 'Unknown');
                  const owner =
                    unresolved && entry.owner != null
                      ? `Recorded snapshot: ${entry.owner}`
                      : (entry.owner ?? 'Unknown');
                  return (
                    <tr key={entry.id}>
                      <td>
                        <Button
                          size="sm"
                          kind="quiet"
                          aria-pressed={selected === entry.id}
                          onClick={() => selectItem(entry.id)}
                        >
                          {entry.title}
                        </Button>
                      </td>
                      <td>{entry.kind}</td>
                      <td>{status}</td>
                      <td>{progressText(progress[entry.id])}</td>
                      <td>{owner}</td>
                      <td>{projectionText(projection)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </section>
        <aside class={css.detail} aria-label="Work item details">
          {item === undefined ? (
            requestedProgramItem === undefined ? (
              <EmptyState title="Select an item.">
                Its recorded details and relationships will appear here.
              </EmptyState>
            ) : (
              <div role="status" class={css.panel}>
                <p>The linked Program item is not present in the current portfolio.</p>
                <Button size="sm" kind="quiet" onClick={() => selectItem(undefined)}>
                  Clear item selection
                </Button>
              </div>
            )
          ) : (
            <>
              {query.trim() !== '' && !selection.matchIds.has(item.id) ? (
                <p class={css.summary} role="status">
                  {selection.unknownIds.has(item.id)
                    ? 'This selected item could not be evaluated for the current Program search; requested ticket text, ticket fields or Program progress are unknown.'
                    : `This selected item is outside the current search${selection.contextIds.has(item.id) ? ' and is shown only as ancestor context in the hierarchy or map' : ''}.`}{' '}
                  <Button size="sm" kind="quiet" onClick={() => clara.router.setParams({ q: '' })}>
                    Clear search
                  </Button>
                </p>
              ) : null}
              <div class={css.toolbar}>
                <h3 class={css.heading}>{displayedItem?.title ?? item.title}</h3>
                {writable ? (
                  <Button
                    size="sm"
                    disabled={editing || transferActive || !projectionFresh}
                    onClick={() => openEditor(item)}
                  >
                    Edit
                  </Button>
                ) : null}
              </div>
              <dl>
                <dt>ID</dt>
                <dd>{item.id}</dd>
                <dt>Kind</dt>
                <dd>{item.kind}</dd>
                <dt>{itemProjection?.ticket ? 'Clara status' : 'Recorded status'}</dt>
                <dd>{displayedItem?.status ?? 'Unknown'}</dd>
                <dt>Progress</dt>
                <dd>{progressText(progress[item.id])}</dd>
                <dt>{itemProjection?.ticket ? 'Clara assignee' : 'Recorded owner'}</dt>
                <dd>{displayedItem?.owner ?? 'Unknown'}</dd>
                {itemProjection?.ticket ? (
                  <>
                    <dt>Clara type and priority</dt>
                    <dd>
                      {itemProjection.ticket.type} · {itemProjection.ticket.priority}
                    </dd>
                    <dt>Ticket file tag</dt>
                    <dd>{itemProjection.ticket.file_tag}</dd>
                  </>
                ) : null}
                <dt>Child inventory</dt>
                <dd>{item.child_inventory}</dd>
                <dt>Weight</dt>
                <dd>{item.weight ?? 'Unknown'}</dd>
                <dt>Schedule</dt>
                <dd>{item.schedule_state ?? 'Unknown'}</dd>
                <dt>Start</dt>
                <dd>{item.start_date ?? 'Unknown'}</dd>
                <dt>Due</dt>
                <dd>{item.due_date ?? 'Unknown'}</dd>
              </dl>
              {item.ticket_id == null ? null : (
                <div class={css.panel} role="status">
                  <p>
                    Clara link {item.ticket_id}: {projectionText(itemProjection)}. Resolution only
                    searched this selected board.
                  </p>
                  {itemProjection?.ticket ? (
                    <p>
                      <a
                        href={formatRoute({
                          view: 'board',
                          params: {},
                          ticket: itemProjection.ticket.id,
                        })}
                      >
                        Open ticket {itemProjection.ticket.id}
                      </a>
                    </p>
                  ) : null}
                  {itemProjection?.snapshot_diff.length ? (
                    <p>
                      Stored title/status/owner differ from the ticket in:{' '}
                      {itemProjection.snapshot_diff.join(', ')}. Live ticket values are shown above;
                      this read did not change the portfolio file.
                    </p>
                  ) : null}
                </div>
              )}
              {writable && itemProjection?.state === 'resolved_live' && itemProjection.ticket ? (
                <LinkedTicketEdit
                  key={`${reading.board_key}:${itemProjection.ticket.id}:${itemProjection.ticket.file_tag}`}
                  boardKey={reading.board_key}
                  ticket={itemProjection.ticket}
                  observation={observation}
                  disabled={!projectionFresh || editing || transferActive}
                  refresh={refresh}
                />
              ) : null}
              <h4>Sources</h4>
              {selectedSources.length === 0 ? (
                <p class={css.muted}>No sources recorded.</p>
              ) : (
                <ul>
                  {selectedSources.map((source, index) => (
                    <li key={item.source_ids?.[index]}>
                      {source?.title ?? 'Source unavailable'}
                      {source?.id ? ` (${source.id})` : ''}
                      {source?.owner ? ` · ${source.owner}` : ''}
                      {source?.revision ? ` · ${source.revision}` : ''}
                      {source?.classification ? ` · ${source.classification}` : ''}
                      {source?.observed_at ? ` · observed ${source.observed_at}` : ''}
                      {source?.uri ? ` · ${source.uri}` : ''}
                    </li>
                  ))}
                </ul>
              )}
              <h4>Relationships</h4>
              {writable ? (
                <Button
                  size="sm"
                  disabled={editing || transferActive || !projectionFresh}
                  onClick={() => {
                    setError(undefined);
                    setRelationshipDraft(initialRelationship(reading, item.id));
                    setFocusEditor(true);
                  }}
                >
                  Add relationship
                </Button>
              ) : null}
              {relations.length === 0 ? (
                <p class={css.muted}>No relationships recorded.</p>
              ) : (
                <ul>
                  {relations.map((relation) => {
                    const target = relation.from_id === item.id ? relation.to_id : relation.from_id;
                    return (
                      <li key={relation.id}>
                        {relation.from_id === item.id ? '→' : '←'} {relation.kind}:{' '}
                        <Button size="sm" kind="quiet" onClick={() => selectItem(target)}>
                          {displayProgram.items.find((entry) => entry.id === target)?.title ??
                            target}
                        </Button>
                        {relation.source_ids?.length
                          ? ` · sources: ${relation.source_ids.join(', ')}`
                          : ''}
                        {writable ? (
                          <Button
                            size="sm"
                            disabled={editing || transferActive || !projectionFresh}
                            onClick={() => {
                              setError(undefined);
                              setRelationshipDraft(initialRelationship(reading, item.id, relation));
                              setFocusEditor(true);
                            }}
                          >
                            Edit relationship {relation.id}
                          </Button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
              <ProgramAssistant
                reading={reading}
                item={item}
                enabled={canSave && !editing && !transferActive}
                refresh={refresh}
              />
            </>
          )}
        </aside>
      </div>
      <section class={css.panel} aria-label="Program sources">
        <div class={css.toolbar}>
          <h3 class={css.heading}>Sources</h3>
          {writable ? (
            <Button
              size="sm"
              disabled={editing || transferActive || !projectionFresh}
              onClick={() => {
                setError(undefined);
                setSourceDraft(initialSource(reading));
                setFocusEditor(true);
              }}
            >
              Add source
            </Button>
          ) : null}
        </div>
        {program.sources.length === 0 ? (
          <p class={css.muted}>No source records have been added.</p>
        ) : (
          <ul>
            {program.sources.map((source) => (
              <li key={source.id} class={css.row}>
                <span>
                  {source.title} ({source.id}){source.owner ? ` · ${source.owner}` : ''}
                  {source.revision ? ` · revision ${source.revision}` : ''}
                  {source.classification ? ` · ${source.classification}` : ''}
                  {source.observed_at ? ` · observed ${source.observed_at}` : ''}
                  {source.uri ? ` · ${source.uri}` : ''}
                </span>
                {writable ? (
                  <Button
                    size="sm"
                    disabled={editing || transferActive || !projectionFresh}
                    onClick={() => {
                      setError(undefined);
                      setSourceDraft(initialSource(reading, source));
                      setFocusEditor(true);
                    }}
                  >
                    Edit source {source.id}
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      {draft === undefined ? null : (
        <section
          class={css.panel}
          aria-label={draft.editing === undefined ? 'Add work item' : 'Edit work item'}
        >
          <h3 class={css.heading}>
            {draft.editing === undefined ? 'Add work item' : 'Edit work item'}
          </h3>
          <p class={css.muted}>
            A blank progress or weight is unknown. Changes are saved to this board’s program file.
          </p>
          {linkedFieldsReadOnly ? (
            <p class={css.muted}>
              A linked item’s title, status and owner snapshot are read-only here; edit them on the
              ticket. For a new or changed link, resolve the ticket from this selected board below
              to initialize those snapshots. Remove the link to edit this as standalone work.
            </p>
          ) : null}
          {linkedFieldsReadOnly && draft.resolvedTicketArchived ? (
            <p class={css.muted} role="status">
              This is an archived ticket. The resolved fields are portfolio snapshots observed now;
              a ticket change before this save can make them stale. The projection will show later
              differences.
            </p>
          ) : null}
          {linkedFieldsReadOnly &&
          draft.resolvedTicketId === draft.ticket.trim() &&
          draft.ticket.trim() !== originalTicketId ? (
            <p class={css.muted} role="status">
              These values were read when you resolved the link. A ticket change before you save can
              make this snapshot stale; the Program projection will show the difference.
            </p>
          ) : null}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <div class={css.form}>
              <label>
                ID{' '}
                <input
                  required
                  value={draft.id}
                  disabled={draft.editing !== undefined || saving}
                  onInput={(event) => change('id', event.currentTarget.value)}
                />
              </label>
              <label>
                Title{' '}
                <input
                  required
                  ref={editorInput}
                  value={draft.title}
                  disabled={saving || linkedFieldsReadOnly}
                  onInput={(event) => change('title', event.currentTarget.value)}
                />
              </label>
              <label>
                Kind{' '}
                <input
                  required
                  value={draft.kind}
                  disabled={saving}
                  onInput={(event) => change('kind', event.currentTarget.value)}
                />
              </label>
              <label>
                Parent{' '}
                <select
                  value={draft.parent}
                  disabled={saving}
                  onChange={(event) => change('parent', event.currentTarget.value)}
                >
                  <option value="">None</option>
                  {draft.base.items
                    .filter((entry) => entry.id !== draft.editing)
                    .map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.title}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Status{' '}
                <input
                  value={draft.status}
                  disabled={saving || linkedFieldsReadOnly}
                  onInput={(event) => change('status', event.currentTarget.value)}
                />
              </label>
              <label>
                Owner{' '}
                <input
                  value={draft.owner}
                  disabled={saving || linkedFieldsReadOnly}
                  onInput={(event) => change('owner', event.currentTarget.value)}
                />
              </label>
              <label>
                Child inventory{' '}
                <select
                  value={draft.inventory}
                  disabled={saving}
                  onChange={(event) =>
                    change('inventory', event.currentTarget.value as ProgramItem['child_inventory'])
                  }
                >
                  <option value="unknown">Unknown</option>
                  <option value="incomplete">Incomplete</option>
                  <option value="complete">Complete</option>
                </select>
              </label>
              <label>
                Leaf progress (%){' '}
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  value={draft.progress}
                  disabled={saving}
                  onInput={(event) => change('progress', event.currentTarget.value)}
                />
              </label>
              <label>
                Weight{' '}
                <input
                  type="number"
                  min="0.000001"
                  step="any"
                  value={draft.weight}
                  disabled={saving}
                  onInput={(event) => change('weight', event.currentTarget.value)}
                />
              </label>
              <label>
                Clara ticket ID{' '}
                <input
                  value={draft.ticket}
                  disabled={saving}
                  onInput={(event) => {
                    const value = event.currentTarget.value;
                    setDraft((current) =>
                      current === undefined
                        ? undefined
                        : {
                            ...current,
                            ticket: value,
                            resolvedTicketId:
                              value.trim() === current.ticket.trim()
                                ? current.resolvedTicketId
                                : originalTicketId.trim() !== '' &&
                                    value.trim() === originalTicketId &&
                                    editingItem !== undefined
                                  ? value.trim()
                                  : '',
                            ...(originalTicketId.trim() !== '' &&
                            value.trim() === originalTicketId &&
                            editingItem !== undefined
                              ? {
                                  title: editingItem.title,
                                  status: editingItem.status ?? '',
                                  owner: editingItem.owner ?? '',
                                  resolvedTicketArchived:
                                    reading.items.find((entry) => entry.item_id === editingItem.id)
                                      ?.ticket?.archived === true,
                                }
                              : value.trim() !== current.ticket.trim()
                                ? { resolvedTicketArchived: false }
                                : {}),
                          },
                    );
                  }}
                />
              </label>
              {needsTicketResolution ? (
                <Button type="button" disabled={saving} onClick={() => void resolveTicket()}>
                  Resolve selected-board ticket
                </Button>
              ) : null}
              <label>
                Schedule state{' '}
                <select
                  value={draft.scheduleState}
                  disabled={saving}
                  onChange={(event) => {
                    change('scheduleState', event.currentTarget.value as Draft['scheduleState']);
                    change('scheduleEdited', true);
                  }}
                >
                  <option value="unknown">Unknown</option>
                  <option value="unscheduled">Unscheduled</option>
                  <option value="scheduled">Scheduled</option>
                </select>
              </label>
              <label>
                Start date{' '}
                <input
                  type="date"
                  value={draft.startDate}
                  disabled={saving}
                  onInput={(event) => {
                    change('startDate', event.currentTarget.value);
                    change('scheduleEdited', true);
                  }}
                />
              </label>
              <label>
                Due date{' '}
                <input
                  type="date"
                  value={draft.dueDate}
                  disabled={saving}
                  onInput={(event) => {
                    change('dueDate', event.currentTarget.value);
                    change('scheduleEdited', true);
                  }}
                />
              </label>
            </div>
            <SourcePicker
              sources={draft.base.sources}
              selected={draft.sourceIds}
              onChange={(next) => change('sourceIds', next)}
              disabled={saving}
            />
            {error === undefined ? null : (
              <p class={css.error} role="alert">
                {error} Your draft is still here.
              </p>
            )}
            <div class={css.views}>
              <Button type="submit" kind="primary" disabled={saving || !canSave}>
                {saving ? 'Saving…' : 'Save item'}
              </Button>
              <Button
                disabled={saving}
                onClick={() => {
                  setDraft(undefined);
                  setError(undefined);
                  heading.current?.focus();
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </section>
      )}
      {sourceDraft === undefined ? null : (
        <section
          class={css.panel}
          aria-label={sourceDraft.editing === undefined ? 'Add source' : 'Edit source'}
        >
          <h3 class={css.heading}>
            {sourceDraft.editing === undefined ? 'Add source' : 'Edit source'}
          </h3>
          <p class={css.muted}>
            Record only the source details you know. Blank fields are unknown.
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void saveSource();
            }}
          >
            <div class={css.form}>
              <label>
                ID{' '}
                <input
                  required
                  value={sourceDraft.id}
                  disabled={sourceDraft.editing !== undefined || saving}
                  onInput={(event) => changeSource('id', event.currentTarget.value)}
                />
              </label>
              <label>
                Title{' '}
                <input
                  required
                  ref={editorInput}
                  value={sourceDraft.title}
                  disabled={saving}
                  onInput={(event) => changeSource('title', event.currentTarget.value)}
                />
              </label>
              <label>
                Owner{' '}
                <input
                  value={sourceDraft.owner}
                  disabled={saving}
                  onInput={(event) => changeSource('owner', event.currentTarget.value)}
                />
              </label>
              <label>
                Source path or URI{' '}
                <input
                  value={sourceDraft.uri}
                  disabled={saving}
                  onInput={(event) => changeSource('uri', event.currentTarget.value)}
                />
              </label>
              <label>
                Revision or digest{' '}
                <input
                  value={sourceDraft.revision}
                  disabled={saving}
                  onInput={(event) => changeSource('revision', event.currentTarget.value)}
                />
              </label>
              <label>
                Observed at{' '}
                <input
                  value={sourceDraft.observed}
                  disabled={saving}
                  placeholder="e.g. 2026-12-14T12:00:00Z"
                  onInput={(event) => changeSource('observed', event.currentTarget.value)}
                />
              </label>
              <label>
                Classification{' '}
                <input
                  value={sourceDraft.classification}
                  disabled={saving}
                  placeholder="e.g. observation, proposal"
                  onInput={(event) => changeSource('classification', event.currentTarget.value)}
                />
              </label>
            </div>
            {error === undefined ? null : (
              <p class={css.error} role="alert">
                {error} Your draft is still here.
              </p>
            )}
            <div class={css.views}>
              <Button type="submit" kind="primary" disabled={saving || !canSave}>
                {saving ? 'Saving…' : 'Save source'}
              </Button>
              <Button
                disabled={saving}
                onClick={() => {
                  setSourceDraft(undefined);
                  setError(undefined);
                  heading.current?.focus();
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </section>
      )}
      {relationshipDraft === undefined ? null : (
        <section
          class={css.panel}
          aria-label={
            relationshipDraft.editing === undefined ? 'Add relationship' : 'Edit relationship'
          }
        >
          <h3 class={css.heading}>
            {relationshipDraft.editing === undefined ? 'Add relationship' : 'Edit relationship'}
          </h3>
          <p class={css.muted}>
            The relationship points from the first item to the second. It does not change the rollup
            hierarchy.
          </p>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              void saveRelationship();
            }}
          >
            <div class={css.form}>
              <label>
                ID{' '}
                <input
                  required
                  value={relationshipDraft.id}
                  disabled={relationshipDraft.editing !== undefined || saving}
                  onInput={(event) => changeRelationship('id', event.currentTarget.value)}
                />
              </label>
              <label>
                Type{' '}
                <input
                  required
                  ref={editorInput}
                  list="program-relationship-types"
                  value={relationshipDraft.kind}
                  disabled={saving}
                  onInput={(event) => changeRelationship('kind', event.currentTarget.value)}
                />
                <datalist id="program-relationship-types">
                  <option value="blocks" />
                  <option value="depends_on" />
                  <option value="relates" />
                  <option value="supports" />
                  <option value="uses" />
                  <option value="duplicates" />
                </datalist>
              </label>
              <label>
                From{' '}
                <select
                  required
                  value={relationshipDraft.from}
                  disabled={saving}
                  onChange={(event) => changeRelationship('from', event.currentTarget.value)}
                >
                  <option value="">Choose an item</option>
                  {relationshipDraft.base.items.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.title} ({entry.id})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                To{' '}
                <select
                  required
                  value={relationshipDraft.to}
                  disabled={saving}
                  onChange={(event) => changeRelationship('to', event.currentTarget.value)}
                >
                  <option value="">Choose an item</option>
                  {relationshipDraft.base.items.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.title} ({entry.id})
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <SourcePicker
              sources={relationshipDraft.base.sources}
              selected={relationshipDraft.sourceIds}
              onChange={(next) => changeRelationship('sourceIds', next)}
              disabled={saving}
            />
            {error === undefined ? null : (
              <p class={css.error} role="alert">
                {error} Your draft is still here.
              </p>
            )}
            <div class={css.views}>
              <Button type="submit" kind="primary" disabled={saving || !canSave}>
                {saving ? 'Saving…' : 'Save relationship'}
              </Button>
              <Button
                disabled={saving}
                onClick={() => {
                  setRelationshipDraft(undefined);
                  setError(undefined);
                  heading.current?.focus();
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        </section>
      )}
      <ProgramTransfer
        reading={reading}
        enabled={canSave && !editing}
        previewImport={async (text, version) => {
          const answer = await clara.store.read<ProgramImportReview>('program.preview_import', {
            text,
            ...(version === null ? {} : { version }),
          });
          return isRefusal(answer)
            ? { ok: false, message: answer.message, hint: answer.hint }
            : { ok: true, value: answer };
        }}
        saveImport={async (merged, version) => {
          const answer = await clara.store.act(
            'program.save',
            { program: merged, ...(version === null ? {} : { version }) },
            { quiet: true },
          );
          if (isRefusal(answer)) return { ok: false, message: answer.message, hint: answer.hint };
          refresh();
          return { ok: true, value: undefined };
        }}
      />
    </div>
  );
}
