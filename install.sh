#!/usr/bin/env bash
# Apply Grok configuration from this repo into ~/.grok.
# Copies managed_config.toml, rules/primary.md, and agents/*.md, and merges
# config.plugins.toml + config.mcp.toml into config.toml (preserving unrelated sections).
set -euo pipefail

GROK_DIR="${GROK_HOME:-$HOME/.grok}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

copy_file() {
  local src="$1" dest="$2"
  mkdir -p "$(dirname "$dest")"

  if [ ! -f "$src" ]; then
    echo "!! source missing: $src" >&2
    exit 1
  fi
  if [ -f "$dest" ] && cmp -s "$src" "$dest"; then
    echo "    unchanged $(basename "$dest")"
    return
  fi
  if [ -e "$dest" ]; then
    mv "$dest" "$dest.bak.$(date +%s)"
    echo "    backed up existing $(basename "$dest")"
  fi
  cp "$src" "$dest"
  echo "    copied $(basename "$dest")"
}

if ! command -v node >/dev/null 2>&1; then
  echo "!! Node.js is required to merge config.toml" >&2
  exit 1
fi

echo "==> Applying grok config from $HERE -> $GROK_DIR"
mkdir -p "$GROK_DIR/rules" "$GROK_DIR/agents"

copy_file "$HERE/managed_config.toml" "$GROK_DIR/managed_config.toml"
copy_file "$HERE/rules/primary.md" "$GROK_DIR/rules/primary.md"
for agent_file in "$HERE"/agents/*.md; do
  [ -e "$agent_file" ] || continue
  copy_file "$agent_file" "$GROK_DIR/agents/$(basename "$agent_file")"
done
node "$HERE/scripts/merge-config.mjs" "$GROK_DIR"

echo
echo "==> Done. Installed:"
echo "    $GROK_DIR/managed_config.toml  <- $HERE/managed_config.toml"
echo "    $GROK_DIR/rules/primary.md     <- $HERE/rules/primary.md"
echo "    $GROK_DIR/agents/*.md          <- $HERE/agents/*.md"
echo "    $GROK_DIR/config.toml          merged plugins + mcp fragments"
echo
echo "==> Notes:"
echo "    Existing [cli], [models], [ui] (and other unrelated) sections are preserved."
echo "    Third-party plugin block stops Claude marketplace import / session-start stall."
echo "    Native MCP still registers ambient/mobbin as Grok servers (plugins.disabled)."
echo "    mobbin runs through mcp-remote: the first time an agent starts it, a browser opens"
echo "    for the Mobbin login; the token is then shared by every agent via ~/.mcp-auth."
echo "    Nothing is linked: re-run this script after editing files here."
echo
echo "==> Verify with:"
echo "    grok inspect"
echo "    grok mcp list"

if command -v grok >/dev/null 2>&1; then
  echo
  echo "==> grok mcp list:"
  if ! grok mcp list; then
    echo "!! grok mcp list failed (install still succeeded)" >&2
  fi
else
  echo
  echo "!! grok CLI not on PATH; skipped live mcp list"
fi
