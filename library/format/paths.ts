/** Where each record lives inside `.clara`. The layout is part of the format (docs/FORMAT.md). */

export const CONFIG_PATH = 'config.json';
export const IDEA_PATH = 'idea.md';

export const TICKETS_DIR = 'tickets';
export const ARCHIVE_DIR = 'archive';
export const SPRINTS_DIR = 'sprints';
export const RELEASES_DIR = 'releases';
export const AGENTS_DIR = 'agents';
export const VIEWS_DIR = 'views';
export const ACTIVITY_DIR = 'activity';
export const PLAYBOOKS_DIR = 'playbooks';
export const DOCS_DIR = 'docs';
export const TEMPLATES_DIR = 'templates';
/** Versioned Program saved views are separate from ticket views in `views/`. */
export const PROGRAM_VIEWS_DIR = 'program/views';
export const DECISIONS_DIR = 'docs/decisions';
/** How the project works: one free Markdown file every context pack opens with. */
export const CONVENTIONS_PATH = 'docs/conventions.md';
/** The page `docs/conventions.md` is, by name. */
export const CONVENTIONS_PAGE = 'conventions';

export function ticketPath(id: string): string {
  return `${TICKETS_DIR}/${id}.md`;
}

export function archivePath(id: string): string {
  return `${ARCHIVE_DIR}/${id}.md`;
}

export function sprintPath(id: string): string {
  return `${SPRINTS_DIR}/${id}.md`;
}

export function releasePath(id: string): string {
  return `${RELEASES_DIR}/${id}.md`;
}

export function agentPath(name: string): string {
  return `${AGENTS_DIR}/${name}.md`;
}

export function viewPath(name: string): string {
  return `${VIEWS_DIR}/${name}.json`;
}

/** `program/views/payments.json` */
export function programViewPath(name: string): string {
  return `${PROGRAM_VIEWS_DIR}/${name}.json`;
}

/** A ticket template, by its name: `templates/bug.md`. */
export function templatePath(name: string): string {
  return `${TEMPLATES_DIR}/${name}.md`;
}

/** The folder each kind of note lives in. */
export function noteDir(kind: 'playbook' | 'decision'): string {
  return kind === 'playbook' ? PLAYBOOKS_DIR : DECISIONS_DIR;
}

export function notePath(kind: 'playbook' | 'decision', name: string): string {
  return `${noteDir(kind)}/${name}.md`;
}

/** A page people keep in `docs/` beside the decisions: the conventions, a spec, a retro. */
export function pagePath(name: string): string {
  return `${DOCS_DIR}/${name}.md`;
}

/**
 * The record a path directly inside a folder names: `tickets/GEN-12.md` in `tickets` with
 * `.md` gives `GEN-12`. Files in sub-folders and files with another extension give nothing.
 */
export function nameIn(path: string, dir: string, extension: string): string | undefined {
  if (!path.startsWith(`${dir}/`) || !path.endsWith(extension)) return undefined;
  const name = path.slice(dir.length + 1, path.length - extension.length);
  return name === '' || name.includes('/') ? undefined : name;
}

/** What `clara init` writes so that git treats the folder the way Clara expects. */
export const GITIGNORE_PATH = '.gitignore';
export const GITIGNORE_TEXT = '.cache/\n.local/\n';
export const GITATTRIBUTES_PATH = '.gitattributes';
export const GITATTRIBUTES_TEXT = 'activity/*.jsonl merge=union\n';
