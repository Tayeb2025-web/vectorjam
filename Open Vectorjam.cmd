@echo off
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo vectorjam needs Node.js 20.19+ or 22.12+ to start.
  pause
  exit /b 1
)
powershell.exe -NoProfile -Command "try { if ((Invoke-WebRequest -Uri 'http://127.0.0.1:4761/' -UseBasicParsing -TimeoutSec 1).Content.Contains('<title>vectorjam</title>')) { exit 0 } } catch {}; exit 1" >nul 2>nul
if not errorlevel 1 (
  start "" "http://127.0.0.1:4761/"
  exit /b 0
)
if not exist "node_modules\vite\bin\vite.js" (
  call npm.cmd ci --no-audit --no-fund
  if errorlevel 1 goto failed
)
if not exist "dist\index.html" (
  call npm.cmd run build
  if errorlevel 1 goto failed
)
call npm.cmd run preview -- --open
if errorlevel 1 goto failed
exit /b 0

:failed
echo vectorjam could not start. See the error above.
pause
exit /b 1
