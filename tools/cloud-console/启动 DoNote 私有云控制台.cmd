@echo off
chcp 65001 >nul
title DoNote Cloud Console
cd /d "%~dp0"
echo Starting DoNote Cloud Console (127.0.0.1 loopback + SSH)...
where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js not found in PATH.
  pause
  exit /b 1
)
node "%~dp0server.mjs"
if errorlevel 1 (
  echo.
  echo [ERROR] Cloud Console exited unexpectedly.
  pause
)
