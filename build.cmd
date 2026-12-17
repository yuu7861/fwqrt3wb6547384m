@echo off
setlocal
set "PROJECT=%~dp0src\PadBridge.App\PadBridge.App.csproj"
set "OUTPUT=%~dp0PadBridge-build"

dotnet publish "%PROJECT%" --configuration Release --runtime win-x64 --self-contained false --output "%OUTPUT%"
if errorlevel 1 exit /b %ERRORLEVEL%

echo Release executable: "%OUTPUT%\PadBridge.App.exe"
