const { app, BrowserWindow, Tray, Menu, Notification, ipcMain, shell, nativeImage, session } = require("electron");
const path = require("node:path");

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
function showMessageNotification(data) {
  if (!Notification.isSupported()) return;
  const chatId = String(data.chatId);
  const sender = String(data.sender || "Новое сообщение").replace(/[\r\n]/g, " ").slice(0, 64);
  const chatName = String(data.chatName || "").replace(/[\r\n]/g, " ").slice(0, 80);
  const notification = new Notification({ title: chatName || sender || "Новое сообщение", body: "" });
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
  const set = activeNotifications.get(key);
  if (!set) return;
  for (const notification of set) { try { notification.close(); } catch (_) {} }
  activeNotifications.delete(key);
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
  mainWindow.on("closed", () => { mainWindow = null; readyToShow = false; });
  mainWindow.loadFile(path.join(__dirname, "app", "index.html")).catch(error => log("Не удалось открыть интерфейс: " + error));
}

if (hasLock) {
  app.on("second-instance", () => showWindow());
  app.whenReady().then(() => {
    // Локальный renderer обращается к тому же API, что и официальный сайт.
    // Для запросов только к API подставляем разрешённый Origin веб-клиента.
    session.defaultSession.webRequest.onBeforeSendHeaders(
      { urls: ["https://xm-api.avorerxml.ru/*", "wss://xm-api.avorerxml.ru/*"] },
      (details, callback) => {
        const requestHeaders = { ...details.requestHeaders, Origin: "https://xm.avorerxml.ru" };
        callback({ requestHeaders });
      }
    );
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
  } else if (payload.type === "avorerxml-log" && typeof payload.message === "string") {
    log(payload.message.slice(0, 500));
  }
});
app.on("before-quit", () => {
  quitting = true;
  for (const set of activeNotifications.values()) for (const notification of set) { try { notification.close(); } catch (_) {} }
  activeNotifications.clear();
  if (tray) { tray.destroy(); tray = null; }
});
app.on("window-all-closed", () => {});
