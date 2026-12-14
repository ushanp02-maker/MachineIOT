$ErrorActionPreference = 'Stop'
$controller = Join-Path $PSScriptRoot 'scripts\local-stack.py'
$python = Join-Path $PSScriptRoot '.venv\Scripts\python.exe'

if (Test-Path -LiteralPath $python -PathType Leaf) {
    & $python $controller stop
} elseif (Get-Command py.exe -ErrorAction SilentlyContinue) {
    & py.exe -3.12 $controller stop
} else {
    Write-Error 'Python 3.12 is required to stop the MachineIOT services.'
    exit 1
}
exit $LASTEXITCODE
