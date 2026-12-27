**For as long as the session runs**, keep one watch running, in the background. It covers the conversation comments of every issue and pull request and the issues the user opens, costs no tokens while it waits, and ends when the user writes. Nothing watches between sessions.

```bash
REPO=<repo>
SINCE=<time of the newest comment you have read>
SEEN=<highest number of the open issues you have read, 0 if none>
until ME=$(gh api user --jq .login); do sleep 60; done
MINE="def mine: .user.login == \"$ME\" and ((.body // \"\") | startswith(\"<!-- agent -->\") | not);"
until comments=$(gh api --paginate "repos/$REPO/issues/comments?since=$SINCE&per_page=100" --jq "$MINE .[] | select(mine and .created_at > \"$SINCE\") | \"\(.created_at) \(.html_url)\n\(.body)\"") &&
  issues=$(gh api "repos/$REPO/issues?per_page=100" --jq "$MINE .[] | select(mine and .pull_request == null and .number > $SEEN) | \"new issue #\(.number): \(.title)\"") &&
  [ -n "$comments$issues" ]; do sleep 60; done
printf '%s\n' "$comments" "$issues"
```

Act on what it prints, then start it again with `SINCE` the last comment time printed and `SEEN` the highest issue number printed, each unchanged if none was; if it ends without printing anything, start it again with the same ones.
