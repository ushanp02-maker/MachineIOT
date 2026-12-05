# Dot-source from the repository root, or invoke from a child directory.
param([string]$Path = (Join-Path $PSScriptRoot '..\.env'))
Get-Content -LiteralPath $Path | ForEach-Object {
    if ($_ -match '^([A-Za-z_][A-Za-z0-9_]*)=(.*)$') {
        [System.Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process')
    }
}
