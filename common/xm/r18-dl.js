/* ============================================================================
   r18-dl.js —— 下载方式选择弹层（GitHub 安装包 ｜ GitHub 便携 ZIP ｜ 国内加速镜像 ｜ 夸克网盘 ｜ 迅雷网盘）· apple-design 质感打磨版
   ----------------------------------------------------------------------------
   相对 r17-dl.js 的唯一行为差异（其余逻辑逐字保持，r17-dl.js 原文件保留不动）：
     §7 空间一致性 / 锚定来源：打开时把面板的 transform-origin 设为「触发它的下载大卡」中心
        相对面板的坐标 —— 弹层从你点的地方长出来（桌面气泡）／自下滑上（手机底部抽屉，见 r18-dl.css），
        关闭沿同一路径回去。
   依据：开源技能 emilkowalski/skills → skills/apple-design（WWDC「Designing Fluid Interfaces」等）。
   ----------------------------------------------------------------------------
   入口：首页首屏「下载 XINMO 启动器」大卡（a.support.xm-dl[data-r17-dl-open]）。
   行为：点击 → 弹出四卡片选择区（GitHub 安装包｜GitHub 便携 ZIP｜夸克网盘｜迅雷网盘）；
         点右上 × / 点遮罩 / 按 Esc 关闭并把焦点还给触发按钮；Tab 焦点锁在弹层内。
   链接：全部来自 window.XM_DL_CONFIG（见 r17-dl-config.js）；url 为空 / 非 http(s) 的卡片渲染成
         「链接待补充 · 稍后开放」的不可点卡片（div.is-todo[aria-disabled]），不会生成假链接。
   兼容：脚本加载失败 / 未启用 JS 时，原 a.xm-dl 的 href（GitHub Release 资产直链）仍可直下（降级不破）。
   对外：window.__r17dl = { open, close, isOpen, config }（给自动化验收用）。
   ============================================================================ */
(function () {
  "use strict";

  var CFG = window.XM_DL_CONFIG;
  if (!CFG || !CFG.channels || !CFG.channels.length) return;

  var html = document.documentElement;

  var ICONS = {
    /* 下载箭头（GitHub 直链） */
    github: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.6v10.8"/><path d="M7.8 10.6 12 14.8l4.2-4.2"/><path d="M4.6 19.4h14.8"/></svg>',
    /* 云朵（夸克网盘） */
    quark: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.3 18.4h9.4a4 4 0 0 0 .7-7.94A5.8 5.8 0 0 0 6.4 9.2a4.7 4.7 0 0 0 .9 9.2Z"/></svg>',
    /* 闪电（迅雷网盘） */
    xunlei: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.4 2.9 5.7 13.4h5.6l-1.4 7.7 8-10.8h-5.5l1-7.4Z"/></svg>',
    /* 便携 ZIP（归档盒） */
    zip: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.8" y="4.6" width="16.4" height="14.8" rx="2.2"/><path d="M3.8 9.4h16.4M10.2 4.6v4.8M13.8 4.6v4.8M10 13h4"/></svg>',
    /* 国内加速镜像（云下载） */
    mirror: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7.2 18.2h9.4a4 4 0 0 0 .8-7.92A5.8 5.8 0 0 0 6.4 8.8a4.7 4.7 0 0 0 .8 9.4Z"/><path d="M12 11.2v5"/><path d="M9.6 13.8 12 16.4l2.4-2.6"/></svg>'
  };
  var ARROW = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8h10M9 4l4 4-4 4"/></svg>';

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function isHttpUrl(u) { return /^https?:\/\/[^\s]+$/i.test(String(u || "").trim()); }

  function cardHtml(ch) {
    var id = esc(ch.id || "");
    var ic = ICONS[ch.icon] || ICONS.github;
    var tag = ch.tag ? '<span class="r17-dl-card__tag">' + esc(ch.tag) + "</span>" : "";
    var top = '<span class="r17-dl-card__top"><span class="r17-dl-card__ico">' + ic + "</span>" + tag + "</span>";
    var mid = '<span class="r17-dl-card__name">' + esc(ch.name) + "</span>" +
              '<span class="r17-dl-card__sub">' + esc(ch.sub || "") + "</span>" +
              '<span class="r17-dl-card__desc">' + esc(ch.desc || "") + "</span>";
    if (ch.links && ch.links.length) {
      var lk = ch.links.filter(function (l) { return l && isHttpUrl(l.url); }).map(function (l) {
        return '<a class="r17-dl-card__link" href="' + esc(String(l.url).trim()) + '" target="_blank" rel="noopener noreferrer">' +
          '<span>' + esc(l.label || "下载") + '</span>' + ARROW + "</a>";
      }).join("");
      return '<div class="r17-dl-card r17-dl-card--' + id + '" data-r17-ch="' + id + '">' +
        top + mid + '<span class="r17-dl-card__links">' + lk + "</span></div>";
    }
    var url = String(ch.url || "").trim();
    if (isHttpUrl(url)) {
      return '<a class="r17-dl-card r17-dl-card--' + id + '" data-r17-ch="' + id + '" href="' + esc(url) + '" target="_blank" rel="noopener noreferrer">' +
        top + mid +
        '<span class="r17-dl-card__cta">' + esc(ch.cta || "前往下载") + ARROW + "</span>" +
      "</a>";
    }
    return '<div class="r17-dl-card r17-dl-card--' + id + ' is-todo" data-r17-ch="' + id + '" aria-disabled="true">' +
      top + mid +
      '<span class="r17-dl-card__cta r17-dl__state"><i aria-hidden="true"></i>' + esc(ch.todo || "链接待补充 · 稍后开放") + "</span>" +
    "</div>";
  }

  /* ---------- 构建弹层（隐藏，等首次打开才显示） ---------- */
  var root = document.createElement("div");
  root.className = "r17-dl";
  root.id = "r17-dl";
  root.hidden = true;
  /* 告诉 r9 的滚轮平滑器：弹层内滚动不要接管（否则面板滚不动、背景反被滚） */
  root.setAttribute("data-r9-noscroll", "");
  root.setAttribute("data-lenis-prevent", "");
  root.innerHTML =
    '<div class="r17-dl__backdrop" data-r17-close aria-hidden="true"></div>' +
    '<div class="r17-dl__panel" role="dialog" aria-modal="true" aria-labelledby="r17-dl-title" tabindex="-1">' +
      '<button type="button" class="r17-dl__x" data-r17-close aria-label="关闭下载方式选择">' +
        '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.4 3.4l9.2 9.2M12.6 3.4l-9.2 9.2"/></svg>' +
      "</button>" +
      '<p class="r17-dl__kicker">' + esc(CFG.kicker || "DOWNLOAD · 选择下载方式") + "</p>" +
      '<h2 class="r17-dl__title" id="r17-dl-title">' + esc(CFG.title || "选择下载方式") + "</h2>" +
      (CFG.meta ? '<p class="r17-dl__meta">' + esc(CFG.meta) + "</p>" : "") +
      '<div class="r17-dl__grid">' + CFG.channels.map(cardHtml).join("") + "</div>" +
      (CFG.note ? '<p class="r17-dl__note">' + esc(CFG.note) + "</p>" : "") +
    "</div>";
  document.body.appendChild(root);

  var openFlag = false, lastFocus = null, hideTimer = 0;
  var panel = root.querySelector(".r17-dl__panel");

  function focusables() {
    var list = root.querySelectorAll('a[href], button, [tabindex]:not([tabindex="-1"])');
    return Array.prototype.filter.call(list, function (el) { return el.offsetParent !== null || el === document.activeElement; });
  }
  function focusFirst() {
    var a = root.querySelector("a.r17-dl-card[href]");
    var el = a || panel;
    try { el.focus({ preventScroll: true }); } catch (e) { try { el.focus(); } catch (e2) {} }
  }

  function open(trigger) {
    if (openFlag) return;
    if (!root.parentNode) document.body.appendChild(root);
    openFlag = true;
    lastFocus = trigger || document.activeElement;
    clearTimeout(hideTimer);
    root.hidden = false;
    /* §7 锚定来源：transform-origin = 触发大卡中心在面板“未变换布局盒”里的坐标。
       用 offsetLeft/offsetTop（布局盒坐标，不受收起态 scale/translate 影响）来算，避免为了量尺寸去改面板样式而打断进场过渡。
       （若 offsetParent 不是弹层根节点，则退回用当前 rect 估算） */
    try {
      var tg = trigger || lastFocus;
      var tr = tg && tg.getBoundingClientRect ? tg.getBoundingClientRect() : null;
      if (tr) {
        var host = root.getBoundingClientRect();
        var L = host.left + panel.offsetLeft, T = host.top + panel.offsetTop;
        var PW = panel.offsetWidth, PH = panel.offsetHeight;
        if (!(PW > 0 && PH > 0)) { var pr = panel.getBoundingClientRect(); L = pr.left; T = pr.top; PW = pr.width; PH = pr.height; }
        var ox = Math.max(0, Math.min(PW, tr.left + tr.width / 2 - L));
        var oy = Math.max(0, Math.min(PH, tr.top + tr.height / 2 - T));
        panel.style.transformOrigin = Math.round(ox) + "px " + Math.round(oy) + "px";
      }
    } catch (e) {}
    html.classList.add("r17-dl-open");
    void root.offsetWidth; /* 强制 reflow，让 is-open 的过渡生效 */
    root.classList.add("is-open");
    focusFirst();
  }

  function close() {
    if (!openFlag) return;
    openFlag = false;
    root.classList.remove("is-open");
    html.classList.remove("r17-dl-open");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(function () { if (!openFlag) root.hidden = true; }, 340);
    if (lastFocus && lastFocus.focus) {
      try { lastFocus.focus({ preventScroll: true }); } catch (e) { try { lastFocus.focus(); } catch (e2) {} }
    }
  }

  /* ---------- 全局点击：打开 / 关闭（本监听器早于 r9 的 initLinks 注册，先跑且 preventDefault 后 r9 会跳过） ---------- */
  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t || !t.closest) return;
    if (openFlag) {
      if (!root.contains(t)) return; /* 弹层外（不应发生，遮罩会接住） */
      if (t.closest("[data-r17-close]")) { e.preventDefault(); close(); return; }
      return; /* 卡片：可用的 <a> 原生新标签打开；占位卡没有任何默认行为 */
    }
    var trig = t.closest("[data-r17-dl-open]");
    if (trig) { e.preventDefault(); open(trig); }
  });

  /* ---------- 键盘：Esc 关闭；Tab 焦点锁在弹层内 ---------- */
  document.addEventListener("keydown", function (e) {
    if (!openFlag) return;
    if (e.key === "Escape" || e.key === "Esc") { e.preventDefault(); close(); return; }
    if (e.key === "Tab") {
      var f = focusables();
      if (!f.length) { e.preventDefault(); panel.focus(); return; }
      var i = f.indexOf(document.activeElement);
      if (e.shiftKey) {
        if (i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
      } else if (i === -1 || i === f.length - 1) {
        e.preventDefault(); f[0].focus();
      }
    }
  }, true);

  /* 弹层开着时把滚轮 / 触摸事件留在弹层内部（r9 的 data-r9-noscroll 已放行；这里再兜一层防 r6 的滚轮回调） */
  root.addEventListener("wheel", function (e) { e.stopPropagation(); }, { passive: true });

  window.__r17dl = {
    version: "r23",
    open: function () { open(document.querySelector("[data-r17-dl-open]")); },
    close: close,
    isOpen: function () { return openFlag; },
    config: CFG
  };
})();