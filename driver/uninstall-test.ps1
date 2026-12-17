[CmdletBinding()]
param(
	[switch]$ConfirmTestUninstall
)

$ErrorActionPreference = 'Stop'
if (-not $ConfirmTestUninstall) {
	throw 'Use -ConfirmTestUninstall.'
}
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
	throw 'Run this script from an elevated PowerShell.'
}
Write-Host 'Run pnputil /enum-drivers and enter the PadBridge Published Name.'
$publishedName = Read-Host 'Enter oem##.inf, or leave blank to cancel'
if ([string]::IsNullOrWhiteSpace($publishedName)) { return }
pnputil.exe /delete-driver $publishedName /uninstall /force
