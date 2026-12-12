const READ_ONLY = new Set([
  'finish',
  'read_file',
  'glob',
  'grep',
  'list_dir',
  'web_search',
  'web_fetch',
  'git_diff',
  'diagnostics',
  'todo_write',
  'await_shell',
  'list_shells',
  'memory_read',
  'memory_write',
  'memory_search',
  'memory_save',
  'publish_finding',
  'await_agents',
]);

/** Tools that are safe to run in parallel with each other. */
export function isParallelSafeTool(name) {
  const n = String(name || '');
  if (n === 'spawn_agent' || n === 'delegate') return true;
  return READ_ONLY.has(n) || n.startsWith('mcp__');
}
