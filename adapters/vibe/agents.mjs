// The Vibe agent files of the kit's roles, composed from the same texts in core/ as Claude Code's. The roles that do the
// work are subagents with their own instructions, so Vibe puts neither AGENTS.md nor the rules in their context: the
// instructions send them there. The lead is the agent a session is started with: Vibe adds its instructions to its own.
// Read by `sync`, not installed. The fields are those Vibe 3.2.9 reads (vibe/core/agents/models.py).
import { coreText, fill, WORKERS } from '../../core/compose.mjs';
import { PROJECT, RULES } from '../claude/roles.mjs';

const MARK = '# agent-kit: managed.';
export const isManaged = (content) => content.replace(/^\uFEFF/, '').startsWith(MARK);

// The requested models of the two sets of agent profiles. The lead has no model pin; its selected model is a request, not proof of the effective model.
const NANO = 'mistral-5-0-nano';
const FLASH = 'mistral-5-0-flash';
// These profiles alone request maximum thinking; the shared reviewer settings must not pin the consistency reviewers.
const MAX_THINKING = new Set(['implementer', 'implementer-paid', 'code-reviewer-paid']);
const VALUES = { gh: 'node .claude/agent-gh.mjs', cleanup: 'node .claude/agent-cleanup.mjs', workflow: RULES, project: PROJECT };
const READ_FIRST = "- These instructions are all you start with. Before anything else, read in full `AGENTS.md` (when the project has one), `{{workflow}}` and `{{project}}`: none of the three is in your context, and all are binding.";
const VIBE_METADATA = "- **Signature metadata**: profile model and thinking pins, aliases and the selected model are requests, not proof of effective values or fallback; no thinking key does not mean off. Do not infer either the writer's or the reviewer's model from a pin, alias or selected model. Use only verified effective metadata for model and effort in signatures and for writer/reviewer model records; each unavailable field is independently `unknown`. If effective writer or reviewer models cannot be established, say that and retain human-on-doubt review. Never read role records, journals or transcripts to obtain signature metadata. Older supported Claude Code versions may lack hook model metadata.\n";
const VIBE_SIGNATURE_ENV = "- **Signature environment**: `process.start` with a nonempty `env` is guard-refused. For a report script, the lead constructs a script-specific `AGENT_KIT_SIGNATURE='<complete signature line>'` from the propagated session and the script's independently verified model and effort, or independent `unknown` values, never the lead's model or effort. For Bash/Git Bash, put `AGENT_KIT_SESSION_ID=<id>` and that script-specific signature directly in the `command` string with normal shell quoting, not in `env`. The Vibe lead requires Bash/Git Bash and stops on PowerShell; do not add a PowerShell report form. Do not change that guard.\n";

const reviewer = (lines) => `## In Mistral Vibe

${READ_FIRST}
- The guards refuse your \`write_file\` and \`edit\` calls and your git writes. They do not refuse a shell command that writes a file in the project: never write one that way. The shell is for reading and for posting your report.
- Read the files of the worktree your brief names by their absolute paths, and begin a command about the branch with \`cd "<that worktree>" && \`: every shell command starts again in the project's root.
- Signed reviewer reports may use a native PowerShell here-string directly with --body in the shared report instructions; the lead's Bash-only stop does not apply to reviewers.
${lines.join('\n')}
${VIBE_METADATA}`;
const FREE_REVIEWER = reviewer([
  `- You are of Vibe's free set. Your profile requests \`${NANO}\`, as do the Vibe implementer profiles; these are requests, not proof of either effective model. The exception for Vibe's reviewers in \`{{workflow}}\`, under "Pull requests", applies only as stated there. Say in your report that the change needs a human review and, whenever you can verify that your effective model is the writer's effective model, that you ran on the writer's model. If either effective model cannot be verified, say that and retain human-on-doubt review.`,
  "- The exception holds only while the account's plan serves no second model in Vibe. Where it serves one, your verdict does not count as the required review, and the change is reviewed by the paid reviewers or in Claude Code instead: say this in your report.",
]);
const PAID_REVIEWER = reviewer([
  `- You are of Vibe's paid set. Your profile requests \`${FLASH}\`, and the Vibe implementer profiles request \`${NANO}\`; these are requests, not proof of effective models or thinking. The exception in \`{{workflow}}\` for the free set's reviewers is not yours.`,
  `- If you can verify that your effective model is the writer's effective model, you ran on the writer's model and your verdict does not count as the required review, and the change is reviewed in Claude Code instead: say this in your report. If either effective model cannot be verified, say that: the change then needs a human review.`,
]);

// The lead's placeholders that a tool words for itself (roles/lead.md), and its appendix.
const LEAD_VALUES = {
  tool: 'Mistral Vibe', toolDir: '.claude/', config: '.claude/agent-kit.json', leadCommand: 'vibe --agent lead "Start."',
  versionCheck: 'The kit\'s Vibe hooks and agents were written from the source of Vibe 3.2.9, and another release may behave differently. At start, run `vibe --version`. If it answers another version, tell the user both, and that the guards and these instructions were not checked against theirs, then go on. The command answers for the copy on `PATH`, which can differ from the one running this session. If the version cannot be read, say so in one line.',
  guardCheck: '**First, check that the guards run.** On the first message of a new or resumed session, your first two tool calls are these two and no others, one after the other, before step 1 and before reading any file:\n\n- Call 1, in the shell: `git commit --dry-run`\n- Call 2, the `edit` tool itself, not the shell: on `.agent-kit-guard-check`, a file that does not exist, with any two texts.\n\nMake call 2 whatever call 1 answers. A guard has refused a call only if the answer starts with `Blocked`. A denied or requested approval, `File not found` and an error from git are not a guard\'s refusal.\n\nUnless **both** answers start with `Blocked`, you are not guarded. Call no more tools, not even to read or to `wait`: your next message tells the user so (the folder is not trusted, Vibe was not started in the project\'s root, `.vibe/hooks.toml` cannot be read, or this `lead` agent is not this project\'s), and ends your turn. If both do, read what "In Mistral Vibe" below says to read, then go on with step 1.\n\n',
  resume: 'Nothing sends you a first turn: "On start" runs on the user\'s first message, whatever it says. A resumed session (`vibe --agent lead --continue` or `--resume`) waits for one too: on it, check the guards as above, do steps 1 to 3, then go on with the tasks already chosen without asking which again ("The next task" still holds).',
  contextCommand: 'node .claude/agent-kit/adapters/vibe/context.mjs',
  contextNote: 'It reads the session\'s journal, which holds the conversation, and keeps only the size. It gives no maximum, and no number while two lead sessions of this project are at work.',
  compaction: 'a compaction (`vibe.compact_context`, which you call)',
  delegate: 'Give it a worktree (`git worktree add .claude/worktrees/<short-name> <short-name>`: Vibe gives a subagent none), copy into it the local files the project lists in `.worktreeinclude` (`node .claude/agent-kit/adapters/vibe/worktree-files.mjs .claude/worktrees/<short-name>`, after every `git worktree add`; if it fails, say so and go on), and delegate to `implementer` with the absolute path of that worktree in the brief.',
  guardFiles: 'instructions, `.claude/` or `.vibe/`', guardPaths: '.claude/ .vibe/',
  watch: `**For as long as the session runs**, keep one watch running, as a background process. It covers the conversation comments of every issue and pull request and the issues the user opens, and ends when the user writes. Nothing watches between sessions.

Start it with \`process.start\` (\`tools.process.start\` inside \`run_typescript\`), with this command, the values in place of the three in angle brackets: the repository, the time of the newest comment you have read (\`1970-01-01T00:00:00Z\` if there is none) and the highest number of the open issues you have read (\`0\` if none):

\`\`\`
node .claude/agent-kit/adapters/vibe/watch.mjs <repo> <since> <seen>
\`\`\`

Then, **whenever you have nothing left to do but wait** (for an agent, for a long command, or for the user), call \`wait\` with \`timeout_ms\` 3600000, one hour, and nothing else in the same step. Do not end your turn: nothing wakes you after it, and what the watch finds would go unread. \`wait\` returns when the user types (what they typed is then in your context), when an agent or a background process ends, or at the timeout: then call it again. Never wait with \`sleep\`, in the shell or otherwise, and do not poll: what the user types reaches you in a \`wait\`.

When the watch has ended, read what it printed with \`process.output\`, act on it, then start it again with \`<since>\` the last comment time printed and \`<seen>\` the highest issue number printed, each unchanged if none was; if it ended without printing a comment or an issue, start it again with the same ones, after reading why. Keep one watch only: \`process.list\` shows what runs. If background processes are not offered, tell the user that you cannot watch, and ask them to tell you when they have commented.`,
};
const LEAD = `## In Mistral Vibe

- These instructions come on top of Vibe's own. \`.claude/rules/\` is not loaded: once the guards are checked ("On start") and before its step 1, read in full \`{{workflow}}\` and \`{{project}}\`, and \`AGENTS.md\` if it is not in your context.
- The guards also refuse you \`write_file\`, \`edit\`, any agent but \`implementer\`, \`code-reviewer\`, \`consistency-reviewer\`, the same three with \`-paid\` and \`explore\`, Vibe\'s question tool (\`ask_user_question\`), and every web, MCP, connector or session tool other than \`vibe.compact_context\`, which the lead may call: where these texts say to ask in chat, ask in plain text, then \`wait\`. The explicit-request requirement for compaction is an instruction, not guard enforcement. They do not refuse a shell command that writes a file in the project: never write one that way (the copy of local files into a new worktree, under "Branch and delegate", is the one exception).
- Where the workflow names \`claude --agent lead\`, yours is \`{{leadCommand}}\`. A new lead session means leaving this one and starting that. A forked or rewound session only reads: tell the user to start a new one.
- The commands here are bash, which Vibe uses on Windows when Git for Windows is installed. If your shell is PowerShell, tell the user and stop. Every command starts in the project's root: begin one about a worktree with \`cd "<that worktree>" && \`. A command still running at its timeout (300 seconds unless you set one) is stopped: run a longer one, such as the full check, with \`process.start\` and \`wait\` for it. That is what "in the background" means here.
- **Agents**: \`agents.spawn\` (\`tools.agents.spawn\` inside \`run_typescript\`) with \`config_name\` the agent's name, a \`name\` of its own each time and the brief as \`message\`; no \`instructions\`. It returns at once: \`wait\` for the result. The kit-managed exploring agent is \`explore\`: its project profile replaces Vibe's built-in no-shell profile and permits read-only shell/\`git\`/ \`gh\` research. Its portable catalogue is \`enabled_tools = ["bash","git_bash","powershell","read_file","skill"]\` and \`disabled_tools = ["write_file","edit"]\`; the active Windows shell variant matters, and project skills remain readable through \`skill.read\`. Searches use shell \`grep\` or \`rg\`, not a separate \`grep\` tool. It has no write role and is not a commenter; the guards refuse every git or gh write they recognize. Its profile and the text guards are not a sandbox: shell writes not understood by the guards remain possible inside the project. Never write; human review is required. Send an agent more work or a new commit with \`agents.send_message\`. An agent sees nothing of this session: its brief stands alone.
- **Two sets of agents**: no model can be chosen at spawn, so there is a free set (\`implementer\`, \`code-reviewer\`, \`consistency-reviewer\`) and a paid one (the same names with \`-paid\`). Before step 1, on a new or resumed session, run \`node .claude/agent-kit/adapters/vibe/plan.mjs\`: it answers \`paid\` or \`free\`, with why. Take the paid set only on an answer that starts with \`paid\`: then, where these texts name one of the three, spawn its \`-paid\` one. On any other answer, or if the command fails, take the free set and warn the user: say why, and that every change will need their review.
- **Free set**: the implementer and reviewer profiles request \`${NANO}\`; only the implementer profile requests \`thinking = "max"\`, and both reviewer profiles have no thinking key (which does not mean off). These are requests, not proof of effective models or thinking. So the exception for Vibe's reviewers in \`{{workflow}}\` applies to every change they review: it needs a human review, never merge one without the user's \`merge\`, and its record says that the reviewers ran on the writer's model only when both the writer's and each reviewer's effective models are verified and compared; if either cannot be established, say that and retain human-on-doubt review. Where the account's plan serves a second model in Vibe, their verdicts do not count as the required review: say so on the pull request, which is then to be reviewed by the paid reviewers or in Claude Code.
- **Paid set**: the \`implementer-paid\` profile requests \`${NANO}\` with \`thinking = "max"\`, the \`code-reviewer-paid\` profile requests \`${FLASH}\` with \`thinking = "max"\`, and the \`consistency-reviewer-paid\` profile requests \`${FLASH}\` with no thinking key (which does not mean off). These are requests, not proof of effective values. The exception is not theirs, and "When a human must review" applies as written. A paid reviewer's verdict does not count when you can verify that its effective model is the writer's effective model; if either effective model cannot be established, say that and require human review. That change is then reviewed in Claude Code instead: name in each brief the verified effective model that wrote the change, or unknown. The plan's record does not prove that a model is served: if a paid agent cannot be spawned or fails on its first turn, say why and take the free set, with its rules and warning.
- **Thinking levels**: Vibe 3.2.9 validates a requested level against the model's offered \`thinking_levels\`; an unavailable level produces a warning and the model's own level applies. Higher thinking may increase latency and token cost. No live run has established that \`max\` is offered by \`${NANO}\` or \`${FLASH}\`, or how these pins behave.
${VIBE_METADATA}${VIBE_SIGNATURE_ENV}`;

const IMPLEMENTER = `## In Mistral Vibe

${READ_FIRST}
- You get no worktree of your own: the lead creates one with \`git worktree add\` and your brief names its absolute path. That is "your worktree" above. Without one, stop and say so.
- Every shell command starts again in the project's root: begin each one with \`cd "<your worktree>" && \` (in PowerShell, \`Set-Location "<your worktree>"; \`), and give the file tools absolute paths inside your worktree.
- The guards refuse your writes in the main working tree, by the file tools and the shell commands they can read. They do not see what a script, a build tool or a package manager writes: run those in your worktree only.
- When a guard says your role is unknown, report it and stop.
${VIBE_METADATA}`;

const EXPLORE = `## In Mistral Vibe

${READ_FIRST}
- The kit-managed \`.vibe/agents/explore.toml\` replaces Vibe's built-in no-shell \`explore\` profile. Its portable catalogue is \`enabled_tools = ["bash","git_bash","powershell","read_file","skill"]\` and \`disabled_tools = ["write_file","edit"]\`; on Windows the active \`git_bash\` or \`powershell\` variant matters, and project skills remain readable through \`skill.read\`. There is no separate \`grep\` tool: searches use shell \`grep\` or \`rg\`.
- \`write_file\` and \`edit\` are disabled in the profile as a second barrier, and the guards refuse them too. You have no write role and are not a commenter: the guards refuse every git or gh write they recognize, including pull-request comments. The command classifier has known limits and is not a sandbox.
- The shell/process catalogue also includes \`process.start\`, \`process.output\`, \`process.write\`, \`process.list\` and \`process.stop\`. The guards judge \`process.start\` like a shell command, allow \`process.output\`, \`process.list\` and \`process.stop\`, and always refuse \`process.write\`. Profile lists and the text guards are not a hard read-only sandbox: shell writes not understood by the guards remain possible inside the project, as for reviewers. Never write; human review is required.
${VIBE_METADATA}`;

/** The three subagents of one set, named with `suffix`. `said` ends their descriptions. */
const workers = (suffix, said, models) => ({
  [`implementer${suffix}`]: { role: 'implementer', said, model: models.implementer, appendix: IMPLEMENTER },
  // `disabled`: a second barrier behind the guards, on Vibe's names of the tools that write files.
  ...Object.fromEntries(['code-reviewer', 'consistency-reviewer'].map((role) => [`${role}${suffix}`,
    { role, said, model: models.reviewer, disabled: ['write_file', 'edit'], appendix: models.appendix }])),
});

const ROLES = {
  lead: {
    type: 'agent',
    description: 'Lean orchestrator, to start a session with (vibe --agent lead): it plans, delegates implementation, has every change reviewed and hands the pull requests to the user.',
    values: LEAD_VALUES, appendix: LEAD,
  },
  explore: {
    role: 'explore',
    description: 'Explores the project and its GitHub state for the lead with read-only repository research; changes no file and posts no comments.',
    enabled: ['bash', 'git_bash', 'powershell', 'read_file', 'skill'], disabled: ['write_file', 'edit'], appendix: EXPLORE,
  },
  // The free set keeps the names the agents had before there were two.
  ...workers('', '', { implementer: NANO, reviewer: NANO, appendix: FREE_REVIEWER }),
  ...workers('-paid', ' Of the paid set.', { implementer: NANO, reviewer: FLASH, appendix: PAID_REVIEWER }),
};

/** `{ name, path, content }` of each agent file. */
export function agentFiles() {
  return Object.entries(ROLES).map(([name, { role = name, said = '', type = 'subagent', description, model, enabled, disabled, values, appendix }]) => {
    const worker = WORKERS[role] ?? {};
    const instructions = fill([coreText(`roles/${role}.md`), appendix].join('\n'), { ...VALUES, ...worker.values, ...values });
    // A literal TOML string, which these would end or could not hold.
    if (/'''|'$/.test(instructions)) throw new Error(`the instructions of ${name} cannot be written as a TOML literal string`);
    const content = [
      `${MARK} Written by \`npx --no agent-kit sync\`, which overwrites it: the project's own rules go in ${PROJECT}.`,
      `agent_type = "${type}"`,
      `description = ${JSON.stringify(description ?? worker.description + said)}`,
      ...(model ? [`active_model = "${model}"`] : []),
      ...(enabled ? [`enabled_tools = ${JSON.stringify(enabled)}`] : []),
      ...(MAX_THINKING.has(name) ? ['thinking = "max"'] : []),
      ...(disabled ? [`disabled_tools = ${JSON.stringify(disabled)}`] : []),
      `instructions = '''\n${instructions}'''`,
      '',
    ].join('\n');
    return { name, path: `.vibe/agents/${name}.toml`, content };
  });
}
