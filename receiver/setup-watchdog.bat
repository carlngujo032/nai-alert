@echo off
REM Starts School Alert every minute. If it is already running, nothing happens.
REM No administrator needed. Run it while logged in to the account used on this PC.
set "EXE="
for %%P in ("%LOCALAPPDATA%\Programs\School Alert\School Alert.exe" "%LOCALAPPDATA%\Programs\school-alert\School Alert.exe" "C:\Program Files\School Alert\School Alert.exe") do if exist %%P if not defined EXE set "EXE=%%~P"
if not defined EXE goto missing
schtasks /create /tn "SchoolAlertWatchdog" /tr "\"%EXE%\"" /sc minute /mo 1 /f
echo.
echo Found: %EXE%
echo Done. School Alert will relaunch within 1 minute if it is closed.
pause
exit /b
:missing
echo School Alert is not installed for this account yet. Install it first.
pause
