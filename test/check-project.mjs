// Feeds sample hook inputs to the installed own-project guard, in a throwaway project, and checks what it refuses: most
// in its adapter (hooks.mjs), the rest to .claude/hooks/guard-project.mjs run as a process, for the wiring. Tries the
// rules themselves where the temporary folders would hide the case; and files an issue through the installed
// .claude/agent-gh.mjs with a stand-in for gh and GitHub. No network.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, delimiter, dirname, join, relative } from 'node:path';
import { configure, fileRefusal, refusal } from '../core/project-rules.mjs';
import { fixture } from './fixture.mjs';
import { inProcess } from './hooks.mjs';

const WINDOWS = process.platform === 'win32';
const slashed = (p) => p.replaceAll('\\', '/');
const project = fixture();
const HOOK = join(project, '.claude/hooks/guard-project.mjs');
const MODULE = join(project, '.claude/agent-kit/adapters/claude/guard-project.mjs');
const WRAPPER = join(project, '.claude/agent-gh.mjs');
const root = mkdtempSync(join(tmpdir(), 'guard-project-'));
const other = join(root, 'other'); // a clone of someone else's repository, in a temporary folder
const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=check', '-c', 'user.email=check@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });
for (const [dir, origin] of [[project, 'https://github.com/owner/repo.git'], [other, 'git@github.com:someone/other.git']]) {
  execFileSync('git', ['init', '-q', '-b', 'main', dir]);
  git(dir, 'remote', 'add', 'origin', origin);
}
git(project, 'commit', '-q', '--allow-empty', '-m', 'start');
const tree = join(project, '.claude/worktrees/agent-1');
git(project, 'worktree', 'add', '-q', '-b', 'fix', tree);
git(project, 'remote', 'add', 'upstream', 'https://github.com/someone/upstream.git');

// Nothing need exist there: outside every temporary folder, and no home.
const OUT = '/agent-kit-outside/proj';
const here = slashed(project);
const slug = project.replace(/[^A-Za-z0-9]/g, '-');
const data = `~/.claude/projects/${slug}`;

const cases = [];
const add = (allowed, commands, extra = {}) => cases.push(...commands.map((command) => ({ allowed, command, ...extra })));
const PS = { tool: 'PowerShell' };

// A sync writes its target, so recognize only the valid forms of that command. Other unreadable paths still pass.
const syncRuns = ['node bin/agent-kit.mjs sync', 'nodejs bin/agent-kit.mjs sync', 'npx agent-kit sync', 'npx --no agent-kit sync'];
const outsideRelative = slashed(relative(project, OUT));
for (const shell of [{}, PS]) {
  add(true, [
    ...syncRuns,
    `${syncRuns[0]} . --overwrite`,
    `${syncRuns[2]} "${here}"`,
    `${syncRuns[3]} "${slashed(tree)}" --overwrite`,
    `${syncRuns[1]} "${slashed(join(tmpdir(), 'sync target'))}"`,
    `node bin/agent-kit.mjs sync "${data}/memory"`,
    `node bin/agent-kit.mjs sync "${here}/sync (target)"`,
    `cd "${here}"; ${syncRuns[0]}`,
    `node other.mjs sync ${OUT}`,
    `npx other sync ${OUT}`,
  ], shell);
  add(false, [
    ...syncRuns.map((run) => `${run} ${OUT}`),
    `${syncRuns[0]} "${OUT}/sync target"`,
    `${syncRuns[1]} ${outsideRelative}`,
    `${syncRuns[2]} ${OUT} --overwrite`,
    `${syncRuns[3]} "$OUT"`,
    `${syncRuns[0]} $(pwd)`,
    `cd ${OUT}; ${syncRuns[0]}`,
    `cd ${OUT}; ${syncRuns[3]}`,
  ], shell);
}
add(true, [`node bin/agent-kit.mjs sync "$HOME/.claude/projects/${slug}/memory"`]);
add(false, [
  'node bin/agent-kit.mjs sync ~shogo/Projects/fnb',
  'node bin/agent-kit.mjs sync adapters/clau*/../../../../../../',
]);
add(false, [
  `node bin/agent-kit.mjs sync --% ${OUT}`,
  `node --% bin/agent-kit.mjs sync ${OUT}`,
  `npx --no agent-kit sync --% ${OUT}`,
  'node bin/agent-kit.mjs sync (Resolve-Path ../../../..).Path',
  'node bin/agent-kit.mjs sync (Resolve-Path ../../../..',
], PS);
add(false, ['node bin/agent-kit.mjs sync'], { cwd: null });
add(true, ['node other.mjs sync'], { cwd: null });

// Ordinary work, in the project and its worktrees.
add(true, ['ls', 'npm test 2>&1 | tail -5', 'npm test > /dev/null 2>&1', 'rm -rf node_modules dist', 'rm -f *.log', 'mv a b', `cp ${OUT}/a .`, `cp -r ${OUT}/dir "${here}/copy"`,
  'mkdir -p a/b && touch a/b/c', 'echo x > out.txt 2>&1', 'echo x >&2', "cat > notes.md <<'X'\nrm -rf /\n> /etc/passwd\nX", `rm "${slashed(tree)}/x"`, `cd "${slashed(tree)}" && rm -rf build`,
  'chmod +x bin/x.sh', 'chmod -x bin/x.sh', "sed -i 's|/a/b|/c/d|' file.txt", "sed -i '' -e s/x/y/ file.txt", 'sed s/x/y/ /etc/hosts', 'ln -s /usr/bin/x ./x', 'find . -name "*.tmp" -delete',
  `find ${OUT} -name x`, `cat ${OUT}/a | tee copy.txt`, '[[ "$a" > "/z" ]] && echo', 'rm "$OUT/x"', `rm -rf "$DIR"/*`, 'rm $(cat list)', 'echo "rm -rf /"', `(cd ${OUT} && ls) && rm x`,
  `echo "$(cd ${OUT} && pwd)" > here.txt`, `cd ${OUT} && ls; cd - && rm x`, `pushd ${OUT}; ls; popd; rm x`, 'echo x > nul 2>&1', 'git status', `git -C ${OUT} log -1`, `git -C ${OUT} fetch`,
  `git --git-dir=${OUT}/.git show HEAD`, 'git add -A && node .claude/agent-gh.mjs git commit -m x', 'node .claude/agent-gh.mjs git push -u origin fix', 'git push origin HEAD', 'git push',
  `git -C "${slashed(tree)}" commit -m x`, 'git worktree add ../x', 'git config user.name x', 'git config --global --get user.name', `git clone https://github.com/someone/other.git "${slashed(root)}/clone"`,
  'git init sub', 'gh pr view 7 -R someone/other', 'gh issue list --repo someone/other', 'gh api repos/someone/other/issues', 'gh pr create --base main', 'gh issue create --title x',
  'gh issue create -R owner/repo --title x', 'gh pr comment 7 -R Owner/Repo --body x', 'gh pr merge https://github.com/owner/repo/pull/7', 'gh api -X POST repos/{owner}/{repo}/issues/1/comments -f body=x',
  'gh api -X DELETE repos/owner/repo/git/refs/heads/x', 'gh pr comment 7 --body "see https://github.com/someone/other/pull/1"', 'gh issue create --title x -R "$REPO"', 'gh repo create owner/new --private', 'gh auth login',
  `node .claude/agent-gh.mjs file-issue someone/other --title x --body-file -`, `GIT_DIR=${OUT}/.git git log -1`, 'GH_REPO=someone/other gh pr list', 'bash -c "rm x"', 'timeout 5 rm x',
  `rm -rf "${slashed(tmpdir())}/x"`, `cd "${slashed(tmpdir())}" && rm -rf x`, `git -C "${slashed(other)}" commit -m x`, `echo x >> ${data}/memory/MEMORY.md`, `echo x > "$HOME/.claude/projects/${slug}/memory/a.md"`,
  `rm ~/.claude/plans/plan.md`, 'cmd //c "rmdir /s /q build"', 'echo "unclosed']);
add(false, [`rm -rf ${OUT}`, `rm ${OUT}/a`, `rm -rf ${OUT}/*`, `mv ${OUT}/a .`, `mv a ${OUT}/`, `cp a ${OUT}/b`, `cp -t ${OUT} a`, `cp --target-directory=${OUT} a`, `echo x > ${OUT}/a`, `echo x >>${OUT}/a`,
  `ls &> ${OUT}/a`, `> ${OUT}/a`, `cat a | tee ${OUT}/b`, `mkdir -p ${OUT}`, `touch ${OUT}/a`, `truncate -s 0 ${OUT}/a`, `sed -i s/x/y/ ${OUT}/a`, `dd if=a of=${OUT}/b`, `ln -s a ${OUT}/b`, `chmod 755 ${OUT}/a`,
  `find ${OUT} -name x -delete`, `find ${OUT} -exec rm {} \\;`, `rm -rf ~/some-other-project`, 'rm -rf "$HOME/some-other-project"', 'echo x >> ~/.bashrc', 'echo x > ~/.claude/settings.json',
  'echo x > ~/.claude/projects/another-project/memory/a.md', `cd ${OUT} && rm x`, `cd ${OUT}; echo x > y`, `pushd ${OUT} && touch a`, `(cd ${OUT} && rm x)`, `bash -c "rm ${OUT}/a"`, `timeout 5 rm ${OUT}/a`,
  `env -C ${OUT} rm x`, `echo "$(rm ${OUT}/a)"`, `git -C ${OUT} commit -m x`, `git -C ${OUT} add -A`, `cd ${OUT} && git reset --hard`, `git --git-dir=${OUT}/.git commit -m x`, `GIT_DIR=${OUT}/.git git commit -m x`,
  `export GIT_WORK_TREE=${OUT}; git checkout -- .`, `git -C ${OUT} push`, `git init ${OUT}/new`, `git clone https://github.com/owner/repo.git ${OUT}/c`, `node .claude/agent-gh.mjs git -C ${OUT} push`,
  'git config --global user.name x', `git config -f ${OUT}/c a.b c`, 'git push https://github.com/someone/other.git main', 'git push git@github.com:someone/other.git', 'git push upstream fix', `git push ${OUT}/bare main`,
  `git -C "${slashed(other)}" push`, `git -C "${slashed(other)}" push origin main`, `cd "${slashed(other)}" && gh pr create`, `cd "${slashed(other)}" && node "${slashed(WRAPPER)}" gh issue comment 1 --body x`,
  'gh issue create -R someone/other --title x', 'node .claude/agent-gh.mjs gh issue create --repo=someone/other --title x', 'node .claude/agent-gh.mjs gh issue comment 1 -Rsomeone/other --body x',
  'gh pr merge 7 -R github.com/someone/other', 'gh label create x -R https://github.com/someone/other', 'GH_REPO=someone/other gh issue close 1', 'export GH_REPO=someone/other && gh pr create',
  'gh pr close https://github.com/someone/other/pull/7', 'gh issue transfer 1 someone/other', 'gh repo edit someone/other --visibility public', 'gh repo sync someone/other', 'gh repo set-default someone/other',
  'gh secret set X -R someone/other', 'gh api -X DELETE repos/someone/other/git/refs/heads/x', 'gh api repos/someone/other/issues -f title=x', 'gh api https://api.github.com/repos/someone/other/issues --input x.json',
  `gh repo clone someone/other ${OUT}/c`, `cd ${OUT} && gh pr checkout 7`, 'gh run download 1 -D /agent-kit-outside']);

add(true, ['Remove-Item -Recurse -Force .\\build', 'Remove-Item env:GIT_DIR', 'rm -r -fo node_modules', 'Get-ChildItem ..\\other | Remove-Item', `Copy-Item ${OUT}/a -Destination .`, `Set-Content -Path x.txt -Value "${OUT}/a"`,
  `Set-Content x.txt "${OUT}/a"`, 'Out-File -FilePath out.txt -Encoding utf8', 'New-Item -ItemType Directory -Force a\\b', 'git status 2>$null', 'npm test *> $null', 'ls > NUL', `$x = Get-Content ${OUT}/a`,
  'Remove-Item "$env:TEMP\\x"', 'Move-Item a b', '<# rm C:\\x #> ls', 'git commit -m @\'\nrm /etc > /x\n\'@'], PS);
add(false, [`Remove-Item -Recurse -Force ${OUT}`, `ri ${OUT}/a`, `rm -r -fo ${OUT}`, `del ${OUT}/a`, `Move-Item ${OUT}/a .`, `Move-Item a -Destination ${OUT}`, `Copy-Item a ${OUT}/b`, `Copy-Item a, b ${OUT}`, `cp -Path a -Dest ${OUT}`,
  `Rename-Item ${OUT}/a b`, `New-Item -ItemType File -Path ${OUT} -Name a`, `Set-Content -LiteralPath ${OUT}/a -Value x`, `Add-Content ${OUT}/a x`, `"x" | Out-File ${OUT}/a`, `ls | Tee-Object -FilePath ${OUT}/a`,
  `echo x > ${OUT}/a`, 'Remove-Item -Recurse $HOME\\some-other-project', 'Remove-Item $env:USERPROFILE\\some-other-project', `Set-Location ${OUT}; Remove-Item x`, `Remove-Item a, ${OUT}/b`,
  `git -C ${OUT} commit -m x`, `$env:GIT_DIR = '${OUT}/.git'; git commit -m x`, `$env:GH_REPO='someone/other'; gh pr create`, `cmd /c "del /q ${OUT}\\a"`, `powershell -Command "rm ${OUT}/a"`], PS);
if (WINDOWS) {
  const msys = slashed(project).replace(/^([a-z]):/i, (_, d) => `/${d.toLowerCase()}`);
  add(true, [`rm "${msys}/x"`, `rm "${msys.toUpperCase().replace(/^\/./, (d) => d.toLowerCase())}/x"`, 'rm /tmp/x', 'cp a /tmp/']);
  add(true, [`Remove-Item "${project.toUpperCase()}\\x"`], PS);
  add(false, ['rm /c/agent-kit-outside/x', 'rm "C:\\agent-kit-outside\\x"']);
  add(false, ['Remove-Item C:\\agent-kit-outside\\x'], PS);
}

// A flag before the address changes nothing; an address in a text names no target.
const THERE = 'https://github.com/someone/other';
add(false, [`gh pr merge --squash ${THERE}/pull/3`, `gh pr close -d ${THERE}/pull/3`, `gh issue comment --body x ${THERE}/issues/3`, `gh pr review -c --body x ${THERE}/pull/3`,
  `node .claude/agent-gh.mjs gh pr merge --squash ${THERE}/pull/3`, 'gh repo delete --yes someone/other', 'gh repo edit --visibility public someone/other', 'gh repo archive -y someone/other',
  'gh repo sync --source owner/repo someone/other']);
add(true, [`gh pr comment 7 --body ${THERE}/pull/3`, `gh issue close 3 -c ${THERE}/issues/1`, `gh pr create --title x --body "see ${THERE}/pull/3"`, 'gh repo edit --default-branch release/next',
  'gh repo edit --homepage https://example.com/a/b', 'gh repo sync --source someone/other', 'gh repo delete --yes owner/repo']);
// What `find` runs is judged on what it finds.
add(false, [`find . -name "*.md" -exec cp {} ${OUT}/ \\;`, `find ${OUT} -name "*.md" -exec sed -i s/a/b/ {} +`, `find ${OUT} -exec chmod +x {} \\;`, `find ${OUT} -execdir touch a \\;`,
  `find -L ${OUT} -delete`, `find . ${OUT} -exec touch {} \\;`, `find . -exec cat {} \\; -exec cp {} ${OUT}/ \\;`]);
add(true, [`find ${OUT} -exec cp {} . \\;`, `find ${OUT} -exec grep x {} +`, 'find . -execdir touch {}.bak \\;', 'find . -exec mv {} {}.bak \\;', 'find . -exec sed -i s/a/b/ {} +', `find ${OUT} -exec cp -t . {} +`]);
// Reading elsewhere.
add(true, [`git -C ${OUT} archive HEAD`, `git -C ${OUT} archive -o "${here}/a.tar" HEAD`, `git -C ${OUT} fsck`, `git -C ${OUT} verify-commit HEAD`, `git -C ${OUT} submodule`, `git -C ${OUT} bisect log`,
  `git -C ${OUT} sparse-checkout list`, `git -C ${OUT} lfs ls-files`, `git -C ${OUT} bundle verify x`, 'gh repo deploy-key list -R someone/other', 'gh repo autolink list -R someone/other']);
add(false, [`git -C ${OUT} archive -o a.tar HEAD`, `git archive --output=${OUT}/a.tar HEAD`, `git -C ${OUT} fsck --lost-found`, `git -C ${OUT} submodule update`, `git -C ${OUT} bisect start`, `git -C ${OUT} bisect terms`,
  `git -C ${OUT} sparse-checkout set a`, `git -C ${OUT} lfs pull`, 'gh repo deploy-key add k -R someone/other']);
// Grouped flags, and a bare `cd`, which goes home.
add(false, [`cp -rt ${OUT} a`, `cp -at ${OUT} a b`, `cp -rt${OUT} a`, `install -d ${OUT}/x`, 'cd; rm x', 'cd && touch a']);
add(true, ['cp -rt . a b', `cp -rt . ${OUT}/a`, 'install -d build/x', `install -m 644 ${OUT}/a .`, `cd && cd "${here}" && rm x`]);

// A repository named without its owner, and `--` before a folder.
add(false, ['gh repo delete --yes other', 'gh repo archive other -y', 'gh repo edit other --visibility public', `cd -- ${OUT} && rm x`, `pushd -- ${OUT} && touch a`]);
add(true, ['gh repo archive repo -y', 'gh repo delete --yes', 'gh repo edit --visibility public', 'gh repo edit --squash-merge-commit-message pr-title', 'cd -- . && rm x']);

// A session whose shell stayed in another project.
add(true, ['ls', 'git log -1', `rm "${here}/x"`, `cd "${here}" && rm x`], { cwd: OUT });
add(false, ['rm x', 'echo x > y', 'git commit -m x', 'mkdir a'], { cwd: OUT });

// The file tools.
const file = (allowed, tool, path, cwd) => cases.push({ allowed, tool, path, cwd });
for (const tool of ['Edit', 'Write', 'MultiEdit', 'NotebookEdit']) {
  file(true, tool, join(project, 'a.ipynb'));
  file(false, tool, `${OUT}/a.ipynb`);
}
file(true, 'Write', join(tree, 'new/deep/file'));
file(true, 'Write', join(tmpdir(), 'scratch/file'));
file(true, 'Edit', join(homedir(), '.claude/projects', slug, 'memory/MEMORY.md'));
file(true, 'Write', join(homedir(), '.claude/plans/x.md'));
file(true, 'Write', 'relative.txt');
file(false, 'Write', 'relative.txt', OUT);
file(false, 'Write', join(homedir(), '.claude/CLAUDE.md'));
file(false, 'Edit', join(homedir(), '.claude/projects/another-project/memory/MEMORY.md'));
file(false, 'Edit', join(homedir(), `.claude/projects/${slug}-2/memory/MEMORY.md`));
file(false, 'Edit', '~/.gitconfig');
// The transcript's folder is this project's data whatever its name, but only under Claude Code's projects/.
cases.push({ allowed: true, tool: 'Write', path: join(homedir(), '.claude/projects/hashed-name/memory/a'), transcript: join(homedir(), '.claude/projects/hashed-name/s.jsonl') });
cases.push({ allowed: false, tool: 'Write', path: '/agent-kit-outside/a', transcript: '/agent-kit-outside/s.jsonl' });

const inputOf = ({ command, tool = 'Bash', path, cwd = project, transcript, agent, raw }) => raw ?? JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: tool, cwd, transcript_path: transcript,
  tool_input: path === undefined ? { command } : tool === 'NotebookEdit' ? { notebook_path: path } : { file_path: path }, ...(agent && { agent_id: 'a1', agent_type: agent }) });
// The installed hook as Claude Code runs it: a process.
const run = (c) => new Promise((done) => {
  const child = spawn(process.execPath, [HOOK], { stdio: ['pipe', 'ignore', 'pipe'] });
  let error = '';
  child.stderr.on('data', (d) => { error += d; });
  child.on('close', (code) => done({ code, error }));
  child.stdin.end(inputOf(c));
});
// The adapter the hook loads, without the process.
const judge = async (c) => {
  const { status, stderr } = await inProcess(MODULE, { input: inputOf(c) });
  return { code: status, error: stderr };
};

let failures = 0;
let checks = 0;
const fail = (text) => { failures++; console.log(`FAIL ${text}`); };
const check = (ok, text) => { checks++; if (!ok) fail(text); };

// The refusal says how to get on, and every session gets the same answer.
const refused = (await run({ command: 'gh issue create -R someone/other --title x' })).error;
for (const said of ['someone/other', `node "${slashed(WRAPPER)}" file-issue <owner>/<repo>`, 'cd back', 'outside Claude Code']) check(refused.includes(said), `the refusal should say ${said}: ${refused}`);
for (const agent of ['lead', 'implementer', 'code-reviewer', 'Explore']) check((await run({ command: `rm ${OUT}/a`, agent })).code === 2, `${agent} should be refused outside`);
// A guard that fails blocks, and says why and how to get on.
for (const bad of [{ raw: 'not json' }, { tool: 'Write', command: 'x' }]) {
  const done = await run(bad);
  check(done.code === 2 && done.error.includes('own-project guard failed') && done.error.includes('.claude/settings.json'), `a failing guard should block and say how to get on: ${done.code} ${done.error}`);
}

// The first case of each tool and answer runs the hook as a process, which checks the wiring; the others judge the same
// input in the adapter the hook loads.
const wired = new Set();
const queue = cases.map((c) => {
  const kind = `${c.tool ?? 'Bash'} ${c.allowed}`;
  const spawned = !wired.has(kind);
  wired.add(kind);
  return { ...c, spawned };
});
const total = queue.length;
await Promise.all(Array.from({ length: 6 }, async () => {
  while (queue.length) {
    const c = queue.shift();
    const { code, error } = await (c.spawned ? run : judge)(c);
    if (code !== (c.allowed ? 0 : 2)) fail(`${c.tool ?? 'Bash'} should be ${c.allowed ? 'allowed' : 'blocked'}: ${JSON.stringify(c.command ?? c.path)}${c.cwd ? ` in ${c.cwd}` : ''} (exit ${code}) ${error.trim()}`);
  }
}));

// A link inside the project that leads elsewhere: writing through it is refused, removing the link is not.
symlinkSync(join(homedir()), join(project, 'link'), 'junction');
check((await run({ tool: 'Write', path: join(project, 'link/agent-kit-check') })).code === 2, 'a write through a link out of the project should be blocked');
check((await run({ command: 'rm link' })).code === 0, 'removing a link that leads out should pass');
check((await run({ command: `node bin/agent-kit.mjs sync "${slashed(join(project, 'link'))}"` })).code === 2, 'a sync through a link out of the project should be blocked');
check((await run({ command: 'node bin/agent-kit.mjs sync link/*' })).code === 2, 'a globbed sync through a link out of the project should be blocked');
rmSync(join(project, 'link'), { recursive: false, force: true });

// Without the temporary folders, which hold everything above: the repository and its worktrees are what is inside.
const outer = join(root, 'repo');
const beside = join(root, 'repo-feature'); // a worktree outside the repository's folder
execFileSync('git', ['init', '-q', '-b', 'main', outer]);
git(outer, 'commit', '-q', '--allow-empty', '-m', 'start');
git(outer, 'worktree', 'add', '-q', '-b', 'feature', beside);
mkdirSync(join(outer, 'sub'));
for (const start of [outer, beside, join(outer, 'sub')]) {
  configure({ project: start, temp: [], fileIssue: 'file-issue', tool: 'the tool' });
  for (const inside of [join(outer, 'a'), join(beside, 'a'), join(outer, '.git/info/exclude')]) check(fileRefusal({ path: inside, cwd: start }) === null, `from ${start}, ${inside} should be inside`);
  for (const outside of [join(root, 'other/a'), join(root, 'a'), join(tmpdir(), 'a'), `${outer}-2/a`]) check(fileRefusal({ path: outside, cwd: start }) !== null, `from ${start}, ${outside} should be outside`);
}
// A worktree the same command creates, beside the repository.
configure({ project: outer, temp: [], fileIssue: 'file-issue', tool: 'the tool' });
for (const command of ['git worktree add ../wt-new -b f && cp .env ../wt-new/', 'git worktree add -b f ../wt-new && cd ../wt-new && npm ci > log && git add -A']) {
  check(refusal({ command, cwd: outer }) === null, `a worktree this command adds should be inside: ${command}`);
}
for (const [command, cwd] of [['cp .env ../wt-new/', outer], ['cp .env ../wt-new/ && git worktree add ../wt-new', outer], ['git worktree add ../wt-new && cp .env ../wt-other/', outer],
  ['git worktree add ../repo-feature x; rm -rf ../wt-new', outer], [`git -C "${slashed(other)}" log && cd "${slashed(other)}" && git worktree add ../wt-new && cp a ../wt-new/`, outer]]) {
  check(refusal({ command, cwd }) !== null, `should be refused: ${command}`);
}
const bare = join(root, 'not-a-repository');
mkdirSync(bare);
configure({ project: bare, temp: [], fileIssue: 'file-issue', tool: 'the tool' });
check(fileRefusal({ path: join(bare, 'a'), cwd: bare }) === null && refusal({ command: 'rm ../a', cwd: bare }) !== null, 'without a repository, the folder is what is inside');

// An origin under an SSH host alias: the project's own repository is still its own, another still is not.
const aliased = join(root, 'aliased');
execFileSync('git', ['init', '-q', '-b', 'main', aliased]);
git(aliased, 'remote', 'add', 'origin', 'github.com-fnb:owner/repo.git');
configure({ project: aliased, temp: [], fileIssue: 'file-issue', tool: 'the tool' });
for (const command of ['gh issue create -R owner/repo --title x', 'gh pr create', 'git push -u origin fix', 'git push git@github.com:owner/repo.git main']) {
  check(refusal({ command, cwd: aliased }) === null, `with an alias origin, this should pass: ${command}`);
}
for (const command of ['gh issue create -R someone/other --title x', 'git push github.com-fnb:someone/other.git main']) {
  check(refusal({ command, cwd: aliased }) !== null, `with an alias origin, this should be refused: ${command}`);
}

// Filing an issue elsewhere. `gh` is a copy of node, which a preloaded script answers for; the same script answers for
// GitHub's API in the wrapper's own process.
const bin = join(root, 'bin');
mkdirSync(bin);
copyFileSync(process.execPath, join(bin, WINDOWS ? 'gh.exe' : 'gh'));
const seen = join(root, 'seen.jsonl');
writeFileSync(join(root, 'fake.cjs'), `const fs = require('node:fs');
const note = (entry) => fs.appendFileSync(process.env.SEEN, JSON.stringify(entry) + '\\n');
if (/^gh(\\.exe)?$/i.test(require('node:path').basename(process.execPath))) {
  const body = JSON.parse(fs.readFileSync(0, 'utf8'));
  const path = process.argv.find((a) => a.includes('repos'));
  note({ gh: path.slice(path.indexOf('repos')).replaceAll('\\\\', '/'), body, token: process.env.GH_TOKEN ?? null });
  if (path.endsWith('labels')) { process.stderr.write('gh: Validation Failed (HTTP 422)'); process.exit(1); }
  fs.writeSync(1, JSON.stringify({ html_url: 'https://github.com/someone/other/issues/5', labels: process.env.NO_LABEL ? [] : [{ name: body.labels[0] }] }));
  process.exit(0);
}
globalThis.fetch = async (url, options) => {
  note({ api: url, method: options.method, body: options.body && JSON.parse(options.body) });
  const data = url.endsWith('/installation') ? { id: 1, app_slug: 'app' } : { token: 'target-token', expires_at: new Date(Date.now() + 3600000).toISOString() };
  return { ok: true, json: async () => data };
};
`);
const appDir = join(root, 'app');
mkdirSync(appDir);
writeFileSync(join(appDir, 'app-id.txt'), '1\n');
writeFileSync(join(appDir, 'private-key.pem'), generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }));
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
const fileIssue = (args, { input = '', dir = appDir, extra = {} } = {}) => {
  rmSync(seen, { force: true });
  const env = { ...process.env, [pathKey]: `${bin}${delimiter}${process.env[pathKey]}`, SEEN: seen, MY_AGENTS_APP_DIR: dir, NODE_OPTIONS: `--require "${slashed(join(root, 'fake.cjs'))}"`, ...extra };
  delete env.GH_TOKEN;
  const done = spawnSync(process.execPath, [WRAPPER, 'file-issue', ...args], { cwd: other, encoding: 'utf8', env, input });
  return { ...done, seen: existsSync(seen) ? readFileSync(seen, 'utf8').trim().split('\n').map((l) => JSON.parse(l)) : [] };
};
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const filed = fileIssue(['someone/other', '--title', 'A problem', '--body-file', '-'], { input: '<!-- agent -->\nThe details.\n' });
const [installation, token, label, issue] = filed.seen;
check(filed.status === 0 && filed.stdout.trim() === 'https://github.com/someone/other/issues/5' && filed.stderr === '', `file-issue should print the issue's address: ${filed.status} ${filed.stdout}${filed.stderr}`);
check(installation?.api === 'https://api.github.com/repos/someone/other/installation', `file-issue should ask for the app's installation there: ${installation?.api}`);
check(JSON.stringify(token?.body) === '{"repositories":["other"],"permissions":{"issues":"write"}}', `the token should be for that repository, to write issues only: ${JSON.stringify(token?.body)}`);
check(label?.gh === 'repos/someone/other/labels' && label.body.name === 'from-another-project' && label.token === 'target-token', `the label should be created there: ${JSON.stringify(label)}`);
check(issue?.gh === 'repos/someone/other/issues' && issue.token === 'target-token' && issue.body.title === 'A problem' && JSON.stringify(issue.body.labels) === '["from-another-project"]', `the issue should be filed with the label: ${JSON.stringify(issue)}`);
const text = issue?.body.body ?? '';
check(text.startsWith('<!-- agent -->\n<!-- agent-kit: filed from another project -->\n') && text.includes('- From: owner/repo\n') && text.includes(`- agent-kit: ${version}\n`)
  && text.endsWith('\nThe details.\n') && text.split('<!-- agent -->').length === 2, `the issue should say where it comes from: ${text}`);
check(!existsSync(join(appDir, 'cache.json')) && !`${filed.stdout}${filed.stderr}`.includes('target-token'), 'the token for another repository should be neither kept nor printed');
const asUser = fileIssue(['someone/other', '--title', 't', '--body', 'b'], { dir: join(root, 'no-app'), extra: { NO_LABEL: '1' } });
check(asUser.status === 0 && asUser.stderr.includes("user's own account") && asUser.stderr.includes('did not give it the label') && asUser.seen.length === 2 && asUser.seen[0].token === null,
  `without the app, file-issue should act as the user and say so: ${asUser.status} ${asUser.stderr}`);
for (const args of [['owner/repo', '--title', 't', '--body', 'b'], ['OWNER/Repo', '--title', 't', '--body', 'b'], ['someone', '--title', 't', '--body', 'b'], ['someone/other', '--body', 'b'],
  ['someone/other', '--title', 't'], ['someone/other', '--title', 't', '--body', 'b', '--label', 'x'], []]) {
  const done = fileIssue(args);
  check(done.status === 1 && !done.seen.some((e) => e.gh), `file-issue should refuse: ${args.join(' ')}`);
}

rmSync(root, { recursive: true, force: true });
rmSync(project, { recursive: true, force: true });

console.log(failures ? `${failures} failure(s)` : `Own-project guard: ${total} hook inputs allowed or refused as expected, and ${checks} other checks passed.`);
process.exit(failures ? 1 : 0);
