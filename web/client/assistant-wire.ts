/**
 * Browser-safe validation for the optional assistant's JSON/SSE wire contract.
 * The server remains the schema authority; this small parser protects the UI without
 * pulling the server's Zod schemas into the page bundle.
 */
import type { AssistantStatus, AssistantStreamEvent } from '../../library/assistant/types.js';

type RecordValue = Record<string, unknown>;

function record(value: unknown): value is RecordValue {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function exactKeys(
  value: RecordValue,
  required: readonly string[],
  optional: readonly string[] = [],
): boolean {
  const allowed = new Set([...required, ...optional]);
  return (
    required.every((key) => Object.hasOwn(value, key)) &&
    Object.keys(value).every((key) => allowed.has(key))
  );
}

function text(value: unknown, minimum: number, maximum: number): value is string {
  return typeof value === 'string' && value.length >= minimum && value.length <= maximum;
}

function nullableText(value: unknown, maximum: number): value is string | null {
  return value === null || text(value, 0, maximum);
}

function boundedInteger(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= maximum;
}

function shortMessage(value: unknown): boolean {
  return (
    record(value) &&
    exactKeys(value, ['code', 'message']) &&
    text(value.code, 0, 80) &&
    text(value.message, 0, 400)
  );
}

function modelChoice(value: unknown): boolean {
  return (
    record(value) &&
    exactKeys(value, ['id', 'label']) &&
    text(value.id, 1, 200) &&
    text(value.label, 1, 200)
  );
}

function assistantStatus(value: unknown): value is AssistantStatus {
  if (
    !record(value) ||
    !exactKeys(
      value,
      [
        'provider',
        'title',
        'disclosure',
        'available',
        'models',
        'selected_model',
        'preference_tag',
      ],
      ['unavailable', 'preference_error'],
    ) ||
    (value.provider !== 'opencodex' && value.provider !== 'openai') ||
    !text(value.title, 1, 200) ||
    !text(value.disclosure, 1, 600) ||
    typeof value.available !== 'boolean' ||
    !Array.isArray(value.models) ||
    value.models.length > 200 ||
    !Array.from(value.models).every(modelChoice) ||
    !nullableText(value.selected_model, 200) ||
    !nullableText(value.preference_tag, 128)
  ) {
    return false;
  }
  return (
    (value.unavailable === undefined || shortMessage(value.unavailable)) &&
    (value.preference_error === undefined || shortMessage(value.preference_error))
  );
}

function stringList(value: unknown, maximumItems: number, maximumText: number): boolean {
  return (
    Array.isArray(value) &&
    value.length <= maximumItems &&
    Array.from(value).every((entry) => text(entry, 1, maximumText))
  );
}

function disclosure(value: unknown): boolean {
  if (
    !record(value) ||
    !exactKeys(value, [
      'provider',
      'provider_title',
      'model',
      'preference_tag',
      'external_transmission',
      'item_id',
      'ticket_reference_recorded',
      'board_key',
      'board_identity_state',
      'board_version',
      'portfolio_file_tag',
      'observed_at',
      'included',
      'data_categories',
      'excluded_categories',
    ]) ||
    (value.provider !== 'opencodex' && value.provider !== 'openai') ||
    !text(value.provider_title, 1, 200) ||
    !text(value.model, 1, 200) ||
    !nullableText(value.preference_tag, 128) ||
    !text(value.external_transmission, 1, 600) ||
    !text(value.item_id, 1, 200) ||
    !nullableText(value.ticket_reference_recorded, 200) ||
    !text(value.board_key, 1, 200) ||
    value.board_identity_state !== 'unbound' ||
    !text(value.board_version, 0, 200) ||
    !nullableText(value.portfolio_file_tag, 1024) ||
    !text(value.observed_at, 0, 128) ||
    !stringList(value.data_categories, 10, 12_000) ||
    !stringList(value.excluded_categories, 10, 400)
  ) {
    return false;
  }

  return (
    record(value.included) &&
    exactKeys(value.included, [
      'program_items',
      'ticket_summaries',
      'source_metadata',
      'omitted_source_metadata',
    ]) &&
    value.included.program_items === 1 &&
    value.included.ticket_summaries === 0 &&
    boundedInteger(value.included.source_metadata, 3) &&
    boundedInteger(value.included.omitted_source_metadata, 100_000)
  );
}

function isoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/u.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const monthDays = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= (monthDays[month - 1] ?? 0);
}

function nullableDate(value: unknown): value is string | null {
  return value === null || isoDate(value);
}

function scheduleProposal(value: unknown): boolean {
  return (
    record(value) &&
    exactKeys(value, [
      'item_id',
      'schedule_state',
      'start_date',
      'due_date',
      'board_version',
      'portfolio_file_tag',
      'observed_at',
      'model',
    ]) &&
    text(value.item_id, 1, 200) &&
    ['unknown', 'unscheduled', 'scheduled'].includes(String(value.schedule_state)) &&
    nullableDate(value.start_date) &&
    nullableDate(value.due_date) &&
    text(value.board_version, 0, 200) &&
    nullableText(value.portfolio_file_tag, 1024) &&
    text(value.observed_at, 0, 128) &&
    text(value.model, 1, 200)
  );
}

function usage(value: unknown): boolean {
  if (!record(value) || !exactKeys(value, [], ['input_tokens', 'output_tokens', 'total_tokens'])) {
    return false;
  }
  return ['input_tokens', 'output_tokens', 'total_tokens'].every(
    (key) => value[key] === undefined || boundedInteger(value[key], 10_000_000),
  );
}

function streamEvent(value: unknown): value is AssistantStreamEvent {
  if (!record(value) || typeof value.type !== 'string') return false;
  switch (value.type) {
    case 'disclosure':
      return exactKeys(value, ['type', 'disclosure']) && disclosure(value.disclosure);
    case 'text_delta':
      return exactKeys(value, ['type', 'delta']) && text(value.delta, 0, 24_000);
    case 'proposal':
      return exactKeys(value, ['type', 'proposal']) && scheduleProposal(value.proposal);
    case 'completed':
      return (
        exactKeys(value, ['type'], ['usage']) && (value.usage === undefined || usage(value.usage))
      );
    case 'error':
      return (
        exactKeys(value, ['type', 'code', 'message']) &&
        text(value.code, 1, 80) &&
        text(value.message, 1, 400)
      );
    default:
      return false;
  }
}

export function parseAssistantStatus(value: unknown): AssistantStatus | undefined {
  return assistantStatus(value) ? value : undefined;
}

export function parseAssistantStreamEvent(value: unknown): AssistantStreamEvent | undefined {
  return streamEvent(value) ? value : undefined;
}
