@echo off
rem EmploymentOS Test Grounds: runs every test, builds the app and opens it at http://127.0.0.1:7815
rem Close this window to stop the server.
cd /d "%~dp0"
rem Prefer the standard Node installation.
set "PATH=%ProgramFiles%\nodejs;%PATH%"
title EmploymentOS Test Grounds (port 7815)
if not exist node_modules (
  echo Installing packages for the first time...
  call npm install --ignore-scripts || goto :fail
)
node scripts\test-grounds-status.mjs
node node_modules\vite\bin\vite.js build apps\web || goto :fail
start "" http://127.0.0.1:7815/test-grounds
node --import tsx apps\api\src\main.ts
goto :eof
:fail
echo.
echo Something failed above. Leave this window open to review the error.
pause
