# Project file

This file is the project's: `agent-kit sync` created it and never rewrites it. It holds what the shared workflow (`{{workflow}}`) and the agent roles leave to the project. Fill in each section, write "None." where there is nothing, then delete the next line: while it is there, every change needs a human review.

Status: not filled in.

## Product

What this project builds, in a sentence, and what the user decides themselves (design, user experience).

## Commands and checks

Map each affected file to its focused tests and run those after the last edit. Before every commit, also run `node --check` on each edited JavaScript file, the project's sync command when generated files change, and `git diff --check`; inspect `git status` and `git diff`. A full `npm test` before every commit is not required.

## Full check

Name the final full gate here and which changes need it. A non-CI local full check runs only if the change is one that needs it. Where CI stands in, name its workflow and every required job; every job named must succeed on the exact final head, repeated after every final-head or base update. Await pending jobs. Failed, timed-out, cancelled and dependency-skipped jobs return to the implementer, and no local run overrides them. Successful required exact-head CI remains merge-eligible through the normal human-review path.
Missing, absent or unavailable CI, non-dependency skips, CI workflow/reusable-action changes and direct runner changes require an explicit PR and review-record warning, a graded Not verified item and `needs-human-review`: no full-check-pass claim and no silent agent merge. "Workflow changes" means the CI workflow/repository-local reusable workflow or action, not `core/workflow.md`; each project file defines what counts as a direct runner change. No local full-test fallback is required. Any optional local run is reported separately, never overrides failed CI, and never claims that the exact-head CI gate passed.

## Implementing

What else a change must bring with it (documents, generated files, screenshots and their sizes and folder), and how to run the app on a port of one's own.

An agent's worktree holds committed files only. List only the gitignored ones it needs and your project permits, such as env files and local data, in `.worktreeinclude` at the project's root: `.gitignore` syntax, copied into each new worktree.

Binding project instructions and prohibitions override `.worktreeinclude`: protected files must not be listed, and listing a file does not authorize copying it. The copy command does not check project instructions or prohibitions; review the list before copying.

### Local test sign-ins

Optional: name each opted-in local test sign-in and its server, the source of the copy, and the gitignored local copy in this project file. Accept the additional narrow opt-in only for a local, gitignored copy of the user's own real data when the server is on this computer, there is no real account and no real password, the source is only read and never written, and nothing from the copy leaves this computer, including derived content such as screenshots, figures, logs, paths and aggregates. Existing commit/PR/comment/screenshot/private-data restrictions still apply; the existing project-named local test sign-in with no real password and no real data remains allowed, and this is not a general project-file power to loosen shared rules; no automatic deletion is required. No browser-profile, sync or online-service sign-in is allowed. In this rule, an online service is a service outside this computer. The project-named local test sign-ins are permitted because each server is on this computer, not because of an exception to the online-service ban; browser-profile and sync sign-in remain forbidden even for those local exceptions. Never launch Microsoft Edge; other Chromium launches still require a new empty throwaway `--user-data-dir` and `--disable-sync`. The runtime hook does not read the project file and does not enforce data locality, read-only sources or project configuration, and is not a sandbox.

## Correctness review

What `code-reviewer` looks for beyond the brief, bugs, missing checks and needless complexity.

## Project rules review

What `consistency-reviewer` checks: documents that must match the code, writing and design guides, domain rules.

## Human review and documentation

Anything more that needs a human, beyond the workflow's list. What counts as documentation besides Markdown (never code, data or anything that controls permissions).

## Lead

Pull request reports to run at start, after opening a pull request, after it is merged or handed over (scripts that write to GitHub also go in `leadOnlyScripts` in `{{config}}`). Only genuine technical dependencies wait; shared generated files may overlap under declared serial integration.
