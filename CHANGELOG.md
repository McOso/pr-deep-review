# Changelog

All notable changes to this project are documented here. This project follows
[semantic versioning](https://semver.org). Because `plugin.json` pins a `version`,
remember to **bump it here and in `plugin.json`** whenever you want plugin users to
receive an update (pushing commits alone is not enough).

## [1.0.0] - 2026-06-19

### Added
- Initial release: the `pr-deep-review` skill and its companion multi-agent workflow.
- Pipeline: gather → understand → review (7 dimensions) → adversarial verify → final adversarial pass.
- Ready-to-post summary and inline-comment artifacts; optional posting as a `COMMENT` review.
- `install.sh` for symlink/copy installs at user or project scope.
- Plugin + marketplace manifests for `/plugin` distribution of the skill.
