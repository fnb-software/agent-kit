# agent-kit

A shared agent workflow for projects, installed from git and synced into each one. Version 0.3.0 holds the four agent roles (`lead`, `implementer`, `code-reviewer`, `consistency-reviewer`), the rules they follow, the guard hooks and the GitHub App wrapper, for Claude Code.

A change goes: the `lead` creates a branch and has `implementer` make it, opens the pull request, has one or two reviewers judge it, then merges it or leaves it for you. Run it with `claude --agent lead`. It needs `gh`, signed in to a GitHub repository.

## Set up a project

In the project's root:

```sh
npm install -D github:fnb-software/agent-kit#v0.3.0
npx --no agent-kit sync
```

`--no` makes `npx` run only what is installed, never fetch a package of that name: run `npm install` first in a fresh clone or worktree.

The tag exists once that version is released. Then fill in `.claude/agent-kit.json` (for `githubApp`, see [The GitHub App](#the-github-app) below) and the project file, `.claude/rules/agent-kit-project.md` (delete its `Status: not filled in` line: until then every change needs your review).

Add to the project's `.gitignore` (`sync` does not), or they show as untracked:

```gitignore
.claude/worktrees/
.claude/settings.local.json
```

Then commit `.gitignore` and `.claude/`: a fresh clone or worktree has only what is committed, and the hooks run from there, not from `node_modules`.

`npm install` records the kit in the lock file as a `git+ssh` URL with no integrity hash. In the one case seen, npm still fetched the public tarball over HTTPS with SSH disabled; a private copy of the kit would differ.

### The GitHub App

With one, what agents write shows as the app, not as you. To create it:

1. In the developer settings of the account or organization that owns the repository, create a GitHub App (a private app can only be installed there). It needs no webhook. Give it these repository permissions: **Contents**, **Issues** and **Pull requests** on read and write (**Metadata**, read, comes with them). GitHub also asks for **Workflows** (read and write) to push a change under `.github/workflows/`: add it only if agents are to make such changes.
2. Install it on the project's repository (**Install App** on the app's page).
3. Save its App ID in `app-id.txt` and a private key generated on its page as `private-key.pem`, both in the folder given under [`githubApp`](#claudeagent-kitjson), outside the repository.
4. Set `githubApp` to the app's name as in its URL (`github.com/apps/<name>`), then check: `node .claude/agent-gh.mjs whoami` prints `<name>[bot]`.

## What `sync` writes

| Path | Owner |
| --- | --- |
| `.claude/agent-kit/` (code and `version.json`) | the kit: replaced on every run |
| `.claude/hooks/guard-git.mjs`, `guard-browser.mjs`, `.claude/agent-gh.mjs` | the kit: replaced on every run |
| the two guard entries in `.claude/settings.json` (`Bash\|PowerShell`, `"onFailure": "block"`) | the kit: put right on every run; every other setting is kept |
| `worktree.baseRef: "head"` in `.claude/settings.json` | added when the project sets none |
| `.claude/rules/agent-kit.md` (the shared rules), `.claude/agents/{lead,implementer,code-reviewer,consistency-reviewer}.md` | the kit: replaced on every run, unless the project wrote the file itself (below) |
| `.claude/rules/agent-kit-project.md` (the project file) | the project: created when missing, never rewritten |
| `.claude/agent-kit.json` | the project: created when missing, never rewritten |

Updates are explicit: nothing changes until you say so. When a session starts, the `lead` compares the project's version with the latest release tag of this repository and, when that one is newer, asks whether to update. On a yes, the update goes through a pull request that you review; start a new lead session after merging it. By hand: install the newer tag, run `npx --no agent-kit sync`, review the diff, commit.

### A project with its own agents

A rules or agent file without the kit's `agent-kit: managed` comment where the kit writes it (first in the rules file, right after the frontmatter in an agent file) is the project's: `sync` leaves it, names it and exits with status 1, having written everything else. Another file under `.claude/agents/` with one of the four names is reported too. To move to the kit's version, move what is particular to the project into the project file, delete or rename the old file, and run `sync` again. A file that keeps the comment is replaced, edits and all.

## The shared rules and the project file

Claude Code loads `.claude/rules/*.md` in every session and in the kit's agents (its built-in Explore and Plan agents do not get them, only the hooks), beside `AGENTS.md` or `CLAUDE.md`, so nothing has to be added to those. A rules section of theirs that repeats the workflow can be removed.

The roles and rules are the same in every project. What differs goes in the project file, under the headings `sync` creates it with: the product, commands and checks, the full check, what a change must bring with it, what each reviewer looks for, what more needs a human, and the lead's pull request reports. It can add to the shared rules, not loosen them. A later version may ask for a new heading: on an update, the `lead` tells you which ones your project file lacks (by hand, compare with `core/project.md` in the installed package).

## `.claude/agent-kit.json`

```json
{
  "githubApp": "my-agents-app",
  "leadOnlyScripts": [{ "npmScript": "report:pr", "file": "pr-report.mjs", "name": "the pull request report" }]
}
```

Both keys are required, and no others are accepted.

- `githubApp`: the GitHub App agents write as, or `null`. Its `app-id.txt` and `private-key.pem` go in `~/.config/<app>` (or the folder in `<APP>_DIR`, such as `MY_AGENTS_APP_DIR`). With `null`, or without the files, the wrapper acts as your own account and says so.
- `leadOnlyScripts`: scripts that write to GitHub from inside, which the git guard refuses to subagents unless given `--dry-run`. `[]` for none, which is the default: a project that has such a script must list it. Each entry has:
  - `npmScript` (required): the script's name in `package.json`, alone, without spaces (`report:pr`, not `npm run report:pr`);
  - `file` (required): the file it runs, with its extension. Only the file name is compared, not the folder;
  - `name` (optional): what the refusal calls it.

### What `leadOnlyScripts` catches

Only these invocations by a subagent, also inside `bash -c`, after `timeout` and the like:

- `npm` with the `npmScript` among its words (`npm run report:pr`), and `node --run report:pr`: allowed with `--dry-run` after `--`;
- `node` running the `file` (`node tools/pr-report.mjs`), or the file run by its own name (`./tools/pr-report.mjs`): allowed with `--dry-run` after it.

Everything else gets past: `pnpm`, `yarn`, `bun`, `npx`, `tsx` and other runners, `bash` or `python` running the file, another script that calls it. The main session is not restricted. This is not a sandbox.

When the file is missing or wrong, the git guard blocks every shell command and `agent-gh.mjs` stops. Fix it in an editor; for a missing one, `npx --no agent-kit sync` creates the default again. The browser guard reads no config and keeps working.

## What the guards do

- **git and gh**: in every session, a `commit`, `merge`, `push` or `gh` write goes through `node .claude/agent-gh.mjs <git|gh> ...`. The guard knows subagents by these exact names: `implementer` may write on its branch, in its worktree, and comment on pull requests; `code-reviewer` and `consistency-reviewer` may only comment on pull requests. Any other subagent only reads.
- **browsers**: Microsoft Edge is never launched; Chrome, Chromium and Brave only with their own `--user-data-dir` and `--disable-sync`.

They read the command text to catch mistakes and are not a sandbox. What gets past them is listed at the top of `core/git-rules.mjs` and `core/browser-rules.mjs`.

## Develop

`npm test` (no dependencies). See `AGENTS.md`.
