const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("axmlSplash", Object.freeze({
  onData(callback) {
    if (typeof callback === "function") ipcRenderer.on("splash:data", (_event, data) => { try { callback(data); } catch (_) {} });
  }
}));
