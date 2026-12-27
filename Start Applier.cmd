@echo off
title Applier
cd /d "%~dp0"
where node >nul 2>nul || (echo Applier needs Node.js 22.18 or newer. Get it from https://nodejs.org and open this again. & pause & exit /b 1)
node scripts\start.ts
if errorlevel 1 pause
