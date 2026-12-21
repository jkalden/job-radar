# Wakes the PC for the radar's morning run and keeps it awake until the digest
# is sent (scripts/after-wake.mjs does the work). The same task runs after every
# wake-up from sleep during the day, so n8n's timers are right again
# (addendum 8, package D). A second task picks up new lists of the agent search
# hourly (npm run agent:import without a file).
#
#   .\scripts\wake-radar.ps1 -Install              both tasks: 06:55 and after
#                                                  every wake-up; pickup hourly
#                                                  at minute 50, 06:50 to 20:50
#   .\scripts\wake-radar.ps1 -Install -Once 21:30  one test run of the wake task today
#   .\scripts\wake-radar.ps1 -Uninstall            removes all three tasks
#   .\scripts\wake-radar.ps1 -Pickup               what the pickup task runs
#
# Works when the PC sleeps and the user is still signed in, not when it is shut
# down. ASCII only: Windows PowerShell 5.1 reads this file without a BOM as ANSI.
param([switch]$Install, [switch]$Uninstall, [string]$Once, [switch]$Pickup)
$ErrorActionPreference = 'Stop'
$daily = 'Job-Radar wake'
$test = 'Job-Radar wake test'
$pickupTask = 'Job-Radar agent pickup'

if ($Uninstall) {
    Get-ScheduledTask -TaskName $daily, $test, $pickupTask -ErrorAction SilentlyContinue | Unregister-ScheduledTask -Confirm:$false
    return
}

if ($Install) {
    $action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -File `"$PSCommandPath`""
    # StartWhenAvailable: if the wake-up failed, the script runs as soon as the
    # PC is back, because n8n's timers need the restart then as well.
    $settings = New-ScheduledTaskSettingsSet -WakeToRun -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 2)
    if ($Once) { $name = $test; $trigger = New-ScheduledTaskTrigger -Once -At $Once }
    else {
        $name = $daily
        # Event 1 of Power-Troubleshooter: the system returned from sleep or hibernation.
        $resumed = Get-CimClass -Namespace Root/Microsoft/Windows/TaskScheduler -ClassName MSFT_TaskEventTrigger | New-CimInstance -ClientOnly
        $resumed.Enabled = $true
        $resumed.Subscription = '<QueryList><Query Id="0" Path="System"><Select Path="System">*[System[Provider[@Name=''Microsoft-Windows-Power-Troubleshooter''] and EventID=1]]</Select></Query></QueryList>'
        $trigger = @((New-ScheduledTaskTrigger -Daily -At '06:55'), $resumed)
    }
    Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Settings $settings -Force | Out-Null
    if (-not $Once) {
        # No WakeToRun: the pickup never wakes the PC; a start missed in sleep runs after the wake-up.
        $pickupAction = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument "-NoProfile -WindowStyle Hidden -File `"$PSCommandPath`" -Pickup"
        $pickupSettings = New-ScheduledTaskSettingsSet -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit (New-TimeSpan -Hours 1)
        $hourly = New-ScheduledTaskTrigger -Daily -At '06:50'
        $hourly.Repetition = (New-ScheduledTaskTrigger -Once -At '06:50' -RepetitionInterval (New-TimeSpan -Hours 1) -RepetitionDuration (New-TimeSpan -Hours 14 -Minutes 5)).Repetition
        Register-ScheduledTask -TaskName $pickupTask -Action $pickupAction -Trigger $hourly -Settings $pickupSettings -Force | Out-Null
    }
    $name, $pickupTask | ForEach-Object { Get-ScheduledTaskInfo -TaskName $_ -ErrorAction SilentlyContinue } | Select-Object TaskName, NextRunTime
    return
}

# After a timer wake-up Windows sleeps again within two minutes unless a
# program asks it to stay awake. The request ends with this process.
Add-Type -Namespace JobRadar -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'
$continuousAndSystemRequired = [uint32]2147483649 # 0x80000000 + 0x00000001
if ([JobRadar.Power]::SetThreadExecutionState($continuousAndSystemRequired) -eq 0) { throw 'Windows refused to stay awake' }

Set-Location (Split-Path $PSScriptRoot)
if ($Pickup) {
    # cmd keeps the log in UTF-8; PowerShell 5.1 would write UTF-16.
    cmd /c "node scripts\agent-import.mjs >> data\private\agent-pickup.log 2>&1"
    exit $LASTEXITCODE
}

# 42: the system is entering sleep.
$sleep = Get-WinEvent -MaxEvents 1 -ErrorAction SilentlyContinue -FilterHashtable @{ LogName = 'System'; ProviderName = 'Microsoft-Windows-Kernel-Power'; Id = 42 }
$sleptAt = if ($sleep) { $sleep.TimeCreated.ToUniversalTime().ToString('o') } else { '' }

node scripts/after-wake.mjs $sleptAt
exit $LASTEXITCODE
