# School Emergency Alert

You press a button on the admin page (PC or phone) -> a full-screen red EMERGENCY popup with a siren
appears on every classroom computer, on any Wi-Fi. Each room can press "WE ARE SAFE" and you see it live.

    [Your PC/phone: Vercel page] --> [Render server + Neon DB] --> [School Alert app on each classroom PC]

Folders:
- server/    -> goes to Render (Node.js + Socket.IO)
- web/       -> goes to Vercel (button + dashboard)
- receiver/  -> Windows app installed on the classroom computers (Electron)

---------------------------------------------------------------
## STEP 1 - Neon (database)
1. Create a project at neon.tech. Region: Singapore.
2. Copy the connection string (starts with postgresql://...). Tables are created automatically.

## STEP 2 - Render (server)
1. Put this whole folder in a GitHub repository.
2. Render -> New -> Web Service -> pick the repo.
   - Root Directory: server
   - Build Command: npm install
   - Start Command: npm start
   - Region: Singapore
   - Instance type: Starter (paid, always on). DO NOT use Free - it sleeps and can miss an emergency.
   - Health Check Path: /
3. Environment variables:
   - DATABASE_URL   = your Neon string
   - ADMIN_PASSWORD = a long password only you know
   - WEB_ORIGIN     = * for now (after Step 3 change it to your Vercel URL)
4. Deploy. Copy your URL, e.g. https://school-alert.onrender.com

## STEP 3 - Vercel (button page)
1. Open web/config.js and replace the URL with your Render URL.
2. Push to GitHub, then Vercel -> Add New Project -> same repo.
   - Root Directory: web
   - Framework: Other, no build command.
3. Open your Vercel site. Go back to Render and set WEB_ORIGIN to that Vercel URL.

## STEP 4 - Add classrooms
1. Open the Vercel site, log in with ADMIN_PASSWORD.
2. Add each classroom under "Add classroom". Use "Copy token" for each room.

## STEP 5 - Build the Windows app (once, on any Windows PC)
1. Install Node.js (LTS) from nodejs.org.
2. Open receiver/config.json and put your Render URL.
3. Open Command Prompt in the receiver folder:
       npm install
       npm run build
4. You get dist/School Alert Setup 1.0.0.exe. Copy it to a flash drive.

## STEP 6 - Install on each classroom computer
1. Run the installer (needs admin once). The app opens in the system tray.
2. A setup window asks for the room token. Paste that room's token and Save.
3. The tray icon tooltip should say "Connected: <room name>". The dashboard shows the room Online.
4. Right-click receiver/setup-watchdog.bat -> Run as administrator.
   This relaunches the app every minute if a student closes it.

## STEP 7 - Test
On the dashboard, hold TEST / DRILL for 2 seconds. Every online PC should show the popup.
Press "WE ARE SAFE" on a PC (the dashboard shows it), then "ALL CLEAR" on the dashboard.


## PHONE (use it like an app)
Nothing to install. Open your Vercel link on your phone, log in, then:
- Android (Chrome): menu (3 dots) -> Install app / Add to Home screen.
- iPhone (Safari): Share -> Add to Home Screen.
It opens full-screen with its own red icon. The phone only needs internet (mobile data is fine).

---------------------------------------------------------------
## Making it student-proof
- Use a standard (non-admin) Windows account for students.
- Run School Alert once in each Windows account that is used on the PC (auto-start is per account).
- Keep the PCs from sleeping: Settings -> System -> Power -> Sleep = Never.
- Set the PC volume high. The app cannot raise Windows volume by itself.
- The tray menu has no Quit button. To change a room token, run: "School Alert.exe" --setup
- To remove the watchdog: schtasks /delete /tn SchoolAlertWatchdog /f
- Check the dashboard each morning: every room should be "Online".

## Good to know
- A PC that is off, offline, or has the app killed cannot get alerts (it shows Offline).
  Keep your official bell/PA as the main alarm. This is an extra layer.
- Edit alert wording in server/server.js (ALERTS section), then redeploy on Render.
- Windows may ask to allow the app through the firewall on first run. Allow it.
