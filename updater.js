// Обновление приложения из релизов GitHub: проверка, скачивание, запуск установки.
const { app, net, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const REPO = "Avorer/AXMLDesktop";
const API = "https://api.github.com/repos/" + REPO + "/releases/latest";
const DOWNLOAD_PREFIX = "https://github.com/" + REPO + "/releases/download/";
const CHECK_EVERY = 6 * 60 * 60 * 1000;
const MAX_SIZE = 600 * 1024 * 1024;

function createUpdater(hooks) {
  const state = { status: "idle", current: app.getVersion(), version: "", notes: "", progress: 0, error: "", manual: false };
  let asset = null, file = "", busy = false, timer = null;

  function publish() { try { hooks.send(Object.assign({ type: "avorerxml-update-state" }, state)); } catch (_) {} }
  function set(patch) { Object.assign(state, patch); publish(); }
  function fail(message, error) { hooks.log("Обновление: " + message + (error ? " (" + error + ")" : "")); set({ status: "error", error: message }); busy = false; }

  function parseVersion(text) {
    const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(String(text || "").trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }
  function newer(a, b) {
    for (let i = 0; i < 3; i++) { if (a[i] !== b[i]) return a[i] > b[i]; }
    return false;
  }
  // Какой файл релиза подходит этой системе.
  function pick(assets) {
    const ok = a => a && typeof a.name === "string" && typeof a.browser_download_url === "string" && a.browser_download_url.startsWith(DOWNLOAD_PREFIX) && a.size > 0 && a.size < MAX_SIZE;
    const list = assets.filter(ok);
    if (process.platform === "win32") return list.find(a => /-Setup\.exe$/i.test(a.name));
    if (process.platform === "darwin") return list.find(a => /\.dmg$/i.test(a.name));
    if (process.platform === "linux") return list.find(a => process.env.APPIMAGE ? /\.AppImage$/i.test(a.name) : /\.deb$/i.test(a.name));
    return null;
  }

  async function check(manual) {
    if (busy || state.status === "downloading" || state.status === "ready") { if (manual) publish(); return; }
    busy = true;
    set({ status: "checking", error: "", manual: !!manual });
    try {
      const response = await net.fetch(API, { headers: { "Accept": "application/vnd.github+json", "User-Agent": "AXML-Desktop/" + app.getVersion() } });
      if (!response.ok) throw new Error("HTTP " + response.status);
      const release = await response.json();
      const remote = parseVersion(release.tag_name), local = parseVersion(app.getVersion());
      if (!remote || !local) throw new Error("версия не распознана");
      if (!newer(remote, local)) { asset = null; busy = false; set({ status: "none", version: "", notes: "" }); return; }
      asset = pick(Array.isArray(release.assets) ? release.assets : []);
      if (!asset) { busy = false; set({ status: "none", version: "", notes: "" }); hooks.log("Обновление: в релизе нет файла для этой системы"); return; }
      asset = { name: asset.name, url: asset.browser_download_url, size: asset.size, sha256: /^sha256:([0-9a-f]{64})$/i.test(asset.digest || "") ? RegExp.$1.toLowerCase() : "" };
      busy = false;
      set({ status: "available", version: remote.join("."), notes: String(release.body || "").replace(/\r/g, "").slice(0, 3000), progress: 0 });
    } catch (error) {
      fail("Не удалось проверить обновления. Проверьте соединение с интернетом.", error && error.message);
    }
  }

  async function download() {
    if (busy || state.status !== "available" || !asset) return;
    busy = true;
    set({ status: "downloading", progress: 0, error: "" });
    const dir = path.join(app.getPath("temp"), "AXMLDesktopUpdate");
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      fs.mkdirSync(dir, { recursive: true });
      // Имя файла задаём сами, а не берём из ответа сервера.
      file = path.join(dir, process.platform === "win32" ? "AXML-Desktop-Setup.exe" : process.platform === "darwin" ? "AXML-Desktop.dmg" : (process.env.APPIMAGE ? "AXML-Desktop.AppImage" : "AXML-Desktop.deb"));
      const response = await net.fetch(asset.url, { headers: { "User-Agent": "AXML-Desktop/" + app.getVersion() } });
      if (!response.ok || !response.body) throw new Error("HTTP " + response.status);
      const out = fs.createWriteStream(file);
      const hash = crypto.createHash("sha256");
      const reader = response.body.getReader();
      let received = 0, last = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        received += value.length;
        if (received > asset.size + 1024) throw new Error("файл больше ожидаемого");
        hash.update(value);
        if (!out.write(value)) await new Promise(resolve => out.once("drain", resolve));
        const percent = Math.min(99, Math.floor(received * 100 / asset.size));
        if (percent !== last) { last = percent; set({ progress: percent }); }
      }
      await new Promise((resolve, reject) => { out.end(error => error ? reject(error) : resolve()); });
      if (received !== asset.size) throw new Error("размер не совпал");
      if (asset.sha256 && hash.digest("hex") !== asset.sha256) throw new Error("контрольная сумма не совпала");
      busy = false;
      set({ status: "ready", progress: 100 });
    } catch (error) {
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) {}
      fail("Не удалось скачать обновление. Попробуйте ещё раз.", error && error.message);
      state.status = "available"; state.error = "Не удалось скачать обновление. Попробуйте ещё раз."; publish();
    }
  }

  async function install() {
    if (state.status !== "ready" || !file) return;
    try {
      if (process.platform === "linux" && process.env.APPIMAGE) {
        const target = process.env.APPIMAGE;
        const next = target + ".new";
        fs.copyFileSync(file, next);
        fs.chmodSync(next, 0o755);
        fs.renameSync(next, target);
        set({ status: "installing" });
        app.relaunch({ execPath: target, args: process.argv.slice(1) });
        hooks.quit();
        return;
      }
      const error = await shell.openPath(file);
      if (error) throw new Error(error);
      set({ status: "installing" });
      // Windows: установщик заменяет файлы, поэтому приложение закрываем. macOS и deb открываются в системной программе установки.
      if (process.platform === "win32") setTimeout(() => hooks.quit(), 800);
    } catch (error) {
      fail("Не удалось запустить установку.", error && error.message);
      state.status = "ready"; publish();
    }
  }

  function start() {
    setTimeout(() => check(false), 15000);
    timer = setInterval(() => check(false), CHECK_EVERY);
  }
  function stop() { if (timer) clearInterval(timer); }

  return { state, publish, check, download, install, start, stop };
}

module.exports = { createUpdater };
