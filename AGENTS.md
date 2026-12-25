# Repository Guidelines

A shared agent workflow that other projects install from git and sync into themselves (`README.md`).

## Layout

- `core/`: tool-neutral: the guard rules, the command reader, the project config, the GitHub App wrapper, the shared rules (`workflow.md`), the agents' texts (`roles/`) and the project file's template (`project.md`). Nothing here reads a tool's hook input, and the texts name a tool only through `{{...}}` placeholders.
- `adapters/claude/`: Claude Code: the hook entry points around the rules, the agents' frontmatter and tool-specific lines (`roles.mjs`), and `sync.mjs`. Another tool gets a folder of its own beside it.
- `bin/agent-kit.mjs`: the command.
- `test/`: the checks. The guard checks sync a throwaway project and run the hooks as installed.

## Rules

- `npm test` (about a minute) before every commit; add a case for any behaviour you add or change.
- Never loosen a guard without saying so in the pull request. A guard that cannot run, load its code or read its config blocks.
- The kit holds nothing of one project: that goes in the project's `.claude/agent-kit.json` and project file (`.claude/rules/agent-kit-project.md`), which `sync` never overwrites.
- The texts in `core/` are permission rules: dropping or softening one is loosening a guard.
- A file the installed code needs is listed in `FILES` in `adapters/claude/sync.mjs`. Imports between those files are relative: the folders are copied as they are.
- No dependencies. Node 20 or later.
- Every change that reaches a project raises `version` in `package.json`; projects install a tag, `v<version>`.
- Changes reach `main` through a pull request. Never commit or push to it directly, never force-push.

## Review

- Every pull request is reviewed by a model other than the one that wrote it, each reviewer posting its own report as a comment. A change to documentation alone has one reviewer, for correctness and these rules. Anything else has two, one for correctness and one for the rules, as do instructions on review, merging, git and `gh` writes or tool permissions. When in doubt, two.
- Each finding, and each thing not verified or not addressed, is 🔴 **Blocking**, 🟠 **Major** or 🟡 **Minor**.
- A human must review, and only their `merge` merges, for any one of these, judged by what the diff does:
  - a change to a guard or to what it relies on: `core/`, `adapters/`, `bin/`, `package.json`;
  - a change to `AGENTS.md`, `.claude/`, CI or secrets, or a check removed, skipped or loosened;
  - a change to dependencies, the build or how the kit is published or installed;
  - a new architectural decision, or a change to the format of a project's config;
  - doubt: a reviewer asks, a finding is dismissed or left open, something is not verified, a check fails or cannot run, an agent made a choice its brief left open, or the user asked to see it.
- Without any of these, such as a README corrected to match the code or a new or stricter check, a reviewed change can be merged. When unsure, it needs a human.
