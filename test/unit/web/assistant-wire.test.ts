import { describe, expect, it } from 'vitest';
import {
  assistantDisclosureSchema,
  assistantStatusSchema,
  assistantStreamEventSchema,
} from '../../../library/assistant/types.js';
import {
  parseAssistantStatus,
  parseAssistantStreamEvent,
} from '../../../web/client/assistant-wire.js';

const status = {
  provider: 'opencodex',
  title: 'OpenCodex local gateway',
  disclosure: 'The selected item and question may be routed to an upstream provider.',
  available: true,
  models: [{ id: 'model-synthetic', label: 'Synthetic model' }],
  selected_model: 'model-synthetic',
  preference_tag: 'tag-1',
};

const disclosure = {
  provider: 'opencodex',
  provider_title: 'OpenCodex local gateway',
  model: 'model-synthetic',
  preference_tag: 'tag-1',
  external_transmission: 'Selected context is sent to the configured provider.',
  item_id: 'synthetic-item',
  ticket_reference_recorded: 'DEV-1',
  board_key: 'DEV',
  board_identity_state: 'unbound',
  board_version: 'board-v1',
  portfolio_file_tag: 'file-v1',
  observed_at: '2026-12-15T00:00:00.000Z',
  included: {
    program_items: 1,
    ticket_summaries: 0,
    source_metadata: 1,
    omitted_source_metadata: 0,
  },
  data_categories: [
    'Selected Program item fields',
    'Source title/revision labels',
    'Question: Plan synthetic work',
  ],
  excluded_categories: ['Live ticket fields', 'Source document text and URI'],
};

const proposal = {
  item_id: 'synthetic-item',
  schedule_state: 'scheduled',
  start_date: '2026-12-16',
  due_date: '2026-12-20',
  board_version: 'board-v1',
  portfolio_file_tag: 'file-v1',
  observed_at: '2026-12-15T00:00:00.000Z',
  model: 'model-synthetic',
};

function assertStatusParity(candidate: unknown): void {
  const acceptedByServer = assistantStatusSchema.safeParse(candidate).success;
  const acceptedByBrowser = parseAssistantStatus(candidate) !== undefined;
  expect(acceptedByBrowser).toBe(acceptedByServer);
}

function assertEventParity(candidate: unknown): void {
  const acceptedByServer = assistantStreamEventSchema.safeParse(candidate).success;
  const acceptedByBrowser = parseAssistantStreamEvent(candidate) !== undefined;
  expect(acceptedByBrowser).toBe(acceptedByServer);
}

describe('assistant browser wire validation', () => {
  it('matches the server status schema for valid, bounded and malformed payloads', () => {
    const candidates: unknown[] = [
      status,
      {
        ...status,
        models: Array.from({ length: 200 }, (_, index) => ({
          id: `m${index}`,
          label: `Model ${index}`,
        })),
      },
      { ...status, selected_model: null, preference_tag: null },
      { ...status, unavailable: { code: 'PROVIDER_UNAVAILABLE', message: 'Unavailable.' } },
      {
        ...status,
        preference_error: { code: 'PREFERENCE_INVALID', message: 'Review the local setting.' },
      },
      { ...status, extra: 'unknown key' },
      { ...status, provider: 'other' },
      {
        ...status,
        models: Array.from({ length: 201 }, (_, index) => ({
          id: `m${index}`,
          label: `Model ${index}`,
        })),
      },
      { ...status, models: [{ id: '', label: 'Missing ID' }] },
      { ...status, unavailable: { code: 'X'.repeat(81), message: 'Long code' } },
      null,
      [],
    ];

    for (const candidate of candidates) assertStatusParity(candidate);
  });

  it('matches the server stream schema for every event, field limit and strict-key refusal', () => {
    const validEvents: unknown[] = [
      { type: 'disclosure', disclosure },
      { type: 'text_delta', delta: '' },
      { type: 'text_delta', delta: 'x'.repeat(24_000) },
      { type: 'proposal', proposal },
      { type: 'completed' },
      { type: 'completed', usage: { input_tokens: 0, output_tokens: 10, total_tokens: 10 } },
      { type: 'error', code: 'PROVIDER_UNAVAILABLE', message: 'Try again.' },
    ];
    const invalidEvents: unknown[] = [
      {
        type: 'disclosure',
        disclosure: { ...disclosure, included: { ...disclosure.included, ticket_summaries: 1 } },
      },
      { type: 'disclosure', disclosure: { ...disclosure, extra: true } },
      { type: 'text_delta', delta: 'x'.repeat(24_001) },
      { type: 'text_delta', delta: 3 },
      { type: 'proposal', proposal: { ...proposal, start_date: '2026-02-30' } },
      { type: 'proposal', proposal: { ...proposal, due_date: '2026-12-20T00:00:00Z' } },
      { type: 'proposal', proposal: { ...proposal, extra: true } },
      { type: 'completed', usage: { total_tokens: -1 } },
      { type: 'completed', usage: { unexpected: 1 } },
      { type: 'error', code: '', message: 'Empty code' },
      { type: 'error', code: 'CODE', message: '' },
      { type: 'error', code: 'CODE', message: 'message', extra: true },
      { type: 'unknown', data: 'ignored by no one' },
      null,
    ];

    for (const candidate of [...validEvents, ...invalidEvents]) assertEventParity(candidate);
  });

  it('keeps disclosure parsing aligned with the server schema at expanded question bounds', () => {
    const valid = assistantDisclosureSchema.parse(disclosure);
    expect(parseAssistantStreamEvent({ type: 'disclosure', disclosure: valid })).toEqual({
      type: 'disclosure',
      disclosure: valid,
    });

    const expanded = {
      ...disclosure,
      data_categories: [`Question: ${'<U+202E>'.repeat(1_000)}`],
    };
    assertEventParity({ type: 'disclosure', disclosure: expanded });
  });
});
