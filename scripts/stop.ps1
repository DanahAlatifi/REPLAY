<#
.SYNOPSIS
  Stop the REPLAY stack. Data (PostgreSQL and Odoo volumes) is kept.
#>
$ErrorActionPreference = "Stop"
Set-Location (Split-Path -Parent $PSScriptRoot)
docker compose down
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "REPLAY stopped. Data volumes were kept." -ForegroundColor Green
