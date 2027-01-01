# Project file

This file is the project's: `agent-kit sync` created it and never rewrites it. It holds what the shared workflow (`.claude/rules/agent-kit.md`) and the agent roles leave to the project. `AGENTS.md` is binding too.

## Product

The agent kit itself: a shared agent workflow that other projects install from git and sync into themselves. Its users are those projects, with the people and agents working in them. What agents may do, the rules they follow and what a project must configure are the user's to decide.

## Commands and checks

Map each affected file to its focused test: `test/check-git.mjs` for Git/gh rules, `test/check-browser.mjs` for browser rules, `test/check-project.mjs` for project/ownership guards, `test/check-sync.mjs` for sync, shared rules and generated Claude files, `test/check-watch-state.mjs` for watch state, `test/check-cleanup.mjs` for clean-up, `test/check-vibe.mjs` for Vibe rules and generated files, and `test/check-time.mjs` for full-suite timing. Run the corresponding `node test/<name>.mjs` command after the last edit.
Before every commit, also run `node --check` on each edited JavaScript file, `node bin/agent-kit.mjs sync .` when generated files change, and `git diff --check`, then inspect `git status` and `git diff`. A full `npm test` before every commit is not required.

## Full check

The merge gate is workflow `test.yml`, jobs `test (ubuntu-latest)` and `test (windows-latest)`, both successful on the exact final head, repeated after every final-head or base update. Pending jobs are awaited. Failed, timed-out, cancelled and dependency-skipped jobs return to the implementer, and no local run overrides them. Successful required exact-head CI remains merge-eligible through the normal human-review path.
Missing, absent or unavailable CI, non-dependency skips, CI workflow/reusable-action changes and direct runner changes require an explicit PR and review-record warning, a graded Not verified item and `needs-human-review`; never claim a full check passed or silently merge. No local full-test fallback is required. Any optional local run is reported separately, never overrides failed CI, and never claims that the exact-head CI gate passed. "Workflow changes" means the CI workflow/repository-local reusable workflow or action, not `core/workflow.md`; a direct runner is a change to the package.json test script, `test/all.mjs` or `test/verdict.mjs`; a version-only package edit or ordinary check-file edit is not one. Until this project manually migrates its old project-owned sections, its stricter existing rule remains binding.

## Implementing

- What `AGENTS.md` ties to a change under "Rules": a test case, `FILES`, the version, its `CHANGELOG.md` lines, the synced `.claude/` and `.vibe/`.
- `README.md` when what it says changes: what the kit holds, setup, what `sync` writes, the config, the guards.
- There is no app to run and no screenshot to take.

## Correctness review

- A guard: a command it should refuse that now passes, or an ordinary one it now refuses, in Bash and PowerShell, on Windows and elsewhere. A loosening the description does not say.
- `sync`: a project's own file or setting overwritten or lost; a project on the previous version broken by the update (its config, settings or agents).

## Project rules review

- `README.md` matches what the kit does.
- The "Rules" of `AGENTS.md`, above all: the version raised for a change that reaches a project, nothing of one project in the kit, no dependencies.
- The texts in `core/` name a tool only through `{{...}}` placeholders.

## Human review and documentation

Beyond the workflow's list, a human must review:

- a change to a guard or to what it relies on: `core/`, `adapters/`, `bin/`, `package.json`;
- a change to how the kit is published or installed;
- a new architectural decision;
- a change to the format of a project's config.

Documentation is Markdown only, and the Markdown in `core/` is not documentation: it controls permissions.

## Lead

- No pull request reports.
- No publishing by default. Creating a release tag `v<version>` is optional and comes after a handover; otherwise it is created only when the user asks for it.
- For this repository, each batch declares its integration order in the existing handover/task order, keeps branch/worktree ownership exclusive and runs at most two active implementation/review loops; independent work starts when a slot is free, only genuine technical dependencies wait, and shared source, generated, version or changelog files may overlap. Merge one PR at a time in that order from separate feature branches based on the base, never stacked PRs or a release train.
- The GitHub App is `fnb-gh-agents`.
- The GitHub App lacks the `workflows` permission; when `agent-gh.mjs` acts as the app, an agent push changing `.github/workflows/` is refused, so the owner must push them. If it falls back to the user account, that account’s permissions apply.
