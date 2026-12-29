param([ValidateSet('native','docker')][string]$Mode = 'native')
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
  if (Test-Path '.env.local') { throw 'Konfigurasi sudah ada. Periksa docs/UPDATE.md.' }
  if ($Mode -eq 'native') {
    Get-Command psql.exe | Out-Null
    npm.cmd ci
    if ($LASTEXITCODE -ne 0) { throw 'npm ci gagal.' }
    $password = Read-Host 'Sandi postgres lokal' -AsSecureString
    $env:LUMAPOS_SETUP_PASSWORD = [System.Net.NetworkCredential]::new('', $password).Password
  }
  try {
    node.exe scripts/install.mjs $Mode
    if ($LASTEXITCODE -ne 0) { throw 'Instalasi berhenti. Periksa pesan di atas.' }
  } finally {
    Remove-Item Env:LUMAPOS_SETUP_PASSWORD -ErrorAction SilentlyContinue
  }
  if ($Mode -eq 'native') {
    npm.cmd run build
    if ($LASTEXITCODE -ne 0) { throw 'Build gagal.' }
    Write-Output 'Jalankan npm.cmd start -- -H 127.0.0.1'
  }
} finally { Pop-Location }
