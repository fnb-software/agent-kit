// Claude Code's side of the shared workflow: where its files go, each role's frontmatter, and what only Claude Code has
// (tool names, models, commands). The texts themselves are in core/ and name no tool.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const core = (path) => readFileSync(fileURLToPath(new URL(`../../core/${path}`, import.meta.url)), 'utf8').replaceAll('\r\n', '\n');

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
  tool: 'Claude Code', toolDir: '.claude/', gh: 'node .claude/agent-gh.mjs', workflow: RULES, project: PROJECT,
  config: '.claude/agent-kit.json', leadCommand: 'claude --agent lead',
  // The oldest version with the PreSkillShellCommand hook, which sync.mjs wires the guards on.
  minVersion: '2.1.332', versionCommand: 'claude --version', minVersionSetting: 'requiredMinimumVersion',
  // Before this version, the guard matchers do not run on the commands of this tool.
  watchTool: 'Monitor', watchVersion: '2.1.314',
};
function fill(text, values = {}) {
  return text.replace(/\{\{(\w+)\}\}/g, (all, key) => {
    const value = values[key] ?? VALUES[key];
    if (value === undefined) throw new Error(`the kit has no value for ${all}`);
    return fill(value, values);
  });
}

const review = (role, each, fields) => ({ report: core('roles/review-report.md').trimEnd(), role, each, fields });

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
  {
    name: 'implementer',
    frontmatter: { description: 'Implements one scoped change from a brief, verifies it and reports. Its work is reviewed afterwards.', model: 'sonnet' },
  },
  {
    name: 'code-reviewer',
    frontmatter: {
      description: 'Reviews one implemented change for correctness. Changes no file; posts its findings on the pull request and fixes nothing.',
      tools: 'Read, Grep, Glob, Bash', model: 'opus',
    },
    values: review('code-reviewer', 'a concrete case that fails, and the fix you suggest. Report only what you have verified; mark a suspicion as one. If there is nothing, say so in one line: do not invent findings.', '- Case: <how it fails>\n- Fix: <what you suggest>'),
  },
  {
    name: 'consistency-reviewer',
    frontmatter: {
      description: 'Reviews one implemented change against the project rules (documents, user-facing text, guides), and for correctness too when it is the only reviewer (documentation and instructions). Changes no file; posts its findings on the pull request.',
      tools: 'Read, Grep, Glob, Bash', model: 'opus',
    },
    values: review('consistency-reviewer', 'the rule, and what to change. If there is nothing, say so in one line.', '- Rule: <the rule broken>\n- Change: <what to change>'),
  },
];

/** The files the kit owns (`managed`, `{ path, content }`) and those it only creates when missing (`seeded`). */
export function roleFiles() {
  const agents = ROLES.map(({ name, frontmatter, values, appendix }) => {
    const head = Object.entries({ name, ...frontmatter }).map(([key, value]) => `${key}: ${value}\n`).join('');
    const body = [core(`roles/${name}.md`), appendix].filter(Boolean).join('\n');
    return { path: `.claude/agents/${name}.md`, name, content: `---\n${head}---\n${managed}\n${fill(body, values)}` };
  });
  return {
    managed: [{ path: RULES, content: `${managed}\n${fill(core('workflow.md'))}` }, ...agents],
    seeded: [{ path: PROJECT, content: fill(core('project.md')) }],
  };
}
