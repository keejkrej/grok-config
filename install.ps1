# Apply Grok configuration from this repo (Windows / PowerShell).
# Copies managed_config.toml, rules/primary.md, and agents/*.md, and merges
# config.plugins.toml + config.mcp.toml into config.toml (preserving unrelated sections).
[CmdletBinding()]
param(
  [string]$GrokDir = $(if ($env:GROK_HOME) { $env:GROK_HOME } else { Join-Path $HOME ".grok" })
)

$ErrorActionPreference = "Stop"
$PSNativeCommandUseErrorActionPreference = $false
$Here = $PSScriptRoot

function Copy-File($Src, $Dest) {
  $destParent = Split-Path -Parent $Dest
  if (-not (Test-Path $destParent)) { New-Item -ItemType Directory -Path $destParent -Force | Out-Null }

  if (-not (Test-Path $Src)) {
    Write-Host "!! source missing: $Src" -ForegroundColor Red
    throw "source path does not exist: $Src"
  }
  $leaf = Split-Path -Leaf $Dest
  if (Test-Path $Dest) {
    if ((Get-FileHash $Src).Hash -eq (Get-FileHash $Dest).Hash) {
      Write-Host "    unchanged $leaf"
      return
    }
    $backup = "$Dest.bak.$([int][double]::Parse((Get-Date -UFormat %s)))"
    Move-Item $Dest $backup -Force
    Write-Host "    backed up existing $leaf"
  }
  Copy-Item $Src $Dest -Force
  Write-Host "    copied $leaf"
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw "Node.js is required to merge config.toml"
}

Write-Host "==> Applying grok config from $Here -> $GrokDir"
if (-not (Test-Path $GrokDir)) { New-Item -ItemType Directory -Path $GrokDir -Force | Out-Null }
$rulesDest = Join-Path $GrokDir "rules"
$agentsDest = Join-Path $GrokDir "agents"
if (-not (Test-Path $rulesDest)) { New-Item -ItemType Directory -Path $rulesDest -Force | Out-Null }
if (-not (Test-Path $agentsDest)) { New-Item -ItemType Directory -Path $agentsDest -Force | Out-Null }

Copy-File (Join-Path $Here "managed_config.toml") (Join-Path $GrokDir "managed_config.toml")
Copy-File (Join-Path $Here "rules\primary.md") (Join-Path $rulesDest "primary.md")

$agentsDir = Join-Path $Here "agents"
if (Test-Path $agentsDir) {
  Get-ChildItem -Path $agentsDir -Filter *.md | ForEach-Object {
    Copy-File $_.FullName (Join-Path $agentsDest $_.Name)
  }
}

node (Join-Path $Here "scripts\merge-config.mjs") $GrokDir
if ($LASTEXITCODE -ne 0) { throw "Failed to merge config.toml" }

Write-Host ""
Write-Host "==> Done. Installed:"
Write-Host "    $GrokDir\managed_config.toml  <- $Here\managed_config.toml"
Write-Host "    $GrokDir\rules\primary.md     <- $Here\rules\primary.md"
Write-Host "    $GrokDir\agents\*.md          <- $Here\agents"
Write-Host "    $GrokDir\config.toml          merged plugins + mcp fragments"
Write-Host ""
Write-Host "==> Notes:"
Write-Host "    Existing [cli], [models], [ui] (and other unrelated) sections are preserved."
Write-Host "    Third-party plugin block stops Claude marketplace import / session-start stall."
Write-Host "    Native MCP still registers ambient/mobbin as Grok servers (plugins.disabled)."
Write-Host "    mobbin runs through mcp-remote: the first time an agent starts it, a browser opens"
Write-Host "    for the Mobbin login; the token is then shared by every agent via ~/.mcp-auth."
Write-Host "    Nothing is linked: re-run this script after editing files here."
Write-Host ""
Write-Host "==> Verify with:"
Write-Host "    grok inspect"
Write-Host "    grok mcp list"

if (Get-Command grok -ErrorAction SilentlyContinue) {
  Write-Host ""
  Write-Host "==> grok mcp list:"
  & grok mcp list
  if ($LASTEXITCODE -ne 0) {
    Write-Host "!! grok mcp list exited $LASTEXITCODE (install still succeeded)" -ForegroundColor Yellow
  }
} else {
  Write-Host ""
  Write-Host "!! grok CLI not on PATH; skipped live mcp list" -ForegroundColor Yellow
}
