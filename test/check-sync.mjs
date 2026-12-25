// Checks `agent-kit sync`: a fresh project, a re-run, a project with its own settings and config, and that the installed
// guards block when their config or code is missing or broken.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = fileURLToPath(new URL('..', import.meta.url));
const BIN = join(KIT, 'bin/agent-kit.mjs');
const root = mkdtempSync(join(tmpdir(), 'agent-kit-sync-'));
let failures = 0;
let checks = 0;
const check = (ok, text) => { checks++; if (!ok) { failures++; console.log(`FAIL ${text}`); } };

const folder = (name, files = {}) => {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  return dir;
};
const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8' });
const read = (dir, path) => readFileSync(join(dir, path), 'utf8');
const snapshot = (dir) => Object.fromEntries(readdirSync(dir, { recursive: true })
  .filter((f) => statSync(join(dir, f)).isFile()).sort().map((f) => [f.replaceAll('\\', '/'), read(dir, f)]));
const hook = (dir, guard, command, extra = {}) => spawnSync(process.execPath, [join(dir, '.claude/hooks', guard)],
  { encoding: 'utf8', input: JSON.stringify({ tool_name: 'Bash', tool_input: { command }, cwd: dir, ...extra }) });
const guards = (settings, matcher = 'Bash|PowerShell') => (settings.hooks?.PreToolUse ?? []).filter((g) => g.matcher === matcher).flatMap((g) => g.hooks);
const wired = (settings, guard) => guards(settings).filter((h) => h.command === 'node' && h.args?.[0] === `\${CLAUDE_PROJECT_DIR}/.claude/hooks/${guard}` && h.onFailure === 'block' && !h.async && !h.asyncRewake).length === 1;
const bothWired = (settings, where) => {
  for (const guard of ['guard-git.mjs', 'guard-browser.mjs']) check(wired(settings, guard), `${where}: ${guard} should be wired once, on both shells, blocking on failure`);
};

// A fresh project: the files, the hooks, a default config, the version.
const fresh = folder('fresh');
const first = run('sync', fresh);
check(first.status === 0, `sync into an empty folder should pass: ${first.stderr}`);
bothWired(JSON.parse(read(fresh, '.claude/settings.json')), 'fresh project');
const { version } = JSON.parse(readFileSync(join(KIT, 'package.json'), 'utf8'));
check(JSON.parse(read(fresh, '.claude/agent-kit/version.json')).version === version, 'the kit version should be recorded');
check(read(fresh, '.claude/agent-kit.json').includes('"githubApp": null'), 'a default config should be created');
check(hook(fresh, 'guard-git.mjs', 'ls').status === 0, 'the installed git guard should let a plain command run');
check(hook(fresh, 'guard-git.mjs', 'git push').status === 2, 'the installed git guard should block a bare push');
check(hook(fresh, 'guard-browser.mjs', 'msedge').status === 2, 'the installed browser guard should block Edge');
check(hook(fresh, 'guard-browser.mjs', 'ls').status === 0, 'the installed browser guard should let a plain command run');
const whoami = spawnSync(process.execPath, [join(fresh, '.claude/agent-gh.mjs'), 'whoami'], { cwd: fresh, encoding: 'utf8' });
check(whoami.status === 0 && whoami.stdout.trim() === "the user's own account" && whoami.stderr.includes('no githubApp'), `with no app the wrapper should act as the user and say so: ${whoami.stdout}${whoami.stderr}`);

// A second run changes nothing, and clears what an older version left in the managed folder.
const before = snapshot(fresh);
writeFileSync(join(fresh, '.claude/agent-kit/core/gone.mjs'), 'old\n');
check(run('sync', fresh).status === 0, 'a second sync should pass');
check(JSON.stringify(snapshot(fresh)) === JSON.stringify(before), 'a second sync should leave the project identical');

// A project with its own settings, hooks, config and files keeps them.
const config = '{ "githubApp": "my-app",\n  "leadOnlyScripts": [{ "npmScript": "report", "file": "report.mjs" }] }\n';
const other = { type: 'command', command: 'node', args: ['other.mjs'] };
const edits = { matcher: 'Edit|Write', hooks: [other] };
const own = folder('own', {
  '.claude/settings.json': JSON.stringify({
    permissions: { allow: ['Bash(ls:*)'] }, env: { X: '1' },
    hooks: {
      SessionStart: [{ hooks: [other] }],
      // A narrowed guard without onFailure is put right; the hook sharing its group stays.
      PreToolUse: [edits, { matcher: 'Bash', hooks: [{ type: 'command', command: 'node', args: ['${CLAUDE_PROJECT_DIR}/.claude/hooks/guard-git.mjs'] }, other] },
        { matcher: 'PowerShell', hooks: [{ type: 'command', command: 'node .claude/hooks/guard-browser.mjs' }] }],
    },
  }),
  '.claude/agent-kit.json': config,
  '.claude/hooks/mine.mjs': 'mine\n',
  'AGENTS.md': 'the project\'s\n',
});
check(run('sync', own).status === 0, 'sync into a project with settings should pass');
const merged = JSON.parse(read(own, '.claude/settings.json'));
bothWired(merged, 'existing settings');
check(JSON.stringify(merged.permissions) === '{"allow":["Bash(ls:*)"]}' && merged.env.X === '1' && merged.hooks.SessionStart.length === 1, 'other settings should be kept');
check(JSON.stringify(merged.hooks.PreToolUse.slice(0, 2)) === JSON.stringify([edits, { matcher: 'Bash', hooks: [other] }]) && merged.hooks.PreToolUse.length === 3, `other hooks should be kept, and an emptied group dropped: ${JSON.stringify(merged.hooks.PreToolUse)}`);
check(read(own, '.claude/agent-kit.json') === config, 'an existing config should not be touched');
check(read(own, '.claude/hooks/mine.mjs') === 'mine\n' && read(own, 'AGENTS.md') === "the project's\n", "the project's own files should not be touched");
check(hook(own, 'guard-git.mjs', 'npm run report', { agent_id: 'a', agent_type: 'implementer' }).status === 2, "the project's lead-only script should be refused to a subagent");
check(hook(own, 'guard-git.mjs', 'npm run report:pr', { agent_id: 'a', agent_type: 'implementer' }).status === 0, "another project's script should not be refused");
const text = read(own, '.claude/settings.json').replace(/\n/g, '\r\n');
writeFileSync(join(own, '.claude/settings.json'), text);
run('sync', own);
check(read(own, '.claude/settings.json') === text, 'settings that already have the hooks should not be rewritten');

// Settings that cannot take the hooks stop the sync before anything is written.
for (const [name, content] of [['not-json', '{ // no'], ['not-object', '[]'], ['odd-hooks', '{"hooks":{"PreToolUse":{}}}']]) {
  const dir = folder(name, { '.claude/settings.json': content });
  check(run('sync', dir).status === 1, `${name}: sync should fail`);
  check(JSON.stringify(snapshot(dir)) === JSON.stringify({ '.claude/settings.json': content }), `${name}: nothing should be written`);
}
check(run('sync', join(root, 'absent')).status === 1 && !existsSync(join(root, 'absent')), 'a missing folder should be refused');
const home = folder('home');
const atHome = spawnSync(process.execPath, [BIN, 'sync', home], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
check(atHome.status === 1 && !existsSync(join(home, '.claude')), 'the home folder should be refused');
// The same folder typed in another case (on Windows; elsewhere there is no such folder).
const recased = spawnSync(process.execPath, [BIN, 'sync', home.toUpperCase()], { encoding: 'utf8', env: { ...process.env, HOME: home, USERPROFILE: home } });
check(recased.status === 1 && !existsSync(join(home, '.claude')), `the home folder should be refused in any case: ${recased.stdout}${recased.stderr}`);
check(run().status === 1 && run('sync', '--help').status === 1, 'a wrong usage should be refused');
const off = folder('off', { '.claude/settings.json': '{"disableAllHooks":true}' });
check(run('sync', off).status === 1, 'sync should say that hooks are disabled');
for (const [name, content, said] of [['off-local', '{"disableAllHooks":true}', 'disableAllHooks'], ['bad-local', '{', 'cannot be read']]) {
  const dir = folder(name, { '.claude/settings.local.json': content });
  const done = run('sync', dir);
  check(done.status === 1 && done.stderr.includes('settings.local.json') && done.stderr.includes(said), `${name}: sync should report settings.local.json: ${done.stderr}`);
  check(read(dir, '.claude/settings.local.json') === content, `${name}: settings.local.json should not be touched`);
}
check(run('sync', folder('on-local', { '.claude/settings.local.json': '{"env":{}}' })).status === 0, 'a settings.local.json without the key should pass');

// A missing or broken config blocks every command, in every session, and stops the wrapper.
const broken = {
  missing: null, empty: '', 'not JSON': '{', 'a list': '[]', 'no key': '{}', 'no list': '{"githubApp":null}',
  'a misspelt key': '{"githubApp":null,"leadOnlyScripts":[],"leadOnlyScript":[]}',
  'a misspelt entry': '{"githubApp":null,"leadOnlyScripts":[{"npm":"x","file":"x.mjs"}]}',
  'an entry without file': '{"githubApp":null,"leadOnlyScripts":[{"npmScript":"x"}]}',
  'a path as app': '{"githubApp":"../x","leadOnlyScripts":[]}',
  ...Object.fromEntries([['a trailing space in npmScript', 'x ', 'x.mjs'], ['a command as npmScript', 'npm run x', 'x.mjs'], ['a file without extension', 'x', 'tools/x'],
    ['a space around the file', 'x', 'x.mjs '], ['a folder as file', 'x', 'x.mjs/'], ['an extension alone', 'x', 'tools/.mjs']]
    .map(([name, npmScript, file]) => [name, JSON.stringify({ githubApp: null, leadOnlyScripts: [{ npmScript, file }] })])),
};
const bad = folder('bad');
run('sync', bad);
for (const [name, content] of Object.entries(broken)) {
  const path = join(bad, '.claude/agent-kit.json');
  if (content === null) rmSync(path); else writeFileSync(path, content);
  for (const extra of [{}, { agent_id: 'a', agent_type: 'implementer' }]) {
    const done = hook(bad, 'guard-git.mjs', 'ls', extra);
    check(done.status === 2 && done.stderr.includes('agent-kit.json'), `config ${name}: the git guard should block and say why (exit ${done.status}) ${done.stderr}`);
  }
  check(hook(bad, 'guard-browser.mjs', 'msedge').status === 2, `config ${name}: the browser guard should still block Edge`);
  const wrapper = spawnSync(process.execPath, [join(bad, '.claude/agent-gh.mjs'), 'whoami'], { cwd: bad, encoding: 'utf8' });
  check(wrapper.status === 1, `config ${name}: the wrapper should stop`);
  if (content !== null) {
    const again = run('sync', bad);
    check(again.status === 1 && read(bad, '.claude/agent-kit.json') === content, `config ${name}: sync should report it and leave it`);
  }
}

// Code that cannot load blocks too.
for (const [name, damage] of [
  ['a missing module', (d) => rmSync(join(d, '.claude/agent-kit/core/shell.mjs'))],
  ['a syntax error', (d) => writeFileSync(join(d, '.claude/agent-kit/core/shell.mjs'), 'export (\n')],
  ['no kit folder', (d) => rmSync(join(d, '.claude/agent-kit'), { recursive: true })],
]) {
  const dir = folder(name.replaceAll(' ', '-'));
  run('sync', dir);
  damage(dir);
  for (const guard of ['guard-git.mjs', 'guard-browser.mjs']) check(hook(dir, guard, 'ls').status === 2, `${name}: ${guard} should block`);
}

rmSync(root, { recursive: true, force: true });
console.log(failures ? `${failures} failure(s)` : `Sync: ${checks} checks passed.`);
process.exit(failures ? 1 : 0);
