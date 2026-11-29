@echo off
setlocal

rem --- Modify settings here -------------------------------------------------
set "WICKLINE_SETTINGS_FILE=%~dp0wickline-settings.json"
set "PORT=5173"
rem Browser: empty = standard browser.
rem set "BROWSER=C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe"
set "BROWSER="
rem -----------------------------------------------------------------------------------

cd /d "%~dp0"
if not exist package.json (
  echo package.json not found. Please place in wickline dir.
  pause
  exit /b 1
)

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js was not found. please install Node.js: https://nodejs.org
  pause
  exit /b 1
)

if not exist node_modules (
  echo First start: installing dependencies ...
  call npm install
  if errorlevel 1 (
    echo npm install failed.
    pause
    exit /b 1
  )
)

rem start server in own window. close window = close app
start "Wickline Server" cmd /k "echo Settings: %WICKLINE_SETTINGS_FILE% & npm start"

rem wait for server (30 Sec max)
set /a tries=0
:wait
curl -s -o nul "http://localhost:%PORT%/api/health" && goto ready
set /a tries+=1
if %tries% geq 30 goto ready
ping -n 2 127.0.0.1 >nul
goto wait

:ready
rem always start with localhost: only then settings file is used
if defined BROWSER (
  start "" "%BROWSER%" "http://localhost:%PORT%"
) else (
  start "" "http://localhost:%PORT%"
)
endlocal
