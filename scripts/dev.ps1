<#
.SYNOPSIS
    Run Verdandi Writer for development.

.DESCRIPTION
    Starts the Electron app in dev mode.

    -Samples copies samples\ to "%LOCALAPPDATA%\Verdandi Writer samples" (once;
    -ResetSamples copies it afresh) and opens that copy as a workspace root, so
    trying things never changes the repo's samples.
#>
param(
    [switch]$Samples,
    [switch]$ResetSamples
)

$ErrorActionPreference = 'Stop'

$repoRoot = Split-Path -Parent $PSScriptRoot
$appDir = Join-Path $repoRoot 'app'

if ($Samples -or $ResetSamples) {
    $copy = Join-Path $env:LOCALAPPDATA 'Verdandi Writer samples'
    if ($ResetSamples -and (Test-Path $copy)) { Remove-Item -Recurse -Force $copy }
    if (-not (Test-Path $copy)) {
        Copy-Item -Recurse (Join-Path $repoRoot 'samples') $copy
        Write-Host "Copied the samples to $copy"
    }
    $env:VERDANDI_ADD_ROOT = $copy
}

Push-Location $appDir
try {
    if (-not (Test-Path (Join-Path $appDir 'node_modules'))) {
        npm install
        if ($LASTEXITCODE -ne 0) { throw "npm install failed" }
    }
    npm run dev
} finally {
    Pop-Location
}
