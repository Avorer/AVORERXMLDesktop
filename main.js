const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, shell, nativeImage, session, clipboard, nativeTheme, screen } = require("electron");
const path = require("node:path");
const { createUpdater } = require("./updater");

const APP_ID = "ru.avorerxml.desktop";
app.setName("AXML Desktop");
const USER_DATA = path.join(app.getPath("appData"), "AVORERXMLDesktop");
app.setPath("userData", USER_DATA);
if (process.platform === "win32") app.setAppUserModelId(APP_ID);

const hasLock = app.requestSingleInstanceLock();
if (!hasLock) app.quit();

let mainWindow = null;
let tray = null;
let quitting = false;
let readyToShow = false;
let pendingChatId = null;
const activeNotifications = new Map();
let updater = null;

function log(message) {
  try {
    const fs = require("node:fs");
    const dir = path.join(USER_DATA, "Logs");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "desktop.log"), `[${new Date().toISOString()}] ${message}\n`);
  } catch (_) {}
}

function sendToRenderer(data) {
  if (!mainWindow || mainWindow.isDestroyed() || !readyToShow || mainWindow.webContents.isLoading()) {
    if (data && data.type === "avorerxml-open-chat") pendingChatId = String(data.chatId || "");
    return;
  }
  mainWindow.webContents.send("avorerxml:message", data);
}
function flushPendingChat() {
  if (!pendingChatId || !readyToShow) return;
  const chatId = pendingChatId;
  pendingChatId = null;
  sendToRenderer({ type: "avorerxml-open-chat", chatId });
}
function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
  flushPendingChat();
}
function openChat(chatId) {
  showWindow();
  if (chatId) sendToRenderer({ type: "avorerxml-open-chat", chatId: String(chatId) });
}
function createTray() {
  if (tray) return;
  const icon = nativeImage.createFromPath(path.join(__dirname, "app", "icons", "icon-192.png"));
  tray = new Tray(icon);
  tray.setToolTip("AXML Desktop");
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: "Открыть AXML Desktop", click: showWindow },
    { type: "separator" },
    { label: "Закрыть AXML Desktop", click: () => { quitting = true; app.quit(); } }
  ]));
  tray.on("click", showWindow);
}
function hideToTray() {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
  createTray();
}
const TOAST_W = 360, TOAST_H = 92, TOAST_GAP = 4, TOAST_MAX = 4, TOAST_TTL = 7000;
const toasts = [];
function layoutToasts() {
  const area = screen.getPrimaryDisplay().workArea;
  let y = area.y + area.height;
  for (let i = toasts.length - 1; i >= 0; i--) {
    const t = toasts[i];
    if (t.win.isDestroyed()) continue;
    y -= TOAST_H + TOAST_GAP;
    t.win.setBounds({ x: area.x + area.width - TOAST_W, y, width: TOAST_W, height: TOAST_H });
  }
}
function closeToast(t) {
  clearTimeout(t.timer);
  const i = toasts.indexOf(t);
  if (i >= 0) toasts.splice(i, 1);
  if (!t.win.isDestroyed()) t.win.destroy();
  layoutToasts();
}
function armToast(t) {
  clearTimeout(t.timer);
  t.timer = setTimeout(() => closeToast(t), TOAST_TTL);
}
function toastOf(event) { return toasts.find(t => !t.win.isDestroyed() && t.win.webContents === event.sender); }
function showMessageNotification(data) {
  const chatId = String(data.chatId);
  const clean = (v, n) => String(v || "").replace(/[\r\n]+/g, " ").trim().slice(0, n);
  const avatar = typeof data.avatar === "string" && /^data:image\/(jpeg|png);base64,/.test(data.avatar) && data.avatar.length < 60000 ? data.avatar : "";
  const sender = clean(data.sender, 64), chatName = clean(data.chatName, 80), text = clean(data.text, 240);
  const title = chatName || sender || "AXML";
  const body = text ? (chatName && sender ? sender + ": " + text : text) : "Новое сообщение";
  if (data.flash !== false && mainWindow && !mainWindow.isDestroyed() && !mainWindow.isFocused()) {
    try { mainWindow.flashFrame(true); } catch (_) {}
  }
  try {
    for (const old of toasts.filter(t => t.chatId === chatId)) closeToast(old);
    while (toasts.length >= TOAST_MAX) closeToast(toasts[0]);
    const win = new BrowserWindow({
      width: TOAST_W, height: TOAST_H, show: false, frame: false, transparent: true, resizable: false,
      movable: false, minimizable: false, maximizable: false, skipTaskbar: true, focusable: false, alwaysOnTop: true,
      hasShadow: false, fullscreenable: false,
      webPreferences: { preload: path.join(__dirname, "toast-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true }
    });
    const t = { win, chatId, timer: null };
    toasts.push(t);
    win.setAlwaysOnTop(true, "screen-saver");
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", event => event.preventDefault());
    win.on("closed", () => { const i = toasts.indexOf(t); if (i >= 0) { clearTimeout(t.timer); toasts.splice(i, 1); layoutToasts(); } });
    win.webContents.once("did-finish-load", () => {
      if (win.isDestroyed()) return;
      win.webContents.send("toast:data", { title, body, avatar, dark: nativeTheme.shouldUseDarkColors });
      layoutToasts();
      win.showInactive();
      armToast(t);
    });
    win.loadFile(path.join(__dirname, "toast.html")).catch(error => { log("Не удалось показать уведомление: " + error); closeToast(t); });
  } catch (error) {
    log("Уведомление: " + error);
    fallbackNotification(chatId, title, body);
  }
}
function fallbackNotification(chatId, title, body) {
  if (!Notification.isSupported()) return;
  const notification = new Notification({ title, body });
  let set = activeNotifications.get(chatId);
  if (!set) { set = new Set(); activeNotifications.set(chatId, set); }
  set.add(notification);
  notification.on("click", () => openChat(chatId));
  notification.on("close", () => {
    const current = activeNotifications.get(chatId);
    if (current) { current.delete(notification); if (!current.size) activeNotifications.delete(chatId); }
  });
  notification.show();
}
function dismissChatNotifications(chatId) {
  const key = String(chatId);
  for (const t of toasts.filter(x => x.chatId === key)) closeToast(t);
  const set = activeNotifications.get(key);
  if (!set) return;
  for (const notification of set) { try { notification.close(); } catch (_) {} }
  activeNotifications.delete(key);
}
let splashWindow = null, splashLast = null;
// Маленькое окно «Обновление»: text=null закрывает, progress=-1 — без процентов
function showSplash(text, progress) {
  if (text === null) {
    if (splashWindow && !splashWindow.isDestroyed()) splashWindow.destroy();
    splashWindow = null;
    return;
  }
  const data = { text, progress, dark: nativeTheme.shouldUseDarkColors };
  if (splashWindow && !splashWindow.isDestroyed()) {
    if (splashLast === null || splashLast.text !== text || splashLast.progress !== progress) splashWindow.webContents.send("splash:data", data);
    splashLast = data;
    return;
  }
  splashLast = data;
  splashWindow = new BrowserWindow({
    width: 300, height: 150, show: false, frame: false, resizable: false, minimizable: false, maximizable: false,
    alwaysOnTop: true, center: true, skipTaskbar: false, transparent: true, hasShadow: true, title: "AXML Desktop",
    icon: path.join(__dirname, "app", "icons", "icon-512.png"),
    webPreferences: { preload: path.join(__dirname, "splash-preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  splashWindow.on("closed", () => { splashWindow = null; });
  splashWindow.webContents.once("did-finish-load", () => {
    if (!splashWindow || splashWindow.isDestroyed()) return;
    splashWindow.webContents.send("splash:data", splashLast);
    splashWindow.show();
  });
  splashWindow.loadFile(path.join(__dirname, "splash.html")).catch(() => {});
}
function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180, height: 780, minWidth: 720, minHeight: 520, show: false,
    autoHideMenuBar: true, backgroundColor: "#ffffff", title: "AXML Desktop",
    icon: path.join(__dirname, "app", "icons", "icon-512.png"),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true, nodeIntegration: false, sandbox: true, webSecurity: true
    }
  });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") || url.startsWith("http://")) shell.openExternal(url);
    return { action: "deny" };
  });
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!url.startsWith("file://")) {
      event.preventDefault();
      if (url.startsWith("https://") || url.startsWith("http://")) shell.openExternal(url);
    }
  });
  mainWindow.webContents.on("did-finish-load", () => {
    readyToShow = true;
    mainWindow.show();
    flushPendingChat();
  });
  mainWindow.on("close", event => {
    if (!quitting) { event.preventDefault(); hideToTray(); }
  });
  mainWindow.on("focus", () => { try { mainWindow.flashFrame(false); } catch (_) {} });
  mainWindow.on("closed", () => { mainWindow = null; readyToShow = false; });
  mainWindow.loadFile(path.join(__dirname, "app", "index.html")).catch(error => log("Не удалось открыть интерфейс: " + error));
}

if (hasLock) {
  app.on("second-instance", () => showWindow());
  app.whenReady().then(async () => {
    // Локальный renderer обращается к тому же API, что и официальный сайт.
    // Для запросов только к API подставляем разрешённый Origin веб-клиента.
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: ["https://xm-api.avorerxml.ru/*", "wss://xm-api.avorerxml.ru/*"] },
      (details, callback) => {
        const requestHeaders = { ...details.requestHeaders, Origin: "https://xm.avorerxml.ru" };
        callback({ requestHeaders });
      }
    );
    updater = createUpdater({ send: sendToRenderer, log, splash: showSplash, quit: () => { quitting = true; showSplash(null); app.quit(); } });
    // Новая версия ставится до открытия окна: короткое окно «Обновление», потом сразу запускается обновлённое приложение.
    let restarting = false;
    if (app.isPackaged && !process.argv.includes("--no-update")) {
      try { restarting = await updater.startupUpdate(); } catch (error) { log("Обновление при запуске: " + error); showSplash(null); }
    }
    if (restarting) return;
    showSplash(null);
    updater.start();
    createTray();
    createWindow();
    app.on("activate", () => showWindow());
  }).catch(error => log("Ошибка запуска: " + error));
}
ipcMain.on("avorerxml:renderer-message", (event, payload) => {
  if (!mainWindow || event.sender !== mainWindow.webContents || !payload || typeof payload !== "object") return;
  if (payload.type === "avorerxml-notification" && typeof payload.sender === "string" && payload.chatId !== undefined && payload.chatId !== null) {
    showMessageNotification(payload);
  } else if (payload.type === "avorerxml-dismiss-chat-notifications" && payload.chatId !== undefined && payload.chatId !== null) {
    dismissChatNotifications(payload.chatId);
  } else if (payload.type === "avorerxml-copy-image" && typeof payload.dataUrl === "string" && /^data:image\/(png|jpeg|webp|gif);base64,/.test(payload.dataUrl) && payload.dataUrl.length < 60 * 1024 * 1024) {
    try {
      const image = nativeImage.createFromDataURL(payload.dataUrl);
      if (!image.isEmpty()) clipboard.writeImage(image);
    } catch (error) { log("Копирование фото: " + error); }
  } else if (payload.type === "avorerxml-update-state-get" && updater) {
    updater.publish();
  } else if (payload.type === "avorerxml-update-check" && updater) {
    updater.check(true);
  } else if (payload.type === "avorerxml-update-download" && updater) {
    updater.download();
  } else if (payload.type === "avorerxml-update-install" && updater) {
    updater.install();
  } else if (payload.type === "avorerxml-log" && typeof payload.message === "string") {
    log(payload.message.slice(0, 500));
  }
});
app.on("before-quit", () => {
  quitting = true;
  if (updater) updater.stop();
  for (const set of activeNotifications.values()) for (const notification of set) { try { notification.close(); } catch (_) {} }
  activeNotifications.clear();
  for (const t of toasts.slice()) closeToast(t);
  if (tray) { tray.destroy(); tray = null; }
});
app.on("window-all-closed", () => {});
ipcMain.on("toast:click", event => { const t = toastOf(event); if (t) { const id = t.chatId; closeToast(t); openChat(id); } });
ipcMain.on("toast:close", event => { const t = toastOf(event); if (t) closeToast(t); });
ipcMain.on("toast:hover", (event, on) => { const t = toastOf(event); if (!t) return; if (on) clearTimeout(t.timer); else armToast(t); });
