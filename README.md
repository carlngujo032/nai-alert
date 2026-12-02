# School Alert - Nissi Academy Inc. (version 2)

One tap on the admin page -> every classroom computer shows a full-screen red alert with its own siren,
and teachers' phones get a notification. You see live who responded, and every alert is saved as a report.

    [Admin page: Vercel] --> [Server: Render + Neon database] --> [School Alert app on each PC]
                                                            \-> [Teachers' phones (push)]

Folders: server/ (Render)   web/ (Vercel)   receiver/ (Windows app)

## WHAT'S NEW IN VERSION 2
1. Several admin logins. Every alert records who sent it.
2. Alert history and drill reports (download or print).
3. Teachers can get alerts on their own phones.
4. The classroom app updates itself (no more USB after this one install).
5. The dashboard shows which app version each room runs.

---------------------------------------------------------------
## A. UPDATE THE SERVER AND WEBSITE (about 5 minutes)
1. Extract this zip. Copy the folders server, web and receiver into C:\school-emergency-alert and choose
   "Replace the files". (The zip has no node_modules or dist, so nothing important is overwritten.
   If you added your own sound to receiver\sounds.js, add that line again.)
2. In Git Bash:
       cd /c/school-emergency-alert
       git add .
       git commit -m "Version 2"
       git push
3. Render and Vercel redeploy by themselves (1-2 minutes). Nothing new to set in Render.
   The new database tables and the phone-notification keys are created automatically.
4. Open the admin page and log in. NEW: type the username  owner  and your usual ADMIN_PASSWORD.
   (Everybody has to log in once again after this update.)

## B. ADD ADMINS (owner only)
Admin page -> "Admins" -> type name, username and password (8+ characters) -> Add admin.
- Admin: can send/clear alerts and read the history.
- Owner: also manages rooms, sounds, teacher phones and admins.
Forgot a password? Owner -> Admins -> Reset password. Deleting an admin logs them out immediately.
Changing ADMIN_PASSWORD in Render logs out everybody (use this if a phone is lost).

## C. HISTORY AND DRILL REPORTS
Admin page -> "History & drill reports". Tap an alert to see each room's response time, who did not
answer, and which rooms were offline. "Download file" saves a spreadsheet-ready file; "Print" makes a
page for your drill report.

## D. TEACHER PHONES (push alerts)
1. Admin page (owner) -> "Teacher phones". It shows a web address and a 6-letter code.
2. Give teachers both. On their phone they open  <your site>/teacher.html , type their name and the code,
   and tap "Turn on alerts".
   - Android: use Chrome.
   - iPhone: first tap Share -> Add to Home Screen, then open the Alert icon and turn on alerts
     (needs iOS 16.4 or newer).
3. Press "Send test notification" to check.
Notes: silent mode and Do Not Disturb can still mute notifications, and phone push is not guaranteed
to be instant. It is an extra layer, never the main alarm.
Change the code anytime with "New code" (phones already added keep working).

## E. CLASSROOM APP WITH AUTO-UPDATE
Do this ONE time (the old app was installed for all users, the new one installs per user so it can
update without asking for an administrator):
1. Create a PUBLIC repository on GitHub named  nai-alert-releases  (put nothing in it but a README).
   It only holds installers, no passwords.
2. Build the new installer on your admin PC (Command Prompt):
       cd /d C:\school-emergency-alert\receiver
       npm install
       npm run build
   Result in receiver\dist:  School-Alert-Setup-1.1.0.exe  and  latest.yml
3. On each classroom PC: uninstall the old "School Alert" (Settings -> Apps), then run
   School-Alert-Setup-1.1.0.exe. Your room token is kept, so you do NOT type it again.
   Then double-click setup-watchdog.bat (no administrator needed).
4. In your repo nai-alert-releases: Releases -> Draft a new release -> tag  v1.1.0  -> drag in these 3 files
   from receiver\dist:  School-Alert-Setup-1.1.0.exe, School-Alert-Setup-1.1.0.exe.blockmap, latest.yml
   -> Publish release.   (This first release is the base for future updates.)

### Every future update (no USB, no visiting classrooms)
1. Change the app (for example receiver\sounds.js or main.js).
2. In receiver\package.json raise "version" (1.1.0 -> 1.1.1).
3. npm run build
4. New release on nai-alert-releases: tag v1.1.1, drag the same 3 files (new version numbers), Publish.
5. Every PC checks about every 4 hours, downloads the update, and restarts the app by itself when no
   alert is showing. The admin page shows each room's version, so you can see who updated.
Important: ALL 3 files must be uploaded, and the file names must stay as built (no renaming).

---------------------------------------------------------------
## Keep as before
- Server on Render (Starter plan recommended), database on Neon, site on Vercel.
- PCs: sleep set to Never, volume high. Check the dashboard in the morning: every room "Online".
- Alert wording: edit ALERTS in server/server.js. Sounds: Admin page -> Alert sounds (owner).
- This is an extra layer. Keep the official school bell and procedures as the main alarm.
