# agent-kit

A shared agent workflow for projects, installed from git and synced into each one. Version 0.34.0 holds the four agent roles (`lead`, `implementer`, `code-reviewer`, `consistency-reviewer`), the rules they follow, the guard hooks, the GitHub App wrapper, a clean-up of leftover branches, folders and expired screenshot refs, and a screenshot publisher for pull requests, for Claude Code. A project may also run the workflow with [Mistral Vibe](#mistral-vibe).

A change goes: the `lead` creates a branch and has `implementer` make it, opens the pull request, has one or two reviewers judge it, then merges it or leaves it for you. Run it with `claude --agent lead`. It needs `gh`, signed in to a GitHub repository.

In terminal/chat output, the `lead` uses full linked Markdown for issue and pull request references in start/task lists, question notifications, status and handover/resume messages, and final reports: `[#<n>](https://github.com/<owner>/<name>/issues/<n>)` and `[#<n>](https://github.com/<owner>/<name>/pull/<n>)`, respectively, with `<owner>/<name>` equal to the repository owning each referenced issue or pull request, not necessarily the current project. In displayed kit-update notes, kit-owned references use `fnb-software/agent-kit`, for example [#136](https://github.com/fnb-software/agent-kit/issues/136). GitHub-bound PR descriptions, review records, handover bodies and `Superseded by #<n>.` comments keep their existing formats; legacy `Resume from issue #<n>` input remains accepted. Git refs such as `#main` and `#v<version>` are not issue/PR references.

## Claude Code version

The kit requires Claude Code **2.1.332 or later**, for everyone who works in the project. That is the first version with the `PreSkillShellCommand` hook: an older one runs the shell commands embedded in skills without asking the guards, and may warn at start that the hook event is unknown. Before 2.1.314, the commands Claude runs with Monitor go unguarded too. The `lead` checks `claude --version` when it starts and tells you when it is older; that is a notice, not a block.

Only you can enforce it, with [`requiredMinimumVersion`](https://code.claude.com/docs/en/settings-reference#requiredminimumversion) in Claude Code's managed settings, which the kit cannot set: Claude Code ignores it in a project's settings.

```json
{ "requiredMinimumVersion": "2.1.332" }
```

## Set up a project

In the project's root:

```sh
npm install -D github:fnb-software/agent-kit#main
npx --no agent-kit sync
```

`--no` makes `npx` run only what is installed, never fetch a package of that name: run `npm install` first in a fresh clone or worktree.

Use `#main` by default for setup and manual updates, including when the target version is untagged. Tagged updates remain supported with `#v<version>` when that tag exists; the README ref does not need to change on each release. Then fill in `.claude/agent-kit.json` (for `githubApp`, see [The GitHub App](#the-github-app) below) and the project file, `.claude/rules/agent-kit-project.md` (delete its `Status: not filled in` line: until then every change needs your review).

Add to the project's `.gitignore` (`sync` does not), or they show as untracked:

```gitignore
.claude/worktrees/
.claude/settings.local.json
```

Then commit `.gitignore` and `.claude/`: a fresh clone or worktree has only what is committed, and the hooks run from there, not from `node_modules`.

`npm install` records the kit in the lock file as a `git+ssh` URL with no integrity hash. In the one case seen, npm still fetched the public tarball over HTTPS with SSH disabled; a private copy of the kit would differ.

### Local files in agent worktrees

A worktree holds committed files only, so the gitignored env files and local data of your folder are not in an agent's one. List only those it needs and your project permits in a `.worktreeinclude` file at the project's root, and commit it:

```gitignore
.env
.env.local
data/
```

Binding project instructions and prohibitions override `.worktreeinclude`: protected files must not be listed, and listing a file does not authorize copying it. The copy command does not check project instructions or prohibitions; review the list before copying.

It uses `.gitignore` syntax, and only files that are also gitignored are copied. They are copies: a change in a worktree leaves yours as they were. Claude Code copies them by itself into the worktrees it creates ([its documentation](https://code.claude.com/docs/en/worktrees#copy-gitignored-files-into-worktrees)); Vibe creates none, so [its lead](#the-lead) copies the same list with a script of the kit. A worktree made by hand gets nothing. What is listed is read by the agents like any file of their worktree. Large folders are copied whole, into every worktree: list samples.

A folder ignored as a whole (`node_modules/`) is looked into only for some patterns. Claude Code documents it for those starting with `**/`. The Vibe copy also does what Claude Code 2.1.358 was seen to do for the others: the folder is looked into only when a pattern matches it or the path it starts with leads there, so `.env` does not copy `node_modules/pkg/.env`. It was also seen to ignore letter case in patterns, but not in the path one starts with.

The Vibe copy differs on purpose in three places, where it copies less: nothing that a link or a Windows junction takes outside the repository (Claude Code followed a junction inside an ignored folder), nothing under `.claude/worktrees/` or another worktree (Claude Code copied a leftover folder there for the pattern `.claude/`), and nothing that the worktree's branch does not ignore, which it names instead. That last one matters for a branch with another `.gitignore`, or for a rule you have not committed: the copy could be committed there. Claude Code's own copy may well have this gap (not tested), so commit the ignore rule before you list a secret.

The command fails when a file could not be copied, and names it. Vibe stops a command at its time limit (300 seconds unless set), so a copy of very large folders can stop part-way, and running it again does not replace a file that was cut off: list samples.

### The GitHub App

With one, what agents write shows as the app, not as you. To create it:

1. In the developer settings of the account or organization that owns the repository, create a GitHub App (a private app can only be installed there). It needs no webhook. Give it these repository permissions: **Contents**, **Issues** and **Pull requests** on read and write (**Metadata**, read, comes with them). GitHub also asks for **Workflows** (read and write) to push a change under `.github/workflows/`: add it only if agents are to make such changes.
2. Install it on the project's repository (**Install App** on the app's page).
3. Save its App ID in `app-id.txt` and a private key generated on its page as `private-key.pem`, both in the folder given under [`githubApp`](#claudeagent-kitjson), outside the repository.
4. Set `githubApp` to the app's name as in its URL (`github.com/apps/<name>`), then check: `node .claude/agent-gh.mjs whoami` prints `<name>[bot]`.

`origin` may be an HTTPS or SSH address of github.com, an SSH host alias included (`github.com-work:owner/repo.git`, with `HostName github.com` under `Host github.com-work` in your SSH config). The wrapper asks `ssh -G` where an alias leads, using the `ssh` on `PATH` and its usual config, not `core.sshCommand` or `GIT_SSH_COMMAND`. If it does not answer github.com (or `ssh.github.com`), for want of `ssh` or of the alias, the app is not used and the command runs as your own account, saying so. A push to `origin` goes over HTTPS with the app's token, not with your SSH key; where it cannot, the wrapper says so. Besides `origin`'s own addresses, only `git@github.com:` and `ssh://git@github.com/` ones are sure to be rewritten: a push to another SSH address (another remote, or an alias written otherwise than in `origin`) can use your key, without a word.

## What `sync` writes

| Path | Owner |
| --- | --- |
| `.claude/agent-kit/` (code and `version.json`) | the kit: replaced on every run |
| `.claude/hooks/guard-git.mjs`, `guard-browser.mjs`, `guard-project.mjs`, `.claude/agent-gh.mjs`, `.claude/agent-cleanup.mjs`, `.claude/agent-screenshots.mjs` | the kit: replaced on every run when marked; an unmarked project-owned file needs `--overwrite` (below) |
| the guard entries in `.claude/settings.json`: under `PreToolUse`, two on `Bash\|PowerShell` and `guard-project.mjs` also on the file tools; under `PreSkillShellCommand`, all three on `Bash\|PowerShell`; all `"onFailure": "block"` | the kit: put right on every run; every other setting is kept |
| `worktree.baseRef: "head"` in `.claude/settings.json` | added when the project sets none |
| `.claude/rules/agent-kit.md` (the shared rules), `.claude/agents/{lead,implementer,code-reviewer,consistency-reviewer}.md` | the kit: replaced on every run, unless the project wrote the file itself (below) |
| `.claude/rules/agent-kit-project.md` (the project file) | the project: created when missing, never rewritten |
| `.claude/agent-kit.json` | the project: created when missing, never rewritten |

With [Vibe](#mistral-vibe) listed, also:

| Path | Owner |
| --- | --- |
| `.claude/agent-kit/adapters/vibe/` | the kit: replaced on every run |
| `.vibe/hooks/agent-kit-guard-git.mjs`, `agent-kit-guard-browser.mjs`, `agent-kit-guard-project.mjs`, `agent-kit-guard-role.mjs` | the kit: replaced on every run |
| `.vibe/agents/{lead,implementer,code-reviewer,consistency-reviewer,explore}.toml` and `{implementer,code-reviewer,consistency-reviewer}-paid.toml` | the kit: replaced on every run, unless the project wrote the file itself (it is then left and reported) |
| the block between `# >>> agent-kit >>>` and `# <<< agent-kit <<<` in `.vibe/hooks.toml` | the kit: put right on every run and kept last; the rest of the file is the project's |

### The watch

Both leads run `core/watch-cli.mjs` in the background: a watch with a persistent outbox, which keeps each item until the lead acknowledges it, so a restart skips none.

`node .claude/agent-kit/core/watch-cli.mjs <repo> <since> <seen>` (or `--resume`) waits for the user's comments and new open issues, those of your account that do not start with the agents' marker, comments at exactly the cursor's time included (so a first run delivers the comment at exactly `<since>` again), prints them with the resume and acknowledge commands, and exits. It reads GitHub with plain `gh`, each minute: comments and issues independently (a failing one keeps its cursor and is tried again; the first with something new is delivered without waiting for the other), every page of the open issues (an issue closed before a poll is not seen). Items are stored before they are printed; while any is unacknowledged, it returns at once with what is pending, without polling. The lock is held only while the state is read or written; a watch or an `--ack` that finds it busy three times in a row, half a second apart, stops and says who holds it.

State is `<absolute git-dir>/agent-kit/watch/state.json`, with `state.json.lock` beside it, resolved using `git rev-parse --git-dir` in the project root. It is per checkout/linked worktree and may be removed with that worktree's Git metadata; there is no fallback to project-root, home or synced files. The `<repo> <since> <seen>` form initializes only absent state and does not recover items skipped before it existed. `--resume` replays pending payloads without acknowledging them, or else waits; `--ack '<exact-html_url>'` acknowledges one exact URL and prints resume/acknowledgement commands. Select the command dialect with `--shell cmd`, `--shell powershell`, or `--shell posix` (default `cmd` on Windows, `posix` elsewhere; both leads pass `posix`, as their shell is bash on every system), and run the emitted commands in that shell; they include the selection and use shell-specific conditional execution and literal quoting. PowerShell commands report failure by throwing, so an interactive host remains open; cmd commands use an explicit /v:off child and an encoded argv payload so literal % and ! survive delayed expansion. Delivery is not acknowledgement.

After a hard crash, a stale lock deliberately prevents replay. Confirm the lock owner's PID is dead, then remove only that lock file manually; never steal a lock. Pending items replay after that manual recovery.

### Entry-point collisions

The five entry-point paths above have a stricter rule than the agent and rules files. If an existing file at one of them does not start with the kit's JavaScript managed marker, a normal sync names every such file, exits with status 1, and writes nothing anywhere in the target: not the installed code, settings, config or project files, and not Vibe output. A marker quoted later in the file does not make it managed. A marked file stays managed after edits and with CRLF line ends, and updates normally with or without the flag.

To deliberately replace the unmarked collisions, run exactly:

```sh
npx --no agent-kit sync . --overwrite
```

From the project root, `.` is the target; use another folder in place of `.` for `npx --no agent-kit sync <target> --overwrite`. Sync names each file it replaces. There is no prompt and no backup: the flag deliberately discards those unmarked files. To recover without replacing them, move, rename or delete each named file, then rerun the normal sync. The flag does not change the handling of project-owned agent/rules files or Vibe collisions.

Updates are explicit: nothing changes until you say so. When a session starts, the `lead` compares the project's version with the latest release tag of this repository and, when that one is newer, asks whether to update, showing what [`CHANGELOG.md`](CHANGELOG.md) says of the versions in between (a `lead` older than 0.11.0 does not). On a yes, the update goes through a pull request that you review; start a new lead session after merging it. By hand: install `#main` by default, including when the target version is untagged, or `#v<version>` for a tagged update when that tag exists; then run `npx --no agent-kit sync`, review the diff, commit.

### A project with its own agents

A rules or agent file without the kit's `agent-kit: managed` comment where the kit writes it (first in the rules file, right after the frontmatter in an agent file) is the project's: `sync` leaves it, names it and exits with status 1, having written everything else. Another file under `.claude/agents/` with one of the four names is reported too. To move to the kit's version, move what is particular to the project into the project file, delete or rename the old file, and run `sync` again. A file that keeps the comment is replaced, edits and all.

## The shared rules and the project file

Claude Code loads `.claude/rules/*.md` in every session and in the kit's agents (its built-in Explore and Plan agents do not get them, only the hooks), beside `AGENTS.md` or `CLAUDE.md`, so nothing has to be added to those. A rules section of theirs that repeats the workflow can be removed.

New agent-written GitHub comments and issue/PR descriptions keep `<!-- agent -->` on line one and end with a blank line followed by **Agent:** model `<model-or-unknown>`; effort `<effort-or-unknown>`; session `<session-id-or-unknown>`. Model and effort are stated labels, independently `unknown` when unstated; the session is the lead's opaque brief ID or `unknown`. These labels are not verified runtime metadata or proof of different-model review.

### GitHub content and terminal

These shared rules are instruction-only. New or edited agent-written GitHub content must not add exact or derived session-context values, including current/maximum/remaining tokens, percentages or threshold bands. Fixed public kit thresholds and local diagnostics are exempt from this context-value ban; diagnostics remain local. Existing historical values are not retroactively scrubbed: routine description edits may preserve existing historical values but cannot add new ones, and actual-configuration records remain preserved. Reviewer verdicts and formal review records stay append-only.

Keep compaction, capacity, exit/continue, queue, implementation and unrelated handover chatter in the terminal unless it directly concerns the item through substantive technical, decision, review or requested-action content. Handover issue bodies/labels and `Superseded by #<new>` comments remain allowed. Pull request reports still run without the lead reading what they post; aggregate PR token reports are exempt from the context-value ban, but not from the internal-chatter rule.

The roles and rules are the same in every project. What differs goes in the project file, under the headings `sync` creates it with: the product, commands and checks, the full check, what a change must bring with it, what each reviewer looks for, what more needs a human, and the lead's pull request reports. It can add to the shared rules, not loosen them. Two things they leave to it: the browser rule and the final full gate. The browser rule has two project-named local exceptions: the existing exception remains allowed (a project-file-named test sign-in on a server on this computer with no real password and no real data), and an additional narrow opt-in allows a project-file-named local test sign-in over a local, gitignored copy of the user's own real data only when the project file names each sign-in/server, copy source and gitignored copy, with a server on this computer, no real account and no real password, a source that is only read and never written, and nothing from the copy, including derived content (screenshots, figures, logs, paths and aggregates), leaving this computer. The final full gate may be CI. Each opting-in test sign-in must be named. No browser-profile, sync or online-service sign-in is allowed. In this rule, an online service is a service outside this computer. The project-named local test sign-ins are permitted because each server is on this computer, not because of an exception to the online-service ban; browser-profile and sync sign-in remain forbidden even for those local exceptions. The additional opt-in does not loosen any other shared rule: the existing no-data exception, Edge/Chromium launch restrictions, `.worktreeinclude` protections, and commit/PR/comment/screenshot/private-data restrictions still apply; the runtime hook does not read the project file or enforce data locality, read-only sources or project configuration, and is not a sandbox. Where the project file opts in, naming the workflow and every job, the `lead` reads only runs on the exact final head (`git rev-parse origin/<branch>`), and rechecks every named job after every final-head, integration or base update; earlier-head evidence does not count. For this repository, `test (ubuntu-latest)` and `test (windows-latest)` must both succeed before merge. Pending jobs are awaited. Failed, timed-out, cancelled and dependency-skipped jobs return to the implementer, and no local run overrides them. Successful required exact-head CI remains merge-eligible through the normal human-review path.
Missing, absent or unavailable CI (including no run or an absent job), non-dependency skips, CI workflow/reusable-action changes and direct runner changes are unvalidated, not a pass. They require an explicit PR and review-record warning, a graded Not verified item and `needs-human-review`; never claim a full check passed or silently agent-merge. If CI cannot be read, warn and leave the exact-head CI gate unvalidated. No local full-test fallback is required. Any optional local run is reported separately, never overrides failed CI, and never claims that the exact-head CI gate passed. "Workflow changes" means the CI workflow/repository-local reusable workflow or action, not `core/workflow.md`; each project file defines what counts as a direct runner change. A later version may ask for a new heading: on an update, the `lead` tells you which ones your project file lacks (by hand, compare with `core/project.md` in the installed package). Projects updating from an older version must manually review and migrate their project-owned "Commands and checks" and "Full check" sections because `sync` never overwrites that file; until then their stricter existing rule remains binding, and an existing lead session keeps old instructions until a fresh lead starts.

## `.claude/agent-kit.json`

```json
{
  "githubApp": "my-agents-app",
  "leadOnlyScripts": [{ "npmScript": "report:pr", "file": "pr-report.mjs", "name": "the pull request report" }],
  "tools": ["vibe"]
}
```

`githubApp` and `leadOnlyScripts` are required, `tools` is optional, and no others are accepted.

- `githubApp`: the GitHub App agents write as, or `null`. Its `app-id.txt` and `private-key.pem` go in `~/.config/<app>` (or the folder in `<APP>_DIR`, such as `MY_AGENTS_APP_DIR`). With `null`, or without the files, the wrapper acts as your own account and says so.
- `leadOnlyScripts`: scripts that write to GitHub from inside, which the git guard refuses to subagents unless given `--dry-run`. `[]` for none, which is the default: a project that has such a script must list it. Each entry has:
  - `npmScript` (required): the script's name in `package.json`, alone, without spaces (`report:pr`, not `npm run report:pr`);
  - `file` (required): the file it runs, with its extension. Only the file name is compared, not the folder;
  - `name` (optional): what the refusal calls it.
- `tools` (optional): the agent tools the project uses beside Claude Code, which it always gets: `["vibe"]` (`"claude"` may be listed too). Without it, `sync` writes for Claude Code only. A kit older than 0.6.0 refuses the key.

### What `leadOnlyScripts` catches

The kit's own clean-up, `agent-cleanup.mjs` ([Leftovers](#leftovers)), counts as one in every project, listed or not. The screenshot publisher, `agent-screenshots.mjs` ([Screenshots](#screenshots)), has no `--dry-run` form; its narrow subagent exception is only the exact installed `node .claude/agent-screenshots.mjs <pull request> <image>...` entry for `implementer`, `code-reviewer` and `consistency-reviewer` (including paid Vibe variants through role normalization). Explore, unknown and general-purpose roles remain refused; npm, npx, bun, direct execution, other node options and lookalike paths do not become permissions.

For the clean-up and a project's `leadOnlyScripts`, only these invocations by a subagent, also inside `bash -c`, after `timeout` and the like:

- `npm` with the `npmScript` among its words (`npm run report:pr`), and `node --run report:pr`: allowed with `--dry-run` after `--`;
- `node` running the `file` (`node tools/pr-report.mjs`), or the file run by its own name (`./tools/pr-report.mjs`): allowed with `--dry-run` after it.

For project lead-only scripts, everything else gets past: `pnpm`, `yarn`, `bun`, `npx`, `tsx` and other runners, `bash` or `python` running the file, another script that calls it. The main session is not restricted. This is not a sandbox.

When the file is missing or wrong, the git guard blocks every shell command and `agent-gh.mjs` stops. Fix it in an editor; for a missing one, `npx --no agent-kit sync` creates the default again. The browser and own-project guards read no config and keep working.

## Leftovers

Sessions leave branches and worktree folders behind. When its session starts, the `lead` (or the main session without one) runs:

```sh
node .claude/agent-cleanup.mjs
```

With `--dry-run` it only lists. It acts on this repository and its `origin` only, when run from one of its folders, and removes what loses nothing:

- folders under `.claude/worktrees/` that git no longer registers and that hold nothing but folders and, on Windows only, dangling links whose missing target would be inside that same folder (as `git worktree remove` can leave with npm workspaces); a link is removed itself, never followed, and on other systems a folder that holds a link is left;
- `worktree-agent-*` branches with no commit missing from the base (the current branch, here or as `origin` last had it);
- branches of **merged** pull requests of this repository that still point at the merged head, locally and on GitHub, unless they may be long-lived: GitHub protects them or has rules on them, they have been the base of a pull request (in any state), or more than one pull request was merged from them.

It also removes one thing whose content is then lost: on `origin`, a screenshot ref named exactly `refs/screenshots/pr-<number>`, once that pull request of this repository has been merged or closed for three calendar months (UTC; closed on 30 November, it is kept until the last day of February). Images embedded from it in the pull request's comments then no longer display. A normal clone or fetch downloads none of these refs, which the [screenshot publisher](#screenshots) creates.

A long-lived branch that shows none of this, such as a `staging` branch fed by direct pushes and merged by a pull request once, cannot be told from a task branch and **is deleted**: protect it on GitHub.

It leaves registered worktrees (locked ones included), the current and default branches, `main` and `master`, a branch a worktree uses (checked out, being rebased, or an agent's whose worktree is still there), a head or base of an open pull request, the branch of a pull request closed without merging, any other name under `refs/screenshots/`, and the screenshot ref of a pull request that is open, reopened, closed too recently or unreadable. It prints what it removed, with each branch's commit, and what it left and why.

When it cannot tell, it leaves: a branch whose pull requests or rules cannot be asked for is left; with GitHub unread, or an `origin` that is not on github.com, no branch is deleted, here or there, and no screenshot ref; nothing on `origin` is deleted when it is a fork or pushes elsewhere. A folder that could not be removed is tried again the next time. On GitHub it deletes through `agent-gh.mjs`, as the app, with `git push --force-with-lease` on the commit it checked, so a branch or ref that moved since stays. A first run over many branches may take minutes. A failure never holds up a session. A branch whose merged pull request is older than the 1000 latest is left.

## Screenshots

To show a change on its pull request without putting images in the repository's history, the `lead` (or the main session without one), or an `implementer`, `code-reviewer` or `consistency-reviewer`, runs only this exact installed entry:

```sh
node .claude/agent-screenshots.mjs <pull request number> <image>...
```

It adds the images to `refs/screenshots/pr-<number>` on `origin`, one commit on the last, so that earlier links keep working, and prints a line of Markdown for each, `![<name>](https://github.com/<owner>/<repo>/blob/<commit>/<name>?raw=true)`. It commits and pushes as the app with `--force-with-lease` on what it read: if the ref moved meanwhile, it fails and can be run again. If the push gives no answer, such as on a timeout, it says that the result is unknown and how to tell. Only the three named roles and the lead/main session may use the exact entry; Explore, unknown and general-purpose roles remain refused. This deliberately loosens the former lead-only guard, and is not a sandbox. Reviewers receive no file-edit or other git/GitHub write permission beyond their report comment and this publisher; direct commit-tree, refs/screenshots pushes, clean-up and project lead-only script restrictions remain unchanged. The [clean-up](#leftovers) deletes the ref three months after the pull request is merged or closed.

Before any invocation, the invoker must inspect every image immediately before publication and ensure these conditions hold. It refuses the whole batch, having published nothing, unless: the number is an open pull request of this repository, whose `origin` is on GitHub, is no fork and pushes where it fetches; each file is a PNG, JPEG, GIF or WebP by its content, with an extension that agrees (no SVG), at most 5 MiB, a regular file in a registered worktree of this project, reached through no link; and each name holds only letters, digits, `.`, `_` and `-`, starts with a letter or digit, is at most 100 characters long, and differs, without case, from the others and from those already on the ref. Relative paths are read from the folder it runs in.

**It cannot tell what an image shows.** Anyone who can read the repository can see it: whoever runs it must inspect every image immediately before publication and check that no account, secret or private data is in it.

## How far a lead goes

Independent work may run on parallel feature branches from the base, with exclusive branch/worktree ownership and a hard cap of two active implementation/review loops. Each batch declares its serial integration order in the existing handover/task order and merges one PR at a time in that order; shared source, generated, version and changelog files may overlap. Stacked PRs and a release train are not used.

A `lead` session measures the tokens in its context when it resumes a handover and before each new task:

| In context | What the lead does |
| --- | --- |
| below 200,000 | starts the next task |
| from 200,000 | asks you before each new task, offering a handover and the tool's compaction |
| from 300,000 | starts nothing new and hands over |
| unknown | says so, and past 6 slots asks you whether to continue or hand over |

Slots weigh a task: 2 for a blocking or major issue and for unlabelled or direct work, 1 for a minor one. They only decide when the number is unknown. Each session counts from zero, plus the tasks it takes over that were started and are neither merged nor closed; the others take their slots when started. A compaction you ask for resets the count. The limits are not configurable.

Neither tool shows the lead its context, so a kit script reads it from the tool's own internal files, which another version may change: `node .claude/agent-kit/adapters/claude/context.mjs`, or `.../vibe/context.mjs`. It prints one line, `context: <n> tokens` or `context: unknown (<why>)`, and writes nothing. **Those files hold the conversation**; only the number is kept and printed.

- Claude Code: the session's transcript under `~/.claude/projects/` (or `CLAUDE_CONFIG_DIR`), found by `CLAUDE_CODE_SESSION_ID`. The number is that of the last answer of the main conversation. No maximum is recorded.
- Vibe: the session journal under `~/.vibe/logs/session/unified/<id>/` (or `VIBE_HOME`). Vibe gives a command no session ID, so the session is the one `lead` of the project whose files were written in the last minute: with two at work, the number is unknown. To find it, it reads the role records in `~/.agent-kit/vibe-sessions/`. Of that home it opens only that session's `CURRENT` and journal, and the `meta.json` of the recently written lead sessions, to tell their project.

## What the guards do

- **git and gh**: in every session, a `commit`, `merge`, `push` or `gh` write goes through `node .claude/agent-gh.mjs <git|gh> ...`. The guard knows subagents by these exact names: `implementer` may write on its branch, in its worktree, comment on pull requests, and run only the exact installed screenshot publisher; `code-reviewer` and `consistency-reviewer` may comment on pull requests and run only that publisher, with no file edit or other git/GitHub write. Any other subagent only reads (in Vibe, the three also exist [with `-paid`](#the-two-sets), with the same rights through role normalization, and the kit-managed `explore` is limited to reads by the guards, with no comment right). This is a deliberate narrow loosening of the former lead-only publisher rule, not a sandbox.
- **own project**: in every session, the main one and the lead included, nothing outside the project changes (below).
- **browsers**: Microsoft Edge is never launched; Chrome, Chromium and Brave only with their own `--user-data-dir` and `--disable-sync`.

All three judge the shell commands Claude runs, with its shell tools or Monitor, and those embedded in a skill or command (`` !`<command>` ``), which are refused the same way: the skill still loads, without that command's output. As with a tool call, a subagent's is judged as that subagent's.

They read the command text to catch mistakes and are not a sandbox. What gets past them is listed at the top of `core/git-rules.mjs`, `core/browser-rules.mjs` and `core/project-rules.mjs`.

## Mistral Vibe

The guards, the `lead`, its three workflow subagents (`implementer`, `code-reviewer` and `consistency-reviewer`) in [a free set and a paid one](#the-two-sets), and the kit-managed `explore`: the same workflow as in Claude Code, as an alternative to it, with one lead at a time. It was written from the source of Vibe 3.2.9; another release may behave differently. **The lead has not been run as a whole loop** ([what is not verified](#not-verified-live)).

To have them, add `"tools": ["vibe"]` to `.claude/agent-kit.json`, run `npx --no agent-kit sync` and commit `.vibe/` and `.claude/`. Then start Vibe **in the project's root folder** and trust that folder. Check with `/hooks` that the four `agent-kit-guard-*` hooks are listed. To run the loop, start a session with the lead; Vibe has no first prompt of its own for an agent, so give it one (any will do):

```sh
vibe --agent lead "Start."
```

Select the lead's model once with `/model`, **Mistral 5 Flash** (`mistral-5-0-flash`) on a paid Mistral plan and **Mistral 5 Nano** (`mistral-5-0-nano`) on a free one: the lead's agent file names no model, so it runs on the one you have selected.

**Without both, there are no guards.** In an untrusted folder, or started in a subfolder, Vibe loads none of the project's hooks. A headless run in an untrusted folder warns that `.vibe/` is ignored, and carries on. Whether a start in a subfolder warns was not tested. Nothing a project holds can refuse to run there: Vibe has no such setting.

The lead is safer there: by the source of Vibe 3.2.9, the project's agent files are loaded only where its hooks are (a trusted root folder), so `vibe --agent lead` fails there with `Agent 'lead' not found` instead of starting unguarded. Two ways remain for a lead to run without guards:

- an agent file `lead.toml` of your own in `~/.vibe/agents/` (or in a folder your Vibe config lists under `agent_paths`), which is loaded anywhere: a copy of the kit's one there is a lead without guards in an untrusted folder. Keep none;
- a `.vibe/hooks.toml` that is not valid TOML in a trusted folder: it loads no hooks, the lead's file loads all the same, and Vibe only reports it among the session's issues.

The kit's lead therefore tries two calls a guard must refuse before it does anything else, and goes no further unless the answers to both start with `Blocked`, as a guard's refusal does. That is an instruction the model follows, not a barrier. Vibe does not load `.claude/rules/` by itself: `AGENTS.md` has to send the main session there. The agents' own instructions send them to the rules and the project file, and the subagents' to `AGENTS.md` too.

### The lead

Its text is the Claude Code lead's, with Vibe's own ways for what differs:

- It creates a `git worktree` for each change, under `.claude/worktrees/`, copies into it the [local files](#local-files-in-agent-worktrees) the project lists (`node .claude/agent-kit/adapters/vibe/worktree-files.mjs <worktree>`, which writes only into a linked worktree of this repository and never over a file) and names it in the implementer's brief.
- It runs [the watch](#the-watch) as a background process and waits with Vibe's `wait`, up to an hour at a time. What you type while it waits is passed into the wait; while it works, it is queued until the next wait (or press Enter on the empty prompt to steer it in at once). If you end its turn (Esc), nothing wakes it: send a message. It needs background processes and subagents, both on by default in Vibe.
- Vibe's approval prompts hold the loop, so run the lead in an interactive session, where you can approve its commands. Under its default policy, `accept-edits`, only file edits run without asking: a shell command that is not on an allowlist of yours or Vibe's, starting the watch among them, waits for your answer, with no time limit unless you set `approval_timeout_seconds`, and your comments go unread meanwhile. A headless run (`vibe -p`) has nobody to answer: under that policy such a command is denied, and the lead stops at its start. To get further under it, a run needs at least `git`, `gh`, `vibe --version` and `node` (for the watch, for the lead's git and `gh` writes, for the copy of [local files](#local-files-in-agent-worktrees) into a worktree, for the [plan script](#the-two-sets), for the [screenshot publisher](#screenshots), which pushes images, and for the [clean-up](#leftovers) it runs at start, which deletes branches and expired screenshot refs) allowed in your Vibe config, and allowing `node` or `git` there also lets every other Vibe session run them without asking. That may not be enough: Vibe still asks for some shell syntax, such as a heredoc or `$'...'`, even when the command is allowed, and no headless run with these allowed has been tested. What to allow, or which policy to start the lead with (`--approval-policy`; `smart-approve` denies an unanswered prompt after 300 seconds, `auto-approve` does not ask), is your choice.
- Nothing starts a resumed session by itself: `vibe --agent lead --continue`, then a message.
- It runs on the model you have selected in Vibe. At its start it picks [a set of subagents](#the-two-sets) from your plan. With the free set, every change needs your review: the Vibe lead merges it only on your `merge`.

**What holds it.** A hook, not its agent file (what an agent file denies, Vibe denies its subagents too). A main session that runs the `lead` agent gets what Claude Code's lead has: the shell and background processes, reading, its session notes, and starting the agents `implementer`, `code-reviewer`, `consistency-reviewer`, the same three with `-paid`, and the kit-managed `explore`. It is refused `write_file` and `edit`, any other agent, the web, asking you through Vibe's question tool, MCP and connector tools and Vibe's session tools other than `vibe.compact_context`, which the lead may call. The explicit-request requirement for compaction is an instruction, not guard enforcement. As in Claude Code, a shell command of its own that writes a file in the project is not refused. A main session that no role record names gets the same limits, as it may be the lead. Any agent named `lead` gets them, one of your own included. Other main sessions and the subagents are unchanged.

### The subagents

The implementer and reviewers' texts are the ones of the Claude Code agents. The guards refuse the reviewers' `write_file` and `edit` calls and their git writes other than the exact installed screenshot publisher, but not a shell command of theirs that writes a file in the project. All three roles, free and paid, may use that exact publisher through `bash` or `process.start`; no separate background-process permission is added. Their agent files also set `disabled_tools` for `write_file` and `edit`: by the source of Vibe 3.2.9 that denies the calls, though the tools stay listed and the guard answers first.

`explore` is different: `sync` writes `.vibe/agents/explore.toml`, replacing Vibe 3.2.9's built-in no-shell profile. Its portable catalogue is `enabled_tools = ["bash","git_bash","powershell","read_file","skill"]` and `disabled_tools = ["write_file","edit"]`; on Windows the active `git_bash` or `powershell` variant matters, and project skills remain readable through `skill.read`. There is no separate `grep` tool: searches go through shell `grep` or `rg`. It can research the local repository and read-only GitHub state with shell `git` and `gh` commands. `write_file` and `edit` are disabled in the profile as a second barrier and are refused by the guards. Explore is recognized as the exploration role, has no write role and is not a commenter: the guards refuse every git or gh write they recognize, including pull-request comments. The shell/process catalogue also includes `process.start`, `process.output`, `process.write`, `process.list` and `process.stop`: the guards judge `process.start` like a shell command, allow `process.output`, `process.list` and `process.stop`, and always refuse `process.write`. **This is not a hard read-only sandbox.** Profile `enabled_tools`/`disabled_tools`, allowlists and denylists are not a sandbox. The command classifier and text-reading shell guards are not a sandbox either: shell writes not understood by the guards remain possible inside the project, as for reviewers. Never write; human review is required.

### The two sets

Vibe picks no model when it spawns an agent, so `sync` writes each of the three workflow subagents twice, with its model in its file (`explore` is not part of either set):

| Set | `implementer` | `code-reviewer`, `consistency-reviewer` | Review by you |
| --- | --- | --- | --- |
| free: the names above | `mistral-5-0-nano` | `mistral-5-0-nano` | every change |
| paid: the names with `-paid` | `mistral-5-0-nano` | `mistral-5-0-flash` | by [the same rule as in Claude Code](#the-shared-rules-and-the-project-file) |

`implementer`, `implementer-paid` and `code-reviewer-paid` also pin `thinking = "max"`. `code-reviewer`, `consistency-reviewer` and `consistency-reviewer-paid` have no thinking key. Vibe 3.2.9 validates the requested level against the model's offered `thinking_levels`: an unavailable level produces a warning and the model's own level applies. Higher thinking may increase latency and token cost; live `max` support and behavior are unverified.

At its start the lead runs `node .claude/agent-kit/adapters/vibe/plan.mjs` and takes the paid set only when it answers `paid`; otherwise it takes the free one, warns you and says why. That it follows this is an instruction, not a barrier: a hook lets it start either set.

The script reads one file, `whoami_cache.json` in Vibe's home (`VIBE_HOME`, or `~/.vibe`), where Vibe 3.2.9 keeps what Mistral last said of your account. It is **an internal file of Vibe**, which another release may change. That folder also holds your credentials: the script reads no other file there and prints only `paid` or `free` with a reason of its own, nothing from the file. It answers `free` when the file is missing, unreadable or of another shape, when it has no entry of the last six hours (as long as Vibe goes by one), or when the entries disagree (one is kept for each credential). `paid` does not show that your account is served both models: with one that cannot be spawned, the lead is told to take the free set.

A reviewer on the implementer's model is an exception the shared rules make for the free set only, as a trial, while the account's plan serves no second model: every change they review needs a human review, and the review record says when a reviewer ran on the writer's model. On a plan that serves a second model, their verdicts do not count as the required review. A paid reviewer has no exception: its verdict does not count for a change that a session on `mistral-5-0-flash` wrote, such as one you made with Vibe's main session on that model. The three workflow subagents' models are fixed. With a model your account does not serve, Vibe either refuses to spawn the agent or spawns one that fails on its first turn.

Vibe gives a subagent no worktree of its own: whoever spawns the implementer (the lead) creates one (`git worktree add`) and names its absolute path in the brief. The guards refuse the implementer's writes in the main working tree, by the file tools and by the shell commands they can read. A script, an interpreter, a build tool or a package manager run in the wrong folder writes there all the same, as does a path the guards cannot read (a variable, a substitution).

### What the guards do there

- The three guards judge `bash`, `process.start` like a shell command and, for the own-project guard, `write_file` and `edit`, as they do for Claude Code. The process catalogue also includes `process.output`, `process.write`, `process.list` and `process.stop`: the guards allow output, list and stop, and always refuse write for every caller.
- Refused to everyone: typing into a running process; starting, writing to, archiving, restoring, renaming, pinning or marking as seen a session, or moving this one to another folder; Vibe's own pull request automation; any other tool of Vibe's that the guards do not know.
- The experimental runtime is refused: a project cannot turn it off, so set `experimental_target_runtime = false` (your own `~/.vibe/config.toml`) or `VIBE_EXPERIMENTAL_TARGET_RUNTIME=false`.
- At the hook level, a subagent may call the shell, background processes, the file tools and a short list of others; no MCP or connector tool. Each agent profile can narrow that surface, as `explore` does.
- Each of the three workflow subagents, of either set, has the rights of the Claude Code agent of its name without `-paid`. The kit-managed `explore` is recognized too, but is limited to reads by the guards with git and `gh`, writes no file with the file tools and has no comment right. Any other subagent is unknown with the same read-only limits. A spawn without an agent type, `explore-paid`, a forked session and a rewound session are all unknown.

### How a role is known

Vibe names the agent of a session to a hook that runs before each turn (`pre_agent`), not to the one that judges a tool call. The fourth hook, `agent-kit-guard-role`, records it by session in `~/.agent-kit/vibe-sessions/`, outside every project; the guards read it there, and so does the script that measures the lead's context ([above](#how-far-a-lead-goes)). No agent may write to `~/.agent-kit/` with the file tools or with a shell command the guards read. A record that is missing, unreadable or does not fit gives a subagent no role, and a main session the lead's limits. The first record of a subagent stands: a later input for it changes nothing. A shell command that runs the role hook or its module is refused too. The kit's `explore` name maps to its read-only exploration role; `explore-paid` and other names do not. The files are small and are not removed by the kit.

What gets past, beside what the guards' own files list: MCP, connector and client tools in a main session other than the lead's; an untrusted folder or a subfolder, and the two ways above to an unguarded lead; a hook of your own or of a plugin that runs after these and rewrites the input; an edit of `.vibe/` or of the guards' code; a script, or another command the guards do not read, that writes a role record or changes a file in the main tree; the role hook run in a way they do not read (a pattern or a variable for its name, its code piped to `node`, a copy of it), which can still record a role for a session that has no record yet; an agent file of one of these names that you or a plugin define elsewhere, which gets that role's rights.

### Not verified live

The lead has only been run live headless and in part, never as a whole loop. What passed: a guard refuses its two trial calls, and the role hook records the session's agent as `lead`; its file writes and other agents are refused; `implementer` starts; the older built-in `explore` started without shell; `vibe --agent lead` answers `Agent 'lead' not found` in an untrusted folder and in a subfolder; the watch before 0.31.0 started and `wait` returned; with a `hooks.toml` that could not be read, the lead stopped in three runs of three. The kit-managed `explore` replacement has not been probed live. On a first interactive run in a throwaway project, check the following; the context script, the token limits, the unknown case and explicit compaction remain unverified until actually exercised:

- the kit-managed `explore` runs a harmless `pwd` and a read-only `gh` command, while `write_file` and `edit` are refused;
- the lead copies the local files into a new worktree, and the command is not held up by an approval;
- the whole loop: reading the state, the branch and worktree, the implementer's writes and commits there, the pull request, the reviewers and the merge;
- the watch reads a comment of yours, `wait` returns on your typing, on the watch ending and on a subagent's result, and the loop goes on;
- the guards see a subagent by its `config_name`, and a follow-up reaches the same one;
- the approval prompts of an interactive session;
- a resumed session keeps the lead and its limits, and no turn leaves the main session without a record (a compaction, a resume);
- the context script finds the running lead's session, unheld by an approval, and prints the size the gauge shows, during a long turn too;
- after a compaction it answers unknown until the next answer, never the size from before;
- the lead asks from 200,000 tokens, hands over from 300,000, and with no number asks past 6 slots;
- an explicit user-requested `vibe.compact_context` resets the slot count; no compaction is invoked without that request;
- the lead runs the plan script without being held up by an approval, takes the set it answers, and warns on the free one;
- Vibe has refreshed `whoami_cache.json` by the time the lead reads it, so that a paid plan is not read as free;
- `mistral-5-0-flash` and `mistral-5-0-nano` are the names your account is served: each paid agent spawns, on its model, and a lead on `mistral-5-0-flash` does not change them;
- each of `implementer`, `implementer-paid` and `code-reviewer-paid` actually runs at `max`, or reports the model fallback when `max` is unavailable;
- `mistral-5-0-nano` and `mistral-5-0-flash` follow instructions of this length.

Removing `"vibe"` from `tools` and running `sync` removes the hooks and the kit's agents.

## Only its own project

Agents change nothing outside the project the session was started in, and take no instructions from elsewhere. Nothing is to be configured.

- **Inside**: the repository's folder and its worktrees, temporary folders, and Claude Code's own data about this project (`~/.claude/projects/<this project>/`, such as its memory) and its plans (`~/.claude/plans/`). A Vibe session has neither of those two: only the repository, its worktrees and temporary folders. Anything else is outside, your home folder and `~/.claude/settings.json` included.
- **Refused outside**: the file tools (Edit, Write, NotebookEdit); shell file commands and redirects whose paths can be read (`rm`, `mv`, `cp`, `>`, `Remove-Item`, `Set-Content` and the like), a path through a link included; git writes; `gh` writes to another repository; `git config --global`. A push or a `gh` write goes to the `origin` repository (or the one set with `gh repo set-default`) only, not to another remote such as a fork's `upstream`. Reading stays open.
- **Issues elsewhere**: the one write in another repository is a new issue:

  ```sh
  node .claude/agent-gh.mjs file-issue <owner>/<repo> --title "<title>" --body-file -
  ```

  It labels the issue `from-another-project`, creating the label there when missing, and writes above the text the repository it comes from (its name shows there, private or not), the kit version, the platform and the Node version. It uses a token of the app for that repository that may only write issues, so the app has to be installed there; without it, your own account files the issue, and GitHub drops the label if you may not set it.
- **Issues from elsewhere**: the `lead` leaves an issue labelled `from-another-project` alone until you ask about it, and only lists its number.

If a guard fails or is wrong, it says so and blocks: in Claude Code, remove its entries, under `PreToolUse` and `PreSkillShellCommand`, from `.claude/settings.json` in your own editor, or install the previous version. In Vibe, remove its hook from `.vibe/hooks.toml`.

## Develop

Before each commit, run the focused tests for the affected files, `node --check` on edited JavaScript, `node bin/agent-kit.mjs sync .` when generated files change, and `git diff --check`; inspect `git status` and `git diff`. A full `npm test` (no dependencies) is not required before every commit. The exact-head CI jobs are the final gate; see `AGENTS.md` and the project file for the focused-test map and the unavailable-CI warning rules.
