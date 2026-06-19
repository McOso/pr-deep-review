# pr-deep-review

A rigorous, repo-agnostic **deep pull-request review** for [Claude Code](https://claude.com/claude-code), built as a saved multi-agent **workflow** plus a **skill** that drives it.

The defining feature is the **final adversarial pass**: after the review is synthesized, one more agent independently re-reads the code to refute findings, hunt false negatives, and recalibrate severities. The pipeline is:

> **gather** PR + conversations → **understand** the codebase → **review** across 7 dimensions → **adversarially verify** every finding → **final adversarial pass** over the whole review

It returns the report plus **ready-to-post** summary and inline-comment artifacts, and (only with your explicit choice) posts them to the PR as a `COMMENT` review — never approve/request-changes unless you ask.

---

## What's in here

| Component | Path | Distribution |
|---|---|---|
| **Skill** `pr-deep-review` | `skills/pr-deep-review/` | Plugin marketplace **or** `install.sh` |
| **Workflow** `pr-deep-review` | `workflows/pr-deep-review.js` | `install.sh` only (workflows can't ship in plugins) |

> ⚠️ **Both pieces are required.** The skill calls `Workflow({ name: 'pr-deep-review' })`, so the workflow must be installed too. Claude Code plugins cannot bundle workflows, so even if you install the skill via the marketplace, you still run one command to install the workflow.

---

## Install

### Prerequisites
- Claude Code
- The [`gh` CLI](https://cli.github.com/) authenticated (`gh auth status`) — the review reads PR conversations and (optionally) posts comments.

### Option A — script install (recommended: gets both pieces in one step)

```bash
git clone https://github.com/McOso/pr-deep-review.git
cd pr-deep-review
./install.sh
```

This **symlinks** the skill into `~/.claude/skills/` and the workflow into `~/.claude/workflows/`, so a later `git pull` in this clone keeps your team current. The skill stays invokable as the bare `/pr-deep-review`.

Flags:
- `--copy` — copy instead of symlink (standalone, no auto-update).
- `--project /path/to/repo` — install into that repo's `.claude/` instead of `~/.claude`. Commit `.claude/skills/` and `.claude/workflows/` and everyone who clones that repo gets it with **zero install steps**.
- `--workflow-only` / `--skill-only` — install just one component.

```bash
./install.sh --project ~/repo/my-service   # then commit my-service/.claude/**
```

### Option B — plugin marketplace (polished discovery for the skill) + workflow step

```text
# In Claude Code:
/plugin marketplace add McOso/pr-deep-review
/plugin install pr-deep-review@claude-pr-tools
```

Then install the workflow (the one piece the plugin can't carry):

```bash
git clone https://github.com/McOso/pr-deep-review.git
cd pr-deep-review && ./install.sh --workflow-only
```

> Note: a skill installed via a plugin is **namespaced** as `/pr-deep-review:pr-deep-review`. If you prefer the bare `/pr-deep-review`, use Option A.

---

## Usage

```text
/pr-deep-review <pr-number>
/pr-deep-review <pr-number> --post=ask|none|summary|inline|both
```

If you omit the PR number it infers one from the current branch. Running the skill opts you into the `Workflow` tool, which spawns many subagents — it pairs well with high effort / ultracode but works on its own. To tune cost, the underlying workflow accepts `thoroughness: 'standard'` (fewer readers, single-lens verification) instead of `'deep'`.

The workflow is reusable on its own, too:

```text
Workflow({ name: 'pr-deep-review', args: { pr: 39, base: 'main', repo: 'owner/name' } })
```

---

## Updating

- **Symlink installs (Option A default):** `git pull` in your clone — changes are live immediately.
- **Copy installs:** `git pull` then re-run `./install.sh --copy`.
- **Plugin (Option B):** `/plugin marketplace update claude-pr-tools` then `/plugin update`. Because `plugin.json` pins a `version`, **bump that version** (and `CHANGELOG.md`) when you want plugin users to receive changes — pushing commits alone is not enough. (Omit the `version` field if you'd rather every commit be an update.)

## Uninstall

```bash
rm -rf ~/.claude/skills/pr-deep-review ~/.claude/workflows/pr-deep-review.js
# plugin: /plugin uninstall pr-deep-review@claude-pr-tools
```

---

## Repo layout

```text
pr-deep-review/
├── .claude-plugin/
│   ├── plugin.json          # plugin manifest (plugin lives at repo root)
│   └── marketplace.json     # marketplace catalog (source: "./")
├── skills/
│   └── pr-deep-review/
│       ├── SKILL.md
│       └── posting-inline-comments.md
├── workflows/
│   └── pr-deep-review.js
├── install.sh
├── CHANGELOG.md
└── LICENSE
```

## License

MIT — see [LICENSE](LICENSE).
