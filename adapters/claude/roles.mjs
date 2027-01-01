// Claude Code's side of the shared workflow: where its files go, each role's frontmatter, and what only Claude Code has
// (tool names, models, commands). The texts themselves are in core/ and name no tool.
import { coreText as core, fill, WORKERS } from '../../core/compose.mjs';

const MARK = '<!-- agent-kit: managed.';
const managed = `${MARK} Written by \`npx --no agent-kit sync\`, which overwrites it: the project's own rules go in .claude/rules/agent-kit-project.md. -->\n`;
export const RULES = '.claude/rules/agent-kit.md';
export const PROJECT = '.claude/rules/agent-kit-project.md';

/** Whether an existing file is one the kit wrote: the mark stands only where the kit puts it, so quoting it claims nothing. */
export function isManaged(file, text) {
  const body = text.replace(/^\uFEFF/, '');
  if (!file.name) return body.startsWith(MARK);
  const head = /^---\r?\n[\s\S]*?\r?\n---\r?\n/.exec(body);
  return head !== null && body.startsWith(MARK, head[0].length);
}

const VALUES = {
  tool: 'Claude Code', vibeTool: 'Mistral Vibe', toolDir: '.claude/', gh: 'node .claude/agent-gh.mjs', cleanup: 'node .claude/agent-cleanup.mjs', screenshots: 'node .claude/agent-screenshots.mjs', workflow: RULES, project: PROJECT,
  config: '.claude/agent-kit.json', leadCommand: 'claude --agent lead',
  // The oldest version with the PreSkillShellCommand hook, which sync.mjs wires the guards on.
  minVersion: '2.1.332', versionCommand: 'claude --version', minVersionSetting: 'requiredMinimumVersion',
  // Before this version, the guard matchers do not run on the commands of this tool.
  watchTool: 'Monitor', watchVersion: '2.1.314',
  // The parts of the lead's text that a tool words for itself (roles/lead.md).
  versionCheck: 'The kit requires {{tool}} {{minVersion}} or later: an older one runs the shell commands embedded in skills without asking the guards, and one before {{watchVersion}} those of {{watchTool}} too. At start, run `{{versionCommand}}` and compare number by number. If it is older than {{minVersion}}, tell the user both versions, what that means and that they should update, then go on. Only they can enforce the minimum, with the managed setting `{{minVersionSetting}}`, which the kit cannot set: say so then, and never write it yourself. The command answers for the copy on `PATH`, which can differ from the one running this session. If the version cannot be read, say so in one line.',
  resume: 'A resumed session gets the same first turn again: do steps 1 to 3, then go on with the tasks already chosen without asking which again ("The next task" still holds).',
  contextCommand: 'node .claude/agent-kit/adapters/claude/context.mjs',
  contextNote: 'It reads the session\'s transcript and gives the size at your last answer. {{tool}} records no maximum.',
  compaction: '{{tool}}\'s `/compact`, which they type',
  delegate: 'Delegate to `implementer`, in a worktree of its own and in the background.',
  watch: core('roles/lead-watch.md').trimEnd(),
  watchRun: 'It costs no tokens while it waits.',
  guardCheck: '',
  guardFiles: 'instructions or `{{toolDir}}`', guardPaths: '{{toolDir}}',
};
const ROLES = [
  {
    name: 'lead',
    frontmatter: {
      description: 'Lean orchestrator. Run as the main session (claude --agent lead); it plans, delegates implementation, has every change reviewed, and merges the pull requests that need no human review or that the user answers "merge" on.',
      tools: 'Agent(implementer, code-reviewer, consistency-reviewer, Explore), SendMessage, Read, Grep, Glob, Bash',
      initialPrompt: `'Start the session as under "On start" in your instructions. Anything after this line is from the user.'`,
    },
    appendix: `## In Claude Code

- \`initialPrompt\` sends your first turn, so "On start" runs before the user types. A resumed session is one started with \`--continue\` or \`--resume\`.
- Exploring agent: \`Explore\`. Send an agent more work or a new commit with \`SendMessage\`.
- Spawn \`implementer\` with \`isolation: "worktree"\` and \`run_in_background: true\`; run the watch with \`run_in_background: true\`.
- A new lead session is \`claude --agent lead\`: \`/clear\` is not enough, since it keeps the instructions already loaded and sends no first turn.
- Models: a change is never reviewed by the model that wrote it. The agent files pin \`implementer\` to Sonnet and the reviewers to Opus, so pass no \`model\` when spawning: it would override the pin. Only if the user asks for Opus to implement, pass \`model: "opus"\` to the implementer and \`model: "sonnet"\` to its reviewers.
`,
  },
  { name: 'implementer', frontmatter: { description: WORKERS.implementer.description, model: 'sonnet' } },
  ...['code-reviewer', 'consistency-reviewer'].map((name) => ({
    name,
    frontmatter: { description: WORKERS[name].description, tools: 'Read, Grep, Glob, Bash', model: 'opus' },
    values: WORKERS[name].values,
  })),
];

/** The files the kit owns (`managed`, `{ path, content }`) and those it only creates when missing (`seeded`). */
export function roleFiles() {
  const agents = ROLES.map(({ name, frontmatter, values, appendix }) => {
    const head = Object.entries({ name, ...frontmatter }).map(([key, value]) => `${key}: ${value}\n`).join('');
    const body = [core(`roles/${name}.md`), appendix].filter(Boolean).join('\n');
    return { path: `.claude/agents/${name}.md`, name, content: `---\n${head}---\n${managed}\n${fill(body, { ...VALUES, ...values })}` };
  });
  return {
    managed: [{ path: RULES, content: `${managed}\n${fill(core('workflow.md'), VALUES)}` }, ...agents],
    seeded: [{ path: PROJECT, content: fill(core('project.md'), VALUES) }],
  };
}
