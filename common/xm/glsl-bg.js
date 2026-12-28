/* ------------------------------------------------------------------
   共享 GLSL 库：首屏穹顶网格背景（bg.js 与 hero.js 共用）
   暴露 window.BG_LIB + window.BG_RIPPLES，必须在 bg.js / hero.js 之前加载。

   水波：uRip[i] = vec3(x, y, age)，age < 0 表示空槽。
   坐标系与 bgColor(p) 的 p 一致：(uv - 0.5) * vec2(aspect, 1)，y 向上。
------------------------------------------------------------------ */
(function () {
  /* ---------- 水波管理（JS 侧） ---------- */
  const MAX = 8;
  const LIFE = 2.6;

  const R = {
    MAX,
    list: [],
    lastSpawn: 0,
    lastX: 0,
    lastY: 0,
    /* 屏幕像素 → p 坐标 */
    toP(clientX, clientY) {
      const aspect = window.innerWidth / window.innerHeight;
      return [
        (clientX / window.innerWidth - 0.5) * aspect,
        0.5 - clientY / window.innerHeight
      ];
    },
    /* 在屏幕像素位置落一个波；strength 越大涟漪越猛 */
    spawnAt(clientX, clientY, strength) {
      const [x, y] = this.toP(clientX, clientY);
      this.list.push({ x, y, born: performance.now() / 1000, s: strength });
      while (this.list.length > MAX) this.list.shift();
      this.lastSpawn = performance.now();
      this.lastX = clientX;
      this.lastY = clientY;
    },
    /* 指针移动时按距离与节流自动落波，返回是否落了 */
    fromMove(clientX, clientY, strength) {
      const now = performance.now();
      const dx = clientX - this.lastX;
      const dy = clientY - this.lastY;
      const d2 = dx * dx + dy * dy;
      if (now - this.lastSpawn < 42 || d2 < 49) return false;
      this.spawnAt(clientX, clientY, strength);
      return true;
    },
    /* 填充 uniform 数组：8 * (x, y, age) */
    fill(arr, nowSec) {
      this.list = this.list.filter((r) => nowSec - r.born < LIFE);
      for (let i = 0; i < MAX; i++) {
        const r = this.list[i];
        if (!r) {
          arr[i * 3] = 0;
          arr[i * 3 + 1] = 0;
          arr[i * 3 + 2] = -1;
        } else {
          arr[i * 3] = r.x;
          arr[i * 3 + 1] = r.y;
          arr[i * 3 + 2] = nowSec - r.born;
        }
      }
      return arr;
    }
  };

  window.BG_RIPPLES = R;

  window.BG_LIB = `
  float bh21(vec2 p){
    p = fract(p * vec2(123.34, 345.45));
    p += dot(p, p + 34.345);
    return fract(p.x * p.y);
  }
  float bn(vec2 p){
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(bh21(i), bh21(i + vec2(1.0, 0.0)), u.x),
               mix(bh21(i + vec2(0.0, 1.0)), bh21(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float bfbm(vec2 p){
    float v = 0.0, a = 0.5;
    for (int i = 0; i < 4; i++){
      v += a * bn(p);
      p = p * 2.03 + vec2(1.7, 9.2);
      a *= 0.47;
    }
    return v;
  }

  /* ---------------- 水波 ---------------- */
  uniform vec3 uRip[8];
  /* 页面滚动量（官方 Grid 的 uScroll）：整片网格随滚动垂直位移 */
  uniform float uScroll;

  /* 返回折射位移，crest 输出波峰强度（用来提亮） */
  vec2 ripDisp(vec2 p, float t, out float crest){
    vec2 dsp = vec2(0.0);
    float cr = 0.0;

    /* 常驻流体：对应官方的 uFluidsTex —— 四层不同速度/方向的噪声一直在流，
       不需要鼠标参与，整片网格和玻璃里的纹理就一直在缓慢起伏。
       官方是整个网格位移 fluids.xy * 0.005（约 8px），这里合成后约 ±5px。 */
    float f1 = bn(p * 1.35 + vec2(t * 0.155, -t * 0.108));
    float f2 = bn(p * 2.70 + vec2(-t * 0.245, t * 0.183));
    float f3 = bn(p * 5.20 + vec2(t * 0.375, t * 0.294));
    float f4 = bn(p * 0.72 + vec2(-t * 0.078, t * 0.060));
    dsp += vec2(f1 - 0.5, f2 - 0.5) * 0.0170;
    dsp += vec2(f3 - 0.5, f4 - 0.5) * 0.0065;

    /* 大尺度行波：整片网格像水面一样缓慢起伏，肉眼能直接看见线在爬 */
    float wv = sin(p.x * 4.30 + p.y * 2.40 + t * 0.62)
             + 0.55 * sin(p.y * 5.10 - p.x * 1.70 - t * 0.47);
    dsp += vec2(wv * 0.0075, wv * 0.0052);
    cr += wv * 0.35;

    /* 每个波只扰动自身周围约 2×2 格，迅速衰减到零 */
    for (int i = 0; i < 8; i++){
      vec3 r = uRip[i];
      if (r.z < 0.0) continue;
      vec2 d = p - r.xy;
      float dist = length(d) + 0.0001;
      float w = sin(dist * 30.0 - r.z * 10.0);
      float env = exp(-dist * dist * 90.0) * exp(-r.z * 2.4);
      dsp += (d / dist) * w * env * 0.0095;
      cr += w * env;
    }
    crest = cr;
    return dsp;
  }

  const float CYL_R = 1.42;
  const float CYL_D = 2.35;

  /* 屏幕坐标 p（单位：屏高，y 向上）→ 圆柱内壁上的点 */
  vec3 cylHit(vec2 p){
    vec3 d = normalize(vec3(p, -CYL_D));
    float a = d.x * d.x + d.z * d.z;
    float b = 2.0 * CYL_D * d.z;
    float c = CYL_D * CYL_D - CYL_R * CYL_R;
    float t = (-b - sqrt(max(b * b - 4.0 * a * c, 0.0))) / (2.0 * a);
    return vec3(t * d.x, t * d.y, CYL_D + t * d.z);
  }

  /* 网格坐标：x = 经度，y = 纬度
     收拢方向必须是"往里收"（内壁）：p.y * cy 让上下纬线在两侧向中线靠，
     写成 p.y / cy 就变成外凸的桶形，方向正好反了。
     弯曲量用 mix(1, cos, 0.50) 控制，密度贴近原站（约 50 列 × 21 行）。 */
  /* 穹顶层：真正的球面内壁。原版的横线是明显向上拱的弧，只是圆柱做不出来
     （圆柱的水平截线在正对轴心的相机下投影成直线），所以网格和光一起挪到球面上。 */
  const float SPH_R = 1.62;
  const float SPH_D = 2.00;

  vec3 sphHit(vec2 p){
    vec3 d = normalize(vec3(p, -1.0));
    float b = -SPH_D * d.z;
    float disc = b * b - (SPH_D * SPH_D - SPH_R * SPH_R);
    float t = b - sqrt(max(disc, 0.0));
    return t * d;
  }

  /* 网格坐标直接落在球面上，和光照用的是同一个曲面（原版只有一个面）。
     x = 经度、y = 纬度，两套角度都从 sphHit 出来，网格和光不可能再错位。 */
  vec2 gridUV(vec2 p){
    vec3 h = sphHit(p);
    float phi = atan(h.x, -(h.z + SPH_D));
    float lat = asin(clamp(h.y / SPH_R, -0.999, 0.999));
    return vec2(phi * 54.0, lat * 46.0 + 0.30 - uScroll * 30.0);
  }

  /* 线 + 交点十字，px = 一个像素对应的 p 长度
     返回 (线, 辉光, 十字, 亮芯) */
  vec4 gridMask(vec2 p, float px){
    vec2 g  = gridUV(p);
    vec2 gx = gridUV(p + vec2(px, 0.0));
    vec2 gy = gridUV(p + vec2(0.0, px));
    float wx = max(abs(gx.x - g.x), 0.0004);
    float wy = max(abs(gy.y - g.y), 0.0004);

    /* 毛边：线宽沿线的走向随机起伏，免得像 UI 网格一样齐整 */
    float wobX = (bn(vec2(g.y * 6.5, g.x * 0.28)) - 0.5) * 0.85;
    float wobY = (bn(vec2(g.x * 6.5, g.y * 0.28)) - 0.5) * 0.85;

    float fx = max(abs(fract(g.x + 0.5) - 0.5) + wobX * wx * 0.85, 0.0);
    float fy = max(abs(fract(g.y + 0.5) - 0.5) + wobY * wy * 0.85, 0.0);

    float lx = 1.0 - smoothstep(0.0, wx * 1.05, fx);
    float ly = 1.0 - smoothstep(0.0, wy * 1.05, fy);
    float sx = 1.0 - smoothstep(0.0, wx * 11.0, fx);
    float sy = 1.0 - smoothstep(0.0, wy * 11.0, fy);

    float line = max(lx, ly);
    float glow = max(sx, sy);

    /* 交点小十字。官方是 8×8 组实例 + mod(loopPos.y + uScroll*0.1, 1.0) 循环重生，
       但照搬到 33×14 格的视野里只剩 3 个交点、屏幕上几乎找不到，和原版"每格都有小十字"不符，
       所以保持每格一个；循环重生这条由 fract() 天然等价（滚出上边界就从下边界回来，无缝）。
       想切回官方的稀疏版：把下面 qx/qy 那两行换成
       float qx = abs(fract(g.x / 8.0 + 0.5) - 0.5) * 8.0; 同理 qy。 */
    float armx = 1.0 - smoothstep(0.0, wx * 1.1, fx);
    float army = 1.0 - smoothstep(0.0, wy * 1.1, fy);
    float nearX = 1.0 - smoothstep(0.0, wy * 5.5, fy);
    float nearY = 1.0 - smoothstep(0.0, wx * 5.5, fx);
    float cross = max(armx * nearX, army * nearY);

    /* 线中间那根极细的亮芯（原版近看：暗线夹一根亮线） */
    float coreX = 1.0 - smoothstep(0.0, wx * 0.34, fx);
    float coreY = 1.0 - smoothstep(0.0, wy * 0.34, fy);
    float core = max(coreX, coreY);

    return vec4(line, glow, cross, core);
  }

  /* 等边三角形 SDF：背景里那些半透明"幽灵三角"用它画轮廓 */
  float sdTri(vec2 p, float r){
    const float k = 1.7320508;
    p.x = abs(p.x) - r;
    p.y = p.y + r / k;
    if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) * 0.5;
    p.x -= clamp(p.x, -2.0 * r, 0.0);
    return -length(p) * sign(p.y);
  }

  /* 完整背景色 */
  vec3 bgColor(vec2 p, float px, float t){
    float crest;
    vec2 pd = p + ripDisp(p, t, crest);

    vec4 gm = gridMask(pd, px);
    float line = gm.x;
    float glow = gm.y;
    float cross = gm.z;
    float core = gm.w;

    vec3 h = sphHit(pd);

    /* 底色：一间暗房间的墙，偏靛，四角几乎全黑（r9：回移植启动器色值） */
    vec3 col = vec3(0.028, 0.024, 0.052);

    /* 墙上的光：一条横向冷色渐变带（左紫罗兰 → 右冷蓝），叠几处冷紫热点，
       像灯光打在弧形墙上；全程无暖橙。 */
    float t01 = smoothstep(-0.52, 0.52, h.x);
    vec3 tint = mix(vec3(0.62, 0.27, 0.11), vec3(0.06, 0.075, 0.29), smoothstep(0.34, 0.80, t01));
    float fall = exp(-pow(abs(h.y) * 3.4, 2.0));
    /* 三处热点 + 很低的底光：暖区是一块块亮斑，不是均匀一片 */
    vec2 hd = h.xy + vec2(sin(t * 0.45) * 0.030, cos(t * 0.36) * 0.021);
    float h1 = exp(-length(vec2((hd.x + 0.46) * 5.0, (hd.y + 0.02) * 7.0)) * 2.0);
    float h2 = exp(-length(vec2((hd.x + 0.16) * 4.4, (hd.y - 0.10) * 6.2)) * 2.2);
    float h3 = exp(-length(vec2((hd.x + 0.02) * 5.2, (hd.y + 0.14) * 7.4)) * 2.4);
    float hot = (0.28 + 1.15 * h1 + 0.85 * h2 + 0.50 * h3) * (1.0 + 0.07 * sin(t * 0.52));
    col += tint * fall * hot;

    /* 右侧冷光单独补一笔，免得被暖光吃掉 */
    float cool = exp(-length(vec2((h.x - 0.36) * 3.6, (h.y - 0.04) * 5.4)) * 2.1);
    col += vec3(0.07, 0.08, 0.26) * cool * 0.90;

    /* 左右边缘再压一档，只有中间才是被照亮的区域 */
    col *= mix(0.55, 1.0, smoothstep(0.98, 0.50, abs(p.x)));

    /* 幽灵三角：三处极淡的轮廓，来自原站碎片 logo 的残影 */
    float tl = 0.0;
    tl += 1.0 - smoothstep(0.0, px * 2.4, abs(sdTri(pd - vec2(-0.74, 0.34), 0.20)));
    tl += 1.0 - smoothstep(0.0, px * 2.4, abs(sdTri(pd - vec2(0.50, 0.30), 0.14)));
    tl += 1.0 - smoothstep(0.0, px * 2.4, abs(sdTri(pd - vec2(0.30, -0.34), 0.12)));
    col += vec3(0.20, 0.17, 0.28) * clamp(tl, 0.0, 1.0) * 0.22;

    /* 暗角：光只在中间，四角吃掉 */
    float vig = smoothstep(1.18, 0.30, length(pd * vec2(0.80, 1.35)));
    col *= mix(0.16, 1.0, vig);

    /* 墙面脏污（低频） */
    float grime = bfbm(pd * 4.2 + vec2(0.0, t * 0.01));
    col *= 0.90 + 0.20 * grime;

    /* 严格按官方 alpha：主网格 = 白 0.5 × 0.2 × line → 0.10；IS_DARK 黑线 = 0.1 × 0.2 → 0.02；
       IS_THIN_LIGHT 细线 = 0.05 × 0.5 → 0.025（只用在远处的细网）。
       净效果 0.88C + 0.10，亮区线亮约两成、暗区线被 vig 压住。 */
    float lit = 0.22 + 0.78 * vig;
    col *= 1.0 - line * 0.02;
    col = mix(col, vec3(1.0), line * 0.10 * lit);
    col = mix(col, vec3(1.0), cross * 0.30 * lit);

    /* 荧幕质感：横向细扫描线，暗处看不见、亮处才显 */
    float py = pd.y / max(px, 0.00002);
    col *= 1.0 + sin(py * 3.10 + bn(pd * 24.0) * 6.0) * 0.050;
    col *= 1.0 + sin(py * 1.35) * 0.026;

    return col;
  }
`;
})();