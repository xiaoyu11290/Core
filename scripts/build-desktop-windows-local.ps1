[CmdletBinding()]
param(
  [string]$Version,
  [string]$OutputDir = "release",
  [string]$WslRuntime
)

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSScriptRoot
if ($WslRuntime) {
  $WslRuntime = (Resolve-Path -LiteralPath $WslRuntime).Path
}

Push-Location $repoRoot
try {
  if (!$Version) {
    $Version = (Get-Content apps/desktop/package.json -Raw | ConvertFrom-Json).version
  }
  $buildArgs = @(
    "scripts/build-desktop-artifact.ts", "--platform", "win", "--arch", "x64",
    "--target", "nsis", "--build-version", $Version, "--output-dir", $OutputDir
  )
  if ($WslRuntime) {
    $buildArgs += @("--wsl-runtime", $WslRuntime)
  }
  & node @buildArgs
  if ($LASTEXITCODE -ne 0) {
    throw "Windows desktop packaging failed with exit code $LASTEXITCODE."
  }
} finally {
  Pop-Location
}
