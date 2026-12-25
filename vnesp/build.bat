@echo off
setlocal enabledelayedexpansion

set "PF86=%ProgramFiles(x86)%"
set "VSWHERE=%PF86%\Microsoft Visual Studio\Installer\vswhere.exe"
set "VSPATH="

if exist "%VSWHERE%" (
  for /f "usebackq delims=" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSPATH=%%i"
)

if not defined VSPATH (
  echo.
  echo  [!] Visual Studio C++ tools not found.
  echo      Install "Desktop development with C++" workload first.
  echo.
  pause
  exit /b 1
)

call "%VSPATH%\Common7\Tools\VsDevCmd.bat" -arch=x64 -host_arch=x64 >nul
if errorlevel 1 (
  echo  [!] Failed to set up the build environment.
  pause
  exit /b 1
)

if not exist bin mkdir bin

cl /nologo /std:c++20 /EHsc /O2 /Ob3 /Oi /Ot /GL /GS- /utf-8 /DNDEBUG /DUNICODE /D_UNICODE ^
   /Fe:bin\vnesp.exe src\*.cpp ^
   /link /LTCG /SUBSYSTEM:WINDOWS user32.lib gdi32.lib advapi32.lib

if errorlevel 1 (
  echo.
  echo  [!] Build failed. Read the errors above.
  pause
  exit /b 1
)

echo.
echo  OK: bin\vnesp.exe
pause