/* XINMO 7.0 r5 共享行为：声音开关、卡片流指示器、音效挂钩。
   音效全部走 window.XmSE（懒加载 .dat，零预加载，无 BGM）。 */
(function () {
  "use strict";

  /* ---------- 声音开关 ---------- */
  function initToggle() {
    var btn = document.querySelector("[data-sound-toggle]");
    if (!btn || !window.XmSE) return;
    function sync() { btn.setAttribute("data-muted", String(XmSE.isMuted())); }
    sync();
    btn.addEventListener("click", function () {
      XmSE.toggle();
      sync();
      if (!XmSE.isMuted()) XmSE.play("click");
    });
  }

  /* ---------- 开屏音：loader 结束后播一次 ---------- */
  function openCueOnce() {
    var done = false;
    function cue() {
      if (done) return; done = true;
      if (window.XmSE) XmSE.play("open");
    }
    function poll() {
      if (document.body.classList.contains("is-ready")) { cue(); return; }
      setTimeout(poll, 250);
    }
    window.addEventListener("load", function () { setTimeout(poll, 400); });
    setTimeout(cue, 11000); /* 兜底 */
  }

  /* ---------- 首页卡片流 ---------- */
  function initFlow() {
    var flow = document.getElementById("flow");
    if (!flow) return;
    var slides = Array.prototype.slice.call(flow.querySelectorAll(".slide"));
    if (!slides.length) return;

    var pager = document.querySelector(".pager");
    var count = document.querySelector(".pager__count");
    var active = -1;

    if (pager) {
      slides.forEach(function (_, i) {
        var d = document.createElement("button");
        d.className = "pager__dot";
        d.setAttribute("aria-label", "第 " + (i + 1) + " 张");
        d.addEventListener("click", function () { go(i); });
        pager.appendChild(d);
      });
    }
    var dots = pager ? Array.prototype.slice.call(pager.querySelectorAll(".pager__dot")) : [];

    function go(i) {
      i = Math.max(0, Math.min(slides.length - 1, i));
      slides[i].scrollIntoView({ behavior: "smooth", block: "start" });
    }
    function setActive(i) {
      if (i === active) return;
      var first = active === -1;
      active = i;
      dots.forEach(function (d, k) { d.classList.toggle("is-active", k === i); });
      if (count) count.textContent = (i + 1) + " / " + slides.length;
      if (!first && window.XmSE) XmSE.play("page");
    }

    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) setActive(slides.indexOf(en.target));
      });
    }, { root: flow, threshold: 0.6 });
    slides.forEach(function (s) { io.observe(s); });

    /* 键盘翻页 */
    document.addEventListener("keydown", function (e) {
      if (["ArrowDown", "ArrowRight"].indexOf(e.key) >= 0) { e.preventDefault(); go(active + 1); }
      else if (["ArrowUp", "ArrowLeft"].indexOf(e.key) >= 0) { e.preventDefault(); go(active - 1); }
    });

    /* 卡片 hover / click 音效 */
    slides.forEach(function (s) {
      var card = s.querySelector(".card");
      if (card) {
        card.addEventListener("mouseenter", function () { if (window.XmSE) XmSE.play("hover"); });
        card.addEventListener("click", function () { if (window.XmSE) XmSE.play("click"); });
      }
    });
  }

  /* ---------- 详情页链接音效 ---------- */
  function initDetailLinks() {
    document.querySelectorAll(".detail__nav a, .detail__back").forEach(function (a) {
      a.addEventListener("click", function () { if (window.XmSE) XmSE.play("click"); });
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    initToggle();
    initFlow();
    initDetailLinks();
    openCueOnce();
  });
})();
