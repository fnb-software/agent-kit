// The Vibe agent files of the roles that do the work, composed from the same texts in core/ as Claude Code's. Each is a
// subagent with its own instructions, so Vibe puts neither AGENTS.md nor the rules in its context: the instructions send
// it there. Read by `sync`, not installed. The fields are those Vibe 3.2.9 reads (vibe/core/agents/models.py).
import { coreText, fill, WORKERS } from '../../core/compose.mjs';
import { PROJECT, RULES } from '../claude/roles.mjs';

const MARK = '# agent-kit: managed.';
export const isManaged = (content) => content.replace(/^\uFEFF/, '').startsWith(MARK);

const VALUES = { gh: 'node .claude/agent-gh.mjs', workflow: RULES, project: PROJECT };
const READ_FIRST = "- These instructions are all you start with. Before anything else, read in full `AGENTS.md` (when the project has one), `{{workflow}}` and `{{project}}`: none of the three is in your context, and all are binding.";

const REVIEWER = `## In Mistral Vibe

${READ_FIRST}
- The guards refuse your \`write_file\` and \`edit\` calls and your git writes. They do not refuse a shell command that writes a file in the project: never write one that way. The shell is for reading and for posting your report.
- Read the files of the worktree your brief names by their absolute paths, and begin a command about the branch with \`cd "<that worktree>" && \`: every shell command starts again in the project's root.
- Your model is \`mistral-5-0-nano\`, the Vibe implementer's too: the exception for Vibe's reviewers in \`{{workflow}}\`, under "Pull requests". Say in your report that the change needs a human review and, whenever \`mistral-5-0-nano\` wrote it (Vibe's implementer, or a main session on that model), that you ran on the writer's model; if you cannot tell which model wrote it, say that.
- The exception holds only while the account's plan serves no second model in Vibe. Where it serves one, your verdict does not count as the required review until the kit gives you another model, and the change is reviewed in Claude Code instead: say this in your report.
`;

const ROLES = {
  implementer: {
    model: 'mistral-5-0-nano',
    appendix: `## In Mistral Vibe

${READ_FIRST}
- You get no worktree of your own: the lead creates one with \`git worktree add\` and your brief names its absolute path. That is "your worktree" above. Without one, stop and say so.
- Every shell command starts again in the project's root: begin each one with \`cd "<your worktree>" && \` (in PowerShell, \`Set-Location "<your worktree>"; \`), and give the file tools absolute paths inside your worktree.
- The guards refuse your writes in the main working tree, by the file tools and the shell commands they can read. They do not see what a script, a build tool or a package manager writes: run those in your worktree only.
- When a guard says your role is unknown, report it and stop.
`,
  },
  // A second barrier behind the guards, on Vibe's names of the tools that write files.
  'code-reviewer': { model: 'mistral-5-0-nano', disabled: ['write_file', 'edit'], appendix: REVIEWER },
  'consistency-reviewer': { model: 'mistral-5-0-nano', disabled: ['write_file', 'edit'], appendix: REVIEWER },
};

/** `{ name, path, content }` of each agent file. */
export function agentFiles() {
  return Object.entries(ROLES).map(([name, { model, disabled, appendix }]) => {
    const instructions = fill([coreText(`roles/${name}.md`), appendix].join('\n'), { ...VALUES, ...WORKERS[name].values });
    // A literal TOML string, which these would end or could not hold.
    if (/'''|'$/.test(instructions)) throw new Error(`the instructions of ${name} cannot be written as a TOML literal string`);
    const content = [
      `${MARK} Written by \`npx --no agent-kit sync\`, which overwrites it: the project's own rules go in ${PROJECT}.`,
      'agent_type = "subagent"',
      `description = ${JSON.stringify(WORKERS[name].description)}`,
      `active_model = "${model}"`,
      ...(disabled ? [`disabled_tools = ${JSON.stringify(disabled)}`] : []),
      `instructions = '''\n${instructions}'''`,
      '',
    ].join('\n');
    return { name, path: `.vibe/agents/${name}.toml`, content };
  });
}
