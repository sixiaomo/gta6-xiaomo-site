/* ------------------------------------------------------------------
   XINMO 7.0 开场 loader 时序控制器（移植自启动器 js/app.js 的 LOADER SEQUENCE）
   原始时序常量/进度曲线/卡顿/标语打字/故障条/定稿/余晖/收尾流程照搬；
   仅去掉对 app.js 内部 Sound / localStorage / 业务状态的依赖，音效不接。
   契约：#loaderPct / #loaderBar / #loaderHint；.is-done → display:none；body.is-ready。
------------------------------------------------------------------ */
(function () {
  "use strict";

  var LOADER_MS = 6500;
  var LOADER_FADE = 620;
  var LOADER_SWEEP_AT = 3550;
  var LOADER_SWEEP_DUR = 1500;
  var LOADER_WORD_AT = 4150;
  var LOADER_TYPE_AT = 4450;
  var LOADER_TYPE_DUR = 900;
  var LOADER_GLITCH_AT = 4900;
  var LOADER_FINAL_AT = 3150;
  var LOADER_LIT_AT = 4900;
  var LD_EXIT = 720;

  var SLOGAN = "Welcome back";

  var loader = document.getElementById("loader");
  if (!loader) return;

  /* r9：片头只在本次会话首次进入首页时完整播放。
     1) 从详情页收拢/横滑返回首页（r9-nav.mode = home-*）→ 跳过；
     2) 本次会话已经播过一次 → 跳过（避免浏览器后退/刷新重复等 6.5s）。 */
  try {
    var r9nav = JSON.parse(sessionStorage.getItem("r9-nav") || "null");
    var r9home = r9nav && (r9nav.mode === "slide" || String(r9nav.mode || "").indexOf("home") === 0);
    var r9seen = sessionStorage.getItem("r9-visited") === "1";
    if (r9home || r9seen) {
      loader.classList.add("is-done");
      loader.style.display = "none";
      document.body.classList.remove("is-loading");
      document.body.classList.add("is-ready", "r9-skip-intro");
      return;
    }
    sessionStorage.setItem("r9-visited", "1");
  } catch (e) {}

  var pctEl = document.getElementById("loaderPct");
  var barEl = document.getElementById("loaderBar");
  var hintEl = document.getElementById("loaderHint");
  var subEl = document.getElementById("ldSlogan");
  var hints = ["BOOT SEQUENCE", "MOUNTING SHADERS", "LINKING AGENTS", "READY"];

  var LD_RUN = LOADER_MS - LOADER_FADE;
  var LD_STALLS = [[0.33, 220], [0.52, 170], [0.71, 260]];

  var progress = 0;
  var ldDone = false;
  var typed = 0;

  loader.style.setProperty("--ld-fade", LOADER_FADE + "ms");
  loader.style.setProperty("--ld-sweep-at", LOADER_SWEEP_AT + "ms");
  loader.style.setProperty("--ld-sweep-dur", LOADER_SWEEP_DUR + "ms");
  loader.style.setProperty("--ld-word-at", LOADER_WORD_AT + "ms");
  loader.style.setProperty("--ld-type-at", LOADER_TYPE_AT + "ms");

  function paintProgress() {
    var v = Math.floor(progress);
    if (pctEl) pctEl.textContent = String(v).padStart(3, "0");
    if (barEl) barEl.style.width = progress.toFixed(2) + "%";
    if (hintEl) {
      var i = Math.min(hints.length - 1, Math.floor(progress / 30));
      if (hintEl.textContent !== hints[i]) hintEl.textContent = hints[i];
    }
    loader.style.setProperty("--ld-p", progress.toFixed(1));
  }

  var t0 = performance.now();
  window.__ldT0 = t0;
  window.__ldState = function () {
    return { elapsed: performance.now() - t0, progress: progress, done: ldDone };
  };

  function ldFrame(now) {
    if (ldDone) return;
    var elapsed = now - t0;

    var paused = 0, pausedAll = 0;
    for (var i = 0; i < LD_STALLS.length; i++) {
      var at = LD_STALLS[i][0] * LD_RUN;
      var hold = LD_STALLS[i][1];
      pausedAll += hold;
      if (elapsed > at) paused += Math.min(elapsed - at, hold);
    }
    var k = Math.min(1, (elapsed - paused) / (LD_RUN - pausedAll));
    var eased = k < 0.3
      ? 0.7 * (1 - Math.pow(1 - k / 0.3, 2))
      : 0.7 + 0.3 * ((k - 0.3) / 0.7);
    progress = Math.min(100, eased * 100);
    paintProgress();

    if (subEl) {
      var n = elapsed < LOADER_TYPE_AT ? 0
        : Math.min(SLOGAN.length,
            Math.floor(((elapsed - LOADER_TYPE_AT) / LOADER_TYPE_DUR) * SLOGAN.length) + 1);
      if (n !== typed) {
        typed = n;
        subEl.textContent = SLOGAN.slice(0, n);
        subEl.classList.toggle("is-typing", n > 0 && n < SLOGAN.length);
      }
    }

    if (elapsed >= LD_RUN) {
      progress = 100;
      paintProgress();
      setTimeout(finishLoad, 120);
      ldDone = true;
      return;
    }
    requestAnimationFrame(ldFrame);
  }
  requestAnimationFrame(ldFrame);

  /* 看门狗：headless / 后台标签 rAF 被节流时，9s 后强制收尾，避免 loader 常驻 */
  setTimeout(function () {
    if (!ldDone) {
      progress = 100;
      paintProgress();
      try { finishLoad(); } catch (e) {}
      ldDone = true;
    }
  }, 9000);

  /* 中段故障条 */
  setTimeout(function () {
    loader.classList.add("is-glitching");
    setTimeout(function () { loader.classList.remove("is-glitching"); }, 170);
  }, LOADER_GLITCH_AT);

  /* 字标定稿 / 余晖 */
  var markLetters = document.querySelector(".ldm-letters");
  if (markLetters) {
    setTimeout(function () { markLetters.classList.add("is-final"); }, LOADER_FINAL_AT);
    setTimeout(function () { markLetters.classList.add("is-lit"); }, LOADER_LIT_AT);
  }

  function finishLoad() {
    loader.classList.add("is-done");
    setTimeout(function () {
      if (loader.parentNode) loader.style.display = "none";
    }, LD_EXIT);
    document.body.classList.add("is-ready");
    document.body.classList.remove("is-loading");
  }
})();
