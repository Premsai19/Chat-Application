@echo off
title Chat Server (Backend)
cd /d %~dp0server
echo Starting Express + Socket.IO Server...
npm start
pause
