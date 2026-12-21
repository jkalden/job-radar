<#
.SYNOPSIS
Copies new agent-search lists to the radar on the server, where the hourly
pickup imports them (plan addendum 9).

.DESCRIPTION
Self-contained: needs only the OpenSSH client that comes with Windows (ssh,
scp) and an ssh key the server accepts. No repository, Node.js or Docker. On
the laptop, copy this one file anywhere and run it after the agent search has
written its list.

Pushes every *.csv in -Folder that is new or changed since its last successful
push (marker .pushed.json in the same folder). Each list is copied as .part,
which the pickup ignores, and then renamed, so the pickup never reads half a file.

  $env:RADAR_SSH_HOST = 'radar-server'        # ssh name of the server; never in the repository
  .\agent-push.ps1 -Folder C:\path\to\agent-search
  .\agent-push.ps1                            # in the repository: data\private\agent-search
  .\agent-push.ps1 -SelfTest                  # checks the selection logic with invented files
#>
param(
  [string]$Folder = (Join-Path $PSScriptRoot '..\data\private\agent-search'),
  [string]$ServerDir = $(if ($env:RADAR_SERVER_DIR) { $env:RADAR_SERVER_DIR } else { '/opt/job-radar' }),
  [switch]$SelfTest
)
$ErrorActionPreference = 'Stop'

function Read-Marker([string]$Path) {
  $marker = @{}
  if (Test-Path -LiteralPath $Path) {
    (Get-Content -LiteralPath $Path -Raw | ConvertFrom-Json).PSObject.Properties | ForEach-Object { $marker[$_.Name] = $_.Value }
  }
  $marker
}

function Write-Marker([hashtable]$Marker, [string]$Path) {
  # Written whole and then renamed, so an abort never leaves half a marker.
  $Marker | ConvertTo-Json | Set-Content -LiteralPath "$Path.tmp" -Encoding UTF8
  Move-Item -LiteralPath "$Path.tmp" -Destination $Path -Force
}

function Get-PendingList([string]$Folder, [hashtable]$Pushed) {
  Get-ChildItem -LiteralPath $Folder -Filter '*.csv' -File | Sort-Object Name | ForEach-Object {
    $hash = (Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash
    if ($Pushed[$_.Name] -ne $hash) { [pscustomobject]@{ Name = $_.Name; Hash = $hash } }
  }
}

# Both end up in a remote shell command, so only plain names pass.
function Assert-SafeName([string]$Name, [string]$Dir) {
  if ($Name -notmatch '^[\w.-]+\.csv$') { throw "unexpected list name: $Name" }
  if ($Dir -notmatch '^[\w./-]+$') { throw "unexpected server folder: $Dir" }
}

function Invoke-Checked([string]$Command, [string[]]$Arguments) {
  & $Command @Arguments
  if ($LASTEXITCODE -ne 0) { throw "$Command failed with exit code $LASTEXITCODE" }
}

if ($SelfTest) {
  $dir = Join-Path ([IO.Path]::GetTempPath()) "agent-push-selftest-$PID"
  New-Item -ItemType Directory -Path $dir | Out-Null
  try {
    # Invented content only.
    Set-Content -LiteralPath (Join-Path $dir '2027-02-01.csv') -Value 'titel;firma;url'
    Set-Content -LiteralPath (Join-Path $dir '2027-02-03.csv') -Value 'titel;firma;url'
    Set-Content -LiteralPath (Join-Path $dir '2027-02-03.report.md') -Value 'not a list'
    $marker = Join-Path $dir '.pushed.json'
    $pending = @(Get-PendingList $dir (Read-Marker $marker))
    if (($pending.Name -join ',') -ne '2027-02-01.csv,2027-02-03.csv') { throw "new lists: $($pending.Name -join ',')" }
    $pushed = Read-Marker $marker
    $pushed[$pending[0].Name] = $pending[0].Hash
    Write-Marker $pushed $marker
    $pending = @(Get-PendingList $dir (Read-Marker $marker))
    if (($pending.Name -join ',') -ne '2027-02-03.csv') { throw "after one push: $($pending.Name -join ',')" }
    Add-Content -LiteralPath (Join-Path $dir '2027-02-01.csv') -Value 'AI Engineer;Musterwerk GmbH;https://musterwerk.example/jobs/1'
    $pending = @(Get-PendingList $dir (Read-Marker $marker))
    if (($pending.Name -join ',') -ne '2027-02-01.csv,2027-02-03.csv') { throw "after a change: $($pending.Name -join ',')" }
    Assert-SafeName '2027-02-01.csv' '/opt/job-radar'
    foreach ($bad in @(@('x;touch y.csv', '/opt/job-radar'), @('a.csv', '/opt/$(id)'))) {
      $refused = $false
      try { Assert-SafeName $bad[0] $bad[1] } catch { $refused = $true }
      if (-not $refused) { throw "not refused: $($bad -join ' ')" }
    }
    Write-Output 'agent-push self-test passed'
  } finally {
    Remove-Item -LiteralPath $dir -Recurse -Force
  }
  return
}

$server = $env:RADAR_SSH_HOST
if (-not $server) { throw 'Set RADAR_SSH_HOST to the server''s ssh name first.' }
if (-not (Test-Path -LiteralPath $Folder -PathType Container)) { throw "No list folder $Folder; pass -Folder." }
$remote = "$($ServerDir.TrimEnd('/'))/data/private/agent-search"
$markerPath = Join-Path $Folder '.pushed.json'
$pushed = Read-Marker $markerPath
$pending = @(Get-PendingList $Folder $pushed)

Push-Location -LiteralPath $Folder # scp gets bare names, never a drive letter it could read as a host
try {
  if ($pending.Count) { Assert-SafeName $pending[0].Name $ServerDir; Invoke-Checked ssh @($server, "mkdir -p $remote") }
  foreach ($list in $pending) {
    Assert-SafeName $list.Name $ServerDir
    Invoke-Checked scp @('-q', $list.Name, "${server}:$remote/$($list.Name).part")
    Invoke-Checked ssh @($server, "mv $remote/$($list.Name).part $remote/$($list.Name)")
    $pushed[$list.Name] = $list.Hash
    Write-Marker $pushed $markerPath
    Write-Output "pushed $($list.Name)"
  }
  if (-not $pending.Count) { Write-Output 'no new list' }
} finally {
  Pop-Location
}
