param([ValidateSet('native','docker','auto')][string]$Mode = 'native')
$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try {
  & "$PSScriptRoot\lumapos.ps1" install -Mode $Mode -NonInteractive
  if ($LASTEXITCODE -ne 0) { throw 'Instalasi berhenti. Periksa pesan di atas.' }
} finally { Pop-Location }
