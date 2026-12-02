const { app, BrowserWindow, Tray, Menu, ipcMain, nativeImage, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const { io } = require('socket.io-client');
const { autoUpdater } = require('electron-updater');
const cfg = require('./config.json');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  let tray, socket, alertWin, setupWin, alertData = null, keepTop, token = '', status = 'Starting...', updateReady = false, installing = false;
  const tokenFile = () => path.join(app.getPath('userData'), 'room.json');
  const loadToken = () => { try { return JSON.parse(fs.readFileSync(tokenFile(), 'utf8')).token || ''; } catch (e) { return ''; } };

  function setStatus(s) {
    status = s;
    if (!tray) return;
    tray.setToolTip('School Alert - ' + s);
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'School Alert v' + app.getVersion(), enabled: false },
      { label: s, enabled: false }
    ]));
  }

  function connect() {
    if (socket) socket.close();
    if (!token) return setStatus('Not set up');
    socket = io(cfg.SERVER_URL, { auth: { token, version: app.getVersion() }, reconnectionDelayMax: 5000 });
    socket.on('connect', () => setStatus('Connected'));
    socket.on('hello', d => setStatus('Connected: ' + d.name));
    socket.on('connect_error', () => setStatus('Offline - retrying'));
    socket.on('disconnect', () => setStatus('Offline - retrying'));
    socket.on('denied', () => { setStatus('Invalid token'); socket.close(); });
    socket.on('alert', showAlert);
    socket.on('clear', closeAlert);
  }

  function showAlert(a) {
    alertData = a;
    if (alertWin) return alertWin.webContents.send('alert', a);
    alertWin = new BrowserWindow({
      fullscreen: true, kiosk: true, alwaysOnTop: true, frame: false, skipTaskbar: true, show: false,
      backgroundColor: '#b00000',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), autoplayPolicy: 'no-user-gesture-required', contextIsolation: true }
    });
    alertWin.setAlwaysOnTop(true, 'screen-saver');
    alertWin.setMenuBarVisibility(false);
    alertWin.on('close', e => { if (alertData) e.preventDefault(); });
    alertWin.on('closed', () => { alertWin = null; });
    alertWin.webContents.on('before-input-event', (e) => e.preventDefault()); // block keyboard (Alt+F4, Ctrl+W...)
    alertWin.webContents.once('did-finish-load', () => {
      alertWin.webContents.send('alert', alertData);
      alertWin.show(); alertWin.focus();
    });
    alertWin.loadFile('alert.html');
    clearInterval(keepTop);
    keepTop = setInterval(() => {   // keep it on top, recreate if somehow killed
      if (!alertData) return;
      if (!alertWin) return showAlert(alertData);
      alertWin.setAlwaysOnTop(true, 'screen-saver'); alertWin.show(); alertWin.focus();
    }, 1500);
  }

  function closeAlert() {
    alertData = null;
    clearInterval(keepTop);
    if (alertWin) { alertWin.destroy(); alertWin = null; }
    tryInstall();
  }

  // ---- automatic updates (installs only when no alert is showing) ----
  function tryInstall() {
    if (!updateReady || alertData || installing) return;
    installing = true; setStatus('Updating...');
    setTimeout(() => autoUpdater.quitAndInstall(true, true), 1500);
  }
  function setupUpdates() {
    if (!app.isPackaged) return;
    autoUpdater.autoDownload = true; autoUpdater.logger = null;
    autoUpdater.on('update-downloaded', () => { updateReady = true; tryInstall(); });
    autoUpdater.on('error', () => {});
    const check = () => autoUpdater.checkForUpdates().catch(() => {});
    setTimeout(check, 45 * 1000); setInterval(check, 4 * 3600 * 1000); setInterval(tryInstall, 60 * 1000);
  }

  function showSetup() {
    if (setupWin) return setupWin.focus();
    setupWin = new BrowserWindow({
      width: 460, height: 320, resizable: false, autoHideMenuBar: true, title: 'School Alert Setup',
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true }
    });
    setupWin.on('closed', () => { setupWin = null; });
    setupWin.loadFile('setup.html');
  }

  ipcMain.on('save-token', (_e, t) => {
    token = String(t || '').trim();
    if (!token) return;
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(tokenFile(), JSON.stringify({ token }));
    if (setupWin) setupWin.close();
    connect();
  });
  ipcMain.on('ack', () => { if (socket && alertData) socket.emit('ack', { alertId: alertData.id }); });

  app.on('second-instance', (_e, argv) => { if (argv.includes('--setup')) showSetup(); });
  app.on('window-all-closed', e => e.preventDefault());   // keep running in the tray

  app.whenReady().then(() => {
    app.setLoginItemSettings({ openAtLogin: true });
    powerSaveBlocker.start('prevent-app-suspension');
    tray = new Tray(nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 16, height: 16 }));
    setStatus(status);
    token = loadToken();
    if (!token || process.argv.includes('--setup')) showSetup();
    connect();
    setupUpdates();
  });
}
