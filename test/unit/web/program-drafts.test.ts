import { describe, expect, it } from 'vitest';
import { createUi } from '../../../web/state/ui.js';
import { programDraftsFor } from '../../../web/views/program/drafts.js';

describe('program draft state', () => {
  it('keeps the same draft, version and pending save across view re-entry', () => {
    const ui = createUi();
    const first = programDraftsFor(ui);
    const base = { version: 1 as const, items: [], sources: [], relationships: [] };
    first.value = {
      saving: true,
      draft: {
        base,
        version: 'v1',
        boardVersion: 'board-v1',
        editing: undefined,
        id: 'A',
        title: 'Kept',
        kind: 'task',
        parent: '',
        status: '',
        owner: '',
        inventory: 'unknown',
        progress: '',
        weight: '1',
        ticket: '',
        resolvedTicketId: '',
        resolvedTicketArchived: false,
        sourceIds: [],
        scheduleState: 'unknown',
        startDate: '',
        dueDate: '',
        scheduleEdited: false,
      },
    };
    const reopened = programDraftsFor(ui);
    expect(reopened).toBe(first);
    expect(reopened.value.saving).toBe(true);
    expect(reopened.value.draft).toMatchObject({ title: 'Kept', version: 'v1' });
    first.value = { ...first.value, saving: false, error: 'Conflict' };
    expect(reopened.value).toMatchObject({
      saving: false,
      error: 'Conflict',
      draft: { title: 'Kept' },
    });
  });

  it('does not share a draft or cached reading between separate app instances', () => {
    const first = programDraftsFor(createUi());
    const second = programDraftsFor(createUi());
    first.value = {
      saving: true,
      reading: {
        program: { version: 1, items: [], sources: [], relationships: [] },
        exists: true,
        board_key: 'GEN',
        board_identity_state: 'unbound',
        board_version: 'board-v1',
        portfolio_file_tag: 'v1',
        observed_at: '2026-12-14T00:00:00Z',
        items: [],
        total_items: 0,
        projected_items: 0,
        omitted_items: 0,
        all_recorded_items_projected: true,
      },
    };
    expect(second.value).toEqual({ saving: false });
  });
});
