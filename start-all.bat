@echo off
title Chat Application Launcher
echo ===================================================
echo   Starting Real-Time Chat Application (Client + Server)
echo ===================================================
echo.

start "Chat Server" cmd /k "cd /d %~dp0server && npm start"
start "Chat Client" cmd /k "cd /d %~dp0client && npm run dev"

echo Both services launched in separate windows!
echo - Server: http://localhost:5000
echo - Client: http://localhost:3000
echo.
pause
