# Changelog

For a project deciding whether to update: what changes for it and what it has to do. Newest first. Notes start after 0.4.1.

To take any update: install `#main` by default, or `#v<version>` for a tagged update when that tag exists; then run `npx --no agent-kit sync`, review the diff and commit what it wrote. A `lead` session started before keeps the old instructions.

## 0.35.0

- **#65 — honest Vibe guard-check failures:** when either guard trial does not start with `Blocked`, the Vibe lead now says the guards were not confirmed and reports the actual response or cause, including a timeout, missing Node or another guard-host failure, instead of guessing one of the four old configuration causes. The two-`Blocked` requirement and stop-without-tools rule are unchanged; no guard runtime behavior changes.
- **Update:** install `#main` by default, or `#v0.35.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote. Start a fresh `lead` session.

## 0.34.0

- **#151 — downstream sync review:** sync PRs review the applied configuration diff for provenance, project compatibility and local impact, rather than re-auditing the upstream implementation feature by feature. For the reviewed set of known issues relevant to the installed ref, applied diff or release notes, with the lead/reviewer's record of how that set was established, confirmed local impact blocks; confirmed no impact links the issue; unknown impact is Not verified and needs human review; if relevance cannot be established, the review remains Not verified/incomplete. This policy names no automation and grants no new write permission. Only a separate automation explicitly named in a project user's separate authorization may open a sync PR and run checks, and that authorization must name the exact already-pushed head produced through the existing lead/implementer flow. Only that named automation and head are excepted from the lead-only PR-opening rule. That automation never commits, pushes or merges. Commits and pushes remain with the authorized implementer, merges with the lead/main session, and implementer and guarded-tool prohibitions remain unchanged. Existing reviewer, exact-head CI and human-review rules remain. No launcher or runtime behavior changes.
- **Update:** install `#main` by default, or `#v0.34.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote. Start a fresh `lead` session.

## 0.33.0

- **#171 — narrow instruction-only rules loosening:** the shared Browsers rule and seeded project template now allow an additional project-file-named local test sign-in over a local, gitignored copy of the user's own real data, with no real account and no real password, a source that is only read and never written, and nothing from the copy leaves this computer, including derived content such as screenshots, figures, logs, paths and aggregates. The existing no-data test-sign-in exception remains. No browser-profile, sync or online-service sign-in is allowed. In this rule, an online service is a service outside this computer. The project-named local test sign-ins are permitted because each server is on this computer, not because of an exception to the online-service ban; browser-profile and sync sign-in remain forbidden even for those local exceptions. Other launch and commit/PR/comment/screenshot/private-data restrictions remain; no automatic deletion is required.
- **Update:** install `#main` by default, or `#v0.33.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote. Existing projects must manually add the optional `### Local test sign-ins` subsection from `core/project.md` to `.claude/rules/agent-kit-project.md` if they opt in, naming each sign-in/server, copy source and gitignored copy and accepting every stated boundary; `sync` never rewrites that file. Start a fresh `lead` session.

## 0.32.0

- **#83 part B — a new write to GitHub:** `node .claude/agent-screenshots.mjs <pull request> <image>...` lets the `lead` publish PNG, JPEG, GIF or WebP images (5 MiB each at most) from a worktree to `refs/screenshots/pr-<number>` of that open pull request, and prints the Markdown that embeds them. It commits and pushes as the app and only adds to the ref; `agent-gh.mjs` now also runs `git commit-tree` for it. The git guard refuses it to subagents. The clean-up deletes the ref three months after the pull request ends. No script can tell whether an image shows private data.
- **Update:** install `#main` by default, or `#v0.32.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session.

## 0.31.0

- **#130 part B2:** both leads run the persistent watch (`core/watch-cli.mjs`) instead of a shell loop or `core/watch.mjs`, which is removed: an item is pending until the lead acknowledges it, so a restart no longer skips one. `adapters/vibe/watch.mjs <repo> <since> <seen>` still works, as the persistent watch.
- **Update:** install `#main` by default, or `#v0.31.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session. A Claude Code `lead` already running keeps the old loop.

## 0.30.0

- **#83 part A — the clean-up may delete more:** the clean-up the `lead` runs at start now also deletes, on `origin`, `refs/screenshots/pr-<number>` once that pull request of this repository has been merged or closed for three UTC calendar months. Images embedded from such a ref in the pull request's comments then no longer display. It does so only on the commit it checked, never on a fork or an `origin` that pushes elsewhere, and leaves other names and whatever it cannot read. Nothing in the kit creates these refs yet.
- **Update:** install `#main` by default, or `#v0.30.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session. A project that already keeps its own refs of that exact form must move them first.

## 0.29.0

- **#130 part B1:** `sync` also installs `core/watch-poll.mjs`. The standalone `watch-cli.mjs` now polls GitHub: its `<repo> <since> <seen>` and `--resume` forms wait until the user writes or opens an issue (comments and issues independently, every page of open issues) instead of returning at once; pending items are replayed immediately. The lead's watch is unchanged until B2.
- **Update:** install `#main` by default, or `#v0.29.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session.

## 0.28.0

- **#157 — rules loosened narrowly:** local pre-commit verification now uses focused affected tests plus syntax, sync and diff checks instead of a mandatory full `npm test`; the exact-final-head `test (ubuntu-latest)` and `test (windows-latest)` CI jobs remain the merge gate. No local full-test fallback is required when CI is unavailable or cannot validate the change. Any optional local run is reported separately, never overrides failed CI, and never claims that the exact-head CI gate passed. Unavailable or unvalidated cases require an explicit warning, a graded Not verified item and human review. Existing projects must manually review and migrate their project-owned "Commands and checks" and "Full check" sections because `sync` never overwrites that file; until then the stricter existing rule remains binding. Start a fresh `lead` after updating (an existing lead keeps old instructions).
- **Update:** install `#main` by default, or `#v0.28.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session.

## 0.27.0

- **#81 — narrow instruction-only rules loosening:** the shared Browsers rule now says to sign into no real account (browser profile, sync or any online service), with the only exception a test sign-in the project file names, on a server on this computer, with no real password and no real data. All browser launch restrictions remain unchanged.
- **Update:** install `#main` by default, or `#v0.27.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote. A project may optionally name each local test sign-in in `.claude/rules/agent-kit-project.md`; start a fresh `lead` session after updating.

## 0.26.0

- **#130 part A:** `sync` installs a standalone persistent watch-state module and CLI with local Git-metadata state, exact-URL deduplication, replay and acknowledgement commands, atomic writes and fail-closed locking. Existing lead watch behavior is unchanged until part B; polling, retries, pagination and lead integration remain for B, and #130 stays open. State is per checkout/worktree, and items skipped before persistent state existed are not recovered.
- **Update:** install `#main` by default, or `#v0.26.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session (an existing lead keeps old instructions).

## 0.25.0

- **#137:** Binding project instructions and prohibitions override `.worktreeinclude`: protected files must not be listed, and listing a file does not authorize copying it. The README, seeded project file and Vibe lead now say this; the copy command does not check project instructions or prohibitions. No copying behavior changes. Existing projects must review their `.worktreeinclude` lists and project file, then start a fresh `lead` after updating.
- **Update:** install `#main` by default, or `#v0.25.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session (an existing lead keeps old instructions).

## 0.24.0

- **#136:** the `lead` uses full linked Markdown for issue and pull request references in terminal/chat output, including start/task lists, question notifications, status and handover/resume messages, and final reports: `[#<n>](https://github.com/<owner>/<name>/issues/<n>)` for issues and `[#<n>](https://github.com/<owner>/<name>/pull/<n>)` for pull requests, with `<owner>/<name>` equal to the repository owning each reference, not necessarily the current project. In displayed kit-update notes, kit-owned references use `fnb-software/agent-kit`, for example [#136](https://github.com/fnb-software/agent-kit/issues/136). GitHub-bound PR descriptions, review records, handover bodies and `Superseded by #<n>.` comments keep their existing formats; legacy `Resume from issue #<n>` input remains accepted.
- **Update:** install `#main` by default, or `#v0.24.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session (an existing lead keeps old instructions).

## 0.23.0

- **#127:** new or edited agent-written GitHub content must not add exact or derived session-context values, and internal compaction, capacity, exit/continue, queue, implementation and unrelated handover chatter stays in the terminal unless it directly concerns the issue or pull request. Fixed public kit thresholds are exempt only from the context-value ban; local diagnostics are exempt only from the context-value ban and remain local; aggregate PR token reports are exempt only from that ban, not the internal-chatter rule. Handover issue bodies/labels and `Superseded by #<new>` comments remain allowed. Existing historical and actual-configuration records remain preserved, reviewer verdicts and formal review records stay append-only, and slot accounting and pull-request-report no-read behavior are unchanged. These rules are instruction-only; no runtime enforcement changes.
- **Update:** install `#main` by default, or `#v0.23.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session (an existing lead keeps old instructions).

## 0.22.0

- **#133:** parallel feature branches are allowed with a declared serial integration order, exclusive branch/worktree ownership and a hard two-loop cap. Shared source, generated, version and changelog files may overlap; conflicts and integration-time edits require explicit resolution/regeneration and fresh review, with exact-final-head CI for overlapping/generated changes. Stacked PRs and release trains remain out of scope.
- **Update:** install `#main` by default, or `#v0.22.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session (an existing lead keeps old instructions).

## 0.21.0

- **#123:** new agent-written GitHub comments and issue/PR descriptions end after a blank line with a visible model, effort and opaque lead-session signature; unstated model/effort values are independently `unknown`. The labels are not verified runtime metadata or proof of different-model review; no retroactive signing.
- **Update:** install `#main` by default, or `#v0.21.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session (an existing lead keeps old instructions).

## 0.20.0

- **#141:** pull requests now state the expected size/complexity estimate, an explicit rescope trigger, what is out of scope and an observable definition of done. Leads stop oversized work to clarify, split or reduce scope and require your explicit decision for rollback; implementers and reviewers stay on scope, label out-of-scope findings **Not addressed**, and prefer removal of unnecessary code, text or features over added complexity.
- **Update:** install `#main` by default, or `#v0.20.0` once tagged; run `npx --no agent-kit sync`, review the diff and commit what it wrote, and start a fresh `lead` session (an existing lead keeps old instructions).

## 0.19.0

- **#92:** the lead-session clean-up deletes more leftover worktree folders. On Windows it also removes unregistered folders holding only subfolders and dangling links/junctions whose missing targets are inside that folder. Links are never followed; a folder with a file or any other link stays. Use `--dry-run` to preview the deletion.
- **#115:** the lead checks recorded context tokens on resume and before each new task or side-by-side loop: below 200,000 it continues; from 200,000 it asks before each new task and waits for your yes; from 300,000 it starts nothing new and hands over. With no number, it asks when the next task would take the count past 6 slots. Read-only Claude Code/Vibe `context.mjs` scripts read internal session transcripts/journals, **which hold the conversation**; only a `context: <n> tokens` or `context: unknown (<why>)` line is printed, and nothing is written. Vibe also reads role records and recent lead `meta.json` files to identify the session, plus `CURRENT` for the journal generation. Slots are taken when a task starts and kept afterward; each new session starts its slot count at zero, plus the started tasks it takes over that are neither merged nor closed. Only a compaction you explicitly request resets the count.
- **#4 / PR #119:** `sync` preflights five Claude entry-point paths before writing. Normal sync names every unmarked project-owned collision, exits 1 and writes nothing; deliberate `--overwrite` replaces and names them. Empty target arguments are rejected; managed BOM/CRLF files update normally. Projects with a collision must move, rename or delete their own file, or deliberately rerun with `--overwrite`.
- **#19 / PR #126:** **Rules loosened narrowly:** subagents may run one sole direct, literal Git Bash `git archive` read of a local repository, writing built-in tar to stdout. The whitelist covers literal revisions, default/explicit tar format, list mode, one literal `-C <dir>`, and plain literal post-`--` pathspecs. Main-session behavior is unchanged. PowerShell, wrappers/nested shells, assignments, pipelines/chains/redirection, dynamic forms, output/remote/exec options, non-tar formats and raw carriage returns are outside this narrow archive exception and follow the existing guard path. This is not a blanket refusal guarantee: known pre-existing PowerShell and `env -S` gaps remain in #124/#125, including possible output writes.
- **Update:** install `#main` by default, or `#v0.19.0` once tagged; run `npx --no agent-kit sync`, review and commit the diff, and start a fresh `lead` session (an existing lead keeps old instructions).

## 0.18.0

- With Vibe: `sync` replaces the built-in no-shell `explore` profile with a kit-managed read-only shell/`git`/`gh` research profile; skill reads remain available and `write_file`/`edit` stay disabled. This deliberately loosens the no-shell restriction, but is not a sandbox: shell writes the guards do not recognize remain possible. Live verification remains queued in #89.
- With Vibe: `implementer`, `implementer-paid` and `code-reviewer-paid` pin `thinking = "max"`; no other profile receives that pin. Check live `max` support, fallback and latency/token cost before relying on it.
- **Rules loosened narrowly:** read-only combined `git branch` flags are accepted, and option values no longer let branch creation bypass the guard.
- The two-reviewer rule now explicitly names the synced kit code and guards under `.claude/agent-kit/` and its config in `.claude/agent-kit.json`.
- A lead final report that asks a question or requests judgement now gives stand-alone decision context, including recommendation, tradeoffs, risks and links, without requiring the user to read the review record.
- **Update:** install `#main` by default, or `#v0.18.0` once tagged; run `npx --no agent-kit sync`, review and commit the diff, and start a fresh `lead` session.

## 0.17.0

- The lead now has a shared soft batch/context limit for Claude Code and Vibe: 🔴 blocking and 🟠 major work costs 2 slots, 🟡 minor work costs 1, and unlabelled or direct work costs 2. Completion alone does not release slots; handover and resume preserve the aggregate used/reserved weight and task states, and only explicit user-requested compaction resets the total to zero. There is no fixed six-slot or one-extra hard cap. Check actual context on resume and before every new task. At or above 50% but below 80%, offer compaction/handover and wait for your choice; at or above 80%, or when usage is unknown at the cap, start no new work. **Update and run `npx --no agent-kit sync`, then review the diff and commit what it wrote.** Live context reporting and compaction remain unverified; never compact without your explicit request.

## 0.16.0

- With Vibe: `sync` adds three agent files for a paid Mistral plan, `.vibe/agents/{implementer,code-reviewer,consistency-reviewer}-paid.toml`: the implementer on `mistral-5-0-nano`, the reviewers on `mistral-5-0-flash`. The three without `-paid` stay, as the free set. **Commit the new files.**
- The `lead` now runs `node .claude/agent-kit/adapters/vibe/plan.mjs` at start and takes the paid set only when Vibe records a paid plan; otherwise it takes the free set and warns you. The script reads one internal file of Vibe (`whoami_cache.json` in its home) and prints only `paid` or `free` and why.
- The `lead`'s file names no model any more: **select yours with `/model`** (Mistral 5 Flash, `mistral-5-0-flash`, on a paid plan; Mistral 5 Nano, `mistral-5-0-nano`, on a free one).
- **Rules loosened:** a change reviewed by the paid reviewers follows the same human-review rule as in Claude Code, so the Vibe lead may merge it without you. The free set keeps the old rule. A paid reviewer's verdict does not count for a change written on `mistral-5-0-flash`.
- Guards: the lead may start the three `-paid` agents, each with the rights of its role and no more.
- Without Vibe, nothing to do.

## 0.15.0

- Agent worktrees can have your gitignored env files and local data: **list them in a `.worktreeinclude` file** at the project's root (`.gitignore` syntax, only gitignored files are copied) and commit it. Without one, nothing changes. Claude Code copies them by itself; see "Local files in agent worktrees" in the README.
- With Vibe: the `lead` now runs `node .claude/agent-kit/adapters/vibe/worktree-files.mjs <worktree>` after `git worktree add`. It copies the listed files into that worktree, never over a file, nothing from outside the repository and nothing the worktree's branch does not ignore, and fails when a file cannot be copied. No guard rule changes, but it is a new command that writes files, which Vibe may ask you to approve.
- The project file is yours and is not rewritten: you may note the list under "Implementing" there.

## 0.14.0

- The `lead` (or the main session without one) now runs `node .claude/agent-cleanup.mjs` when its session starts. It **deletes**: empty folders under `.claude/worktrees/` that git no longer registers, `worktree-agent-*` branches with no commit missing from the base, and branches of merged pull requests still at the merged head, locally and on GitHub. The first run may delete many: `--dry-run` lists them first.
- It leaves a merged branch that GitHub protects or has rules on, that has been the base of a pull request, or that was merged from more than once. **Protect on GitHub any other long-lived branch** that a pull request has merged: it cannot be told from a task branch.
- On GitHub it deletes as the app, with `git push --force-with-lease` on the exact commit, so that a branch that moved stays.
- A new guard rule: subagents may run the script only with `--dry-run`.
- Commit `.claude/agent-cleanup.mjs` with the rest of what `sync` writes. The script needs `gh` and a GitHub `origin` to delete branches; without them it only removes the empty folders.

## 0.13.0

- Setup and manual updates now default to `#main`, including for an untagged target; tagged updates remain supported as `#v<version>` when a tag is published, so the README ref need not change on each release.
- A fresh or existing project installs `#main`, runs `npx --no agent-kit sync`, reviews the diff and commits what it wrote. Automatic update offers remain tag-based; untagged updates are manual.

## 0.12.0

- With Vibe: the `lead`'s check that its guards run takes only an answer starting with `Blocked` for a refusal, and calls no other tool unless both trial calls get one. It is still an instruction, not a barrier.
- Without Vibe, nothing to do.

## 0.11.0

- The `lead` shows these notes when it offers an update (from the update after this one: the offer is made by the version you already have).
- Nothing to do.

## 0.10.0

- With `"tools": ["vibe"]`: `sync` also writes a Mistral Vibe `lead` (`.vibe/agents/lead.toml`). It has not been run live as a whole loop.
- With Vibe: its main `lead` session is limited by a hook (no `write_file` or `edit`, no web, MCP or connector tools, only the kit's subagents and `explore`). So is a main session that no role record names, and any agent of yours named `lead`.
- Without Vibe, nothing to do.

## 0.9.0

- A CI run on the pull request's head commit may stand in for the `lead`'s full check. This loosens a rule, and only where your project file asks for it.
- To use it, name the workflow and every job that has to pass under "Full check" in `.claude/rules/agent-kit-project.md`. Otherwise nothing to do.

## 0.8.0

- With Vibe: `sync` adds the `implementer` and the two reviewers as Vibe agents and a fourth hook, which records each session's agent in `~/.agent-kit/vibe-sessions/`. These three subagents get the rights of their Claude Code namesakes, where every Vibe subagent only read git and `gh` before. A subagent without a role, or a forked or rewound session, can no longer use `write_file` or `edit`.
- The shared rules gain one exception, for Vibe's reviewers only: only while your plan serves no second model in Vibe, they may run on the model that wrote the change, and every change they review needs your review. On a plan that serves one, their verdicts do not count as the required review: the change is reviewed in Claude Code.
- Without Vibe, nothing to do.

## 0.7.0

- Every `queued` or `backlog` issue carries one severity label (`🔴 blocking`, `🟠 major`, `🟡 minor`). At start, the `lead` adds the missing ones to your open issues, and creates the labels.
- Nothing to do.

## 0.6.0

- A project may also run the three guards in Mistral Vibe: add `"tools": ["vibe"]` to `.claude/agent-kit.json`. A kit older than 0.6.0 refuses that key.
- The Vibe guards run only when Vibe is started in the project's root folder and that folder is trusted: otherwise there are none.
- For every project, with or without the key: the shared rules now also cover any other agent tool it uses. A change to that tool's hooks or settings takes two reviewers, and a change in its folder needs your review.
- Without the key, `sync` writes for Claude Code only. Nothing to do.

## 0.5.0

- **Claude Code 2.1.332 or later is required**, for everyone who works in the project: have them update. An older one leaves the shell commands embedded in skills unguarded.
- The guards now also judge those commands, so one that they would refuse in a tool call no longer runs.
- `sync` adds `PreSkillShellCommand` entries to `.claude/settings.json`. It stops, writing nothing, if yours has that key in another shape than a list of `{ matcher, hooks }`.
