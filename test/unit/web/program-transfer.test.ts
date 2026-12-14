import { describe, expect, it } from 'vitest';
import type { Program } from '../../../library/program/model.js';
import type { ProgramReading } from '../../../web/views/program/drafts.js';
import { createUi } from '../../../web/state/ui.js';
import {
  canApplyReview,
  fitsPreviewRequest,
  isReviewCurrent,
  type ProgramImportReview,
  programExportText,
  transferFor,
} from '../../../web/views/program/transfer.js';

const program: Program = {
  version: 1,
  items: [
    {
      id: 'source-id-01',
      title: 'Work',
      kind: 'task',
      child_inventory: 'unknown',
      source_ids: ['src'],
    },
  ],
  sources: [{ id: 'src', title: 'Source', classification: 'observation', custom: 'unchanged' }],
  relationships: [],
  extra: { keep: true },
};

const reading: ProgramReading = {
  program,
  exists: true,
  board_key: 'GEN',
  board_identity_state: 'unbound',
  board_version: 'board-v1',
  portfolio_file_tag: 'v1',
  observed_at: '2026-12-14T00:00:00Z',
  items: [],
  total_items: program.items.length,
  projected_items: 0,
  omitted_items: program.items.length,
  all_recorded_items_projected: false,
};

const preview: ProgramImportReview = {
  version: 'v1',
  applicable: true,
  merged: program,
  issues: [],
  counts: {
    items: { current: 0, incoming: 1, added: 1, unchanged: 0, conflicted: 0 },
    sources: { current: 0, incoming: 1, added: 1, unchanged: 0, conflicted: 0 },
    relationships: { current: 0, incoming: 0, added: 0, unchanged: 0, conflicted: 0 },
    extensions: { added: 1, unchanged: 0, conflicted: 0 },
  },
};

describe('program file transfer', () => {
  it('exports the loaded program without replacing identities or extension data', () => {
    expect(JSON.parse(programExportText(program))).toEqual(program);
    expect(programExportText(program)).toContain('source-id-01');
  });

  it('does not treat a preview as current after its file version changes', () => {
    expect(isReviewCurrent(preview, reading)).toBe(true);
    expect(isReviewCurrent(preview, { ...reading, portfolio_file_tag: 'v2' })).toBe(false);
    expect(isReviewCurrent({ ...preview, version: null }, { ...reading, exists: false, portfolio_file_tag: null })).toBe(true);
  });

  it('never applies a preview with an issue, missing merge, or inapplicable result', () => {
    expect(canApplyReview(preview)).toBe(true);
    expect(
      canApplyReview({
        ...preview,
        issues: [{ code: 'record_conflict', section: 'items', id: 'A', message: 'Conflict' }],
      }),
    ).toBe(false);
    expect(canApplyReview({ ...preview, merged: undefined })).toBe(false);
    expect(canApplyReview({ ...preview, applicable: false })).toBe(false);
  });

  it('bounds the UTF-8 request including JSON escaping, not only text length', () => {
    expect(fitsPreviewRequest('{"items":[]}', null)).toBe(true);
    expect(fitsPreviewRequest('a'.repeat(1_000_001), null)).toBe(false);
    expect(fitsPreviewRequest('\u0001'.repeat(200_000), 'v1')).toBe(false);
  });

  it('retains pending review and conflict information per app without crossing apps', () => {
    const ui = createUi();
    const transfer = transferFor(ui);
    transfer.value = {
      filename: 'in.json',
      text: '{"version":1}',
      review: preview,
      pending: 'save',
      error: 'Conflict',
    };
    expect(transferFor(ui).value).toMatchObject({
      filename: 'in.json',
      pending: 'save',
      error: 'Conflict',
    });
    expect(transferFor(createUi()).value).toEqual({});
  });
});
