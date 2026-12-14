/**
 * An operation is the one place where something Clara can do is written down (C4.1): its
 * name, what it is for, what it takes and gives back, who may call it, and the code. The CLI,
 * the MCP server, the REST API, the SDK and the reference docs are all generated from the
 * registry of operations, so a capability cannot exist in one door and be missing in
 * another by accident.
 *
 * Operations are internal to the library: their schemas are zod schemas, and the public API
 * exposes no third-party types (D-018). Callers outside the library see the JSON Schema form.
 */
import type { z } from 'zod';
import type { ActorKind, Config } from '../model/types.js';
import type { Transaction } from './tx.js';

/** The ways in: the command line, MCP, the local REST API, and the TypeScript SDK. */
export const DOORS = ['cli', 'mcp', 'rest', 'sdk'] as const;
export type Door = (typeof DOORS)[number];

export interface Operation<I = unknown, O = unknown> {
  /** `ticket.claim`. Lower case, a noun then a verb, dot-separated. */
  name: string;
  /** One line, starting with a verb: "Claim a ticket". */
  title: string;
  /** What it does and when to use it, in plain sentences. Shown in help and tool lists. */
  description: string;
  input: z.ZodType<I>;
  /** Check raw input before parsing when parsing could discard unsafe information. */
  validateRawInput?(raw: unknown): void;
  output: z.ZodType<O>;
  /** Who may call it. `system` is never a caller from outside. */
  callers: readonly ActorKind[];
  /** Where it is offered. An empty list means the library calls it itself. */
  doors: readonly Door[];
  /** True when it only reads. A read-only operation commits nothing. */
  readOnly: boolean;
  /** False for writes that `undo` must not reverse, such as `init` and `undo` itself. */
  undoable?: boolean;
  /**
   * Set only by operations that create a board. The engine then runs them on an empty
   * board with this config, and refuses when a board already exists.
   */
  createsBoard?(input: I): Config;
  /**
   * Runs on a board in an older format. The engine loads only its config and leaves the
   * files to the operation, which reads and writes them raw.
   */
  migratesBoard?: boolean;
  run(tx: Transaction, input: I): O | Promise<O>;
}

/** Declares an operation. It only checks the types; the registry lists what exists. */
export function defineOperation<I, O>(operation: Operation<I, O>): Operation<I, O> {
  return operation;
}
