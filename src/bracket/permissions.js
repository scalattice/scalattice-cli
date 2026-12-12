import { prompt } from '../io.js';

const READ_TOOLS = new Set([
  'finish',
  'read_file',
  'glob',
  'grep',
  'list_dir',
  'todo_write',
  'web_search',
  'web_fetch',
  'git_diff',
  'diagnostics',
  'await_shell',
  'list_shells',
]);

export function createPermissions({ yolo = false, interactive = true, ask } = {}) {
  const always = new Set();
  return {
    get yolo() {
      return yolo;
    },
    setYolo(v) {
      yolo = Boolean(v);
    },
    async approve(toolName, summary) {
      if (yolo) return true;
      if (READ_TOOLS.has(toolName)) return true;
      if (always.has(toolName)) return true;
      if (!interactive) {
        throw new Error(
          `${toolName} needs approval. Re-run with --yolo (or --dangerously-skip-permissions).`
        );
      }
      if (typeof ask === 'function') {
        let answer;
        try {
          answer = String((await ask(toolName, summary)) || '')
            .trim()
            .toLowerCase();
        } catch (err) {
          if (err?.interrupted) throw err;
          throw err;
        }
        if (answer === 'a' || answer === 'always') {
          always.add(toolName);
          return true;
        }
        return answer === 'y' || answer === 'yes';
      }
      const answer = (
        await prompt(`Allow ${toolName}?\n  ${summary}\n[y]es / [n]o / [a]lways`, {
          defaultValue: 'n',
        })
      )
        .trim()
        .toLowerCase();
      if (answer === 'a' || answer === 'always') {
        always.add(toolName);
        return true;
      }
      return answer === 'y' || answer === 'yes';
    },
  };
}
