/* Обновление приложения для компьютера: проверка и установка новой версии из релизов GitHub.
   Работает только в AXML Desktop (состояние присылает основной процесс). */
(function () {
  "use strict";
  var host = window.chrome && window.chrome.webview;
  if (!window.AvorerDesktopHost || !host || typeof host.postMessage !== "function") return;

  var api = null, state = { status: "idle", current: "", version: "", notes: "", progress: 0, error: "", manual: false }, backFn = null;

  function post(type) { try { host.postMessage({ type: type }); } catch (e) {} }
  function esc(v) { return api ? api.escapeHtml(v) : String(v); }
  function el(id) { return document.getElementById(id); }
  function hasNew() { return state.status === "available" || state.status === "downloading" || state.status === "ready"; }

  function statusText() {
    if (state.status === "checking") return "Проверяем обновления…";
    if (state.status === "none") return "У вас последняя версия.";
    if (state.status === "available") return "Доступна новая версия " + state.version + ".";
    if (state.status === "downloading") return "Скачиваем версию " + state.version + "…";
    if (state.status === "ready") return "Версия " + state.version + " скачана и готова к установке.";
    if (state.status === "installing") return "Запускаем установку…";
    if (state.status === "error") return state.error || "Не удалось проверить обновления.";
    return "Нажмите «Проверить обновления».";
  }
  function installHint() {
    var ua = String(navigator.userAgent || "");
    if (/Windows/i.test(ua)) return "Откроется установщик, приложение закроется на время установки.";
    if (/Mac/i.test(ua)) return "Откроется образ диска: перетащите AXML Desktop в «Программы».";
    return "Приложение обновится и перезапустится. Для пакета .deb откроется программа установки.";
  }
  function view() {
    var h = '<div class="upd-line">Установлена версия <b>' + esc(state.current || "—") + '</b></div><div class="upd-status' + (state.status === "error" ? " upd-err" : "") + '">' + esc(statusText()) + '</div>';
    if (state.status === "available" || state.status === "downloading" || state.status === "ready") {
      if (state.notes) h += '<div class="upd-notes-title">Что нового</div><div class="upd-notes">' + esc(state.notes) + '</div>';
    }
    if (state.status === "downloading") h += '<div class="upd-bar"><div class="upd-bar-fill" style="width:' + state.progress + '%"></div></div><div class="upd-pct">' + state.progress + '%</div>';
    if (state.status === "available") h += '<button id="updGo" class="primary-button full" type="button">Скачать и установить</button>';
    if (state.status === "ready") h += '<div class="upd-hint">' + esc(installHint()) + '</div><button id="updInstall" class="primary-button full" type="button">Установить сейчас</button>';
    if (state.status === "none" || state.status === "error" || state.status === "idle") h += '<button id="updCheck" class="primary-button full" type="button">Проверить обновления</button>';
    if (state.status === "available" && state.error) h += '<div class="upd-status upd-err">' + esc(state.error) + '</div>';
    h += '<button id="updBack" class="outline-button full" type="button">Назад</button>';
    return h;
  }
  function bind() {
    if (el("updGo")) el("updGo").onclick = function () { post("avorerxml-update-download"); };
    if (el("updInstall")) el("updInstall").onclick = function () { post("avorerxml-update-install"); };
    if (el("updCheck")) el("updCheck").onclick = function () { post("avorerxml-update-check"); };
    if (el("updBack")) el("updBack").onclick = function () { if (backFn) backFn(); };
  }
  function paint() {
    var root = el("updRoot");
    if (!root) return;
    root.innerHTML = view();
    bind();
  }

  window.AvorerUpdate = {
    init: function (value) { api = value; post("avorerxml-update-state-get"); },
    hasNew: hasNew,
    open: function (back) {
      backFn = back;
      api.openModal('<h3>Обновление</h3><div id="updRoot"></div>');
      paint();
      if (state.status === "idle" || state.status === "none" || state.status === "error") post("avorerxml-update-check");
      else post("avorerxml-update-state-get");
    }
  };

  host.addEventListener("message", function (event) {
    var data = event && event.data;
    if (!data || data.type !== "avorerxml-update-state") return;
    state = { status: data.status, current: data.current, version: data.version, notes: data.notes, progress: data.progress || 0, error: data.error || "", manual: !!data.manual };
    paint();
    if (api && api.onChange) { try { api.onChange(); } catch (e) {} }
  });
}());
