/** Pure updates for the program editor; only explicitly edited fields are replaced. */
import type {
  Program,
  ProgramRelationship,
  ProgramSource,
} from '../../../library/program/model.js';

export function putSource(program: Program, source: ProgramSource, originalId?: string): Program {
  if (originalId === undefined && program.sources.some((entry) => entry.id === source.id)) {
    throw new Error(`Source ID ${source.id} already exists.`);
  }
  if (originalId !== undefined && originalId !== source.id)
    throw new Error('Source IDs cannot be changed.');
  const original = program.sources.find((entry) => entry.id === originalId);
  if (originalId !== undefined && original === undefined)
    throw new Error('The source being edited is missing.');
  return {
    ...program,
    sources:
      original === undefined
        ? [...program.sources, source]
        : program.sources.map((entry) => (entry.id === originalId ? source : entry)),
  };
}

export function putRelationship(
  program: Program,
  relation: ProgramRelationship,
  originalId?: string,
): Program {
  if (originalId === undefined && program.relationships.some((entry) => entry.id === relation.id)) {
    throw new Error(`Relationship ID ${relation.id} already exists.`);
  }
  if (originalId !== undefined && originalId !== relation.id)
    throw new Error('Relationship IDs cannot be changed.');
  const original = program.relationships.find((entry) => entry.id === originalId);
  if (originalId !== undefined && original === undefined)
    throw new Error('The relationship being edited is missing.');
  return {
    ...program,
    relationships:
      original === undefined
        ? [...program.relationships, relation]
        : program.relationships.map((entry) => (entry.id === originalId ? relation : entry)),
  };
}
