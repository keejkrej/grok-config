# grok-config

Portable config for [Grok](https://x.ai), copied into `~/.grok/`.

## Files

| File | Purpose | Installs to |
| --- | --- | --- |
| `managed_config.toml` | Fleet/policy pins: no plugin auto-update, empty known marketplaces | `~/.grok/managed_config.toml` |
| `config.plugins.toml` | Fragment: disable cursor marketplace, disable ambient/mobbin *plugins*, turn off Claude/Cursor compat scans | merged into `~/.grok/config.toml` |
| `config.mcp.toml` | Fragment: paper, ambient, mobbin, browse as native Grok MCP servers | merged into `~/.grok/config.toml` |
| `rules/primary.md` | Ambient memory + primary plan/delegate via `spawn_subagent` | `~/.grok/rules/primary.md` |
| `agents/worker.md` | Implementation and command execution role | `~/.grok/agents/worker.md` |
| `agents/scout.md` | Read-only file research role | `~/.grok/agents/scout.md` |
| `agents/reviewer.md` | Independent, read-only code reviewer | `~/.grok/agents/reviewer.md` |

Nothing is linked. Installers back up replaced files as `*.bak.<timestamp>`. Unrelated `config.toml` sections (especially `[cli]`, `[models]`, `[ui]`) are preserved when merging.

## New machine

Run `./install.sh` (Git Bash, macOS, Linux) or `./install.ps1` (PowerShell). Override the target with `GROK_HOME` or `-GrokDir`. Both need Node.js to merge `config.toml`.

The `paper` server runs the `paper` CLI that Paper Desktop installs into `~/.paper/bin`;
add that directory to `PATH` (on Windows: `%USERPROFILE%\.paper\bin` in the user `Path`).
The `ambient` server runs `ambient mcp` over stdio; keep Ambient Desktop (Rune) running and
`ambient` on `PATH`.
The `browse` server runs the `browse` CLI from `~/.local/bin`; keep that directory on `PATH`
(on Windows: `%USERPROFILE%\.local\bin`) and install the browse extension in your Chrome-family browser.
`mobbin` runs through [`mcp-remote`](https://github.com/geelen/mcp-remote). The first time an agent starts
it, a browser opens for the Mobbin login (Pro/Team/Enterprise plan required). The token is stored
once in `~/.mcp-auth` and shared by every agent that starts the same `mcp-remote` command.
On Windows, `npx` must resolve to a real executable (mise shims do this);
npm's own `npx.cmd` cannot be spawned without a shell, and the documented workaround is
`cmd /c npx -y mcp-remote …`.

Verify with:

```bash
grok inspect
grok mcp list
```

## Third-party plugin block

`managed_config.toml` pins `plugin_auto_update = false` and `strict_known_marketplaces = []`.
The plugins fragment turns off Cursor marketplace, disables ambient/mobbin as *imported plugins*,
and sets all `compat.claude` / `compat.cursor` cells to false. That stops Claude marketplace
plugin import / session-start stall without editing `~/.claude/settings.json`. Ambient and Mobbin
still ship as native Grok MCP servers from `config.mcp.toml`.

## Orchestration

`rules/primary.md` keeps Ambient memory first, then requires the primary to coordinate and
delegate ALL implementation, file changes, commands, and tests. Use Grok's built-in
`spawn_subagent` with `subagent_type` `worker`, `scout`, or `reviewer` (definitions under
`~/.grok/agents/`). The primary may only read/search enough to scope work and assess reports;
it must not implement or run commands itself — always `spawn_subagent` for file or shell work,
even if the tool description suggests calling tools directly. Use `scout` for read-only
research; give workers focused non-overlapping tasks (do not invent extra parallel scouts for
dependent work, and still always delegate edits/commands/tests); run `reviewer` on every
non-trivial resulting diff before reporting completion; fixes go through `worker` then
re-review. Delegated roles work directly and do not nest further orchestration.
`scout` / `reviewer` list Read, Grep, Glob, Bash; prompts limit scout Bash to read-only inspection.

These are prompt rules, not sandbox enforcement. Do not port pi's `subagent({ agent, task })`
extension API — Grok uses `spawn_subagent`.
