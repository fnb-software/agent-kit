// Vibe pre_tool hook around core/project-rules.mjs: the shell tools and the file tools. Installed at
// .claude/agent-kit/adapters/vibe/ and loaded by .vibe/hooks/agent-kit-guard-project.mjs. It reads no project config.
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { configure, fileRefusal, refusal } from '../../core/project-rules.mjs';
import { byShell, guard } from './hook.mjs';

const project = (path) => fileURLToPath(new URL(`../../../../${path}`, import.meta.url)); // a file of <project>/

guard('own-project guard', ({ shell, file }) => {
  if (!shell && !file) return null;
  configure({
    project: resolve(project('.')),
    fileIssue: `node "${project('.claude/agent-gh.mjs').replaceAll('\\', '/')}" file-issue`,
    tool: 'Vibe',
  });
  return shell ? byShell(shell, refusal) : fileRefusal(file);
}, 'This is a fault of the agent kit: tell the user. To get on, the user removes the agent-kit-guard-project hook from .vibe/hooks.toml in their own editor, or installs the previous version of the kit.');
