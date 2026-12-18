const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("axmlToast", Object.freeze({
  onData(callback) {
    if (typeof callback === "function") ipcRenderer.on("toast:data", (_event, data) => { try { callback(data); } catch (_) {} });
  },
  click() { ipcRenderer.send("toast:click"); },
  close() { ipcRenderer.send("toast:close"); },
  hover(state) { ipcRenderer.send("toast:hover", !!state); }
}));
