# Repository Guidelines

A shared agent workflow that other projects install from git and sync into themselves (`README.md`).

## Layout

- `core/`: tool-neutral: the guard rules, the command reader, the project config, the GitHub App wrapper. Nothing here reads a tool's hook input.
- `adapters/claude/`: Claude Code: the hook entry points around the rules, and `sync.mjs`. Another tool gets a folder of its own beside it.
- `bin/agent-kit.mjs`: the command.
- `test/`: the checks. The guard checks sync a throwaway project and run the hooks as installed.

## Rules

- `npm test` (about a minute) before every commit; add a case for any behaviour you add or change.
- Never loosen a guard without saying so in the pull request. A guard that cannot run, load its code or read its config blocks.
- The kit holds nothing of one project: that goes in the project's `.claude/agent-kit.json`, which `sync` never overwrites.
- A file the installed code needs is listed in `FILES` in `adapters/claude/sync.mjs`. Imports between those files are relative: the folders are copied as they are.
- No dependencies. Node 20 or later.
- Every change that reaches a project raises `version` in `package.json`; projects install a tag, `v<version>`.
- Changes reach `main` through a pull request. Never commit or push to it directly, never force-push.

## Review

As in rugby-career's `AGENTS.md`, "How changes ship".

- Every pull request is reviewed by a model other than the one that wrote it, each reviewer posting its own report as a comment. A change to documentation alone has one reviewer (consistency); anything else has two (correctness, and consistency), as do instructions on review, merging, git and `gh` writes or tool permissions. When in doubt, two.
- Each finding, and each thing not verified or not addressed, is 🔴 **Blocking**, 🟠 **Major** or 🟡 **Minor**.
- A human must review, and only their `merge` merges:
  - always, a change to a guard or to what it relies on: `core/`, `adapters/`, `bin/`, `package.json`, `AGENTS.md`, or a check removed, skipped or loosened;
  - and whenever there is doubt: a reviewer asks, a finding is dismissed or left open, something is not verified, a check fails or cannot run, or an agent made a choice its brief left open.
- Otherwise, such as a README corrected to match the code or a stricter check, a reviewed change can be merged.
