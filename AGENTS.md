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
