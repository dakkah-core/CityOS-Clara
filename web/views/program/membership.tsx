/**
 * Opt-in, selected-board membership for work lists. One bounded request per scope, never one
 * request per card. Unknown rows remain visible under a filter so omissions cannot look like
 * evidence of non-membership.
 */
import { type ComponentChildren, createContext } from 'preact';
import { useCallback, useContext, useEffect, useMemo, useState } from 'preact/hooks';
import type { ProgramLinksForTickets } from '../../../library/program/projection.js';
import type { Clara } from '../../state/context.js';
import { useClara } from '../../state/context.js';
import { isRefusal } from '../../state/store.js';

const LIMIT = 200;
type Filter = 'all' | 'linked' | 'unlinked';
type Membership =
  | { kind: 'linked'; items: { id: string; title: string }[]; total: number }
  | { kind: 'unlinked' }
  | { kind: 'unknown'; reason: string };

export function programMembershipScope(ids: readonly string[]) {
  const ordered = [...new Set(ids)].sort();
  return {
    ordered,
    requested: ordered.slice(0, LIMIT),
    omitted: Math.max(0, ordered.length - LIMIT),
  };
}

export function membershipRows(
  ids: readonly string[],
  result: ProgramLinksForTickets,
  boardKey: string,
  version: string,
): Map<string, Membership> {
  const rows = new Map<string, Membership>();
  const unknown = (reason: string): Membership => ({ kind: 'unknown', reason });
  if (result.board_key !== boardKey || result.board_version !== version) {
    for (const id of ids) rows.set(id, unknown('The board changed; refresh Program membership.'));
    return rows;
  }
  const entries = new Map(result.entries.map((entry) => [entry.ticket_id, entry.answer]));
  for (const id of ids) {
    const answer = entries.get(id);
    if (answer === undefined || answer.kind === 'error') {
      rows.set(id, unknown('Program membership could not be verified.'));
    } else if (!answer.value.exists) {
      rows.set(id, unknown('No Program portfolio is recorded on this board.'));
    } else if (answer.value.board_key !== boardKey || answer.value.board_version !== version) {
      rows.set(id, unknown('The board changed; refresh Program membership.'));
    } else if (answer.value.total_matches === 0) {
      rows.set(id, { kind: 'unlinked' });
    } else {
      rows.set(id, {
        kind: 'linked',
        items: answer.value.items.map((item) => ({ id: item.item_id, title: item.program.title })),
        total: answer.value.total_matches,
      });
    }
  }
  return rows;
}

export function useProgramMembership(clara: Clara, ids: readonly string[]) {
  const [enabled, setEnabled] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [refresh, setRefresh] = useState(0);
  const board = clara.store.board.value;
  const snapshot = clara.store.connection.value === 'snapshot';
  // Sort for a stable bounded scope even when the native view changes rank.
  const key = JSON.stringify(programMembershipScope(ids).ordered);
  const ordered = useMemo(() => JSON.parse(key) as string[], [key]);
  const version = board?.version;
  const boardKey = board?.config.key;
  const observation = JSON.stringify([key, version, boardKey, refresh]);
  const [read, setRead] = useState<{
    observation: string;
    rows: Map<string, Membership>;
    at?: string;
    error?: string;
  }>();
  useEffect(() => {
    if (
      !enabled ||
      snapshot ||
      version === undefined ||
      boardKey === undefined ||
      ordered.length === 0
    )
      return;
    let current = true;
    void clara.store
      .read<ProgramLinksForTickets>('program.links_for_tickets', {
        ticket_ids: ordered.slice(0, LIMIT),
      })
      .then((result) => {
        if (!current) return;
        if (isRefusal(result)) {
          setRead({ observation, rows: new Map(), error: result.message });
        } else {
          setRead({
            observation,
            rows: membershipRows(ordered.slice(0, LIMIT), result, boardKey, version),
            at: result.observed_at,
          });
        }
      });
    return () => {
      current = false;
    };
  }, [clara, enabled, snapshot, version, boardKey, ordered, observation]);
  const active = enabled && !snapshot;
  const current = active && read?.observation === observation ? read : undefined;
  const lookup = useCallback(
    (id: string): Membership =>
      current?.rows.get(id) ?? {
        kind: 'unknown',
        reason:
          current?.error ??
          (current === undefined
            ? 'Loading Program membership.'
            : 'Outside the bounded Program membership read.'),
      },
    [current],
  );
  const includes = useCallback(
    (id: string) => {
      if (!active || filter === 'all') return true;
      const kind = lookup(id).kind;
      return kind === 'unknown' || kind === filter;
    },
    [active, filter, lookup],
  );
  const toggle = useCallback(() => {
    if (!enabled) setRefresh((n) => n + 1);
    setEnabled(!enabled);
    setFilter('all');
  }, [enabled]);
  const reload = useCallback(() => setRefresh((n) => n + 1), []);
  return useMemo(
    () => ({
      active,
      snapshot,
      enabled,
      filter,
      lookup,
      includes,
      loading: active && ordered.length > 0 && current === undefined,
      error: current?.error,
      at: current?.at,
      omitted: Math.max(0, ordered.length - LIMIT),
      toggle,
      setFilter,
      refresh: reload,
    }),
    [active, snapshot, enabled, filter, lookup, includes, ordered.length, current, toggle, reload],
  );
}

type MembershipState = ReturnType<typeof useProgramMembership>;
const MembershipContext = createContext<MembershipState | undefined>(undefined);

export function MembershipScope({
  value,
  children,
}: {
  value: MembershipState;
  children: ComponentChildren;
}) {
  return <MembershipContext.Provider value={value}>{children}</MembershipContext.Provider>;
}

export function MembershipControls({
  value,
  single = false,
}: {
  value: MembershipState;
  single?: boolean;
}) {
  if (value.snapshot) {
    return (
      <p class="board-notice">
        Inline Program membership is not included in this static view. Open a ticket for its
        exported Program links.
      </p>
    );
  }
  return (
    <div class="program-membership-controls">
      <button
        type="button"
        class="button button-secondary"
        aria-pressed={value.active}
        onClick={value.toggle}
      >
        {value.active ? 'Hide Program membership' : 'Show Program membership'}
      </button>
      {value.active ? (
        <>
          {single ? null : (
            <label>
              Program membership{' '}
              <select
                value={value.filter}
                onChange={(event) => value.setFilter(event.currentTarget.value as Filter)}
              >
                <option value="all">All tickets</option>
                <option value="linked">Recorded links</option>
                <option value="unlinked">No recorded links</option>
              </select>
            </label>
          )}
          <button type="button" class="button button-secondary" onClick={value.refresh}>
            Refresh membership
          </button>
          <span role="status">
            {value.loading ? 'Reading selected-board membership… ' : ''}
            {value.error ? `Membership unavailable: ${value.error} ` : ''}
            {value.at ? `Observed ${value.at}. ` : ''}
            {value.omitted ? `${value.omitted} tickets outside the 200-ticket read. ` : ''}
            Unknown tickets remain visible. Open a ticket for Program links.
          </span>
        </>
      ) : null}
    </div>
  );
}

export function MembershipBadge({ id }: { id: string }) {
  const value = useContext(MembershipContext);
  if (!value?.active) return null;
  const row = value.lookup(id);
  const text =
    row.kind === 'linked'
      ? `Program: ${row.items[0]?.id ?? 'recorded'}${row.total > 1 ? ` +${row.total - 1}` : ''}`
      : row.kind === 'unlinked'
        ? 'No recorded Program link'
        : 'Program unknown';
  const detail =
    row.kind === 'linked'
      ? row.items.map((item) => `${item.id}: ${item.title}`).join('; ')
      : row.kind === 'unknown'
        ? row.reason
        : text;
  return (
    <span class="program-membership-badge" title={detail}>
      <span>{text}</span>
      {row.kind === 'unlinked' ? null : <span class="visually-hidden">. {detail}</span>}
    </span>
  );
}

/** A current lookup beside a selected record; it makes no claim about historical membership. */
export function CurrentTicketMembership({ id }: { id: string }) {
  const clara = useClara();
  const value = useProgramMembership(clara, [id]);
  return (
    <section
      class="program-membership-controls"
      aria-label="Current selected-board Program membership"
    >
      <p>
        Current selected-board membership only; this does not describe membership at an earlier
        event.
      </p>
      <MembershipControls value={value} single />
      {value.active ? (
        <MembershipScope value={value}>
          <MembershipBadge id={id} />
          <button
            type="button"
            class="button button-secondary"
            onClick={() => clara.router.openTicket(id)}
          >
            Open {id} for Program links
          </button>
        </MembershipScope>
      ) : null}
    </section>
  );
}
