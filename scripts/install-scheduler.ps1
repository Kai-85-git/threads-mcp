param(
    [string]$TaskName = 'IRIS Threads MCP Scheduler',
    [switch]$Enable
)
$ErrorActionPreference = 'Stop'

$repository = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$entry = Join-Path $repository 'dist/src/index.js'
if (-not (Test-Path -LiteralPath $entry)) {
    throw '先に npm run build を実行してください。'
}
$node = (Get-Command node.exe).Source
$existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
if ($existing -and $existing.Description -ne "Threads MCP scheduler $repository") {
    throw '同じ名前の別のタスクがあるため登録を止めました。'
}

function Quote-Literal([string]$Value) {
    return "'" + $Value.Replace("'", "''") + "'"
}
$script = 'Set-Location -LiteralPath ' + (Quote-Literal $repository) +
    '; & ' + (Quote-Literal $node) + ' ' + (Quote-Literal $entry) +
    ' --run-due; exit $LASTEXITCODE'
# EncodedCommand preserves Japanese paths and runs with a hidden window.
$encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -EncodedCommand $encoded"
$trigger = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 1)
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -MultipleInstances IgnoreNew -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10)
$settings.Enabled = [bool]$Enable
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description "Threads MCP scheduler $repository" -Force |
    Select-Object TaskName, State
