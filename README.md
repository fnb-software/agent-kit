# agent-kit

A shared agent workflow for projects, installed from git and synced into each one. Version 0.1.0 holds the guard hooks and the GitHub App wrapper, for Claude Code.

## Set up a project

In the project's root:

```sh
npm install -D github:fnb-software/agent-kit#v0.1.0
npx agent-kit sync
```

The tag exists once that version is released. Then fill in `.claude/agent-kit.json` and commit `.claude/`: a fresh clone or worktree has only what is committed, and the hooks run from there, not from `node_modules`.

## What `sync` writes

| Path | Owner |
| --- | --- |
| `.claude/agent-kit/` (code and `version.json`) | the kit: replaced on every run |
| `.claude/hooks/guard-git.mjs`, `guard-browser.mjs`, `.claude/agent-gh.mjs` | the kit: replaced on every run |
| the two guard entries in `.claude/settings.json` (`Bash\|PowerShell`, `"onFailure": "block"`) | the kit: put right on every run; every other setting is kept |
| `.claude/agent-kit.json` | the project: created when missing, never rewritten |

Updates are explicit: install a newer tag, run `npx agent-kit sync`, review the diff, commit.

## `.claude/agent-kit.json`

```json
{
  "githubApp": "my-agents-app",
  "leadOnlyScripts": [{ "npmScript": "tokens:pr", "file": "pr-tokens.mjs", "name": "the token report" }]
}
```

Both keys are required, and no others are accepted.

- `githubApp`: the GitHub App agents write as, or `null`. Its `app-id.txt` and `private-key.pem` go in `~/.config/<app>` (or the folder in `<APP>_DIR`, such as `MY_AGENTS_APP_DIR`). With `null`, or without the files, the wrapper acts as your own account and says so.
- `leadOnlyScripts`: scripts that write to GitHub from inside, so that subagents may only run them with `--dry-run`. `[]` for none, which is the default: a project that has such a script must list it.

When the file is missing or wrong, the git guard blocks every shell command and `agent-gh.mjs` stops. Fix it in an editor; for a missing one, `npx agent-kit sync` creates the default again. The browser guard reads no config and keeps working.

## What the guards do

- **git and gh**: in every session, a `commit`, `merge`, `push` or `gh` write goes through `node .claude/agent-gh.mjs <git|gh> ...`. Subagents only read, except for the implementer (its branch, in its worktree) and the implementer's and reviewers' pull request comments.
- **browsers**: Microsoft Edge is never launched; Chrome, Chromium and Brave only with their own `--user-data-dir` and `--disable-sync`.

They read the command text to catch mistakes and are not a sandbox. What gets past them is listed at the top of `core/git-rules.mjs` and `core/browser-rules.mjs`.

## Develop

`npm test` (no dependencies). See `AGENTS.md`.
