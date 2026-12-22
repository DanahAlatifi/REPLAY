<#
.SYNOPSIS
  Run REPLAY's automated tests.

.DESCRIPTION
  By default runs the backend unit tests (pytest) and the frontend tests (vitest).
    -Odoo         also runs the replay_lab addon tests inside the Odoo 17 container
    -Integration  also runs live backend tests against the running stack (setup.ps1 first)
    -Build        also type-checks and builds the frontend for production

.EXAMPLE
  .\scripts\test.ps1
  .\scripts\test.ps1 -Odoo -Integration -Build
#>
[CmdletBinding()]
param(
    [switch]$Odoo,
    [switch]$Integration,
    [switch]$Build
)

# "Continue": native tools (docker, npm, pip) report failures through $LASTEXITCODE,
# which is checked explicitly; "Stop" would abort on harmless stderr output in Windows PowerShell 5.1.
$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
$failures = @()

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }

function Get-Python {
    foreach ($candidate in @("py -3.11", "py -3.12", "python")) {
        $exe, $arg = $candidate -split " ", 2
        if (Get-Command $exe -ErrorAction SilentlyContinue) {
            $extra = @(); if ($arg) { $extra += $arg }
            & $exe @extra -c "import sys; assert sys.version_info >= (3, 10)" 2>&1 | Out-Null
            if ($LASTEXITCODE -eq 0) { return @($exe) + $extra }
        }
    }
    throw "Python 3.10+ not found. Install Python 3.11 from https://www.python.org/downloads/windows/"
}

# ---------------------------------------------------------------- backend
Step "Backend unit tests (pytest)"
Push-Location (Join-Path $Root "backend")
try {
    $venvPython = Join-Path (Get-Location) ".venv\Scripts\python.exe"
    if (-not (Test-Path $venvPython)) {
        $py = Get-Python
        $exe = $py[0]; $pyArgs = @(); if ($py.Count -gt 1) { $pyArgs = $py[1..($py.Count - 1)] }
        & $exe @pyArgs -m venv .venv
        if ($LASTEXITCODE -ne 0) { throw "Could not create backend\.venv" }
    }
    & $venvPython -m pip install --quiet --disable-pip-version-check -r requirements-dev.txt
    if ($LASTEXITCODE -ne 0) { throw "pip install failed" }
    & $venvPython -m pytest
    if ($LASTEXITCODE -ne 0) { $failures += "backend unit tests" }

    if ($Integration) {
        Step "Backend integration tests against the live stack"
        $env:REPLAY_INTEGRATION = "1"
        if (-not $env:ODOO_URL) { $env:ODOO_URL = "http://localhost:8069" }
        & $venvPython -m pytest -m integration
        if ($LASTEXITCODE -ne 0) { $failures += "backend integration tests" }
        Remove-Item Env:\REPLAY_INTEGRATION
    }
} finally { Pop-Location }

# --------------------------------------------------------------- frontend
Step "Frontend tests (vitest)"
Push-Location (Join-Path $Root "frontend")
try {
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) { throw "Node.js 20+ (npm) not found: https://nodejs.org/" }
    if (-not (Test-Path "node_modules")) {
        npm ci
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed" }
    }
    npm test
    if ($LASTEXITCODE -ne 0) { $failures += "frontend tests" }
    if ($Build) {
        Step "Frontend type-check and production build"
        npm run build
        if ($LASTEXITCODE -ne 0) { $failures += "frontend build" }
    }
} finally { Pop-Location }

# ------------------------------------------------------------------- odoo
if ($Odoo) {
    Step "Odoo addon tests (replay_lab) inside the Odoo 17 container"
    Push-Location $Root
    try {
        docker compose up -d db
        docker compose run --rm --no-deps odoo-init odoo -c /etc/odoo/odoo.conf -d replay_test `
            -i replay_lab --test-enable --test-tags /replay_lab --without-demo=all --stop-after-init --log-level=test
        if ($LASTEXITCODE -ne 0) { $failures += "odoo addon tests" }
    } finally { Pop-Location }
}

Write-Host ""
if ($failures.Count -gt 0) {
    Write-Host "FAILED: $($failures -join ', ')" -ForegroundColor Red
    exit 1
}
Write-Host "All requested test suites passed." -ForegroundColor Green
