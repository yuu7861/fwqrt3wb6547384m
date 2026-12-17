[CmdletBinding()]
param([switch]$Confirm)
$ErrorActionPreference = 'Stop'
if (-not $Confirm) { throw 'Use -Confirm. Test signing is for a VM or test PC only.' }
if (-not ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Run this script as administrator.' }
bcdedit.exe /set testsigning on
Write-Warning 'Reboot is required. Secure Boot or policy may prevent this change.'
