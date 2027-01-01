'use strict';

const { app, BrowserWindow, Tray, Menu, ipcMain, shell, dialog, nativeImage, clipboard } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');

const APP_NAME = 'Dukkan ERP';
const DEFAULT_PORT = 3000;
const MAX_PRINT_HTML_BYTES = 512 * 1024;
const LOCAL_HOST = '127.0.0.1';
const LAN_BIND_HOST = '0.0.0.0';

let mainWindow = null;
let splashWindow = null;
let tray = null;
let sidecarProc = null;
let serverOrigin = '';
let activePort = DEFAULT_PORT;
let dataDir = '';
let isQuitting = false;
let isRestartingSidecar = false;
let desktopConfig = { lanEnabled: true, firewallPromptedPort: 0 };

// Ensure only a single Dukkan ERP instance opens the SQLite database at once.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });
}

function getAppRoot() {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'app');
  }
  return path.resolve(__dirname, '..');
}

function getNodeBinary() {
  if (app.isPackaged) {
    const bundled = path.join(process.resourcesPath, 'node', process.platform === 'win32' ? 'node.exe' : 'node');
    if (fs.existsSync(bundled)) return bundled;
  }
  return process.platform === 'win32' ? 'node.exe' : 'node';
}

function getConfigPath() {
  return path.join(app.getPath('userData'), 'desktop-config.json');
}

function loadDesktopConfig() {
  try {
    const raw = fs.readFileSync(getConfigPath(), 'utf8');
    const parsed = JSON.parse(raw);
    desktopConfig = {
      lanEnabled: parsed.lanEnabled !== false,
      firewallPromptedPort: Number(parsed.firewallPromptedPort) || 0,
    };
  } catch {
    desktopConfig = { lanEnabled: true, firewallPromptedPort: 0 };
  }
  return desktopConfig;
}

function saveDesktopConfig() {
  try {
    fs.mkdirSync(app.getPath('userData'), { recursive: true });
    fs.writeFileSync(getConfigPath(), JSON.stringify(desktopConfig, null, 2));
  } catch {
    // ignore config write errors
  }
}

function getLanUrls(port) {
  const ifaces = os.networkInterfaces();
  const out = [];
  const seen = new Set();
  for (const [name, list] of Object.entries(ifaces || {})) {
    for (const addr of list || []) {
      const isV4 = addr.family === 4 || addr.family === 'IPv4';
      if (!isV4 || addr.internal) continue;
      const ip = String(addr.address || '').trim();
      if (!ip || ip.startsWith('127.') || ip.startsWith('169.254.') || seen.has(ip)) continue;
      seen.add(ip);
      const rank = ip.startsWith('192.168.') ? 3 : ip.startsWith('10.') ? 2 : /^172\.(1[6-9]|2\d|3[0-1])\./.test(ip) ? 1 : 0;
      const virtual = /(vethernet|hyper-v|vmware|vmnet|virtualbox|vbox|docker|wsl|tailscale|zerotier)/i.test(name);
      out.push({ name, ip, url: `http://${ip}:${port}`, score: rank * 10 + (virtual ? -20 : 0) });
    }
  }
  out.sort((a, b) => b.score - a.score || a.ip.localeCompare(b.ip));
  return out.map(({ name, ip, url }) => ({ name, ip, url }));
}

function getIconPath() {
  if (process.platform === 'win32') {
    if (app.isPackaged) {
      const resIco = path.join(process.resourcesPath, 'icon.ico');
      if (fs.existsSync(resIco)) return resIco;
    }
    const icoPath = path.join(__dirname, 'build', 'icon.ico');
    if (fs.existsSync(icoPath)) return icoPath;
  }
  const iconPng = path.join(getAppRoot(), 'public', 'icons', 'icon-512.png');
  return fs.existsSync(iconPng) ? iconPng : undefined;
}

function createSplashWindow() {
  splashWindow = new BrowserWindow({
    width: 380,
    height: 240,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    transparent: false,
    backgroundColor: '#059669',
    icon: getIconPath(),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      javascript: false,
    },
  });
  const html = `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><style>
    body{margin:0;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;background:linear-gradient(145deg,#047857,#059669);color:#fff;font-family:"Segoe UI",Tahoma,sans-serif;text-align:center;user-select:none}
    h1{margin:0 0 8px;font-size:26px;font-weight:700;letter-spacing:-0.01em}
    p{margin:0;font-size:13px;opacity:.92}
    .bar{width:160px;height:4px;background:rgba(255,255,255,.28);border-radius:99px;overflow:hidden;margin-top:18px}
    .bar i{display:block;width:45%;height:100%;background:#fff;border-radius:99px;animation:mv 1.2s ease-in-out infinite}
    @keyframes mv{0%{transform:translateX(120%)}100%{transform:translateX(-220%)}}
  </style></head><body><h1>دكان ERP</h1><p>جاري تشغيل قاعدة البيانات والخادم المحلي...</p><div class="bar"><i></i></div></body></html>`;
  splashWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch(() => {});
}

function closeSplashWindow() {
  if (splashWindow && !splashWindow.isDestroyed()) {
    splashWindow.close();
  }
  splashWindow = null;
}

function findAvailablePort(startPort) {
  const probeHost = desktopConfig.lanEnabled ? LAN_BIND_HOST : LOCAL_HOST;
  return new Promise((resolve, reject) => {
    const tryPort = (port, remaining) => {
      const probe = net.createServer();
      probe.once('error', (err) => {
        if (err.code === 'EADDRINUSE' && remaining > 0) {
          tryPort(port + 1, remaining - 1);
        } else {
          reject(err);
        }
      });
      probe.listen(port, probeHost, () => {
        const addr = probe.address();
        const chosen = addr && typeof addr === 'object' ? addr.port : port;
        probe.close(() => resolve(chosen));
      });
    };
    tryPort(startPort, 20);
  });
}

function waitForHealth(origin, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(`${origin}/health`, { timeout: 1500 }, (res) => {
        res.resume();
        if (res.statusCode === 200) {
          resolve();
        } else if (Date.now() < deadline) {
          setTimeout(check, 250);
        } else {
          reject(new Error(`Health check returned ${res.statusCode}`));
        }
      });
      req.on('error', () => {
        if (Date.now() < deadline) setTimeout(check, 250);
        else reject(new Error('تعذر تشغيل خادم دكان المحلي في الوقت المحدد.'));
      });
      req.on('timeout', () => {
        req.destroy();
        if (Date.now() < deadline) setTimeout(check, 250);
        else reject(new Error('انتهت مهلة انتظار الخادم المحلي.'));
      });
    };
    check();
  });
}

function startSidecar(port) {
  const appRoot = getAppRoot();
  const serverEntry = path.join(appRoot, 'server.js');
  const nodeBin = getNodeBinary();
  dataDir = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dataDir, { recursive: true });

  const bindHost = desktopConfig.lanEnabled ? LAN_BIND_HOST : LOCAL_HOST;
  const childEnv = {
    ...process.env,
    HOST: bindHost,
    PORT: String(port),
    DATA_DIR: dataDir,
    SAAS_MODE: 'false',
    NODE_ENV: 'production',
    DUKKAN_DESKTOP_STDIN_SHUTDOWN: '1',
  };

  sidecarProc = spawn(nodeBin, [serverEntry], {
    cwd: appRoot,
    env: childEnv,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });

  const logFile = path.join(app.getPath('userData'), 'server.log');
  const appendLog = (chunk) => {
    try {
      fs.appendFileSync(logFile, chunk);
    } catch {
      // ignore log errors
    }
  };
  sidecarProc.stdout?.on('data', appendLog);
  sidecarProc.stderr?.on('data', appendLog);

  sidecarProc.on('exit', (code) => {
    sidecarProc = null;
    if (!isQuitting && !isRestartingSidecar && code && code !== 0) {
      dialog.showErrorBox(APP_NAME, `توقف الخادم المحلي بشكل غير متوقع (رمز الخروج: ${code}). راجع ملف السجل في:\n${logFile}`);
    }
  });
}

function stopSidecar() {
  return new Promise((resolve) => {
    if (!sidecarProc) {
      resolve();
      return;
    }
    const proc = sidecarProc;
    sidecarProc = null;
    const timer = setTimeout(() => {
      try { proc.kill('SIGKILL'); } catch { /* ignore */ }
      resolve();
    }, 5000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      if (proc.stdin && !proc.stdin.destroyed) {
        proc.stdin.write('shutdown\n');
        proc.stdin.end();
      } else {
        proc.kill('SIGTERM');
      }
    } catch {
      try { proc.kill('SIGTERM'); } catch { /* ignore */ }
      clearTimeout(timer);
      resolve();
    }
  });
}

function isSameServerOrigin(rawUrl) {
  try {
    if (!serverOrigin || !rawUrl) return false;
    return new URL(rawUrl).origin === new URL(serverOrigin).origin;
  } catch {
    return false;
  }
}

function isTrustedSender(event) {
  try {
    const raw = event?.senderFrame?.url || '';
    return isSameServerOrigin(raw);
  } catch {
    return false;
  }
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 620,
    title: APP_NAME,
    icon: getIconPath(),
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSameServerOrigin(url)) return { action: 'allow' };
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {});
    }
    return { action: 'deny' };
  });

  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (!isSameServerOrigin(targetUrl)) {
      event.preventDefault();
      if (/^https?:\/\//i.test(targetUrl)) {
        shell.openExternal(targetUrl).catch(() => {});
      }
    }
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  mainWindow.once('ready-to-show', () => {
    closeSplashWindow();
    mainWindow.show();
  });

  mainWindow.loadURL(serverOrigin);
}

function refreshTrayMenu() {
  if (!tray) return;
  const lanUrls = desktopConfig.lanEnabled ? getLanUrls(activePort) : [];
  const primaryLan = lanUrls[0]?.url || '';
  const menu = Menu.buildFromTemplate([
    { label: 'فتح دكان ERP', click: () => showMainWindow() },
    {
      label: primaryLan ? `نسخ رابط الشبكة (${primaryLan})` : 'ربط أجهزة المحل (إظهار الرابط)',
      click: () => {
        if (primaryLan) {
          clipboard.writeText(primaryLan);
          dialog.showMessageBox({
            type: 'info',
            title: APP_NAME,
            message: 'تم نسخ رابط ربط أجهزة المحل',
            detail: `افتح الرابط التالي من أي موبايل أو تابلت أو جهاز كاشير آخر على نفس الواي فاي:\n${primaryLan}\n\n(لو لم يفتح على جهاز آخر، اسمح بالمنفذ ${activePort} في جدار حماية Windows.)`,
          }).catch(() => {});
        } else {
          dialog.showMessageBox({
            type: 'info',
            title: APP_NAME,
            message: 'الوصول عبر الشبكة المحلية غير متاح حاليًا',
            detail: desktopConfig.lanEnabled
              ? 'تأكد من اتصال الكمبيوتر بشبكة الواي فاي أو الكابل.'
              : 'فعّل خيار السماح لأجهزة المحل بالاتصال من داخل صفحة النظام.',
          }).catch(() => {});
        }
      },
    },
    {
      label: 'فتح دليل التثبيت وتشغيل الأجهزة',
      click: () => {
        if (serverOrigin) shell.openExternal(`${serverOrigin}/guide`).catch(() => {});
      },
    },
    ...(process.platform === 'win32' ? [{
      label: 'السماح لأجهزة المحل في جدار الحماية (Firewall)',
      click: allowLanInFirewall,
    }] : []),
    { label: 'فتح مجلد البيانات والنسخ الاحتياطية', click: () => { if (dataDir) shell.openPath(dataDir).catch(() => {}); } },
    { type: 'separator' },
    {
      label: 'إغلاق البرنامج نهائيًا',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function createTray() {
  const iconPath = getIconPath();
  const img = iconPath ? nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 }) : nativeImage.createEmpty();
  tray = new Tray(img);
  tray.setToolTip(APP_NAME);
  refreshTrayMenu();
  tray.on('double-click', () => showMainWindow());
}

function allowLanInFirewall() {
  const scriptPath = app.isPackaged
    ? path.join(process.resourcesPath, 'allow-firewall.bat')
    : path.join(__dirname, 'scripts', 'allow-firewall.bat');
  if (!fs.existsSync(scriptPath)) {
    dialog.showErrorBox(APP_NAME, 'أداة السماح باتصال أجهزة المحل غير موجودة.');
    return;
  }
  const escapedPath = scriptPath.replace(/'/g, "''");
  const command = `Start-Process -FilePath '${escapedPath}' -ArgumentList '${activePort}' -Verb RunAs`;
  const child = spawn('powershell.exe', ['-NoProfile', '-Command', command], {
    windowsHide: true,
    stdio: 'ignore',
  });
  child.on('error', (err) => {
    dialog.showErrorBox(APP_NAME, `تعذر فتح إعداد جدار الحماية:\n${err.message}`);
  });
}

async function promptLanFirewallSetup() {
  if (process.platform !== 'win32' || !desktopConfig.lanEnabled || desktopConfig.firewallPromptedPort === activePort) return;
  desktopConfig.firewallPromptedPort = activePort;
  saveDesktopConfig();
  const { response } = await dialog.showMessageBox(mainWindow, {
    type: 'info',
    title: APP_NAME,
    buttons: ['السماح الآن', 'لاحقًا'],
    defaultId: 0,
    cancelId: 1,
    message: 'هل تريد توصيل كمبيوتر الكاشير بهذا الجهاز؟',
    detail: 'اضغط «السماح الآن» للسماح بالاتصال داخل شبكة المحل الخاصة فقط. سيطلب Windows تأكيدًا مرة واحدة. لا يتم فتح النظام للإنترنت العام.',
  });
  if (response === 0) allowLanInFirewall();
}

function registerIpc() {
  ipcMain.handle('desktop:info', (event) => {
    if (!isTrustedSender(event)) return { ok: false };
    return {
      ok: true,
      isDesktop: true,
      platform: process.platform,
      version: app.getVersion(),
      dataDir,
    };
  });

  ipcMain.handle('desktop:open-data-dir', async (event) => {
    if (!isTrustedSender(event) || !dataDir) return { ok: false };
    await shell.openPath(dataDir);
    return { ok: true };
  });

  ipcMain.handle('desktop:get-printers', async (event) => {
    if (!isTrustedSender(event) || !mainWindow || mainWindow.isDestroyed()) return [];
    const printers = await mainWindow.webContents.getPrintersAsync();
    return printers.map((p) => ({
      name: p.name,
      displayName: p.displayName || p.name,
      isDefault: Boolean(p.isDefault),
      status: p.status,
    }));
  });

  ipcMain.handle('desktop:print-silent', async (event, payload) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Untrusted origin' };
    const html = typeof payload?.html === 'string' ? payload.html : '';
    if (!html || Buffer.byteLength(html, 'utf8') > MAX_PRINT_HTML_BYTES) {
      return { ok: false, error: 'Invalid receipt payload' };
    }
    const widthMm = [58, 80, 210].includes(Number(payload?.widthMm)) ? Number(payload.widthMm) : 80;
    const printerName = typeof payload?.printerName === 'string' ? payload.printerName.trim().slice(0, 120) : '';

    const printWin = new BrowserWindow({
      show: false,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        javascript: false,
      },
    });

    try {
      await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const result = await new Promise((resolve) => {
        printWin.webContents.print(
          {
            silent: true,
            printBackground: true,
            ...(printerName ? { deviceName: printerName } : {}),
            margins: { marginType: 'none' },
            pageSize: {
              width: Math.round(widthMm * 1000),
              height: 297000,
            },
          },
          (success, failureReason) => {
            if (success) resolve({ ok: true });
            else resolve({ ok: false, error: failureReason || 'Print failed' });
          }
        );
      });
      return result;
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    } finally {
      if (!printWin.isDestroyed()) printWin.close();
    }
  });

  ipcMain.handle('desktop:get-startup', (event) => {
    if (!isTrustedSender(event)) return { ok: false, openAtLogin: false };
    try {
      const settings = app.getLoginItemSettings();
      return { ok: true, openAtLogin: Boolean(settings?.openAtLogin) };
    } catch {
      return { ok: false, openAtLogin: false };
    }
  });

  ipcMain.handle('desktop:set-startup', (event, enabled) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Untrusted origin' };
    try {
      const openAtLogin = Boolean(enabled);
      app.setLoginItemSettings({ openAtLogin });
      return { ok: true, openAtLogin };
    } catch (err) {
      return { ok: false, error: String(err?.message || err) };
    }
  });

  ipcMain.handle('desktop:get-lan-config', (event) => {
    if (!isTrustedSender(event)) return { ok: false, lanEnabled: false, urls: [] };
    return {
      ok: true,
      lanEnabled: Boolean(desktopConfig.lanEnabled),
      port: activePort,
      urls: desktopConfig.lanEnabled ? getLanUrls(activePort) : [],
    };
  });

  ipcMain.handle('desktop:set-lan-config', async (event, enabled) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Untrusted origin' };
    const want = Boolean(enabled);
    const prev = Boolean(desktopConfig.lanEnabled);
    if (want === prev) {
      return { ok: true, lanEnabled: want, port: activePort, urls: want ? getLanUrls(activePort) : [] };
    }
    desktopConfig.lanEnabled = want;
    saveDesktopConfig();
    isRestartingSidecar = true;
    try {
      await stopSidecar();
      startSidecar(activePort);
      await waitForHealth(serverOrigin);
      refreshTrayMenu();
      return { ok: true, lanEnabled: want, port: activePort, urls: want ? getLanUrls(activePort) : [] };
    } catch (err) {
      // Roll back to previous working mode if restart fails.
      desktopConfig.lanEnabled = prev;
      saveDesktopConfig();
      try {
        await stopSidecar();
        startSidecar(activePort);
        await waitForHealth(serverOrigin);
      } catch { /* handled by exit listener */ }
      refreshTrayMenu();
      return { ok: false, lanEnabled: prev, error: String(err?.message || err) };
    } finally {
      isRestartingSidecar = false;
    }
  });

  ipcMain.handle('desktop:check-updates', async (event) => {
    if (!isTrustedSender(event)) return { ok: false, error: 'Untrusted origin' };
    const currentVersion = app.getVersion();
    let repo = String(process.env.DESKTOP_UPDATE_REPO || '').trim();
    if (!repo) {
      try {
        const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8'));
        repo = String(pkg.dukkanUpdateRepo || '').trim();
      } catch {
        repo = '';
      }
    }
    if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(repo)) {
      return { ok: false, configured: false, currentVersion, error: 'مستودع التحديثات غير مضبوط بعد.' };
    }

    const compareSemver = (a, b) => {
      const pa = String(a || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
      const pb = String(b || '').replace(/^v/i, '').split('.').map((n) => parseInt(n, 10) || 0);
      for (let i = 0; i < 3; i += 1) {
        if ((pa[i] || 0) > (pb[i] || 0)) return 1;
        if ((pa[i] || 0) < (pb[i] || 0)) return -1;
      }
      return 0;
    };

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const apiUrl = `https://api.github.com/repos/${repo}/releases/latest`;
      const res = await fetch(apiUrl, {
        headers: {
          'user-agent': `DukkanERP-Desktop/${currentVersion}`,
          accept: 'application/vnd.github+json',
        },
        signal: controller.signal,
      });
      if (!res.ok) {
        return { ok: false, configured: true, currentVersion, error: `تعذر فحص التحديثات (HTTP ${res.status}).` };
      }
      const info = await res.json();
      const latestVersion = String(info?.tag_name || '').replace(/^v/i, '').trim();
      const rawHtmlUrl = String(info?.html_url || '').trim();
      let releaseUrl = '';
      if (rawHtmlUrl) {
        try {
          const parsed = new URL(rawHtmlUrl);
          if (parsed.protocol === 'https:' && parsed.hostname === 'github.com') {
            releaseUrl = parsed.toString();
          }
        } catch {
          releaseUrl = '';
        }
      }
      const upToDate = latestVersion ? compareSemver(latestVersion, currentVersion) <= 0 : true;
      return {
        ok: true,
        configured: true,
        currentVersion,
        latestVersion: latestVersion || currentVersion,
        upToDate,
        releaseUrl,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        currentVersion,
        error: err?.name === 'AbortError' ? 'انتهت مهلة الاتصال بخادم التحديثات.' : 'تعذر الاتصال بخادم التحديثات.',
      };
    } finally {
      clearTimeout(timer);
    }
  });
}

app.whenReady().then(async () => {
  if (!gotLock) return;
  try {
    createSplashWindow();
    loadDesktopConfig();
    activePort = await findAvailablePort(DEFAULT_PORT);
    serverOrigin = `http://${LOCAL_HOST}:${activePort}`;
    startSidecar(activePort);
    await waitForHealth(serverOrigin);
    registerIpc();
    createTray();
    createMainWindow();
    await promptLanFirewallSetup();
  } catch (err) {
    closeSplashWindow();
    dialog.showErrorBox(APP_NAME, `فشل بدء تشغيل دكان ERP:\n${err?.message || err}`);
    isQuitting = true;
    await stopSidecar();
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (sidecarProc) {
    event.preventDefault();
    isQuitting = true;
    stopSidecar().finally(() => app.quit());
  }
});

app.on('window-all-closed', () => {
  // Keep running in system tray on Windows until user explicitly quits from the tray menu.
});
