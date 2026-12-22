<#
.SYNOPSIS
  Build and start the full REPLAY stack (PostgreSQL 15, Odoo 17 + replay_lab, FastAPI, React).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File .\scripts\setup.ps1
#>
[CmdletBinding()]
param(
    [int]$TimeoutSeconds = 420
)

# "Continue": native tools (docker, npm, pip) report failures through $LASTEXITCODE,
# which is checked explicitly; "Stop" would abort on harmless stderr output in Windows PowerShell 5.1.
$ErrorActionPreference = "Continue"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

function Step($msg) { Write-Host "`n==> $msg" -ForegroundColor Cyan }
function Ok($msg)   { Write-Host "    [ok] $msg" -ForegroundColor Green }
function Warn($msg) { Write-Host "    [!] $msg" -ForegroundColor Yellow }

Step "Checking prerequisites"
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
    throw "Docker was not found. Install Docker Desktop for Windows and start it: https://www.docker.com/products/docker-desktop/"
}
docker info --format "{{.ServerVersion}}" 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Docker is installed but the engine is not running. Start Docker Desktop and retry." }
docker compose version 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw "'docker compose' (v2) is required. Update Docker Desktop." }
Ok "Docker engine and compose v2 available"

Step "Preparing environment file"
if (-not (Test-Path (Join-Path $Root ".env"))) {
    Copy-Item (Join-Path $Root ".env.example") (Join-Path $Root ".env")
    Ok "Created .env from .env.example"
} else {
    Ok ".env already exists (kept)"
}

# Read ports from .env so the summary is accurate.
$envMap = @{}
Get-Content (Join-Path $Root ".env") | Where-Object { $_ -match "^\s*[A-Z_]+=" } | ForEach-Object {
    $k, $v = $_ -split "=", 2; $envMap[$k.Trim()] = $v.Trim()
}
$OdooPort     = if ($envMap.ODOO_PORT)     { $envMap.ODOO_PORT }     else { "8069" }
$BackendPort  = if ($envMap.BACKEND_PORT)  { $envMap.BACKEND_PORT }  else { "8000" }
$FrontendPort = if ($envMap.FRONTEND_PORT) { $envMap.FRONTEND_PORT } else { "5173" }

Step "Building and starting containers (first run downloads images; this can take several minutes)"
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { throw "docker compose up failed. Inspect with: docker compose logs" }
Ok "Containers started"

# odoo-init updates the addon in the database, but a running Odoo keeps the old Python code in memory.
Step "Restarting Odoo so it loads the current addon code"
docker compose restart odoo
if ($LASTEXITCODE -ne 0) { throw "Could not restart odoo. Inspect with: docker compose logs odoo" }
Ok "Odoo restarted"

Step "Waiting for the REPLAY API and the Odoo target to become ready"
$deadline = (Get-Date).AddSeconds($TimeoutSeconds)
$ready = $false
while ((Get-Date) -lt $deadline) {
    try {
        $target = Invoke-RestMethod -Uri "http://localhost:$BackendPort/api/target" -TimeoutSec 8
        if ($target.reachable -and $target.addon_state -eq "installed") { $ready = $true; break }
        $state = if ($target.error) { $target.error } else { "addon state: $($target.addon_state)" }
        Write-Host "    ... target not ready yet ($state)" -ForegroundColor DarkGray
    } catch {
        Write-Host "    ... API not reachable yet" -ForegroundColor DarkGray
    }
    Start-Sleep -Seconds 5
}

if (-not $ready) {
    Warn "Timed out after $TimeoutSeconds s. The stack may still be initialising."
    Warn "Check progress with: docker compose ps   and   docker compose logs -f odoo-init odoo backend"
    exit 1
}
Ok "Odoo $($target.server_version) reachable, replay_lab installed, latency $($target.latency_ms) ms"

Write-Host ""
Write-Host "REPLAY is running:" -ForegroundColor Green
Write-Host "  Dashboard   http://localhost:$FrontendPort"
Write-Host "  API docs    http://localhost:$BackendPort/docs"
Write-Host "  Odoo        http://localhost:$OdooPort   (login: admin / admin)"
Write-Host ""
Write-Host "Stop with: .\scripts\stop.ps1    Full reset (deletes data): .\scripts\reset.ps1"
