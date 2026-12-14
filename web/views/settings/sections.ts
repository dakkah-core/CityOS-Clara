/**
 * The sections of Settings, by the id of each one's heading, so the palette can open the page
 * at one. Settings scrolls to the section its address names.
 */
export const SETTINGS_SECTIONS = [
  { id: 'settings-project', title: 'Project', keywords: 'name key' },
  { id: 'settings-people', title: 'People', keywords: 'team members' },
  { id: 'settings-review', title: 'Review', keywords: 'reviewer approve' },
  { id: 'settings-checks', title: 'Checks', keywords: 'tests lint commands' },
  { id: 'settings-limits', title: 'Limits and automations', keywords: 'wip work in progress' },
  { id: 'settings-runs', title: 'Agent runs', keywords: 'conductor base branch setup' },
  { id: 'settings-routing', title: 'Routing', keywords: 'agent model route' },
  { id: 'settings-model-provider', title: 'Model provider', keywords: 'opencodex AI inference' },
  { id: 'settings-routines', title: 'Routines', keywords: 'recurring schedule' },
  { id: 'settings-agents', title: 'Agent profiles', keywords: 'claude codex gemini' },
  { id: 'settings-setup', title: 'Set up an agent', keywords: 'install mcp plugin' },
  { id: 'settings-alerts', title: 'Browser notifications', keywords: 'alerts notify' },
] as const;
