# Wakes the PC for the radar's morning run and keeps it awake until the digest
# is sent (scripts/after-wake.mjs does the work).
#
#   .\scripts\wake-radar.ps1 -Install              daily at 06:55
#   .\scripts\wake-radar.ps1 -Install -Once 21:30  one test run today
#   .\scripts\wake-radar.ps1 -Uninstall            removes both tasks
#
# Works when the PC sleeps and the user is still signed in, not when it is shut
# down. ASCII only: Windows PowerShell 5.1 reads this file without a BOM as ANSI.
param([switch]$Install, [switch]$Uninstall, [string]$Once)
$ErrorActionPreference = 'Stop'
$daily = 'Job-Radar wake'
$test = 'Job-Radar wake test'

if ($Uninstall) {
    Get-ScheduledTask -TaskName $daily, $test -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false
    return
}

if ($Install) {
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -File `"$PSCommandPath`""
    # StartWhenAvailable: if the wake-up failed, the script runs as soon as the
    # PC is back, because n8n's timers need the restart then as well.
    $settings = New-ScheduledTaskSettingsSet -WakeToRun -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
    if ($Once) { $name = $test; $trigger = New-ScheduledTaskTrigger -Once -At $Once }
    else { $name = $daily; $trigger = New-ScheduledTaskTrigger -Daily -At '06:55' }
    Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
    Get-ScheduledTaskInfo -TaskName $name | Select-Object TaskName, NextRunTime
    return
}

# After a timer wake-up Windows sleeps again within two minutes unless a
# program asks it to stay awake. The request ends with this process.
Add-Type -Namespace JobRadar -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
$continuousAndSystemRequired = [uint32]2147483649 # 0x80000000 + 0x00000001
if ([JobRadar.Power]::SetThreadExecutionState($continuousAndSystemRequired) -eq 0) { throw 'Windows refused to stay awake' }

# 42: the system is entering sleep.
$sleep = Get-WinEvent -MaxEvents 1 -ErrorAction SilentlyContinue -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power'; Id = 42 }
$sleptAt = if ($sleep) { $sleep.TimeCreated.ToUniversalTime().ToString('o') } else { '' }

Set-Location (Split-Path $PSScriptRoot)
node scripts/after-wake.mjs $sleptAt
exit $LASTEXITCODE
