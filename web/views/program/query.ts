import type { Program } from '../../../library/program/model.js';
import type { ProjectedProgramItem } from '../../../library/program/projection.js';
import {
  PROGRAM_QUERY_FIELDS,
  PROGRAM_QUERY_LIMIT,
  type ProgramQueryField,
  type ProgramSelection as QuerySelection,
  selectProgramItems as selectProgramQuery,
} from '../../../library/program/query.js';

export type { ProgramQueryField };
export { PROGRAM_QUERY_FIELDS, PROGRAM_QUERY_LIMIT };

export interface ProgramSelection extends QuerySelection {
  /** Primary-parent ancestors needed to explain matching items. */
  contextIds: ReadonlySet<string>;
  /** Matching ancestors whose branch must be open to reveal a result in Hierarchy. */
  ancestorIds: ReadonlySet<string>;
}

function allAncestorIds(program: Program, itemIds: ReadonlySet<string>): Set<string> {
  const byId = new Map(program.items.map((item) => [item.id, item]));
  const ancestors = new Set<string>();
  for (const itemId of itemIds) {
    const seen = new Set([itemId]);
    let cursor = byId.get(itemId);
    while (cursor?.parent_id != null && !seen.has(cursor.parent_id)) {
      const parentId = cursor.parent_id;
      seen.add(parentId);
      ancestors.add(parentId);
      cursor = byId.get(parentId);
    }
  }
  return ancestors;
}

/** Add the view-only ancestor path state to the shared library query result. */
export function selectProgramItems(input: {
  program: Program;
  projection: readonly ProjectedProgramItem[];
  query: string;
}): ProgramSelection {
  const selection = selectProgramQuery(input);
  const ancestorIds = selection.valid
    ? allAncestorIds(input.program, selection.matchIds)
    : new Set<string>();
  return {
    ...selection,
    ancestorIds,
    contextIds: new Set([...ancestorIds].filter((id) => !selection.matchIds.has(id))),
  };
}

/** Select map nodes with matching work prioritized, then add ancestor context within the bound. */
export function mapItemsForSelection(
  program: Program,
  selection: ProgramSelection,
  limit: number,
): {
  program: Program;
  matches: ReadonlySet<string>;
  renderedMatches: number;
  context: number;
  omittedAncestors: number;
} {
  const selected = new Set<string>();
  const matching = selection.matches.slice(0, limit);
  for (const item of matching) selected.add(item.id);
  let context = 0;
  let renderedMatches = matching.length;
  const byId = new Map(program.items.map((item) => [item.id, item]));
  for (const item of matching) {
    const seen = new Set([item.id]);
    let cursor = byId.get(item.id);
    while (cursor?.parent_id != null && !seen.has(cursor.parent_id) && selected.size < limit) {
      const parentId = cursor.parent_id;
      seen.add(parentId);
      if (!selected.has(parentId)) {
        selected.add(parentId);
        if (selection.matchIds.has(parentId)) renderedMatches += 1;
        else context += 1;
      }
      cursor = byId.get(parentId);
    }
  }
  const renderedMatchIds = new Set([...selected].filter((id) => selection.matchIds.has(id)));
  const requiredAncestors = allAncestorIds(program, renderedMatchIds);
  return {
    program: {
      ...program,
      items: program.items.filter((item) => selected.has(item.id)),
    },
    matches: selection.matchIds,
    renderedMatches,
    context,
    omittedAncestors: [...requiredAncestors].filter(
      (id) => !selected.has(id) && !selection.matchIds.has(id),
    ).length,
  };
}

/** Hierarchy retains all known matches plus the full primary-parent paths needed for context. */
export function hierarchyProgramForSelection(
  program: Program,
  selection: ProgramSelection,
): Program {
  const visibleIds = new Set([...selection.matchIds, ...selection.contextIds]);
  return {
    ...program,
    items: program.items.filter((item) => visibleIds.has(item.id)),
  };
}
