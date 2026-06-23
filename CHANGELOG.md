# Changelog

All notable changes to this project are documented here. This project follows
[semantic versioning](https://semver.org). Because `plugin.json` pins a `version`,
remember to **bump it here and in `plugin.json`** whenever you want plugin users to
receive an update (pushing commits alone is not enough).

## [1.1.0] - 2026-06-23

### Changed
- Inline PR comments now follow a fixed, succinct structure: **issue name + severity**, `path:line`, a short description, a **Fix:** line, and an optional code snippet (only when it clarifies the fix).
- The summary comment is now succinct — a one-line recommendation, a compact `Severity | Issue | Location` findings table, conversation follow-through (only when threads exist), and a one-line merge gate — instead of long per-finding prose.
- Documented the inline-comment body format in `posting-inline-comments.md` and pinned it via schema `description` fields in the workflow.

## [1.0.0] - 2026-06-19

### Added
- Initial release: the `pr-deep-review` skill and its companion multi-agent workflow.
- Pipeline: gather → understand → review (7 dimensions) → adversarial verify → final adversarial pass.
- Ready-to-post summary and inline-comment artifacts; optional posting as a `COMMENT` review.
- `install.sh` for symlink/copy installs at user or project scope.
- Plugin + marketplace manifests for `/plugin` distribution of the skill.
