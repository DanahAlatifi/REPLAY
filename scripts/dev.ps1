<#
.SYNOPSIS
  Local development: run PostgreSQL + Odoo in Docker, and the API / dashboard natively with hot reload.

.DESCRIPTION
  Starts db, odoo-init and odoo containers, then opens two new PowerShell windows:
    - FastAPI with --reload on http://localhost:8000 (SQLite file backend\replay.db)
    - Vite dev server on http://localhost:5173 (proxies /api to :8000)
  Stop the containers in the dev stack first if the full stack (setup.ps1) is running on the same ports.
#>
# "Continue": native tools (docker, npm, pip) report failures through $LASTEXITCODE,
# which is checked explicitly; "Stop" would abort on harmless stderr output in Windows PowerShell 5.1.
$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

if (-not (Test-Path ".env")) { Copy-Item ".env.example" ".env" }
docker compose stop backend frontend 2>&1 | Out-Null
docker compose up -d db odoo
if ($LASTEXITCODE -ne 0) { throw "Could not start db/odoo containers" }
# A running Odoo keeps the old addon code in memory until it is restarted.
docker compose restart odoo
if ($LASTEXITCODE -ne 0) { throw "Could not restart odoo" }

$backend = Join-Path $Root "backend"
$frontend = Join-Path $Root "frontend"

if (-not (Test-Path (Join-Path $backend ".venv\Scripts\python.exe"))) {
    Push-Location $backend
    if (Get-Command py -ErrorAction SilentlyContinue) { py -3.11 -m venv .venv 2>&1 | Out-Null }
    if (-not (Test-Path ".venv\Scripts\python.exe")) { python -m venv .venv }
    .\.venv\Scripts\python.exe -m pip install --quiet -r requirements-dev.txt
    Pop-Location
}
if (-not (Test-Path (Join-Path $frontend "node_modules"))) {
    Push-Location $frontend; npm ci; Pop-Location
}

$apiCmd = "Set-Location '$backend'; `$env:ODOO_URL='http://localhost:8069'; .\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8000"
$webCmd = "Set-Location '$frontend'; npm run dev"
Start-Process powershell -ArgumentList "-NoExit", "-Command", $apiCmd
Start-Process powershell -ArgumentList "-NoExit", "-Command", $webCmd

Write-Host "Odoo:      http://localhost:8069 (it may need a minute on first start)" -ForegroundColor Green
Write-Host "API:       http://localhost:8000/docs" -ForegroundColor Green
Write-Host "Dashboard: http://localhost:5173" -ForegroundColor Green
