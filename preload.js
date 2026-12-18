const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("avorerxmlDesktop", Object.freeze({
  postMessage(data) {
    if (!data || typeof data !== "object" || typeof data.type !== "string") return;
    ipcRenderer.send("avorerxml:renderer-message", data);
  },
  onMessage(callback) {
    if (typeof callback !== "function") return;
    ipcRenderer.on("avorerxml:message", (_event, data) => {
      try { callback(data); } catch (_) {}
    });
  }
}));
