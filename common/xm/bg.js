/* ------------------------------------------------------------------
   XINMO 背景（移植自启动器 js/bg.js，适配复刻站）
   全屏 WebGL 圆柱/球面内壁经纬网格 + 星点 + 热点 + 暗角 + 颗粒。
   依赖 glsl-bg.js 暴露的 window.BG_LIB / window.BG_RIPPLES。
   适配点：
     - canvas id 改为 xm-bg-canvas（复刻站原 #gl-canvas 由旧 bundle 占用）；
     - 复刻站用原生滚动 / Lenis，没有 #scroll 虚拟滚动容器，uScroll 恒为 0；
     - 指针涟漪目标排除 3D X 画布 xm-x-canvas。
   移植方式：原始 shader 与渲染循环照搬，仅做上述接线适配。
------------------------------------------------------------------ */
(function () {
  const canvas = document.getElementById("xm-bg-canvas");
  if (!canvas) return;

  let gl = null;
  try {
    gl = canvas.getContext("webgl", {
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: "high-performance"
    });
  } catch (e) {
    gl = null;
  }

  if (!gl) {
    const fb = document.createElement("div");
    fb.className = "bg-fallback";
    fb.style.cssText = "position:fixed;inset:0;background:#07060f;";
    document.body.appendChild(fb);
    canvas.remove();
    return;
  }

  const VERT = `
    attribute vec2 aPos;
    void main(){ gl_Position = vec4(aPos, 0.0, 1.0); }
  `;

  const FRAG = `
    precision highp float;
    uniform vec2  u_res;
    uniform float u_time;
    uniform vec2  u_mouse;

    ${window.BG_LIB}

    void main(){
      vec2 uv = gl_FragCoord.xy / u_res;
      float asp = u_res.x / u_res.y;
      float px = 1.0 / u_res.y;

      vec2 p = (uv - 0.5) * vec2(asp, 1.0);
      p += u_mouse * 0.012;

      vec3 col = bgColor(p, px, u_time);

      /* 柔和外扩（代替 bloom 的一部分） */
      vec3 soft = bgColor(p * 1.06, px * 1.10, u_time);
      col = mix(col, soft, 0.18);

      /* 暗角 */
      float vig = smoothstep(1.42, 0.22, length((p + vec2(0.0, 0.10)) * vec2(0.90, 1.22)));
      col *= 0.46 + 0.66 * vig;

      /* 颗粒 */
      float g1 = bh21(gl_FragCoord.xy + fract(u_time) * 91.7) - 0.5;
      float g2 = bh21(gl_FragCoord.xy * 1.73 + fract(u_time) * 33.1) - 0.5;
      col += g1 * 0.017 + g2 * 0.009;

      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }
  `;

  function compile(type, src) {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      console.warn("shader error", gl.getShaderInfoLog(s));
      document.body.dataset.shaderError = String(gl.getShaderInfoLog(s)).slice(0, 260);
    }
    return s;
  }

  const program = gl.createProgram();
  gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
  gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(program);
  gl.useProgram(program);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);

  const aPos = gl.getAttribLocation(program, "aPos");
  gl.enableVertexAttribArray(aPos);
  gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

  const uRes = gl.getUniformLocation(program, "u_res");
  const uTime = gl.getUniformLocation(program, "u_time");
  const uMouse = gl.getUniformLocation(program, "u_mouse");
  const uRip = gl.getUniformLocation(program, "uRip[0]") || gl.getUniformLocation(program, "uRip");
  const ripBuf = new Float32Array(24);
  /* r9：滚动量（uScroll）接真实滚动位置，滚一屏 = 1 个单位（与启动器一致） */
  const uScroll = gl.getUniformLocation(program, "uScroll");
  let scrollSm = 0;

  const dpr = Math.min(window.devicePixelRatio || 1, 1.4);

  function resize() {
    const w = Math.floor(window.innerWidth * dpr);
    const h = Math.floor(window.innerHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
  }

  const mouse = { x: 0, y: 0, tx: 0, ty: 0 };
  const R = window.BG_RIPPLES;
  window.addEventListener("pointermove", (e) => {
    mouse.tx = (e.clientX / window.innerWidth - 0.5) * 2;
    mouse.ty = (e.clientY / window.innerHeight - 0.5) * 2;
    if (R) {
      if (e.buttons) R.spawnAt(e.clientX, e.clientY, 1.15);
      else R.fromMove(e.clientX, e.clientY, 1.0);
    }
  });
  window.addEventListener("pointerdown", (e) => {
    if (e.target && e.target.closest && e.target.closest("#xm-x-canvas")) return;
    if (R) R.spawnAt(e.clientX, e.clientY, 1.6);
  });

  let visible = true;
  const start = performance.now();
  let lastDraw = 0;
  document.addEventListener("visibilitychange", () => {
    visible = !document.hidden;
  });

  function frame(now) {
    requestAnimationFrame(frame);
    if (!visible) return;
    const dim = document.body.classList.contains("kv-dim");
    if (now - lastDraw < (dim ? 80 : 16)) return;
    lastDraw = now;
    resize();
    mouse.x += (mouse.tx - mouse.x) * 0.04;
    mouse.y += (mouse.ty - mouse.y) * 0.04;
    gl.uniform2f(uRes, canvas.width, canvas.height);
    gl.uniform1f(uTime, (now - start) / 1000);
    gl.uniform2f(uMouse, mouse.x, mouse.y);
    if (R) { R.fill(ripBuf, now / 1000); gl.uniform3fv(uRip, ripBuf); }
    const target = (window.scrollY || window.pageYOffset || 0) / Math.max(window.innerHeight, 1);
    scrollSm += (target - scrollSm) * 0.10;
    gl.uniform1f(uScroll, scrollSm);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  window.addEventListener("resize", resize);
  resize();
  /* r9：片头（is-ready 前）先不跑全屏 shader，等首屏可交互再起帧循环（对齐启动器 R13） */
  (function waitReady() {
    if (document.body && document.body.classList.contains("is-ready")) { requestAnimationFrame(frame); return; }
    setTimeout(waitReady, 120);
  })();
})();
