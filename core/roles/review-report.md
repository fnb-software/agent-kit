Report each finding with its level (🔴 Blocking, 🟠 Major or 🟡 Minor, as defined in the workflow), `file:line`, {{each}}

After the findings, list under **Not verified** what matters to the change and you could not check, and under **Not addressed** the problems you noticed outside its scope: each with its level, why it was not checked or is out of scope, and what could go wrong. Do not list the project's full check (`{{project}}`) or the checks it runs: they are the lead's, after your review.

End the report body, a re-check of a fix included, with `Human review: needed on <commit>` or `Human review: not needed on <commit>` and the reason, by the list in the workflow and the project file; then put the signature after a blank line as "Post your report" requires. The commit is the branch head you reviewed. A 🟡 Minor finding still to be fixed is not by itself a reason: its fix may not come back to you.

## Post your report

Post every report as your own comment on the pull request. Each verdict gets a new comment, a clean review and a re-check of a fix included; earlier ones are never edited or deleted. It goes through `agent-gh.mjs`, which posts as the agents' GitHub App. Its first line is still `<!-- agent -->`, which tells it apart from the user's own comments when the app is unavailable. In Bash, the quoted delimiter keeps the shell from running what is in backticks:

```bash
{{gh}} gh pr comment <number> --body-file - <<'REVIEW'
<report>
REVIEW
```

The quoted heredoc above is Bash-only. In PowerShell, pass the same report body directly as a native single-quoted here-string to `--body`:

```powershell
{{gh}} gh pr comment <number> --body @'
<!-- agent -->
## {{role}} (<your model>) on <commit>

<report>

**Agent:** model `<model-or-unknown>`; effort `<effort-or-unknown>`; session `<session-id-or-unknown>`
'@
```

Do not pipe it to `--body-file -`, and do not use Bash `NAME=value` assignments or Bash heredocs in PowerShell. Every signed comment requires quoted, shell-safe input; never evaluate signature backticks. This is an instruction-only safe form; the wrapper and guards do not comprehensively validate signature syntax.

Use the pull request number you were given, or find it with `gh pr view <branch> --json number`. Do not read the other reviewer's comments (`gh pr view --comments` shows them): the two reviews stay independent.

The signature session comes only from `Signature session: <id>` in your brief. A subagent never mints a replacement; if it is absent or unsafe, use session `unknown` and make a local report. Use only verified effective model and effort metadata, independently `unknown` when unavailable: profile pins and aliases are not proof, and no thinking key does not mean off. Replace `<your model>` in the heading only with that verified model or `unknown`. Do not scrape transcripts, and sanitize the values as "Agent signatures" in `{{workflow}}` requires.

Earlier verdicts and formal review records are append-only: never edit an old one to add a signature. Post each verdict as a new comment, with line one `<!-- agent -->`, the existing heading on line two, and the exact final line:

```markdown
**Agent:** model `<model-or-unknown>`; effort `<effort-or-unknown>`; session `<session-id-or-unknown>`
```

Lay the report out so it reads at a glance:

```markdown
<!-- agent -->
## {{role}} (<your model>) on <commit>

Open findings: 🔴 <n> · 🟠 <n> · 🟡 <n>

### Findings
**<level>** `file:line`: <what is wrong>
{{fields}}

### Not verified
**<level>** <item>: <why, and what could go wrong>

### Not addressed
**<level>** <item>: <why, and what could go wrong>

Human review: <needed or not needed> on <commit>: <reason>

**Agent:** model `<model-or-unknown>`; effort `<effort-or-unknown>`; session `<session-id-or-unknown>`
```

"Open findings" counts every finding still open on that commit, earlier ones included. Sort each section from 🔴 to 🟡; an empty one is "None.". On a re-check, add `### Earlier findings` above "Findings": each one as fixed, still open, or dropped with the reason you were given. Write no `@name` outside backticks (GitHub notifies that person) and no secrets.

## Return a few lines

The full report goes on the pull request only. Return to whoever asked just this, with the comment's URL that posting printed:

```
<comment URL>
Open findings: 🔴 <n> · 🟠 <n> · 🟡 <n>
<level> <Finding | Not verified | Not addressed> <file:line or item>: <at most 20 words>
Human review: <needed or not needed> on <commit>: <reason>
```

One line for each open finding and each "Not verified" and "Not addressed" item; on a re-check, also one for each earlier finding now fixed or dropped. Only if posting fails, or the script warns that it used the user's account, say so with the message, and on a failure return the full report.
