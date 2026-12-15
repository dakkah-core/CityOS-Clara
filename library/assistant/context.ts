import { visible } from '../context/fence.js';
import type { Program, ProgramItem, ProgramSource } from '../program/model.js';

export const PROGRAM_ASSISTANT_SOURCE_LIMIT = 3;
export const PROGRAM_ASSISTANT_ITEM_CATEGORY =
  'The selected Program item’s recorded title, kind, parent reference, status, health, owner, child-inventory declaration, stored progress, weight and schedule.';
export const PROGRAM_ASSISTANT_QUESTION_CATEGORY = 'The question you enter.';
export const PROGRAM_ASSISTANT_EXCLUDED_CATEGORIES = [
  'Other Program items and relationships.',
  'Source URIs and source-document contents.',
  'Current ticket contents, agent instructions, ticket comments, attachments and unrelated board files.',
] as const;

export interface ProgramAssistantSourceMetadata {
  id: string;
  title: string;
  revision: string | null;
  observed_at: string | null;
  classification: string;
}

function sourceMetadata(source: ProgramSource): ProgramAssistantSourceMetadata {
  return {
    id: source.id,
    title: source.title,
    revision: source.revision ?? null,
    observed_at: source.observed_at ?? null,
    classification: source.classification ?? 'unknown',
  };
}

/** The exact bounded source metadata sent to the model and shown in the pre-send disclosure. */
export function programAssistantSources(
  program: Program,
  item: ProgramItem,
): ProgramAssistantSourceMetadata[] {
  const byId = new Map(program.sources.map((source) => [source.id, source]));
  return (item.source_ids ?? []).slice(0, PROGRAM_ASSISTANT_SOURCE_LIMIT).flatMap((id) => {
    const source = byId.get(id);
    return source === undefined ? [] : [sourceMetadata(source)];
  });
}

/** Only values serialized into the model prompt; opaque revision fences stay local to Clara. */
export function programAssistantModelContext(program: Program, item: ProgramItem) {
  const sources = programAssistantSources(program, item);
  const sourceReferences = item.source_ids ?? [];
  return {
    item: {
      id: item.id,
      title: item.title,
      kind: item.kind,
      parent_id: item.parent_id ?? null,
      status_recorded: item.status ?? null,
      health_recorded: item.health ?? null,
      owner_recorded: item.owner ?? null,
      child_inventory: item.child_inventory,
      progress_recorded: item.progress ?? null,
      weight: item.weight ?? null,
      schedule: {
        state: item.schedule_state ?? 'unknown',
        start_date: item.start_date ?? null,
        due_date: item.due_date ?? null,
      },
      ticket_reference_recorded: item.ticket_id ?? null,
      sources,
      sources_omitted: Math.max(sourceReferences.length - sources.length, 0),
    },
  };
}

export function programAssistantSourceCategories(
  sources: readonly ProgramAssistantSourceMetadata[],
): string[] {
  return sources.map((source) => `Source metadata sent: ${visible(JSON.stringify(source))}.`);
}

/** The same visible JSON is reviewed in Clara and placed inside the untrusted prompt fence. */
export function serializeProgramAssistantContext(program: Program, item: ProgramItem): string {
  return visible(JSON.stringify(programAssistantModelContext(program, item)));
}

export function programAssistantDisclosureCategories(
  program: Program,
  item: ProgramItem,
  question: string,
): string[] {
  return [
    PROGRAM_ASSISTANT_ITEM_CATEGORY,
    ...(item.ticket_id == null
      ? []
      : [
          `The item’s recorded ticket reference ${visible(item.ticket_id)}; it is not resolved ticket data.`,
        ]),
    ...programAssistantSourceCategories(programAssistantSources(program, item)),
    `${PROGRAM_ASSISTANT_QUESTION_CATEGORY} ${JSON.stringify(safeProgramAssistantQuestion(question))}`,
  ];
}

export function safeProgramAssistantQuestion(question: string): string {
  return visible(question.trim().replace(/\r\n?/gu, '\n')).replace(/\n+$/gu, '');
}
