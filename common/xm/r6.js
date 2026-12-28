/* ============================================================================
   r6.js（r10 重写）—— 02 / DECK 卡片段：启动器原版 .deck__card 大卡 + 连续姿态 + 吸附
   ----------------------------------------------------------------------------
   结构（与 XINMO 7.0 启动器 app.js buildCards / deckPaint 一致）：
     .r6-card > .r6-card__glass + img.r6-card__img + .r6-card__sheen
              + .r6-card__hint（左下「开始 · PLAY」胶囊）+ .r6-card__cta（底部居中「查看详情」胶囊）
     卡外下方 .r6-meta：日期行（含 .r6-count「3 / 06」）/ 大标题 + 中文英文小字 / 标签 chips / 说明
   姿态数学照搬启动器 deckPaint：
     cw = min(vw*0.56, vh*1.02, 1180) ，ch = cw*9/16 ，cy = vh*0.46（留出卡外 meta 的位置）
     main { cx: .5vw,           cy,      ry  9, rx 2.6, rz -1.8, sc 1,    tz   0 }
     next { cx: .5vw + cw*.83,  cy-18,   ry -30, rx 2,   rz  4.5, sc .45, tz -260 }
     prev { cx: .5vw - cw*1.05, cy+22,   ry  26, rx 1.2, rz -4,   sc .72, tz -160 }
   换卡 / 滚停吸附时调用 __hero.flip(dir, 1.5)（启动器 app.js:464 同参），X 与卡片同向转。
   r14：① 切卡改滞回阈值 SWITCH_T=0.58 —— 滚过 58% 卡距才换到相邻卡，不足则回弹当前卡（不再「滚一点就跳下一张」）；
        ② 吸附按滚动目标 target 判定（滚停 240ms 即回弹，不再等平滑滚动自然收尾）；
        ③ 悬停整面翻转：窗口级 pointermove 判断指针是否落在「当前主卡」可视范围内（不依赖 3D 旋转元素的命中区），
           在卡组静止、且距上次滚轮 >260ms 时给这张卡挂 .is-hover（r14.css 一次走完 180° 翻到背面）；
           指针离开 / 滚轮 / 换卡 / 非居中位时摘掉翻回正面；悬停不改变 active，不触发任何换卡。
   对外：window.__r6 = { getPos, getActive, setActive, setPos, goCards,
                         goCardsInstant, openCard, getCount, getMeta, slugs, isHover }
   r15：修复「详情页返回后卡片区空白」—— 带 #cards 进入（restoreFromStorage 先滚动）时 introOn 被直接置 2，
        入场前写入的 opacity:0 / translate3d(16vw) 无人清理；现在跳过入场时同步清样式，paint() 里 introOn===2 也兜底清理。
   r16：再加兜底守护 forceDeckVisible()（pageshow + 600ms 巡检）：入场未完成却被留在隐藏样式上（bfcache 恢复 / rAF 被挂起 /
        × 关闭返回等新文档路径）时强制收尾为「可见」，正常从首屏进入的入场动画不受影响。
   ============================================================================ */
(function () {
"use strict";

/* r20：站点根自适应（本地 / 与 GitHub Pages 项目子路径 /gta6-xiaomo-site/ 通用） */
var XM_ROOT = (function () {
try {
var s = document.currentScript || document.querySelector('script[src*="/common/xm/r6.js"]');
return s ? new URL("../../", s.src).href : "/";
} catch (e) { return "/"; }
})();

  var wrap = document.getElementById("cards");
  if (!wrap) return;
  var stageEl = wrap.querySelector(".r6-stage");
  var deck = wrap.querySelector(".r6-deck");
  var cards = Array.prototype.slice.call(wrap.querySelectorAll(".r6-card"));
  var n = cards.length;
  if (!stageEl || !deck || !n) return;
  var metaEl = wrap.querySelector(".r6-meta");
  var metaT = wrap.querySelector(".r6-meta__t");
  var metaCn = wrap.querySelector(".r6-meta__cn");
  var metaDesc = wrap.querySelector(".r6-meta__desc");
  var metaTags = wrap.querySelector(".r6-meta__tags");
  var countEl = wrap.querySelector(".r6-count");
  var footerEl = document.querySelector("footer");
  var reduced = false;
  try { reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches; } catch (e) {}
  /* r14：只有真能悬停的指针设备（鼠标 / 触控板）才启用「悬停整面翻转」；触屏与 reduced-motion 不启用 */
  var canHover = false;
  try { canHover = !reduced && window.matchMedia("(hover: hover) and (pointer: fine)").matches; } catch (e) {}

  /* ---------- 声音开关（顶栏音效胶囊：data-sound-toggle / data-muted 契约不变） ---------- */
  function initToggle() {
    var btn = document.querySelector("[data-sound-toggle]");
    if (!btn || !window.XmSE) return;
    function sync() { btn.setAttribute("data-muted", String(XmSE.isMuted())); }
    sync();
    btn.addEventListener("click", function () {
      XmSE.toggle(); sync();
      if (!XmSE.isMuted()) XmSE.play("click");
    });
  }

  /* ---------- 卡面元素引用（glass / sheen / hint / cta 已写进 HTML，不再注入） ---------- */
  var slugs = cards.map(function (c) { return (c.getAttribute("data-href") || "").replace(/^\/+|\/+$/g, "").split("/").pop(); });
  cards.forEach(function (c) {
    c.__sheen = c.querySelector(".r6-card__sheen");
    c.__img = c.querySelector(".r6-card__img, img");
    if (c.__img) { c.__img.setAttribute("draggable", "false"); }
  });

  /* ---------- 容器入场：从右 16vw 滑入（启动器 deckFadeIn） ---------- */
  var deckwrap = document.createElement("div");
  deckwrap.className = "r6-deckwrap";
  deck.parentNode.insertBefore(deckwrap, deck);
  deckwrap.appendChild(deck);
  var introStarted = false, introT0 = 0, introOn = reduced ? 2 : 0;

  /* ---------- 度量（与 r9.js cardTargetRect 同一公式） ---------- */
  var M = { vw: 0, vh: 0, cw: 0, ch: 0, cy: 0, mob: false };
  function measure() {
    var vw = window.innerWidth, vh = window.innerHeight;
    M.vw = vw; M.vh = vh;
    if (vw >= 769) {
      M.mob = false; M.cw = Math.min(vw * 0.56, vh * 1.02, 1180); M.ch = M.cw * 9 / 16; M.cy = vh * 0.46;
    } else {
      M.mob = true; M.cw = Math.min(vw * 0.9, 470); M.ch = M.cw * 9 / 16; M.cy = vh * 0.42;
    }
    cards.forEach(function (c) { c.style.width = M.cw.toFixed(1) + "px"; c.style.height = M.ch.toFixed(1) + "px"; });
    if (metaEl) {
      metaEl.style.left = Math.round(vw * 0.5 - M.cw / 2) + "px";
      metaEl.style.top = Math.round(M.cy + M.ch / 2 + (M.mob ? 14 : 22)) + "px";
    }
  }

  /* ---------- 姿态表（启动器 deckPaint 数值） ---------- */
  var POSE = {
    main: { cx: 0.5, dx: 0,    cy: 0,   ry: 9,   rx: 2.6, rz: -1.8, sc: 1,    tz: 0 },
    next: { cx: 0.5, dx: 0.83, cy: -18, ry: -30, rx: 2,   rz: 4.5,  sc: 0.45, tz: -260 },
    prev: { cx: 0.5, dx: -1.05, cy: 22, ry: 26,  rx: 1.2, rz: -4,   sc: 0.72, tz: -160 }
  };
  function poseAt(kind) {
    var p = POSE[kind];
    return { cx: M.vw * p.cx + M.cw * p.dx, cy: M.cy + p.cy, ry: p.ry, rx: p.rx, rz: p.rz, sc: p.sc, tz: p.tz };
  }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smooth(t) { return t * t * (3 - 2 * t); }
  function mix(a, b, t) {
    return { cx: lerp(a.cx, b.cx, t), cy: lerp(a.cy, b.cy, t), ry: lerp(a.ry, b.ry, t), rx: lerp(a.rx, b.rx, t), rz: lerp(a.rz, b.rz, t), sc: lerp(a.sc, b.sc, t), tz: lerp(a.tz, b.tz, t) };
  }

  /* ---------- 卡外元信息（.cardstage__meta）：换卡时替换文案 ---------- */
  function cardMeta(c) {
    return {
      title: c.getAttribute("data-title") || "",
      cn: c.getAttribute("data-cn") || "",
      desc: c.getAttribute("data-desc") || "",
      tags: (c.getAttribute("data-tags") || "").split("|").filter(Boolean)
    };
  }
  function setMeta(i, animate) {
    var c = cards[i];
    if (!c) return;
    var m = cardMeta(c);
    if (metaT && metaT.textContent !== m.title) metaT.textContent = m.title;
    if (metaCn && metaCn.textContent !== m.cn) metaCn.textContent = m.cn;
    if (metaDesc && metaDesc.textContent !== m.desc) metaDesc.textContent = m.desc;
    if (metaTags) {
      metaTags.textContent = "";
      m.tags.forEach(function (x) { var el = document.createElement("i"); el.textContent = x; metaTags.appendChild(el); });
    }
    if (metaEl && animate && !reduced) {
      metaEl.classList.remove("is-swap"); void metaEl.offsetWidth; metaEl.classList.add("is-swap");
    }
    wrap.setAttribute("data-r6-active", String(i));
  }

  /* ---------- 换卡时让玻璃 X 同步翻转（启动器 app.js:464 __hero.flip(dir, 1.5)） ---------- */
  function heroFlip(dir) {
    if (reduced || !window.__hero || typeof __hero.flip !== "function") return;
    try {
      __hero.flip(dir >= 0 ? 1 : -1, 1.5);
      /* 启动器 flip 后会停转 8s；卡片段要求 X 持续可见地转，翻完就放开 */
      setTimeout(function () { if (window.__hero && typeof __hero.freeSpin === "function") __hero.freeSpin(); }, 1560);
    } catch (e) {}
  }

  /* ---------- 状态 ---------- */
  var pos = 0, posOverride = null, active = -1, ticking = false, rafId = 0;
  /* r14：切卡滞回 —— 必须滚过 58% 卡距才换到相邻卡；滚不足就回弹当前卡，避免「只翻一点就跳下一张」 */
  var SWITCH_T = 0.58;
  function targetIndex(p, cur) {
    if (cur < 0 || cur > n - 1) return Math.max(0, Math.min(n - 1, Math.round(p)));
    var idx = cur;
    while (idx < n - 1 && p >= idx + SWITCH_T) idx++;
    while (idx > 0 && p <= idx - SWITCH_T) idx--;
    return idx;
  }
  function clearHover() {
    for (var k = 0; k < n; k++) { if (cards[k].classList.contains("is-hover")) cards[k].classList.remove("is-hover"); }
  }
  function atRest() { return Math.abs(pos - Math.round(pos)) <= 0.02; }

  /* r14：悬停整面翻转 —— 用窗口级指针坐标判断是否悬在「当前主卡」的可视范围内，
     不依赖浏览器对 3D 旋转元素的命中区（Chrome 对 rotateY 卡片的命中区只覆盖左侧一部分）。
     只挂/摘 .is-hover（r14.css 一次走完 rotateY 0→180 翻到背面 / 回到正面），绝不改变 active、不触发换卡。 */
  var ptr = { x: -1, y: -1, type: "mouse", seen: false };
  function hoverCheck() {
    if (!canHover) { clearHover(); return; }
    var hit = -1;
    if (active >= 0 && atRest() && ptr.seen && ptr.type !== "touch" && performance.now() - lastWheel > 260) {
      var r = cards[active].getBoundingClientRect();
      if (ptr.x >= r.left && ptr.x <= r.right && ptr.y >= r.top && ptr.y <= r.bottom) hit = active;
    }
    for (var k = 0; k < n; k++) {
      var want = k === hit;
      if (cards[k].classList.contains("is-hover") !== want) cards[k].classList.toggle("is-hover", want);
    }
  }
  window.addEventListener("pointermove", function (e) {
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.type = e.pointerType || "mouse"; ptr.seen = true;
    hoverCheck();
  }, { passive: true });
  window.addEventListener("pointerdown", function (e) {
    ptr.x = e.clientX; ptr.y = e.clientY; ptr.type = e.pointerType || "mouse"; ptr.seen = true;
  }, { passive: true });
  document.addEventListener("mouseleave", function () { ptr.seen = false; hoverCheck(); });
  window.addEventListener("blur", function () { ptr.seen = false; hoverCheck(); });
  function maxScroll() { return Math.max(0, document.documentElement.scrollHeight - window.innerHeight); }
  function wrapH() { return Math.max(1, wrap.offsetHeight - window.innerHeight); }
  function progress() {
    var r = wrap.getBoundingClientRect();
    return Math.max(0, Math.min(1, -r.top / wrapH()));
  }
  function absTop() { return wrap.getBoundingClientRect().top + (window.scrollY || 0); }

  function paint() {
    if (introOn === 0 && !reduced && !introStarted) {
      var r0 = wrap.getBoundingClientRect();
      if (r0.top < window.innerHeight * 0.92) startIntro();
    }
    pos = posOverride !== null ? posOverride : progress() * (n - 1);
    var main = poseAt("main"), next = poseAt("next"), prev = poseAt("prev");
    var act = posOverride !== null ? Math.round(pos) : targetIndex(pos, active);
    act = Math.max(0, Math.min(n - 1, act));
    /* r14：卡组滚动途中（非整卡位）一律收起悬停翻面，回到正面跟随滚动 */
    if (!atRest()) clearHover();
    for (var i = 0; i < n; i++) {
      var c = cards[i];
      var off = i - pos;
      var a, t;
      if (off >= 0) { t = Math.min(1, off); a = mix(main, next, smooth(t)); }
      else { t = Math.min(1, -off); a = mix(main, prev, smooth(t)); }
      var op = 1;
      if (off > 1) op = Math.max(0, 1 - (off - 1) * 2.5);
      else if (off < -1) op = Math.max(0, 1 + (off + 1) * 2.5);
      var isActive = Math.abs(off) < 0.5;
      c.style.transform =
        "translate3d(" + (a.cx - M.cw / 2).toFixed(2) + "px," + (a.cy - M.ch / 2).toFixed(2) + "px," + a.tz.toFixed(1) + "px)" +
        " perspective(1400px)" +
        " rotateX(" + a.rx.toFixed(3) + "deg)" +
        " rotateY(" + a.ry.toFixed(3) + "deg)" +
        " rotateZ(" + a.rz.toFixed(3) + "deg)" +
        " scale(" + a.sc.toFixed(4) + ")";
      c.style.opacity = op.toFixed(3);
      c.style.zIndex = String(20 - Math.round(Math.abs(off) * 4));
      c.style.pointerEvents = Math.abs(off) < 0.62 ? "auto" : "none";
      if (isActive !== c.classList.contains("is-active")) {
        c.classList.toggle("is-active", isActive);
      }
    }
    if (act !== active) {
      var first = active === -1;
      var dir = first ? 1 : (act > active ? 1 : -1);
      active = act;
      if (countEl) {
        countEl.textContent = (act + 1) + " / 0" + n;
        countEl.classList.remove("is-flip"); void countEl.offsetWidth; countEl.classList.add("is-flip");
      }
      setMeta(act, !first);
      if (!first && !reduced) {
        var ca = cards[act];
        ca.classList.remove("is-swap"); void ca.offsetWidth; ca.classList.add("is-swap");
        if (window.XmSE && !window.XmSE.isMuted()) XmSE.play("page");
        /* 仅当真的换卡（不是初始化 / 不是 setPos 覆盖）才翻转 X */
        if (Math.abs(pos - act) < 0.5) heroFlip(dir);
      }
    }
    /* 容器入场：deckFadeIn（opacity min(1, r*2.6) + 右移 16vw → 0） */
    if (introOn === 0) {
      deckwrap.style.opacity = "0";
      deckwrap.style.transform = "translate3d(16vw,0,0)";
    } else if (introOn === 1) {
      var tt = Math.min(1, (performance.now() - introT0) / 900);
      var rr = 1 - Math.pow(1 - tt, 1.9);
      deckwrap.style.opacity = Math.min(1, rr * 2.6).toFixed(3);
      deckwrap.style.transform = "translate3d(" + ((1 - rr) * 16).toFixed(3) + "vw,0,0)";
      if (tt >= 1) { introOn = 2; introStarted = true; deckwrap.style.opacity = ""; deckwrap.style.transform = ""; }
    } else if (deckwrap.style.opacity !== "" || deckwrap.style.transform !== "") {
      /* r15：入场已结束 / 被跳过，兜底清掉入场前写入的 opacity:0 与 translate3d(16vw)，
         否则卡组会永久停在「不可见」的入场初始态（从详情页返回 /#cards 时的空白 bug 根因） */
      deckwrap.style.opacity = "";
      deckwrap.style.transform = "";
    }
    /* 覆盖态 body 标记（顶栏 / 页脚）；X 画布不再隐藏，只由 r9 切 hero 页态（陪衬态 ghost/scale） */
    var stageRect = stageEl.getBoundingClientRect();
    document.body.classList.toggle("xm-over-cards", stageRect.top < window.innerHeight * 0.82 && stageRect.bottom > window.innerHeight * 0.18);
    if (footerEl) {
      var fr = footerEl.getBoundingClientRect();
      document.body.classList.toggle("xm-at-footer", fr.top < window.innerHeight * 0.72);
    }
  }

  function frame() {
    rafId = 0;
    paint();
    if (introOn === 1) rafId = requestAnimationFrame(frame);
  }
  function requestPaint(force) {
    if (force && introOn === 1) { if (!rafId) rafId = requestAnimationFrame(frame); return; }
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(function () { ticking = false; paint(); if (introOn === 1 && !rafId) rafId = requestAnimationFrame(frame); });
  }
  function startIntro() { if (introOn !== 0) return; introOn = 1; introT0 = performance.now(); if (!rafId) rafId = requestAnimationFrame(frame); }

  /* ---------- 吸附（滚停 240ms 后最近的整卡） ---------- */
  var snapTimer = 0, lastWheel = 0, snapArmed = false;
  function stageRange() {
    var at = absTop(), h = wrapH();
    return { at: at, h: h, start: at, end: at + h };
  }
  function maybeSnap() {
    if (reduced || posOverride !== null) return;
    var r = wrap.getBoundingClientRect();
    if (r.top > 0.5 || r.top < -wrapH() - 0.5) return;
    var g = stageRange();
    var target = (window.__r9 && __r9.getTarget) ? __r9.getTarget() : (window.scrollY || 0);
    if (target < g.start - 8 || target > g.end + 8) return; /* 目标已在卡片段之外：不抢滚动 */
    /* r14：按滚动「目标」而不是半路位置判定该停在哪张卡；只有目标滚过 SWITCH_T 才换卡，否则回弹当前卡 */
    var pT = Math.max(0, Math.min(1, (target - g.at) / g.h)) * (n - 1);
    var idx = targetIndex(pT, active);
    var want = g.at + (idx / (n - 1)) * g.h;
    if (Math.abs(target - want) > 2) {
      if (window.__r9 && __r9.scrollToSmooth) __r9.scrollToSmooth(want, 0.55);
      else window.scrollTo(0, want);
    }
  }
  /* 吸附前置条件：距最后一次输入已空闲 ≥240ms（连续滚轮 / 触控惯性期间绝不抢滚动）；
     r14 起目标即整卡位时 maybeSnap 什么都不做，所以不必再等平滑滚动自然收尾（回落更快、不漂移） */
  function snapReady() {
    return performance.now() - lastWheel >= 240;
  }
  function fireSnap() {
    if (!snapArmed) return;
    if (!snapReady()) { clearTimeout(snapTimer); snapTimer = setTimeout(fireSnap, 80); return; }
    snapArmed = false; clearTimeout(snapTimer); maybeSnap();
  }
  function armSnap(delay) {
    snapArmed = true; lastWheel = performance.now();
    clearTimeout(snapTimer);
    snapTimer = setTimeout(fireSnap, delay || 240);
  }
  /* 滚动事件兜底：滚轮/按键后输入已空闲且滚动停下时，任意一次滚动事件都会触发吸附（后台节流 setTimeout 也不失效） */
  window.addEventListener("scroll", function () {
    if (snapArmed && performance.now() - lastWheel >= 260 && snapReady()) fireSnap();
  }, { passive: true });
  window.addEventListener("wheel", function () { clearHover(); armSnap(240); }, { passive: true });
  window.addEventListener("touchstart", function () { clearHover(); clearTimeout(snapTimer); }, { passive: true });
  window.addEventListener("touchend", function () { armSnap(320); }, { passive: true });
  window.addEventListener("keydown", function (e) {
    if (/^(ArrowDown|ArrowUp|PageDown|PageUp|Home|End| )$/.test(e.key)) armSnap(260);
  });

  /* ---------- 声音 & 点击 ---------- */
  function goTo(i, dur) {
    i = Math.max(0, Math.min(n - 1, i));
    var g = stageRange();
    var y = g.at + (i / (n - 1)) * g.h;
    if (window.__r9 && __r9.scrollToSmooth) __r9.scrollToSmooth(y, dur || 0.72);
    else window.scrollTo(0, y);
  }
  function goToInstant(i) {
    i = Math.max(0, Math.min(n - 1, i));
    var y = absTop() + (i / (n - 1)) * wrapH();
    if (window.__r9 && __r9.scrollTo) __r9.scrollTo(y); else window.scrollTo(0, y);
    paint();
  }
  function openCard(card) {
    if (!card) return;
    var href = (card.getAttribute("data-href") || "").replace(/^\/+/, "");
    if (!href) return;
    var slug = href.replace(/\/+$/, "").split("/").pop();
    try { sessionStorage.setItem("r6-card", slug); } catch (e) {}
    if (window.__r9 && __r9.goDetailFromCard) { __r9.goDetailFromCard(card); return; }
    if (window.XmSE) XmSE.play("click");
    location.href = XM_ROOT + href;
  }

  cards.forEach(function (card, i) {
    card.addEventListener("click", function (e) {
      if (i !== active) { goTo(i, 0.6); return; }
      if (window.XmSE) XmSE.play("click");
      openCard(card);
    });
    card.addEventListener("mouseenter", function () {
      if (i === active && window.XmSE && !XmSE.isMuted()) XmSE.play("hover");
    });
    card.addEventListener("pointermove", function (e) {
      var sh = card.__sheen;
      if (!sh) return;
      var r = card.getBoundingClientRect();
      sh.style.setProperty("--mx", (((e.clientX - r.left) / Math.max(1, r.width)) * 100).toFixed(1) + "%");
      sh.style.setProperty("--my", (((e.clientY - r.top) / Math.max(1, r.height)) * 100).toFixed(1) + "%");
    }, { passive: true });
  });

  /* ---------- 记忆恢复：/#cards + sessionStorage["r6-card"] ---------- */
  var userMoved = false;
  ["wheel", "touchstart", "pointerdown", "keydown"].forEach(function (ev) {
    window.addEventListener(ev, function () { userMoved = true; }, { passive: true });
  });
  function storedIdx() {
    var slug = null;
    try { slug = sessionStorage.getItem("r6-card"); } catch (e) {}
    return slug ? slugs.indexOf(slug) : -1;
  }
  function restoreFromStorage() {
    if (location.hash !== "#cards") return;
    var idx = storedIdx();
    if (idx < 0) return;
    var tries = 0;
    function apply() {
      if (userMoved || tries > 14) return;
      tries++;
      if (document.documentElement.scrollHeight - window.innerHeight < 10) return;
      goToInstant(idx);
    }
    apply();
    var iv = setInterval(function () {
      if (userMoved || tries > 14) { clearInterval(iv); return; }
      apply();
    }, 110);
  }

  /* ---------- 启动 ---------- */
  function onResize() { measure(); requestPaint(); }
  window.addEventListener("resize", onResize, { passive: true });
  window.addEventListener("scroll", function () { requestPaint(); }, { passive: true });
  window.addEventListener("hashchange", function () { userMoved = false; triesReset(); restoreFromStorage(); });
  function triesReset() { userMoved = false; }
  if ("scrollRestoration" in history) { try { history.scrollRestoration = "manual"; } catch (e) {} }

  document.addEventListener("DOMContentLoaded", function () { initToggle(); });
  if (document.readyState === "loading") { /* 布局在 DCL 后已可用 */ } else { initToggle(); }

  measure();
  requestPaint(true);
  paint();
  restoreFromStorage();

  /* 若首屏已越过卡片段（直接带 hash 进来），跳过容器入场。
     r15：跳过时必须同时清掉入场前写入的隐藏样式 —— 从详情页返回 /#cards 时 restoreFromStorage() 已先滚动，
     这里把 introOn 直接置 2 后 paint() 不再进入场分支，卡组就永久停在 opacity:0 / translate3d(16vw)（返回后卡片区空白）。 */
  if (Math.abs(window.scrollY || 0) > 10) {
    introOn = 2;
    deckwrap.style.opacity = "";
    deckwrap.style.transform = "";
  }

  /* r16：兜底守护 —— 卡组可见性只取决于「入场是否结束」，绝不允许停在隐藏样式上。
     覆盖场景：① bfcache 恢复（pageshow.persisted）时入场态停在 1 / 样式残留；② 入场 rAF 被挂起（后台标签、极端时序）
     导致 2.5s 后仍未走完；③ introOn=0 但卡片段已在视口内却仍有隐藏样式（从详情页 × 关闭 / FLIP 返回等新文档路径）。
     正常从首屏进入不受影响：introOn=0 且卡片段在视口外时不动作，滚到时照常播放入场。 */
  function forceDeckVisible(skipIntro) {
    if (skipIntro && introOn !== 2) { introOn = 2; introStarted = true; }
    if (deckwrap.style.opacity !== "") deckwrap.style.opacity = "";
    if (deckwrap.style.transform !== "") deckwrap.style.transform = "";
    requestPaint(true);
  }
  window.addEventListener("pageshow", function () {
    var hidden = deckwrap.style.opacity !== "" || deckwrap.style.transform !== "";
    if (introOn === 1) return; /* 入场正在播：不动它（跑不完由下面的守护收尾） */
    if (introOn === 0 && wrap.getBoundingClientRect().top >= window.innerHeight * 0.92) return; /* 还在首屏、卡片在视口外 → 保留正常入场 */
    if (hidden || introOn === 0) forceDeckVisible(true);
  });
  setInterval(function () {
    var hidden = deckwrap.style.opacity !== "" || deckwrap.style.transform !== "";
    if (!hidden) return;
    if (introOn === 1) {
      if (performance.now() - introT0 > 2500) forceDeckVisible(true);
      return;
    }
    if (introOn === 0 && wrap.getBoundingClientRect().top < window.innerHeight * 0.92) forceDeckVisible(true);
  }, 600);

  window.__r6 = {
    getPos: function () { return pos; },
    getActive: function () { return active; },
    setActive: function (i) { posOverride = null; goTo(i, 0.72); },
    setPos: function (p) { posOverride = Math.max(0, Math.min(n - 1, Number(p) || 0)); requestPaint(true); },
    clearPos: function () { posOverride = null; requestPaint(true); },
    /* 同页「/#cards」入口（页脚五大模块等）：有记忆卡就回那张卡，否则回 1/05（保持 r8 行为） */
    goCards: function () { var i = storedIdx(); goTo(i >= 0 ? i : 0, 0.9); },
    goCardsInstant: function () { goToInstant(0); },
    openCard: openCard,
    getCount: function () { return n; },
    getMeta: function (i) { return cardMeta(cards[typeof i === "number" ? i : Math.max(0, active)]); },
    isHover: function (i) { var c = cards[typeof i === "number" ? i : Math.max(0, active)]; return !!(c && c.classList.contains("is-hover")); },
    canHover: function () { return canHover; },
    switchThreshold: SWITCH_T,
    slugs: slugs
  };
})();