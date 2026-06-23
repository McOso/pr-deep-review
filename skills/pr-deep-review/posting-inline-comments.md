# Posting review comments to a GitHub PR with `gh`

The workflow returns `reviewReport.summaryComment` (markdown) and `reviewReport.inlineComments` (`[{path, line, side, body}]`), plus `headSha` and `repo`. Use these to post.

## Summary comment (single top-level comment)

```bash
gh pr comment <PR> --body-file /tmp/pr-<PR>-summary.md
```

Write `reviewReport.summaryComment` to the file first (avoids shell-escaping issues).

## Inline comments (one review with many line threads — preferred)

Post all inline comments as ONE pending review via the REST reviews API. Build a JSON payload from `inlineComments` and POST it:

```bash
# /tmp/pr-<PR>-review.json  ->  { "commit_id": "<headSha>", "event": "COMMENT", "body": "<optional overview>", "comments": [ {"path","line","side","body"}, ... ] }
gh api --method POST repos/<owner>/<repo>/pulls/<PR>/reviews --input /tmp/pr-<PR>-review.json
```

Notes / gotchas:
- `commit_id` MUST be the PR head SHA (`headSha` from the workflow result, or `gh pr view <PR> --json headRefOid -q .headRefOid`). Omitting it risks attaching comments to a stale commit.
- Each comment's `line` is the line number in the file **as of the head commit**, and it must fall on a line that appears in the diff (an added/context line for `side:"RIGHT"`, a removed/context line for `side:"LEFT"`). Lines outside the diff are rejected by the API — the workflow already filters those out into the summary only, but if the API 422s on a comment, drop it and fall back to the summary.
- `event:"COMMENT"` posts without an approve/request-changes verdict (appropriate for an automated assistant). Use `"APPROVE"`/`"REQUEST_CHANGES"` only if the user explicitly asks.
- For a multi-line range use `start_line` + `line` (+ `start_side`/`side`).
- Single one-off inline comment (alternative): `gh api --method POST repos/<owner>/<repo>/pulls/<PR>/comments -f body=... -f commit_id=<sha> -f path=... -F line=<n> -f side=RIGHT`.

## Inline comment body format (succinct + structured)

The workflow already formats each `inlineComments[].body` as succinct markdown in a fixed structure — post it verbatim. For reference, every body looks like:

````markdown
**<Issue name>** · <Severity>
`path/to/file.ts:42`

<1–2 sentence light description of the issue>

**Fix:** <recommended solution>

```ts
// optional snippet — include only when it clarifies the fix
```
````

Severity is one of `Critical`/`High`/`Medium`/`Low`/`Info`. The `path:line` is kept in the body for context (notification emails, out-of-thread views) even though the API also anchors the thread to that line. Keep bodies tight — no multi-paragraph prose and no automated-review footer on inline comments (that note lives only on the summary). If you ever hand-write a comment, match this structure.

## Build the review JSON with a small heredoc (no jq required)

Prefer writing the JSON via a Python one-liner that reads the workflow's `inlineComments` array you saved to a file, e.g.:

```bash
python3 - "$PR" "$HEAD_SHA" <<'PY'
import json, sys
pr, sha = sys.argv[1], sys.argv[2]
comments = json.load(open(f"/tmp/pr-{pr}-inline.json"))   # the inlineComments array
payload = {"commit_id": sha, "event": "COMMENT", "comments": comments}
json.dump(payload, open(f"/tmp/pr-{pr}-review.json", "w"))
print(f"{len(comments)} inline comments staged")
PY
```

Always show the user the comment bodies and target lines before posting; posting is public and outward-facing.
