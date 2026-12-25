// A throwaway project the kit is synced into: the checks run the hooks as installed, with rugby-career's config values.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sync } from '../adapters/claude/sync.mjs';

export const CONFIG = { githubApp: 'fnb-gh-agents', leadOnlyScripts: [{ npmScript: 'tokens:pr', file: 'pr-tokens.mjs', name: 'the token report' }] };

export function fixture() {
  const project = mkdtempSync(join(tmpdir(), 'agent-kit-'));
  sync(project);
  writeFileSync(join(project, '.claude', 'agent-kit.json'), `${JSON.stringify(CONFIG, null, 2)}\n`);
  return project;
}
