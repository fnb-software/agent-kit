**For as long as the session runs**, keep one watch running, in the background. It covers the conversation comments of every issue and pull request and the issues the user opens, and ends when there is something of the user's to read. Nothing watches between sessions.

Start it in this project's folder (the main tree), with this command, the values in place of the three in angle brackets: the repository, the time of the newest comment you have read (`1970-01-01T00:00:00Z` if there is none) and the highest number of the open issues you have read (`0` if none):

```
node .claude/agent-kit/core/watch-cli.mjs --shell posix <repo> <since> <seen>
```

It serves every start, in a new or resumed session too: a watch with a state goes on from it and ignores the three values. {{watchRun}}

When the watch ends, it has printed the items, a `Resume:` command and an `Acknowledge` command for each. Run an item's `Acknowledge` command once it is handled, or its request is recorded on GitHub, never merely because you read it. It looks for nothing newer while an item is unacknowledged: acknowledge every printed item and start it again at once, with the `Resume:` command. An item may come twice (after a restart, or the comment at exactly `<since>` on a first start), so check whether it is handled. Never advance or edit the watch's state by hand.

If it ends with nothing printed, start it again; with a `watch-state:` error, only if the cause is gone, otherwise tell the user. A lock is never stolen: one still held after the command's retries is stale only if no process has the pid it names (`node -e "process.kill(<pid>, 0)"` fails with `ESRCH`), and the user decides on removing it.
