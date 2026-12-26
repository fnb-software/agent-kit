// Claude Code PreToolUse hook around core/browser-rules.mjs. Installed at .claude/agent-kit/adapters/claude/ and loaded by
// .claude/hooks/guard-browser.mjs. It reads no project config.
import { readFileSync } from 'node:fs';
import { refusal } from '../../core/browser-rules.mjs';
import { shellCommand } from './shell-input.mjs';

// Every failure caught here blocks (exit 2), on any Claude Code version. A crash outside it, such as a broken import,
// is caught by the entry file, and by "onFailure": "block" in .claude/settings.json.
try {
  const input = JSON.parse(readFileSync(0, 'utf8'));
  const shell = shellCommand(input); // null: a WebSocket watch, which runs no command
  const refused = shell && refusal({ ...shell, cwd: input.cwd });
  if (refused) {
    process.stderr.write(`${refused}\n`);
    process.exitCode = 2;
  }
} catch (error) {
  process.stderr.write(`Blocked: the browser guard failed (${error.message}).\n`);
  process.exitCode = 2;
}
