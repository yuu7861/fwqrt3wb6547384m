@echo off
setlocal
cd /d "%~dp0"
if not exist "build\dz2.exe" (
  echo dz2.exe not found. Run build.bat first.
  pause
  exit /b 1
)
powershell -NoProfile -Command "Start-Process -FilePath '%~dp0build\dz2.exe' -Verb RunAs"