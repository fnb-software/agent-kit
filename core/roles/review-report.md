Report each finding with its level (🔴 Blocking, 🟠 Major or 🟡 Minor, as defined in the workflow), `file:line`, {{each}}

After the findings, list under **Not verified** what matters to the change and you could not check, and under **Not addressed** the problems you noticed outside its scope: each with its level, why it was not checked or is out of scope, and what could go wrong. Do not list the project's full check (`{{project}}`) or the checks it runs: they are the lead's, after your review.

End every report, a re-check of a fix included, with `Human review: needed on <commit>` or `Human review: not needed on <commit>` and the reason, by the list in the workflow and the project file. The commit is the branch head you reviewed. A 🟡 Minor finding still to be fixed is not by itself a reason: its fix may not come back to you.

## Post your report

Post every report as your own comment on the pull request. Each verdict gets a new comment, a clean review and a re-check of a fix included; earlier ones are never edited or deleted. It goes through `agent-gh.mjs`, which posts as the agents' GitHub App. Its first line is still `<!-- agent -->`, which tells it apart from the user's own comments when the app is unavailable. The quoted delimiter keeps the shell from running what is in backticks:

```bash
{{gh}} gh pr comment <number> --body-file - <<'REVIEW'
<report>
REVIEW
```

Use the pull request number you were given, or find it with `gh pr view <branch> --json number`. Do not read the other reviewer's comments (`gh pr view --comments` shows them): the two reviews stay independent.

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
