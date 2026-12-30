# Project file

This file is the project's: `agent-kit sync` created it and never rewrites it. It holds what the shared workflow (`{{workflow}}`) and the agent roles leave to the project. Fill in each section, write "None." where there is nothing, then delete the next line: while it is there, every change needs a human review.

Status: not filled in.

## Product

What this project builds, in a sentence, and what the user decides themselves (design, user experience).

## Commands and checks

How to verify a change: type check, lint, tests, and which to run after touching which files.

## Full check

The command the lead runs on a finished pull request, and which changes need it. Reviewers leave it to the lead. A CI run on the pull request's head commit stands in for the lead's run only if this section says so, naming the workflow file and every job that has to pass.

## Implementing

What else a change must bring with it (documents, generated files, screenshots and their sizes and folder), and how to run the app on a port of one's own.

An agent's worktree holds committed files only. List the gitignored ones it needs, such as env files and local data, in `.worktreeinclude` at the project's root: `.gitignore` syntax, copied into each new worktree.

## Correctness review

What `code-reviewer` looks for beyond the brief, bugs, missing checks and needless complexity.

## Project rules review

What `consistency-reviewer` checks: documents that must match the code, writing and design guides, domain rules.

## Human review and documentation

Anything more that needs a human, beyond the workflow's list. What counts as documentation besides Markdown (never code, data or anything that controls permissions).

## Lead

Pull request reports to run at start, after opening a pull request, after it is merged or handed over (scripts that write to GitHub also go in `leadOnlyScripts` in `{{config}}`). Changes that must be queued rather than run side by side, such as those rewriting the same generated file.

For each such report script, record the signature contract: on every invocation the lead constructs a new script-specific `AGENT_KIT_SIGNATURE` using the propagated `AGENT_KIT_SESSION_ID` and the script's independently verified model and effort, or independent `unknown` values, never the lead's model or effort. The trusted script must preserve line one and line two and only append the supplied signature after a blank line as the final Markdown line. This is an instruction-only contract, not guard enforcement; the lead does not read the script's posts. Migrate each script to read the two values and append the script-specific signature itself.
