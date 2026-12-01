@echo off
REM Run as Administrator, while logged in as the account used on this PC.
REM Starts School Alert every minute. If it is already running, nothing happens.
set "EXE=C:\Program Files\School Alert\School Alert.exe"
if not exist "%EXE%" goto missing
schtasks /create /tn "SchoolAlertWatchdog" /tr "\"%EXE%\"" /sc minute /mo 1 /f
echo.
echo Done. School Alert will relaunch within 1 minute if it is closed.
pause
exit /b
:missing
echo School Alert is not installed yet. Install it first.
pause
