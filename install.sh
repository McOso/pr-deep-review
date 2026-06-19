#!/usr/bin/env bash
#
# install.sh — install the pr-deep-review skill and/or workflow into a Claude Code
# config directory.
#
# By default it SYMLINKS both components into your user-level config (~/.claude),
# so a `git pull` in this repo keeps them up to date. Use --copy for standalone
# copies, or --project to install into a specific repo's .claude/ directory
# (commit those to share with everyone who clones that repo).
#
# Usage:
#   ./install.sh                      # symlink skill + workflow into ~/.claude
#   ./install.sh --copy               # copy instead of symlink
#   ./install.sh --project /path/repo # install into /path/repo/.claude (commit to share)
#   ./install.sh --workflow-only      # only the workflow (e.g. you got the skill via /plugin)
#   ./install.sh --skill-only         # only the skill
#   ./install.sh -h | --help
#
set -euo pipefail

SRC_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

MODE="symlink"      # symlink | copy
TARGET_BASE=""      # resolved below
INSTALL_SKILL=1
INSTALL_WORKFLOW=1

usage() { sed -n '2,18p' "$0" | sed 's/^#\{1,\} \{0,1\}//'; exit "${1:-0}"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --copy)          MODE="copy" ;;
    --symlink)       MODE="symlink" ;;
    --project)       shift; [ $# -gt 0 ] || { echo "ERROR: --project needs a path"; exit 1; }; TARGET_BASE="$1/.claude" ;;
    --workflow-only) INSTALL_SKILL=0; INSTALL_WORKFLOW=1 ;;
    --skill-only)    INSTALL_SKILL=1; INSTALL_WORKFLOW=0 ;;
    -h|--help)       usage 0 ;;
    *)               echo "ERROR: unknown arg: $1"; usage 1 ;;
  esac
  shift
done

# Default target: user-level config. Honors CLAUDE_CONFIG_DIR if set.
if [ -z "$TARGET_BASE" ]; then
  TARGET_BASE="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
fi

link_or_copy() {
  # $1 = source path, $2 = destination path
  local src="$1" dst="$2"
  mkdir -p "$(dirname "$dst")"
  if [ -e "$dst" ] || [ -L "$dst" ]; then
    echo "  replacing existing: $dst"
    rm -rf "$dst"
  fi
  if [ "$MODE" = "symlink" ]; then
    ln -s "$src" "$dst"
    echo "  symlinked: $dst -> $src"
  else
    cp -R "$src" "$dst"
    echo "  copied:    $dst"
  fi
}

echo "Installing pr-deep-review into: $TARGET_BASE  (mode: $MODE)"

if [ "$INSTALL_SKILL" = "1" ]; then
  echo "- skill:"
  link_or_copy "$SRC_DIR/skills/pr-deep-review" "$TARGET_BASE/skills/pr-deep-review"
fi

if [ "$INSTALL_WORKFLOW" = "1" ]; then
  echo "- workflow:"
  link_or_copy "$SRC_DIR/workflows/pr-deep-review.js" "$TARGET_BASE/workflows/pr-deep-review.js"
fi

echo
echo "Done. In Claude Code:"
echo "  - run the skill with:  /pr-deep-review <pr-number>"
echo "  - the skill calls the saved workflow 'pr-deep-review' (now installed)."
echo "  - requires the 'gh' CLI authenticated (gh auth status)."
