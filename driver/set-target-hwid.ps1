[CmdletBinding()]
param(
	[Parameter(Mandatory = $true)]
	[string]$HardwareId
)

$ErrorActionPreference = 'Stop'
$inx = Join-Path $PSScriptRoot 'PadBridge.MouseFilter\PadBridge.MouseFilter.inx'
if (-not (Test-Path $inx)) {
	throw "INX not found: $inx"
}

$normalized = $HardwareId.Trim() -replace '^\\\\\?\\', ''
if ($normalized -notmatch '^HID\\VID_[0-9A-F]{4}&PID_[0-9A-F]{4}') {
	throw "Expected a HID hardware ID such as HID\VID_1234&PID_5678."
}

$backup = "$inx.bak"
if (-not (Test-Path $backup)) {
	Copy-Item $inx $backup
}

$lines = Get-Content $inx
$changed = $false
for ($i = 0; $i -lt $lines.Count; $i++) {
	if ($lines[$i].TrimStart().StartsWith(';')) { continue }
	if ($lines[$i] -notmatch 'PadBridge\.MouseFilter\.DeviceDesc.*HID\\') { continue }

	$lines[$i] = [regex]::Replace($lines[$i], 'HID\\[^\s;]+', $normalized, 1)
	$changed = $true
	break
}

if (-not $changed) {
	throw 'The PadBridge device model line was not found in the INX file.'
}

Set-Content -Path $inx -Value $lines -Encoding utf8
Write-Host "Updated: $inx"
Write-Host "Target HWID: $normalized"
Write-Host "Backup: $backup"
Write-Host 'Now rebuild the driver project so INF, CAT, and the test signature are regenerated.'
