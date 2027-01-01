// Writes the kit into a project for Claude Code. Managed, rewritten on every run: .claude/agent-kit/ (the code), the
// hook entry files, .claude/agent-gh.mjs, .claude/agent-cleanup.mjs and
// .claude/agent-screenshots.mjs that load it, the guard entries of .claude/settings.json, the shared rules and
// the agent files (see roles.mjs; one the project wrote itself is left and reported). The project's, never rewritten:
// .claude/agent-kit.json and the project file (both created when missing) and every other setting.
// A project that lists "vibe" under "tools" in its config also gets the Vibe adapter (../vibe/sync.mjs).
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { loadConfig } from '../../core/config.mjs';
import { installed as hasVibe, plan as planVibe, VIBE_FILES } from '../vibe/sync.mjs';
import { isManaged, PROJECT, roleFiles } from './roles.mjs';

const KIT = fileURLToPath(new URL('../../', import.meta.url));
const FILES = ['core/agent-cleanup.mjs', 'core/agent-gh.mjs', 'core/agent-screenshots.mjs', 'core/browser-rules.mjs', 'core/cleanup.mjs', 'core/config.mjs', 'core/git-rules.mjs',
  'core/github.mjs', 'core/lead-script.mjs', 'core/project-rules.mjs', 'core/screenshots.mjs', 'core/shell.mjs', 'core/watch-cli.mjs', 'core/watch-poll.mjs', 'core/watch-state.mjs', 'adapters/claude/context.mjs',
  'adapters/claude/guard-browser.mjs', 'adapters/claude/guard-git.mjs', 'adapters/claude/guard-project.mjs'];
/** The hook entries of the settings: by event, which tools each guard judges. */
const HOOKS = {
  PreToolUse: [
    { matcher: 'Bash|PowerShell', guards: ['guard-git.mjs', 'guard-browser.mjs'] },
    { matcher: 'Bash|PowerShell|Edit|MultiEdit|Write|NotebookEdit', guards: ['guard-project.mjs'] },
  ],
  // The shell commands embedded in a skill or command run without PreToolUse. Claude Code 2.1.332 or later.
  PreSkillShellCommand: [{ matcher: 'Bash|PowerShell', guards: ['guard-git.mjs', 'guard-browser.mjs', 'guard-project.mjs'] }],
};
const GUARDS = [...new Set(Object.values(HOOKS).flat().flatMap((h) => h.guards))];
const MANAGED = '// Written by `npx --no agent-kit sync`, which overwrites it: change the kit, not this file.\n';
// Entry files carry this JavaScript marker on their first line. A BOM or CRLF does not change ownership.
const isEntryManaged = (text) => text.replace(/^\uFEFF/, '').startsWith(MANAGED.trimEnd());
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

/** One event's list of hook groups with our entries as `entries` has them, and every other hook as it was. */
function wire(groups, event, entries) {
  if (!Array.isArray(groups) || !groups.every((g) => isObject(g) && Array.isArray(g.hooks))) {
    throw new Error(`"hooks.${event}" is not a list of { matcher, hooks }`);
  }
  // Our entries are taken out wherever they are, so that a narrowed matcher or a dropped "onFailure" is put right.
  const emptied = new Set();
  for (const group of groups) {
    const kept = group.hooks.filter((h) => !GUARDS.some((guard) => isGuard(h, guard)));
    if (kept.length < group.hooks.length && !kept.length) emptied.add(group);
    group.hooks = kept;
  }
  const ours = new Set();
  for (const { matcher, guards } of entries) {
    let group = groups.find((g) => g.matcher === matcher);
    if (!group) groups.push(group = { matcher, hooks: [] });
    group.hooks.push(...guards.map((guard) => ({ type: 'command', command: 'node', args: [`\${CLAUDE_PROJECT_DIR}/.claude/hooks/${guard}`], onFailure: 'block' })));
    ours.add(group);
  }
  return groups.filter((g) => ours.has(g) || !emptied.has(g));
}

/** The project's settings with the guard hooks and, if it set none, worktrees starting from HEAD; all else as it was. */
export function withGuards(settings) {
  if (!isObject(settings)) throw new Error('it is not a JSON object');
  const result = structuredClone(settings);
  result.hooks ??= {};
  if (!isObject(result.hooks)) throw new Error('"hooks" is not an object');
  for (const [event, entries] of Object.entries(HOOKS)) result.hooks[event] = wire(result.hooks[event] ?? [], event, entries);
  // The lead's steps count on it. A project's own value is its own.
  result.worktree ??= {};
  if (isObject(result.worktree)) result.worktree.baseRef ??= 'head';
  return result;
}

/** A folder's path as the file system has it, comparable on Windows whatever case it was typed in. */
function real(path) {
  let found = resolve(path);
  try { found = realpathSync.native(found); } catch { /* not there: compared as written */ }
  return process.platform === 'win32' ? found.toLowerCase() : found;
}

/** The project's own files under .claude/agents/ that take one of the names of the kit's agents. */
function namesakes(target, agents) {
  const folder = join(target, '.claude', 'agents');
  if (!existsSync(folder)) return [];
  const ours = new Set(agents.map((a) => join(target, a.path)));
  return readdirSync(folder, { recursive: true })
    .map((file) => join(folder, file))
    .filter((path) => path.endsWith('.md') && !ours.has(path) && statSync(path).isFile())
    .flatMap((path) => {
      const [, head = ''] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(path, 'utf8')) ?? [];
      const [, name] = /^name:[ \t]*["']?([\w-]+)/m.exec(head) ?? [];
      return agents.some((a) => a.name === name) ? [{ path, name }] : [];
    });
}

/**
 * Whether the project asks for the Vibe adapter: the only place that decides it. With a config that cannot be read, the
 * project keeps what it has: its guards are not removed on a typo.
 */
function wantsVibe(target) {
  const path = join(target, '.claude', 'agent-kit.json');
  if (!existsSync(path)) return hasVibe(target);
  try { return loadConfig(path).tools?.includes('vibe') ?? false; } catch { return hasVibe(target); }
}

function write(path, content) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

/** Returns the lines to print; `problems` are what the user still has to put right. */
export function sync(target, { overwrite = false } = {}) {
  if (!existsSync(target) || !statSync(target).isDirectory()) throw new Error(`${target} is not a folder`);
  // There, .claude/ holds the user's own settings: the hooks would look for their files in every project and block.
  if (real(target) === real(homedir())) throw new Error(`${target} is your home folder, not a project: nothing was written`);
  const { version } = JSON.parse(readFileSync(join(KIT, 'package.json'), 'utf8'));
  const claude = join(target, '.claude');
  const entries = [
    ...GUARDS.map((guard) => ({ path: join(claude, 'hooks', guard), content: entry(guard) })),
    ...['agent-gh.mjs', 'agent-cleanup.mjs', 'agent-screenshots.mjs'].map((script) => ({
      path: join(claude, script), content: `${MANAGED}import './agent-kit/core/${script}';\n`,
    })),
  ];
  const collisions = entries.filter(({ path }) => existsSync(path) && !isEntryManaged(readFileSync(path, 'utf8')));
  if (collisions.length && !overwrite) {
    return {
      lines: [],
      problems: collisions.map(({ path }) => `${path} is an unmarked project-owned file; nothing was written. Rerun with --overwrite to replace it.`),
    };
  }

  // Settings are read and merged before anything is written: nothing is written into a project whose settings cannot take the hooks.
  const settingsPath = join(claude, 'settings.json');
  let before = null;
  let settings;
  try {
    if (existsSync(settingsPath)) before = JSON.parse(readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, ''));
    settings = withGuards(before ?? {});
  } catch (error) {
    throw new Error(`${settingsPath} cannot be updated (${error.message}): nothing was written`);
  }

  // Composed before anything is written, so that a fault in the kit's texts leaves the project as it was.
  const { managed, seeded } = roleFiles();
  const vibe = wantsVibe(target);
  const writeVibe = planVibe(target, vibe);

  const installed = join(claude, 'agent-kit');
  rmSync(installed, { recursive: true, force: true });
  for (const file of [...FILES, ...(vibe ? VIBE_FILES : [])]) write(join(installed, file), readFileSync(join(KIT, file)));
  write(join(installed, 'version.json'), json({ version }));
  for (const { path, content } of entries) write(path, content);
  if (!isDeepStrictEqual(before, settings)) write(settingsPath, json(settings));

  const inVibe = writeVibe();
  const lines = [
    `agent-kit ${version} written to ${claude}`,
    ...inVibe.lines,
    ...collisions.map(({ path }) => `Overwrote ${path} with --overwrite (unmarked project-owned file).`),
  ];
  const problems = [...inVibe.problems];
  for (const file of managed) {
    const path = join(target, file.path);
    if (existsSync(path) && !isManaged(file, readFileSync(path, 'utf8'))) {
      problems.push(`${path} is the project's own and was left as it is, so the kit's version is not in use. To take the kit's: move what is particular to this project into ${PROJECT}, delete or rename the file, and run sync again.`);
    } else write(path, file.content);
  }
  for (const { path, name } of namesakes(target, managed.filter((f) => f.name))) {
    problems.push(`${path} is also an agent named "${name}": only one of the two is used. Rename or delete it.`);
  }
  for (const file of seeded) {
    const path = join(target, file.path);
    if (!existsSync(path)) {
      write(path, file.content);
      lines.push(`Created ${path}: fill it in. Until then, every change needs a human review.`);
    } else if (/^Status: not filled in/m.test(readFileSync(path, 'utf8'))) {
      lines.push(`${path} is not filled in: every change needs a human review.`);
    }
  }
  const configPath = join(claude, 'agent-kit.json');
  if (!existsSync(configPath)) {
    // A project that has the Vibe hooks already keeps listing it, or the next run would remove them.
    write(configPath, json(vibe ? { ...DEFAULT_CONFIG, tools: ['vibe'] } : DEFAULT_CONFIG));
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
