param(
  [Parameter(Position = 0)]
  [string]$Command = "",
  [ValidateSet('auto', 'docker', 'native')]
  [string]$Mode = 'auto',
  [switch]$NonInteractive,
  [switch]$Yes,
  [switch]$DryRun,
  [switch]$Systemd,
  [switch]$NoSystemd,
  [switch]$SkipGit,
  [switch]$SkipBackup,
  [switch]$Rebuild,
  [switch]$VerboseOutput,
  [Parameter(ValueFromRemainingArguments = $true)]
  [string[]]$Rest
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Push-Location $PSScriptRoot
try {
  $node = Get-Command node.exe -ErrorAction SilentlyContinue
  if ($node) {
    $argsList = @("scripts/manage.mjs")
    if ($Command) { $argsList += $Command }
    if ($Mode -ne 'auto') { $argsList += @("--mode", $Mode) }
    if ($NonInteractive) { $argsList += "--non-interactive" }
    if ($Yes) { $argsList += "--yes" }
    if ($DryRun) { $argsList += "--dry-run" }
    if ($Systemd) { $argsList += "--systemd" }
    if ($NoSystemd) { $argsList += "--no-systemd" }
    if ($SkipGit) { $argsList += "--skip-git" }
    if ($SkipBackup) { $argsList += "--skip-backup" }
    if ($Rebuild) { $argsList += "--rebuild" }
    if ($VerboseOutput) { $argsList += "--verbose" }
    if ($Rest) { $argsList += $Rest }

    & $node.Source @argsList
    exit $LASTEXITCODE
  }

  $docker = Get-Command docker.exe -ErrorAction SilentlyContinue
  if (-not $docker) {
    Write-Error "Node.js 20+ atau Docker Desktop tidak ditemukan. Pasang Node.js 24 LTS dari https://nodejs.org/ terlebih dahulu."
    exit 1
  }

  switch ($Command.ToLower()) {
    "doctor" { docker.exe compose --env-file .env.local -f docker-compose.yml ps; break }
    "status" { docker.exe compose --env-file .env.local -f docker-compose.yml ps; break }
    "start" { docker.exe compose --env-file .env.local -f docker-compose.yml up -d; break }
    "restart" { docker.exe compose --env-file .env.local -f docker-compose.yml restart lumapos-web; break }
    "stop" { docker.exe compose --env-file .env.local -f docker-compose.yml stop; break }
    "logs" { docker.exe logs --tail 60 lumapos-web; break }
    "uninstall" { docker.exe compose --env-file .env.local -f docker-compose.yml down; break }
    default {
      Write-Error "Pasang Node.js 24 LTS di Windows untuk menjalankan menu penuh atau perintah '$Command'."
      exit 1
    }
  }
} finally {
  Pop-Location
}
