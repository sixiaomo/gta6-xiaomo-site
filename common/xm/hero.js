/* ------------------------------------------------------------------
   Hero — 穹顶网格 + 巨型字标 + 玻璃字母（真实屏幕空间折射）
   流程：背景/字标渲染到离屏纹理 → 铺满 → 玻璃材质按法线折射该纹理
   Three.js，本地构建，无网络依赖。
------------------------------------------------------------------ */
import * as THREE from "./vendor/three.module.js";
import { A_POS, A_NRM, A_IDX, A_SIZE } from "./a-geo.js";
import { BgWall } from "./bgwall.js";

const host = document.querySelector(".hero") || document.getElementById("xm-x-canvas") || document.body;
const canvas = document.getElementById("heroCanvas") || document.getElementById("xm-x-canvas");

/* 玻璃字母：X 用程序生成，A 用官方 GLB 网格 */
const LETTER = "X";

/* ==================================================================
   玻璃字母的空间调参（只改这几个数，不用翻下面的 resize）
   X_Z      字母平面的世界 z。相机固定在 z = 9.5（官方值，不许动），
            所以离镜头距离 = 9.5 - X_Z：
              0.0 → 9.5（官方常规档）  4.0 → 5.5（贴脸档）
   X_TARGET_H 目标占屏高比例（由它反解 scale）
   X_CENTER_X/Y 投影中心在屏幕上的位置（0–1，Y 从顶端算）
   ================================================================== */
const X_Z = 4.0;
/* 相机 z：官方 CameraController 在 kv 段是 10 - 0.5 = 9.5（fov 也是 baseFov - 4）。
   要更强的透视就把相机往前挪（8.0 = 前移 1.5），X 的 scale 会由拟合自动缩回同一占比。
   注意：背景墙 BgWall 有它自己的相机（z=10 固定），不跟这个值走。 */
const CAM_Z = 9.5;
const X_TARGET_H = 0.65;
const X_CENTER_X = 0.5;
const X_CENTER_Y = 0.485;

/* ==================================================================
   鼠标交互（官方口径，见 MainLogo.hover + 官方 topSceneComposite）
   HOVER_ROT_MUL  官方 hoverRotationMultiplier，1.0
                   （内部还有个换算系数，官方 m 是按 lerper 速度标定的，
                    我们用的是 NDC/秒，需放大；改这个数就是改"手感重量"）
   FLUID_ON       全屏流体扰动开关：简化速度场（advect + 衰减 + 高斯注入），
                  只在最后的合成 blit 上对 uv 做 -vel*0.001 的位移
   ================================================================== */
const HOVER_ROT_MUL = 1.0;

/* cubic-bezier(x1,y1,x2,y2) 求值：和 CSS 的缓动逐点对齐，
   卡片用 CSS transition，X 用 JS 插值，两边必须同一条曲线才同拍 */
function bezierEase(p, x1, y1, x2, y2) {
  const cx = 3 * x1;
  const bx = 3 * (x2 - x1) - cx;
  const ax = 1 - cx - bx;
  const cy = 3 * y1;
  const by = 3 * (y2 - y1) - cy;
  const ay = 1 - cy - by;
  const sx = (t) => ((ax * t + bx) * t + cx) * t;
  const sy = (t) => ((ay * t + by) * t + cy) * t;
  const dx = (t) => (3 * ax * t + 2 * bx) * t + cx;
  let t = p;
  for (let i = 0; i < 6; i++) {
    const x = sx(t) - p;
    if (Math.abs(x) < 1e-4) break;
    const d = dx(t);
    if (Math.abs(d) < 1e-5) break;
    t -= x / d;
  }
  return sy(Math.max(0, Math.min(1, t)));
}
const FLUID_ON = true;

/* 官方顶点形变搬到鼠标上（官方 mainLogoVert 里那两句，原本由 uVisionRotate /
   uServiceRotate 的滚动进度驱动；这里换成指针速度驱动的、带惯性的角度）：
     pos.xz *= rotate(a)   a = hoverAngX * 0.12
     pos.yz *= rotate(b)   b = -hoverAngY * 0.08
   角度已含官方距离权重 w = max(0, 1 - |pointer|*1.5)（在冲量里乘掉了），
   所以指针离屏幕中心越远越不明显，出到 2/3 半径外完全不动。 */
const HOVER_DEF_X = 0.12;      /* 官方 0.15 的 xz 项，按用户指定取 0.12 */
const HOVER_DEF_Y = 0.08;      /* 官方 -0.1/-0.2 的 yz 项，按用户指定取 0.08 */
const HOVER_DEF_GAIN = 3.0;    /* 冲量 → 角度的放大（不加这个基本看不见） */
const HOVER_DEF_MAX_A = 0.14;  /* 硬夹：防止拧成麻花 */
const HOVER_DEF_MAX_B = 0.10;
const HOVER_DEF_DECAY = 0.7;   /* 衰减速率（×rdt）：比旋转冲量慢一点，看得见尾巴 */
const HOVER_DEF_TAPER = 0.6;   /* >0 时按 |y| / |x| 给 xz / yz 项加权重：
                                  中心几乎不动、四臂拧得最狠，才读成"拧"而不是"整体又转了一圈" */

/* 光标压在玻璃上时的局部色散放大。官方材质里没有任何指针 uniform，
   真正的边缘彩虹来自"logo 被转侧、侧壁把背后白字折射出来"，所以这一项只是
   给个温和的加成，不是主机制：封顶 1.6 倍，再大就假了。 */
const EDGE_DISP_BOOST = 1.6;   /* slide ×(1 + EDGE_DISP_BOOST*hw)，设为 0 即完全关闭 */
const HOVER_FRES = 0.22;       /* F += hw * HOVER_FRES * 倒角门控 */
/* 玻璃内部那层斑驳花纹的流动速度（uv/秒）。0.015 很慢，肉眼是"在喘气"不是"在跑"。 */
const FLOW_SPEED = 0.015;
/* 指针离 X 中心越远，旋转冲量给一点补偿，保证臂端不会反而更弱 */
const HOVER_DIST_COMP = 0.35;

/* ---------------- 匀速、连续、不抽风（用户："会自己跳一下 / 卡一下 / 画面跟着抖"） ----------------
   注意：works 页那 28°/s 的持续自转是用户要的效果 —— `rotT.y -= rdt*cfg.base*worksRot`
   和 spinHold 一律保持原样，别关。要治的只有"不顺"：
   ① 角度无限累加后精度抖动 → 每帧把 rotT.y / rot.y 一起 wrap 到 (-π, π]，差值不变；
   ② flip() 用 Math.round 吸附会在转过几圈后跳一整圈 → 只叠加 ±π；
   ③ 静止时冲量必须真的为 0（drag.vx / 指针速度都有严格清零阈值）。 */
const YAW_WRAP = true;        /* 每帧 wrap 到 (-π, π]，rot.y 同基准平移，视觉不跳 */
const DRAG_STOP_EPS = 0.0005; /* 惯性速度低于它严格清零，不留无限小的尾巴 */
/* 指针速度门限（NDC/秒）：低于它不喂任何角度，手不动就真的不给 */
const HOVER_SPEED_MIN = 0.0005;
/* 静止时的 roll 轻微呼吸摆（官方没有，自创的）；0 = 去掉，只剩匀速自转 */
const IDLE_SWAY_Z = 0;

/* ---------------- 液态档 LIQUID ----------------
   用户判断：现在的 X 像一整块硬塑料/亚克力，怎么扭都不像"形变"，要"像水一样"。
   这一档只改玻璃自身的观感（法线起伏 / 折射 / 色散 / 粗糙度 / 体吸收 / 倒角），
   一点不碰交互层（权重、冲量、rtX、花纹流动都保持原样）。
   LIQUID = 0 时下面每一项都退回上一版硬质玻璃，用来做 A/B。 */
const LIQUID = 1.0;             /* 总档位：0 = 硬质（现状），1 = 液态 */
const LIQUID_WOBBLE = 0.05;     /* 法线起伏幅度（噪声梯度倍率），大了像果冻 */
const LIQUID_REFRACT = 1.25;    /* refractPower 倍率：0.10 → 0.125（1.6 时白字被拉成浆糊，收） */
const LIQUID_DISP = 1.4;        /* 色散基线倍率（别超 2，否则边缘糊成彩条） */
const LIQUID_ROUGH = 0.06;      /* 粗糙度：0.10 → 0.06，表面更清透 */
const LIQUID_BODY = 0.55;       /* 体吸收混色：0.80 → 0.55，中心不那么"实心" */
const LIQUID_WOB_FREQ = 1.2;    /* 法线起伏的噪声频率（花纹是 9；这里要低得多才像"鼓"不像"砂"） */
const LIQUID_WOB_EPS = 0.030;   /* 梯度差分步长（噪声 uv，0.03 ≈ 2 texel） */
/* 纹理细节（用户："纹理细节和对比要再强一点，现在看不清"）——只在 LIQUID 档内生效 */
const TEX_CONTRAST = 1.2;       /* 噪声域对比：n = (n-0.5)*1.2+0.5（1.5 时纹路抢眼，收一档） */
const LIQUID_TEX_SCALE = 1.12;  /* uNoiseScale 9 → 10.08，纹路别太密 */
const LIQUID_WARP = 0.7;        /* 域扭曲 2.0 → 1.4：扭曲小一点，细节才不被揉糊 */
/* 中心"死白浆糊"（用户：背景白字被折射拉进来过曝成一块不透明涂抹、边缘锯齿） */
const LIQUID_KNEE = 0.58;       /* 折射软限幅拐点：超过它就压缩，白字最多压到 ~0.77 */
const LIQUID_KNEE_K = 3.0;      /* 压缩强度，越大压得越死 */
const LIQUID_SCATTER = 0.12;    /* 8 次采样的散射半径系数（官方 0.3）：小一点 → 白字边缘不再锯齿 */
const LIQUID_BEVEL_SEG = 6;     /* 倒角段数：4 → 6 */
const LIQUID_BEVEL_SIZE = 0.046;/* 倒角宽度：0.040 → 0.046 */
/* 线性插值：LIQUID=0 取硬质值，=1 取液态值 */
const liq = (v0, v1) => v0 + (v1 - v0) * Math.max(0, Math.min(1, LIQUID));

if (host && canvas) {
  /* R13（占用优化）：3D 延后到首屏可交互（body.is-ready）之后再启动。
     片头 6.5s 里先不建 WebGL 上下文、不分配 RT、不跑 Three.js 首帧编译，
     避免与桥启动/首屏解码抢 CPU/GPU；首页先出静态底，随后 boot() 完再 hero-ready 渐入
     （.hero__canvas 自带 1.6s opacity 过渡，不会白屏/闪）。 */
  scheduleBootAfterReady();
}

function scheduleBootAfterReady() {
  const t0 = performance.now();
  let started = false;
  function start() {
    if (started) return;
    started = true;
    try {
      boot();
    } catch (err) {
      console.error("[hero] init failed", err);
      document.body.dataset.heroError = String((err && err.stack) || err).slice(0, 400);
      document.body.classList.add("no-hero3d");
    }
  }
  function poll() {
    if (document.body && document.body.classList.contains("is-ready")) {
      setTimeout(function () {
        if (window.requestIdleCallback) window.requestIdleCallback(start, { timeout: 600 });
        else start();
      }, 60);
      return;
    }
    if (performance.now() - t0 > 30000) { start(); return; } /* 兜底：30s 没等到 is-ready 也要出 3D */
    setTimeout(poll, 120);
  }
  poll();
}

function boot() {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: "high-performance"
  });
  renderer.setClearColor(0x000000, 1);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.NoToneMapping;
  renderer.autoClear = false;

  /* 像素比在 resize() 里按窗口当前 DPR 重算，这里不再锁死一份 */

  /* 离屏纹理：背景 + 字标 */
  const rt = new THREE.WebGLRenderTarget(2, 2, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false
  });

  /* 只有墙、没有字标的一份：玻璃 X 折射它，白字才不会从玻璃里穿过去 */
  const rtWall = new THREE.WebGLRenderTarget(2, 2, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false
  });

  /* 玻璃层：背景+字之后、全屏流体位移之前的那一步。
     官方 topSceneComposite 把 fluid 位移作用在整张 backbuffer（含 logo）上，
     所以玻璃必须先渲进 RT，再和背景一起被 uv -= vel*0.001 拉开；
     直接画到屏幕就会绕过位移（"背景弯、X 不弯"）。
     注意：玻璃材质的 uScene 仍指向 rt.texture（折射源），不能指向自己，否则自采样。
     需要 depthBuffer：ExtrudeGeometry 是实心闭合体，玻璃自身有前后遮挡。 */
  const rtX = new THREE.WebGLRenderTarget(2, 2, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false
  });

  const ortho = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 10);
  const persp = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
  persp.position.set(0, 0, 10);

  /* ---------------- 背景：官方 QuadTree 拼贴墙 + 穹顶网格 ---------------- */
  /* 三层：64×64 float 噪声 RT（每帧重算）→ 三套图案 RT → 弧形面板墙；
     网格与交点在 bgwall.js 里按官方 gridVert/gridFrag/crossFrag 复刻。 */
  const wall = new BgWall({ renderer });
  window.__wall = wall;

  /* 字标层：正交相机单独一层，叠在墙上面 */
  const wordScene = new THREE.Scene();

  /* ---------------- 字标 ---------------- */
  const texLoader = new THREE.TextureLoader();
  const logoMap = texLoader.load(new URL("./assets/logo-xinmo.png", import.meta.url).href);

  logoMap.colorSpace = THREE.SRGBColorSpace;
  logoMap.anisotropy = renderer.capabilities.getMaxAnisotropy();
  logoMap.minFilter = THREE.LinearMipmapLinearFilter;
  logoMap.magFilter = THREE.LinearFilter;

  /* 背景墙上的大字吃水波：片元里按屏幕坐标算同一个 ripDisp，去扭曲贴图 uv。
     两张字标：首页 XINMO，翻到第二屏换成 WELCOME */
  const WORD_Y = 0.02;
  const makeWordMat = (map) =>
    new THREE.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: {
        uMap: { value: map },
        uAlpha: { value: 1 },
        uSweep: { value: 1.2 },
        uRes: { value: new THREE.Vector2(1, 1) },
        uAspect: { value: 1 },
        uTime: { value: 0 }
      },
      vertexShader: `
        varying vec2 vUv;
        void main(){
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        precision highp float;
        uniform sampler2D uMap;
        uniform vec2  uRes;
        uniform float uAspect;
        uniform float uTime;
        uniform float uAlpha;
        uniform float uSweep;
        varying vec2 vUv;
        ${window.BG_LIB}
        void main(){
          /* 官方字标就是一张平面贴图；涟漪（uRip/ripDisp）是自创件，已删 */
          vec4 c = texture2D(uMap, vUv);
          /* 从左到右扫过：扫到的位置才显出来，边缘留一段软过渡 */
          float edge = uSweep * 1.45 - 0.15;
          float swipe = 1.0 - smoothstep(edge - 0.30, edge, vUv.x);
          gl_FragColor = vec4(c.rgb, c.a * uAlpha * swipe);
        }
      `
    });

  const logoMat = makeWordMat(logoMap);

  const welcomeMap = texLoader.load(new URL("./assets/logo-welcome.png", import.meta.url).href);
  welcomeMap.colorSpace = THREE.SRGBColorSpace;
  welcomeMap.anisotropy = renderer.capabilities.getMaxAnisotropy();
  welcomeMap.minFilter = THREE.LinearMipmapLinearFilter;
  welcomeMap.magFilter = THREE.LinearFilter;
  const welcomeMat = makeWordMat(welcomeMap);
  welcomeMat.uniforms.uAlpha.value = 0;

  const wordMats = [logoMat, welcomeMat];

  const logo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), logoMat);
  wordScene.add(logo);

  const logoB = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), welcomeMat);
  wordScene.add(logoB);

  /* 官方背景里没有"幽灵三角"，也不叠扫描线——旧版这两样已按拆解报告删掉 */

  /* ---------------- 铺满 ---------------- */
  /* 墙 → 合成纹理的一次搬运（顺带把字标压在下面，玻璃只折射墙） */
  const blitScene = new THREE.Scene();
  blitScene.add(
    new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: { uTex: { value: rtWall.texture } },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
        fragmentShader: `precision highp float; uniform sampler2D uTex; varying vec2 vUv;
          void main(){ gl_FragColor = vec4(texture2D(uTex, vUv).rgb, 1.0); }`
      })
    )
  );

  const copyScene = new THREE.Scene();
  /* 把"背景+字"搬进 rtX 的 blit（玻璃随后叠在同一张 RT 上，再整体做流体位移） */
  const blitXScene = new THREE.Scene();
  blitXScene.add(
    new THREE.Mesh(
      new THREE.PlaneGeometry(2, 2),
      new THREE.ShaderMaterial({
        depthTest: false,
        depthWrite: false,
        uniforms: { uTex: { value: rt.texture } },
        vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
        fragmentShader: `precision highp float; uniform sampler2D uTex; varying vec2 vUv;
          void main(){ gl_FragColor = vec4(texture2D(uTex, vUv).rgb, 1.0); }`
      })
    )
  );

  const copyMat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { uScene: { value: rtX.texture }, uRes: { value: new THREE.Vector2(1, 1) },
                uVelTex: { value: null }, uFluid: { value: 0 } },
        vertexShader: `
          varying vec2 vUv;
          void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
        `,
        fragmentShader: `
          precision highp float;
          uniform sampler2D uScene;
          uniform vec2 uRes;
          uniform sampler2D uVelTex;   /* 128×128 速度场（RG） */
          uniform float uFluid;        /* 0 = 关，1 = 开 */
          varying vec2 vUv;

          vec3 bright(vec2 uv){
            vec3 c = texture2D(uScene, uv).rgb;
            /* 官方 bloom：threshold 0.9，取 c*max(0,c-0.9) */
            return c * max(c - 0.82, 0.0) * 1.6;
          }

          void main(){
            /* 官方 topSceneComposite：uv -= vel * 0.001，系数原样不动 */
            vec2 suv = vUv;
            if (uFluid > 0.5) suv -= texture2D(uVelTex, vUv).rg * 0.001;

            vec3 c = texture2D(uScene, suv).rgb;

            /* 廉价 bloom：两圈环形采样，近似官方 3 级高斯（σ=10，极宽） */
            vec2 px = 1.0 / uRes;
            vec3 b = vec3(0.0);
            float wsum = 0.0;
            for (int i = 0; i < 8; i++) {
              float a = float(i) * 0.7854;
              vec2 dir = vec2(cos(a), sin(a));
              b += bright(suv + dir * px * 7.0) * 0.45;
              b += bright(suv + dir * px * 19.0) * 0.75;
              b += bright(suv + dir * px * 46.0) * 0.30;
              wsum += 1.5;
            }
            b /= wsum;

            c += b * 0.55;

            /* 官方 topSceneComposite：col *= 1.3 */
            c *= 1.22;

            /* 极轻颗粒，和大背景统一 */
            float g1 = fract(sin(dot(gl_FragCoord.xy + fract(vUv.x), vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
            c += g1 * 0.010;

            gl_FragColor = vec4(max(c, 0.0), 1.0);
          }
        `
  });
  copyScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), copyMat));

  /* ---------------- 全屏流体扰动（简化速度场） ----------------
     官方是完整 NS（advect / vorticity / divergence / pressure / gradientSubtract），
     这里只保留"看起来一样"的部分：一张 128×128 的 RG 速度场 ping-pong，
     每帧 advect 自身 → ×0.98 衰减 → 在指针处按指针速度打一个半径 0.12 的高斯 splat。
     合成阶段只做 uv -= vel * 0.001（官方系数），所以只影响背景 + 字标那一层 blit。 */
  const FLUID_N = 128;
  /* 自己判浮点 RT（canFloatRT 在下面才声明，这里不能提前用，会 TDZ 报错） */
  const fluidType =
    renderer.extensions.has("EXT_color_buffer_float") ||
    renderer.extensions.has("WEBGL_color_buffer_float")
      ? THREE.FloatType
      : THREE.UnsignedByteType;
  const fluidRT = [
    new THREE.WebGLRenderTarget(FLUID_N, FLUID_N, {
      type: fluidType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: false, stencilBuffer: false, generateMipmaps: false
    }),
    new THREE.WebGLRenderTarget(FLUID_N, FLUID_N, {
      type: fluidType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter,
      depthBuffer: false, stencilBuffer: false, generateMipmaps: false
    })
  ];
  fluidRT.forEach((r) => {
    r.texture.wrapS = THREE.ClampToEdgeWrapping;
    r.texture.wrapT = THREE.ClampToEdgeWrapping;
  });
  let fluidPing = 0;
  const fluidScene = new THREE.Scene();
  const fluidMat = new THREE.ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      uPrev: { value: null },
      uAspect: { value: 1 },
      uMouse: { value: new THREE.Vector2(0.5, 0.5) },
      uVel: { value: new THREE.Vector2(0, 0) },  /* uv/帧 */
      uSplatOn: { value: 0 },
      uSplatR: { value: 0.12 },
      uGain: { value: 260.0 }                    /* uv/帧 → 速度场单位（后面 ×0.001 才是像素位移） */
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: `
      precision highp float;
      uniform sampler2D uPrev;
      uniform float uAspect;
      uniform vec2  uMouse;
      uniform vec2  uVel;
      uniform float uSplatOn;
      uniform float uSplatR;
      uniform float uGain;
      varying vec2 vUv;
      void main(){
        /* 半拉格朗日 advect：沿自身速度回溯一步 */
        vec2 vel = texture2D(uPrev, vUv).rg;
        vec2 back = clamp(vUv - vel * 0.0015, vec2(0.0), vec2(1.0));
        vec2 v = texture2D(uPrev, back).rg * 0.98;   /* 衰减 */
        /* 指针处高斯 splat（按指针速度） */
        vec2 d = vUv - uMouse;
        d.x *= uAspect;
        float g = exp(-dot(d, d) / (2.0 * uSplatR * uSplatR));
        v += uVel * g * uGain * uSplatOn;
        gl_FragColor = vec4(v, 0.0, 1.0);
      }
    `
  });
  fluidScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), fluidMat));
  copyMat.uniforms.uVelTex.value = fluidRT[0].texture;
  copyMat.uniforms.uFluid.value = FLUID_ON ? 1 : 0;
  const fluidPrev = { x: 0.5, y: 0.5 };

  /* ---------------- 玻璃字母 ---------------- */
  const aScene = new THREE.Scene();

  let aGeo, aSize;
  if (LETTER === "A") {
    aGeo = new THREE.BufferGeometry();
    aGeo.setAttribute("position", new THREE.BufferAttribute(A_POS, 3));
    aGeo.setAttribute("normal", new THREE.BufferAttribute(A_NRM, 3));
    aGeo.setIndex(new THREE.BufferAttribute(A_IDX, 1));
    aSize = A_SIZE;
  } else {
    aGeo = buildXGeometry();
    aGeo.computeBoundingBox();
    const bb = aGeo.boundingBox;
    aSize = { w: bb.max.x - bb.min.x, h: bb.max.y - bb.min.y, d: bb.max.z - bb.min.z };
  }

  /* 液态档的实际取值：LIQUID=0 时逐项等于官方原值（0.10 / 1.0 / 0 / 0.80） */
  const LQ_REFRACT = liq(0.10, 0.10 * LIQUID_REFRACT);
  const LQ_DISP    = liq(1.00, LIQUID_DISP);
  const LQ_WOBBLE  = liq(0.00, LIQUID_WOBBLE);
  const LQ_BODY    = liq(0.80, LIQUID_BODY);
  const LQ_ROUGH   = liq(0.10, LIQUID_ROUGH);
  /* 法线起伏的噪声漂移与花纹流动同源（两轴不同速），避免两套时间打架 */
  const LQ_DRIFT_X = FLOW_SPEED;
  const LQ_DRIFT_Y = FLOW_SPEED * 0.63;

  const aMat = new THREE.ShaderMaterial({
    /* 整块玻璃要能在非首屏淡出（uGhost→0），所以走透明通道。
       uGhost=1 时 alpha=1，混合结果与原来逐像素一致。 */
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide,
    uniforms: {
      uTime: { value: 0 },
      uRes: { value: new THREE.Vector2(1, 1) },
      /* 官方 uTrnsTex 口径：折射整张合成（墙 + 字标），白字才会在玻璃里被拉弯 */
      uScene: { value: rt.texture },

      /* 官方 mainLogoFrag：环境立方体贴图 + 噪声粗糙度 */
      uEnvMap: { value: null },
      uNoise: { value: null },
      uRoughness: { value: LQ_ROUGH },
      /* 纹理更密：LIQUID=0 是官方 9.0 */
      uNoiseScale: { value: 9.0 * liq(1.0, LIQUID_TEX_SCALE) },
      /* 纹理对比 x / 受光门控开关 y（LIQUID=0 时 = 1.0 / 0.0，逐字退成官方） */
      uTex: { value: new THREE.Vector2(liq(1.0, TEX_CONTRAST), liq(0.0, 1.0)) },
      /* x = 折射软限幅 + 中心压白（液态档 1） y = 纹理显影强度（液态档 1） */
      uLiq2: { value: new THREE.Vector2(liq(0.0, 1.0), liq(0.0, 1.0)) },
      /* 软限幅拐点 / 压缩强度 / 散射半径系数：LIQUID=0 时 z=0.3 才是官方原值 */
      uLiq3: { value: new THREE.Vector3(liq(4.0, LIQUID_KNEE), liq(1.0, LIQUID_KNEE_K), liq(0.3, LIQUID_SCATTER)) },

      /* 液态档四项（由顶部 LIQUID_* 常量播种，运行时可用 __hero.liquid() 改，方便 A/B）：
         x = refractPower 实际值  y = 色散基线倍率  z = 体吸收混色系数  w = 法线起伏幅度 */
      uLiq: { value: new THREE.Vector4(LQ_REFRACT, LQ_DISP, LQ_BODY, LQ_WOBBLE) },
      /* 法线起伏那次噪声采样的频率 / 差分步长（步长在噪声 uv 上，0.03 ≈ 2 texel） */
      uWob: { value: new THREE.Vector2(LIQUID_WOB_FREQ, LIQUID_WOB_EPS) },

      /* 官方 mainLogoVert 的顶点形变（xz / yz 两组 rotate），由鼠标冲量驱动。
         x = a（xz 项），y = b（yz 项），弧度，已含距离权重并夹好 */
      uHoverAng: { value: new THREE.Vector2(0, 0) },
      uDefTaper: { value: HOVER_DEF_TAPER },

      /* 指针在 X 局部平面上的落点 + 权重（xy = 局部坐标，z = 权重 0..1）：
         用来在光标附近把色散和菲涅尔爆一档 */
      uHover: { value: new THREE.Vector3(0, 0, 0) },
      /* 1 = 正常（首屏）；0 = 整块玻璃透明，只剩背后的墙和字标 */
      uGhost: { value: 1 }
    },
    vertexShader: `
      uniform vec2 uHoverAng;
      uniform float uDefTaper;

      varying vec3 vNv;
      varying vec3 vVp;
      varying vec3 vPos;
      varying vec2 vUv;

      /* 官方 mainLogoVert 同款：mat2 rotate(float) */
      mat2 rotate(float a){
        float c = cos(a);
        float s = sin(a);
        return mat2(c, -s, s, c);
      }

      void main(){
        /* ---- 官方顶点形变（原版由 uVisionRotate / uServiceRotate 驱动，
                这里由指针速度冲量驱动；tauper 为 0 时就是官方原句） ---- */
        float ax = uHoverAng.x;
        float by = uHoverAng.y;

        vec3 pos = position;
        vec3 nml = normal;

        /* 腰线权重：中心几乎不动、四条臂端拧得最狠（uDefTaper=0 时退化成整体 rotate） */
        float tz = mix(1.0, 0.15 + 0.85 * smoothstep(0.0, 1.05, abs(position.y)), uDefTaper);
        float tz2 = mix(1.0, 0.15 + 0.85 * smoothstep(0.0, 1.05, abs(position.x)), uDefTaper);

        pos.xz *= rotate(ax * tz);
        pos.yz *= rotate(by * tz2);
        /* 法线做同一组旋转：光照 / 折射 / 菲涅尔 / 色散全部跟着走，
           否则只转顶点会让玻璃看起来像一层塑料膜 */
        nml.xz *= rotate(ax * tz);
        nml.yz *= rotate(by * tz2);

        vec4 mv = modelViewMatrix * vec4(pos, 1.0);
        vVp = -mv.xyz;
        vNv = normalize(normalMatrix * nml);
        vPos = pos;
        vUv = uv;
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: `
      precision highp float;
      uniform float uTime;
      uniform vec2  uRes;
      uniform sampler2D uScene;

      /* 官方 mainLogoFrag 的两件套 */
      uniform samplerCube uEnvMap;
      uniform sampler2D   uNoise;
      uniform float uRoughness;
      uniform float uNoiseScale;
      uniform vec3  uHover;
      uniform vec4  uLiq;   /* x=refractPower y=色散倍率 z=体吸收 w=法线起伏 */
      uniform vec2  uWob;   /* x=起伏噪声频率 y=梯度差分步长 */
      uniform vec2  uTex;   /* x=噪声对比 y=纹理受光门控（0 关闭） */
      uniform vec2  uLiq2;  /* x=折射软限幅+中心压白 y=纹理显影强度（都 0 时等同官方） */
      uniform vec3  uLiq3;  /* x=软限幅拐点 y=压缩强度 z=散射半径系数（0.3 是官方） */
      /* 整块玻璃的不透明度：1 = 首屏原样，0 = 完全让位给背后的墙和字标。
         非首屏（作品卡页）用它把 X 淡掉，否则四臂端头会从卡片上下探出来，
         被背景打成一块"蓝色圆角重影"。 */
      uniform float uGhost;

      varying vec3 vNv;
      varying vec3 vVp;
      varying vec3 vPos;
      varying vec2 vUv;

      ${window.BG_LIB}

      /* ---- 下面三个函数是官方 mainLogoFrag 原文（random / ggx / fresnel） ---- */
      float random(vec2 p){
        return fract(sin(dot(p.xy, vec2(12.9898, 78.233))) * 43758.5453);
      }

      float ggx(float dNH, float roughness){
        float a2 = roughness * roughness;
        a2 = a2 * a2;
        float dNH2 = dNH * dNH;
        if (dNH2 <= 0.0) return 0.0;
        return a2 / (3.14159265359 * pow(dNH2 * (a2 - 1.0) + 1.0, 2.0));
      }

      /* 官方 fresnel：f0 = 0.1，pow(1-d, 5) */
      float fresnel(float d){
        float f0 = 0.1;
        return f0 + (1.0 - f0) * pow(1.0 - d, 5.0);
      }

      /* 液态档专用：解析值噪声（不在 64×64 噪声 RT 上再放大采样）。
         那张 RT 一个 texel 在屏幕上就是十几像素，按 3.4 倍频率去采只会得到
         规则格纹（摩尔纹），永远出不来"细"。这里现算，频率想多细就多细，
         且两次采样都是连续的，没有 texel 台阶。 */
      float hash21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float vnoise(vec2 p){
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x),
                   mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
      }

      /* 官方直接 texture2D(uTrnsTex, uv)；这里只多一层 clamp 防越界取样 */
      vec3 sceneAt(vec2 uv){
        return texture2D(uScene, clamp(uv, vec2(0.001), vec2(0.999))).rgb;
      }

      void main(){
        /* 官方法线原样用（自创的 uDent 鼓包 / 环形波纹已整段删除） */
        vec3 normal = normalize(vNv);

        /* ---- 液态档：低频法线起伏 ----
           "软"的来源是法线而不是位移：正面法线原本是常数量，一有起伏，
           折射 / GGX / 环境反射就跟着一起"游"，才读成水。
           这里用三段不可公约的正弦解析梯度，不再去 64×64 噪声 RT 上做差分：
           那张图按 vUv*1.2 采，一个 texel 在屏幕上十几像素，双线性放大后
           梯度是一格一格的分段常数 → 高光变成"鱼鳞/锤纹"刻面（实测很难看）。
           解析梯度的法线在任何尺度都是 C∞ 连续的，只留水波，不留刻面。
           LIQUID=0 时 uLiq.w=0，这一句对法线完全没有影响。 */
        vec2 wp = vUv * uWob.x;
        float wt = uTime * 0.18;
        float p1 = wp.x * 2.3 + wp.y * 1.1 + wt;
        float p2 = wp.x * -1.7 + wp.y * 2.9 - wt * 1.3;
        float p3 = (wp.x + wp.y) * 4.1 + wt * 0.7;
        float wgx = 2.3 * cos(p1) - 1.7 * cos(p2) + 4.1 * cos(p3);
        float wgy = 1.1 * cos(p1) + 2.9 * cos(p2) + 4.1 * cos(p3);
        normal = normalize(normal + vec3(wgx, wgy, 0.0) * uLiq.w * uWob.y);

        /* ================= 以下逐行照官方 mainLogoFrag ================= */
        vec3 c = vec3(0.0);
        vec2 trnsUv = gl_FragCoord.xy / uRes; /* 官方 uTrnsWinRes */

        /* 64×64 float 噪声：先采一次，再用它的 xy 偏移 UV 采第二次（域扭曲，液态档 2.0→1.4）
           两轴不同速漂移，花纹缓慢流动又看不出规律性平移 */
        vec2 nUv = vUv * uNoiseScale + vec2(uTime * ${FLOW_SPEED.toFixed(4)}, uTime * ${(FLOW_SPEED * 0.63).toFixed(4)});
        vec4 noise = texture2D(uNoise, nUv);
        vec4 noise2 = texture2D(uNoise, vUv * 1.0 + (noise.xy - 0.5) * ${(2.0 * liq(1.0, LIQUID_WARP)).toFixed(3)}
                        + vec2(uTime * ${(FLOW_SPEED * 0.71).toFixed(4)}, -uTime * ${(FLOW_SPEED * 0.47).toFixed(4)}));
        /* ---- 液态档：纹理细节（用户："X 的纹理细节和对比要再强一点，现在看不清"）----
           ① 噪声域对比拉高（均值不动，只拉开明暗）：n = (n-0.5)*TEX_CONTRAST+0.5
           ② uNoiseScale 9 → 11.25（纹路更密、有层次），在 uniforms 里按档位给
           ③ 域扭曲 2.0 → 1.4，别把细节揉糊
           ④ 纹理只留在"正脸受光处"：|nz| 小（倒角/侧壁）和 F 大的边缘一律压掉，
              暗部不给，否则整块发脏
           LIQUID=0 时 uTex = (1.0, 0.0)：texN 就是 noise2.y、gate 恒 1，与官方逐字一致 */
        float texN = (noise.x - 0.5) * uTex.x + 0.5;
        /* 第二层（细）纹理：解析值噪声，两倍频叠加。
           vUv 在这块几何上只有 ~0.35 个单位，所以频率要乘得很大才落到 ~8px：
           uNoiseScale(≈10) × 19 ≈ 200。第一倍频 ~8px 给"丝状走向"，
           第二倍频 ~3px 给颗粒，合起来像磨过的玻璃而不是贴纸暗斑。 */
        vec2 ftUv = vUv * uNoiseScale * 19.0 + vec2(uTime * ${(FLOW_SPEED * 3.0).toFixed(4)}, uTime * ${(-FLOW_SPEED * 2.0).toFixed(4)});
        float texF = ((vnoise(ftUv) * 0.65 + vnoise(ftUv * 2.7 + 11.3) * 0.35) - 0.5) * uTex.x + 0.5;
        /* 采样抖动用的粗糙度（官方原式）：吃的是 noise2.y —— 它按 vUv*1.0 采，
           一个 texel 摊到屏幕上十几像素，只能当"大块粗糙度"，绝不能拿来推细节；
           推了就是一块块菱形台阶（"鱼鳞纹"）。 */
        float rough0 = smoothstep(0.3, 0.8, noise2.y) * uRoughness;

        /* 液态档：折射加力 —— 官方 0.1，LIQUID=1 时 uLiq.x = 0.16（玻璃里的白字被拉得更弯） */
        float refractPower = uLiq.x;

        vec2 refractNormal = normal.xy * (1.0 - normal.z * 0.7);
        vec3 viewDir = normalize(vVp);
        /* 指针局部增强：光标压在玻璃（尤其臂端倒角）上时，色散与菲涅尔爆一档 */
        float hd = length(vPos.xy - uHover.xy);
        float hw = exp(-hd * hd * 5.0) * uHover.z;
        /* 菲涅尔提前算：后面吸收、GGX、env 都要用（中心 F≈0.1，掠射 F→1） */
        float F = fresnel(dot(viewDir, normal));
        /* 只在"侧壁/倒角"（|nz| 小）上加亮，正脸不糊 */
        F = min(1.0, F + hw * ${HOVER_FRES.toFixed(2)} * smoothstep(0.0, 0.6, 1.0 - abs(normal.z)));
        /* 纹理受光门控（uTex.y=0 时恒 1）：正脸 1 → 倒角 0，F 越大再压一档 */
        float texGate = mix(1.0, smoothstep(0.40, 0.90, abs(normal.z)) * (1.0 - 0.75 * F), uTex.y);
        float roughness = rough0 * texGate;
        vec3 refractCol = vec3(0.0);
        for (int i = 0; i < 8; i++) {
          /* 官方：每像素抖动 + 粗糙度把采样点推散；色散 ×1 / ×2 / ×4
             光标附近把 slide 放大到 4.2 倍 → 彩虹带 */
          float slide = (0.005 + random(trnsUv + float(i) * 0.2) * 0.007) * uLiq.y * (1.0 + ${EDGE_DISP_BOOST.toFixed(2)} * hw);
          vec2 roughnessDir = vec2(random(trnsUv + float(i) * 0.1) - 0.5,
                                 random(trnsUv + float(i) * 0.2) - 0.5) * roughness * uLiq3.z;
          vec2 uvR = roughnessDir + trnsUv - refractNormal * (refractPower + slide * 1.0);
          vec2 uvG = roughnessDir + trnsUv - refractNormal * (refractPower + slide * 2.0);
          vec2 uvB = roughnessDir + trnsUv - refractNormal * (refractPower + slide * 4.0);
          vec3 bg = vec3(sceneAt(uvR).x, sceneAt(uvG).y, sceneAt(uvB).z);
          refractCol += bg * 0.9;
        }
        refractCol /= 8.0;

        /* ---- 液态档：折射软限幅 + 中心压白 ----
           背景那行白字（XINMO）被折射拉进正中心时会被打到 1.0 以上，
           再叠合成层的 ×1.2 与 bloom 就成了一块不透明的"死白浆糊"、边缘还是硬边。
           做法不是"平台限幅"（那会把白字压成一块平的 0.9 圆盘，更像贴纸），
           而是按亮度自适应压成半透明：亮处最多留在 0.58 倍，渐变全部保留，
           字还看得见、玻璃的纹理也压在上面。
           ② 中心压白：|nz| 大的平整正脸（F 小、官方最"清澈"的地方）再压一档。
           uLiq2.x = 0 时两条都不生效，等同官方。 */
        float flat_ = smoothstep(0.55, 0.98, abs(normal.z));
        {
          float l = dot(refractCol, vec3(0.299, 0.587, 0.114));
          float kLum = smoothstep(0.40, 0.92, l) * uLiq2.x;
          refractCol = mix(refractCol, refractCol * 0.58, kLum);
          refractCol *= 1.0 - uLiq2.x * 0.16 * flat_;
        }

        /* 玻璃体吸收：正对镜头（F 小）吃得多、掠射（F→1）几乎不吃。
           补一点厚度/存在感——否则整块玻璃跟没画一样，显得薄、显得远。 */
        float bodyDepth = 1.0 - smoothstep(0.0, 0.85, F);
        refractCol *= mix(vec3(1.0), vec3(0.64, 0.67, 0.74), bodyDepth * uLiq.z);

        c += refractCol;

        /* GGX 高光 + 菲涅尔边缘 + 环境反射（官方顺序） */
        vec3 L = normalize(vec3(-1.0, 0.8, -1.0));
        vec3 H = normalize(viewDir + L);
        float dNH = dot(normal, H);
        /* 高光粗糙度：官方是 0.003 + roughness*0.4，而 roughness 来自按 vUv*1.0 采的
           64×64 噪声（一个 texel 在屏幕上十几像素），高光因此被切成一格一格的
           "鱼鳞刻面"。官方之所以看不出来，是因为白字被 1.0 顶死、刻面全饱和了；
           我们把白字压成半透明之后刻面就全露出来了。
           液态档改用常数粗糙度：高光是一层连续的光，刻面消失。
           uLiq2.x = 0（官方/LIQUID=0）时仍走官方原式。 */
        float specR = mix(0.003 + roughness * 0.4, 0.003 + uRoughness * 0.12, uLiq2.x);
        c += ggx(dNH, specR);
        c += mix(c, textureCube(uEnvMap, reflect(viewDir, normal)).rgb, F * 0.9) * (1.0 - F);
        c *= 1.2;

        /* ---- 液态档：纹理显影（用户："X 的纹理细节和对比要再强一点"）----
           必须放在 c*=1.2 之后：乘在前面的调制会被这一步和 bloom 一起顶回纯白，
           白字/高光区就完全看不见纹理（那正是"糊成一片灰"的原因之一）。
           只落在"表面受光处"：|nz| 门控（倒角、侧壁不给），边缘 F 大的地方也不给，
           否则整块发脏。uLiq2.y = 0 时整段是恒等变换，等同官方。 */
        {
          float g = uTex.y > 0.5 ? smoothstep(0.35, 0.88, abs(normal.z)) : 1.0;
          float t = (texN - 0.5) * 0.03 + (texF - 0.5) * 0.09;
          c *= 1.0 + t * uLiq2.y * 2.0 * g;
        }
        gl_FragColor = vec4(c, uGhost);
      }
    `
  });

  /* 官方 mainLogoFrag 的环境立方体贴图：assets/envmap 六面 */
  const envCube = new THREE.CubeTextureLoader().setPath(new URL("./assets/envmap/", import.meta.url).href).load([
    "px.png", "nx.png", "py.png", "ny.png", "pz.png", "nz.png"
  ]);
  envCube.colorSpace = THREE.SRGBColorSpace;
  aMat.uniforms.uEnvMap.value = envCube;

  /* 官方 resources: noise = ProceduralTexture(64×64, FloatType RT, noiseFrag$1)
     —— 每帧重算的 3D simplex 噪声，glass 的 roughness 全靠它（原文照抄） */
  const NOISE_FRAG = `
    precision highp float;
    uniform float uScreenAspectRatio;
    uniform float uTime;
    varying vec2 vUv;
    vec3 mod289(vec3 x){return x-floor(x*(1.0/289.0))*289.0;}
    vec4 mod289(vec4 x){return x-floor(x*(1.0/289.0))*289.0;}
    vec4 permute(vec4 x){return mod289(((x*34.0)+1.0)*x);}
    vec4 taylorInvSqrt(vec4 r){return 1.79284291400159-0.85373472095314*r;}
    float noise3D(vec3 v){
      const vec2 C=vec2(1.0/6.0,1.0/3.0);
      const vec4 D=vec4(0.0,0.5,1.0,2.0);
      vec3 i=floor(v+dot(v,C.yyy));
      vec3 x0=v-i+dot(i,C.xxx);
      vec3 g=step(x0.yzx,x0.xyz);
      vec3 l=1.0-g;
      vec3 i1=min(g.xyz,l.zxy);
      vec3 i2=max(g.xyz,l.zxy);
      vec3 x1=x0-i1+C.xxx;
      vec3 x2=x0-i2+C.yyy;
      vec3 x3=x0-D.yyy;
      i=mod289(i);
      vec4 p=permute(permute(permute(i.z+vec4(0.0,i1.z,i2.z,1.0))+i.y+vec4(0.0,i1.y,i2.y,1.0))+i.x+vec4(0.0,i1.x,i2.x,1.0));
      float n_=0.142857142857;
      vec3 ns=n_*D.wyz-D.xzx;
      vec4 j=p-49.0*floor(p*ns.z*ns.z);
      vec4 x_=floor(j*ns.z);
      vec4 y_=floor(j-7.0*x_);
      vec4 x=x_*ns.x+ns.yyyy;
      vec4 y=y_*ns.x+ns.yyyy;
      vec4 h=1.0-abs(x)-abs(y);
      vec4 b0=vec4(x.xy,y.xy);
      vec4 b1=vec4(x.zw,y.zw);
      vec4 s0=floor(b0)*2.0+1.0;
      vec4 s1=floor(b1)*2.0+1.0;
      vec4 sh=-step(h,vec4(0.0));
      vec4 a0=b0.xzyw+s0.xzyw*sh.xxyy;
      vec4 a1=b1.xzyw+s1.xzyw*sh.zzww;
      vec3 p0=vec3(a0.xy,h.x);
      vec3 p1=vec3(a0.zw,h.y);
      vec3 p2=vec3(a1.xy,h.z);
      vec3 p3=vec3(a1.zw,h.w);
      vec4 norm=taylorInvSqrt(vec4(dot(p0,p0),dot(p1,p1),dot(p2,p2),dot(p3,p3)));
      p0*=norm.x;p1*=norm.y;p2*=norm.z;p3*=norm.w;
      vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);
      m=m*m;
      return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
    }
    void main(void){
      float tn=uTime*0.1;
      float t=uTime*0.1;
      vec2 aspUv=vUv*vec2(uScreenAspectRatio,1.0)-0.5;
      vec2 nuv=aspUv*0.5;
      float n1=noise3D(vec3(nuv+1234.0,tn+0.0));
      float n2=noise3D(vec3(nuv+5678.0,tn+10.0));
      vec2 uv=aspUv*0.6+vec2(n1,n2)*0.7;
      vec4 col=vec4(0.0);
      col.x+=noise3D(vec3(uv+1.0,t+0.0));
      col.y+=noise3D(vec3(uv+2.0,t+1.0));
      col.z+=noise3D(vec3(uv+3.0,t+2.0));
      col.w+=noise3D(vec3(aspUv+noise3D(vec3(nuv+1234.0,t*0.)),t*0.05+3.0));
      col=col*0.5+0.5;
      gl_FragColor=col;
    }
  `;

  /* float RT 需要 EXT_color_buffer_float；没有就退回 8bit（roughness 只需要 0..1） */
  const canFloatRT =
    renderer.extensions.has("EXT_color_buffer_float") ||
    renderer.extensions.has("EXT_color_buffer_half_float");

  const noiseRT = new THREE.WebGLRenderTarget(64, 64, {
    type: canFloatRT ? THREE.FloatType : THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: false,
    stencilBuffer: false,
    generateMipmaps: false
  });
  noiseRT.texture.wrapS = THREE.RepeatWrapping;
  noiseRT.texture.wrapT = THREE.RepeatWrapping;

  const noiseScene = new THREE.Scene();
  const noiseMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uScreenAspectRatio: { value: 1 }
    },
    vertexShader: `
      varying vec2 vUv;
      void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
    `,
    fragmentShader: NOISE_FRAG,
    depthTest: false,
    depthWrite: false
  });
  noiseScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), noiseMat));

  aMat.uniforms.uNoise.value = noiseRT.texture;

  const aMesh = new THREE.Mesh(aGeo, aMat);
  aScene.add(aMesh);

  /* 描边壳：同一份几何沿法线外扩一点点（≈0.7px），纯白不受光，
     只留背面 → 玻璃轮廓外露出 1px 级亮边（官方是共面 + 毫米级微凸） */
  const makeShellGeo = (g) => {
    const sg = g.clone();
    const sp = sg.attributes.position;
    const sn = sg.attributes.normal;
    const off = 0.0060;
    for (let i = 0; i < sp.count; i++) {
      sp.setXYZ(
        i,
        sp.getX(i) + sn.getX(i) * off,
        sp.getY(i) + sn.getY(i) * off,
        sp.getZ(i) + sn.getZ(i) * off
      );
    }
    sp.needsUpdate = true;
    sg.computeBoundingSphere();
    return sg;
  };
  const shellGeo = makeShellGeo(aGeo);
  const shellMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    side: THREE.BackSide,
    transparent: true,
    opacity: 0.75,
    depthWrite: false,
    depthTest: true,
    toneMapped: false
  });
  /* 描边壳必须跟玻璃做同一组顶点形变，否则一拧亮边就从玻璃上滑开 */
  shellMat.onBeforeCompile = (sh) => {
    sh.uniforms.uHoverAng = aMat.uniforms.uHoverAng;
    sh.uniforms.uDefTaper = aMat.uniforms.uDefTaper;
    sh.vertexShader =
      `uniform vec2 uHoverAng;
       uniform float uDefTaper;
       mat2 rotate(float a){ float c = cos(a); float s = sin(a); return mat2(c, -s, s, c); }
      ` + sh.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
         float _tz  = mix(1.0, 0.15 + 0.85 * smoothstep(0.0, 1.05, abs(position.y)), uDefTaper);
         float _tz2 = mix(1.0, 0.15 + 0.85 * smoothstep(0.0, 1.05, abs(position.x)), uDefTaper);
         transformed.xz *= rotate(uHoverAng.x * _tz);
         transformed.yz *= rotate(uHoverAng.y * _tz2);`
      );
  };
  const aShell = new THREE.Mesh(shellGeo, shellMat);
  /* 玻璃走透明通道后两者会落在同一个排序队列里，这里把壳显式排到玻璃之后，
     保证白色描边仍然画在玻璃上面（原来是靠"不透明先画、透明后画"达成的） */
  aShell.renderOrder = 1;
  aMesh.renderOrder = 1;
  aShell.frustumCulled = false;
  aMesh.add(aShell);

  const baseRot = new THREE.Euler(-0.02, -0.10, 0.045);
  aMesh.rotation.copy(baseRot);

  /* ---------------- 指针 / 拖拽旋转 ---------------- */
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
  const rotT = { x: baseRot.x, y: baseRot.y, z: baseRot.z, prevY: baseRot.y };
  const rot = { x: baseRot.x, y: baseRot.y, z: baseRot.z };
  const drag = { on: false, lx: 0, ly: 0, vx: 0, vy: 0 };

  /* ---------------- 官方 hover 冲量（用速度，不用位置） ----------------
     官方：o = (x/innerWidth*2-1, -(y/innerHeight*2-1))，按指针速度 c/u 给欧拉冲量，
     权重 m = 0.01 * max(0, 1 - |o|*1.5) * hoverRotationMultiplier（超出 2/3 半径归零）。
     速度 = 本帧 o 与上帧 o 的差 / dt；冲到 hoverEuler 上，再每帧衰减 + 回正。 */
  const hoverEuler = { x: 0, y: 0 };
  /* 顶点形变的角度累积（同一套速度冲量 + 指数衰减，只是单位是"形变角"） */
  const hoverAng = { x: 0, y: 0 };
  /* 真正推给 GPU 的两个角度（弧度，已夹取），state() 读它 */
  const hoverDef = { a: 0, b: 0 };
  let defOverride = null;
  const hoverPrev = { x: 0, y: 0, init: false };
  /* 官方 hover() 是"每个指针事件"累加一次冲量（实测约 120Hz）。
     我们是每帧算一次，所以按 120Hz 折算，手感和官方同量级。 */
  const HOVER_EVENT_HZ = 120;

  /* ---------------- 指针到 logo 的距离（替代"到屏幕中心"的距离） ----------------
     旧口径 w = max(0, 1 - |p|*1.5) 里 |p| 是到屏幕中心的距离：X 的臂端在
     屏幕中偏外，指针一滑到臂端 w 就归零，边缘完全没反应（官网不会）。
     改成：射线打到 X 所在平面 → 转到 X 的局部坐标 → 算到 X 轮廓的距离。
       轮廓内        w = 1
       轮廓外 0.08  平滑衰减到 0.15
       再远          保底 0.15（留一点整体呼吸，不归零）
     轮廓用"两条胶囊臂"近似真实几何（w=0.135、L=1.20、x 方向 0.86 压缩、
     整体 rotateZ(45°)），精度足够当权重场用。 */
  const hoverRay = new THREE.Raycaster();
  const hoverNdcV = new THREE.Vector2();
  const hoverPlane = new THREE.Plane(new THREE.Vector3(0, 0, 1), -X_Z);
  const hoverHitP = new THREE.Vector3();
  const hoverInv = new THREE.Matrix4();
  const hoverLocal = { x: 0, y: 0, sx: 0, sy: 0, d: 9, rn: 0 };
  let hoverW = 0;          /* 平滑后的当前权重（喂给 uHover.z 和旋转冲量） */
  let pointerSeen = false;

  function segDist(px, py, ax, ay, bx, by) {
    const vx = bx - ax, vy = by - ay;
    const wx = px - ax, wy = py - ay;
    const len2 = vx * vx + vy * vy;
    let t = len2 > 1e-9 ? (wx * vx + wy * vy) / len2 : 0;
    t = Math.max(0, Math.min(1, t));
    const dx = wx - vx * t, dy = wy - vy * t;
    return Math.hypot(dx, dy);
  }

  /* 局部坐标 → 到 X 轮廓的有符号距离近似（<0 在内） */
  function xOutlineDist(px, py) {
    const W = 0.135, HALF = 1.20 - 0.135, SX = 0.86;
    /* 几何是 shape → rotateZ(45°) → scale(0.86,1,1)，所以先逆掉 x 压缩，
       再逆掉整体 45° 旋转，回到"十字"坐标 */
    const qx = px / SX, qy = py;
    const cs = Math.SQRT1_2, sn = -Math.SQRT1_2;
    const x = qx * cs - qy * sn;
    const y = qx * sn + qy * cs;
    const d1 = segDist(x, y, 0, -HALF, 0, HALF) - W;      /* 竖臂 */
    const d2 = segDist(x, y, -HALF, 0, HALF, 0) - W;      /* 横臂 */
    return Math.min(d1, d2);
  }

  /* 翻页翻转：用固定时长 + easeOut 驱动，别用按帧插值，否则帧率一高就甩飞 */
  let flipFrom = 0, flipTo = 0, flipP = 1, flipDur = 2.0;

  /* ---------------- 指针 ---------------- */
  canvas.style.cursor = "grab";

  canvas.addEventListener("pointerdown", (e) => {
    drag.on = true;
    flipP = 1; /* 手一碰就交还控制权，不让翻页的补间继续抢角度 */
    drag.lx = e.clientX;
    drag.ly = e.clientY;
    drag.vx = 0;
    drag.vy = 0;
    canvas.style.cursor = "grabbing";
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (_) {}
  });

  window.addEventListener("pointermove", (e) => {
    pointerSeen = true;
    pointer.tx = (e.clientX / window.innerWidth - 0.5) * 2;
    pointer.ty = (e.clientY / window.innerHeight - 0.5) * 2;

    if (!drag.on) return;
    const dx = e.clientX - drag.lx;
    const dy = e.clientY - drag.ly;
    drag.lx = e.clientX;
    drag.ly = e.clientY;

    rotT.y += dx * 0.008;
    rotT.x += dy * 0.0055;
    rotT.x = Math.max(-0.95, Math.min(0.95, rotT.x));
    drag.vx = dx * 0.008;
    drag.vy = dy * 0.0055;
    /* 拖过就记住，之后不按官方 returnToOriginForce 回正（用户明确要"不回位"） */
    dragTouched = true;
  });

  const endDrag = () => {
    if (!drag.on) return;
    drag.on = false;
    canvas.style.cursor = "grab";
  };
  window.addEventListener("pointerup", endDrag);
  window.addEventListener("pointercancel", endDrag);
  window.addEventListener("blur", endDrag);

  /* ---------------- 尺寸 ----------------
     视口 = .hero 的 CSS 尺寸，DPR 每次重算（换屏/系统缩放都会变）。
     三处必须一起跟：renderer.setSize、camera.aspect、BgWall.resize。
     以前只在构造时取一次 dpr、且 canvas 靠 100vh 撑高，viewport 一变就只画上面一条。 */
  const sizes = { w: 1, h: 1, visW: 10, visH: 6 };
  let aScaleBase = 1;
  let aCenterY = 0; /* 居中修正：投影中心落到视口正中需要的 y 偏移 */

  /* 把 X 的投影外轮廓量出来（NDC）：h = 占屏高的一半，cx/cy = 投影中心偏移。
      按几何高度直接算会偏 —— X 有 0.46 的厚度、还带 yaw，靠近镜头那一面会被透视放大，
      所以先摆好再量、按量出来的值收敛，视觉上才是真的 58% 和真正居中。 */
  const _pv = new THREE.Vector3();
  /* 顶点快照：按几何体真实顶点投影量轮廓。
     以前用 boundingBox 的 8 个角 —— 那些角不一定落在表面上，z 一拉近、透视一强，
     空角会被放大很多，量出来的占比就虚胖（z=4 时虚高约 15 个百分点）。 */
  let _xVerts = null;
  function measureX() {
    aMesh.updateMatrixWorld(true);
    persp.updateMatrixWorld(true);
    persp.matrixWorldInverse.copy(persp.matrixWorld).invert();
    if (!_xVerts) _xVerts = aGeo.attributes.position.array;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (let i = 0; i < _xVerts.length; i += 3) {
      _pv
        .set(_xVerts[i], _xVerts[i + 1], _xVerts[i + 2])
        .applyMatrix4(aMesh.matrixWorld)
        .project(persp);
      if (_pv.x < minX) minX = _pv.x;
      if (_pv.x > maxX) maxX = _pv.x;
      if (_pv.y < minY) minY = _pv.y;
      if (_pv.y > maxY) maxY = _pv.y;
    }
    return { h: (maxY - minY) / 2, cx: (maxX + minX) / 2, cy: (maxY + minY) / 2 };
  }

  function resize() {
    const w = Math.max(1, Math.round(host.clientWidth || window.innerWidth));
    const h = Math.max(1, Math.round(host.clientHeight || window.innerHeight));
    /* 2026-12-10 修卡顿：这一层每帧要往 4 张 RT 里各写一遍 2560×1440，
       GPU 进程常年吃半个核，界面时不时顿。内部渲染分辨率降到 0.72 倍
       （约 1843×1037），玻璃/字本来就是柔的，肉眼看不出，填充量省一半。 */
    const dpr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, 1.6));
    const bw = Math.max(1, Math.floor(w * dpr));
    const bh = Math.max(1, Math.floor(h * dpr));

    sizes.w = w;
    sizes.h = h;

    /* updateStyle = true：canvas 的 CSS 尺寸直接写成 w×h 像素，
       不再靠 100vh/100% 推导，窗口多大多高就铺多大多高 */
    renderer.setPixelRatio(dpr);
    renderer.setSize(w, h, true);
    canvas.style.width = w + "px";
    canvas.style.height = h + "px";

    rt.setSize(bw, bh);
    rtWall.setSize(bw, bh);
    rtX.setSize(bw, bh);

    /* 官方 CameraController：baseFov = 35 + 18/aspect（16:9 时 45.1°），
       kv 段 kvZoom 恒为 1 → fov = baseFov - 4、camera.z = 10 - 0.5 = 9.5。
       字母在 z = 0 时正好离镜头 9.5 个单位。这里 z 由顶部 CAM_Z 决定（默认 8.0 = 前移 1.5），
       X 的 z 由 X_Z 决定，两者之差就是"X 距镜头"，scale 按占比反解，画面大小不随之一变。 */
    persp.aspect = w / h;
    persp.fov = 35 + 18 / persp.aspect - 4;
    persp.position.z = CAM_Z;
    persp.updateProjectionMatrix();

    const visH = 2 * Math.tan((persp.fov * Math.PI) / 360) * persp.position.z;
    const visW = visH * persp.aspect;
    sizes.visW = visW;
    sizes.visH = visH;

    copyMat.uniforms.uRes.value.set(bw, bh);
    /* BgWall 的 RT / 图案 / 网格按同一个 w,h,dpr 重建 */
    wall.resize(w, h, dpr);

    /* 字标：宽占 88%，画在中线略上；按各自纹理比例算高度 */
    const LOGO_W = 0.74;
    const lw = LOGO_W * 2;
    const sizeWord = (mesh, map, fallback, wr) => {
      const im = map.image;
      const asp = im && im.width ? im.width / im.height : fallback;
      const lw2 = lw * (wr || 1);
      mesh.scale.set(lw2, (lw2 * (w / h)) / asp, 1);
      mesh.position.set(0, WORD_Y, 0);
    };
    sizeWord(logo, logoMap, 1204 / 250, 1);
    /* WELCOME 与 XINMO 同宽同位置，只换字，不换排版 */
    sizeWord(logoB, welcomeMap, 1204 / 166, 1);

    /* 玻璃字母：z 由顶部 X_Z 决定（相机 z = 9.5 是官方值，不动），
       尺寸和位置都不写死：scale 按"投影外轮廓 = 屏高 X_TARGET_H"反解，
       x/y 按投影中心反解。z 拉近后透视自然放大，所以不再硬压回常规占比。 */
    aMesh.position.set(0, 0, X_Z); /* 离镜头 9.5 - X_Z */
    aMesh.scale.setScalar(1);
    /* 拟合锁在基准姿态上做：X 会自转，不同瞬间量到的轮廓不一样，
       不锁的话每次 resize 解出来的 scale 能差 15%（z 越近越明显）。 */
    const rotKeep = aMesh.rotation.clone();
    aMesh.rotation.copy(baseRot);
    for (let k = 0; k < 6; k++) {
      const m = measureX();
      if (!isFinite(m.h) || m.h <= 1e-6) break;
      aMesh.scale.multiplyScalar(X_TARGET_H / m.h);
    }
    aScaleBase = aMesh.scale.x;
    /* 把投影中心的偏差折回世界坐标，迭代几次收敛（透视下 x/y 会互相轻微影响） */
    for (let k = 0; k < 4; k++) {
      const m = measureX();
      const zc = Math.max(0.001, persp.position.z - aMesh.position.z);
      const visAtZ = 2 * Math.tan((persp.fov * Math.PI) / 360) * zc;
      const wantCx = X_CENTER_X * 2 - 1; /* NDC */
      const wantCy = 1 - X_CENTER_Y * 2; /* NDC，y 向上 */
      const dx = m.cx - wantCx;
      const dy = m.cy - wantCy;
      aMesh.position.x -= (dx * visAtZ * persp.aspect) / 2;
      aMesh.position.y -= (dy * visAtZ) / 2;
      if (Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) break;
    }
    aCenterY = aMesh.position.y;

    /* 实测值打到 body.dataset.xfit，方便随时用 CDP 读回来核对 */
    const mFit = measureX();
    document.body.dataset.xfit = JSON.stringify({
      camZ: persp.position.z,
      fov: +persp.fov.toFixed(2),
      aspect: +persp.aspect.toFixed(3),
      letterZ: +aMesh.position.z.toFixed(3),
      letterY: +aMesh.position.y.toFixed(4),
      scale: +aMesh.scale.x.toFixed(4),
      heightPct: +(mFit.h * 100).toFixed(2),
      cxPct: +(((mFit.cx + 1) / 2) * 100).toFixed(2),
      cyPct: +(((1 - mFit.cy) / 2) * 100).toFixed(2)
    });

    aMat.uniforms.uRes.value.set(bw, bh);
    aMesh.rotation.copy(rotKeep); /* 量完再还原当前姿态 */
  }

  const ro = new ResizeObserver(resize);
  ro.observe(host);

  /* 窗口尺寸 / 方向 / 像素比 三路都接上：任何一路变化都重排 */
  window.addEventListener("resize", resize);
  window.addEventListener("orientationchange", resize);
  let dprMq = null;
  function onDprChange() {
    resize();
    watchDpr();
  }
  function watchDpr() {
    if (dprMq && dprMq.removeEventListener) dprMq.removeEventListener("change", onDprChange);
    dprMq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    if (dprMq.addEventListener) dprMq.addEventListener("change", onDprChange);
  }
  watchDpr();
  resize();
  /* 首帧之后再补一次：Electron 启动时窗口尺寸要晚一拍才定 */
  requestAnimationFrame(() => resize());

  /* ---------------- 四元数读数 ---------------- */
  const qEls = {
    x: document.querySelector('[data-q="x"]'),
    y: document.querySelector('[data-q="y"]'),
    z: document.querySelector('[data-q="z"]'),
    w: document.querySelector('[data-q="w"]')
  };
  const fmt = (v) => {
    const s = Math.abs(v).toFixed(2).replace(/^0/, "");
    return (v < -0.005 ? "-" : "") + s;
  };
  let lastQ = "";
  function readout() {
    const q = aMesh.quaternion;
    const str = fmt(q.x) + fmt(q.y) + fmt(q.z) + fmt(q.w);
    if (str === lastQ) return;
    lastQ = str;
    if (qEls.x) qEls.x.textContent = fmt(q.x);
    if (qEls.y) qEls.y.textContent = fmt(q.y);
    if (qEls.z) qEls.z.textContent = fmt(q.z);
    if (qEls.w) qEls.w.textContent = fmt(q.w);
  }

  const resetPose = () => {
    pointer.tx = 0;
    pointer.ty = 0;
    rotT.x = baseRot.x;
    rotT.y = baseRot.y;
    rotT.z = baseRot.z;
    rot.x = baseRot.x;
    rot.y = baseRot.y;
    rot.z = baseRot.z;
    drag.vx = 0;
    drag.vy = 0;
    aMesh.rotation.copy(baseRot);
    readout();
  };

  document.getElementById("resetQ")?.addEventListener("click", resetPose);

  /* ---------------- 循环 ---------------- */
  const clock = new THREE.Clock();
  let t = 0;
  let running = true;
  const ripArr = new Float32Array(24);
  let holdSpin = false;

  /* 翻页专用：翻转期间放慢跟随、并暂停自转，落点吸附到正对镜头的角度 */
  let flipT = 0;
  let spinHold = 0;

  /* ---------------- 旋转控制器（官方 sectionRotationSettings） ---------------- */
  const ROT = {
    kv: { intensity: 0, base: 0, returnForce: 2, scrollF: 0, hover: 1 },
    works: { intensity: 1, base: 0.5, returnForce: 0.1, scrollF: 0.001, hover: 0.2 }
  };
  let worksRot = 0;
  const mouseEuler = new THREE.Euler(0, 0, 0);
  const mouseQuat = new THREE.Quaternion();
  const poseEuler = new THREE.Euler(0, 0, 0);
  let dragTouched = false;
  let scrollVel = 0;
  let lastPageKv = true;
  /* 玻璃 X 的显影系数：首屏 1，离开首屏降到 0.34 的陪衬态（不是消失）。
     只动玻璃本体，背景墙和字标不受影响。 */
  let ghostK = 1;
  let ghostT = 1;
  /* 玻璃 X 的体量系数：首屏 1，非首屏 0.66（整只缩在卡片背后，两端不越界） */
  let heroScaleK = 1;
  let heroScaleT = 1;

  const isKvPage = () => {
    const p = window.__pager;
    if (p && typeof p.index === "function") return !(p.index() > 0);
    /* 复刻站没有启动器的 __pager：页态由 r9.js 写到 window.__xmStage（"hero" 首屏 / "deck" 卡片段·详情页）。
       deck 态 = 启动器 works 页：X 自转 0.5 rad/s + 滚动 / 悬停联动。 */
    return window.__xmStage !== "deck";
  };

  /* 滚动速度（对应官方 lenis.velocity，钳制 ±30） */
  window.addEventListener(
    "wheel",
    (e) => {
      const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      scrollVel = Math.max(-30, Math.min(30, scrollVel + d * 0.06));
    },
    { passive: true }
  );

  /* 翻页时背景整体平移（像镜头在空间里横向走过一屏） */
  let shX = 0, shY = 0, tShX = 0, tShY = 0;
  window.__bgShift = (dx, dy) => {
    tShX += dx;
    tShY += dy;
  };

  /* 背景大字切换：XINMO 先淡出，转完一圈后 WELCOME 从左到右扫出来 */
  let wordT = 0;      /* 0 = XINMO 常驻，1 = WELCOME 常驻 */
  let sweep = 0;      /* 只作调试读数：0 = XINMO 完全显露，1 = WELCOME 完全显露 */
  let wordTarget = 0;
  let wordLast = 0;   /* 上一次的稳定态，用来判方向 */
  let wordPhase = 9;  /* 切换计时，静止时给个大数表示已经走完 */

  const io = new IntersectionObserver(
    (entries) => {
      running = entries[0].isIntersecting;
    },
    { threshold: 0.02 }
  );
  io.observe(host);

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) running = false;
    else if (host.getBoundingClientRect().bottom > 0) running = true;
  });

  let lastMs = performance.now();
  let lastDraw = 0;

  function frame() {
    requestAnimationFrame(frame);
    if (!running) return;
    /* R13 省电待机（eco.js）：待机时整帧跳过（rAF 已被 __raf60Hold 挂起，这里是双保险） */
    if (document.documentElement.classList.contains("eco-idle")) return;

    /* 2026-12-10 修卡顿：这一帧要跑「流体 → 拼贴墙 → 玻璃 → bloom 合成」四五次
       全屏 pass，2560×1440 下原来顶到 170fps，GPU 进程常年半个核，界面时不时顿。
       限到 60fps；工作台打开时这里只剩暗底（body.kv-dim），降到 12fps。 */
    const nowDraw = performance.now();
    const dimH = document.body.classList.contains("kv-dim");
    if (nowDraw - lastDraw < (dimH ? 80 : 16)) return;
    lastDraw = nowDraw;

    const dt = Math.min(clock.getDelta(), 0.05);
    /* 真实帧间隔：THREE.Clock 在当前版本里推得比实际快，自转和计时必须用它，
       否则标志会以四五倍速疯转，翻页后根本停不住正面 */
    const nowMs = performance.now();
    const rdt = Math.min((nowMs - lastMs) / 1000, 0.05);
    lastMs = nowMs;

    t += dt;
    scrollVel *= Math.pow(0.03, rdt);

    /* 玻璃的显影：0.35s 左右淡完，别硬切；淡到看不见就直接不画，省一遍玻璃的 8 次采样 */
    if (ghostK !== ghostT) {
      ghostK += (ghostT - ghostK) * Math.min(1, rdt * 7.0);
      if (Math.abs(ghostK - ghostT) < 0.004) ghostK = ghostT;
    }
    aMat.uniforms.uGhost.value = ghostK;
    aMesh.visible = ghostK > 0.004;
    aShell.visible = ghostK > 0.004;
    shellMat.opacity = 0.75 * ghostK;
    /* 陪衬体量：单独补间，跟 ghost 同一条 7.0 速率 */
    if (heroScaleK !== heroScaleT) {
      heroScaleK += (heroScaleT - heroScaleK) * Math.min(1, rdt * 7.0);
      if (Math.abs(heroScaleK - heroScaleT) < 0.004) heroScaleK = heroScaleT;
    }

    pointer.x += (pointer.tx - pointer.x) * 0.045;
    pointer.y += (pointer.ty - pointer.y) * 0.045;

    persp.position.x = pointer.x * sizes.visW * 0.012;
    persp.position.y = -pointer.y * sizes.visH * 0.008;
    persp.lookAt(0, 0, 0);

    /* 旋转控制器（官方 sectionRotationSettings 原值）：
       kv    animationIntensity 0    baseRotationSpeed 0    returnToOriginForce 2    hover 1
       works animationIntensity 1    baseRotationSpeed 0.5  returnToOriginForce 0.1  hover 0.2 */
    const cfg = isKvPage() ? ROT.kv : ROT.works;
    worksRot += (cfg.intensity - worksRot) * Math.min(1, rdt / 1.0);

    /* 鼠标：官方 MainLogo.hover —— 用指针"速度"给旋转冲量，越靠屏幕中心越强，
       每帧衰减、按 returnToOriginForce 回正。位置本身不参与（只用速度差）。 */
    const hx = pointer.tx;
    const hy = -pointer.ty; /* 官方 o.y = -(cy/innerHeight*2-1) */
    if (!hoverPrev.init) {
      hoverPrev.x = hx;
      hoverPrev.y = hy;
      hoverPrev.init = true;
    }
    const vhx = (hx - hoverPrev.x) / Math.max(rdt, 1e-3);
    const vhy = (hy - hoverPrev.y) / Math.max(rdt, 1e-3);
    hoverPrev.x = hx;
    hoverPrev.y = hy;

    /* 指针在 X 平面上的落点 → 到 X 轮廓的距离 → 目标权重（进 0.2s / 出 0.5s 平滑） */
    let wTarget = 0;
    let lx = hoverLocal.x, ly = hoverLocal.y;
    if (pointerSeen) {
      hoverNdcV.set(pointer.tx, -pointer.ty);
      hoverRay.setFromCamera(hoverNdcV, persp);
      aMesh.updateMatrixWorld();
      if (hoverRay.ray.intersectPlane(hoverPlane, hoverHitP)) {
        hoverInv.copy(aMesh.matrixWorld).invert();
        hoverHitP.applyMatrix4(hoverInv);
        lx = hoverHitP.x;
        ly = hoverHitP.y;
        hoverLocal.d = xOutlineDist(lx, ly);
        const t = Math.max(0, Math.min(1, hoverLocal.d / 0.08));
        const sm = t * t * (3 - 2 * t);
        wTarget = 1 - 0.85 * sm;      /* 内 1 → 轮廓外 0.08 处 0.15 */
      } else {
        wTarget = 0.15;
      }
    }
    {
      const k = wTarget > hoverW ? 1 - Math.exp(-rdt / 0.2) : 1 - Math.exp(-rdt / 0.5);
      hoverW += (wTarget - hoverW) * k;
      const kxy = 1 - Math.exp(-rdt / 0.06);
      hoverLocal.sx += (lx - hoverLocal.sx) * kxy;
      hoverLocal.sy += (ly - hoverLocal.sy) * kxy;
      hoverLocal.x = lx;
      hoverLocal.y = ly;
      /* 离 X 中心多远（0..1，臂端≈1）：用来给旋转冲量做轻微补偿，
         保证"指针在臂端"产生的转角不小于"指针在正中心"——边缘彩虹就是靠转侧来的 */
      hoverLocal.rn = Math.min(1, Math.hypot(lx, ly) / 1.1);
      aMat.uniforms.uHover.value.set(hoverLocal.sx, hoverLocal.sy, hoverW);
    }

    /* 冲量权重改用"到 logo 的距离"，不再用"到屏幕中心"的距离；
       再乘一个轻微的中心距补偿 (1 + 0.35*rn)：rn=0 在中心、≈1 在臂端 */
    const hm0 = 0.01 * hoverW * (1 + HOVER_DIST_COMP * hoverLocal.rn) * HOVER_ROT_MUL;
    /* 速度门限：指针停住（vhx/vhy ≈ 0）时一律不给角度，
       只靠 hoverEuler 自己的衰减尾巴收干净，不会"没人碰也在转" */
    const hm = Math.hypot(vhx, vhy) < HOVER_SPEED_MIN ? 0 : hm0;
    if (!drag.on) {
      hoverEuler.x -= vhy * hm * (1 - worksRot * 0.7) * rdt * HOVER_EVENT_HZ;
      hoverEuler.y += vhx * hm * rdt * HOVER_EVENT_HZ;
      /* 同一套速度冲量 → 顶点形变角（w 已在 hm 里乘掉） */
      hoverAng.x -= vhx * hm * rdt * HOVER_EVENT_HZ * HOVER_DEF_GAIN * (1 - worksRot * 0.7);
      hoverAng.y -= vhy * hm * rdt * HOVER_EVENT_HZ * HOVER_DEF_GAIN * (1 - worksRot * 0.7);
    }
    /* 官方 update：euler *= (1-dt) 指数衰减，再朝 identity 收（returnToOriginForce） */
    hoverEuler.x *= 1 - rdt;
    hoverEuler.y *= 1 - rdt;
    const hBack = Math.min(1, rdt * cfg.returnForce);
    hoverEuler.x *= 1 - hBack;
    hoverEuler.y *= 1 - hBack;
    hoverEuler.x = Math.max(-0.55, Math.min(0.55, hoverEuler.x));
    hoverEuler.y = Math.max(-0.9, Math.min(0.9, hoverEuler.y));

    /* 顶点形变角：指数衰减（比旋转慢，看得见尾巴）→ 换弧度 → 硬夹 */
    hoverAng.x *= 1 - rdt * HOVER_DEF_DECAY;
    hoverAng.y *= 1 - rdt * HOVER_DEF_DECAY;
    let defA = hoverAng.x * HOVER_DEF_X;
    let defB = -hoverAng.y * HOVER_DEF_Y;
    defA = Math.max(-HOVER_DEF_MAX_A, Math.min(HOVER_DEF_MAX_A, defA));
    defB = Math.max(-HOVER_DEF_MAX_B, Math.min(HOVER_DEF_MAX_B, defB));
    hoverDef.a = defA;
    hoverDef.b = defB;
    /* 调试： __hero.deform(a,b) 强制一个固定形变角，__hero.deform(null) 解除 */
    if (defOverride) { hoverDef.a = defA = defOverride[0]; hoverDef.b = defB = defOverride[1]; }
    aMat.uniforms.uHoverAng.value.set(defA, defB);
    /* 兜底：形变角本身也夹一下，避免长时间同向累积后要很久才退回来 */
    hoverAng.x = Math.max(-1.2, Math.min(1.2, hoverAng.x));
    hoverAng.y = Math.max(-1.2, Math.min(1.2, hoverAng.y));
    mouseEuler.set(hoverEuler.x, hoverEuler.y, 0);
    mouseQuat.setFromEuler(mouseEuler);

    /* 惯性 + 官方自转：kv 不自转，works 0.5 rad/s（受 worksRot 门控）；
       滚动速度按官方 ±30 钳制后 × 0.001。自转是用户要的，别关。 */
    if (!drag.on) {
      rotT.y += drag.vx;
      rotT.x += drag.vy;
      drag.vx *= 0.95;
      drag.vy *= 0.95;
      if (Math.abs(drag.vx) < DRAG_STOP_EPS) drag.vx = 0;
      if (Math.abs(drag.vy) < DRAG_STOP_EPS) drag.vy = 0;
      rotT.y -= rdt * cfg.base * worksRot;
      rotT.y -= scrollVel * cfg.scrollF * (rdt * 60);
      if (holdSpin) rotT.y += rdt * cfg.base * worksRot;
      /* 翻页后先停转一会儿，让标志停在正对镜头的角度上 */
      if (spinHold > 0) {
        rotT.y += rdt * cfg.base * worksRot;
        spinHold = Math.max(0, spinHold - rdt);
      }
      /* 拖动过的角度用户要求不回位；没拖过才按官方 returnToOriginForce 回正 */
      if (!dragTouched) rotT.x *= Math.pow(1 - cfg.returnForce * 0.5, rdt);
      rotT.x = Math.max(-0.85, Math.min(0.85, rotT.x));
    }
    /* 翻页缓动期间自转并不停：这一帧 rotT 走了多少，落点 flipTo 就跟着挪多少，
       否则缓动结束那一刻 rot.y 会突然被拉回 flipTo（看着就是"卡一下/跳一下"） */
    if (flipP < 1) flipTo += rotT.y - rotT.prevY;

    /* 角度规约：把累积的整圈折掉，rotT.y 恒在 (-π, π] —— 避免数值涨到几十弧度后
       浮点精度下降、帧间增量忽大忽小。rot.y 同步减同一个整圈量，两者差值不变，
       四元数对 2π 周期，所以视觉上完全不跳。翻页动画中（flipP<1）先不折。 */
    if (YAW_WRAP && flipP >= 1 && Math.abs(rotT.y) > Math.PI) {
      const k = Math.round(rotT.y / (Math.PI * 2)) * Math.PI * 2;
      rotT.y -= k;
      rot.y -= k;
    }
    rotT.prevY = rotT.y;

    /* 翻转期间用更慢的跟随，转得从容一些。
       这里的插值系数是按 60fps 标定的，而这台机 rAF 跑到 200+ 帧，
       所以必须按真实帧间隔折算，否则一整圈 0.6 秒就甩完了 */
    if (flipT > 0) flipT = Math.max(0, flipT - rdt);
    const fn = Math.min(rdt * 60, 3);
    const kOf = (k) => 1 - Math.pow(1 - k, fn);
    const followK = kOf(flipT > 0 ? 0.040 : 0.12);
    if (flipP < 1) {
      /* 翻页/换卡：缓动曲线和卡片 CSS 里的 cubic-bezier(0.16,0.9,0.16,1)
         完全一致，两边同时起步、同时收尾，节奏才对得上。 */
      flipP = Math.min(1, flipP + rdt / flipDur);
      const e = bezierEase(flipP, 0.16, 0.9, 0.16, 1);
      rot.y = flipFrom + (flipTo - flipFrom) * e;
    } else {
      rot.y += (rotT.y - rot.y) * followK;
    }
    rot.x += (rotT.x - rot.x) * followK;
    rot.z = baseRot.z + Math.sin(t * 0.19 + 0.5) * 0.012 * IDLE_SWAY_Z;
    /* 官方是 quaternion 组合：先放基准欧拉，再 premultiply 鼠标倾斜 */
    poseEuler.set(rot.x, rot.y, rot.z);
    aMesh.quaternion.setFromEuler(poseEuler);
    aMesh.quaternion.premultiply(mouseQuat);
    /* 严格居中：位置只由 resize 里拟合出来的中心偏移决定（aCenterY） */
    aMesh.position.y = aCenterY;

    /* 只有极轻的呼吸缩放（自创的"按压果冻"已删，法线不再被动）
       外面再乘一层陪衬体量 heroScaleK：非首屏缩到 0.66 落在卡片背后 */
    const squash = Math.sin(t * 2.1) * 0.0035;
    const vol = aScaleBase * heroScaleK;
    aMesh.scale.set(vol * (1.0 - squash), vol * (1.0 + squash), vol);

    readout();

    shX += (tShX - shX) * 0.030;
    shY += (tShY - shY) * 0.030;
    /* 网格跟着整体位移（官方 grid 的 uScroll） */
    const gridScroll = shY * 0.02;

    /* 水面涟漪：只剩背景墙自己那一层（字面上的 uRip 已删） */
    const rn = performance.now() / 1000;
    window.BG_RIPPLES.fill(ripArr, rn);
    wall.setRipples(ripArr);

    /* 官方拼贴墙：噪声/图案 RT 每帧重算，kv 才换几何体与柔和过渡 */
    wall.setKv(isKvPage());
    wall.setScroll(gridScroll);
    wall.update(rdt, t);

    /* 字标切换（原动画保留）：翻走时旧字上飘淡出 → 翻转中留空 →
       新字从左到右 uSweep 扫出；翻回来方向相反，旧字反向扫回、新字从上落回。
       静止时两边都是常驻：首屏 XINMO alpha=1、第二屏 WELCOME alpha=1。 */
    if (wordTarget !== wordLast) {
      wordLast = wordTarget;
      wordPhase = 0;
    }
    wordPhase += rdt;
    {
      const T_OUT = 0.55;   /* 旧字退场 */
      const T_GAP = 0.30;   /* 留空 */
      const T_IN = 0.85;    /* 新字进场 */
      const ease = (x) => 1 - Math.pow(1 - Math.max(0, Math.min(1, x)), 3);
      let aL = 0, aW = 0, sW = 1.2, yL = WORD_Y;

      if (wordTarget === 1) {
        /* → WELCOME：XINMO 上飘淡出，留空，再从左到右扫出 */
        if (wordPhase < T_OUT) {
          const p = ease(wordPhase / T_OUT);
          aL = 1 - p;
          yL = WORD_Y + p * 0.10;
        } else if (wordPhase < T_OUT + T_GAP) {
          aL = 0; aW = 0;
        } else {
          const p = ease((wordPhase - T_OUT - T_GAP) / T_IN);
          aW = 1;
          sW = 1.2 * p;
        }
      } else {
        /* → XINMO：WELCOME 反向扫回，留空，再从上方落回原位 */
        if (wordPhase < T_OUT) {
          const p = ease(wordPhase / T_OUT);
          aW = 1;
          sW = 1.2 * (1 - p);
        } else if (wordPhase < T_OUT + T_GAP) {
          aL = 0; aW = 0;
        } else {
          const p = ease((wordPhase - T_OUT - T_GAP) / T_IN);
          aL = p;
          yL = WORD_Y + (1 - p) * 0.10;
        }
      }

      wordT = wordTarget;
      sweep = wordTarget === 1 ? sW / 1.2 : 1 - sW / 1.2;
      logoMat.uniforms.uAlpha.value = aL;
      logoMat.uniforms.uSweep.value = 1.2;
      welcomeMat.uniforms.uAlpha.value = aW;
      welcomeMat.uniforms.uSweep.value = sW;
      logo.position.y = yL;
      logoB.position.y = WORD_Y;
    }

    const rw = renderer.domElement.width;
    const rh = renderer.domElement.height;
    for (const m of wordMats) {
      m.uniforms.uTime.value = t;
      m.uniforms.uRes.value.set(rw, rh);
      m.uniforms.uAspect.value = rw / rh;
    }

    /* 玻璃 shader 的 uTime：花纹漂移（FLOW_SPEED）和液态档的法线起伏都靠它。
       之前这段漏了赋值，uTime 一直是 0 —— 花纹看起来在动只是噪声 RT 每帧重算的"沸腾"，
       真正的时间漂移没生效。这里补上（只影响玻璃 frag 的时间项，不动任何系数）。 */
    aMat.uniforms.uTime.value = t;

    /* 0) 官方噪声 RT：64×64 每帧重算，玻璃的 roughness 水流就靠它 */
    noiseMat.uniforms.uTime.value = t;
    noiseMat.uniforms.uScreenAspectRatio.value = sizes.w / Math.max(1, sizes.h);
    renderer.setRenderTarget(noiseRT);
    renderer.clear();
    renderer.render(noiseScene, ortho);

    /* 0.5) 流体速度场：advect → 衰减 → 指针处高斯 splat（ping-pong 128×128） */
    if (FLUID_ON) {
      const fsx = pointer.tx * 0.5 + 0.5;  /* 指针 uv */
      const fsy = 0.5 - pointer.ty * 0.5;
      const fvx = fsx - fluidPrev.x;
      const fvy = fsy - fluidPrev.y;
      fluidPrev.x = fsx;
      fluidPrev.y = fsy;
      fluidMat.uniforms.uMouse.value.set(fsx, fsy);
      fluidMat.uniforms.uVel.value.set(fvx, fvy);
      fluidMat.uniforms.uAspect.value = sizes.w / Math.max(1, sizes.h);
      fluidMat.uniforms.uSplatOn.value = 1;
      fluidMat.uniforms.uPrev.value = fluidRT[fluidPing].texture;
      renderer.setRenderTarget(fluidRT[1 - fluidPing]);
      renderer.clear();
      renderer.render(fluidScene, ortho);
      renderer.setRenderTarget(null);
      fluidPing = 1 - fluidPing;
      copyMat.uniforms.uVelTex.value = fluidRT[fluidPing].texture;
    }

    /* 1) 拼贴墙 → rtWall（玻璃只折射这一份），再搬到合成纹理 */
    renderer.setRenderTarget(rtWall);
    renderer.clear();
    renderer.render(wall.scene, wall.camera);

    renderer.setRenderTarget(rt);
    renderer.clear();
    renderer.render(blitScene, ortho);
    renderer.render(wordScene, ortho);

    /* 2) rtX = 背景+字 + 玻璃（玻璃的 uScene 仍指 rt，不自采样） */
    renderer.setRenderTarget(rtX);
    renderer.clear();
    renderer.render(blitXScene, ortho);
    renderer.render(aScene, persp);

    /* 3) 铺满（bloom）+ 全屏流体位移：这一层同时作用在背景、字和玻璃上
          （官方 topSceneComposite 的 uv -= vel*0.001 也是作用在含 logo 的整张 backbuffer） */
    renderer.setRenderTarget(null);
    renderer.clear();
    renderer.render(copyScene, ortho);
  }

  requestAnimationFrame(frame);
  document.body.classList.add("hero-ready");

  window.__hero = {
    reset: () => {
      aMesh.rotation.copy(baseRot);
      readout();
    },
    /* 调试用：定格角度，方便截图对比 */
    setYaw: (v) => {
      rotT.y = v;
      rotT.prevY = v;
      rot.y = v;
      rotT.x = baseRot.x;
      rot.x = baseRot.x;
      aMesh.rotation.set(baseRot.x, v, baseRot.z);
    },
    /* 翻页：整块玻璃转 180°。X 绕竖直轴只有 180° 对称（正背一样），
       所以"翻页"只需要在 rot.y 上叠加 ±π，不需要再吸附到网格 ——
       原来的 Math.round((want-baseRot.y)/step)*step 在 rotT 已经转过几圈后
       会突然跳一整圈，那正是"抽风"的来源。缓动走完再和 rotT 一起归一化。 */
    flip: (dir = 1, dur = 2.4) => {
      /* 与页面滑动同向：往右翻，页面内容向左走，X 也向左转 */
      const s = dir >= 0 ? -1 : 1;
      flipFrom = rot.y;
      flipTo = rot.y + Math.PI * s;
      flipP = 0;
      flipDur = Math.max(0.25, dur);
      rotT.y = flipTo;
      rotT.prevY = rotT.y;   /* 防止下一帧把这 π 当成"自转增量"再加一遍 */
      flipT = Math.max(0.25, dur);
      spinHold = 8.0;
    },
    hold: (b) => {
      holdSpin = !!b;
    },
    /* 复刻站用：提前结束 flip() 之后的 8s 停转等待（卡片段里 X 要一直转，不能停 8 秒） */
    freeSpin: () => { spinHold = 0; return spinHold; },
    spinHoldNow: () => spinHold,
    /* 玻璃本体显影：1 = 首屏原样，0 = 全透明；中间连续（0.34 = 非首屏陪衬态）。
       背景大字/墙不受影响，它们在 rt 里，跟这块玻璃无关。 */
    ghost: (v) => {
      const n = Number(v);
      ghostT = Math.max(0, Math.min(1, Number.isFinite(n) ? n : 1));
      return ghostT;
    },
    ghostNow: () => ghostK,
    /* 玻璃本体的体量：1 = 原尺寸，0.66 = 非首屏陪衬（整只缩在卡片背后）。
       独立补间，别改 aScaleBase（那里还要乘 squash）。 */
    scale: (v) => {
      const n = Number(v);
      heroScaleT = Math.max(0.2, Math.min(2, Number.isFinite(n) ? n : 1));
      return heroScaleT;
    },
    scaleNow: () => heroScaleK,
    /* 整圈：绕竖直轴转 turns 圈（默认往左一整圈），工作台开局用 */
    spin: (dir = 1, turns = 1, dur = 1.2) => {
      const s = dir >= 0 ? -1 : 1;
      flipFrom = rot.y;
      flipTo = rot.y + Math.PI * 2 * turns * s;
      flipP = 0;
      flipDur = Math.max(.25, dur);
      rotT.y = flipTo;
      rotT.prevY = rotT.y;
      flipT = Math.max(.25, dur);
      spinHold = 8.0;
    },
    /* 调试：强制顶点形变角（弧度），传 null 解除 */
    deform: (a, b) => {
      defOverride = a === null || a === undefined ? null
        : (Array.isArray(a) ? [a[0] || 0, a[1] || 0] : [a, b || 0]);
      return defOverride;
    },
    /* 0 = XINMO，1 = WELCOME；中间是交叉过渡 */
    word: (v) => {
      wordTarget = v > 0.5 ? 1 : 0;
    },
    wordMix: () => sweep,
    /* 调试：液态档运行时 A/B
         __hero.liquid(null)        → 全关（= 硬质，官方值）
         __hero.liquid(1)           → 按顶部常量（默认一档）
         __hero.liquid({refract,disp,body,wobble,freq,eps,rough}) → 逐项指定 */
    liquid: (v) => {
      if (v === null) {
        aMat.uniforms.uLiq.value.set(0.10, 1.0, 0.80, 0.0);
        aMat.uniforms.uRoughness.value = 0.10;
        aMat.uniforms.uTex.value.set(1.0, 0.0);
        aMat.uniforms.uLiq2.value.set(0.0, 0.0);
        aMat.uniforms.uNoiseScale.value = 9.0;
      } else if (typeof v === "number") {
        /* 数字 = LIQUID 档位（0 硬 / 1 液态，可给中间值），逐项在硬质与液态之间插值 */
        const k = Math.max(0, Math.min(1, v));
        const L = (a, b) => a + (b - a) * k;
        aMat.uniforms.uLiq.value.set(L(0.10, 0.10 * LIQUID_REFRACT),
                                     L(1.00, LIQUID_DISP),
                                     L(0.80, LIQUID_BODY),
                                     L(0.00, LIQUID_WOBBLE));
        aMat.uniforms.uRoughness.value = L(0.10, LIQUID_ROUGH);
        aMat.uniforms.uTex.value.set(L(1.0, TEX_CONTRAST), L(0.0, 1.0));
        aMat.uniforms.uLiq2.value.set(L(0.0, 1.0), L(0.0, 1.0));
        aMat.uniforms.uNoiseScale.value = 9.0 * L(1.0, LIQUID_TEX_SCALE);
      } else if (v !== undefined) {
        const u = aMat.uniforms;
        if (v.refract !== undefined) u.uLiq.value.x = v.refract;
        if (v.disp !== undefined) u.uLiq.value.y = v.disp;
        if (v.body !== undefined) u.uLiq.value.z = v.body;
        if (v.wobble !== undefined) u.uLiq.value.w = v.wobble;
        if (v.freq !== undefined) u.uWob.value.x = v.freq;
        if (v.eps !== undefined) u.uWob.value.y = v.eps;
        if (v.rough !== undefined) u.uRoughness.value = v.rough;
        if (v.tex !== undefined) u.uTex.value.x = v.tex;
        if (v.gate !== undefined) u.uTex.value.y = v.gate;
        if (v.scale !== undefined) u.uNoiseScale.value = v.scale;
        if (v.clamp !== undefined) u.uLiq2.value.x = v.clamp;
        if (v.vein !== undefined) u.uLiq2.value.y = v.vein;
      }
      const u = aMat.uniforms;
      return { refract: u.uLiq.value.x, disp: u.uLiq.value.y, body: u.uLiq.value.z,
               wobble: u.uLiq.value.w, freq: u.uWob.value.x, eps: u.uWob.value.y,
               rough: u.uRoughness.value, tex: u.uTex.value.x, gate: u.uTex.value.y,
               scale: u.uNoiseScale.value, clamp: u.uLiq2.value.x, vein: u.uLiq2.value.y };
    },
    /* 调试：运行时换倒角参数（A/B 时要连几何一起回退，否则轮廓差会混进材质对比） */
    bevel: (seg, size, thick) => {
      const g = buildXGeometry(seg, size, thick);
      g.computeBoundingBox();
      _xVerts = null;
      aMesh.geometry.dispose(); aMesh.geometry = g;
      aShell.geometry.dispose(); aShell.geometry = makeShellGeo(g);
      aGeo = g;
      const bb = g.boundingBox;
      aSize = { w: bb.max.x - bb.min.x, h: bb.max.y - bb.min.y, d: bb.max.z - bb.min.z };
      resize();
      return { verts: g.attributes.position.count, seg: seg, size: size, fit: document.body.dataset.xfit };
    },
    renderer,
    scene: aScene,
    prism: aMesh,
    logo,
    /* 调试句柄：量流体的真实速度值 / 一键关掉合成层位移 */
    fluidRT,
    fluidMat,
    copyMat,
    exposure: () => {},
    /* 调试：读旋转目标与实际角度、hover 冲量、流体场 */
    state: () => ({
      rotY: rot.y, rotT: rotT.y, spinHold, flipT,
      hoverX: +hoverEuler.x.toFixed(4),
      hoverY: +hoverEuler.y.toFixed(4),
      hoverAngX: +hoverDef.a.toFixed(4),
      hoverAngY: +hoverDef.b.toFixed(4),
      hoverAngRaw: [+hoverAng.x.toFixed(4), +hoverAng.y.toFixed(4)],
      /* 指针权重：hoverW = uHover.z，hoverD = 到 X 轮廓的距离（<0 在内），
         hwPeak = 片元里 hw 的最大值（= 玻璃上离指针最近那一点的 exp 衰减 × hoverW） */
      hoverW: +hoverW.toFixed(4),
      hoverD: +hoverLocal.d.toFixed(4),
      hwPeak: +(Math.exp(-Math.pow(Math.max(0, hoverLocal.d), 2) * 5.0) * hoverW).toFixed(4),
      hoverHit: [+hoverLocal.sx.toFixed(3), +hoverLocal.sy.toFixed(3)],
      hoverRN: +hoverLocal.rn.toFixed(3),
      fluid: FLUID_ON
    })
  };
}

/* 玻璃字母 X：单一闭合轮廓——四臂端头是半圆（胶囊头），
   中心四个内凹交界处用圆弧倒圆，不再是两条胶囊硬交叉的尖角 */
function buildXGeometry(bSeg, bSize, bThick) {
  const w = 0.135; /* 臂的半宽，也就是端头圆弧半径 */
  const L = 1.20; /* 臂长（到端头圆心） */
  const cr = w * 0.30; /* 中心凹角倒圆半径 = 0.0405 */

  const s = new THREE.Shape();
  s.moveTo(-w, L - w);
  s.absarc(0, L - w, w, Math.PI, 0, true); /* 上臂端头 -> (w, L-w) */
  s.lineTo(w, w + cr);
  s.absarc(w + cr, w + cr, cr, Math.PI, Math.PI * 1.5, false); /* 右上凹角 -> (w+cr, w) */
  s.lineTo(L - w, w);
  s.absarc(L - w, 0, w, Math.PI / 2, -Math.PI / 2, true); /* 右臂端头 -> (L-w, -w) */
  s.lineTo(w + cr, -w);
  s.absarc(w + cr, -w - cr, cr, Math.PI / 2, Math.PI, false); /* 右下凹角 -> (w, -w-cr) */
  s.lineTo(w, -L + w);
  s.absarc(0, -L + w, w, 0, Math.PI, true); /* 下臂端头 -> (-w, -L+w) */
  s.lineTo(-w, -w - cr);
  s.absarc(-w - cr, -w - cr, cr, 0, Math.PI / 2, false); /* 左下凹角 -> (-w-cr, -w) */
  s.lineTo(-L + w, -w);
  s.absarc(-L + w, 0, w, -Math.PI / 2, -Math.PI * 1.5, true); /* 左臂端头 -> (-L+w, w) */
  s.lineTo(-w - cr, w);
  s.absarc(-w - cr, w + cr, cr, -Math.PI / 2, 0, false); /* 左上凹角 -> (-w, w+cr) */
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.36,
    bevelEnabled: true,
    /* 边缘必须留出可见的圆角：官方 shader 的 env 反射 / 菲涅尔 / 色散全靠法线变化，
       平面正脸的法线是常数，倒角一小到 0.005 这些项就全看不见了。
       液态档把倒角切得更细分、稍微加宽（4→6 / 0.040→0.046），材质才不"硬" */
    bevelThickness: bThick > 0 ? bThick : 0.05,
    bevelSize: bSize > 0 ? bSize : liq(0.040, LIQUID_BEVEL_SIZE),
    bevelSegments: bSeg > 0 ? bSeg : Math.round(liq(4, LIQUID_BEVEL_SEG)),
    curveSegments: 14
  });

  geo.rotateZ(Math.PI / 4);
  /* 整体再收窄一点，两臂靠紧些，免得看着像加号 */
  geo.scale(0.86, 1.0, 1.0);
  geo.center();
  geo.computeVertexNormals();
  return geo;
}
