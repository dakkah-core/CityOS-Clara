/** Shared, credential-free contracts for the optional local model-assistant UI. */
import { z } from 'zod';

export const assistantProviderSchema = z.enum(['opencodex', 'openai']);
export type AssistantProviderId = z.infer<typeof assistantProviderSchema>;

export const assistantModelChoiceSchema = z.strictObject({
  id: z.string().min(1).max(200),
  label: z.string().min(1).max(200),
});

export const assistantStatusSchema = z.strictObject({
  provider: assistantProviderSchema,
  title: z.string().min(1).max(200),
  disclosure: z.string().min(1).max(600),
  available: z.boolean(),
  models: z.array(assistantModelChoiceSchema).max(200),
  selected_model: z.string().max(200).nullable(),
  preference_tag: z.string().max(128).nullable(),
  unavailable: z
    .strictObject({ code: z.string().max(80), message: z.string().max(400) })
    .optional(),
  preference_error: z
    .strictObject({ code: z.string().max(80), message: z.string().max(400) })
    .optional(),
});

export const assistantDisclosureSchema = z.strictObject({
  provider: assistantProviderSchema,
  provider_title: z.string().min(1).max(200),
  model: z.string().min(1).max(200),
  /** Local, non-secret preference revision used to bind the pre-send acknowledgement. */
  preference_tag: z.string().max(128).nullable(),
  external_transmission: z.string().min(1).max(600),
  item_id: z.string().min(1).max(200),
  ticket_reference_recorded: z.string().max(200).nullable(),
  board_key: z.string().min(1).max(200),
  board_identity_state: z.literal('unbound'),
  board_version: z.string().max(200),
  portfolio_file_tag: z.string().max(1024).nullable(),
  observed_at: z.string().max(128),
  included: z.strictObject({
    program_items: z.literal(1),
    /** This v1 sends no live ticket summary; only the Program record's link string is included. */
    ticket_summaries: z.literal(0),
    source_metadata: z.number().int().min(0).max(3),
    omitted_source_metadata: z.number().int().min(0).max(100_000),
  }),
  // A 1,000-character question can expand to visible caret notation before JSON encoding.
  data_categories: z.array(z.string().min(1).max(12_000)).max(10),
  excluded_categories: z.array(z.string().min(1).max(400)).max(10),
});

export const programScheduleProposalSchema = z.strictObject({
  item_id: z.string().min(1).max(200),
  schedule_state: z.enum(['unknown', 'unscheduled', 'scheduled']),
  start_date: z.string().date().nullable(),
  due_date: z.string().date().nullable(),
  board_version: z.string().max(200),
  portfolio_file_tag: z.string().max(1024).nullable(),
  observed_at: z.string().max(128),
  model: z.string().min(1).max(200),
});

const assistantUsageSchema = z.strictObject({
  input_tokens: z.number().int().nonnegative().max(10_000_000).optional(),
  output_tokens: z.number().int().nonnegative().max(10_000_000).optional(),
  total_tokens: z.number().int().nonnegative().max(10_000_000).optional(),
});

export const assistantStreamEventSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('disclosure'), disclosure: assistantDisclosureSchema }),
  z.strictObject({ type: z.literal('text_delta'), delta: z.string().max(24_000) }),
  z.strictObject({ type: z.literal('proposal'), proposal: programScheduleProposalSchema }),
  z.strictObject({ type: z.literal('completed'), usage: assistantUsageSchema.optional() }),
  z.strictObject({
    type: z.literal('error'),
    code: z.string().min(1).max(80),
    message: z.string().min(1).max(400),
  }),
]);

export type AssistantModelChoice = z.infer<typeof assistantModelChoiceSchema>;
export type AssistantStatus = z.infer<typeof assistantStatusSchema>;
export type AssistantDisclosure = z.infer<typeof assistantDisclosureSchema>;
export type ProgramScheduleProposal = z.infer<typeof programScheduleProposalSchema>;
export type AssistantStreamEvent = z.infer<typeof assistantStreamEventSchema>;
