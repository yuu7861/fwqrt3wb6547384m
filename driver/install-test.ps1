[CmdletBinding()]
param(
	[switch]$ConfirmTestInstall,
	[string]$PackagePath,
	[string]$ExpectedHardwareId
)

$ErrorActionPreference = 'Stop'
if ([string]::IsNullOrWhiteSpace($PackagePath)) {
	$PackagePath = Join-Path $PSScriptRoot 'PadBridge.MouseFilter\x64\Debug\PadBridge.MouseFilter'
}
if (-not $ConfirmTestInstall) {
	throw 'Use -ConfirmTestInstall. Install only on a VM or test PC.'
}
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
	throw 'Run this script from an elevated PowerShell.'
}
$inf = Join-Path $PackagePath 'PadBridge.MouseFilter.inf'
if (-not (Test-Path $inf)) { throw "INF not found: $inf" }
if (-not [string]::IsNullOrWhiteSpace($ExpectedHardwareId)) {
	$normalizedHardwareId = $ExpectedHardwareId.Trim() -replace '^\\\\\?\\', ''
	if (-not (Select-String -Path $inf -Pattern [regex]::Escape($normalizedHardwareId) -Quiet)) {
		throw "The package INF does not target $normalizedHardwareId. Rebuild and re-sign the package first."
	}
}
Write-Warning 'Use two spare mice and a recovery path. Do not use an unverified production PC.'
Write-Host 'This package adds the PadBridge filter to a matching device; it does not replace the vendor function driver.'
pnputil.exe /add-driver $inf /install
