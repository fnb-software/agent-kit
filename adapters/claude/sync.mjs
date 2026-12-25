// Writes the kit into a project for Claude Code. Managed, rewritten on every run: .claude/agent-kit/ (the code), the two
// hook entry files and .claude/agent-gh.mjs that load it, and the guard entries of .claude/settings.json. The project's,
// never rewritten: .claude/agent-kit.json (created when missing) and every other setting.
import { existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { loadConfig } from '../../core/config.mjs';

const KIT = fileURLToPath(new URL('../../', import.meta.url));
const FILES = ['core/agent-gh.mjs', 'core/browser-rules.mjs', 'core/config.mjs', 'core/git-rules.mjs', 'core/shell.mjs',
  'adapters/claude/guard-browser.mjs', 'adapters/claude/guard-git.mjs'];
const GUARDS = ['guard-git.mjs', 'guard-browser.mjs'];
const MATCHER = 'Bash|PowerShell';
const MANAGED = '// Written by `npx --no agent-kit sync`, which overwrites it: change the kit, not this file.\n';
const DEFAULT_CONFIG = { githubApp: null, leadOnlyScripts: [] };

const entry = (guard) => `${MANAGED}// A guard that cannot load blocks (exit 2).
await import('../agent-kit/adapters/claude/${guard}').catch((error) => {
  process.stderr.write(\`Blocked: ${guard} could not load (\${error.message}). Run \\\`npm install\\\`, then \\\`npx --no agent-kit sync\\\`, in your own terminal.\\n\`);
  process.exit(2);
});
`;

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const isGuard = (hook, guard) => [hook?.command, ...(Array.isArray(hook?.args) ? hook.args : [])]
  .some((w) => typeof w === 'string' && w.replaceAll('\\', '/').includes(`.claude/hooks/${guard}`));

/** The project's settings with the two guard hooks, and everything else as it was. */
export function withGuards(settings) {
  if (!isObject(settings)) throw new Error('it is not a JSON object');
  const result = structuredClone(settings);
  result.hooks ??= {};
  if (!isObject(result.hooks)) throw new Error('"hooks" is not an object');
  result.hooks.PreToolUse ??= [];
  const groups = result.hooks.PreToolUse;
  if (!Array.isArray(groups) || !groups.every((g) => isObject(g) && Array.isArray(g.hooks))) {
    throw new Error('"hooks.PreToolUse" is not a list of { matcher, hooks }');
  }
  // Our entries are taken out wherever they are, so that a narrowed matcher or a dropped "onFailure" is put right.
  const emptied = new Set();
  for (const group of groups) {
    const kept = group.hooks.filter((h) => !GUARDS.some((guard) => isGuard(h, guard)));
    if (kept.length < group.hooks.length && !kept.length) emptied.add(group);
    group.hooks = kept;
  }
  let ours = groups.find((g) => g.matcher === MATCHER);
  if (!ours) groups.push(ours = { matcher: MATCHER, hooks: [] });
  ours.hooks.push(...GUARDS.map((guard) => ({ type: 'command', command: 'node', args: [`\${CLAUDE_PROJECT_DIR}/.claude/hooks/${guard}`], onFailure: 'block' })));
  result.hooks.PreToolUse = groups.filter((g) => g === ours || !emptied.has(g));
  return result;
}

/** A folder's path as the file system has it, comparable on Windows whatever case it was typed in. */
function real(path) {
  let found = resolve(path);
  try { found = realpathSync.native(found); } catch { /* not there: compared as written */ }
  return process.platform === 'win32' ? found.toLowerCase() : found;
}

function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** Returns the lines to print; `problems` are what the user still has to put right. */
export function sync(target) {
  if (!existsSync(target) || !statSync(target).isDirectory()) throw new Error(`${target} is not a folder`);
  // There, .claude/ holds the user's own settings: the hooks would look for their files in every project and block.
  if (real(target) === real(homedir())) throw new Error(`${target} is your home folder, not a project: nothing was written`);
  const { version } = JSON.parse(readFileSync(join(KIT, 'package.json'), 'utf8'));
  const claude = join(target, '.claude');

  // Settings are read and merged first: nothing is written into a project whose settings cannot take the hooks.
  const settingsPath = join(claude, 'settings.json');
  let before = null;
  let settings;
  try {
    if (existsSync(settingsPath)) before = JSON.parse(readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, ''));
    settings = withGuards(before ?? {});
  } catch (error) {
    throw new Error(`${settingsPath} cannot be updated (${error.message}): nothing was written`);
  }

  const installed = join(claude, 'agent-kit');
  rmSync(installed, { recursive: true, force: true });
  for (const file of FILES) write(join(installed, file), readFileSync(join(KIT, file)));
  write(join(installed, 'version.json'), json({ version }));
  for (const guard of GUARDS) write(join(claude, 'hooks', guard), entry(guard));
  write(join(claude, 'agent-gh.mjs'), `${MANAGED}import './agent-kit/core/agent-gh.mjs';\n`);
  if (!isDeepStrictEqual(before, settings)) write(settingsPath, json(settings));

  const lines = [`agent-kit ${version} written to ${claude}`];
  const problems = [];
  const configPath = join(claude, 'agent-kit.json');
  if (!existsSync(configPath)) {
    write(configPath, json(DEFAULT_CONFIG));
    lines.push(`Created ${configPath}: set githubApp and leadOnlyScripts there.`);
  }
  try { loadConfig(configPath); } catch (error) {
    problems.push(`${configPath}: ${error.message}. The git guard blocks every command until this is fixed.`);
  }
  if (settings.disableAllHooks) problems.push(`${settingsPath} has "disableAllHooks": the guards do not run.`);
  const localPath = join(claude, 'settings.local.json');
  if (existsSync(localPath)) {
    try {
      const local = JSON.parse(readFileSync(localPath, 'utf8').replace(/^\uFEFF/, ''));
      if (local?.disableAllHooks) problems.push(`${localPath} has "disableAllHooks": the guards do not run.`);
    } catch (error) {
      problems.push(`${localPath} cannot be read (${error.message}), so it was not checked for "disableAllHooks".`);
    }
  }
  lines.push('Commit .claude/: a fresh clone or worktree has only what is committed.');
  return { lines, problems };
}
