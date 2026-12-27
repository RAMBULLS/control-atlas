# Stop one explicitly selected static server from this checkout.
param(
  [int]$TaskProcessId,
  [int]$Port,
  [switch]$DryRun
)

$ErrorActionPreference = 'Stop'
if ($TaskProcessId -lt 2 -or $Port -lt 1 -or $Port -gt 65535) {
  Write-Error 'Use -TaskProcessId <server PID> -Port <TCP port> [-DryRun].'
  exit 2
}
$repositoryRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).Path
$cleanupArguments = @('--pid', [string]$TaskProcessId, '--port', [string]$Port)
if ($DryRun) { $cleanupArguments += '--dry-run' }
& node (Join-Path $repositoryRoot 'tools/ports-free-win.mjs') @cleanupArguments
exit $LASTEXITCODE
