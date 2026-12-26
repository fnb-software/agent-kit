// Checks the Vibe adapter: the hooks as installed in a throwaway project that asks for them, run with the input Vibe 3.2.9
// gives a pre_tool hook and through the shells it runs them in, and what `sync` writes, keeps and takes away.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
const AGENTS = ROLES.map((role) => `.vibe/agents/${role}.toml`);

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

const input = (tool_name, tool_input, extra = {}) => JSON.stringify({ session_id: 's', transcript_path: '', cwd: project,
  parent_session_id: null, hook_event_name: 'pre_tool', tool_name, tool_call_id: 'c', tool_input, ...extra });
/** The hooks in turn, as Vibe runs them; the first refusal wins. Returns its reason, or null when all let the call run.
 * `names`: only these, where the others have no say and would only slow the checks. */
const call = (tool, args, extra, { dir = project, shell = '5.2.0(1)-release', env, names = NAMES } = {}) => {
  for (const name of names) {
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
  check(call(tool, { file_path: 'a.txt' }) === null, `${tool} inside the project should run`);
  check(call(tool, { file_path: 'a.txt' }, SUB)?.includes('writes no file'), `${tool}: an unknown subagent should write no file`);
  check(call(tool, { file_path: outside })?.includes('outside this project'), `${tool} elsewhere should be refused`);
  check(call(tool, { file_path: '~/agent-kit-outside' }, {}, real) !== null, `${tool} in the home folder should be refused`);
  check(call(tool, {}) !== null && call(tool, { file_path: 'a', path: outside }) !== null, `${tool} without one clear path should be refused`);
  // Vibe trims a path: it is judged trimmed.
  for (const given of [` ${outside}`, `\n${outside}`, `\t${outside} `, `\x85${outside}`, `\x1f${outside}`, ' ~/agent-kit-outside']) {
    check(call(tool, { file_path: given }, {}, real)?.includes('outside this project'), `${tool} elsewhere behind whitespace should be refused: ${JSON.stringify(given)}`);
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
  const through = (command) => commands.filter((c) => !c.includes('guard-role')).map((c) => spawnSync(program, argv(c), { encoding: 'utf8', cwd: project, input: input('file_system.bash', { command }) }));
  const said2 = spawnSync(program, argv(commands.find((c) => c.includes('guard-role'))), { encoding: 'utf8', cwd: project,
    input: JSON.stringify({ hook_event_name: 'pre_agent', session_id: `through-${name}`, parent_session_id: null, agent_name: 'default', cwd: project }) });
  check(said2.status === 0 && said2.stdout.trim() === '', `${name}: an agent should be recorded in silence: ${said2.status} ${said2.stdout}${said2.stderr}`);
  check(through('ls').every((d) => d.status === 0 && d.stdout.trim() === ''), `${name}: a plain command should run`);
  const said = through(removal).map((d) => d.stdout.trim()).filter(Boolean);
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
check(existsSync(join(inner, 'a.txt')) && existsSync(join(beside, 'a.txt')), 'the worktrees of the role checks should exist');

/** The role hook, as Vibe runs it before a turn. */
const turn = (session_id, agent_name, parent_session_id, extra = {}) => spawnSync(process.execPath, [join(roles, '.vibe/hooks/agent-kit-guard-role.mjs')], { encoding: 'utf8', cwd: roles,
  input: JSON.stringify({ session_id, transcript_path: '', cwd: roles, parent_session_id, hook_event_name: 'pre_agent', agent_name, turn_id: 't', input_kind: 'user', prompt: 'x', ...extra }) });
const here = (session_id, parent_session_id) => ({ session_id, parent_session_id });
const as = (who, tool, args) => call(tool, args, who, { dir: roles, names: tool === 'file_system.bash' || tool === 'process.start' ? ['guard-git', 'guard-project'] : ['guard-project'] });
const sh = (who, command) => as(who, 'file_system.bash', { command });
const writes = (who, path, tool = 'file_system.write_file') => as(who, tool, { file_path: path });
const slashed = (path) => path.replaceAll('\\', '/');
const commit = `cd "${slashed(inner)}" && node .claude/agent-gh.mjs git commit -m x`;
const comment = "node .claude/agent-gh.mjs gh pr comment 1 --body-file - <<'REPORT'\n<!-- agent -->\nfine\nREPORT";

check(turn('lead', 'default', null).status === 0 && turn('lead', 'default', null).stdout === '', 'the main session should be recorded in silence');
const impl = here('child-i', 'lead');
check(sh(impl, commit)?.includes('unknown') && writes(impl, join(inner, 'a.txt')) !== null, 'a subagent with no record is unknown');
turn('child-i', 'implementer', 'lead');
check(sh(impl, commit) === null, `an implementer may commit in its worktree: ${sh(impl, commit)}`);
check(sh(impl, comment) === null, 'an implementer may comment');
check(sh(impl, 'node .claude/agent-gh.mjs gh pr merge 1') !== null && sh(impl, 'git push origin main') !== null, 'an implementer may not merge or push to the base');
check(sh(impl, 'node .claude/agent-gh.mjs git commit -m x')?.includes('main checkout'), 'an implementer may not commit in the main tree');
for (const tool of ['file_system.write_file', 'file_system.edit']) {
  for (const path of [join(inner, 'a.txt'), join(inner, 'new/b'), join(beside, 'a.txt'), join(tmpdir(), 'agent-kit-scratch')]) {
    check(writes(impl, path, tool) === null, `an implementer's ${tool} should run: ${path} ${writes(impl, path, tool)}`);
  }
  for (const path of ['a.txt', join(roles, 'new'), '.git/config', '.vibe/hooks.toml', '.claude/agent-kit/core/shell.mjs', join(inner, '../../../a.txt'), join(roles, '.git/worktrees/one/HEAD')]) {
    check(writes(impl, path, tool)?.includes('main working tree'), `an implementer's ${tool} in the main tree should be refused: ${path}`);
  }
}
check(writes(impl, outside)?.includes('outside this project'), 'an implementer writes nothing elsewhere either');
const into = `cd "${slashed(inner)}" && `;
for (const command of ['echo x > a.txt', 'rm a.txt', `cp ${slashed(join(inner, 'a.txt'))} b`, `cd "${slashed(inner)}" && touch "${slashed(roles)}/b"`]) {
  check(sh(impl, command)?.includes('main working tree'), `an implementer's command should be refused: ${command}`);
}
for (const command of [`${into}echo x > b && rm b`, `echo x > "${slashed(beside)}/b"`, 'cat a.txt', 'git status', 'git fetch', 'npm test']) {
  check(sh(impl, command) === null, `an implementer's command should run: ${command} ${sh(impl, command)}`);
}
check(as(impl, 'process.start', { command: 'rm a', cwd: inner }) === null && as(impl, 'process.start', { command: 'rm a.txt' }) !== null, 'a background command is held to the same');

for (const role of ['code-reviewer', 'consistency-reviewer']) {
  const id = `child-${role}`;
  turn(id, role, 'lead');
  const who = here(id, 'lead');
  check(sh(who, comment) === null, `${role} may comment: ${sh(who, comment)}`);
  check(sh(who, commit)?.includes(role) && sh(who, 'git add a') !== null && sh(who, 'git diff') === null, `${role} only reads with git`);
  for (const tool of ['file_system.write_file', 'file_system.edit']) {
    check(writes(who, join(inner, 'a.txt'), tool)?.includes('writes no file') && writes(who, join(tmpdir(), 'x'), tool) !== null, `${role}: the guard should refuse its ${tool}`);
  }
  // The limit the reviewer is told of: a shell write in the project passes.
  check(sh(who, 'echo x > a.txt') === null && sh(who, `echo x > "${slashed(outside)}"`)?.includes('outside this project'), `${role}: a shell write is refused outside the project only`);
}
// A later turn of the same child, as a sent message starts one.
turn('child-i', 'implementer', 'lead', { input_kind: 'context' });
check(sh(impl, commit) === null, 'a later turn should keep the role');

// What gives no role.
const unknown = (who, why) => check(sh(who, commit)?.includes('subagent unknown') && sh(who, comment) !== null && writes(who, join(inner, 'a.txt'))?.includes('writes no file'), `${why} should be unknown: ${sh(who, commit)}`);
turn('child-g', 'default', 'lead');
unknown(here('child-g', 'lead'), 'a generic child');
turn('child-e', 'explore', 'lead');
unknown(here('child-e', 'lead'), 'another agent type');
turn('boss', 'implementer', null);
turn('child-b', 'implementer', 'boss');
unknown(here('child-b', 'boss'), "a child named as its parent's agent");
turn('child-o', 'implementer', 'nobody');
unknown(here('child-o', 'nobody'), 'a child whose parent has no record');
turn('fork-1', 'implementer', 'lead');
unknown(here('fork-1', 'lead'), 'a fork, even one recorded with a role');
turn('fork-2', 'default', 'child-i');
unknown(here('fork-2', 'child-i'), 'a fork of an implementer');
unknown(here('child-i', 'other'), 'a call naming another parent than the record');
unknown(here('child-n', 'lead'), 'a child that was never recorded');
check(sh(here('lead', null), 'node .claude/agent-gh.mjs git commit -m x') === null && writes(here('lead', null), 'a.txt') === null, 'the main session keeps its rights');

// The records: where they are, who may write them, and what a broken one gives.
const records = join(HOME, '.agent-kit', 'vibe-sessions');
const recordOf = (id) => join(records, `${createHash('sha256').update(id).digest('hex')}.json`);
const record = recordOf('child-i');
check(existsSync(record), `the record should be in the home folder: ${record}`);
for (const [who, extra] of [['the main session', here('lead', null)], ['an implementer', impl]]) {
  check(writes(extra, record)?.includes('guards record') && writes(extra, join(HOME, '.agent-kit/x'), 'file_system.edit') !== null, `${who} should not write a record with the file tools`);
  for (const command of [`echo x > "${slashed(record)}"`, 'rm -rf ~/.agent-kit', `cp a.txt "$HOME/.agent-kit/vibe-sessions/y.json"`]) {
    check(sh(extra, command)?.includes('guards record'), `${who} should not write a record by the shell: ${command} ${sh(extra, command)}`);
  }
}
const sound = readFileSync(record, 'utf8');
for (const [why, content] of [['not JSON', '{'], ['of another session', sound.replace('child-i', 'child-x')], ['of another role', sound.replace('implementer', 'lead')], ['empty', 'null']]) {
  writeFileSync(record, content);
  unknown(impl, `a record ${why}`);
}
turn('child-i', 'implementer', 'lead');
check(sh(impl, commit) === null, 'the next turn should put the record right');
for (const [why, extra] of [['without agent_name', { agent_name: undefined }], ['without a parent field', { parent_session_id: undefined }], ['of another hook', { hook_event_name: 'pre_tool' }]]) {
  const done = turn('child-i', 'implementer', 'lead', extra);
  check(done.status === 0 && JSON.parse(done.stdout).decision === 'deny', `an input ${why} should block the turn: ${done.stdout}`);
  check(sh(impl, commit) === null, `an input ${why} should not undo a child's record`);
  turn('boss', 'default', null);
  turn('boss', 'default', null, extra);
  if (extra.hook_event_name === undefined) check(!existsSync(recordOf('boss')), `an input ${why} should leave no record of another session`);
}
// The first record of a child stands, whatever a later input says of it.
for (const [id, parent] of [['child-g', 'lead'], ['child-e', 'lead']]) {
  turn(id, 'default', parent);
  turn(id, 'implementer', parent, { agent_name: undefined });
  check(turn(id, 'implementer', parent).status === 0, 'a later input should pass in silence');
  unknown(here(id, parent), `${id}, recorded again as an implementer,`);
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
    check(sh(who, command)?.includes('only the tool itself runs'), `running the role hook should be refused: ${command} ${sh(who, command)}`);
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
  const said = sh(here('lead', null), command);
  check(!said?.includes('only the tool itself runs'), `this only names the hook: ${command} ${said}`);
}
for (const command of [`cat ${hookPath}`, `${gh} git commit -m "Fix guard-role.mjs"`, `${gh} gh pr comment 1 --body-file - ${cites}`]) {
  check(sh(here('lead', null), command) === null, `this should run: ${command} ${sh(here('lead', null), command)}`);
}
// The wrapper's name elsewhere in the command does not open the hook.
for (const command of [
  `node ${hookPath} agent-gh.mjs`, `node ${hookPath} ${gh.slice(5)} git status`, `node --import=./${hookPath} .claude/agent-gh.mjs whoami`,
  `node -r .claude/agent-gh.mjs ${hookPath}`, `node -e "import('./.claude/agent-kit/adapters/vibe/role.mjs')" .claude/agent-gh.mjs`,
  `bun ${hookPath} agent-gh.mjs`,
]) {
  check(sh(here('lead', null), command)?.includes('only the tool itself runs'), `this would run the role hook: ${command} ${sh(here('lead', null), command)}`);
  check(sh(here('child-g', 'lead'), command) !== null, `an unknown subagent should be refused it too: ${command}`);
}
rmSync(records, { recursive: true });
writeFileSync(records, 'in the way');
const blocked = turn('lead', 'default', null);
check(blocked.status === 0 && JSON.parse(blocked.stdout).decision === 'deny', `a record that cannot be written should block the turn: ${blocked.stdout}`);
unknown(impl, 'a session whose records are gone');
rmSync(records);

// ---- Agent files -------------------------------------------------------------------------------------------------

for (const role of ROLES) {
  const text = read(project, `.vibe/agents/${role}.toml`);
  const reviewer = role !== 'implementer';
  check(text.startsWith('# agent-kit: managed.') && text.includes('\nagent_type = "subagent"\n') && /\ndescription = ".+"\n/.test(text), `${role}: a marked subagent with a description`);
  check(text.includes('\nactive_model = "mistral-5-0-nano"\n'), `${role}: its model`);
  check(text.includes("the exception for Vibe's reviewers") === reviewer && text.includes('Say in your report that the change needs a human review') === reviewer, `${role}: only a reviewer is told it runs on the implementer's model`);
  check(text.includes('\ndisabled_tools = ["write_file","edit"]\n') === reviewer, `${role}: only a reviewer has the file tools denied`);
  check(text.includes('The guards refuse your `write_file` and `edit` calls') === reviewer, `${role}: only a reviewer is told the guards refuse its writes`);
  check(["whenever `mistral-5-0-nano` wrote it", 'your verdict does not count as the required review'].every((s) => text.includes(s) === reviewer), `${role}: only a reviewer is told when to disclose its model and when its verdict does not count`);
  const [, instructions] = /\ninstructions = '''\n([\s\S]*)'''\n$/.exec(text) ?? [];
  check(instructions && !instructions.includes("'''") && !/\{\{|\r/.test(text), `${role}: instructions, with no placeholder or CR left`);
  check(['AGENTS.md', '.claude/rules/agent-kit.md', '.claude/rules/agent-kit-project.md', 'node .claude/agent-gh.mjs'].every((t) => instructions?.includes(t)), `${role}: the instructions should send it to the rules`);
  // The same role text as Claude Code's agent.
  const shared = read(project, `.claude/agents/${role}.md`).split('-->\n\n')[1];
  check(instructions?.startsWith(shared), `${role}: the role text should be Claude Code's`);
}
check(!existsSync(join(project, '.vibe/agents/lead.toml')), 'no Vibe lead is written');
// The project's own agent of one of these names is left and reported.
const own = opted('own-agent', { '.vibe/agents/implementer.toml': 'agent_type = "subagent"\n', '.vibe/agents/mine.toml': 'x = 1\n' });
const reported = sync(own);
check(reported.status === 1 && reported.stderr.includes('implementer.toml') && reported.stderr.includes("the project's own"), `a project's own agent should be reported: ${reported.stderr}`);
check(read(own, '.vibe/agents/implementer.toml') === 'agent_type = "subagent"\n' && existsSync(join(own, '.vibe/agents/code-reviewer.toml')) && existsSync(join(own, HOOKS)), "the project's own agent should be left, and the rest written");
writeFileSync(join(own, CONFIG), config());
check(sync(own).status === 0 && existsSync(join(own, '.vibe/agents/implementer.toml')) && !existsSync(join(own, '.vibe/agents/code-reviewer.toml'))
  && existsSync(join(own, '.vibe/agents/mine.toml')), "no longer listed: the kit's agents go, the project's stay");

// Code that cannot load, and a config that cannot be read.
const broken = opted('broken');
sync(broken);
writeFileSync(join(broken, CONFIG), '{');
check(bash('ls', {}, { dir: broken })?.includes('agent-kit.json'), 'a broken config should block shell commands and say why');
check(call('file_system.edit', { file_path: CONFIG }, {}, { dir: broken }) === null, 'a broken config should stay editable');
rmSync(join(broken, '.claude/agent-kit'), { recursive: true });
for (const name of [...NAMES, 'guard-role']) {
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
if (failures) process.exitCode = 1;
