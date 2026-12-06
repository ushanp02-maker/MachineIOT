[CmdletBinding()]
param(
    [switch]$Demo
)

$ErrorActionPreference = 'Stop'
$controller = Join-Path $PSScriptRoot 'scripts\local-stack.py'
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'
$action = if ($Demo) { 'demo' } else { 'start' }

if (Test-Path -LiteralPath $python -PathType Leaf) {
    & $python $controller $action
} elseif (Get-Command py.exe -ErrorAction SilentlyContinue) {
    & py.exe -3.12 $controller $action
} else {
    Write-Error 'Python 3.12 is required. See the one-time setup in README.md.'
    exit 1
}
exit $LASTEXITCODE
