/** Pure identity proposals for isolated fixtures. No board configuration is written here. */
import { z } from 'zod';
import { byteHash, parseExchangeJson } from './exchange-json.js';

const boardId = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
const token = z
  .string()
  .min(1)
  .max(256)
  .refine((s) => !/[\r\n\0]/.test(s));
const observation = z.strictObject({
  config_tag: token,
  board_version: token,
  config_sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type IdentityObservation = z.infer<typeof observation>;

/** The caller supplies an independently issued ID and the exact observed preimage fence. */
export function proposeBoardIdentity(input: {
  config_bytes: Uint8Array;
  observed: IdentityObservation;
  expected: IdentityObservation;
  action: 'initialize' | 'fork';
  new_id: string;
}) {
  const observed = observation.parse(input.observed);
  const expected = observation.parse(input.expected);
  const id = boardId.parse(input.new_id);
  if (
    observed.config_tag !== expected.config_tag ||
    observed.board_version !== expected.board_version ||
    observed.config_sha256 !== expected.config_sha256 ||
    byteHash(input.config_bytes) !== observed.config_sha256
  )
    throw new Error('Identity observation changed');
  const config = z.record(z.string(), z.unknown()).parse(parseExchangeJson(input.config_bytes));
  const previous = config.board_id === undefined ? null : boardId.parse(config.board_id);
  if (input.action === 'initialize') {
    if (previous !== null && previous !== id)
      throw new Error('Board already has a different identity');
    return {
      config: { ...config, board_id: id },
      changed: previous === null,
      previous_id: previous,
    };
  }
  if (input.action !== 'fork' || previous === null || previous === id)
    throw new Error('Fork requires a bound board and a distinct identity');
  return {
    config: { ...config, board_id: id },
    changed: true,
    previous_id: previous,
    reference_remap: {
      from_board_id: previous,
      to_board_id: id,
      state: 'review_required' as const,
    },
  };
}

export interface BoardReplicaCandidate {
  /** Opaque locator issued by a separately authorized selected-root registry. */
  locator: string;
  board_id: string | null;
  revision: string;
  /** Config tag observed by the authorized registry for this replica. */
  config_tag: string;
}

/** Resolve only an explicitly selected registry; authorization is supplied independently of IDs. */
export function resolveBoardCandidate(
  entries: readonly BoardReplicaCandidate[],
  allowedLocators: ReadonlySet<string>,
  requestedId: string,
  requestedLocator?: string,
) {
  const id = boardId.parse(requestedId);
  if (requestedLocator !== undefined && !allowedLocators.has(requestedLocator))
    return { state: 'denied' as const };
  const visible = entries.filter(
    (entry) =>
      allowedLocators.has(entry.locator) &&
      (requestedLocator === undefined || entry.locator === requestedLocator),
  );
  const byLocator = new Map<string, BoardReplicaCandidate>();
  for (const entry of visible) {
    const prior = byLocator.get(entry.locator);
    if (
      prior !== undefined &&
      (prior.board_id !== entry.board_id ||
        prior.revision !== entry.revision ||
        prior.config_tag !== entry.config_tag)
    )
      return { state: 'registry_conflict' as const };
    byLocator.set(entry.locator, entry);
  }
  const matches = visible.filter((entry) => entry.board_id === id);
  if (matches.length === 0)
    return {
      state: 'unresolved' as const,
      unbound: visible.some((entry) => entry.board_id === null),
    };
  const locators = new Set(matches.map((entry) => entry.locator));
  const revisions = new Set(matches.map((entry) => entry.revision));
  if (revisions.size > 1) return { state: 'replica_conflict' as const };
  if (locators.size !== 1 || matches.length !== 1) return { state: 'ambiguous' as const };
  const match = matches[0];
  if (match === undefined) return { state: 'unresolved' as const, unbound: false };
  if (!token.safeParse(match.revision).success || !token.safeParse(match.config_tag).success)
    return { state: 'registry_conflict' as const };
  return {
    state: 'resolved' as const,
    locator: match.locator,
    revision: match.revision,
    config_tag: match.config_tag,
    board_id: id,
  };
}
