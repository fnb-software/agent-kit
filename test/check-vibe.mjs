// Checks the Vibe adapter: the hooks as installed in a throwaway project that asks for them, run with the input Vibe 3.2.9
// gives a pre_tool hook and through the shells it runs them in, and what `sync` writes, keeps and takes away.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const BIN = fileURLToPath(new URL('../bin/agent-kit.mjs', import.meta.url));
const WINDOWS = process.platform === 'win32';
const root = mkdtempSync(join(tmpdir(), 'agent-kit-vibe-'));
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
const sync = (dir) => spawnSync(process.execPath, [BIN, 'sync', dir], { encoding: 'utf8' });
const read = (dir, path) => readFileSync(join(dir, path), 'utf8');
const snapshot = (dir) => Object.fromEntries(readdirSync(dir, { recursive: true })
  .filter((f) => statSync(join(dir, f)).isFile()).sort().map((f) => [f.replaceAll('\\', '/'), read(dir, f)]));

const CONFIG = '.claude/agent-kit.json';
const HOOKS = '.vibe/hooks.toml';
const config = (tools) => JSON.stringify({ githubApp: null, leadOnlyScripts: [], ...(tools && { tools }) });
const opted = (name, files = {}) => folder(name, { [CONFIG]: config(['vibe']), ...files });
const NAMES = ['guard-git', 'guard-browser', 'guard-project'];

// ---- The installed hooks -----------------------------------------------------------------------------------------

const project = opted('project');
const first = sync(project);
check(first.status === 0, `sync into a project that lists vibe should pass: ${first.stderr}`);
const toml = read(project, HOOKS);
const commands = [...toml.matchAll(/^command = '(.*)'$/gm)].map((m) => m[1]);
check(commands.length === 3 && (toml.match(/^\[\[hooks\]\]$/gm) ?? []).length === 3, `three hooks should be declared: ${toml}`);
check((toml.match(/^strict = true$/gm) ?? []).length === 3 && (toml.match(/^type = "pre_tool"$/gm) ?? []).length === 3, `every hook should be a strict pre_tool hook: ${toml}`);
check(!/^match\s*=/m.test(toml), 'no hook should be limited to some tools');
check(!existsSync(join(project, '.vibe/config.toml')), 'no Vibe config should be written');

const input = (tool_name, tool_input, extra = {}) => JSON.stringify({ session_id: 's', transcript_path: '', cwd: project,
  parent_session_id: null, hook_event_name: 'pre_tool', tool_name, tool_call_id: 'c', tool_input, ...extra });
/** The hooks in turn, as Vibe runs them; the first refusal wins. Returns its reason, or null when all let the call run. */
const call = (tool, args, extra, { dir = project, shell = '5.2.0(1)-release', env } = {}) => {
  for (const name of NAMES) {
    const done = spawnSync(process.execPath, [join(dir, `.vibe/hooks/agent-kit-${name}.mjs`), ...(shell === null ? [] : [shell])],
      { encoding: 'utf8', cwd: dir, input: input(tool, args, { cwd: dir, ...extra }), env: { ...process.env, ...env } });
    if (done.status === 0 && done.stdout === '') continue;
    let out;
    try { out = JSON.parse(done.stdout); } catch { return `status ${done.status}: ${done.stderr}`; }
    check(done.status === 0 && out.decision === 'deny' && typeof out.reason === 'string', `${name} should answer with a deny: ${done.stdout}`);
    return out.reason;
  }
  return null;
};
const bash = (command, extra, how) => call('file_system.bash', { command }, extra, how);
const SUB = { parent_session_id: 'parent' };
const outside = WINDOWS ? 'C:/agent-kit-outside/a' : '/agent-kit-outside/a';

check(bash('ls') === null, 'a plain command should run');
check(bash('git push')?.includes('agent-gh.mjs'), 'a bare push should be refused');
check(bash('node .claude/agent-gh.mjs git push') === null, 'a push through the wrapper should run');
check(bash('msedge') !== null, 'Edge should be refused');
check(bash(`rm ${outside}`) !== null && bash('rm a') === null, 'a deletion elsewhere should be refused, one inside not');
for (const [who, extra] of [['a subagent', SUB], ['a caller with no parent field', { parent_session_id: undefined }], ['an empty parent', { parent_session_id: '' }]]) {
  check(bash('git status', extra) === null, `${who} may read with git`);
  for (const command of ['git add a', 'node .claude/agent-gh.mjs git commit -m x', 'node .claude/agent-gh.mjs gh pr merge 1']) {
    check(bash(command, extra) !== null, `${who} should be refused: ${command}`);
  }
}

// Background processes.
const start = (args, extra) => call('process.start', args, extra);
check(start({ command: 'npm test' }) === null && start({ command: 'git push' }) !== null && start({ command: 'msedge' }) !== null, 'a background command is judged as any command');
check(start({ command: 'rm a', cwd: dirname(outside) }) !== null, "a background command is judged in the folder it is started in");
check(start({ command: 'ls', env: { GIT_DIR: 'x' } }) !== null && start({ command: 'ls', env: {} }) === null, 'a background command with its own variables is refused');
check(call('process.write', { process_id: 'p', text: 'git push\n' }) !== null, 'typing into a process is refused');

// The file tools.
for (const tool of ['file_system.write_file', 'file_system.edit']) {
  check(call(tool, { file_path: 'a.txt' }) === null && call(tool, { file_path: 'a.txt' }, SUB) === null, `${tool} inside the project should run`);
  check(call(tool, { file_path: outside })?.includes('outside this project'), `${tool} elsewhere should be refused`);
  check(call(tool, { file_path: '~/agent-kit-outside' }) !== null, `${tool} in the home folder should be refused`);
  check(call(tool, {}) !== null && call(tool, { file_path: 'a', path: outside }) !== null, `${tool} without one clear path should be refused`);
  // Vibe trims a path: it is judged trimmed.
  for (const given of [` ${outside}`, `\n${outside}`, `\t${outside} `, `\x85${outside}`, `\x1f${outside}`, ' ~/agent-kit-outside']) {
    check(call(tool, { file_path: given })?.includes('outside this project'), `${tool} elsewhere behind whitespace should be refused: ${JSON.stringify(given)}`);
  }
  check(call(tool, { file_path: ' a.txt\n' }) === null && call(tool, { file_path: ' \n' }) !== null, `${tool}: a padded path inside should run, a blank one not`);
}
check(start({ command: 'rm a', cwd: ` ${dirname(outside)} ` }) !== null, 'the folder of a background command is judged trimmed');
if (WINDOWS) check(call('file_system.write_file', { file_path: project.replace(/^(\w):/, (_, d) => `/${d.toLowerCase()}`).replaceAll('\\', '/') + '/a' }) === null, "a Git Bash drive path inside the project should pass");

// Every other tool.
for (const tool of ['file_system.read_file', 'agents.spawn', 'self.wait', 'vibe.todo']) check(call(tool, {}) === null && call(tool, {}, SUB) === null, `${tool} should be open to every caller`);
for (const tool of ['vibe.cron', 'vibe.compact_context', 'vibe.list_sessions', 'vibe.read_session', 'github.merge_pull_request']) {
  check(call(tool, {}) === null, `${tool} should be open to the main session`);
  check(call(tool, {}, SUB) !== null, `${tool} should be refused to a subagent`);
}
for (const tool of ['vibe.start_session', 'vibe.send_to_session', 'vibe.enter_worktree', 'vibe.move_to_project', 'vibe.set_pr_auto_merge',
  'vibe.set_pr_auto_fix', 'vibe.something_new',
  'vibe.archive_sessions', 'vibe.restore_sessions', 'vibe.rename_session', 'vibe.pin_sessions', 'vibe.mark_sessions_seen', 'file_system.something_new', 'process.something_new', 'agents.something_new', 'bash']) {
  check(call(tool, {}) !== null, `${tool} should be refused to the main session`);
}

// Input that cannot be read, and the experimental runtime.
check(call('file_system.bash', {}) !== null, 'a shell call without a command is refused');
check(call('file_system.read_file', {}, { hook_event_name: 'post_tool' }) !== null, 'another hook point is refused');
for (const name of NAMES) {
  const done = spawnSync(process.execPath, [join(project, `.vibe/hooks/agent-kit-${name}.mjs`)], { encoding: 'utf8', input: '{' });
  check(done.status === 0 && JSON.parse(done.stdout).decision === 'deny', `${name}: input that is not JSON should be refused`);
}
for (const [name, files, refused] of [
  ['target', { 'meta.json': '{"runtime":"target"}' }, true], ['unknown', { 'meta.json': '{"runtime":"next"}' }, true],
  ['journal', { 'target/session.json': '{}' }, true], ['local', { 'meta.json': '{"runtime":"local"}' }, false],
  ['unnamed', { 'meta.json': '{}' }, false], ['empty', {}, false],
]) {
  const session = folder(`session-${name}`, files);
  const found = call('file_system.read_file', {}, { transcript_path: session });
  check(refused ? found?.includes('experimental') : found === null, `a ${name} session should ${refused ? 'be refused' : 'pass'}: ${found}`);
}
check(call('file_system.read_file', {}, {}, { env: { VIBE_EXPERIMENTAL_TARGET_RUNTIME: 'true' } })?.includes('experimental'), 'the experimental runtime asked for by the environment is refused');

// The shell the command runs in decides how it is read: `del` is PowerShell's and cmd's, not bash's.
const del = `Remove-Item ${outside}`;
// PowerShell runs these hooks on Windows only.
if (WINDOWS) check(bash(del, {}, { shell: null }) !== null && bash(del, {}, { shell: '' }) !== null, 'under PowerShell a command is read as PowerShell');
if (WINDOWS) check(bash(del, {}, { shell: '$BASH_VERSION' }) !== null, 'under an unknown shell a command is read both ways');

// Through the shells Vibe starts hooks in: the command line reaches the guard, and the answer comes back clean.
const shells = WINDOWS
  ? [['PowerShell', 'powershell.exe', (c) => ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
    `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding; ${c}`], del],
  ['Git Bash', join(dirname(spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim()), '../../bin/bash.exe'), (c) => ['-c', c], `rm ${outside}`]]
  : [['sh', '/bin/sh', (c) => ['-c', c], `rm ${outside}`]];
for (const [name, program, argv, removal] of shells) {
  if (program.includes('bash.exe') && !existsSync(program)) { console.log(`(${name} not found: its check was skipped)`); continue; }
  const through = (command) => commands.map((c) => spawnSync(program, argv(c), { encoding: 'utf8', cwd: project, input: input('file_system.bash', { command }) }));
  check(through('ls').every((d) => d.status === 0 && d.stdout.trim() === ''), `${name}: a plain command should run`);
  const said = through(removal).map((d) => d.stdout.trim()).filter(Boolean);
  check(said.length === 1 && JSON.parse(said[0]).decision === 'deny', `${name}: a deletion elsewhere should be refused: ${said}`);
}

// Code that cannot load, and a config that cannot be read.
const broken = opted('broken');
sync(broken);
writeFileSync(join(broken, CONFIG), '{');
check(bash('ls', {}, { dir: broken })?.includes('agent-kit.json'), 'a broken config should block shell commands and say why');
check(call('file_system.edit', { file_path: CONFIG }, {}, { dir: broken }) === null, 'a broken config should stay editable');
rmSync(join(broken, '.claude/agent-kit'), { recursive: true });
for (const name of NAMES) {
  const done = spawnSync(process.execPath, [join(broken, `.vibe/hooks/agent-kit-${name}.mjs`)], { encoding: 'utf8', input: input('file_system.read_file', {}) });
  check(done.status === 2 && done.stderr.includes('could not load'), `${name}: missing code should block: ${done.status} ${done.stderr}`);
}

// ---- sync --------------------------------------------------------------------------------------------------------

const again = snapshot(project);
check(sync(project).status === 0 && JSON.stringify(snapshot(project)) === JSON.stringify(again), 'a second sync should change nothing');

// Not opted in: nothing of Vibe, and the project's own Vibe files are left.
const theirs = '[[hooks]]\nname = "mine"\ntype = "pre_tool"\ncommand = "true"\n';
for (const [name, tools] of [['no-key', undefined], ['claude-only', ['claude']], ['none-listed', []]]) {
  const dir = folder(name, { [CONFIG]: config(tools), [HOOKS]: theirs });
  check(sync(dir).status === 0 && read(dir, HOOKS) === theirs, `${name}: the project's hooks.toml should be left`);
  check(!existsSync(join(dir, '.vibe/hooks')) && !existsSync(join(dir, '.claude/agent-kit/adapters/vibe')), `${name}: no Vibe file should be written`);
}
const bare = folder('bare');
check(sync(bare).status === 0 && !existsSync(join(bare, '.vibe')), 'a fresh project gets no Vibe files');

// Opted in with Vibe settings and hooks of its own: all of them are kept, and the kit's come last.
const settings = 'active_model = "mine"\n';
const mine = '\uFEFF# our hooks\r\n[[hooks]]\r\nname = "mine"\r\ntype = "post_agent"\r\ncommand = """\r\n[not a header]\r\n"""\r\n\r\n[other]\r\nlist = [\r\n  [1, 2],\r\n]\r\n';
const kept = opted('own', { [HOOKS]: mine, '.vibe/config.toml': settings, '.vibe/hooks/mine.mjs': 'mine\n' });
check(sync(kept).status === 0, 'sync into a project with Vibe files should pass');
const merged = read(kept, HOOKS);
check(merged.startsWith(mine) && merged.includes('name = "agent-kit-guard-git"') && !/[^\r]\n/.test(merged), `its hooks should be kept, in its line ends: ${JSON.stringify(merged)}`);
check(read(kept, '.vibe/config.toml') === settings && read(kept, '.vibe/hooks/mine.mjs') === 'mine\n', "the project's Vibe files should not be touched");
check(sync(kept).status === 0 && read(kept, HOOKS) === merged, 'a second sync should not change the merged file');
// A hook added after the block moves before it; an edited block is put right.
const later = '\r\n[[hooks]]\r\nname = "later"\r\ntype = "pre_tool"\r\ncommand = "true"\r\n';
writeFileSync(join(kept, HOOKS), merged.replace('strict = true', 'strict = false') + later);
sync(kept);
const put = read(kept, HOOKS);
check(put.indexOf('"later"') < put.indexOf('agent-kit-guard-git') && !put.includes('strict = false') && put.includes('[other]'), `the block should be put right and last: ${put}`);
// Without its markers the hooks are still the kit's, and are not doubled.
writeFileSync(join(kept, HOOKS), put.split('\r\n').filter((l) => !/^# (>>>|<<<) agent-kit/.test(l)).join('\r\n'));
sync(kept);
check(read(kept, HOOKS).match(/name = "agent-kit-guard-git"/g).length === 1 && read(kept, HOOKS).includes('"later"'), `unmarked hooks should be replaced: ${read(kept, HOOKS)}`);

// No longer listed: the kit's hooks go, the project's stay.
writeFileSync(join(kept, CONFIG), config());
const removed = sync(kept);
check(removed.status === 0 && removed.stdout.includes('were removed'), `sync should say the Vibe hooks were removed: ${removed.stdout}`);
check(!read(kept, HOOKS).includes('agent-kit') && read(kept, HOOKS).includes('"mine"') && read(kept, HOOKS).includes('"later"'), `only the kit's hooks should go: ${read(kept, HOOKS)}`);
check(readdirSync(join(kept, '.vibe/hooks')).join() === 'mine.mjs', 'only the kit entry files should go');
writeFileSync(join(project, CONFIG), config());
check(sync(project).status === 0 && !existsSync(join(project, HOOKS)), 'a hooks.toml holding only the kit hooks should go with them');

// A config that cannot be read removes nothing.
const typo = opted('typo');
sync(typo);
writeFileSync(join(typo, CONFIG), '{');
check(sync(typo).status === 1 && read(typo, HOOKS).includes('agent-kit-guard-git') && existsSync(join(typo, '.claude/agent-kit/adapters/vibe/hook.mjs')), 'an unreadable config should keep the Vibe guards');
rmSync(join(typo, CONFIG));
check(sync(typo).status === 0 && read(typo, CONFIG).includes('"vibe"') && read(typo, HOOKS).includes('agent-kit-guard-git'), 'a missing config should be created still listing vibe');
for (const tools of ['vibe', ['Vibe'], [1]]) {
  const dir = folder(`bad-tools-${JSON.stringify(tools).replace(/\W/g, '')}`, { [CONFIG]: config(tools) });
  check(sync(dir).status === 1, `tools ${JSON.stringify(tools)} should be reported`);
}

// Files that cannot take the hooks stop the sync before anything is written.
for (const [name, content] of [['assigned', 'hooks = []\n'], ['a-table', '[hooks]\na = 1\n'], ['dotted', 'hooks.a = 1\n'],
  ['quoted', '"hooks" = []\n'], ['open-string', 'a = """\n'], ['open-list', 'a = [\n']]) {
  const dir = opted(name, { [HOOKS]: content });
  const done = sync(dir);
  check(done.status === 1 && done.stderr.includes('hooks.toml'), `${name}: sync should fail: ${done.stderr}`);
  check(JSON.stringify(snapshot(dir)) === JSON.stringify({ [CONFIG]: config(['vibe']), [HOOKS]: content }), `${name}: nothing should be written`);
}
const taken = opted('taken', { '.vibe/hooks/agent-kit-guard-git.mjs': 'mine\n' });
check(sync(taken).status === 1 && read(taken, '.vibe/hooks/agent-kit-guard-git.mjs') === 'mine\n' && !existsSync(join(taken, HOOKS)), "a project's own file of that name is not overwritten");

try { rmSync(root, { recursive: true, force: true }); } catch { /* left in the temporary folder */ }
console.log(`${checks - failures}/${checks} Vibe adapter checks passed`);
if (failures) process.exitCode = 1;
