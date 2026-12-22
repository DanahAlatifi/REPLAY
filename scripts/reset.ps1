<#
.SYNOPSIS
  Stop the REPLAY stack AND delete its volumes (Odoo database, run history, filestore).

.PARAMETER Force
  Skip the confirmation prompt.
#>
[CmdletBinding()]
param([switch]$Force)

$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)

if (-not $Force) {
    $answer = Read-Host "This deletes all REPLAY data (Odoo database and run history). Type YES to continue"
    if ($answer -ne "YES") { Write-Host "Cancelled."; exit 0 }
}
docker compose down -v --remove-orphans
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "REPLAY stack and volumes removed. Run .\scripts\setup.ps1 to start fresh." -ForegroundColor Green
