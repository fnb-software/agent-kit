# Repository Guidelines

A shared agent workflow that other projects install from git and sync into themselves (`README.md`).

## Layout

- `core/`: tool-neutral: the guard rules, the command reader, the project config, the GitHub App wrapper, the lead's clean-up and the screenshot publisher, the lead's persistent watch and its polling (`watch-state.mjs`, `watch-poll.mjs`, `watch-cli.mjs`), the shared rules (`workflow.md`), the agents' texts (`roles/`) and how a role's file is put together (`compose.mjs`), and the project file's template (`project.md`). Nothing here reads a tool's hook input, and the texts name a tool only through `{{...}}` placeholders.
- `adapters/claude/`: Claude Code: the hook entry points around the rules, the agents' frontmatter and tool-specific lines (`roles.mjs`), the script that reads how many tokens are in the session's context (`context.mjs`) and `sync.mjs`. Another tool gets a folder of its own beside it.
- `adapters/vibe/`: Mistral Vibe, only for a project that asks (`"tools"` in its config): the hook entry points, the record of each subagent's role, the entry that keeps the old watch command working, the scripts that read whether the account's plan is paid (`plan.mjs`) and how many tokens are in the lead's context (`context.mjs`), the copy of local files into a new worktree (`worktree-files.mjs`), the agent files and what `sync` writes under `.vibe/`.
- `bin/agent-kit.mjs`: the command.
- `test/`: the checks. The guard checks sync a throwaway project and judge most cases in the installed adapters, in worker threads; processes run the installed hooks to check the wiring.
- `.claude/` and `.vibe/`: the kit synced into this repository, committed. By hand, edit only, in `.claude/`, `agent-kit.json`, `rules/agent-kit-project.md` and the settings in `settings.json` that `sync` leaves to a project. A new file of this repository's own in `.claude/` or `.vibe/` also goes in `OWN` in `test/check-sync.mjs`.

## Rules

- Before every commit, run the focused tests for the affected files (the project file's "Commands and checks" maps them), `node --check` on each edited JavaScript file, `node bin/agent-kit.mjs sync .` when generated files change, and `git diff --check`; inspect `git status` and `git diff`, and add a case for any behaviour you add or change. A full `npm test` before every commit is not required.
- The final merge gate is workflow `test.yml`, jobs `test (ubuntu-latest)` and `test (windows-latest)`, both successful on the exact final head, repeated after every final-head or base update. Pending jobs are awaited; failed, timed-out, cancelled and dependency-skipped jobs return to the implementer, and no local run overrides them.
- Missing, absent or unavailable CI, non-dependency skips, CI workflow/reusable-action changes and direct runner changes require an explicit PR and review-record warning, a graded Not verified item and `needs-human-review`; make no full-check-pass claim and no silent agent merge. No local full-test fallback is required. Any optional local run is reported separately, never overrides failed CI, and never claims that the exact-head CI gate passed. Until a project manually migrates its project-owned "Commands and checks" and "Full check" sections, its stricter existing rule remains binding.
- Never loosen a guard without saying so in the pull request. A guard that cannot run, load its code or read its config blocks.
- The screenshot publisher is limited to the lead/main session and the `implementer`, `code-reviewer` and `consistency-reviewer` roles through the exact `node .claude/agent-screenshots.mjs <pull request> <image>...` entry. Inspect every image immediately before publication; use regular files in a registered worktree with no links, previously-unused safe destination names, PNG/JPEG/GIF/WebP content with matching extensions at most 5 MiB each, and no account, secret or private data. Reviewers receive no file-edit or other git/GitHub write permission beyond their report and this publisher. This is a deliberate guard loosening, not a sandbox.
- The kit holds nothing of one project: that goes in the project's `.claude/agent-kit.json` and project file (`.claude/rules/agent-kit-project.md`), which `sync` never overwrites.
- The texts in `core/` are permission rules: dropping or softening one is loosening a guard.
- A file the installed code needs is listed in `FILES` in `adapters/claude/sync.mjs`, or, when only the Vibe adapter needs it, in `VIBE_FILES` in `adapters/vibe/sync.mjs`. Imports between those files are relative: the folders are copied as they are.
- No dependencies. Node 20 or later.
- Every change that reaches a project raises `version` in `package.json`; projects use `#main` by default for setup and manual updates, including when the target version is untagged. Tagged updates may use `#v<version>` when that tag exists. The same change adds its lines to `CHANGELOG.md`, under that version, newest first and short: what changes for a project and what it has to do. The lead of a project shows them when it offers the update.
- After changing what `sync` writes from (`core/`, `adapters/`, `version` in `package.json`), run `node bin/agent-kit.mjs sync .` and commit `.claude/` and `.vibe/` with the change: the focused sync checks (`node test/check-sync.mjs`, and `node test/check-vibe.mjs` with Vibe) fail while they differ. A session here runs the guards of the copy in the folder it was started in, so a synced change to them is in force there before its review.
- Changes reach `main` through a pull request. Never commit or push to it directly, never force-push.

## Review

Pull requests, review, levels, problems not handled, git and GitHub writes, merging and when a human must review: `.claude/rules/agent-kit.md` (the shared workflow) and `.claude/rules/agent-kit-project.md` (this repository's part, with what more needs a human here). Both are mandatory for every session, agent and tool. Claude Code loads them by itself; with any other tool, open both before you change a file, write to git or GitHub, review or merge. The role files in `.claude/agents/` are plain instructions any tool can follow.
