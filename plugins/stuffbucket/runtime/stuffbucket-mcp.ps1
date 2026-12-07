# Runs the stuffbucket-mcp binary built for this Windows CPU and returns its exit code.
# PROCESSOR_ARCHITEW6432 holds the native CPU when PowerShell itself runs emulated.
$ErrorActionPreference = 'Stop'

$arch = if ($env:PROCESSOR_ARCHITEW6432) { $env:PROCESSOR_ARCHITEW6432 } else { $env:PROCESSOR_ARCHITECTURE }
$exe = if ($arch -eq 'ARM64') {
  Join-Path $PSScriptRoot 'windows-arm64/stuffbucket-mcp.exe'
} else {
  Join-Path $PSScriptRoot 'stuffbucket-mcp.exe'
}

& $exe @args
exit $LASTEXITCODE
