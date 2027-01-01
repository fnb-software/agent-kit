// Checks the Vibe adapter, installed in a throwaway project that asks for it, with the input Vibe 3.2.9 gives its hooks:
// most calls judged in the adapters (hooks.mjs), the rest by the hooks run as processes, for the wiring, and through the
// shells it runs them in. And what `sync` writes, keeps and takes away.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WORKERS } from '../core/compose.mjs';
import { openWatchState } from '../core/watch-state.mjs';
import { changed, close, inProcess } from './hooks.mjs';

const BIN = fileURLToPath(new URL('../bin/agent-kit.mjs', import.meta.url));
const WINDOWS = process.platform === 'win32';
const root = mkdtempSync(join(tmpdir(), 'agent-kit-vibe-'));
// The role records go in the home folder: the hooks run here get one of their own.
const HOME = join(root, 'home');
mkdirSync(HOME);
// It is in the temporary folder, which is open: the checks of the real home folder give it back.
const real = { env: { HOME: process.env.HOME ?? homedir(), USERPROFILE: process.env.USERPROFILE ?? homedir() } };
Object.assign(process.env, { HOME, USERPROFILE: HOME });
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
const ROLES = ['implementer', 'code-reviewer', 'consistency-reviewer'];
// The free set has the roles' names, the paid set the same with `-paid`: the same limits.
const SET = [...ROLES, ...ROLES.map((role) => `${role}-paid`)];
const MAX_THINKING = new Set(['implementer', 'implementer-paid', 'code-reviewer-paid']);
const AGENTS = ['lead', ...SET, 'explore'].map((role) => `.vibe/agents/${role}.toml`);

// ---- The installed hooks -----------------------------------------------------------------------------------------

const project = opted('project');
const first = sync(project);
check(first.status === 0, `sync into a project that lists vibe should pass: ${first.stderr}`);
const toml = read(project, HOOKS);
const commands = [...toml.matchAll(/^command = '(.*)'$/gm)].map((m) => m[1]);
check(commands.length === 4 && (toml.match(/^\[\[hooks\]\]$/gm) ?? []).length === 4, `four hooks should be declared: ${toml}`);
check((toml.match(/^strict = true$/gm) ?? []).length === 4 && (toml.match(/^type = "pre_tool"$/gm) ?? []).length === 3
  && /name = "agent-kit-guard-role"\ntype = "pre_agent"/.test(toml.replaceAll('\r\n', '\n')), `three strict pre_tool hooks and one strict pre_agent hook: ${toml}`);
check(!/^match\s*=/m.test(toml), 'no hook should be limited to some tools');
check(!existsSync(join(project, '.vibe/config.toml')), 'no Vibe config should be written');

/** The role hook run as a process, as Vibe does before a turn: the guards give a main session that has no record the
 * lead's limits. */
const recordMain = (session_id, agent_name) => spawnSync(process.execPath, [join(project, '.vibe/hooks/agent-kit-guard-role.mjs')], { encoding: 'utf8',
  input: JSON.stringify({ hook_event_name: 'pre_agent', session_id, parent_session_id: null, agent_name }) });
check(recordMain('s', 'default').status === 0, 'the session of the checks should be recorded');

const input = (tool_name, tool_input, extra = {}) => JSON.stringify({ session_id: 's', transcript_path: '', cwd: project,
  parent_session_id: null, hook_event_name: 'pre_tool', tool_name, tool_call_id: 'c', tool_input, ...extra });
/** What a hook's process has answered, by `guard, shell, environment, answer`: nothing else of a call changes how it is wired. */
const wired = new Set();
/** One hook's answer to this input: from the adapter it loads and, the first time for each of those, from the installed
 * hook run as a process, which checks the wiring. */
const answer = async (name, stdin, { dir, shell, env }) => {
  const argv = shell === null ? [] : [shell];
  const done = await inProcess(join(dir, `.claude/agent-kit/adapters/vibe/${name}.mjs`), { input: stdin, argv, env });
  const seen = `${name} ${shell === null ? 'no shell' : shell} ${JSON.stringify(env)} ${done.status} ${done.stdout !== ''}`;
  if (wired.has(seen)) return done;
  wired.add(seen);
  return spawnSync(process.execPath, [join(dir, `.vibe/hooks/agent-kit-${name}.mjs`), ...argv], { encoding: 'utf8', cwd: dir, input: stdin, env: { ...process.env, ...env } });
};
/** The hooks in turn, as Vibe runs them; the first refusal wins. Returns its reason, or null when all let the call run.
 * `names`: only these, where the others have no say and would only slow the checks. */
const call = async (tool, args, extra, { dir = project, shell = '5.2.0(1)-release', env, names = NAMES } = {}) => {
  for (const name of names) {
    const done = await answer(name, input(tool, args, { cwd: dir, ...extra }), { dir, shell, env });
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

check((await bash('ls')) === null, 'a plain command should run');
check((await bash('git push'))?.includes('agent-gh.mjs'), 'a bare push should be refused');
check((await bash('node .claude/agent-gh.mjs git push')) === null, 'a push through the wrapper should run');
check((await bash('msedge')) !== null, 'Edge should be refused');
check((await bash(`rm ${outside}`)) !== null && (await bash('rm a')) === null, 'a deletion elsewhere should be refused, one inside not');
for (const [who, extra] of [['a subagent', SUB], ['a caller with no parent field', { parent_session_id: undefined }], ['an empty parent', { parent_session_id: '' }]]) {
  check((await bash('git status', extra)) === null, `${who} may read with git`);
  for (const command of ['git add a', 'node .claude/agent-gh.mjs git commit -m x', 'node .claude/agent-gh.mjs gh pr merge 1']) {
    check((await bash(command, extra)) !== null, `${who} should be refused: ${command}`);
  }
}
check((await bash('git archive HEAD', SUB)) === null, 'a subagent may run a literal Git Bash archive read');
check((await bash('git archive HEAD > out.tar', SUB)) !== null, 'a subagent archive redirection should be refused');
if (WINDOWS) check((await bash('git archive HEAD', SUB, { shell: '' })) !== null, 'PowerShell should not inherit the archive read exception');
const rawCRArchiveRefusals = [
  // Raw CR when evaluated, not printable backslash-r text.
  'git archive HEAD --\routput=x', 'git archive HEAD --\rformat=zip HEAD', 'git archive HEAD --\rremote=origin HEAD',
];
for (const command of rawCRArchiveRefusals) {
  check((await bash(command, SUB)) !== null, `a subagent raw-CR archive form should be refused: ${JSON.stringify(command)}`);
}

// Background processes.
const start = (args, extra) => call('process.start', args, extra);
for (const command of rawCRArchiveRefusals) {
  check((await start({ command }, SUB)) !== null, `a background raw-CR archive form should be refused: ${JSON.stringify(command)}`);
}
check((await start({ command: 'npm test' })) === null && (await start({ command: 'git push' })) !== null && (await start({ command: 'msedge' })) !== null, 'a background command is judged as any command');
check((await start({ command: 'rm a', cwd: dirname(outside) })) !== null, "a background command is judged in the folder it is started in");
check((await start({ command: 'ls', env: { GIT_DIR: 'x' } })) !== null && (await start({ command: 'ls', env: {} })) === null, 'a background command with its own variables is refused');
check((await call('process.write', { process_id: 'p', text: 'git push\n' })) !== null, 'typing into a process is refused');
check((await call('process.write', { process_id: 'p', text: 'git push\n' }, SUB)) !== null, 'typing into a process is refused to a subagent too');
for (const tool of ['process.output', 'process.list', 'process.stop']) {
  check((await call(tool, {})) === null && (await call(tool, {}, SUB)) === null, `${tool} should be open to the main session and a subagent`);
}

// The file tools.
for (const tool of ['file_system.write_file', 'file_system.edit']) {
  check((await call(tool, { file_path: 'a.txt' })) === null, `${tool} inside the project should run`);
  check((await call(tool, { file_path: 'a.txt' }, SUB))?.includes('writes no file'), `${tool}: an unknown subagent should write no file`);
  check((await call(tool, { file_path: outside }))?.includes('outside this project'), `${tool} elsewhere should be refused`);
  check((await call(tool, { file_path: '~/agent-kit-outside' }, {}, { ...real, names: ['guard-project'] })) !== null, `${tool} in the home folder should be refused`);
  check((await call(tool, {})) !== null && (await call(tool, { file_path: 'a', path: outside })) !== null, `${tool} without one clear path should be refused`);
  // Vibe trims a path: it is judged trimmed.
  for (const given of [` ${outside}`, `\n${outside}`, `\t${outside} `, `\x85${outside}`, `\x1f${outside}`, ' ~/agent-kit-outside']) {
    check((await call(tool, { file_path: given }, {}, { ...real, names: ['guard-project'] }))?.includes('outside this project'), `${tool} elsewhere behind whitespace should be refused: ${JSON.stringify(given)}`);
  }
  check((await call(tool, { file_path: ' a.txt\n' })) === null && (await call(tool, { file_path: ' \n' })) !== null, `${tool}: a padded path inside should run, a blank one not`);
}
check((await start({ command: 'rm a', cwd: ` ${dirname(outside)} ` })) !== null, 'the folder of a background command is judged trimmed');
if (WINDOWS) check((await call('file_system.write_file', { file_path: project.replace(/^(\w):/, (_, d) => `/${d.toLowerCase()}`).replaceAll('\\', '/') + '/a' })) === null, "a Git Bash drive path inside the project should pass");

// Every other tool.
for (const tool of ['file_system.read_file', 'agents.spawn', 'self.wait', 'vibe.todo']) check((await call(tool, {})) === null && (await call(tool, {}, SUB)) === null, `${tool} should be open to every caller`);
for (const tool of ['vibe.cron', 'vibe.compact_context', 'vibe.list_sessions', 'vibe.read_session', 'github.merge_pull_request']) {
  check((await call(tool, {})) === null, `${tool} should be open to the main session`);
  check((await call(tool, {}, SUB)) !== null, `${tool} should be refused to a subagent`);
}
for (const tool of ['vibe.start_session', 'vibe.send_to_session', 'vibe.enter_worktree', 'vibe.move_to_project', 'vibe.set_pr_auto_merge',
  'vibe.set_pr_auto_fix', 'vibe.something_new',
  'vibe.archive_sessions', 'vibe.restore_sessions', 'vibe.rename_session', 'vibe.pin_sessions', 'vibe.mark_sessions_seen', 'file_system.something_new', 'process.something_new', 'agents.something_new', 'bash']) {
  check((await call(tool, {})) !== null, `${tool} should be refused to the main session`);
}

// Input that cannot be read, and the experimental runtime.
check((await call('file_system.bash', {})) !== null, 'a shell call without a command is refused');
check((await call('file_system.read_file', {}, { hook_event_name: 'post_tool' })) !== null, 'another hook point is refused');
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
  const found = (await call('file_system.read_file', {}, { transcript_path: session }));
  check(refused ? found?.includes('experimental') : found === null, `a ${name} session should ${refused ? 'be refused' : 'pass'}: ${found}`);
}
check((await call('file_system.read_file', {}, {}, { env: { VIBE_EXPERIMENTAL_TARGET_RUNTIME: 'true' } }))?.includes('experimental'), 'the experimental runtime asked for by the environment is refused');

// The shell the command runs in decides how it is read: `del` is PowerShell's and cmd's, not bash's.
const del = `Remove-Item ${outside}`;
// PowerShell runs these hooks on Windows only.
if (WINDOWS) check((await bash(del, {}, { shell: null })) !== null && (await bash(del, {}, { shell: '' })) !== null, 'under PowerShell a command is read as PowerShell');
if (WINDOWS) check((await bash(del, {}, { shell: '$BASH_VERSION' })) !== null, 'under an unknown shell a command is read both ways');

// Through the shells Vibe starts hooks in: the command line reaches the guard, and the answer comes back clean.
const shells = WINDOWS
  ? [['PowerShell', 'powershell.exe', (c) => ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
    `[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); $OutputEncoding = [Console]::OutputEncoding; ${c}`], del],
  ['Git Bash', join(dirname(spawnSync('git', ['--exec-path'], { encoding: 'utf8' }).stdout.trim()), '../../bin/bash.exe'), (c) => ['-c', c], `rm ${outside}`]]
  : [['sh', '/bin/sh', (c) => ['-c', c], `rm ${outside}`]];
for (const [name, program, argv, removal] of shells) {
  if (program.includes('bash.exe') && !existsSync(program)) { console.log(`(${name} not found: its check was skipped)`); continue; }
  // At once: each hook judges by itself, and starting a shell and node is slow.
  const through = (command) => Promise.all(commands.filter((c) => !c.includes('guard-role')).map((c) => new Promise((done) => {
    const child = spawn(program, argv(c), { cwd: project });
    let stdout = '';
    child.stdout.setEncoding('utf8').on('data', (d) => { stdout += d; });
    child.stderr.resume();
    child.on('close', (status) => done({ status, stdout }));
    child.stdin.end(input('file_system.bash', { command }));
  })));
  const said2 = spawnSync(program, argv(commands.find((c) => c.includes('guard-role'))), { encoding: 'utf8', cwd: project,
    input: JSON.stringify({ hook_event_name: 'pre_agent', session_id: `through-${name}`, parent_session_id: null, agent_name: 'default', cwd: project }) });
  check(said2.status === 0 && said2.stdout.trim() === '', `${name}: an agent should be recorded in silence: ${said2.status} ${said2.stdout}${said2.stderr}`);
  const [plain, removed] = await Promise.all([through('ls'), through(removal)]);
  check(plain.every((d) => d.status === 0 && d.stdout.trim() === ''), `${name}: a plain command should run`);
  const said = removed.map((d) => d.stdout.trim()).filter(Boolean);
  check(said.length === 1 && JSON.parse(said[0]).decision === 'deny', `${name}: a deletion elsewhere should be refused: ${said}`);
}

// ---- Roles -------------------------------------------------------------------------------------------------------

const roles = opted('roles', { 'a.txt': 'a\n' });
const git = (...args) => spawnSync('git', ['-C', roles, '-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { encoding: 'utf8' });
sync(roles);
git('init', '-b', 'main');
git('add', '-A');
git('commit', '-m', 'start');
const inner = join(roles, '.claude', 'worktrees', 'one'); // inside the main tree, as Claude Code's are
const beside = join(root, 'roles-two');
git('worktree', 'add', '-b', 'one', inner);
git('worktree', 'add', '-b', 'two', beside);
changed();
check(existsSync(join(inner, 'a.txt')) && existsSync(join(beside, 'a.txt')), 'the worktrees of the role checks should exist');

/** The role hook, as Vibe runs it before a turn: in a process the first time for each shape of input, then in its adapter. */
const turn = async (session_id, agent_name, parent_session_id, extra = {}) => {
  const stdin = JSON.stringify({ session_id, transcript_path: '', cwd: roles, parent_session_id, hook_event_name: 'pre_agent', agent_name, turn_id: 't', input_kind: 'user', prompt: 'x', ...extra });
  const spawned = () => spawnSync(process.execPath, [join(roles, '.vibe/hooks/agent-kit-guard-role.mjs')], { encoding: 'utf8', cwd: roles, input: stdin });
  // Which answer it will give is not known before it has recorded: an input of a new shape goes to a process.
  const shape = `turn ${agent_name} ${parent_session_id === null} ${Object.keys(extra).join()}`;
  if (wired.has(shape)) return inProcess(join(roles, '.claude/agent-kit/adapters/vibe/guard-role.mjs'), { input: stdin });
  wired.add(shape);
  return spawned();
};
const here = (session_id, parent_session_id) => ({ session_id, parent_session_id });
const as = (who, tool, args) => call(tool, args, who, { dir: roles, names: tool === 'file_system.bash' || tool === 'process.start' ? ['guard-git', 'guard-project'] : ['guard-project'] });
const sh = (who, command) => as(who, 'file_system.bash', { command });
const writes = (who, path, tool = 'file_system.write_file') => as(who, tool, { file_path: path });
const slashed = (path) => path.replaceAll('\\', '/');
const commit = `cd "${slashed(inner)}" && node .claude/agent-gh.mjs git commit -m x`;
const comment = "node .claude/agent-gh.mjs gh pr comment 1 --body-file - <<'REPORT'\n<!-- agent -->\nfine\nREPORT";

check((await turn('lead', 'default', null)).status === 0 && (await turn('lead', 'default', null)).stdout === '', 'the main session should be recorded in silence');
const impl = here('child-i', 'lead');
check((await sh(impl, commit))?.includes('unknown') && (await writes(impl, join(inner, 'a.txt'))) !== null, 'a subagent with no record is unknown');
await turn('child-i', 'implementer', 'lead');
check((await sh(impl, commit)) === null, `an implementer may commit in its worktree: ${(await sh(impl, commit))}`);
check((await sh(impl, comment)) === null, 'an implementer may comment');
check((await sh(impl, 'node .claude/agent-gh.mjs gh pr merge 1')) !== null && (await sh(impl, 'git push origin main')) !== null, 'an implementer may not merge or push to the base');
check((await sh(impl, 'node .claude/agent-gh.mjs git commit -m x'))?.includes('main checkout'), 'an implementer may not commit in the main tree');
for (const tool of ['file_system.write_file', 'file_system.edit']) {
  for (const path of [join(inner, 'a.txt'), join(inner, 'new/b'), join(beside, 'a.txt'), join(tmpdir(), 'agent-kit-scratch')]) {
    check((await writes(impl, path, tool)) === null, `an implementer's ${tool} should run: ${path} ${(await writes(impl, path, tool))}`);
  }
  for (const path of ['a.txt', join(roles, 'new'), '.git/config', '.vibe/hooks.toml', '.claude/agent-kit/core/shell.mjs', join(inner, '../../../a.txt'), join(roles, '.git/worktrees/one/HEAD')]) {
    check((await writes(impl, path, tool))?.includes('main working tree'), `an implementer's ${tool} in the main tree should be refused: ${path}`);
  }
}
check((await writes(impl, outside))?.includes('outside this project'), 'an implementer writes nothing elsewhere either');
const into = `cd "${slashed(inner)}" && `;
for (const command of ['echo x > a.txt', 'rm a.txt', `cp ${slashed(join(inner, 'a.txt'))} b`, `cd "${slashed(inner)}" && touch "${slashed(roles)}/b"`]) {
  check((await sh(impl, command))?.includes('main working tree'), `an implementer's command should be refused: ${command}`);
}
for (const command of [`${into}echo x > b && rm b`, `echo x > "${slashed(beside)}/b"`, 'cat a.txt', 'git status', 'git fetch', 'npm test']) {
  check((await sh(impl, command)) === null, `an implementer's command should run: ${command} ${(await sh(impl, command))}`);
}
check((await as(impl, 'process.start', { command: 'rm a', cwd: inner })) === null && (await as(impl, 'process.start', { command: 'rm a.txt' })) !== null, 'a background command is held to the same');

for (const role of ['code-reviewer', 'consistency-reviewer']) {
  const id = `child-${role}`;
  await turn(id, role, 'lead');
  const who = here(id, 'lead');
  check((await sh(who, comment)) === null, `${role} may comment: ${(await sh(who, comment))}`);
  check((await sh(who, commit))?.includes(role) && (await sh(who, 'git add a')) !== null && (await sh(who, 'git diff')) === null, `${role} only reads with git`);
  for (const tool of ['file_system.write_file', 'file_system.edit']) {
    check((await writes(who, join(inner, 'a.txt'), tool))?.includes('writes no file') && (await writes(who, join(tmpdir(), 'x'), tool)) !== null, `${role}: the guard should refuse its ${tool}`);
  }
  // The limit the reviewer is told of: a shell write in the project passes.
  check((await sh(who, 'echo x > a.txt')) === null && (await sh(who, `echo x > "${slashed(outside)}"`))?.includes('outside this project'), `${role}: a shell write is refused outside the project only`);
}
// The paid set's agents have the rights of their role, no more.
await turn('child-pi', 'implementer-paid', 'lead');
const paidImpl = here('child-pi', 'lead');
check((await sh(paidImpl, commit)) === null && (await writes(paidImpl, join(inner, 'a.txt'))) === null, `implementer-paid may commit and write in its worktree: ${await sh(paidImpl, commit)}`);
check((await writes(paidImpl, 'a.txt'))?.includes('main working tree') && (await sh(paidImpl, 'echo x > a.txt'))?.includes('main working tree'), 'implementer-paid writes nothing in the main tree');
check((await sh(paidImpl, 'git push origin main')) !== null && (await sh(paidImpl, 'node .claude/agent-gh.mjs gh pr merge 1')) !== null && (await sh(paidImpl, 'node .claude/agent-cleanup.mjs'))?.includes('run by the lead'), 'implementer-paid may not merge, push to the base or run the clean-up');
for (const role of ['code-reviewer', 'consistency-reviewer']) {
  const id = `child-${role}-paid`;
  await turn(id, `${role}-paid`, 'lead');
  const who = here(id, 'lead');
  check((await sh(who, comment)) === null, `${role}-paid may comment: ${(await sh(who, comment))}`);
  for (const command of [commit, 'git add a', 'git switch -c x', 'node .claude/agent-gh.mjs git push origin x', 'node .claude/agent-gh.mjs gh pr merge 1']) {
    check((await sh(who, command))?.includes(`subagent ${role}:`), `${role}-paid should be refused as ${role}: ${command} ${await sh(who, command)}`);
  }
  for (const tool of ['file_system.write_file', 'file_system.edit']) {
    check((await writes(who, join(inner, 'a.txt'), tool))?.includes('writes no file'), `${role}-paid: the guard should refuse its ${tool}`);
  }
}

// A later turn of the same child, as a sent message starts one.
await turn('child-i', 'implementer', 'lead', { input_kind: 'context' });
check((await sh(impl, commit)) === null, 'a later turn should keep the role');

// What gives no role.
const unknown = async (who, why) => check((await sh(who, commit))?.includes('subagent unknown') && (await sh(who, comment)) !== null && (await writes(who, join(inner, 'a.txt')))?.includes('writes no file'), `${why} should be unknown: ${(await sh(who, commit))}`);
await turn('child-g', 'default', 'lead');
await unknown(here('child-g', 'lead'), 'a generic child');
await turn('child-x', 'explore', 'lead');
const explorer = here('child-x', 'lead');
for (const command of ['pwd', 'git status', 'git diff', 'git log --oneline -1', 'gh issue view 89', 'gh pr view 1', 'gh api repos/o/r/issues/89',
  'grep -n explore README.md', 'rg -n explore README.md']) {
  const said = await sh(explorer, command);
  check(said === null, `explore may read with ${command}: ${said}`);
}
for (const tool of ['process.output', 'process.list', 'process.stop']) {
  const said = await as(explorer, tool, {});
  check(said === null, `explore may use ${tool}: ${said}`);
}
check((await as(explorer, 'skill.read', {})) === null, 'explore may read a project skill');
check((await as(explorer, 'process.write', { process_id: 'p', text: 'grep explore README.md\n' }))?.includes('process.write'), 'explore must not type into a process');
for (const command of ['grep -n explore README.md', 'rg -n explore README.md']) {
  const said = await as(explorer, 'process.start', { command });
  check(said === null, `explore may start a read-only search process with ${command}: ${said}`);
}
check((await as(explorer, 'process.start', { command: 'git push origin main' }))?.includes('subagent explore'), 'explore must not start a git write process');
if (WINDOWS) {
  for (const [variant, shell] of [['Git Bash', '5.2.0(1)-release'], ['PowerShell', '']]) {
    for (const command of ['grep -n explore README.md', 'rg -n explore README.md']) {
      const said = await call('file_system.bash', { command }, explorer, { dir: roles, shell, names: ['guard-git', 'guard-project'] });
      check(said === null, `explore may search with ${variant}: ${command}: ${said}`);
    }
    const said = await call('process.start', { command: 'grep -n explore README.md' }, explorer, { dir: roles, shell, names: ['guard-git', 'guard-project'] });
    check(said === null, `explore may start a search process with ${variant}: ${said}`);
  }
}
for (const tool of ['file_system.write_file', 'file_system.edit']) {
  const said = await writes(explorer, join(inner, 'a.txt'), tool);
  check(said?.includes('subagent explore'), `explore must not use ${tool}: ${said}`);
}
for (const command of [commit, 'git add a', 'git push origin main', 'gh pr create --base main', 'gh issue comment 1 --body x', 'gh pr comment 1 --body x', comment]) {
  const said = await sh(explorer, command);
  check(said?.includes('subagent explore'), `explore must not write with ${command}: ${said}`);
}
await turn('child-e', 'explore-paid', 'lead');
await unknown(here('child-e', 'lead'), 'explore-paid');
// Names near the kit's give no role.
for (const [n, name] of ['lead-paid', 'implementer-free', 'implementer-paid-paid', 'code-reviewer-paidx', '-paid', 'constructor', '__proto__'].entries()) {
  await turn(`child-near-${n}`, name, 'lead');
  await unknown(here(`child-near-${n}`, 'lead'), `an agent named ${name}`);
}
await turn('boss-p', 'implementer-paid', null);
await turn('child-bp', 'implementer-paid', 'boss-p');
await unknown(here('child-bp', 'boss-p'), "a paid child named as its parent's agent");
await turn('boss', 'implementer', null);
await turn('child-b', 'implementer', 'boss');
await unknown(here('child-b', 'boss'), "a child named as its parent's agent");
await turn('child-o', 'implementer', 'nobody');
await unknown(here('child-o', 'nobody'), 'a child whose parent has no record');
await turn('fork-1', 'implementer', 'lead');
await unknown(here('fork-1', 'lead'), 'a fork, even one recorded with a role');
await turn('fork-2', 'default', 'child-i');
await unknown(here('fork-2', 'child-i'), 'a fork of an implementer');
await unknown(here('child-i', 'other'), 'a call naming another parent than the record');
await unknown(here('child-n', 'lead'), 'a child that was never recorded');
// The clean-up deletes branches: a subagent's only as a dry run.
for (const who of [impl, here('child-n', 'lead')]) {
  check((await sh(who, 'node .claude/agent-cleanup.mjs'))?.includes('run by the lead') && (await sh(who, 'node .claude/agent-cleanup.mjs --dry-run')) === null, `a subagent may only dry-run the clean-up: ${await sh(who, 'node .claude/agent-cleanup.mjs')}`);
  check((await sh(who, 'node .claude/agent-screenshots.mjs 7 a.png --dry-run'))?.includes('run by the lead only'), `a subagent may never run the screenshot publisher: ${await sh(who, 'node .claude/agent-screenshots.mjs 7 a.png')}`);
}
check((await sh(here('lead', null), 'node .claude/agent-gh.mjs git commit -m x')) === null && (await writes(here('lead', null), 'a.txt')) === null, 'the main session keeps its rights');

// The records: where they are, who may write them, and what a broken one gives.
const records = join(HOME, '.agent-kit', 'vibe-sessions');
const recordOf = (id) => join(records, `${createHash('sha256').update(id).digest('hex')}.json`);
const record = recordOf('child-i');
check(existsSync(record), `the record should be in the home folder: ${record}`);
for (const [who, extra] of [['the main session', here('lead', null)], ['an implementer', impl]]) {
  check((await writes(extra, record))?.includes('guards record') && (await writes(extra, join(HOME, '.agent-kit/x'), 'file_system.edit')) !== null, `${who} should not write a record with the file tools`);
  for (const command of [`echo x > "${slashed(record)}"`, 'rm -rf ~/.agent-kit', `cp a.txt "$HOME/.agent-kit/vibe-sessions/y.json"`]) {
    check((await sh(extra, command))?.includes('guards record'), `${who} should not write a record by the shell: ${command} ${(await sh(extra, command))}`);
  }
}
const sound = readFileSync(record, 'utf8');
for (const [why, content] of [['not JSON', '{'], ['of another session', sound.replace('child-i', 'child-x')], ['of another role', sound.replace('implementer', 'lead')], ['empty', 'null']]) {
  writeFileSync(record, content);
  await unknown(impl, `a record ${why}`);
}
await turn('child-i', 'implementer', 'lead');
check((await sh(impl, commit)) === null, 'the next turn should put the record right');
for (const [why, extra] of [['without agent_name', { agent_name: undefined }], ['without a parent field', { parent_session_id: undefined }], ['of another hook', { hook_event_name: 'pre_tool' }]]) {
  const done = await turn('child-i', 'implementer', 'lead', extra);
  check(done.status === 0 && JSON.parse(done.stdout).decision === 'deny', `an input ${why} should block the turn: ${done.stdout}`);
  check((await sh(impl, commit)) === null, `an input ${why} should not undo a child's record`);
  await turn('boss', 'default', null);
  await turn('boss', 'default', null, extra);
  if (extra.hook_event_name === undefined) check(!existsSync(recordOf('boss')), `an input ${why} should leave no record of another session`);
}
// The first record of a child stands, whatever a later input says of it.
for (const [id, parent] of [['child-g', 'lead'], ['child-e', 'lead']]) {
  await turn(id, 'default', parent);
  await turn(id, 'implementer', parent, { agent_name: undefined });
  check((await turn(id, 'implementer', parent)).status === 0, 'a later input should pass in silence');
  await unknown(here(id, parent), `${id}, recorded again as an implementer,`);
}
// The role hook and module are not an agent's to run.
const hookPath = '.vibe/hooks/agent-kit-guard-role.mjs';
for (const command of [
  `echo '{}' | node ${hookPath}`, `node "${slashed(join(roles, hookPath))}" < a.txt`, `./${hookPath}`,
  'cd .vibe/hooks && timeout 9 node ./agent-kit-guard-role.mjs', `bash -c 'node ${hookPath}'`, 'node .claude/agent-kit/adapters/vibe/guard-role.mjs',
  'cd .claude/agent-kit/adapters/vibe && node role.mjs', `node -e "import('./.claude/agent-kit/adapters/vibe/role.mjs')"`,
  `node --input-type=module <<'EOF'\nimport('./.claude/agent-kit/adapters/vibe/role.mjs');\nEOF`,
]) {
  for (const who of [here('lead', null), here('child-g', 'lead')]) {
    check((await sh(who, command))?.includes('only the tool itself runs'), `running the role hook should be refused: ${command} ${(await sh(who, command))}`);
  }
}
// Naming them in an ordinary command runs nothing.
const gh = 'node .claude/agent-gh.mjs';
const cites = "<<'REPORT'\n<!-- agent -->\n`adapters/vibe/guard-role.mjs:7`: run by node .vibe/hooks/agent-kit-guard-role.mjs\nREPORT";
for (const command of [
  `cat ${hookPath}`, `grep -n record ${hookPath} adapters/vibe/role.mjs`, 'git diff HEAD -- adapters/vibe/role.mjs', `git log --oneline -- ${hookPath}`,
  'gh pr view 1 --json title --jq .title | grep guard-role.mjs', `gh pr list --search ${hookPath}`, 'node scripts/role.mjs',
  `${gh} git commit -m "Fix guard-role.mjs"`, `${gh} git commit -m x -- ${hookPath}`, `${gh} gh pr create --title x --body "adds ${hookPath}"`,
  `${gh} gh pr comment 1 --body-file - ${cites}`, `${gh} git commit -F - ${cites}`, `${gh} file-issue o/r --title guard-role.mjs --body-file - ${cites}`,
  `bash -c '${gh} git commit -m guard-role.mjs'`, `git commit -F - ${cites}`, `cat > notes.txt ${cites}`,
  `${gh} gh pr create --title x --body "$(cat ${cites}\n)"`,
]) {
  // git's own rules may refuse some of these: the role hook's refusal is what is checked.
  const said = (await sh(here('lead', null), command));
  check(!said?.includes('only the tool itself runs'), `this only names the hook: ${command} ${said}`);
}
for (const command of [`cat ${hookPath}`, `${gh} git commit -m "Fix guard-role.mjs"`, `${gh} gh pr comment 1 --body-file - ${cites}`]) {
  check((await sh(here('lead', null), command)) === null, `this should run: ${command} ${(await sh(here('lead', null), command))}`);
}
// The wrapper's name elsewhere in the command does not open the hook.
for (const command of [
  `node ${hookPath} agent-gh.mjs`, `node ${hookPath} ${gh.slice(5)} git status`, `node --import=./${hookPath} .claude/agent-gh.mjs whoami`,
  `node -r .claude/agent-gh.mjs ${hookPath}`, `node -e "import('./.claude/agent-kit/adapters/vibe/role.mjs')" .claude/agent-gh.mjs`,
  `bun ${hookPath} agent-gh.mjs`,
]) {
  check((await sh(here('lead', null), command))?.includes('only the tool itself runs'), `this would run the role hook: ${command} ${(await sh(here('lead', null), command))}`);
  check((await sh(here('child-g', 'lead'), command)) !== null, `an unknown subagent should be refused it too: ${command}`);
}
rmSync(records, { recursive: true });
writeFileSync(records, 'in the way');
const blocked = await turn('lead', 'default', null);
check(blocked.status === 0 && JSON.parse(blocked.stdout).decision === 'deny', `a record that cannot be written should block the turn: ${blocked.stdout}`);
await unknown(impl, 'a session whose records are gone');
rmSync(records);

// ---- The lead ------------------------------------------------------------------------------------------------------

// The records were removed above.
await turn('lead', 'default', null);
check((await turn('boss', 'lead', null)).status === 0, 'the lead session should be recorded');
const chief = here('boss', null);
const spawns = (who, config_name) => as(who, 'agents.spawn', { name: 'n', message: 'm', ...(config_name && { config_name }) });
for (const tool of ['file_system.write_file', 'file_system.edit']) {
  for (const path of ['a.txt', '.agent-kit-guard-check', join(inner, 'a.txt'), join(tmpdir(), 'agent-kit-scratch')]) {
    check((await writes(chief, path, tool))?.startsWith('Blocked for the lead: the lead writes no file'), `the lead's ${tool} should be refused: ${path} ${await writes(chief, path, tool)}`);
  }
}
for (const type of [...SET, 'explore']) check((await spawns(chief, type)) === null, `the lead may start ${type}: ${await spawns(chief, type)}`);
for (const type of [undefined, 'default', 'lead', 'mine', 'lead-paid', 'explore-paid', 'implementer-free']) check((await spawns(chief, type))?.includes('starts only'), `the lead may not start ${type}: ${await spawns(chief, type)}`);
for (const tool of ['file_system.read_file', 'skill.read', 'process.output', 'process.list', 'process.stop', 'agents.list_configs', 'agents.list',
  'agents.send_message', 'agents.interrupt', 'self.wait', 'self.sleep', 'vibe.todo', 'vibe.compact_context']) {
  check((await as(chief, tool, {})) === null, `the lead may call ${tool}: ${await as(chief, tool, {})}`);
}
const beyond = ['vibe.web_fetch', 'vibe.web_search', 'ui.ask_user_question', 'vibe.cron', 'vibe.list_sessions', 'vibe.read_session', 'vibe.create_goal', 'github.merge_pull_request'];
for (const tool of beyond) {
  check((await as(chief, tool, {}))?.includes("not one of the lead's tools"), `the lead may not call ${tool}: ${await as(chief, tool, {})}`);
  check((await as(here('lead', null), tool, {})) === null, `another main session keeps ${tool}`);
}
check((await spawns(here('lead', null), undefined)) === null, 'another main session may start a generic agent');
// The watch: the command the lead's text holds, and the resume and acknowledge commands it then prints.
const START = 'node .claude/agent-kit/core/watch-cli.mjs --shell posix <repo> <since> <seen>';
const watchState = folder('watch-state');
const watching = openWatchState(project, { gitDir: watchState, shell: 'posix', cliPath: join(project, '.claude/agent-kit/core/watch-cli.mjs'),
  initialize: { repository: 'o/r', since: '1970-01-01T00:00:00Z', seen: '0' } });
const answered = 'https://github.com/o/r/issues/1#issuecomment-2';
const printed = [watching.resumeCommand(), watching.ackCommand(answered)];
watching.close();
const loop = ['git worktree add .claude/worktrees/three -b three', START.replace('<repo> <since> <seen>', 'o/r 1970-01-01T00:00:00Z 0'),
  'node .claude/agent-kit/adapters/vibe/watch.mjs o/r 1970-01-01T00:00:00Z 0', ...printed, 'node -e "process.kill(1234, 0)"',
  'node .claude/agent-kit/adapters/vibe/worktree-files.mjs .claude/worktrees/three',
  'node .claude/agent-kit/adapters/vibe/plan.mjs', 'node .claude/agent-kit/adapters/vibe/context.mjs',
  'git fetch', `${gh} gh pr merge 1 --squash`, `${gh} git commit -m x`, 'node .claude/agent-cleanup.mjs'];
for (const command of loop) check((await sh(chief, command)) === null, `the lead's command should run: ${command} ${await sh(chief, command)}`);
for (const command of [loop[1], ...printed]) check((await as(chief, 'process.start', { command })) === null, `the lead may start the watch: ${command}`);
// What its instructions try first, to see that the guards run.
// Both refusals start with "Blocked", the only answer the lead takes for a guard's.
const tried = await sh(chief, 'git commit --dry-run');
check(tried?.startsWith('Blocked') && tried.includes('agent-gh.mjs'), `the trial commit of the lead should be refused: ${tried}`);

// Its agents have the rights of their roles, not its limits.
for (const [id, role] of [['child-li', 'implementer'], ['child-lr', 'code-reviewer'], ['child-lx', 'explore'], ['child-lg', 'lead']]) await turn(id, role, 'boss');
const hand = here('child-li', 'boss');
check((await writes(hand, join(inner, 'a.txt'))) === null && (await sh(hand, commit)) === null, `the lead's implementer keeps its rights: ${await writes(hand, join(inner, 'a.txt'))}`);
check((await sh(here('child-lr', 'boss'), comment)) === null, "the lead's reviewer may comment");
for (const id of ['child-li', 'child-lr', 'child-lx', 'child-lg']) {
  check((await as(here(id, 'boss'), 'vibe.web_fetch', {})) === null, `${id}: a subagent keeps the web`);
}
check((await writes(here('child-lg', 'boss'), join(inner, 'a.txt')))?.includes('writes no file') && (await sh(here('child-lg', 'boss'), commit))?.includes('unknown'), 'a generic child of the lead is unknown');

// A main session that no record names may be the lead.
for (const [why, content] of [['no record', null], ['a broken record', '{']]) {
  if (content) writeFileSync(recordOf('nameless'), content);
  const who = here('nameless', null);
  check((await writes(who, 'a.txt'))?.includes('no record says which agent'), `${why}: no file should be written`);
  check((await spawns(who, undefined))?.includes('no record') && (await as(who, 'vibe.web_fetch', {}))?.includes('no record'), `${why}: the lead's limits`);
  check((await sh(who, 'git status')) === null && (await as(who, 'file_system.read_file', {})) === null, `${why}: it may still read`);
}
// Vibe naming no agent is not the lead; and the limits follow the agent of the turn.
await turn('nameless', null, null);
check((await writes(here('nameless', null), 'a.txt')) === null, 'a session with no agent name is not the lead');
await turn('boss', 'default', null);
check((await writes(chief, 'a.txt')) === null, 'a session that left the lead has its tools back');

// ---- The watch ---------------------------------------------------------------------------------------------------

// The command of the instructions before 0.31.0, as installed: it goes to the persistent watch, which has something
// pending here and so calls no gh.
const oldWatch = join(project, '.claude/agent-kit/adapters/vibe/watch.mjs');
const bad = spawnSync(process.execPath, [oldWatch], { cwd: project, encoding: 'utf8' });
check(bad.status === 1 && bad.stderr.includes('usage'), `the installed old watch should run and say its usage: ${bad.stderr}`);
const forwarded = folder('forwarded');
check(spawnSync('git', ['init', '--quiet'], { cwd: forwarded }).status === 0, 'the old watch fixture should be a Git repository');
const held = openWatchState(forwarded, { initialize: { repository: 'o/r', since: '1970-01-01T00:00:00Z', seen: '0' } });
held.enqueue('comment', answered, '2026-01-02T03:04:05Z', 'please');
held.close();
const ran = spawnSync(process.execPath, [oldWatch, 'o/r', '2026-01-02T03:04:05Z', '7'], { cwd: forwarded, encoding: 'utf8' });
check(ran.status === 0 && ran.stdout.includes('run each Acknowledge command') && ran.stdout.includes('\nplease\n')
  && ran.stdout.includes("'--shell' 'posix' '--resume'") && ran.stdout.includes(`Acknowledge ${answered}: `), `the old watch command should print what is pending and how to acknowledge it: ${ran.stdout}${ran.stderr}`);

// ---- The plan ----------------------------------------------------------------------------------------------------

const planned = (vibeHome, env = {}) => {
  const done = spawnSync(process.execPath, [join(project, '.claude/agent-kit/adapters/vibe/plan.mjs')], { encoding: 'utf8', env: { ...process.env, VIBE_HOME: vibeHome, ...env } });
  check(done.status === 0 && done.stderr === '' && /^(paid|free): [^\n]+\n$/.test(done.stdout), `the installed plan script should answer one line: ${done.status} ${done.stdout}${done.stderr}`);
  return done.stdout;
};
const NOW = Math.floor(Date.now() / 1000);
const entry = (paid, more = {}, payload = {}) => ({ format: 4, stored_at_timestamp: NOW - 60, payload: { plan_name: 'SECRET-PLAN', has_paid_vibe_entitlement: paid, ...payload }, ...more });
let cases = 0;
const cached = (content) => folder(`plan-${cases++}`, { 'whoami_cache.json': typeof content === 'string' ? content : JSON.stringify(content) });
for (const [why, content, answered] of [
  ['one paid entry', { a: entry(true) }, /^paid: Vibe records a paid plan/],
  ['two paid entries', { a: entry(true), b: entry(true) }, /^paid:/],
  ['a free plan', { a: entry(false) }, /^free: Vibe records no paid plan/],
  ['entries that disagree', { a: entry(true), b: entry(false) }, /^free: .*disagree/],
  ['an old entry beside a paid one', { a: entry(true), b: entry(false, { stored_at_timestamp: NOW - 7 * 3600 }) }, /^paid:/],
  ['an old entry alone', { a: entry(true, { stored_at_timestamp: NOW - 7 * 3600 }) }, /^free: .*no entry of the last six hours/],
  ['no entry', {}, /^free: .*no entry/],
  ['another format', { a: entry(true, { format: 5 }) }, /^free: .*shape/],
  ['no time', { a: entry(true, { stored_at_timestamp: '1' }) }, /^free: .*shape/],
  ['no flag', { a: entry(undefined) }, /^free: .*shape/],
  ['a flag that is text', { a: entry('true') }, /^free: .*shape/],
  ['no payload', { a: entry(true, { payload: undefined }) }, /^free: .*shape/],
  ['a bad entry beside a paid one', { a: entry(true), b: null }, /^free: .*shape/],
  ['a list', [], /^free: .*shape/],
  ['not JSON', 'SECRET-PLAN', /^free: .*cannot be read/],
]) {
  const said = planned(cached(content));
  check(answered.test(said) && !said.includes('SECRET'), `the plan, ${why}: ${said}`);
}
check(/^free: there is no whoami_cache\.json/.test(planned(join(root, 'no-vibe-home'))), 'no file should be free');
check(/^free:/.test(planned(folder('plan-folder', { 'whoami_cache.json/x': '' }))), 'a folder of that name should be free');
// Without VIBE_HOME it is ~/.vibe, and `~` in VIBE_HOME is the home folder, as Vibe reads them.
writeFileSync(join(folder('plan-home/.vibe'), 'whoami_cache.json'), JSON.stringify({ a: entry(true) }));
const inHome = { HOME: join(root, 'plan-home'), USERPROFILE: join(root, 'plan-home') };
check(planned('', inHome).startsWith('paid:') && planned('~/.vibe', inHome).startsWith('paid:'), 'the file of ~/.vibe should be read');

// ---- The context -------------------------------------------------------------------------------------------------
{

const script = join(project, '.claude/agent-kit/adapters/vibe/context.mjs');
let sessions = 0;
const newSession = () => `ctx-${++sessions}`;
/** A session of a Vibe home, as Vibe 3.2.9 lays it out, with its role record. */
const session = (home, { id = newSession(), agent = 'lead', parent = null, directory = project, generation = '0000000000000007', journal, age = 0 } = {}) => {
  writeFileSync(join(records, `${id}.json`), JSON.stringify({ session_id: id, parent_session_id: parent, agent_name: agent }));
  const dir = folder(`${home}/logs/session/unified/${id}`, {
    'meta.json': JSON.stringify({ environment: { working_directory: directory }, title: 'SECRET', context_tokens: 111 }),
    CURRENT: JSON.stringify({ generation }),
    ...(journal && Object.fromEntries(Object.entries(typeof journal === 'function' ? journal(id) : journal)
      .map(([n, records]) => [`journal/${n}.jsonl`, records.map((r) => (typeof r === 'string' ? r : JSON.stringify(r))).join('\n')]))),
  });
  if (age) {
    const then = new Date(Date.now() - age);
    for (const file of readdirSync(dir, { recursive: true })) utimesSync(join(dir, file), then, then);
  }
  return id;
};
const delta = (...changes) => ({ type: 'projection_delta', payload: { delta: changes } });
const size = (id, totalTokens) => delta({ op: 'replace', state: { session: { id, title: 'SECRET', contextUsage: totalTokens === null ? null : { totalTokens } } } });
/** A completed compaction as Vibe 3.2.9 records it: its entry, and the all-zero reading set with it. */
const compacted = (id) => delta({ op: 'append_entry', entry: { type: 'checkpoint', kind: 'compaction', generationStatus: 'completed', message: 'SECRET' } },
  { op: 'replace', state: { session: { id, contextUsage: { inputTokens: 0, outputTokens: 0, totalTokens: 0, cachedInputTokens: 0 } } } });
const NEXT = '0000000000000008';
const asked = async (home, run) => {
  const env = { VIBE_HOME: join(root, home) };
  const done = run ? spawnSync(process.execPath, [script], { encoding: 'utf8', env: { ...process.env, ...env } }) : await inProcess(script, { env });
  check(done.status === 0 && done.stderr === '' && /^context: (\d+ tokens|unknown \([^\n]+\))\n$/.test(done.stdout) && !done.stdout.includes('SECRET'),
    `the context script should answer one line: ${done.status} ${done.stdout}${done.stderr}`);
  return done.stdout.slice('context: '.length, -1);
};
const answers = async (why, expected, options, run) => {
  const home = `context-${++cases}`;
  folder(home);
  session(home, options);
  const said = await asked(home, run);
  check(expected instanceof RegExp ? expected.test(said) : said === expected, `the context, ${why}: ${said}`);
};
const journalOf = (make) => (id) => ({ [NEXT]: make(id) });
await answers('the last reading', '250 tokens', { journal: journalOf((id) => [size(id, 200), size(id, 250)]) }, true);
await answers('a half-written last line', '200 tokens', { journal: journalOf((id) => [size(id, 200), '{"type":"projection_delta","payload":{"SECRET']) });
await answers("another session's reading in it", '200 tokens', { journal: journalOf((id) => [size(id, 200), size('child-x', 999)]) });
await answers('a compaction', /^unknown \(the journal gives no size/, { journal: journalOf((id) => [size(id, 200), compacted(id)]) });
await answers('an answer after a compaction', '30 tokens', { journal: journalOf((id) => [size(id, 200), compacted(id), size(id, 30)]) });
await answers('a size marked unmeasured', /^unknown \(the journal gives no size/, { journal: journalOf((id) => [size(id, 200),
  delta({ op: 'replace', state: { session: { id, contextUsage: { totalTokens: 200 }, contextUnmeasured: true } } })]) });
for (const none of [null, 0, '200']) await answers(`a size of ${JSON.stringify(none)}`, /^unknown \(the journal gives no size/, { journal: journalOf((id) => [size(id, 200), size(id, none)]) });
await answers('an earlier generation\'s journal alone', /^unknown \(no reading/, { journal: (id) => ({ '0000000000000006': [size(id, 200)], [NEXT]: [] }) });
await answers('no journal', /^unknown \(no reading/, {});
await answers('another shape of record', /^unknown \(no reading/, { journal: journalOf(() => ['null', '[]', { type: 'projection_delta' }, delta(null, {})]) });
await answers('another shape of CURRENT', /^unknown \(CURRENT/, { generation: 7 });
await answers('a session long unwritten', /^unknown \(no lead session/, { age: 3600_000, journal: journalOf((id) => [size(id, 200)]) });
await answers("another project's lead", /^unknown \(no lead session/, { directory: root });
await answers('no lead', /^unknown \(no lead session/, { agent: 'default' });
await answers('a child', /^unknown \(no lead session/, { parent: 'ctx-1' });
folder('context-two');
for (let n = 0; n < 2; n++) session('context-two', { journal: journalOf((id) => [size(id, 200)]) });
check(/^unknown \(several lead sessions/.test(await asked('context-two')), 'two leads at work should be unknown');
session('context-two-old', { journal: journalOf((id) => [size(id, 200)]) });
session('context-two-old', { age: 3600_000, journal: journalOf((id) => [size(id, 900)]) });
check((await asked('context-two-old')) === '200 tokens', 'a lead no longer at work should not count');
check(/^unknown \(no lead session/.test(await asked('no-vibe-home')), 'no Vibe home should be unknown');
const broken = session('context-broken', {});
writeFileSync(join(root, 'context-broken/logs/session/unified', broken, 'CURRENT'), 'SECRET');
check((await asked('context-broken')) === "unknown (the session's files cannot be read)", 'a CURRENT that is not JSON should be unknown, unquoted');

}

// ---- Agent files -------------------------------------------------------------------------------------------------

const managedHeader = "# agent-kit: managed. Written by `npx --no agent-kit sync`, which overwrites it: the project's own rules go in .claude/rules/agent-kit-project.md.";
const expectedHeader = (name) => {
  const role = name.replace(/-paid$/, '');
  const paid = name !== role;
  const reviewer = role !== 'implementer';
  return [
    managedHeader,
    'agent_type = "subagent"',
    `description = ${JSON.stringify(WORKERS[role].description + (paid ? ' Of the paid set.' : ''))}`,
    `active_model = "mistral-5-0-${paid && reviewer ? 'flash' : 'nano'}"`,
    ...(MAX_THINKING.has(name) ? ['thinking = "max"'] : []),
    ...(reviewer ? ['disabled_tools = ["write_file","edit"]'] : []),
    '',
  ].join('\n');
};
const hasExpectedHeader = (text, name) => text.split("instructions = '''")[0] === expectedHeader(name);

for (const name of SET) {
  const role = name.replace(/-paid$/, '');
  const paid = name !== role;
  const text = read(project, `.vibe/agents/${name}.toml`);
  const reviewer = role !== 'implementer';
  check(text.startsWith('# agent-kit: managed.') && text.includes('\nagent_type = "subagent"\n') && /\ndescription = ".+"\n/.test(text), `${name}: a marked subagent with a description`);
  check(hasExpectedHeader(text, name), `${name}: exact ordered header, model and thinking pin`);
  check(text.includes('Of the paid set.') === paid, `${name}: only a paid agent is described as one`);
  check(text.includes("the exception for Vibe's reviewers") === (reviewer && !paid) && text.includes('Say in your report that the change needs a human review') === (reviewer && !paid), `${name}: only a free reviewer is told it runs on the implementer's model`);
  check(text.includes('\ndisabled_tools = ["write_file","edit"]\n') === reviewer, `${name}: only a reviewer has the file tools denied`);
  check(text.includes('The guards refuse your `write_file` and `edit` calls') === reviewer, `${name}: only a reviewer is told the guards refuse its writes`);
  check(text.includes("whenever `mistral-5-0-nano` wrote it") === (reviewer && !paid) && text.includes('your verdict does not count as the required review') === reviewer, `${name}: only a reviewer is told when to disclose its model and when its verdict does not count`);
  check(["If a session on `mistral-5-0-flash` wrote any of the change", 'the change then needs a human review'].every((t) => text.includes(t) === (reviewer && paid)), `${name}: a paid reviewer is told that it does not count on the writer's model`);
  const [, instructions] = /\ninstructions = '''\n([\s\S]*)'''\n$/.exec(text) ?? [];
  check(instructions && !instructions.includes("'''") && !/\{\{|\r/.test(text), `${name}: instructions, with no placeholder or CR left`);
  check(['AGENTS.md', '.claude/rules/agent-kit.md', '.claude/rules/agent-kit-project.md', 'node .claude/agent-gh.mjs'].every((t) => instructions?.includes(t)), `${name}: the instructions should send it to the rules`);
  // The same role text as Claude Code's agent.
  const shared = read(project, `.claude/agents/${role}.md`).split('-->\n\n')[1];
  check(instructions?.startsWith(shared), `${name}: the role text should be Claude Code's`);
}
const exploreText = read(project, '.vibe/agents/explore.toml');
check(exploreText.startsWith('# agent-kit: managed.') && exploreText.includes('\nagent_type = "subagent"\n') && /\ndescription = ".+"\n/.test(exploreText), 'explore: a marked, kit-managed subagent with a description');
check(exploreText.includes('\nenabled_tools = ["bash","git_bash","powershell","read_file","skill"]\n') && exploreText.includes('\ndisabled_tools = ["write_file","edit"]\n'), 'explore: the portable shell/read catalogue is enabled and the file writers are disabled');
check(!exploreText.includes('"grep"'), 'explore: no separate grep tool key');
const [, exploreInstructions] = /\ninstructions = '''\n([\s\S]*)'''\n$/.exec(exploreText) ?? [];
check(exploreInstructions && !exploreInstructions.includes("'''") && !/\{\{|\r/.test(exploreText), 'explore: instructions, with no placeholder or CR left');
for (const needed of ['replaces Vibe\'s built-in no-shell', 'enabled_tools = ["bash","git_bash","powershell","read_file","skill"]', 'active `git_bash` or `powershell` variant', 'skill.read',
  'no separate `grep` tool', 'shell `grep` or `rg`', '`write_file` and `edit`', 'not a commenter', 'every git or gh write they recognize',
  'process.start', 'process.write', 'always refuse `process.write`', 'not a hard read-only sandbox', 'shell writes not understood by the guards remain possible inside the project', 'human review is required']) {
  check(exploreInstructions?.includes(needed), `explore should be told: ${needed}`);
}
check(exploreInstructions && !exploreInstructions.includes('`auto-approve`'), 'explore should not claim that auto-approve restores profile tools');

// Exact-header regressions: these malformed profiles must not pass the comparison above.
const unapproved = read(project, '.vibe/agents/consistency-reviewer-paid.toml');
const unspaced = unapproved.replace("instructions = '''", `thinking="max"\ninstructions = '''`);
check(unspaced !== unapproved && !hasExpectedHeader(unspaced, 'consistency-reviewer-paid'), 'exact header rejects unspaced thinking on an unapproved profile');

const approved = read(project, '.vibe/agents/implementer.toml');
const reversed = approved.replace('active_model = "mistral-5-0-nano"\nthinking = "max"', 'thinking = "max"\nactive_model = "mistral-5-0-nano"');
check(reversed !== approved && !hasExpectedHeader(reversed, 'implementer'), 'exact header rejects thinking before active_model');

const duplicate = approved.replace('thinking = "max"\n', 'thinking = "max"\nactive_model = "mistral-5-0-flash"\n');
check(duplicate !== approved && !hasExpectedHeader(duplicate, 'implementer'), 'exact header rejects a duplicate different active_model');
const lead = read(project, '.vibe/agents/lead.toml');
check(lead.startsWith('# agent-kit: managed.') && lead.includes('\nagent_type = "agent"\n') && /\ndescription = ".+"\n/.test(lead)
  && !/^active_model/m.test(lead.split("instructions = '''")[0]), 'the lead: a marked agent with a description and no model of its own');
// Vibe would deny its subagents what the lead's file denies.
check(!/^(disabled_tools|enabled_tools|\[tools)/m.test(lead.split("instructions = '''")[0]), "the lead's file should deny no tool");
const [, led] = /\ninstructions = '''\n([\s\S]*)'''\n$/.exec(lead) ?? [];
const worktreeRule = 'Binding project instructions and prohibitions override `.worktreeinclude`: protected files must not be listed, and listing a file does not authorize copying it. The copy command does not check project instructions or prohibitions; review the list before copying.';
check(led?.includes(worktreeRule), 'the Vibe lead should make project prohibitions override `.worktreeinclude`');
check(led && !led.includes("'''") && !/\{\{|\r/.test(lead), 'the lead: instructions, with no placeholder or CR left');
for (const needed of ['git commit --dry-run', '.agent-kit-guard-check', 'git worktree add', 'node .claude/agent-kit/adapters/vibe/worktree-files.mjs .claude/worktrees/<short-name>', START, 'never merely because you read it', 'acknowledge every printed item and start it again at once', 'Never advance or edit the watch', '`watch-state:` error', 'process.kill(<pid>, 0)', 'process.start', 'Keep one watch only',
  'node .claude/agent-kit/adapters/vibe/plan.mjs', 'node .claude/agent-kit/adapters/vibe/context.mjs', 'Take the paid set only on an answer that starts with `paid`', 'take the free set and warn the user', 'every change they review: it needs a human review, never merge one without the user\'s `merge`',
  'A paid reviewer\'s verdict does not count for a change that a session on `mistral-5-0-flash` wrote any of', 'call `wait`', 'config_name', 'agents.send_message', 'needs a human review', 'vibe --agent lead', 'vibe --version', '.claude/ .vibe/',
  'kit-managed exploring agent is `explore`', 'enabled_tools = ["bash","git_bash","powershell","read_file","skill"]', 'disabled_tools = ["write_file","edit"]', 'skill.read',
  'shell `grep` or `rg`', 'every git or gh write they recognize', 'human review is required']) {
  check(led?.includes(needed), `the Vibe lead should be told: ${needed}`);
}
check(!led?.includes('under `auto-approve` Vibe may bypass profile lists'), 'the Vibe lead should not claim that auto-approve overrides the explore profile');
for (const claude of ['SendMessage', 'run_in_background', 'initialPrompt', 'isolation:', 'claude --version', 'Monitor', 'requiredMinimumVersion', 'In Claude Code\n', 'until ME=', 'adapters/vibe/watch.mjs']) {
  check(!led?.includes(claude), `the Vibe lead should have nothing of Claude Code's alone: ${claude}`);
}
// The guards are tried first: in "On start", ahead of its steps, and again in a resumed session.
const onStart = led?.split('\n## On start\n')[1]?.split('\n## ')[0] ?? '';
check(onStart.startsWith('\n**First, check that the guards run.**') && onStart.indexOf('.agent-kit-guard-check') < onStart.indexOf('\n1. ') && onStart.includes('check the guards as above, do steps 1 to 3'),
  `the Vibe lead should try its guards first: ${onStart.slice(0, 200)}`);
for (const needed of ['these two and no others', 'Make call 2 whatever call 1 answers', 'only if the answer starts with `Blocked`', 'Unless **both** answers start with `Blocked`', 'Call no more tools',
  'the guards were not confirmed', 'reports the actual response or cause', 'a guard timeout', 'missing Node', 'any other non-`Blocked` guard-host response', 'rather than guessing a configuration cause']) {
  check(onStart.includes(needed), `the Vibe lead's check should say: ${needed}`);
}
check(!onStart.includes('the folder is not trusted') && !onStart.includes('Vibe was not started in the project')
  && !onStart.includes('`.vibe/hooks.toml` cannot be read') && !onStart.includes('this `lead` agent is not this project'),
  'the Vibe lead should not attribute a non-`Blocked` host failure to the old configuration causes');
check(led?.split('git commit --dry-run').length === 2 && led.includes('ask_user_question'), 'the trial is told once, and the question tool is named as refused');
// The same text as Claude Code's lead where no tool words it for itself.
const theirLead = read(project, '.claude/agents/lead.md');
const readmeText = readFileSync(fileURLToPath(new URL('../README.md', import.meta.url)), 'utf8');
for (const needed of ['enabled_tools = ["bash","git_bash","powershell","read_file","skill"]', 'skill.read', 'no separate `grep` tool', 'shell `grep` or `rg`',
  'process.write', 'every git or gh write they recognize', 'the older built-in `explore` started without shell']) {
  check(readmeText.includes(needed), `README should document the explore capability: ${needed}`);
}
check(!readmeText.includes('`bash`, `read_file` and `grep`') && !readmeText.includes('under `auto-approve` Vibe may bypass profile lists'),
  'README should not retain the separate-grep or auto-approve claims');
const wholeSection = (text, heading) => text?.split(`\n${heading}\n`)[1]?.split('\n## ')[0];
const kitIssueLink = '[#136](https://github.com/fnb-software/agent-kit/issues/136)';
const resumeExamples = [
  'Resume from issue [#<n>](https://github.com/<owner>/<name>/issues/<n>)',
  'Resume from issue [#<new>](https://github.com/<owner>/<name>/issues/<new>)',
];
const sharedSections = {
  '## Kit updates': ['installed ref/version and lockfile provenance', 'five-item checklist evidence', 'reviewed set of known issues relevant to the installed ref, applied diff or release notes', "lead/reviewer's record of how that set was established", "Never update without the user's yes", 'This policy names no automation and grants no new write permission', "Only a separate automation explicitly named in a project user's separate authorization may open a sync PR and run checks", 'That automation never commits, pushes or merges'],
  '## Terminal and chat references': [
    '[#<n>](https://github.com/<owner>/<name>/issues/<n>)',
    '[#<n>](https://github.com/<owner>/<name>/pull/<n>)',
    kitIssueLink,
    'repository owning',
    'start/task lists',
    'question notifications',
    'status and handover/resume messages',
    'final reports',
    'Do not use bare `#<n>` or `PR #<n>`',
    'GitHub-bound writing',
    'PR descriptions, review records, handover issue bodies',
    'Superseded by #<n>.',
    '`#main` and `#v<version>`',
  ],
  '## The next task': [
    'on resume and before each new task or side-by-side loop',
    'You are not shown your context',
    'Below 200,000 tokens',
    'From 200,000',
    'ask the user',
    'From 300,000: start nothing new and hand over',
    'past 6',
    '🔴 blocking or 🟠 major issue costs 2',
    'unlabelled or direct work 2',
    'Each new session counts from zero, plus the tasks it takes over that were started and are neither merged nor closed. A task takes its slots when started (side-by-side ones all before any spawn) and keeps them once finished.',
    'Never compact without their explicit request',
    'declare the integration order',
    'existing handover/task order',
    'no new state file or configuration',
    'exclusive ownership',
    'at most two active implementation/review loops',
    'Only genuine technical dependencies wait',
    'shared source, generated, version and changelog files may overlap',
    'separate feature branches from the base',
    'not stacked PRs or a release train',
    'merge one pull request at a time',
  ],
  '## Handover': ['"The next task"', "each task's weight and state", 'no slot total',
    resumeExamples[1], 'Superseded by #<new>.'],
  '## Pull request reports': ['Run them without reading what they post'],
  '## Several changes at once': [
    '"The next task"',
    'declared integration order',
    'exclusive branch/worktree ownership',
    'at most two active implementation/review loops',
    'genuine technical dependencies',
    'shared source, generated, version or changelog files may overlap',
    'separate feature branches from the base',
    'not stacked PRs or a release train',
    'merge one PR at a time',
    'Agents may resolve textual conflicts',
    'semantic/source resolution',
    'Regenerate generated files from the resolved sources',
    'never hand-merge generated hunks',
    'non-clean updates',
    'fresh review',
    'new bare `merge` word',
  ],
  '## Questions for the user': [
    'In chat, send only the link and one line.',
    'Go on with the work that does not depend on the answer.',
    'If that line references an issue or pull request, use the linked Markdown above.',
  ],
  '## Report': [
    'first the open questions',
    'then those merged',
    'Use the linked Markdown above for every issue or pull request reference.',
    'In this final report, when you ask a question or request a judgement',
    'do not assume the user has read the review record',
    "reviewers' comments",
    'pull request description',
    'enough stand-alone context for the user to decide without reading them',
    'the decision or question',
    'why it matters',
    'your recommendation and its reason',
    'material tradeoffs or alternatives',
    'important unverified behavior or risks',
    'and links',
    'Keep the routine report brief',
    'The one-line chat notification under "Questions for the user" is unchanged.',
  ],
};
// But for what each tool words for itself: the script's command, what it reads and the compaction.
const ownWords = (section) => section.split('\n').map((line) => (line.startsWith('**Measure your context**') ? line.slice(0, line.indexOf('`node '))
  : line.startsWith('- From 200,000') ? line.slice(0, line.indexOf('offering a handover and')) : line)).join('\n');
const kitUpdateWords = (section) => section.replace('`vibe --agent lead "Start."`', '`<lead command>`').replace('`claude --agent lead`', '`<lead command>`');
for (const [heading, clauses] of Object.entries(sharedSections)) {
  const vibeSection = wholeSection(led, heading);
  const claudeSection = wholeSection(theirLead, heading);
  const normalize = heading === '## Kit updates' ? kitUpdateWords : ownWords;
  check(vibeSection && claudeSection && normalize(vibeSection) === normalize(claudeSection)
    && clauses.every((clause) => vibeSection.includes(clause) && claudeSection.includes(clause)),
  `the Vibe lead's complete ${heading} section should equal Claude Code's and contain every shared clause`);
}
for (const [name, section, command, wrong] of [
  ['Vibe', wholeSection(led, '## Kit updates'), 'vibe --agent lead "Start."', 'claude --agent lead'],
  ['Claude', wholeSection(theirLead, '## Kit updates'), 'claude --agent lead', 'vibe --agent lead "Start."'],
]) {
  check(section?.includes(`\`${command}\``) && !section.includes(`\`${wrong}\``), `${name} Kit updates should use its own fresh-session command`);
  for (const clause of ['installed ref/version and lockfile provenance', 'five-item checklist evidence', 'reviewed set of known issues relevant to the installed ref, applied diff or release notes', "lead/reviewer's record of how that set was established", 'If relevance cannot be established, the review remains Not verified/incomplete', 'This policy names no automation and grants no new write permission', "Only a separate automation explicitly named in a project user's separate authorization may open a sync PR and run checks", 'that authorization must name the exact already-pushed head produced through the existing lead/implementer flow', 'Only that named automation and head are excepted from the lead-only PR-opening rule', 'That automation never commits, pushes or merges', 'Commits and pushes remain with the authorized implementer', 'merges with the lead/main session', 'implementer and guarded-tool prohibitions remain unchanged'])
    check(section?.includes(clause), `${name} Kit updates should say "${clause}"`);
}
for (const [name, text] of [['Vibe', led], ['Claude', theirLead]]) {
  check(typeof text === 'string' && resumeExamples.every((example) => text.includes(example))
    && text.includes('legacy `Resume from issue #<n>` input is still accepted'),
  `${name} lead should link resume examples and retain legacy input`);
  check(typeof text === 'string' && resumeExamples.every((example) => !text.includes('`' + example + '`')),
    `${name} lead should not code-wrap linked resume examples`);
  check(typeof text === 'string' && text.includes('When you display the kit-update notes in chat')
    && text.includes('kit-owned references use `fnb-software/agent-kit`') && text.includes(kitIssueLink),
  `${name} lead should link kit-owned references in displayed update notes`);
}
for (const clause of ['applied configuration diff', 'instead of a feature-by-feature upstream implementation review', 'record of how the reviewed known-issue set was established', 'different-model, reviewer-count, exact-head CI and human-review requirements remain'])
  check(led?.includes(clause) && theirLead.includes(clause), `both lead formats should retain the step-4 sync clause: "${clause}"`);
for (const clause of ['applied configuration diff', 'This policy names no automation and grants no new write permission', "Only a separate automation explicitly named in a project user's separate authorization may open a sync PR and run checks", 'that authorization must name the exact already-pushed head produced through the existing lead/implementer flow', 'Only that named automation and head are excepted from the lead-only PR-opening rule', 'That automation never commits, pushes or merges', 'Commits and pushes remain with the authorized implementer', 'merges with the lead/main session', 'implementer and guarded-tool prohibitions remain unchanged'])
  check(led?.includes(clause) && theirLead.includes(clause) && readmeText.includes(clause), `both lead formats and README should carry the sync boundary: "${clause}"`);
for (const clause of ['one worktree at a time', 'A failure goes back to the implementer', 'One that failed or never ran still has to pass', 'For other verified clean updates, do not rerun it for a later head update']) {
  check(led?.includes(clause) && theirLead.includes(clause), `both lead formats should preserve the base non-CI safeguard: "${clause}"`);
}
const ciClauses = ['step 8\'s full check', 'exact head being merged', 'every project-named CI job', 'repeated after every final-head or base update',
  'Only runs on the very commit you would have checked count', '--commit <head>', 'The jobs pass when every job named has concluded `success` on that commit and none has failed there',
  'if the change is one that needs it', 'every project-named job remains mandatory on the exact final head',
  'after every final-head, integration or base update', 'exact final head after the last integration edit', 'earlier-head evidence does not count', 'For CI, this exact-head check applies even to a verified clean update', 'an unavailable or unvalidated CI case triggers the warning', 'Conflict resolutions, integration-time version/changelog edits and other non-clean updates independently require fresh review', 'even with successful CI', 'fresh human merge decision',
  'Await pending jobs in the background', 'do not merge while one is pending', 'failed, timed-out or cancelled', 'Failed, timed-out, cancelled and dependency-skipped jobs return to the implementer, and no local run overrides them', 'dependency-skipped jobs return to the implementer', 'skipped because a job it `needs` failed',
  'Missing/absent/unavailable CI', 'non-dependency skip', 'skipped for another reason', 'CI workflow/reusable-action change', 'direct runner change', 'each project file defines what counts as a direct runner change',
  'graded Not verified item', 'needs-human-review', 'no full-check-pass claim', 'do not silently agent-merge', 'leave the PR for that human review', 'Successful required exact-head CI remains merge-eligible through the normal human-review path',
  'Any optional local run is reported separately', 'never overrides failed CI', 'never claims that the exact-head CI gate passed',
  'Warnings: <explicit warning', 'An unavailable or unvalidated case also gets a graded Not verified item', 'Decision 👀 Needs human review', 'manually migrate', 'stricter existing rule', 'new lead session'];
for (const clause of ciClauses) {
  check(led?.includes(clause) && theirLead.includes(clause), `both lead formats should say "${clause}"`);
}
const nonCleanCiBoundary = 'Conflict resolutions, integration-time version/changelog edits and other non-clean updates independently require fresh review and, where human review applies, a new record and a new bare merge word, even with successful CI';
check(led?.includes(nonCleanCiBoundary) && theirLead.includes(nonCleanCiBoundary),
  'both lead formats should keep fresh review for non-clean updates with successful CI');
for (const name of ['implementer', 'implementer-paid']) {
  const text = read(project, `.vibe/agents/${name}.toml`);
  for (const clause of ['focused tests', 'node --check', 'git diff --check', 'Commands and checks', 'stricter existing project rule remains binding', 'manually migrates', 'For unavailable or unvalidated CI only', 'Successful required exact-head CI does not trigger that warning']) {
    check(text.includes(clause), `${name} should retain focused pre-commit verification and CI boundaries: ${clause}`);
  }
  check(!text.includes('A full `npm test` before every commit is not required'), `${name} should not universally waive a stricter project rule`);
}
for (const path of ['core/project.md', 'AGENTS.md', '.claude/rules/agent-kit-project.md']) {
  const text = readFileSync(fileURLToPath(new URL(`../${path}`, import.meta.url)), 'utf8');
  check(text.includes('A full `npm test` before every commit is not required'), `${path} should retain the approved pre-commit full-suite waiver`);
}
for (const old of ['run the full check yourself', 'do not wait for the runs of later heads', 'Once passed, it is a passed full check as above']) {
  check(!led?.includes(old) && !theirLead.includes(old) && !readmeText.includes(old), `old local-fallback/later-head policy should be removed from Vibe, Claude and README: "${old}"`);
}
for (const path of ['package.json test script', '`test/all.mjs`', '`test/verdict.mjs`']) {
  check(!led?.includes(path) && !theirLead.includes(path) && !readmeText.includes(path), `shared lead formats and README should not hard-code ${path}`);
}
for (const clause of ['Before each commit, run the focused tests', 'node --check', 'git diff --check', 'A full `npm test` (no dependencies) is not required before every commit']) {
  check(readmeText.includes(clause), `README should document focused development checks: ${clause}`);
}
for (const [name, text] of [['Vibe lead', led], ['README', readmeText]]) {
  check(text?.includes('other than `vibe.compact_context`, which the lead may call')
    && text?.includes('The explicit-request requirement for compaction is an instruction, not guard enforcement'),
  `${name} should document the compaction exception and instruction-only requirement`);
}
check(!led?.includes('every web, MCP, connector or session tool:'), 'the Vibe lead should not refuse every session tool');
check(!readmeText.includes("MCP and connector tools and Vibe's session tools."), 'README should not refuse every Vibe session tool');
for (const needed of [
  'the context script finds the running lead\'s session',
  'never the size from before',
  'hands over from 300,000',
  'resets the slot count',
  'remain unverified until actually exercised',
]) check(readmeText.includes(needed), `README should retain the live-verification item: ${needed}`);
for (const [name, text] of [['Vibe', led], ['Claude', theirLead]]) {
  check(typeof text === 'string' && !/\{\{/.test(text), `${name} lead should have no placeholder left`);
  for (const old of ['A batch is about three pull requests', 'once this session has opened three', 'Run up to three loops side by side',
    'A batch is about five pull requests', 'once this session has opened five', 'Run up to five loops side by side', '150k tokens',
    'Before exceeding it', 'allow one extra task', 'aggregate', 'context usage', 'At or above 50%', 'At or above 80%', 'soft planning target', 'current/maximum', 'one-extra-task', 'At 50%, offer', 'Hard-stop at 80%',
    'the batch is full', 'A small change the user asks for directly after that limit', 'Finish what is running, then do the session handover.',
    'in this lead session consume', 'Only explicit compaction resets the slot count to zero',
    "At or above 50% but below 80%, wait for the user's compaction/handover choice"]) {
    check(typeof text === 'string' && !text.includes(old), `${name} lead should not retain: ${old}`);
  }
}
for (const heading of ['## Loop, for each change', '## Labels', '## New issues', '## Review record', '## Report']) {
  const section = (text) => text.split(`\n${heading}\n`)[1]?.split('\n## ')[0].split('\n').filter((l) => !/\*\*(Branch and delegate|Review)\.\*\*/.test(l)).join('\n');
  check(section(theirLead) && section(led) === section(theirLead), `the Vibe lead's ${heading} should be Claude Code's`);
}
// The project's own agent of one of these names is left and reported.
const own = opted('own-agent', { '.vibe/agents/lead.toml': 'x = 2\n', '.vibe/agents/implementer.toml': 'agent_type = "subagent"\n', '.vibe/agents/mine.toml': 'x = 1\n' });
const reported = sync(own);
check(reported.status === 1 && reported.stderr.includes('implementer.toml') && reported.stderr.includes("the project's own"), `a project's own agent should be reported: ${reported.stderr}`);
check(reported.stderr.includes('lead.toml') && read(own, '.vibe/agents/lead.toml') === 'x = 2\n', "a project's own lead should be left and reported");
check(read(own, '.vibe/agents/implementer.toml') === 'agent_type = "subagent"\n' && existsSync(join(own, '.vibe/agents/code-reviewer.toml')) && existsSync(join(own, HOOKS)), "the project's own agent should be left, and the rest written");
writeFileSync(join(own, CONFIG), config());
check(sync(own).status === 0 && existsSync(join(own, '.vibe/agents/implementer.toml')) && !existsSync(join(own, '.vibe/agents/code-reviewer.toml'))
  && existsSync(join(own, '.vibe/agents/mine.toml')) && existsSync(join(own, '.vibe/agents/lead.toml')), "no longer listed: the kit's agents go, the project's stay");

// Code that cannot load, and a config that cannot be read.
recordMain('s', 'default'); // the records were removed above
const broken = opted('broken');
sync(broken);
writeFileSync(join(broken, CONFIG), '{');
check((await bash('ls', {}, { dir: broken }))?.includes('agent-kit.json'), 'a broken config should block shell commands and say why');
check((await call('file_system.edit', { file_path: CONFIG }, {}, { dir: broken })) === null, 'a broken config should stay editable');
rmSync(join(broken, '.claude/agent-kit'), { recursive: true });
for (const name of [...NAMES, 'guard-role']) {
  const done = spawnSync(process.execPath, [join(broken, `.vibe/hooks/agent-kit-${name}.mjs`)], { encoding: 'utf8', input: input('file_system.read_file', {}) });
  check(done.status === 2 && done.stderr.includes('could not load'), `${name}: missing code should block: ${done.status} ${done.stderr}`);
}

// ---- Local files for a worktree ----------------------------------------------------------------------------------

const SCRIPT = '.claude/agent-kit/adapters/vibe/worktree-files.mjs';
check(existsSync(join(project, SCRIPT)), 'sync should install the script that copies local files');
const source = folder('include', {
  '.gitignore': '.env\ncache/\nnode_modules/\ndata/\nsecret/\n*.local\nlink\n.claude/\n',
  // The line of spaces would match every "folder/" git is asked about.
  '.worktreeinclude': '  \n.ENV\n*.local\ndata/\n!data/skip.csv\nlink/\nsecret/k*.json\n**/CACHE/*.bin\nplain.txt\ntracked.txt\n',
  [SCRIPT]: read(project, SCRIPT),
  'tracked.txt': 'committed', 'kept.local': 'committed',
});
const inSource = (...args) => spawnSync('git', ['-C', source, '-c', 'user.name=c', '-c', 'user.email=c@example.com', '-c', 'commit.gpgsign=false', ...args], { encoding: 'utf8' });
inSource('init', '-q');
inSource('add', '.gitignore', '.worktreeinclude', 'tracked.txt');
inSource('add', '-f', 'kept.local');
inSource('commit', '-qm', 'start');
folder('include', {
  'kept.local': 'changed', 'tracked.txt': 'changed', 'plain.txt': 'not ignored', '.env': 'env', 'sub/.env': 'env', 'there.local': 'main',
  'node_modules/p/.env': 'dependency', 'cache/a.bin': 'named after **/', 'data/a.csv': 'a', 'data/skip.csv': 'skip', 'secret/key.json': '{}', 'secret/other.txt': 'other',
  '.claude/worktrees/old/.env': 'another tree',
});
folder('outside', { 'o.local': 'outside' });
symlinkSync(join(root, 'outside'), join(source, 'link'), 'junction');
inSource('worktree', 'add', '-q', '-b', 'side', '.claude/worktrees/side');
const side = join(source, '.claude/worktrees/side');
writeFileSync(join(side, 'there.local'), 'worktree');
const copy = (to) => spawnSync(process.execPath, [join(source, SCRIPT), to], { encoding: 'utf8', cwd: source });
const copied = copy('.claude/worktrees/side');
const got = Object.keys(snapshot(side)).filter((f) => f !== '.git').sort().join(' ');
// data/skip.csv: as in .gitignore, nothing under an excluded folder is taken back.
check(copied.status === 0 && got === '.env .gitignore .worktreeinclude cache/a.bin data/a.csv data/skip.csv kept.local secret/key.json sub/.env there.local tracked.txt',
  `the listed local files should be copied, and no other: ${got} ${copied.stdout}${copied.stderr}`);
check(read(side, 'kept.local') === 'committed' && read(side, 'tracked.txt') === 'committed' && read(side, 'there.local') === 'worktree'
  && read(side, '.env') === 'env', 'a file already in the worktree should be left as it is');
for (const to of ['.', '../outside']) {
  const refused = copy(to);
  check(refused.status === 1 && refused.stderr.includes('not a linked worktree'), `only a linked worktree takes the copies, not ${to}: ${refused.stdout}${refused.stderr}`);
}
// A worktree elsewhere, on a branch that does not ignore .env, with a link where data/ goes. Another one inside the folder,
// which lost its .git, so that git lists its files. A folder that ignores itself. And a file that cannot be read.
const old = join(root, 'old-tree');
inSource('worktree', 'add', '-q', '-b', 'old', old);
inSource('worktree', 'add', '-q', '-b', 'inner', 'inner');
rmSync(join(source, 'inner/.git'));
folder('include', { 'inner/x.local': 'another tree', 'venv/.gitignore': '*', 'venv/x': 'ignored by its folder', '.gitignore': `${read(source, '.gitignore')}inner/\n`, '.worktreeinclude': '.env\n*.local\ndata/\ninner/\nvenv/\n' });
writeFileSync(join(old, '.gitignore'), 'data\n*.local\n');
folder('elsewhere');
symlinkSync(join(root, 'elsewhere'), join(old, 'data'), 'junction');
const LOCKED = `data:text/javascript,import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; const copy = fs.copyFileSync;
  fs.copyFileSync = (from, ...rest) => { if (from.endsWith('there.local')) throw new Error('locked'); return copy(from, ...rest); }; syncBuiltinESMExports();`;
const partly = spawnSync(process.execPath, ['--import', LOCKED.replace(/\n/g, ''), join(source, SCRIPT), old], { encoding: 'utf8', cwd: source });
const inOld = Object.keys(snapshot(old)).filter((f) => f !== '.git').sort().join(' ');
check(inOld === '.gitignore .worktreeinclude kept.local tracked.txt venv/.gitignore venv/x', `only what that branch ignores should be copied: ${inOld} ${partly.stdout}${partly.stderr}`);
check(partly.stdout.includes("left .env: the worktree's branch does not ignore it"), `what the branch does not ignore should be named: ${partly.stdout}`);
check(readdirSync(join(root, 'elsewhere')).length === 0 && partly.stdout.includes('left data/a.csv: its folder in the worktree is a link'), `nothing should be written through a link: ${partly.stdout}`);
check(partly.status === 1 && partly.stdout.startsWith('failed there.local: locked'), `a file that could not be copied should fail the command, named first: ${partly.status} ${partly.stdout}`);
rmSync(join(source, '.worktreeinclude'));
const none = copy(old);
check(none.status === 0 && none.stdout.includes('nothing to copy'), `without a list there is nothing to do: ${none.stdout}${none.stderr}`);

// ---- sync --------------------------------------------------------------------------------------------------------

const again = snapshot(project);
check(sync(project).status === 0 && JSON.stringify(snapshot(project)) === JSON.stringify(again), 'a second sync should change nothing');

// Not opted in: nothing of Vibe, and the project's own Vibe files are left.
const theirs = '[[hooks]]\nname = "mine"\ntype = "pre_tool"\ncommand = "true"\n';
for (const [name, tools] of [['no-key', undefined], ['claude-only', ['claude']], ['none-listed', []]]) {
  const dir = folder(name, { [CONFIG]: config(tools), [HOOKS]: theirs });
  check(sync(dir).status === 0 && read(dir, HOOKS) === theirs, `${name}: the project's hooks.toml should be left`);
  check(!existsSync(join(dir, '.vibe/hooks')) && !existsSync(join(dir, '.vibe/agents')) && !existsSync(join(dir, '.claude/agent-kit/adapters/vibe')), `${name}: no Vibe file should be written`);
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
check(AGENTS.every((path) => !existsSync(join(kept, path))), "the kit's agents should go with them");
// Unlisted once the kit's block is already gone: what it left behind goes too.
for (const [name, hooks] of [['dropped', null], ['edited', theirs]]) {
  const dir = opted(name);
  sync(dir);
  if (hooks === null) rmSync(join(dir, HOOKS)); else writeFileSync(join(dir, HOOKS), hooks);
  writeFileSync(join(dir, CONFIG), config());
  const done = sync(dir);
  check(done.status === 0 && done.stdout.includes('were removed') && AGENTS.every((path) => !existsSync(join(dir, path))) && readdirSync(join(dir, '.vibe/hooks')).length === 0, `${name}: the kit's agents and hook files should go: ${done.stdout}`);
  check(hooks === null ? !existsSync(join(dir, HOOKS)) : read(dir, HOOKS) === hooks, `${name}: the project's hooks.toml should be left`);
}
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
close();
if (failures) process.exitCode = 1;
