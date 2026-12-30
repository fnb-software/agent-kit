// Feeds sample hook inputs to the installed git guard, in a throwaway repository, and checks what it blocks: most in its
// adapter (hooks.mjs), the rest to .claude/hooks/guard-git.mjs run as a process, for the wiring. Then tries the installed
// .claude/agent-gh.mjs there, without the app's files and with made-up ones.
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fixture } from './fixture.mjs';
import { inProcess } from './hooks.mjs';

const project = fixture();
const HOOK = join(project, '.claude/hooks/guard-git.mjs');
const MODULE = join(project, '.claude/agent-kit/adapters/claude/guard-git.mjs');
const WRAPPER = join(project, '.claude/agent-gh.mjs');
const root = mkdtempSync(join(tmpdir(), 'guard-git-'));
const main = join(root, 'main');
const tree = join(root, 'tree');   // the implementer's worktree, on the lead's branch
const fresh = join(root, 'fresh'); // a worktree as Claude Code creates it, not switched yet
const slashed = (p) => p.replaceAll('\\', '/');
const git = (dir, ...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=check', '-c', 'user.email=check@example.com', '-c', 'commit.gpgsign=false', ...args], { stdio: 'pipe' });

execFileSync('git', ['init', '-q', '-b', 'master', main]);
git(main, 'commit', '-q', '--allow-empty', '-m', 'start');
git(main, 'update-ref', 'refs/remotes/origin/trunk', 'HEAD');
git(main, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk');
git(main, 'branch', '--no-track', 'fix-scrum', 'master');
git(main, 'branch', 'trunk');
git(main, 'worktree', 'add', '-q', tree, 'fix-scrum');
git(main, 'worktree', 'add', '-q', '-b', 'worktree-agent-1', fresh);
writeFileSync(join(tree, 'good.md'), '<!-- agent -->\nReport\n');
writeFileSync(join(tree, 'bad.md'), 'merge\n');

const AS_APP = 'node .claude/agent-gh.mjs';
const COMMENT = "gh pr comment 7 --body-file - <<'REVIEW'\n<!-- agent -->\n## code-reviewer\nRun `git push` then \"gh pr merge\"\nREVIEW";
const REVIEW = `${AS_APP} ${COMMENT}`;
const cases = [];
const add = (allowed, agent, commands, extra = {}) => { for (const command of commands) cases.push({ allowed, agent, command, ...extra }); };
const branchValueReads = ['git branch --format HEAD', 'git branch --format -avv', 'git branch --format -avd', 'git branch --format=-l',
  'git branch --format -avv -l fix-scrum', 'git branch --contains', 'git branch --merged',
  'git branch --format -l --contains HEAD git-branch-avv', 'git branch --format -al --contains HEAD git-branch-avv',
  'git branch --format -l --no-contains HEAD git-branch-avv', 'git branch --format -l --merged HEAD git-branch-avv',
  'git branch --format -l --no-merged HEAD git-branch-avv', 'git branch --format -l --points-at HEAD git-branch-avv'];
const branchValueWrites = ['git branch --format -al new-one', 'git branch --format -l new-one',
  'git branch --format --contains new-one', 'git branch --format --no-contains new-one', 'git branch --format --merged new-one',
  'git branch --format --no-merged new-one', 'git branch --format --points-at new-one', 'git branch --sort -l new-one'];

// Only a sole, local, built-in-tar archive written to stdout is a subagent read. Keep the whole-command boundaries in
// these cases: output options, custom formats, pipelines, redirection and chains stay refused, including through wrappers.
const archiveAllowed = [
  'git archive HEAD', 'git archive --format=tar HEAD', 'git archive --format tar HEAD', 'git archive HEAD -- README.md',
  'git archive --list', 'git archive -l', 'git archive --list --format=tar', `git -C "${slashed(main)}" archive HEAD`, 'git -C -o archive HEAD',
  'git archive HEAD -- -o', 'git archive HEAD -- --output=x', 'git archive HEAD -- --format=zip', 'git archive HEAD -- -l',
  'git archive HEAD -- "$OPTS"', 'git archive HEAD -- $OPTS', 'git archive HEAD -- "*.md"',
  "git archive HEAD '$OPTS'", "git archive HEAD '*.md'", "git archive HEAD '@OPTS'",
  'git archive HEAD "*.md"', 'git archive HEAD ",--output=/tmp/x"', 'git archive HEAD -- ,--output=/tmp/x',
  'git archive --format tar -- -o', 'git archive -l -- -o', "git archive HEAD -- 'a>b'", 'git archive HEAD -- "a;b"',
  'env git archive HEAD', 'env -C . git archive HEAD', 'env -C -o git archive HEAD', 'env -S "git archive HEAD"', "env -S 'git archive HEAD'", 'env --split-string="git archive HEAD"',
  "env -S 'git archive HEAD \"*.md\"'", "env -S 'git archive HEAD -- \"*.md\"'", "env -S 'git archive HEAD -- \"${F}\"'",
  'bash -c "git archive HEAD"', 'sh -c "git archive HEAD"', "bash -c 'git archive HEAD -- \"$OPTS\"'",
  'powershell -Command "git archive HEAD"', 'pwsh -Command "git archive HEAD"', "powershell -Command 'git archive HEAD -- \"$OPTS\"'",
  'timeout 5 git archive HEAD', 'nice -n 5 git archive HEAD', 'command git archive HEAD',
];
const archiveRefused = [
  'git archive', 'git archive --format=tar', 'git archive --format=zip HEAD', 'git archive --format zip HEAD',
  'git archive --format=tar.gz HEAD', 'git archive --format tar.gz HEAD', 'git archive --format=tgz HEAD', 'git archive --format custom HEAD',
  'git archive -o out.tar HEAD', 'git archive -oout.tar HEAD', 'git archive --output out.tar HEAD', 'git archive --output=out.tar HEAD',
  'git archive --remote origin HEAD', 'git archive --remote=origin HEAD', 'git archive --exec cmd HEAD', 'git archive --exec=cmd HEAD',
  'git archive --prefix=x/ HEAD', 'git archive --prefix x/ HEAD', 'git archive --add-file=x HEAD', 'git archive --add-file x HEAD',
  'git archive --worktree-attributes HEAD', 'git archive --unknown HEAD', 'git archive -ll HEAD', 'git archive --list=yes HEAD',
  'git archive HEAD "$OPTS"', 'git archive HEAD $OPTS', 'git archive HEAD @OPTS', 'git archive HEAD "${OPTS[@]}"',
  'git -C "$DIR" archive HEAD',
  'git archive HEAD | tar -x -C extracted', 'git archive HEAD | tar -tf -', 'tar -tf - | git archive HEAD',
  'git archive HEAD > out.tar', 'git archive HEAD >> out.tar', 'git archive HEAD 2> err.txt', 'git archive HEAD 2>&1',
  'git archive HEAD < input.txt', 'git archive HEAD &> out.tar', 'git archive HEAD 2>$null', 'git archive HEAD *>$null',
  'git archive HEAD && git status', 'git archive HEAD || git status', 'git archive HEAD; git status', 'git archive HEAD &',
  'git archive HEAD &&', 'git archive HEAD |', 'git archive HEAD;',
  'git archive --format -o HEAD', 'git archive --format -l HEAD', 'git archive --format --output HEAD', 'git archive --format tar -o HEAD',
  'env git archive HEAD > out.tar', 'env -S "git archive HEAD | tar -tf -"', 'env -Sgit archive HEAD', 'env -S git archive HEAD',
  'env $OPTS git archive HEAD', 'env -C "$DIR" git archive HEAD', 'timeout $OPTS git archive HEAD',
  "env -S 'git archive \\_--output=/tmp/x HEAD'", "env -S 'git archive ${F} HEAD'", 'env -S "git archive ${F} HEAD"',
  "env -S '$COMMAND' HEAD", "env -S 'git' $COMMAND",
  "bash -c 'git archive \"$1\" HEAD'", "bash -c 'git archive \"$0\" HEAD'", "bash -c 'git archive \"$@\" HEAD'",
  "bash -c 'git archive \"$F\" HEAD'", "bash -c 'git archive \"$1\" HEAD' dummy --output=/tmp/x",
  "bash -c \"git archive '$OPTS' HEAD\"", "bash -c \"git archive HEAD -- '$OPTS'\"", "bash -c \"git archive \\\"$OPTS\\\" HEAD\"",
  'bash -c "$SCRIPT"', 'powershell -Command "$SCRIPT"', 'pwsh -Command "$SCRIPT"', "powershell -Command \"git archive '$OPTS' HEAD\"",
  'git $SUBCOMMAND HEAD', 'env "$COMMAND"', 'env $COMMAND HEAD',
  "env -S \"bash\" <<'X'\ngit archive HEAD\nX",
  'bash -c "git archive HEAD | tar -tf -"', 'bash -c "git archive HEAD > out.tar"', 'bash -c "git archive HEAD && git status"',
  'bash -c "git archive HEAD" > out.tar', 'powershell -Command "git archive HEAD | tar -tf -"',
  'powershell -Command "git archive HEAD > out.tar"', 'powershell -Command "git archive HEAD; git status"',
  'powershell -Command "git archive HEAD" > out.tar', 'powershell -EncodedCommand Z2l0IGFyY2hpdmUgSEVBRA==',
  'watch git archive HEAD', 'xargs git archive HEAD', 'sudo -u x git archive HEAD', 'timeout 5 git archive HEAD | tar -tf -',
  '(git archive HEAD)', 'echo "$(git archive HEAD)"',
];
const archivePowerShellRefused = [
  ...['=', '+=', '-=', '*=', '/=', '%='].flatMap((op) => [
    '$out ' + op + ' git archive HEAD', '$out' + op + 'git archive HEAD',
    'if ($true) { ${out} ' + op + ' git archive HEAD }', 'echo hi; ${out} ' + op + ' git archive HEAD',
  ]),
  'echo hi && ${out} -= git archive HEAD', '[string]$out -= git archive HEAD', '[string]${out} /= git archive HEAD', '$out[0] %= git archive HEAD',
  "env -S 'git archive HEAD -- ${F}'", 'git archive HEAD ,--output=/tmp/x', 'git archive HEAD ,-o /tmp/x', 'git archive HEAD ,--output /tmp/x',
  'env git archive HEAD ,--output=/tmp/x', 'powershell -Command "git archive HEAD ,--output=/tmp/x"',
  'Write-Output ok; ${out}=git archive --output=/tmp/x HEAD', '$out. foo = git archive --output=/tmp/x HEAD', '$out . foo = git archive --output=/tmp/x HEAD',
  'return ${out} = git archive --output=/tmp/x HEAD', '$out -= git archive --output=/tmp/x HEAD', '$out /= git archive --output=/tmp/x HEAD', '$out %= git archive --output=/tmp/x HEAD',
  '$out = git archive HEAD', '$out=git archive HEAD', '$out += git archive HEAD', '$out+=git archive HEAD',
  '$out= git archive HEAD', '$out =git archive HEAD', '$out+= git archive HEAD',
  '[string]$out = git archive HEAD', '[string]$out=git archive HEAD', '[string]$out =git archive HEAD', '[string]$out+= git archive HEAD',
  '${out} = git archive HEAD', '${out}=git archive HEAD', '${out} =git archive HEAD', '[string]${out} = git archive HEAD',
  '$out[0] = git archive HEAD', '$out[0]=git archive HEAD', '[string]$out[0] += git archive HEAD',
  '${out}[0] = git archive HEAD', '[string]${out}[0]=git archive HEAD', '$out [0] = git archive HEAD', '${out} [0]=git archive HEAD', '$out .foo = git archive HEAD',
  '$$ = git archive HEAD', '[string] $out = git archive HEAD',
];
for (const agent of ['Explore', 'code-reviewer', 'consistency-reviewer', 'implementer', 'general-purpose']) {
  add(true, agent, archiveAllowed);
  add(false, agent, archiveRefused);
  add(true, agent, archiveAllowed, { tool: 'PowerShell' });
  add(false, agent, archiveRefused, { tool: 'PowerShell' });
  add(false, agent, archivePowerShellRefused, { tool: 'PowerShell' });
}

// A command without git or gh is never judged.
add(true, 'Explore', ['npm run typecheck', 'echo git push', 'grep -rn "git commit" devtools', 'ls # git push']);

// Reading is open to every subagent.
for (const agent of ['Explore', 'code-reviewer', 'implementer']) {
  add(true, agent, ['git status -sb', 'git diff origin/master...fix-scrum | head', 'git log --oneline -5 && git rev-parse HEAD', 'git -C . show HEAD:AGENTS.md',
    'git fetch', 'git fetch origin master', 'git branch -a', 'git branch -vv', 'git branch -avv', 'git branch -al fix-scrum', 'git branch --contains HEAD', 'git remote -v', 'git config --get user.name', 'git worktree list',
    'git stash list', 'git cherry origin/master HEAD', 'git show-branch', 'git notes', 'git notes list', 'git notes show HEAD', 'git notes --ref x show', 'git --version', 'gh pr view 7 --json comments', 'gh pr diff 7', 'gh pr list --label x', 'gh issue view 3', 'gh api repos/{owner}/{repo}/pulls/7',
    'gh api -X GET search/issues -f q=x', 'gh api --paginate "repos/{owner}/{repo}/issues/comments?since=x" --jq ".[] | .body"', 'gh auth status']);
  add(false, agent, ['git push --force origin fix-scrum', 'git push origin master', 'git reset --hard origin/master', 'git rebase master', 'git branch new-one',
    'git branch -D fix-scrum', 'git branch -avd fix-scrum', 'git branch -dD fix-scrum', 'git branch -avf fix-scrum', 'git switch -c new-one', 'git checkout -b new-one', 'git tag v1', 'git stash', 'git stash pop', 'git config user.name x', 'git clean -fd',
    'git fetch origin master:fix-scrum', 'git pull', 'git cherry-pick HEAD', 'git update-ref refs/heads/x HEAD', 'git remote add x y', 'git worktree add ../x',
    'gh pr create --base master', 'gh pr edit 7 --add-label x', 'gh pr merge 7 --squash', 'gh pr close 7', 'gh pr review 7 --approve', 'gh pr checkout 7',
    'gh issue create --title x', 'gh issue comment 3 --body "<!-- agent --> x"', 'gh label create x --force', 'gh api -X DELETE repos/o/r/git/refs/heads/x',
    'gh api repos/o/r/issues -f title=x', 'gh api -XPATCH repos/o/r/pulls/7', 'gh api graphql -f query=x', 'gh repo edit --visibility public']);
  add(true, agent, branchValueReads);
  add(false, agent, branchValueWrites);
  // However the command is dressed up.
  add(false, agent, ['cd . && git rebase x', 'echo ok; gh pr merge 7', 'true || git tag v1', 'ls\ngit tag v1', 'echo "$(git tag v1)"', 'echo `git tag v1`',
    '(git tag v1)', 'bash -c "git tag v1"', 'GIT_DIR=.git git tag v1', 'env git tag v1', '/usr/bin/git tag v1', 'git.exe tag v1', 'timeout 10 git tag v1',
    'if true; then git tag v1; fi', 'git log > out.txt; git tag v1', "bash <<'X'\ngit tag v1\nX", 'eval "gh pr merge 7"', 'cmd //c "git tag v1"',
    'git -c alias.x="!git push" x', 'git status "unclosed']);
  add(false, agent, ['git notes add -m x', 'git notes remove HEAD', 'sudo -u x git tag v1', 'sudo -nu x git tag v1', 'env -C . git tag v1', 'env -u X git tag v1',
    'env -S "git tag v1"', 'timeout -s KILL 10 git tag v1', 'nice -n 5 git tag v1', 'ls | xargs -I {} git tag {}', 'stdbuf -o L git tag v1', 'watch git tag v1',
    'watch -n 5 "git tag v1"', "sudo -u x bash -c 'git tag v1'"]);
  add(false, agent, ['git status; if ($?) { git tag v1 }', '& "C:\\Program Files\\Git\\cmd\\git.exe" tag v1', '$out = gh pr merge 7', 'powershell -Command "git tag v1"'], { tool: 'PowerShell' });
  add(true, agent, ['git branch -avv', 'git branch -al fix-scrum'], { tool: 'PowerShell' });
  add(false, agent, ['git branch -avd fix-scrum', 'git branch -dD fix-scrum', 'git branch -avf fix-scrum'], { tool: 'PowerShell' });
  add(true, agent, branchValueReads, { tool: 'PowerShell' });
  add(false, agent, branchValueWrites, { tool: 'PowerShell' });
}

// A lead-only script writes to GitHub itself: only a dry run is a subagent's.
for (const agent of ['Explore', 'code-reviewer', 'consistency-reviewer', 'implementer']) {
  add(true, agent, ['npm run report:pr -- 13 --dry-run', 'npm run -s report:pr -- --catch-up --dry-run', 'node tools/report/pr-report.mjs 13 --dry-run', 'npm run report', 'npm run check:report',
    'node --check tools/report/pr-report.mjs', 'cat tools/report/pr-report.mjs', 'grep -n report:pr AGENTS.md']);
  add(false, agent, ['npm run report:pr -- 13', 'npm run -s report:pr -- --catch-up', 'npm run report:pr --dry-run -- 13', 'npm --silent run-script report:pr -- 13 --force',
    'node tools/report/pr-report.mjs 13', `cd "${slashed(tree)}" && node ./tools/report/pr-report.mjs 13`, 'npm run report:pr -- 13 --dry-run && npm run report:pr -- 13', 'node --run report:pr -- 13',
    'timeout 60 npm run report:pr -- 13', 'bash -c "npm run report:pr -- 13"']);
}
add(false, 'implementer', ['npm.cmd run report:pr -- 13', 'node tools\\report\\pr-report.mjs 13'], { tool: 'PowerShell' });
add(true, null, ['npm run report:pr -- 13'], { cwd: main });
// The kit's own clean-up deletes branches: a subagent's only as a dry run, whatever the project lists.
for (const agent of ['Explore', 'code-reviewer', 'consistency-reviewer', 'implementer']) {
  add(true, agent, ['node .claude/agent-cleanup.mjs --dry-run', 'cat .claude/agent-cleanup.mjs', 'node --check core/agent-cleanup.mjs']);
  add(false, agent, ['node .claude/agent-cleanup.mjs', `node "${slashed(join(project, '.claude/agent-cleanup.mjs'))}"`, './.claude/agent-cleanup.mjs', 'node core/agent-cleanup.mjs',
    'timeout 60 node .claude/agent-cleanup.mjs', 'bash -c "node .claude/agent-cleanup.mjs"', 'node .claude/agent-cleanup.mjs && echo --dry-run', 'node .claude/agent-cleanup.mjs "unclosed']);
}
add(false, 'implementer', ['node .claude\\agent-cleanup.mjs'], { tool: 'PowerShell' });
add(true, null, ['node .claude/agent-cleanup.mjs'], { cwd: main });

// Explore and unknown agents write nothing; neither do reviewers, comments apart.
add(false, 'Explore', [REVIEW, 'git add -A', 'git commit -m x', 'git push -u origin fix-scrum']);
add(false, 'general-purpose', [REVIEW, 'git commit -m x']);
for (const agent of ['code-reviewer', 'consistency-reviewer', 'implementer']) {
  add(true, agent, [REVIEW, `${AS_APP} gh pr comment 7 --body "<!-- agent -->\nfine"`, `${AS_APP} gh pr comment 7 --body-file good.md`, `cd "${slashed(tree)}" && node "${slashed(WRAPPER)}" ${COMMENT}`]);
  add(false, agent, [`${AS_APP} gh pr comment 7 --body merge`, `${AS_APP} gh pr comment 7 --body-file - <<'X'\nmerge\nX`, `${AS_APP} gh pr comment 7 --body-file bad.md`, `${AS_APP} gh pr comment 7 --body-file none.md`,
    `echo merge | ${AS_APP} gh pr comment 7 --body-file -`, `${AS_APP} gh pr comment 7 --edit-last --body "<!-- agent -->"`, `${AS_APP} gh pr comment 7 -R o/r --body "<!-- agent -->"`, `${AS_APP} gh pr comment 7`, `${REVIEW}\ngh pr merge 7`]);
}
add(true, 'code-reviewer', [`${AS_APP} gh pr comment 7 --body @'\n<!-- agent -->\ngit push\n'@`], { tool: 'PowerShell' });
add(false, 'code-reviewer', ['git add -A', 'git commit -m x', 'git switch fix-scrum', 'git merge origin/master']);

// The same commands as the app: what the implementer is refused stays refused behind the wrapper.
const app = (command) => command.replace(/\bgit(?=(?: -C "[^"]*"| --git-dir=\S+)? (commit|merge|push)\b)/g, `${AS_APP} git`);
const implementer = (allowed, commands, extra) => add(allowed, 'implementer', commands.map(app), extra);

// The implementer commits and pushes on the lead's branch, in its worktree, and merges the base into it.
implementer(true, ['git add -A', 'git rm good.md', 'git mv a b', 'git restore --staged .', 'git checkout -- good.md', 'git checkout --theirs -- good.md',
  'git commit -m "Fix the scrum"', "git commit -F - <<'M'\nFix\n\ngit push --force\nM", 'git add -A && git commit -m x && git push -u origin fix-scrum',
  'git push origin fix-scrum', 'git push origin HEAD', 'git push -u origin HEAD:refs/heads/fix-scrum', 'git fetch && git merge origin/master', 'git merge --no-edit origin/trunk',
  'git merge --abort']);
implementer(false, ['git push', 'git push origin other', 'git push origin fix-scrum:master', 'git push origin +fix-scrum', 'git push -f origin fix-scrum',
  'git push --delete origin fix-scrum', 'git push --tags origin fix-scrum', 'git push upstream fix-scrum', 'git commit --amend -m x', 'git merge origin/other', 'git merge',
  'git switch master', 'git switch trunk', 'git checkout master', 'git checkout origin/master', 'git switch --detach fix-scrum', 'git switch unknown', 'git checkout -f fix-scrum',
  `git -C "${slashed(main)}" commit -m x`, `cd "${slashed(main)}" && git add -A`, 'cd "$ELSEWHERE" && git commit -m x', 'git --git-dir=../main/.git commit -m x']);
// A variable or a wrapper that points git at another tree.
const elsewhere = slashed(join(main, '.git'));
implementer(false, [`GIT_DIR="${elsewhere}" git commit -m x`, `GIT_WORK_TREE="${slashed(main)}" git add -A`, `GIT_COMMON_DIR="${elsewhere}" git commit -m x`,
  `GIT_INDEX_FILE="${elsewhere}/index" git add -A`, `export GIT_DIR="${elsewhere}"; git commit -m x`, `env GIT_DIR="${elsewhere}" git commit -m x`,
  `GIT_DIR="${elsewhere}"; export GIT_DIR && git commit -m x`, `export GIT_DIR="${elsewhere}"; bash -c "git commit -m x"`, `env -C "${slashed(main)}" git add -A`,
  `sudo -D "${slashed(main)}" git add -A`]);
implementer(false, [`$env:GIT_DIR='${elsewhere}'; git commit -m x`, `$env:GIT_WORK_TREE = '${slashed(main)}'; git add -A`, `Set-Item env:GIT_DIR '${elsewhere}'; git commit -m x`], { tool: 'PowerShell' });
implementer(true, ['GIT_EDITOR=true git merge origin/master', 'timeout -s KILL 60 git push origin fix-scrum', 'ls | xargs -I {} git add {}', `GIT_DIR="${elsewhere}" git log -1`]);
implementer(true, ['git switch fix-scrum', 'git checkout fix-scrum'], { cwd: fresh });
implementer(false, ['git commit -m x', 'git push -u origin worktree-agent-1', 'git merge origin/master', 'git switch master && git commit -m x'], { cwd: fresh });
implementer(false, ['git add -A', 'git commit -m x', 'git push origin master', 'git switch fix-scrum'], { cwd: main });

// A commit, merge, push or comment without the wrapper would be the user's.
add(false, 'implementer', ['git commit -m x', "git commit -F - <<'M'\nFix\nM", 'git merge origin/master', 'git merge --abort', 'git push -u origin fix-scrum', 'git -C . commit -m x',
  `git add -A && ${AS_APP} git commit -m x && git push -u origin fix-scrum`, `${AS_APP} git commit -m x && git commit -m y`, 'bash -c "git commit -m x"', 'timeout 60 git push origin fix-scrum']);
add(false, 'implementer', ['git commit -m x', '& git push -u origin fix-scrum'], { tool: 'PowerShell' });
add(false, 'implementer', [`cd "${slashed(tree)}" && git commit -m x`]);
for (const agent of ['code-reviewer', 'consistency-reviewer', 'implementer']) {
  add(false, agent, [COMMENT, 'gh pr comment 7 --body "<!-- agent -->\nfine"', 'gh pr comment 7 --body-file good.md', `${AS_APP} gh pr view 7 && ${COMMENT}`]);
}

// The same judgement through the wrapper that acts as the GitHub App, however it is called.
for (const agent of ['code-reviewer', 'consistency-reviewer', 'implementer']) {
  add(true, agent, [REVIEW, `${AS_APP} gh pr view 7`, `${AS_APP} whoami`, `cd "${slashed(tree)}" && node "${slashed(WRAPPER)}" gh pr comment 7 --body-file good.md`]);
  add(false, agent, [`${AS_APP} gh pr comment 7 --body merge`, `${AS_APP} gh pr comment 7 --body-file bad.md`, `${AS_APP} gh pr merge 7 --squash`, `${AS_APP} gh pr create --base master`,
    `${AS_APP} gh pr edit 7 --add-label x`, `${AS_APP} gh label create x`, `${AS_APP} gh api -X DELETE repos/o/r/git/refs/heads/x`, `${AS_APP} git push origin master`,
    `${AS_APP} git push -f origin fix-scrum`, `${AS_APP} git reset --hard`, `${AS_APP} "$PROGRAM" pr merge 7`, `${AS_APP} bash -c "gh pr merge 7"`, `${REVIEW}\n${AS_APP} gh pr merge 7`,
    `node --no-warnings ./.claude/agent-gh.mjs gh pr merge 7`, `.claude/agent-gh.mjs gh pr merge 7`, `env node .claude/agent-gh.mjs gh pr merge 7`, `bash -c "${AS_APP} gh pr merge 7"`]);
}
add(true, 'implementer', [`${AS_APP} git commit -m x`, `${AS_APP} git merge origin/master`, `git add -A && ${AS_APP} git commit -m x && ${AS_APP} git push -u origin fix-scrum`]);
add(false, 'implementer', [`${AS_APP} git commit --amend -m x`, `${AS_APP} git -C "${slashed(main)}" commit -m x`, `cd "${slashed(main)}" && node "${slashed(WRAPPER)}" git commit -m x`]);
add(false, 'code-reviewer', [`${AS_APP} git commit -m x`, `${AS_APP} git push -u origin fix-scrum`]);
add(false, 'Explore', [REVIEW]);

// Filing an issue in another project is a write: the lead's or the main session's.
const FILE_ISSUE = `${AS_APP} file-issue someone/other --title x --body-file -`;
for (const agent of ['Explore', 'code-reviewer', 'consistency-reviewer', 'implementer']) add(false, agent, [FILE_ISSUE]);
add(true, null, [FILE_ISSUE], { cwd: main });
add(true, null, [FILE_ISSUE], { cwd: main, agentType: 'lead' });

// The main session, `claude --agent lead` (which gives it an agent_type but no agent_id) included: whatever it writes, as long as
// a commit, merge, push or gh write goes through the wrapper. Nothing else is restricted.
for (const agent of [null, 'lead']) {
  const main_ = (allowed, commands, extra) => add(allowed, null, commands, { cwd: main, agentType: agent, ...extra });
  main_(true, ['git fetch', 'git pull --ff-only', 'git branch --no-track short origin/master', 'git branch -D fix-scrum', 'git worktree remove ../x', 'git reset --hard origin/master',
    'git merge-base --is-ancestor origin/master origin/fix-scrum', 'tree=$(git merge-tree --write-tree HEAD^1 HEAD^2) && echo "$tree"', 'git log --oneline --merges', 'git stash push -u -m x',
    'npm run report:pr -- 13', 'npm run report:pr -- --catch-up', 'node tools/report/pr-report.mjs 13', 'npm run check:all',
    "gh api 'repos/{owner}/{repo}/issues/comments?sort=created&direction=desc&per_page=1' --jq '.[0].created_at'", 'gh api user --jq .login', 'gh pr view 7 --json comments',
    "gh issue list --limit 100 --json number --jq '.[] | {number}'", 'gh pr checkout 7', 'gh run download 1', 'gh repo clone o/r', 'gh auth status', 'gh auth login', 'gh config set editor vim',
    'gh pr merge --help', 'echo git push', 'grep -rn "gh pr merge" .claude', 'git log --grep "unclosed']);
  main_(true, [`${AS_APP} git commit -m x`, `${AS_APP} git merge --ff-only origin/master`, `${AS_APP} git -C "${slashed(tree)}" push -u origin fix-scrum`, `${AS_APP} git push origin --delete fix-scrum`,
    `${AS_APP} gh pr create --base master --head fix-scrum --title x --body-file - <<'PR'\n<!-- agent -->\ngit push\nPR`, `${AS_APP} gh pr edit 7 --add-label x`, `${AS_APP} gh pr comment 7 --body x`,
    `${AS_APP} gh pr merge 7 --squash --match-head-commit abc && git pull --ff-only`, `${AS_APP} gh issue create --title x`, `${AS_APP} gh issue close 3 --comment $'<!-- agent -->\\nSuperseded.'`,
    `${AS_APP} gh label create x --force`, `${AS_APP} gh api -X DELETE repos/o/r/git/refs/heads/x`, `${AS_APP} whoami`, `node "${slashed(WRAPPER)}" gh pr merge 7`]);
  // The main session keeps its existing archive behaviour, including output and pipelines.
  main_(true, ['git archive HEAD', 'git archive --format=zip HEAD', 'git archive HEAD | tar -tf -', 'git archive HEAD > out.tar', 'git archive HEAD && git status',
    'git archive HEAD "$OPTS"', 'git archive HEAD $OPTS', "env -S 'git archive ${F} HEAD'", "bash -c 'git archive \"$1\" HEAD' dummy --output=/tmp/x"]);
  main_(true, ['git archive HEAD', 'git archive HEAD | tar -tf -', 'git archive HEAD > out.tar', 'git archive HEAD; git status',
    'git archive HEAD "$OPTS"', '$out= git archive HEAD', '[string]$out = git archive HEAD', '${out}[0]=git archive HEAD'], { tool: 'PowerShell' });
  main_(false, ['git commit -m x', 'git commit -am x', "git commit -F - <<'M'\nFix\nM", 'git merge origin/master', 'git push', 'git push --force origin master', `git -C "${slashed(tree)}" push origin fix-scrum`,
    'git -c user.name=x commit -m x', `cd "${slashed(tree)}" && git commit -m x`, 'git add -A && git commit -m x', 'bash -c "git push origin fix-scrum"', 'timeout 60 git push', 'git commit -m "unclosed',
    'gh pr create --base master', 'gh pr edit 7 --add-label x', 'gh pr comment 7 --body "<!-- agent --> x"', 'gh pr merge 7 --squash', 'gh -R o/r pr close 7', 'gh pr review 7 --approve', 'gh pr ready 7',
    'gh issue create --title x', 'gh issue edit 3 --add-label x', 'gh issue comment 3 --body x', 'gh issue close 3', 'gh label create x --force', 'gh repo edit --visibility public', 'gh run rerun 1',
    'gh workflow run x', 'gh release create v1', 'gh api -X DELETE repos/o/r/git/refs/heads/x', 'gh api repos/o/r/issues -f title=x', 'echo "$(gh pr merge 7)"',
    `${AS_APP} gh pr view 7 && gh pr merge 7`, `${AS_APP} git commit -m x && git push`]);
  main_(false, ['git commit -m x', '& git push origin fix-scrum', 'gh pr merge 7', 'powershell -Command "git push"'], { tool: 'PowerShell' });
  main_(true, [`${AS_APP} git commit -m @'\nFix\n'@`, 'git fetch; if ($?) { git pull --ff-only }'], { tool: 'PowerShell' });
}

// `$'...'`, where `\'` does not close the string: read as bash reads it, for the main session and subagents alike.
const CLOSE = "gh issue close 3 --comment $'<!-- agent -->\\nIt\\'s done.'";
const JQ = "gh pr view 7 --json body --jq $'.body | split(\"\\'\")'";
add(true, null, [`${AS_APP} ${CLOSE}`, JQ, "echo $'it\\'s' && git status", "echo \\$'a\\' ; git status", "echo $$'a\\' ; git status"], { cwd: main });
add(false, null, [CLOSE, "echo $'it\\'s' && git push", "echo $'a\\\\' ; git push", "echo \\$'a\\' ; git push ; echo '", "echo $$'a\\' ; git push ; echo '",
  "bash -c $'git push \\'origin\\''", "$'git' push", "git commit -m $'unclosed\\'"], { cwd: main });
for (const agent of ['code-reviewer', 'implementer']) {
  add(true, agent, [JQ, `${AS_APP} gh pr comment 7 --body $'<!-- agent -->\\nIt\\'s fine.'`]);
  add(false, agent, [CLOSE, `${AS_APP} ${CLOSE}`, `${AS_APP} gh pr comment 7 --body $'merge\\n<!-- agent -->'`, "echo $'\\'' ; git tag v1 #'", "bash -c $'git tag \\'v1\\''", "$'git' tag v1"]);
}

const inputOf = ({ agent, agentType, command, tool = 'Bash', cwd = tree }) => {
  const input = { hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, cwd };
  return typeof command === 'string' ? JSON.stringify(agent ? { ...input, agent_id: 'a1', agent_type: agent } : { ...input, agent_type: agentType ?? undefined }) : 'not json';
};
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
const fail = (text) => { failures++; console.log(`FAIL ${text}`); };
// A blocked main session has to learn from the refusal how to run its command.
const refusal = (await run({ command: 'gh pr merge 7', cwd: main })).error;
for (const said of [`${AS_APP} gh pr merge`, `node "${slashed(WRAPPER)}"`, 'gh pr close 7 -R owner/repo', 'outside Claude Code']) {
  if (!refusal.includes(said)) fail(`the main session's refusal should say ${said}: ${refusal}`);
}
const filing = (await run({ agent: 'implementer', command: `${AS_APP} file-issue someone/other --title x --body b` })).error;
if (!filing.includes("is the lead's")) fail(`a subagent's file-issue should be told whose it is: ${filing}`);
const unread = (await run({ command: 'gh pr comment 7 --body "unclosed', cwd: main })).error;
if (!unread.includes('quoted heredoc')) fail(`an unreadable command's refusal should say how to pass the text: ${unread}`);
// The first case of each caller, tool and answer runs the hook as a process, which checks the wiring; the others judge the
// same input in the adapter the hook loads.
const wired = new Set();
const table = [...cases, { allowed: false, agent: null, command: null }].map((c) => {
  const kind = `${c.agent} ${c.agentType} ${c.tool ?? 'Bash'} ${c.allowed}`;
  const spawned = c.command === null || !wired.has(kind);
  wired.add(kind);
  return { ...c, spawned };
});
const total = table.length;
// Judged while the wrapper is tried below, in a repository of its own: every git command reads .git/config, which that
// rewrites.
const judged = Promise.all(Array.from({ length: 6 }, async () => {
  while (table.length) {
    const c = table.shift();
    const { code, error } = await (c.spawned ? run : judge)(c);
    if (code !== (c.allowed ? 0 : 2)) fail(`${c.agent ?? 'main session'} should be ${c.allowed ? 'allowed' : 'blocked'}: ${JSON.stringify(c.command)} (exit ${code}) ${error.trim()}`);
  }
}));

// Real shells prove that these are not merely theoretical option strings. Each probe writes only into the throwaway
// repository; the installed guard must refuse the same command before an agent runs it.
const realShell = process.platform === 'win32'
  ? join(dirname(execFileSync('git', ['--exec-path']).toString().trim()), '../../bin/bash.exe')
  : '/bin/sh';
const nestedShell = process.platform === 'win32' ? 'bash' : 'sh';
if (!existsSync(realShell)) console.log('(shell not found: real archive argv checks were skipped)');
else {
  const archiveArgv = async (label, command, output, env = {}) => {
    const file = join(main, output);
    rmSync(file, { force: true });
    try {
      const done = spawnSync(realShell, ['-c', command], { cwd: main, env: { ...process.env, ...env }, encoding: 'utf8' });
      if (done.status !== 0 || !existsSync(file)) {
        fail(`real ${label} probe should produce ${output}: status ${done.status} ${done.error?.message ?? ''} ${done.stderr ?? ''}`);
      }
      const result = await judge({ agent: 'Explore', command, cwd: main });
      if (result.code !== 2) fail(`the installed guard should refuse real ${label} argv: ${command} (${result.code} ${result.error})`);
    } finally { rmSync(file, { force: true }); }
  };
  const envVersion = spawnSync(realShell, ['-c', 'env --version'], { cwd: main, encoding: 'utf8' });
  const gnuEnv = (envVersion.stdout ?? '').includes('GNU');
  if (!gnuEnv) console.log('(GNU env not found: env -S argv checks were skipped)');
  const backslash = String.fromCharCode(92);
  const probes = [
    ...(gnuEnv ? [
      ['env -S single-quoted expansion', "env -S 'git archive ${F} HEAD'", 'archive-env-expansion.tar', { F: '--output=archive-env-expansion.tar' }],
      ['env -S double-quoted expansion', 'env -S "git archive ${F} HEAD"', 'archive-env-double.tar', { F: '--output=archive-env-double.tar' }],
      ['env -S escape', `env -S 'git archive ${backslash}_--output=archive-env-escape.tar HEAD'`, 'archive-env-escape.tar'],
    ] : []),
    ['nested $1', `${nestedShell} -c 'git archive "$1" HEAD' dummy --output=archive-nested-1.tar`, 'archive-nested-1.tar'],
    ['nested $0', `${nestedShell} -c 'git archive "$0" HEAD' --output=archive-nested-0.tar`, 'archive-nested-0.tar'],
    ['nested $@', `${nestedShell} -c 'git archive "$@" HEAD' HEAD --output=archive-nested-at.tar`, 'archive-nested-at.tar'],
    ['nested $F', `${nestedShell} -c 'git archive "$F" HEAD'`, 'archive-nested-f.tar', { F: '--output=archive-nested-f.tar' }],
    ['nested outer expansion', `${nestedShell} -c "git archive '$OPTS' HEAD"`, 'archive-nested-outer.tar', { OPTS: '--output=archive-nested-outer.tar' }],
  ];
  for (const [label, command, output, env] of probes) await archiveArgv(label, command, output, env);

  const globRepo = join(root, 'archive-glob-repo');
  execFileSync('git', ['init', '-q', '-b', 'master', globRepo]);
  writeFileSync(join(globRepo, 'README.md'), 'glob\n');
  git(globRepo, 'add', 'README.md');
  git(globRepo, 'commit', '-q', '-m', 'glob');
  const archiveStdout = async (label, command, { env = {}, ps = false } = {}) => {
    const done = ps
      ? spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command],
        { cwd: globRepo, env: { ...process.env, ...env }, encoding: 'utf8' })
      : spawnSync(realShell, ['-c', command], { cwd: globRepo, env: { ...process.env, ...env }, encoding: 'utf8' });
    if (done.status !== 0 || !done.stdout?.length) {
      fail(`real ${label} should produce tar stdout: status ${done.status} ${done.error?.message ?? ''} ${done.stderr ?? ''}`);
    }
    const result = await judge({ agent: 'Explore', command, cwd: globRepo, tool: ps ? 'PowerShell' : 'Bash' });
    if (result.code !== 0) fail(`the installed guard should allow real ${label}: ${command} (${result.code} ${result.error})`);
  };
  await archiveStdout('double-quoted glob', 'git archive HEAD "*.md"');
  if (process.platform === 'win32') await archiveStdout('PowerShell double-quoted glob', 'git archive HEAD "*.md"', { ps: true });
  if (gnuEnv) {
    await archiveStdout('env -S post-- glob', "env -S 'git archive HEAD -- \"*.md\"'");
    await archiveStdout('env -S post-- expansion', "env -S 'git archive HEAD -- \"${F}\"'", { env: { F: '*.md' } });
  }
}

// PowerShell captures these archive outputs instead of writing them to stdout. Use one real process for the assignment
// variants; the installed-guard matrix above checks each command individually.
if (process.platform === 'win32') {
  const assignments = [
    '$out= git archive HEAD', '$out2 =git archive HEAD', '$out3+= git archive HEAD',
    '[string]$out4 = git archive HEAD', '[string]$out5=git archive HEAD', '[string]$out6 =git archive HEAD', '[string]$out7+= git archive HEAD',
    '${out8} = git archive HEAD', '${out9}=git archive HEAD', '${out10} =git archive HEAD', '[string]${out11} = git archive HEAD',
    '$out12 = @(0); $out12[0] = git archive HEAD', '$out13 = @(0); $out13[0]=git archive HEAD',
    '${out14} = @(0); ${out14}[0] = git archive HEAD',
    "[string[]]$out15 = @(''); [string]$out15[0] += git archive HEAD",
    "[string[]]${out16} = @(''); [string]${out16}[0]=git archive HEAD",
  ];
  const done = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference = 'Stop'; ${assignments.join('; ')}`],
    { cwd: main, encoding: 'utf8' });
  if (done.status !== 0 || done.stdout) fail(`real PowerShell assignments should capture archive output: status ${done.status} ${done.error?.message ?? ''} ${done.stderr ?? ''}`);

  for (const [command, output] of [
    ['git archive HEAD ,--output=archive-comma-long.tar', 'archive-comma-long.tar'],
    ['git archive HEAD ,-o archive-comma-short.tar', 'archive-comma-short.tar'],
  ]) {
    const file = join(main, output);
    rmSync(file, { force: true });
    try {
      const native = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], { cwd: main, encoding: 'utf8' });
      if (native.status !== 0 || !existsSync(file)) {
        fail(`real PowerShell comma argv should write ${output}: status ${native.status} ${native.error?.message ?? ''} ${native.stderr ?? ''}`);
      }
      const result = await judge({ agent: 'Explore', command, cwd: main, tool: 'PowerShell' });
      if (result.code !== 2) fail(`the installed guard should refuse real PowerShell comma argv: ${command} (${result.code} ${result.error})`);
    } finally { rmSync(file, { force: true }); }
  }

  const inertParts = [
    'function git { Write-Output 1 }',
    '$minus = 1; $minus -= git archive --output=/tmp/x HEAD',
    '$divide = 1; $divide /= git archive --output=/tmp/x HEAD',
    '$mod = 1; $mod %= git archive --output=/tmp/x HEAD',
    '$multiply = 1; $multiply *= git archive --output=/tmp/x HEAD',
    '$plus = 1; $plus += git archive --output=/tmp/x HEAD',
    '$member = [pscustomobject]@{foo=1}; $member. foo = git archive --output=/tmp/x HEAD',
    '${braced} = 1; ${braced} -= git archive --output=/tmp/x HEAD',
    'Write-Output ok; ${chained} = git archive --output=/tmp/x HEAD',
    '${grouped} = 1; if ($true) { ${grouped} /= git archive --output=/tmp/x HEAD }',
    'function test-return { return ${returned} = git archive --output=/tmp/x HEAD }; test-return',
    'Write-Output done',
  ];
  const inertDone = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', inertParts.join('; ')],
    { cwd: main, encoding: 'utf8' });
  if (inertDone.status !== 0 || !inertDone.stdout.includes('done')) {
    fail(`real PowerShell capture-assignment probes should run: status ${inertDone.status} ${inertDone.error?.message ?? ''} ${inertDone.stderr ?? ''}`);
  }
}

// The wrapper itself: what it refuses, the user's account without the app's files, the bot's name with them.
const own = join(root, 'wrapper-main');
const ownTree = join(root, 'wrapper-tree');
execFileSync('git', ['init', '-q', '-b', 'master', own]);
git(own, 'commit', '-q', '--allow-empty', '-m', 'start');
git(own, 'worktree', 'add', '-q', '-b', 'fix-scrum', ownTree);
git(own, 'remote', 'add', 'origin', 'https://github.com/owner/repo.git');
git(own, 'config', 'user.name', 'the-user');
git(own, 'config', 'user.email', 'user@example.com');
git(own, 'config', 'commit.gpgsign', 'false');
const wrap = (appDir, extra, ...args) => new Promise((done) => {
  const child = spawn(process.execPath, [WRAPPER, ...args], { cwd: ownTree, env: { ...process.env, ...extra, MY_AGENTS_APP_DIR: appDir } });
  const out = { stdout: '', stderr: '' };
  child.stdin.end(); // nothing to read: a command that asks fails instead of waiting
  for (const stream of ['stdout', 'stderr']) child[stream].setEncoding('utf8').on('data', (d) => { out[stream] += d; });
  child.on('close', (status) => done({ status, ...out }));
});
const none = join(root, 'no-app');
await Promise.all([['gh', 'auth', 'token'], ['gh', 'auth', 'status', '--show-token'], ['gh', 'alias', 'list'], ['gh', 'extension', 'list'], ['git', 'config', '--list'],
  ['git', '-c', 'alias.x=!env', 'x'], ['git', 'credential', 'fill'], ['env'], ['token'], []].map(async (args) => {
  if ((await wrap(none, {}, ...args)).status !== 1) fail(`the wrapper should refuse: ${args.join(' ')}`);
}));
const author = () => execFileSync('git', ['-C', ownTree, 'log', '-1', '--format=%an <%ae>|%cn <%ce>'], { encoding: 'utf8' }).trim();
const user = await wrap(none, {}, 'git', 'commit', '-q', '--allow-empty', '-m', 'as the user');
if (user.status !== 0 || author() !== 'the-user <user@example.com>|the-user <user@example.com>' || !user.stderr.includes("user's own account")) {
  fail(`without the app's files the wrapper should commit as the user and say so (${author()}) ${user.stderr}`);
}
// A cached token stands for one GitHub gave, so nothing here reaches the network.
const fake = join(root, 'app');
mkdirSync(fake);
writeFileSync(join(fake, 'app-id.txt'), '1\n');
writeFileSync(join(fake, 'private-key.pem'), 'not a key');
writeFileSync(join(fake, 'cache.json'), JSON.stringify({ appId: '1', repo: 'owner/repo', token: 'fake-token', expires: new Date(Date.now() + 3600_000).toISOString(), name: 'app[bot]', email: '2+app[bot]@users.noreply.github.com' }));
const bot = await wrap(fake, {}, 'git', 'commit', '-q', '--allow-empty', '-m', 'as the app');
const signed = 'app[bot] <2+app[bot]@users.noreply.github.com>';
if (bot.status !== 0 || author() !== `${signed}|${signed}`) fail(`with the app's files the wrapper should commit as its bot (${author()}) ${bot.stderr}`);
if (`${bot.stdout}${bot.stderr}${(await wrap(fake, {}, 'whoami')).stdout}`.includes('fake-token')) fail('the wrapper printed the token');

// The two paths that carry the token, tried with stand-ins that only record whether they got it. No network.
const bin = join(root, 'bin');
mkdirSync(bin);
const seen = join(root, 'seen.json');
// `gh` is a copy of node, which the preloaded script answers for; the wrapper's own node is left alone.
copyFileSync(process.execPath, join(bin, process.platform === 'win32' ? 'gh.exe' : 'gh'));
writeFileSync(join(root, 'fake-gh.cjs'), `if (/^gh(\\.exe)?$/i.test(require('node:path').basename(process.execPath))) {
  require('node:fs').writeFileSync(process.env.SEEN, JSON.stringify({ token: process.env.GH_TOKEN === 'fake-token', other: 'GITHUB_TOKEN' in process.env }));
  process.exit(0);
}
// In the wrapper's own process, ssh -G is answered here: no check reads this machine's SSH config.
const childProcess = require('node:child_process');
const real = childProcess.spawnSync;
const ALIASES = { 'github.com-fnb': 'github.com', 'gh-443': 'ssh.github.com', work: 'git.example.com', lookalike: 'github.com.example.net',
  // Never to be asked: answering GitHub makes the check of the name the only thing that refuses it.
  '-oProxyCommand=x': 'github.com' };
childProcess.spawnSync = (program, args, options) => {
  if (program !== 'ssh') return real(program, args, options);
  if (process.env.NO_SSH) return { error: new Error('spawn ssh ENOENT'), status: null, stdout: null };
  const host = args.at(-1).split('@').at(-1);
  return { status: 0, stdout: 'user git\\r\\nhostname ' + (ALIASES[host] || host) + '\\r\\nport 22\\r\\n' };
};
require('node:module').syncBuiltinESMExports();`);
// `git push probe::x` runs git-remote-probe with the push's environment: it asks git for credentials as a push over HTTPS would.
const ask = (host) => `printf 'protocol=https\\nhost=${host}\\n\\n' | git credential fill 2>/dev/null | grep -qx 'password=fake-token'`;
writeFileSync(join(bin, 'git-remote-probe'), `#!/bin/sh
{ ${ask('github.com')} && echo token || echo none
  ${ask('example.com')} && echo token || echo none
  git remote get-url --push origin; } > "$SEEN"
exit 1
`);
chmodSync(join(bin, 'git-remote-probe'), 0o755);
writeFileSync(join(root, 'gitconfig'), '[credential]\n\thelper = "!f() { echo username=the-user; echo password=users-own; }; f"\n');
const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
let probeEnv = {};
const probe = async (...args) => {
  rmSync(seen, { force: true });
  const done = await wrap(fake, {
    [pathKey]: `${bin}${delimiter}${process.env[pathKey]}`, SEEN: slashed(seen), GH_TOKEN: 'someone-elses', GITHUB_TOKEN: 'someone-elses',
    NODE_OPTIONS: `--require "${slashed(join(root, 'fake-gh.cjs'))}"`, GIT_CONFIG_GLOBAL: join(root, 'gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_COUNT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', ...probeEnv,
  }, ...args);
  if (`${done.stdout}${done.stderr}`.includes('fake-token')) fail(`the wrapper printed the token: ${args.join(' ')}`);
  return { ...done, seen: existsSync(seen) ? readFileSync(seen, 'utf8') : '' };
};
const gh = await probe('gh', 'pr', 'view', '7');
if (gh.status !== 0 || gh.seen !== '{"token":true,"other":false}') fail(`gh should get the app's token as GH_TOKEN and no GITHUB_TOKEN (${gh.seen}) ${gh.stderr}`);
// Plain addresses, then SSH aliases of github.com.
for (const origin of ['https://github.com/owner/repo.git', 'git@github.com:owner/repo.git', 'ssh://git@github.com/owner/repo.git',
  'github.com:owner/repo.git', 'ssh://git@ssh.github.com:443/owner/repo.git', 'github.com-fnb:owner/repo.git', 'git@github.com-fnb:owner/repo.git',
  'ssh://git@github.com-fnb/owner/repo.git', 'ssh://gh-443:443/owner/repo.git']) {
  git(own, 'remote', 'set-url', 'origin', origin);
  const push = await probe('git', 'push', 'probe::x', 'HEAD');
  if (push.seen !== 'token\nnone\nhttps://github.com/owner/repo.git\n' || push.stderr.includes('agent-gh:')) {
    fail(`with origin ${origin}, a push should have the token for github.com alone, over HTTPS (${JSON.stringify(push.seen)}) ${push.stderr}`);
  }
}
// A push address of its own, under an alias too.
git(own, 'remote', 'set-url', 'origin', 'https://github.com/owner/repo.git');
git(own, 'remote', 'set-url', '--push', 'origin', 'github.com-fnb:owner/repo.git');
const aliased = await probe('git', 'push', 'probe::x', 'HEAD');
if (aliased.seen !== 'token\nnone\nhttps://github.com/owner/repo.git\n' || aliased.stderr.includes('agent-gh:')) fail(`a push address under an alias should be reached over HTTPS (${JSON.stringify(aliased.seen)}) ${aliased.stderr}`);
git(own, 'config', '--unset', 'remote.origin.pushurl');

// Elsewhere, or where it cannot be told: no app, no rewrite, and it says so.
const notGithub = ['work:owner/repo.git', 'git@lookalike:owner/repo.git', 'github.com-unknown:owner/repo.git', 'github.com.example.net:owner/repo.git', 'git@notgithub.com:owner/repo.git',
  'ssh://git@work/owner/repo.git', '-oProxyCommand=x:owner/repo.git', 'https://github.com-fnb/owner/repo.git', 'https://github.com.example.net/owner/repo.git',
  'https://example.com/github.com/owner/repo.git', 'https://github.com@example.com/owner/repo.git'];
for (const [origin, more] of [...notGithub.map((o) => [o, {}]), ['github.com-fnb:owner/repo.git', { NO_SSH: '1' }]]) {
  git(own, 'config', 'remote.origin.url', origin);
  probeEnv = more;
  // Together: neither changes the repository, and only the push writes what is seen.
  const [who, push] = await Promise.all([probe('whoami'), probe('git', 'push', 'probe::x', 'HEAD')]);
  if (who.stdout.trim() !== "the user's own account" || !who.stderr.includes('not a github.com repository') || push.seen !== `none\nnone\n${origin}\n` || !push.stderr.includes("user's own account")) {
    fail(`with origin ${origin}${more.NO_SSH ? ' and no ssh' : ''}, the app should not be used (${who.stdout.trim()}, ${JSON.stringify(push.seen)}) ${push.stderr}`);
  }
}
probeEnv = {};
git(own, 'remote', 'set-url', 'origin', 'https://github.com/owner/repo.git');
git(own, 'config', 'url.git@github.com:.pushInsteadOf', 'https://github.com/');
if (!(await probe('git', 'push', 'probe::x', 'HEAD')).stderr.includes('unavailable for this push')) fail('the wrapper should warn when origin is still pushed to over SSH');
await judged;
rmSync(root, { recursive: true, force: true });

rmSync(project, { recursive: true, force: true });

console.log(failures ? `${failures} failure(s)` : `Git guard: ${total} hook inputs allowed or blocked as expected, and the GitHub App wrapper behaves.`);
process.exit(failures ? 1 : 0);
