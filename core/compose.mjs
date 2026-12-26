// How a role's file is put together from the texts in roles/, for every agent tool: the text, the placeholders an adapter
// fills and the one-line description a tool lists the role by. Only `sync` reads this: it is not installed.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const coreText = (path) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8').replaceAll('\r\n', '\n');

export function fill(text, values) {
  return text.replace(/\{\{(\w+)\}\}/g, (all, key) => {
    if (values[key] === undefined) throw new Error(`the kit has no value for ${all}`);
    return fill(values[key], values);
  });
}

const review = (role, each, fields) => ({ report: coreText('roles/review-report.md').trimEnd(), role, each, fields });

/** The roles that do the work, which every adapter writes: `description`, and `values` for their own placeholders. */
export const WORKERS = {
  implementer: { description: 'Implements one scoped change from a brief, verifies it and reports. Its work is reviewed afterwards.' },
  'code-reviewer': {
    description: 'Reviews one implemented change for correctness. Changes no file; posts its findings on the pull request and fixes nothing.',
    values: review('code-reviewer', 'a concrete case that fails, and the fix you suggest. Report only what you have verified; mark a suspicion as one. If there is nothing, say so in one line: do not invent findings.', '- Case: <how it fails>\n- Fix: <what you suggest>'),
  },
  'consistency-reviewer': {
    description: 'Reviews one implemented change against the project rules (documents, user-facing text, guides), and for correctness too when it is the only reviewer (documentation and instructions). Changes no file; posts its findings on the pull request.',
    values: review('consistency-reviewer', 'the rule, and what to change. If there is nothing, say so in one line.', '- Rule: <the rule broken>\n- Change: <what to change>'),
  },
};
