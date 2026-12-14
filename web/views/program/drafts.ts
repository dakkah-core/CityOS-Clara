/** Page-scoped editor state survives view unmounts, including while a save is pending. */
import { type Signal, signal } from '@preact/signals';
import type { Program, ProgramItem } from '../../../library/program/model.js';
import type { ProgramProjection } from '../../../library/program/projection.js';
import type { Ui } from '../../state/ui.js';

export type ProgramReading = ProgramProjection;

export interface Draft {
  base: Program;
  version: string | null;
  boardVersion: string;
  editing: string | undefined;
  id: string;
  title: string;
  kind: string;
  parent: string;
  status: string;
  owner: string;
  inventory: ProgramItem['child_inventory'];
  progress: string;
  weight: string;
  ticket: string;
  /** Ticket ID this draft explicitly resolved in the selected board, or the original saved link. */
  resolvedTicketId: string;
  resolvedTicketArchived: boolean;
  sourceIds: string[];
  scheduleState: NonNullable<ProgramItem['schedule_state']>;
  startDate: string;
  dueDate: string;
  scheduleEdited: boolean;
}

export interface SourceDraft {
  base: Program;
  version: string | null;
  boardVersion: string;
  editing?: string;
  id: string;
  title: string;
  owner: string;
  uri: string;
  revision: string;
  observed: string;
  classification: string;
}

export interface RelationshipDraft {
  base: Program;
  version: string | null;
  boardVersion: string;
  editing?: string;
  id: string;
  from: string;
  to: string;
  kind: string;
  sourceIds: string[];
}

export interface ProgramDraftState {
  reading?: ProgramReading;
  draft?: Draft;
  sourceDraft?: SourceDraft;
  relationshipDraft?: RelationshipDraft;
  saving: boolean;
  error?: string;
}

const byUi = new WeakMap<Ui, Signal<ProgramDraftState>>();

export function programDraftsFor(ui: Ui): Signal<ProgramDraftState> {
  const existing = byUi.get(ui);
  if (existing !== undefined) return existing;
  const state = signal<ProgramDraftState>({ saving: false });
  byUi.set(ui, state);
  // Drafts stay in page memory, like Clara's other editors. A full reload would discard them;
  // request the browser's standard confirmation rather than silently losing the user's work.
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', (event) => {
      const { draft, sourceDraft, relationshipDraft, saving } = state.peek();
      if (
        draft === undefined &&
        sourceDraft === undefined &&
        relationshipDraft === undefined &&
        !saving
      )
        return;
      event.preventDefault();
      event.returnValue = '';
    });
  }
  return state;
}
