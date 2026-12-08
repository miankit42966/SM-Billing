@echo off
cd /d "%~dp0"
echo Installing application packages...
call npm install
if errorlevel 1 pause & exit /b 1
call npm run setup
if errorlevel 1 pause & exit /b 1
echo.
echo Setup completed successfully.
