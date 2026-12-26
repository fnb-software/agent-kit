// A throwaway project the kit is synced into, with made-up config values: the checks judge most cases in its installed
// adapters (hooks.mjs), and run its hooks as processes for the wiring.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sync } from '../adapters/claude/sync.mjs';

export const CONFIG = { githubApp: 'my-agents-app', leadOnlyScripts: [{ npmScript: 'report:pr', file: 'pr-report.mjs', name: 'the pull request report' }] };

export function fixture() {
  const project = mkdtempSync(join(tmpdir(), 'agent-kit-'));
  sync(project);
  writeFileSync(join(project, '.claude', 'agent-kit.json'), `${JSON.stringify(CONFIG, null, 2)}\n`);
  return project;
}
