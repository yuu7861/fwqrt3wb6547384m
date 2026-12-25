@echo off
setlocal
cd /d "%~dp0"

set "VSWHERE=%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe"
if not exist "%VSWHERE%" (
  echo [ERROR] Visual Studio not found.
  pause
  exit /b 1
)

set "VSDIR="
for /f "usebackq tokens=*" %%i in (`"%VSWHERE%" -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath`) do set "VSDIR=%%i"
if not defined VSDIR (
  echo [ERROR] MSVC x64 toolset not installed.
  pause
  exit /b 1
)

call "%VSDIR%\VC\Auxiliary\Build\vcvars64.bat" >nul 2>nul
if errorlevel 1 (
  echo [ERROR] vcvars64 failed.
  pause
  exit /b 1
)

if not exist build mkdir build
pushd build

cl /nologo /std:c++17 /EHsc /O2 /MT /utf-8 /permissive- /W3 ^
   /D_CRT_SECURE_NO_WARNINGS /D_WIN32_WINNT=0x0A00 /DUNICODE /D_UNICODE ^
   /I..\src ..\src\main.cpp /Fe:dz2.exe ^
   /link gdiplus.lib psapi.lib user32.lib gdi32.lib comctl32.lib shell32.lib

if errorlevel 1 (
  popd
  echo.
  echo [ERROR] build failed.
  pause
  exit /b 1
)

popd
echo.
echo === BUILD OK ===
echo %~dp0build\dz2.exe
pause