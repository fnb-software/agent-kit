# agent-kit

A shared agent workflow for projects, installed from git and synced into each one. Version 0.1.0 holds the guard hooks and the GitHub App wrapper, for Claude Code.

## Set up a project

In the project's root:

```sh
npm install -D github:fnb-software/agent-kit#v0.1.0
npx --no agent-kit sync
```

`--no` makes `npx` run only what is installed, never fetch a package of that name: run `npm install` first in a fresh clone or worktree.

The tag exists once that version is released. Then fill in `.claude/agent-kit.json` and commit `.claude/`: a fresh clone or worktree has only what is committed, and the hooks run from there, not from `node_modules`.

## What `sync` writes

| Path | Owner |
| --- | --- |
| `.claude/agent-kit/` (code and `version.json`) | the kit: replaced on every run |
| `.claude/hooks/guard-git.mjs`, `guard-browser.mjs`, `.claude/agent-gh.mjs` | the kit: replaced on every run |
| the two guard entries in `.claude/settings.json` (`Bash\|PowerShell`, `"onFailure": "block"`) | the kit: put right on every run; every other setting is kept |
| `.claude/agent-kit.json` | the project: created when missing, never rewritten |

Updates are explicit: install a newer tag, run `npx --no agent-kit sync`, review the diff, commit.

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

- **git and gh**: in every session, a `commit`, `merge`, `push` or `gh` write goes through `node .claude/agent-gh.mjs <git|gh> ...`. The guard knows subagents by these exact names: `implementer` may write on its branch, in its worktree, and comment on pull requests; `code-reviewer` and `consistency-reviewer` may only comment on pull requests. Any other subagent only reads. The kit does not ship these agents yet.
- **browsers**: Microsoft Edge is never launched; Chrome, Chromium and Brave only with their own `--user-data-dir` and `--disable-sync`.

They read the command text to catch mistakes and are not a sandbox. What gets past them is listed at the top of `core/git-rules.mjs` and `core/browser-rules.mjs`.

## Develop

`npm test` (no dependencies). See `AGENTS.md`.
