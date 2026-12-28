/* ------------------------------------------------------------------
   XINMO 站内音效（r5 首页 / 内容介绍页 / 复用页统一）
   - 零预加载：页面打开、静音状态下不发任何音频请求
   - 首次事件（open / hover / click / page）才 fetch .dat → arrayBuffer
     → AudioContext.decodeAudioData → AudioBufferSourceNode 播放，解码后的 AudioBuffer 缓存
   - 不使用 Howler / <audio> / new Audio；无 BGM、不循环
   - 静音键 sound-muted，与旧详情页 SoundManager 一致（缺省静音）
   - 调试口：window.XmSE
------------------------------------------------------------------ */
(function () {
"use strict";

/* r20：站点根自适应（本地 / 与 GitHub Pages 项目子路径 /gta6-xiaomo-site/ 通用） */
var XM_ROOT = (function () {
try {
var s = document.currentScript || document.querySelector('script[src*="/common/xm/xm-se.js"]');
return s ? new URL("../../", s.src).href : "/";
} catch (e) { return "/"; }
})();

  var FILES = {
    open:  "sfx-open.dat",
    hover: "sfx-hover.dat",
    click: "sfx-click.dat",
    page:  "sfx-page.dat"
  };

  var ctx = null;
  var buffers = {};
  var pending = {};
  var volume = 0.1;

  function isMuted() {
    try { return localStorage.getItem("sound-muted") !== "false"; }
    catch (e) { return true; }
  }

  function ensureCtx() {
    if (ctx) return ctx;
    var AC = window.AudioContext || window.webkitAudioContext;
    ctx = new AC();
    return ctx;
  }

  function load(name) {
    if (buffers[name]) return Promise.resolve(buffers[name]);
    if (pending[name]) return pending[name];
    var file = FILES[name] || FILES.click;
    var p = fetch(XM_ROOT + "sounds/" + file)
      .then(function (r) { return r.arrayBuffer(); })
      .then(function (b) { return ensureCtx().decodeAudioData(b); })
      .then(function (u) { buffers[name] = u; delete pending[name]; return u; });
    pending[name] = p;
    return p;
  }

  function play(name) {
    if (isMuted()) return;
    load(name).then(function (u) {
      var c = ensureCtx();
      if (c.state === "suspended") c.resume().catch(function () {});
      var s = c.createBufferSource();
      s.buffer = u;
      var g = c.createGain();
      g.gain.value = volume;
      s.connect(g);
      g.connect(c.destination);
      s.start();
    }).catch(function (e) { console.warn("SE load failed", name, e); });
  }

  window.XmSE = {
    play: play,
    isMuted: isMuted,
    toggle: function () {
      var v = !isMuted();
      try { localStorage.setItem("sound-muted", String(v)); } catch (e) {}
      return v;
    }
  };
})();
