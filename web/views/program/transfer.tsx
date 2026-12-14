/** Explicit, version-checked review and file-based portfolio transfer. */
import { type Signal, signal } from '@preact/signals';
import type { ProgramMergePreview } from '../../../library/program/merge.js';
import type { Program } from '../../../library/program/model.js';
import { Button } from '../../components/ui.js';
import { useClara } from '../../state/context.js';
import type { Ui } from '../../state/ui.js';
import type { ProgramReading } from './drafts.js';
import css from './program.module.css';

export type ProgramImportReview = ProgramMergePreview & { version: string | null };
export type TransferResult<T> =
  | { ok: true; value: T }
  | { ok: false; message: string; hint?: string };

export interface ProgramTransferProps {
  reading: ProgramReading;
  /** Only true while the board is current, writable, and no other editor is active. */
  enabled: boolean;
  previewImport(text: string, version: string | null): Promise<TransferResult<ProgramImportReview>>;
  saveImport(program: Program, version: string | null): Promise<TransferResult<void>>;
}

type Pending = 'reading' | 'preview' | 'save';
export interface ProgramTransferState {
  filename?: string;
  text?: string;
  review?: ProgramImportReview;
  pending?: Pending;
  error?: string;
  notice?: string;
}

const byUi = new WeakMap<Ui, Signal<ProgramTransferState>>();
export function transferFor(ui: Ui): Signal<ProgramTransferState> {
  const existing = byUi.get(ui);
  if (existing !== undefined) return existing;
  const state = signal<ProgramTransferState>({});
  byUi.set(ui, state);
  if (typeof window !== 'undefined') {
    window.addEventListener('beforeunload', (event) => {
      const value = state.peek();
      if (value.text === undefined && value.pending === undefined) return;
      event.preventDefault();
      event.returnValue = '';
    });
  }
  return state;
}

/** The operation also bounds characters; bound the encoded HTTP request as well. */
export function fitsPreviewRequest(text: string, version: string | null): boolean {
  if (text.length > 1_000_000) return false;
  const body = JSON.stringify({ text, ...(version === null ? {} : { version }) });
  return new TextEncoder().encode(body).byteLength <= 1_040_000;
}

/** Export the currently loaded data without changing identifiers or inventing a source. */
export function programExportText(program: Program): string {
  return `${JSON.stringify(program, null, 2)}\n`;
}

export function isReviewCurrent(review: ProgramImportReview, reading: ProgramReading): boolean {
  return review.version === reading.portfolio_file_tag;
}

export function canApplyReview(review: ProgramImportReview): boolean {
  return review.applicable && review.merged !== undefined && review.issues.length === 0;
}

function Counts({
  label,
  counts,
}: {
  label: string;
  counts: ProgramMergePreview['counts']['items'];
}) {
  return (
    <li>
      {label}: {counts.current} current, {counts.incoming} in file, {counts.added} to add,{' '}
      {counts.unchanged} unchanged, {counts.conflicted} conflicts.
    </li>
  );
}

export function ProgramTransfer({
  reading,
  enabled,
  previewImport,
  saveImport,
}: ProgramTransferProps) {
  const clara = useClara();
  const store = transferFor(clara.ui);
  const state = store.value;
  const busy = state.pending !== undefined;
  const update = (change: Partial<ProgramTransferState>) => {
    store.value = { ...store.peek(), ...change };
  };

  const choose = async (file: File | undefined) => {
    if (file === undefined || store.peek().pending !== undefined || !enabled) return;
    update({ pending: 'reading', review: undefined, error: undefined, notice: undefined });
    try {
      if (file.size > 1_000_000)
        throw new Error('This file exceeds the one-million-byte import limit.');
      // Reject malformed UTF-8 instead of silently replacing bytes in source identifiers.
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      if (!fitsPreviewRequest(text, reading.portfolio_file_tag))
        throw new Error('The encoded file exceeds the import request limit.');
      update({ filename: file.name, text, pending: undefined });
    } catch (cause) {
      update({
        pending: undefined,
        error: cause instanceof Error ? cause.message : 'Could not read this file.',
      });
    }
  };

  const review = async () => {
    const current = store.peek();
    if (!enabled || current.pending !== undefined || current.text === undefined) return;
    const version = reading.portfolio_file_tag;
    if (!fitsPreviewRequest(current.text, version)) {
      update({ error: 'The encoded file exceeds the import request limit.' });
      return;
    }
    update({ pending: 'preview', review: undefined, error: undefined, notice: undefined });
    try {
      const result = await previewImport(current.text, version);
      if (!result.ok) {
        update({
          pending: undefined,
          error: `${result.message}${result.hint ? ` ${result.hint}` : ''}`,
        });
        return;
      }
      if (result.value.version !== version) {
        update({
          pending: undefined,
          error: 'The returned preview is for another file version. Review the import again.',
        });
        return;
      }
      update({ pending: undefined, review: result.value });
    } catch {
      update({
        pending: undefined,
        error: 'The review could not be completed. The file remains available to retry.',
      });
    }
  };

  const apply = async () => {
    const current = store.peek();
    const result = current.review;
    if (
      !enabled ||
      current.pending !== undefined ||
      result === undefined ||
      !canApplyReview(result) ||
      result.merged === undefined ||
      !isReviewCurrent(result, reading)
    )
      return;
    update({ pending: 'save', error: undefined, notice: undefined });
    try {
      const saved = await saveImport(result.merged, result.version);
      if (!saved.ok) {
        update({
          pending: undefined,
          error: `${saved.message}${saved.hint ? ` ${saved.hint}` : ''}`,
        });
        return;
      }
      store.value = { notice: 'Import saved. Refresh the program to inspect the result.' };
    } catch {
      update({
        pending: undefined,
        error:
          'The save outcome is unknown. Refresh and review the current file before retrying; the import draft is retained.',
      });
    }
  };

  const download = () => {
    try {
      const blob = new Blob([programExportText(reading.program)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'program-portfolio.json';
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch {
      update({ error: 'The program could not be exported in this browser.' });
    }
  };

  const current = state.review !== undefined && isReviewCurrent(state.review, reading);
  return (
    <section class={css.panel} aria-label="Import and export program">
      <h3 class={css.heading}>Import and export</h3>
      <p class={css.muted}>
        Export uses the last loaded program. Import accepts a normalized program JSON file; review
        never saves changes.
      </p>
      <div class={css.views}>
        <Button onClick={download}>Export program JSON</Button>
        <label>
          Choose a program JSON file{' '}
          <input
            type="file"
            accept="application/json,.json"
            disabled={!enabled || busy}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = '';
              void choose(file);
            }}
          />
        </label>
      </div>
      {state.filename === undefined ? null : <p>Selected file: {state.filename}</p>}
      {state.text === undefined ? null : (
        <div class={css.views}>
          <Button disabled={!enabled || busy} onClick={() => void review()}>
            {state.pending === 'preview' ? 'Reviewing…' : 'Review import'}
          </Button>
          <Button
            disabled={busy}
            onClick={() => {
              store.value = {};
            }}
          >
            Discard import draft
          </Button>
        </div>
      )}
      {state.pending === 'reading' ? <p role="status">Reading the selected file…</p> : null}
      {state.error === undefined ? null : (
        <p class={css.error} role="alert">
          {state.error}
        </p>
      )}
      {state.notice === undefined ? null : <p role="status">{state.notice}</p>}
      {state.review === undefined ? null : (
        <div>
          <h4>Import review</h4>
          <p>
            No changes have been saved. Existing records will not be overwritten by this import.
          </p>
          <ul>
            <Counts label="Work items" counts={state.review.counts.items} />
            <Counts label="Sources" counts={state.review.counts.sources} />
            <Counts label="Relationships" counts={state.review.counts.relationships} />
            <li>
              Additional fields: {state.review.counts.extensions.added} to add,{' '}
              {state.review.counts.extensions.unchanged} unchanged,{' '}
              {state.review.counts.extensions.conflicted} conflicts.
            </li>
          </ul>
          {state.review.issues.length === 0 ? (
            <p>
              {state.review.applicable
                ? 'No conflicts found in this preview.'
                : 'The preview is not applicable; no changes can be saved.'}
            </p>
          ) : (
            <>
              <p>
                Conflicts prevent import. Correct the incoming file or keep it separate; no records
                have been overwritten.
              </p>
              <ul>
                {state.review.issues.map((issue, index) => (
                  <li key={`${issue.section}:${issue.id ?? ''}:${index}`}>
                    {issue.section}
                    {issue.id ? ` ${issue.id}` : ''}: {issue.message}
                  </li>
                ))}
              </ul>
            </>
          )}
          {!current ? (
            <p class={css.error} role="status">
              The program changed since this review. Review the file again before applying it.
            </p>
          ) : null}
          {canApplyReview(state.review) ? (
            <Button
              kind="primary"
              disabled={!enabled || busy || !current}
              onClick={() => void apply()}
            >
              {state.pending === 'save' ? 'Saving…' : 'Apply reviewed import'}
            </Button>
          ) : null}
        </div>
      )}
    </section>
  );
}
