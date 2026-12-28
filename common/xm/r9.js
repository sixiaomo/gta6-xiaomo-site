/* ============================================================================
   r9.js —— 动效 / 交互引擎（视觉与动效基准：XINMO 7.0 小寞启动器本体）
   ----------------------------------------------------------------------------
   · 平滑滚动（滚轮惯性，easeOutExpo）；保留原生滚动位置，键盘 / 触摸 / 滚动条照常
   · 自绘光标（5px 点 + 34px 滞后圆环，悬停放大 58px）；玻璃胶囊指针高光 --mx/--my
   · 滚动揭示（.r9-reveal / .r9-in）与逐字揭示（.r9-split / .r9-ch）
   · 文字扰动（悬停 / API 调用，先变后复原）
   · 卡片 → 详情 FLIP 铺满（640ms cubic-bezier(.16,.9,.16,1)）
     详情 → 卡片收拢 FLIP（460ms cubic-bezier(.4,0,.2,1)）
     其它同源跳转：左右幕帘横滑（#r9-curtain）
   · 详情页：cardfull 玻璃大卡、进度条、pageRise 入场、圆角关闭钮
   · 对外契约：window.__r9 = { version, state(), scrollTo(y), scrollToSmooth(y,dur),
     getTarget(), scramble(el), go(href, opts) }
   ============================================================================ */
(function () {
"use strict";

/* r20：站点根自适应（本地 / 与 GitHub Pages 项目子路径 /gta6-xiaomo-site/ 通用） */
var XM_ROOT = (function () {
try {
var s = document.currentScript || document.querySelector('script[src*="/common/xm/r9.js"]');
return s ? new URL("../../", s.src).href : "/";
} catch (e) { return "/"; }
})();

var XM_ROOT_PATH = (function () { try { return new URL(XM_ROOT).pathname; } catch (e) { return "/"; } })();
/* 首页路径：项目根 /、/gta6-xiaomo-site/、以及兼容旧官方 URL 的 gta6.html / index.html */
function isHomePath(p) {
  return p === XM_ROOT_PATH || p === XM_ROOT_PATH.replace(/\/$/, "") || p === XM_ROOT_PATH + "index.html" || p === XM_ROOT_PATH + "gta6.html";
}

  var html = document.documentElement;
  var body = document.body;
  var reduced = false;
  try { reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
  var coarse = false;
  try { coarse = window.matchMedia("(hover: none), (pointer: coarse)").matches; } catch (e) {}

  var IS_DETAIL = false;
  var NAV = null;
  try { NAV = JSON.parse(sessionStorage.getItem("r9-nav") || "null"); } catch (e) { NAV = null; }
  try { sessionStorage.removeItem("r9-nav"); } catch (e) {}

  var state = {
    smooth: false, reduced: reduced, armed: false, revealed: 0, transitioning: false,
    vel: 0, y: 0, lastY: 0, mode: (NAV && NAV.mode) || null
  };

  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function clamp(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function mk(tag, cls) { var d = document.createElement(tag); if (cls) d.className = cls; return d; }
  function now() { return performance.now(); }

  /* ======================== 平滑滚动 ======================== */
  var sc = { on: false, target: 0, from: 0, t0: 0, dur: 1.05, running: false, lastSet: 0, raf: 0, ext: 0 };
  function maxScroll() { return Math.max(0, Math.max(html.scrollHeight, body.scrollHeight) - window.innerHeight); }
  function easeOutExpo(t) { return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t); }

  function scStep(ts) {
    if (!sc.running) { sc.raf = 0; return; }
    var p = clamp((ts - sc.t0) / (sc.dur * 1000), 0, 1);
    var y = sc.from + (sc.target - sc.from) * easeOutExpo(p);
    if (p >= 1 || Math.abs(y - sc.target) < 0.35) y = sc.target;
    sc.lastSet = y;
    window.scrollTo(0, y);
    state.y = y;
    if (p < 1) { sc.raf = requestAnimationFrame(scStep); }
    else { sc.running = false; sc.from = y; sc.raf = 0; }
  }
  function scRun() {
    sc.running = true; sc.t0 = now();
    if (!sc.raf) sc.raf = requestAnimationFrame(scStep);
  }
  function scRetarget(y) {
    sc.target = clamp(y, 0, maxScroll());
    if (sc.running) { sc.from = window.scrollY || 0; sc.t0 = now(); return; }
    /* 首帧先行：在事件任务里同步推进一段（easeOutExpo(0.05)≈0.29），再交给 rAF 缓动收尾 */
    var cur = window.scrollY || 0;
    var yk = cur + (sc.target - cur) * easeOutExpo(0.05);
    if (Math.abs(yk - cur) > 0.5) { sc.lastSet = yk; window.scrollTo(0, yk); state.y = yk; cur = yk; }
    sc.from = cur; scRun();
  }
  function scJump(y) {
    sc.running = false; if (sc.raf) { cancelAnimationFrame(sc.raf); sc.raf = 0; }
    y = clamp(y, 0, maxScroll());
    sc.target = y; sc.from = y; sc.lastSet = y;
    window.scrollTo(0, y);
    state.y = y;
  }
  function scSmooth(y, dur) {
    if (!sc.on || reduced) { scJump(y); return; }
    sc.dur = dur || 1.05;
    sc.target = clamp(y, 0, maxScroll());
    sc.from = window.scrollY || 0; sc.t0 = now();
    sc.running = true; /* 必须置位：否则 rAF 回调会因 !running 立即返回并留下失效的 sc.raf，滚动永久卡死 */
    if (!sc.raf) sc.raf = requestAnimationFrame(scStep);
  }
  function initSmooth() {
    if (reduced) { sc.on = false; return; }
    sc.on = true;
    sc.target = window.scrollY || 0;
    try { html.style.scrollBehavior = "auto"; } catch (e) {}

    window.addEventListener("wheel", function (e) {
      if (!sc.on) return;
      if (e.ctrlKey) return;
      var t = e.target;
      if (t && t.closest && t.closest("[data-r9-noscroll],[data-lenis-prevent]")) return;
      e.preventDefault();
      var unit = e.deltaMode === 1 ? 34 : (e.deltaMode === 2 ? window.innerHeight : 1);
      var d = e.deltaY * unit;
      if (e.deltaX && Math.abs(e.deltaX) > Math.abs(e.deltaY) && e.shiftKey) d = e.deltaX * unit;
      sc.dur = 1.05;
      scRetarget(sc.target + d);
    }, { passive: false });

    window.addEventListener("scroll", function () {
      var y = window.scrollY || 0;
      state.vel = y - state.lastY; state.lastY = y; state.y = y;
      if (sc.running) {
        if (Math.abs(y - sc.lastSet) > 2) { /* 外部滚动（键盘 / 滚动条拖拽 / 锚点）接管 */
          sc.running = false; if (sc.raf) { cancelAnimationFrame(sc.raf); sc.raf = 0; }
          sc.target = y; sc.from = y;
        }
      } else {
        sc.target = y; sc.from = y;
      }
      onScroll();
    }, { passive: true });

    window.addEventListener("resize", function () { sc.target = clamp(sc.target, 0, maxScroll()); }, { passive: true });
  }

  /* ======================== 公共滚动反应：顶栏实底 / hero 拖拽窗口 / 进度条 ======================== */
  var headerEl = null, progressBar = null, progressWrap = null;
  function onScroll() {
    var y = window.scrollY || 0;
    if (headerEl) headerEl.classList.toggle("is-solid", y > 24);
    if (!IS_DETAIL) {
      var early = y < window.innerHeight * 0.55;
      body.classList.toggle("r9-hero-active", early && !body.classList.contains("xm-over-cards"));
      updateHeroStage();
    }
    if (progressBar) {
      var m = maxScroll();
      var p = m > 0 ? clamp(y / m, 0, 1) : 0;
      progressBar.style.transform = "scaleX(" + p.toFixed(4) + ")";
    }
  }

  /* ======================== 玻璃 X 页态（启动器 app.js:1477 同逻辑） ========================
     首屏：X 满尺寸满亮度（ghost 1 / scale 1，大字 XINMO），随指针 / 拖拽 / 滚动视差转动；
     卡片段 · 详情页：X 先翻半圈（flip 1.7s）→ 250ms 后大字换 WELCOME → 950ms 后落到「陪衬态」
     ghost 0.34 + scale 0.66（启动器原值：整只缩在卡片背后但一直在自转，不是隐藏）。
     __hero 就绪前先记页态，就绪后一次落位（含带 #cards 直接打开 / 直接进详情页）。 */
  /* ghost/scale：启动器原值 0.34 / 0.66 会把整只 X 藏死在卡片背后（用户反馈「X 看不见、不转了」），
     这里取 0.5 / 1.16：玻璃 X 的四臂从卡片上下两端探出、可读可见，并且持续自转（flip 完立刻 freeSpin）。 */
  var HERO_DECK = { ghost: 0.5, scale: 1.16, flipDur: 1.7, wordAt: 250, restAt: 950 };
  /* 详情页（启动器 cardfull）：大卡几乎盖满视口且带 20px 毛玻璃，X 要更亮一点（0.8）才在玻璃后读得出来 */
  var HERO_DETAIL_GHOST = 0.8;
  var heroStageOn = false, heroHookTimer = 0;
  function heroReady() { return !!(window.__hero && typeof window.__hero.flip === "function"); }
  function heroDeckGhost() { return IS_DETAIL ? HERO_DETAIL_GHOST : HERO_DECK.ghost; }
  function heroApplyStage(on, animate) {
    var H = window.__hero;
    if (!heroReady()) return false;
    var gv = heroDeckGhost(), sv = HERO_DECK.scale;
    if (!animate || reduced) {
      H.word(on ? 1 : 0); H.ghost(on ? gv : 1); H.scale(on ? sv : 1);
      return true;
    }
    if (on) {
      H.flip(1, HERO_DECK.flipDur);
      setTimeout(function () { if (heroStageOn) H.word(1); }, HERO_DECK.wordAt);
      setTimeout(function () { if (heroStageOn) { H.ghost(gv); H.scale(sv); } }, HERO_DECK.restAt);
      /* 翻完半圈立刻放开停转等待 → 卡片段里 X 一直自转（启动器 works 页 0.5 rad/s） */
      setTimeout(function () { if (heroStageOn && typeof H.freeSpin === "function") H.freeSpin(); }, HERO_DECK.flipDur * 1000 + 60);
    } else {
      H.flip(-1, HERO_DECK.flipDur);
      setTimeout(function () { if (!heroStageOn) H.word(0); }, HERO_DECK.wordAt);
      setTimeout(function () { if (!heroStageOn) { H.ghost(1); H.scale(1); } }, HERO_DECK.restAt);
    }
    return true;
  }
  function ensureHeroHook() {
    if (heroHookTimer) return;
    var t0 = now();
    heroHookTimer = setInterval(function () {
      if (!heroReady()) { if (now() - t0 > 30000) { clearInterval(heroHookTimer); heroHookTimer = 0; } return; }
      clearInterval(heroHookTimer); heroHookTimer = 0;
      heroApplyStage(heroStageOn, false);
    }, 120);
  }
  function setHeroStage(on, animate) {
    on = !!on;
    if (on === heroStageOn) return;
    heroStageOn = on;
    window.__xmStage = on ? "deck" : "hero";
    body.classList.toggle("r9-deck-stage", on);
    if (!heroApplyStage(on, animate)) ensureHeroHook();
  }
  var cardsWrapEl = document.querySelector("#cards");
  function updateHeroStage() {
    if (IS_DETAIL || reduced || !cardsWrapEl) return;
    var r = cardsWrapEl.getBoundingClientRect(), vh = window.innerHeight || 1;
    /* 滞回：卡片段顶到视口 45% 以上进 deck 态；退回到 62% 以下回首屏态（防边界抖动） */
    var on = heroStageOn ? (r.top < vh * 0.62) : (r.top < vh * 0.45);
    setHeroStage(on, true);
  }

  /* ======================== 自绘光标 ======================== */
  function initCursor() {
    if (coarse || reduced) return;
    var dot = mk("div", "r9-cur r9-cur-dot");
    var ring = mk("div", "r9-cur r9-cur-ring");
    body.appendChild(dot); body.appendChild(ring);
    html.classList.add("r9-cur-active");
    body.classList.add("r9-cur-on", "r9-cur-hidden");
    var tx = window.innerWidth / 2, ty = window.innerHeight / 2, rx = tx, ry = ty, seen = false;
    document.addEventListener("pointermove", function (e) {
      if (e.pointerType === "touch") return;
      tx = e.clientX; ty = e.clientY;
      dot.style.transform = "translate3d(" + tx + "px," + ty + "px,0)";
      if (!seen) { seen = true; rx = tx; ry = ty; body.classList.remove("r9-cur-hidden"); }
    }, { passive: true });
    document.addEventListener("pointerover", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      body.classList.toggle("r9-cur-hover", !!t.closest("a,button,.r6-card.is-active,.support,.xm-wbpull,.detail__item,.r9-close"));
      body.classList.toggle("r9-cur-text", !!t.closest("input,textarea,select,[contenteditable='true']"));
    }, { passive: true });
    document.addEventListener("pointerdown", function () { body.classList.add("r9-cur-down"); }, { passive: true });
    document.addEventListener("pointerup", function () { body.classList.remove("r9-cur-down"); }, { passive: true });
    html.addEventListener("mouseleave", function () { body.classList.add("r9-cur-hidden"); });
    html.addEventListener("mouseenter", function () { if (seen) body.classList.remove("r9-cur-hidden"); });
    (function loop() {
      rx += (tx - rx) * 0.16; ry += (ty - ry) * 0.16;
      ring.style.transform = "translate3d(" + rx.toFixed(1) + "px," + ry.toFixed(1) + "px,0)";
      requestAnimationFrame(loop);
    })();
  }

  /* ======================== 玻璃胶囊：指针跟随光斑 --mx / --my ======================== */
  function initGlow() {
    var SEL = ".hdock__btn,.hdock__sup,.r9-gbtn";
    document.addEventListener("pointermove", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var g = t.closest(SEL);
      if (!g) return;
      var r = g.getBoundingClientRect();
      g.style.setProperty("--mx", (((e.clientX - r.left) / Math.max(1, r.width)) * 100).toFixed(1) + "%");
      g.style.setProperty("--my", (((e.clientY - r.top) / Math.max(1, r.height)) * 100).toFixed(1) + "%");
    }, { passive: true });
  }

  /* ======================== 质感叠层（颗粒 / 暗角） ======================== */
  function injectLayers() {
    if (!document.querySelector(".r9-grain")) body.appendChild(mk("div", "r9-grain"));
    if (!document.querySelector(".r9-vignette")) body.appendChild(mk("div", "r9-vignette"));
  }

  /* ======================== 揭示：.r9-reveal / .r9-split ======================== */
  function splitChars(el) {
    if (el.__r9split) return;
    el.__r9split = true;
    el.classList.add("r9-split");
    var idx = 0;
    (function walk(node) {
      var kids = Array.prototype.slice.call(node.childNodes);
      kids.forEach(function (k) {
        if (k.nodeType === 3) {
          var frag = document.createDocumentFragment();
          var s = k.nodeValue;
          for (var i = 0; i < s.length; i++) {
            var c = s.charAt(i);
            var sp = mk("span", "r9-ch");
            sp.style.setProperty("--r9-i", idx++);
            if (c === " " || c === "\u00a0") { sp.className = "r9-ch r9-sp"; sp.innerHTML = "&nbsp;"; }
            else if (c === "\n" || c === "\t" || c === "\r") { continue; }
            else sp.textContent = c;
            frag.appendChild(sp);
          }
          node.replaceChild(frag, k);
        } else if (k.nodeType === 1 && k.tagName !== "BR" && !k.classList.contains("r9-ch")) {
          walk(k);
        }
      });
    })(el);
  }

  function armReveal(list, stagger) {
    list = list.filter(Boolean);
    if (!list.length) return;
    html.classList.add("r9-anim");
    if (stagger) { void html.offsetWidth; }
    var vh = window.innerHeight;
    var io = new IntersectionObserver(function (en) {
      en.forEach(function (x) {
        if (!x.isIntersecting) return;
        var el = x.target;
        if (!el.classList.contains("r9-in")) { el.classList.add("r9-in"); state.revealed++; }
        io.unobserve(el);
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -5% 0px" });
    list.forEach(function (el) {
      if (!stagger && el.getBoundingClientRect().top < vh * 0.94) {
        if (!el.classList.contains("r9-in")) { el.classList.add("r9-in"); state.revealed++; }
      } else {
        io.observe(el);
      }
    });
  }

  function initHomeReveal() {
    if (IS_DETAIL) return;
    var groups = [
      [".xm-about__kicker", ".xm-about__title", ".xm-about__lead", ".xm-about__chips", ".xm-about__note"],
      [".xm-contact h2", ".xm-contact p", ".xm-contact__meta"],
      [".xm-footer__brand", ".xm-footer__col", ".xm-footer__copy"]
    ];
    var list = [];
    groups.forEach(function (grp) {
      var k = 0;
      grp.forEach(function (sel) {
        $$(sel).forEach(function (el) {
          if (el.classList.contains("r9-reveal")) return;
          el.classList.add("r9-reveal");
          if (el.matches(".xm-about__title, .xm-contact h2")) splitChars(el);
          el.style.setProperty("--r9-d", (Math.min(k, 5) * 0.07).toFixed(2) + "s");
          k++; list.push(el);
        });
      });
    });
    function arm() {
      if (state.armed) return;
      state.armed = true;
      armReveal(list, false);
    }
    waitReady(arm);
  }

  function waitReady(cb) {
    if (body.classList.contains("is-ready")) { cb(); return; }
    var t0 = now();
    (function poll() {
      if (body.classList.contains("is-ready") || now() - t0 > 30000) { cb(); return; }
      setTimeout(poll, 90);
    })();
  }

  /* ======================== 文字扰动 ======================== */
  var SCR_LAT = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%&/\\<>_*+=";
  var SCR_CJK = "启动画质设置存档联机性能星云光影帧率模式界面引擎日志窗口配置网络数据同步系统协议内核渲染捕捉音频帧序列热键版本状态路径策略缓存资源";
  function scrPool(ch) {
    if (/[a-z]/.test(ch)) return "abcdefghjkmnpqrstuvwxyz0123456789#%&/=+";
    if (/[A-Z]/.test(ch)) return SCR_LAT;
    if (/[0-9]/.test(ch)) return "0123456789";
    if (/[\u3400-\u9fff]/.test(ch)) return SCR_CJK;
    return null;
  }
  function scramble(el, dur, revealDelay) {
    if (!el || reduced) return;
    if (el.__r9sc && el.__r9sc.on) return;
    dur = dur || 420; revealDelay = revealDelay || 120;
    var orig = el.getAttribute("data-r9-orig");
    if (orig === null) { orig = el.textContent; el.setAttribute("data-r9-orig", orig); }
    var chars = orig.split("");
    var pools = chars.map(scrPool);
    var n = chars.length;
    var token = el.__r9sc = { on: true };
    var t0 = now();
    function frame() {
      if (el.__r9sc !== token) return;
      var t = now() - t0;
      if (t >= dur + revealDelay) {
        el.textContent = orig; token.on = false;
        return;
      }
      var out = "";
      for (var i = 0; i < n; i++) {
        var p = pools[i];
        if (!p) { out += chars[i]; continue; }
        var at = n > 1 ? revealDelay + (dur - revealDelay) * 0 + (i / n) * (dur * 0.55) : revealDelay;
        if (t < at) {
          var c = p.charAt(Math.floor(Math.random() * p.length));
          if (c === chars[i]) c = p.charAt((p.indexOf(c) + 1) % p.length);
          out += c;
        } else out += chars[i];
      }
      el.textContent = out;
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }
  var SCR_SEL = ".xm-brand,.r5-logo,.xm-footer__logo,.r6-card__cta,.detail__back,.detail__nav a:not(.is-disabled),.xm-footer__col a";
  function initScramble() {
    var last = null;
    document.addEventListener("mouseover", function (e) {
      var t = e.target;
      if (!t || !t.closest) return;
      var el = t.closest(SCR_SEL);
      if (!el || el === last) return;
      last = el;
      scramble(el, 400, 140);
    }, { passive: true });
    document.addEventListener("mouseout", function (e) {
      if (last && e.target && last.contains(e.target) && !last.contains(e.relatedTarget)) last = null;
    }, { passive: true });
  }

  /* ======================== 幕布（#r9-curtain）与 FLIP ======================== */
  function curtain() { return document.getElementById("r9-curtain"); }
  function flipEl() { var c = curtain(); return c ? c.querySelector(".r9-curtain__flip") : null; }
  function flipImg() { var f = flipEl(); return f ? f.querySelector("img") : null; }
  function padNow() { return Math.max(16, Math.min(34, window.innerWidth * 0.02)); }
  function panelRadius() { return Math.max(24, Math.min(44, window.innerWidth * 0.025)); }
  function cardRadius() { return Math.max(18, Math.min(32, window.innerWidth * 0.017)); }
  function panelRect() {
    var p = padNow(), w = window.innerWidth, h = window.innerHeight;
    return { x: p, y: p, w: w - p * 2, h: h - p * 2 };
  }
  /* 与 r6.js 的 metrics() 保持同一公式：首页主位卡（main 姿态）的视口矩形 */
  function cardTargetRect() {
    var vw = window.innerWidth, vh = window.innerHeight, cw, ch, cy;
    if (vw >= 769) { cw = Math.min(vw * 0.56, vh * 1.02, 1180); ch = cw * 9 / 16; cy = vh * 0.46; }
    else { cw = Math.min(vw * 0.9, 470); ch = cw * 9 / 16; cy = vh * 0.42; }
    return { x: vw * 0.5 - cw / 2, y: cy - ch / 2, w: cw, h: ch };
  }
  function resetFlip(fl) {
    if (!fl) return;
    fl.style.left = ""; fl.style.top = ""; fl.style.width = ""; fl.style.height = ""; fl.style.borderRadius = ""; fl.style.transform = ""; fl.style.opacity = "";
  }
  function flipAnim(fl, from, to, dur, easing, rFrom, rTo) {
    fl.style.left = to.x + "px"; fl.style.top = to.y + "px";
    fl.style.width = to.w + "px"; fl.style.height = to.h + "px";
    fl.style.transformOrigin = "0 0";
    var sx = from.w / Math.max(1, to.w), sy = from.h / Math.max(1, to.h);
    var f0 = "translate3d(" + (from.x - to.x) + "px," + (from.y - to.y) + "px,0) scale(" + sx.toFixed(4) + "," + sy.toFixed(4) + ")";
    try {
      var a = fl.animate(
        [
          { transform: f0, borderRadius: rFrom + "px", offset: 0 },
          { transform: "translate3d(0px,0px,0) scale(1,1)", borderRadius: rTo + "px", offset: 1 }
        ],
        { duration: dur, easing: easing, fill: "forwards" }
      );
      a.onfinish = function () { try { fl.style.transform = "translate3d(0,0,0)"; fl.style.borderRadius = rTo + "px"; } catch (e) {} };
    } catch (e) {
      fl.style.transform = ""; fl.style.borderRadius = rTo + "px";
    }
  }
  function readFlip() {
    try { return JSON.parse(sessionStorage.getItem("r9-flip") || "null"); } catch (e) { return null; }
  }

  function beginSlide(href, dir, navExtra) {
    state.transitioning = true;
    body.classList.add("r9-transition");
    html.setAttribute("data-r9-mode", "slide");
    if (dir) html.setAttribute("data-r9-dir", dir); else html.removeAttribute("data-r9-dir");
    html.classList.add("r9-cover");
    var c = curtain(); if (c) c.classList.remove("is-on");
    var nav = { mode: "slide" }; if (dir) nav.dir = dir; if (navExtra) for (var k in navExtra) nav[k] = navExtra[k];
    try { sessionStorage.setItem("r9-nav", JSON.stringify(nav)); } catch (e) {}
    if (window.XmSE) { try { XmSE.play("click"); } catch (e) {} }
    setTimeout(function () { location.href = href; }, 500);
  }

  /* 首页卡片 → 详情：FLIP 放大铺满（640ms） */
  function goDetailFromCard(cardEl) {
    var href = (cardEl.getAttribute("data-href") || "").replace(/^\/+/, "");
    if (!href) return;
    var slug = href.replace(/\/+$/, "").split("/").pop();
    var img = cardEl.querySelector(".r6-card__img, img");
    var src = img ? img.getAttribute("src") : "";
    var vw = window.innerWidth, vh = window.innerHeight;
    var r = cardEl.getBoundingClientRect();
    state.transitioning = true;
    body.classList.add("r9-transition");
    try {
      sessionStorage.setItem("r6-card", slug);
      sessionStorage.setItem("r9-flip", JSON.stringify({ x: r.left / vw, y: r.top / vh, w: r.width / vw, h: r.height / vh, src: src, slug: slug }));
      sessionStorage.setItem("r9-nav", JSON.stringify({ mode: "flip", slug: slug }));
    } catch (e) {}
    if (window.XmSE) { try { XmSE.play("click"); } catch (e) {} }
    var c = curtain(), fl = flipEl(), im = flipImg();
    if (!c || !fl) { location.href = XM_ROOT + href; return; }
    html.setAttribute("data-r9-mode", "flip");
    html.classList.add("r9-cover");
    c.classList.remove("is-on");
    resetFlip(fl);
    if (im && src) im.src = src;
    fl.style.opacity = "1"; fl.classList.add("is-on");
    var from = { x: r.left, y: r.top, w: r.width, h: r.height };
    var to = panelRect();
    flipAnim(fl, from, to, reduced ? 1 : 640, "cubic-bezier(0.16,0.9,0.16,1)", cardRadius(), panelRadius());
    setTimeout(function () { location.href = XM_ROOT + href; }, reduced ? 30 : 650);
  }

  /* 详情 → 首页卡片流：收拢 FLIP（460ms） */
  function goHomeBack() {
    state.transitioning = true;
    body.classList.add("r9-transition");
    var f = readFlip() || {};
    var shot = document.querySelector(".detail__shot img");
    var src = f.src || (shot ? shot.getAttribute("src") : "");
    var cfEl = document.querySelector(".r9-cardfull");
    var r = cfEl ? cfEl.getBoundingClientRect() : panelRect();
    var from = { x: r.left, y: r.top, w: r.width, h: r.height };
    var to = cardTargetRect();
    try { sessionStorage.setItem("r9-nav", JSON.stringify({ mode: "home-flipback", slug: f.slug || "" })); } catch (e) {}
    if (window.XmSE) { try { XmSE.play("click"); } catch (e) {} }
    var c = curtain(), fl = flipEl(), im = flipImg();
    if (!c || !fl) { location.href = XM_ROOT + "#cards"; return; }
    html.setAttribute("data-r9-mode", "home-flipback");
    html.classList.add("r9-cover");
    c.classList.remove("is-on");
    c.classList.add("is-on");
    resetFlip(fl);
    if (im && src) im.src = src;
    fl.style.opacity = "1"; fl.classList.add("is-on");
    flipAnim(fl, from, to, reduced ? 1 : 460, "cubic-bezier(0.4,0,0.2,1)", panelRadius(), cardRadius());
    setTimeout(function () { location.href = XM_ROOT + "#cards"; }, reduced ? 30 : 470);
  }

  /* 首页 → 首页锚点：平滑滚动 */
  function smoothToHash(hash) {
    if (!hash || hash === "#") return;
    if (hash === "#cards") {
      if (window.__r6 && __r6.goCards) { __r6.goCards(); return; }
    }
    var el = document.getElementById(hash.slice(1));
    if (!el) return;
    var headH = 0;
    var top = el.getBoundingClientRect().top + (window.scrollY || 0) - headH;
    scSmooth(top, 0.95);
  }

  /* ======================== 全局链接拦截 ======================== */
  function initLinks() {
    document.addEventListener("click", function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var t = e.target;
      var a = t && t.closest ? t.closest("a[href]") : null;
      if (!a) return;
      if (a.target && a.target !== "_self") return;
      if (a.hasAttribute("download")) return;
      var raw = a.getAttribute("href") || "";
      if (!raw || raw.charAt(0) === "#" && raw.length === 1) return;
      if (/^(javascript:|mailto:|tel:)/i.test(raw)) return;
      var url; try { url = new URL(a.href, location.href); } catch (err) { return; }
      if (url.origin !== location.origin) return;

      /* 卡片 CTA（卡内 <a>）→ 走卡片 FLIP */
      var card = a.closest(".r6-card");
      if (card && window.__r6 && __r6.openCard) { e.preventDefault(); __r6.openCard(card); return; }

      /* 详情页：返回 / 关闭 → 收拢 FLIP 回卡片流 */
      if (IS_DETAIL && (a.classList.contains("detail__back") || a.hasAttribute("data-r9-close"))) {
        if (isHomePath(url.pathname)) { e.preventDefault(); goHomeBack(); return; }
      }
      /* 详情页：上一张 / 下一张 → 横滑幕帘 */
      if (IS_DETAIL && a.closest(".detail__nav") && url.pathname.indexOf(XM_ROOT_PATH + "cards/") === 0 && url.pathname !== location.pathname) {
        e.preventDefault(); beginSlide(url.pathname, a.classList.contains("detail__next") ? "next" : "prev"); return;
      }
      /* 详情页 → 首页带 #cards：也走收拢 FLIP */
      if (IS_DETAIL && isHomePath(url.pathname) && url.hash === "#cards") { e.preventDefault(); goHomeBack(); return; }

      /* 同页操作 */
      if (url.pathname === location.pathname) {
        if (url.hash) { e.preventDefault(); smoothToHash(url.hash); return; }
        if (!IS_DETAIL) {
          /* 顶栏 logo（同页无 hash）→ 回顶并清掉 #cards 等 hash，刷新后仍停在首屏 */
          e.preventDefault();
          if (location.hash) { try { history.replaceState(null, "", location.pathname + location.search); } catch (err) {} }
          scSmooth(0, 0.95); return;
        }
        return;
      }
      /* 同源跨页 → 横滑幕帘 */
      e.preventDefault();
      beginSlide(url.pathname + url.hash, null);
    });
  }

  /* ======================== 详情页初始化 ======================== */
  function detailTargets() { return $$(".detail__item, .detail__note, .detail__nav"); }

  function initDetail() {
    body.classList.add("r9-detail");
    IS_DETAIL = true;
    /* 详情页 = 启动器 cardfull：X 与背景墙、WELCOME 大字都在大卡玻璃后面（陪衬态、持续自转） */
    heroStageOn = true; window.__xmStage = "deck"; body.classList.add("r9-deck-stage");
    var scrim = mk("div", "r9-scrim"); body.appendChild(scrim);
    var cf = mk("div", "r9-cardfull"); cf.innerHTML = '<div class="r9-cardfull__glass"></div>'; body.appendChild(cf);
    if (document.querySelector("a.detail__back")) {
      var close = mk("a", "r9-close");
      close.href = XM_ROOT + "#cards"; close.setAttribute("data-r9-close", ""); close.setAttribute("aria-label", "关闭 · 返回卡片流");
      close.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';
      body.appendChild(close);
    }
    progressWrap = mk("div", "r9-progress"); progressWrap.innerHTML = "<i></i>"; body.appendChild(progressWrap);
    progressBar = progressWrap.firstChild;

    var items = $$(".detail__item");
    items.forEach(function (it, i) { it.classList.add("r9-reveal"); it.style.setProperty("--r9-d", (0.08 + i * 0.06).toFixed(2) + "s"); });
    var note = document.querySelector(".detail__note");
    if (note) { note.classList.add("r9-reveal"); note.style.setProperty("--r9-d", (0.1 + items.length * 0.06).toFixed(2) + "s"); }
    var nav = document.querySelector(".detail__nav");
    if (nav) { nav.classList.add("r9-reveal"); nav.style.setProperty("--r9-d", (0.12 + items.length * 0.06).toFixed(2) + "s"); }

    var mode = html.getAttribute("data-r9-mode");
    var covered = html.classList.contains("r9-cover");

    function armDetail() {
      state.armed = true;
      armReveal(detailTargets(), true);
    }
    function start() {
      onScroll();
      if (covered && mode === "flip") {
        var f = readFlip();
        var c = curtain(), fl = flipEl(), im = flipImg();
        if (c && fl) {
          var vw = window.innerWidth, vh = window.innerHeight;
          resetFlip(fl);
          c.classList.add("is-on");
          if (f) {
            if (im && f.src) im.src = f.src;
            fl.style.left = (f.x * vw) + "px"; fl.style.top = (f.y * vh) + "px";
            fl.style.width = (f.w * vw) + "px"; fl.style.height = (f.h * vh) + "px";
            fl.style.borderRadius = panelRadius() + "px";
          }
          fl.style.opacity = "1"; fl.classList.add("is-on");
        }
        html.classList.add("r9-page-in");
        setTimeout(armDetail, 60);
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            html.classList.remove("r9-cover");
            var c2 = curtain(), fl2 = flipEl();
            if (fl2) fl2.classList.remove("is-on");
            setTimeout(function () {
              if (c2) c2.classList.remove("is-on");
              resetFlip(fl2);
            }, 360);
          });
        });
      } else if (covered) {
        html.classList.add("r9-page-in");
        setTimeout(armDetail, 60);
        requestAnimationFrame(function () {
          requestAnimationFrame(function () { html.classList.remove("r9-cover"); });
        });
      } else {
        html.classList.add("r9-page-in");
        armDetail();
      }
    }

    if (!heroApplyStage(true, false)) ensureHeroHook();
    /* 等待布局稳定（字体 / 截图解码）再拉开幕布 / 起 pageRise */
    if (document.readyState === "complete") setTimeout(start, 20);
    else window.addEventListener("load", function () { setTimeout(start, 20); });
    var fb = setTimeout(function () { if (!html.classList.contains("r9-page-in")) start(); }, 1400);
    window.addEventListener("load", function () { clearTimeout(fb); });
  }

  /* ======================== 首页初始化 ======================== */
  function initHome() {
    var mode = html.getAttribute("data-r9-mode");
    var covered = html.classList.contains("r9-cover");

    function jumpHash() {
      var h = location.hash;
      if (h === "#about" || h === "#contact") {
        var el = document.getElementById(h.slice(1));
        if (el) window.scrollTo(0, el.getBoundingClientRect().top + (window.scrollY || 0));
      } else if (h === "#cards") {
        if (window.__r6 && __r6.goCardsInstant) __r6.goCardsInstant();
      }
    }

    if (!covered) { jumpHash(); return; }

    var c = curtain(), fl = flipEl();
    if (mode === "home-flipback") {
      /* 详情 → 首页：幕布上的截图从大卡矩形收拢回主位卡片矩形 */
      waitReady(function () {
        jumpHash();
        var f = readFlip();
        var to = cardTargetRect();
        var vw = window.innerWidth, vh = window.innerHeight;
        var from = f ? { x: f.x * vw, y: f.y * vh, w: f.w * vw, h: f.h * vh } : panelRect();
        if (c && fl) {
          resetFlip(fl);
          c.classList.add("is-on");
          var im = flipImg();
          if (im && f && f.src) im.src = f.src;
          fl.style.opacity = "1"; fl.classList.add("is-on");
          flipAnim(fl, from, to, reduced ? 1 : 460, "cubic-bezier(0.4,0,0.2,1)", panelRadius(), cardRadius());
        }
        setTimeout(function () {
          html.classList.remove("r9-cover");
          requestAnimationFrame(function () {
            if (fl) fl.classList.remove("is-on");
            setTimeout(function () { if (c) c.classList.remove("is-on"); resetFlip(fl); }, 320);
          });
          onScroll();
        }, reduced ? 20 : 450);
      });
    } else {
      /* 横滑幕帘（首页 ← 其它页，或未知来源） */
      waitReady(function () {
        jumpHash();
        requestAnimationFrame(function () {
          requestAnimationFrame(function () {
            html.classList.remove("r9-cover");
            html.removeAttribute("data-r9-dir");
            onScroll();
          });
        });
      });
    }
  }

  /* ======================== r15：bfcache 恢复清理 ========================
     浏览器后退 / 前进命中 bfcache 时，恢复的是「离开前一刻」的页面快照：
     点卡片去详情时 goDetailFromCard 先把 html.r9-cover、body.r9-transition、幕布截图 .is-on 都挂上再跳转，
     返回时这些转场残留原样还在 → 幕布整片盖住首页（用户看到的就是「返回后卡片区空白」）。
     pageshow(persisted) 时清掉转场残留并重画；详情页被恢复时同理（清幕布、保留 r9-page-in）。 */
  function resetAfterRestore() {
    state.transitioning = false;
    html.classList.remove("r9-cover");
    html.removeAttribute("data-r9-mode");
    html.removeAttribute("data-r9-dir");
    body.classList.remove("r9-transition");
    var c = curtain();
    if (c) c.classList.remove("is-on");
    var fe = flipEl(); /* 截图层 .r9-curtain__flip 的 .is-on 也要摘（只摘幕布容器不够） */
    if (fe) fe.classList.remove("is-on");
    resetFlip(fe);
    try { sessionStorage.removeItem("r9-nav"); } catch (e) {}
    if (IS_DETAIL) html.classList.add("r9-page-in");
    onScroll();
    window.dispatchEvent(new Event("scroll")); /* 让 r6 重新 paint 一次（卡组姿态 / 元信息同步） */
  }
  window.addEventListener("pageshow", function (e) { if (e.persisted) resetAfterRestore(); });
  /* r16：boot() 里的 400ms 巡检会在 r9-cover 连续存在 > 2.6s 时调用 resetAfterRestore() 兜底（见文末启动段）。 */

  /* ======================== 对外 API ======================== */
  var api = {
    version: "r9",
    state: function () {
      var hs = null, H = window.__hero;
      if (H) {
        var st = {}; try { st = H.state ? H.state() : {}; } catch (e) {}
        hs = {
          ghost: H.ghostNow ? +H.ghostNow().toFixed(3) : null,
          scale: H.scaleNow ? +H.scaleNow().toFixed(3) : null,
          yaw: typeof st.rotY === "number" ? +st.rotY.toFixed(4) : null,
          wordMix: H.wordMix ? +(+H.wordMix()).toFixed(3) : null,
          spinHold: st.spinHold
        };
      }
      return {
        smooth: sc.on, reduced: reduced, armed: state.armed,
        y: Math.round(window.scrollY || 0), vel: Math.round(state.vel * 10) / 10,
        revealed: state.revealed, transitioning: state.transitioning,
        mode: state.mode,
        stage: IS_DETAIL ? "deck" : (window.__xmStage || (heroStageOn ? "deck" : "hero")),
        hero: hs
      };
    },
    scrollTo: function (y) { scJump(Number(y) || 0); },
    scrollToSmooth: function (y, dur) { scSmooth(Number(y) || 0, dur || 0.95); },
    getTarget: function () { return sc.on ? sc.target : (window.scrollY || 0); },
    isScrolling: function () { return sc.running; },
    scramble: function (el, dur, delay) { scramble(el || document.querySelector("a.detail__back"), dur || 420, delay || 120); },
    go: function (href, opts) {
      opts = opts || {};
      if (opts.from && opts.from.classList && opts.from.classList.contains("r6-card")) { goDetailFromCard(opts.from); return; }
      if (opts.mode === "back") { goHomeBack(); return; }
      beginSlide(href, opts.dir || null);
    },
    goDetailFromCard: goDetailFromCard,
    goHomeBack: goHomeBack,
    beginSlide: beginSlide
  };
  window.__r9 = api;

  /* ======================== 启动 ======================== */
  function boot() {
    injectLayers();
    headerEl = document.querySelector(".xm-header, .r5-header");
    initSmooth();
    initCursor();
    initGlow();
    initScramble();
    initLinks();
    if (document.querySelector(".detail")) { initDetail(); }
    else { IS_DETAIL = false; initHome(); initHomeReveal(); }
    onScroll();
    window.addEventListener("resize", onScroll, { passive: true });

    /* r16：兜底 —— 转场幕布（html.r9-cover）只允许在转场瞬间存在：详情 FLIP ≈0.65s、首页 FlipBack ≈0.45s、
       横滑 ≈0.5s、详情页进入 2 帧。若幕布连续挂着超过 2.6s（waitReady 未触发 / rAF 挂起 / 定时器被打断 / 状态残留，
       尤其从详情页点 × 关闭后回到 /#cards 的新文档路径），强制 resetAfterRestore() 清场并重画，绝不留「整页被盖住」的残留。 */
    var coverSince = 0;
    setInterval(function () {
      var on = html.classList.contains("r9-cover") || state.transitioning;
      if (!on) { coverSince = 0; return; }
      if (!coverSince) { coverSince = performance.now(); return; }
      if (performance.now() - coverSince > 2600) { coverSince = 0; resetAfterRestore(); }
    }, 400);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();