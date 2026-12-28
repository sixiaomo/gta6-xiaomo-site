/* ------------------------------------------------------------------
   bgwall.js —— XINMO 介绍站首屏「拼贴墙 + 穹顶网格」背景（移植自参考站着色器）

   全部常量 / 着色器来自 .src/main.bundle.js（官方 Astro/Vite 产物）：
     noiseFrag$1      → 64×64 float 噪声渲染目标（3D simplex + 两级域扭曲）
     pattern1/2/3Frag → 三套色系图案（冷蓝云团 / 颗粒 / 紫青橙光场）
     bgQuadVert/Frag  → QuadTree 细分出来的弧形面板墙（采样图案 + 背景字标拼贴）
     gridVert/Frag    → 穹顶网格（半圆筒，白线 alpha 0.10）
     crossFrag        → 网格交点十字（白 alpha 0.30）
     createQuadTreeGeometry / BGQuadTree / sectionRotationSettings

   用法：
     wall.resize(w, h, dpr);          // css 像素 + 像素比
     wall.update(dt, t);              // 推进定时器并把噪声/图案渲进各自的 RT
     renderer.setRenderTarget(rt);
     renderer.render(wall.scene, wall.camera);
------------------------------------------------------------------ */
import * as THREE from "./vendor/three.module.js";

const GLSL_LIB =
  typeof window !== "undefined" && window.BG_LIB ? window.BG_LIB : "";

/* ==================================================================
   0. 着色器原文（从 bundle 抽取，去掉 works / hide 分支）
================================================================== */

/* 64×64 float 噪声：整个背景"一直在变"的唯一根源 */
const NOISE_FRAG = `
precision highp float;
uniform float uTime;
uniform float uScreenAspectRatio;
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
  vec4 p=permute(permute(permute(
      i.z+vec4(0.0,i1.z,i2.z,1.0))
    + i.y+vec4(0.0,i1.y,i2.y,1.0))
    + i.x+vec4(0.0,i1.x,i2.x,1.0));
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
  p0*=norm.x; p1*=norm.y; p2*=norm.z; p3*=norm.w;
  vec4 m=max(0.6-vec4(dot(x0,x0),dot(x1,x1),dot(x2,x2),dot(x3,x3)),0.0);
  m=m*m;
  return 42.0*dot(m*m,vec4(dot(p0,x0),dot(p1,x1),dot(p2,x2),dot(p3,x3)));
}
void main(void){
  float tn = uTime*0.1;
  float t  = uTime*0.1;
  vec2 aspUv = vUv*vec2(uScreenAspectRatio,1.0)-0.5;
  vec2 nuv = aspUv*0.5;
  float n1 = noise3D(vec3(nuv+1234.0, tn+0.0));
  float n2 = noise3D(vec3(nuv+5678.0, tn+10.0));
  vec2 uv = aspUv*0.6 + vec2(n1,n2)*0.7;
  vec4 col = vec4(0.0);
  col.x += noise3D(vec3(uv+1.0, t+0.0));
  col.y += noise3D(vec3(uv+2.0, t+1.0));
  col.z += noise3D(vec3(uv+3.0, t+2.0));
  col.w += noise3D(vec3(aspUv + noise3D(vec3(nuv+1234.0, 0.0)), t*0.05+3.0));
  col = col*0.5 + 0.5;
  gl_FragColor = col;
}
`;

const PATTERN_FRAG_HEAD = `
precision highp float;
uniform sampler2D uNoiseTex;
varying vec2 vUv;
float random(vec2 p){return fract(sin(dot(p.xy,vec2(12.9898,78.233)))*43758.5453);}
`;

/* 图案 1：冷蓝云团（resolutionRatio 0.3）—— pattern1Frag 原文（shaders/36.glsl，bundle 1019247 起） */
const PATTERN1_FRAG =
  PATTERN_FRAG_HEAD +
  `
void main(void){
  vec3 o = vec3(0.0);
  vec4 noise = texture2D(uNoiseTex, vUv);
  o.x += smoothstep(0.5,1.0,noise.x);
  o.y += smoothstep(0.2,1.0,noise.y);
  o.z += smoothstep(0.0,1.0,noise.z);
  o.xyz *= vec3(0.3,0.4,0.6)*2.0;   /* 原文：等于 vec3(0.6,0.8,1.2)，不改 */
  gl_FragColor = vec4(o,1.0);
}
`;

/* 图案 2：颗粒 / 雪花幕（resolutionRatio 0.8）—— pattern2Frag 原文（37.glsl），纯灰阶无色相 */
const PATTERN2_FRAG =
  PATTERN_FRAG_HEAD +
  `
void main(void){
  vec3 o = vec3(0.0);
  vec4 noise = texture2D(uNoiseTex, vUv);
  float w = fract(noise.w*9.0);
  w = step(0.5,w);
  o += w;
  gl_FragColor = vec4(o,1.0);
}
`;

/* 图案 3：紫 #5819FD / 冷青 #B2EDFF / 橙 #FD5F0C —— pattern3Frag 原文（38.glsl） */
const PATTERN3_FRAG =
  PATTERN_FRAG_HEAD +
  `
void main(void){
  vec3 o = vec3(0.0);
  vec4 noise = texture2D(uNoiseTex, vUv);
  vec3 c = vec3(0.34509803921568627,0.09803921568627451,0.9921568627450981)*vec3(0.6,0.6,1.0);   /* 紫 #5819FD，官方原样 */
  c = mix(c, vec3(0.6980392156862745,0.9294117647058824,1.0), smoothstep(0.5,0.9,noise.w));
  c = mix(c, vec3(0.9921568627450981,0.37254901960784315,0.047058823529411764), smoothstep(0.5,1.0,noise.y));
  o += c;
  gl_FragColor = vec4(o,1.0);
}
`;

/* 面板墙顶点：QuadTree 实例 → 半圆筒上的弧形面板 */
const WALL_VERT = `
attribute vec3 instancePosition;
attribute vec2 instanceScale;
attribute vec4 instanceID;
attribute float instanceDepth;
uniform float uTime;
uniform vec3 uScale;
uniform vec2 uFluid;
uniform float uUVShift;
uniform float uUVShiftPower;
uniform float uUVShiftHash;
uniform float uBlackOut;
uniform float uBlackOutHash;
uniform float uPatternSelect;
uniform float uPatternSelectType;
varying vec2 vUv;
varying vec2 vScreenUv;
varying vec2 vGlobalUv;
varying float vSideFace;
varying float vEmitSide;
varying float vBlackOut;
varying float vPatternSelect;
varying vec4 vInstanceID;
#define PI 3.14159265359
#define TPI 6.28318530718
#define HPI 1.57079632679
mat2 rotate(float rad){return mat2(cos(rad),sin(rad),-sin(rad),cos(rad));}
float random(vec2 p){return fract(sin(dot(p.xy,vec2(12.9898,78.233)))*43758.5453);}
float exponentialOut(float t){return t==1.0 ? t : 1.0-pow(2.0,-10.0*t);}
void main(void){
  vec3 pos = position;
  pos.xy *= 1.0 - 0.0012*pow(2.0, instanceDepth);
  pos.xy *= instanceScale;

  vPatternSelect = 0.0;
  if (uPatternSelectType == 0.0){
    vPatternSelect = step(0.5, uPatternSelect);
  } else if (uPatternSelectType == 1.0){
    vPatternSelect = uPatternSelect;   /* 官方为 step(instanceID.x,...)：逐块硬翻会出''一块紫一块蓝''，按配色口径改成整墙同步交叉 */
  } else {
    float fade = smoothstep(0.0,1.0, -(instancePosition.x+0.5) + uPatternSelect*2.0);
    fade = exponentialOut(fade);
    vPatternSelect = fade;
    pos.xz *= rotate(fade*TPI);
  }

  vec3 pos2 = pos + instancePosition;
  pos += instancePosition;

  float roundTheta = pos.x*PI;
  vec3 resultPos = pos;
  resultPos.x *= 0.0;
  resultPos.xz *= rotate(HPI);
  resultPos.z -= uScale.x*0.5;
  resultPos.y *= uScale.y*1.5;
  resultPos.xz *= rotate(-roundTheta);

  gl_Position = projectionMatrix * modelViewMatrix * vec4(resultPos,1.0);

  vSideFace = abs(normal.z);
  vEmitSide = length(uFluid);
  vUv = uv;
  vGlobalUv = instancePosition.xy + 0.5 + (uv-0.5)*instanceScale;

  vec4 screenUVMVPosition = modelViewMatrix * vec4(pos2*0.5, 1.0);
  vec4 screenUVScreenPosition = projectionMatrix * screenUVMVPosition;
  vScreenUv = screenUVScreenPosition.xy/screenUVScreenPosition.w*0.5+0.5;

  float shiftUvHash = floor(uUVShiftHash*5.0)/5.0;
  vec2 us = vec2(random(instanceID.xy+shiftUvHash), random(instanceID.xy+shiftUvHash+10.0))-0.5;
  us *= uUVShiftPower * step(random(instanceID.xy+shiftUvHash), uUVShift);
  vScreenUv += us;

  float blackOutHash = floor(uBlackOutHash*5.0)/5.0;
  vBlackOut = step(random(instanceID.xy+blackOutHash), uBlackOut);

  vInstanceID = instanceID;
}
`;

/* 面板墙片元：图案混合 + 背景字标拼贴 + 点阵网屏 + 全局暗角 */
const WALL_FRAG = `
precision highp float;
uniform float uTime;

uniform sampler2D uPatternCurrent;
uniform sampler2D uPatternNext;

uniform sampler2D uLogoTex;      /* logo-xinmo：稀疏剪影用 */
uniform vec2  uScreenRes;
uniform float uAspect;
uniform float uLogoDisplayType;  /* 官方 bgQuadFrag：0/1/2 三套拼贴，JS 每 ~1 s 随机换 */
uniform float uLogoRatio;
uniform float uSeedA;
uniform float uSeedB;
uniform float uWordFade;

uniform float uGain;
varying vec2 vUv;
varying vec2 vScreenUv;
varying vec2 vGlobalUv;
varying float vSideFace;
varying float vEmitSide;
varying float vBlackOut;
varying float vPatternSelect;
varying vec4 vInstanceID;
#define PI 3.14159265359
#define TPI 6.28318530718
#define HPI 1.57079632679

float hash21(vec2 p){
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main(void){
  vec4 o = vec4(0.0,0.0,0.0,1.0);

  /* 图案按屏幕 uv 采样（官方 vScreenUv）：整面一起换，不再按块切换 */
  vec4 pat1 = texture2D(uPatternCurrent, vScreenUv);
  vec4 pat2 = texture2D(uPatternNext, vScreenUv);
  o.xyz = mix(pat1.xyz, pat2.xyz, vPatternSelect);
  o.xyz *= (1.0 - vBlackOut);

  /* ===== 官方 bgQuadFrag 的 logo 段，逐字照抄（bundle 偏移见行尾注释）=====
     唯一改动：uLogoTex 换成 assets/logo-xinmo.png，1204:250 = 官方字面值，比例不用改 */
  vec2 logoUv = vScreenUv;                                          /* 1028098 */
  if (uLogoDisplayType == 0.0) {                                    /* 1028120 */
    logoUv = vGlobalUv;
    logoUv -= 0.5;
    logoUv.y *= 1204.0/250.0;                                       /* 1028175 */
    logoUv *= 1.0;
    logoUv += 0.5;
    vec2 tileUv = logoUv.xy * 2.0;
    tileUv.x += sin(floor(tileUv.y)*3.0 + uTime)*0.1;               /* 1028222：每行按 sin 摆 ±0.1 */
    logoUv = fract(tileUv)*1.3;
  } else if (uLogoDisplayType == 1.0) {                             /* 1028324 */
    logoUv = vGlobalUv;
    logoUv -= 0.5;
    logoUv.y *= 1204.0/250.0;
    logoUv *= 1.1;                                                  /* 1028402 */
    logoUv += 0.5;
    vec2 tileUv = logoUv.xy * 1.0;
    tileUv.x += uTime*0.05*sign(floor(tileUv.y));                    /* 1028452：sign(行号) 决定左右 → 奇左偶右 */
    logoUv = fract(tileUv)*1.0;
    if (abs(floor(tileUv.y)) < 0.5) { logoUv = vec2(0.0); }           /* 1028520：只留中间那一行 */
  } else if (uLogoDisplayType == 2.0) {                             /* 1028573 */
    logoUv = vUv;
    logoUv -= 0.5;
    logoUv.x /= 1204.0/250.0;
    logoUv += 0.5;
    logoUv.y -= uTime*0.5*vInstanceID.x;                            /* 1028657：每块各自竖向滚动 */
    logoUv.y = fract(logoUv.y);
    logoUv -= 0.5;
    logoUv *= 1.3 + vInstanceID.z*5.0;                              /* 1028728 */
    logoUv += 0.5;
    logoUv.x -= 0.38;                                               /* 1028770 */
    if (logoUv.x > 0.23 || logoUv.x < 0.00 || logoUv.y > 1.0 || logoUv.y < 0.0 || vInstanceID.y < 0.0) { logoUv = vec2(0.0); }
  }
  vec4 logo = texture2D(uLogoTex, logoUv);
  float logoW = step(0.5, logo.w)*step(0.0, logoUv.y)*step(logoUv.y, 1.0);   /* 1028921 */
  o.xyz += logoW*0.2;                                               /* 1028988（官方 *0.2*(1.0-wtVisibility)，我们无 worksTitle → 1.0） */

  /* ===== 官方收尾顺序，一字不改 ===== */
  o.xyz *= smoothstep(1.9, 0.1, length(vUv-0.5));                   /* 1030008 面板中心高光 */
  float dotw = smoothstep(0.5, 0.2, length(fract(vGlobalUv.xy*1800.0*vec2(1.0,1.0)*0.23)-0.5));  /* 1030127 点阵网屏 */
  dotw = mix(dotw, 1.0, 0.6)*0.9;
  o.xyz *= dotw;
  o.xyz *= smoothstep(0.55, 0.05, length(vGlobalUv-0.5));            /* 1030255 全局暗角 */
  o.xyz *= vSideFace;                                                /* 1030306 */
  o.xyz += (1.0-vSideFace)*0.8*vEmitSide*mix(0.05, 1.0, 1.0);        /* turnOff 恒 1（uHideQuad 官方也没人 animate） */
  o.xyz *= 0.5 * 0.68;   /* 1030398 官方 0.5；×0.68 是观感收口：大面积近黑，颜色只在中间薄薄一层 */



  gl_FragColor = o;
}
`;

/* 穹顶网格：解析半圆筒映射（与官方 gridVert 等价），带水波位移 */
const GRID_VERT = `
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

const GRID_FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uAspect;
uniform float uTime;
uniform vec3 uScale;
uniform vec2 uGrid;
uniform vec2 uFluid;
uniform float uLineAlpha;
uniform float uCrossAlpha;
uniform float uDbg;
uniform float uTanH;
uniform float uCamZ;
varying vec2 vUv;
#define PI 3.14159265359

${GLSL_LIB}

/* 屏幕坐标 p（单位：半屏高，y 向上）→ 墙上 uv（u = 经度，v = 高度） */
vec2 wallUv(vec2 p){
  vec3 d = normalize(vec3(p*2.0*uTanH, -1.0));
  float R = uScale.x*0.5;
  float a = d.x*d.x + d.z*d.z;
  float b = 2.0*uCamZ*d.z;
  float c = uCamZ*uCamZ - R*R;
  /* 相机在筒外（camZ > R），近根会打到筒的"背面"，必须取远根才是这面墙 */
  float t = (-b + sqrt(max(b*b-4.0*a*c, 1e-6)))/(2.0*a);
  vec3 h = d*t;
  h.z += uCamZ;
  return vec2(atan(-h.x,-h.z)/PI + 0.5, h.y/(uScale.y*1.5) + 0.5);
}
void main(void){
  vec2 su = gl_FragCoord.xy/uRes;
  vec2 p = (su - 0.5)*vec2(uAspect, 1.0);

  float crest;
  vec2 dsp = ripDisp(p, uTime, crest);
  vec2 w = wallUv(p + dsp);

  vec2 gridUv = w*uGrid;
  gridUv.y -= uScroll*1.5;

  float lineThreshold = 0.478;
  float line = smoothstep(lineThreshold, 0.5, abs(fract(gridUv.x)-0.5));
  line = max(line, smoothstep(lineThreshold, 0.5, abs(fract(gridUv.y)-0.5)));

  /* 交点十字：每 8 格一个，臂长 0.12 格、臂宽约 1.5px */
  vec2 bc = (fract(gridUv/8.0) - 0.5)*8.0;
  float ax = 1.0 - smoothstep(0.010, 0.028, abs(bc.x));
  float ay = 1.0 - smoothstep(0.010, 0.028, abs(bc.y));
  float bx = 1.0 - smoothstep(0.100, 0.160, abs(bc.y));
  float by = 1.0 - smoothstep(0.100, 0.160, abs(bc.x));
  float cross = max(ax*bx, ay*by);

  vec3 col = vec3(1.0);
  col.xy -= uFluid*0.005;

  float aLine = line*uLineAlpha;
  float aCross = cross*uCrossAlpha;
  gl_FragColor = vec4(col, max(aLine, aCross));
  if (uDbg > 0.5) gl_FragColor = vec4(fract(gridUv.x), fract(gridUv.y), 0.0, 1.0);
}
`;

/* ==================================================================
   1. QuadTree 面板几何（官方 createQuadTreeGeometry 原样）
================================================================== */
function createQuadTreeGeometry() {
  const base = new THREE.BoxGeometry(1, 1, 0.005, 4, 4, 1);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", base.getAttribute("position"));
  geo.setAttribute("uv", base.getAttribute("uv"));
  geo.setAttribute("normal", base.getAttribute("normal"));
  geo.setIndex(base.getIndex());
  base.dispose();

  const pos = [];
  const scl = [];
  const ids = [];
  const dep = [];
  const MAX_D = 3;

  const rec = (x, y, d) => {
    const s = 1 / Math.pow(2, d);
    if ((d > 2 && Math.random() < 0.5) || d > MAX_D) {
      pos.push(x, y, 0);
      scl.push(s, s);
      ids.push(Math.random(), Math.random(), Math.random(), Math.random());
      dep.push(d);
      return;
    }
    for (let iy = 0; iy < 2; iy++) {
      for (let ix = 0; ix < 2; ix++) {
        const ox = (ix * 2 - 1) * 0.5;
        const oy = (iy * 2 - 1) * 0.5;
        rec(x + (ox * s) / 2, y + (oy * s) / 2, d + 1);
      }
    }
  };
  rec(0, 0, 0);

  const n = dep.length;
  geo.setAttribute("instancePosition", new THREE.InstancedBufferAttribute(new Float32Array(pos), 3));
  geo.setAttribute("instanceScale", new THREE.InstancedBufferAttribute(new Float32Array(scl), 2));
  geo.setAttribute("instanceID", new THREE.InstancedBufferAttribute(new Float32Array(ids), 4));
  geo.setAttribute("instanceDepth", new THREE.InstancedBufferAttribute(new Float32Array(dep), 1));
  geo.instanceCount = n;
  return geo;
}

/* ==================================================================
   2. 小工具：缓动补间
================================================================== */
const Ease = {
  linear: (t) => t,
  outCubic: (t) => 1 - Math.pow(1 - t, 3)
};

/* 图案参数（官方 BGQuadTreePatterns 的三套 userData.param，字面值原样） */
const PATTERN_PARAMS = [
  { blackOut: 0, blackOutRandom: 0, blackOutInterval: 1, blackOutIntervalRandom: 0, uvShift: 0, uvShiftRandom: 0, uvShiftInterval: 0.2, uvShiftIntervalRandom: 0.5 },
  { blackOut: 0, blackOutRandom: 0.5, blackOutInterval: 1, blackOutIntervalRandom: 0, uvShift: 0.5, uvShiftRandom: 0, uvShiftInterval: 0.1, uvShiftIntervalRandom: 5 },
  { blackOut: 0, blackOutRandom: 0.5, blackOutInterval: 1, blackOutIntervalRandom: 0, uvShift: 0.5, uvShiftRandom: 0, uvShiftInterval: 0.1, uvShiftIntervalRandom: 5 }
];

const PATTERN_RATIO = [0.3, 0.8, 0.8];

/* ==================================================================
   3. BgWall
================================================================== */
export class BgWall {
  constructor({ renderer, sparseLogoUrl = new URL("./assets/logo-xinmo.png", import.meta.url).href } = {}) {
    this.sparseLogoUrl = sparseLogoUrl;
    this.renderer = renderer;
    this.time = 0;

    /* ---------- 相机：官方 basePos (0,0,10) / baseFov = 35 + 18/aspect ---------- */
    this.camera = new THREE.PerspectiveCamera(45, 1, 0.1, 1000);
    this.camera.position.set(0, 0, 10);
    this.baseFov = 45;
    this.kvZoom = 1;
    this.kvTarget = 1;
    /* 验收口径：1660 宽下竖线约 32 列。uGrid 由可见跨度反推，不写死 */
    this.uGridCols = 32;

    this.scene = new THREE.Scene();

    /* ---------- 正交小场景：渲染噪声 / 图案 RT ---------- */
    this.rtCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 2);
    this.rtScene = new THREE.Scene();
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.MeshBasicMaterial());
    this.quad.visible = false;
    this.rtScene.add(this.quad);

    /* ---------- 噪声 RT：64×64 float ---------- */
    this.noiseRT = new THREE.WebGLRenderTarget(64, 64, {
      type: THREE.FloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping,
      wrapT: THREE.RepeatWrapping,
      depthBuffer: false,
      stencilBuffer: false,
      generateMipmaps: false
    });
    this.noiseMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uScreenAspectRatio: { value: 1 }
      },
      vertexShader: GRID_VERT,
      fragmentShader: NOISE_FRAG,
      depthTest: false,
      depthWrite: false
    });
    this.noiseMesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.noiseMat);
    this.noiseScene = new THREE.Scene();
    this.noiseScene.add(this.noiseMesh);

    /* ---------- 三套图案 RT ---------- */
    this.patternRts = [];
    this.patternScenes = [];
    this.patternMats = [];
    [PATTERN1_FRAG, PATTERN2_FRAG, PATTERN3_FRAG].forEach((frag) => {
      const rt = new THREE.WebGLRenderTarget(2, 2, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
        generateMipmaps: false
      });
      const mat = new THREE.ShaderMaterial({
        uniforms: {
          uNoiseTex: { value: this.noiseRT.texture }
        },
        vertexShader: GRID_VERT,
        fragmentShader: frag,
        depthTest: false,
        depthWrite: false
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
      const sc = new THREE.Scene();
      sc.add(mesh);
      this.patternRts.push(rt);
      this.patternScenes.push(sc);
      this.patternMats.push(mat);
    });


    /* ---------- 字标贴图：整串（稀疏剪影）+ 单字 M（动画层） ---------- */
    const loader = new THREE.TextureLoader();
    const loadWord = (url, ratio) => {
      const tex = loader.load(url, (x) => {
        x.colorSpace = THREE.SRGBColorSpace;
        x.minFilter = THREE.LinearMipmapLinearFilter;
        x.magFilter = THREE.LinearFilter;
        x.anisotropy = renderer.capabilities.getMaxAnisotropy();
        if (x.image && x.image.height) {
          this.uniforms.uLogoRatio.value = x.image.width / x.image.height;   /* 贴图自身比例，与分辨率无关 */
        }
      });
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      return tex;
    };

    /* ---------- 墙的 uniform ---------- */
    this.uniforms = {
      uTime: { value: 0 },
      uScale: { value: new THREE.Vector3(1, 1, 1) },
      uFluid: { value: new THREE.Vector2(0, 0) },
      uUVShift: { value: 0 },
      uUVShiftPower: { value: 0 },
      uUVShiftHash: { value: 0 },
      uBlackOut: { value: 0 },
      uBlackOutHash: { value: 0 },
      uPatternSelect: { value: 1 },
      uPatternSelectType: { value: 0 },
      uPatternCurrent: { value: this.patternRts[0].texture },
      uPatternNext: { value: this.patternRts[0].texture },

      uLogoTex: { value: loadWord(sparseLogoUrl, 4.8) },
      uScreenRes: { value: new THREE.Vector2(1, 1) },
      uAspect: { value: 1 },
      uLogoRatio: { value: 1204 / 250 },
      uSeedA: { value: Math.random() * 100 },
      uSeedB: { value: Math.random() * 100 },
      uWordFade: { value: 0 },

      /* 官方：uLogoDisplayType 初值随机 0/1/2，之后跟着 blackOut 定时器每 ~1 s 重抽 */
      uLogoDisplayType: { value: Math.floor(Math.random() * 3) },

      uGain: { value: 0.22 }
    };

    this.wallMat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: WALL_VERT,
      fragmentShader: WALL_FRAG,
      transparent: true,
      depthWrite: false,
      depthTest: false
    });

    this.geoList = [
      createQuadTreeGeometry(),
      createQuadTreeGeometry(),
      createQuadTreeGeometry(),
      createQuadTreeGeometry()
    ];
    this.wall = new THREE.Mesh(this.geoList[0], this.wallMat);
    this.wall.frustumCulled = false;
    this.wall.renderOrder = -1000;
    this.scene.add(this.wall);

    /* ---------- 穹顶网格（全屏 quad，解析映射） ---------- */
    this.gridUniforms = {
      uRes: { value: new THREE.Vector2(1, 1) },
      uAspect: { value: 1 },
      uTime: { value: 0 },
      uTanH: { value: 0.4 },
      uCamZ: { value: 10 },
      uScale: { value: this.uniforms.uScale.value },
      uGrid: { value: new THREE.Vector2(36, 36) },
      uFluid: { value: this.uniforms.uFluid.value },
      uLineAlpha: { value: 0.055 },
      uCrossAlpha: { value: 0.16 },
      uDbg: { value: 0 },
      uUvDbg: { value: 0 },
      uRip: { value: Array.from({ length: 8 }, () => new THREE.Vector3(0, 0, -1)) },
      uScroll: { value: 0 }
    };
    this.gridMat = new THREE.ShaderMaterial({
      uniforms: this.gridUniforms,
      vertexShader: GRID_VERT,
      fragmentShader: GRID_FRAG,
      transparent: true,
      depthTest: false,
      depthWrite: false
    });
    this.grid = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.gridMat);
    this.grid.frustumCulled = false;
    this.grid.renderOrder = -999;
    this.scene.add(this.grid);

    /* ---------- 状态 ---------- */
    this._tweens = [];
    this._patternIndex = 0;
    this._patternCurrent = 0;
    this._patternNext = 0;
    this._nextChange = 0.6;
    /* 字标稀疏层：3~5s 换一套随机分布，0.9s 交叉溶解 */
    this._wordCycle = 3 + Math.random() * 2;
    this._wordFadeT = 0;
    this._wordFading = false;
    this._nextOrg = 1.2;
    this._nextShift = 0.3;
    this._geoSlot = -1;
    this._fluid = { x: 0, y: 0, tx: 0, ty: 0, px: 0, py: 0, has: false };

    this._bindPointer();
  }

  /* 鼠标速度 → uFluid（官方 StableFluids 的等价物：网格色散 + 面板侧光） */
  _bindPointer() {
    this._onMove = (e) => {
      const f = this._fluid;
      if (f.has) {
        /* 相对量：位移按屏幕高的比例折算，换分辨率速度手感一致 */
        f.tx += ((e.clientX - f.px) * 1.45) / Math.max(1, window.innerHeight);
        f.ty += ((e.clientY - f.py) * 1.45) / Math.max(1, window.innerHeight);
      }
      f.px = e.clientX;
      f.py = e.clientY;
      f.has = true;
    };
    window.addEventListener("pointermove", this._onMove, { passive: true });
  }

  _tween(name, to, dur, ease = Ease.linear) {
    const u = this.uniforms[name];
    if (!u) return;
    this._tweens = this._tweens.filter((tw) => tw.u !== u);
    this._tweens.push({ u, from: u.value, to, t: 0, dur: Math.max(dur, 1e-4), ease });
  }

  _applyTweens(dt) {
    for (const tw of this._tweens) {
      tw.t += dt;
      const k = Math.min(tw.t / tw.dur, 1);
      tw.u.value = tw.from + (tw.to - tw.from) * tw.ease(k);
    }
    this._tweens = this._tweens.filter((tw) => tw.t < tw.dur);
  }

  /* 换图案：随机挑一个 ≠ 当前，时长 [0, 0.3, 3]（离开 kv 强制硬切） */
  _changePattern() {
    let next = this._patternIndex;
    while (this.patternRts.length > 1 && next === this._patternIndex) {
      next = Math.floor(Math.random() * this.patternRts.length);
    }
    this._patternCurrent = this._patternNext;
    this._patternNext = next;
    this._patternIndex = next;
    this.uniforms.uPatternCurrent.value = this.patternRts[this._patternCurrent].texture;
    this.uniforms.uPatternNext.value = this.patternRts[this._patternNext].texture;

    /* 官方三种切换：0 硬切 / 1 按面板随机顺序逐个翻 / 2 从左到右扫过（扫过时面板转一圈）
       时长取官方那档 [0, 0.3, 3]；离开 kv 段强制硬切 */
    let type = Math.floor(Math.random() * 3);   /* 官方 1039xxx：0 硬切 / 1 逐块 / 2 扫过；不再在 home 强制 0 */
    const dur = [0, 0.3, 3][type];
    this.uniforms.uPatternSelectType.value = type;
    this.uniforms.uPatternSelect.value = 0;
    this._tween("uPatternSelect", 1, dur);
    return dur;
  }

  setKv(kv) {
    this.kvTarget = kv ? 1 : 0;
  }

  resize(cssW, cssH, dpr = 1) {
    const w = Math.max(1, Math.floor(cssW * dpr));
    const h = Math.max(1, Math.floor(cssH * dpr));
    const aspect = cssW / Math.max(1, cssH);

    this.baseFov = 35 + 18 / aspect;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();

    /* uScale 用官方 baseFov / basePos 算，不随 kv 缩放变化 */
    const m = 2 * 10 * Math.tan((this.baseFov * Math.PI) / 360);
    const g = m * aspect;
    const s = Math.max(m, g);
    this.uniforms.uScale.value.set(s, s, 1);

    this.gridUniforms.uRes.value.set(w, h);
    this.gridUniforms.uAspect.value = aspect;

    this.uniforms.uScreenRes.value.set(w, h);
    this.uniforms.uAspect.value = aspect;

    this.noiseMat.uniforms.uScreenAspectRatio.value = aspect;

    /* 图案分辨率：官方 场景分辨率 × 0.5 × resolutionRatio */
    const bw = Math.max(2, Math.floor(w * 0.5));
    const bh = Math.max(2, Math.floor(h * 0.5));
    PATTERN_RATIO.forEach((r, i) => {
      this.patternRts[i].setSize(
        Math.max(2, Math.floor(bw * r)),
        Math.max(2, Math.floor(bh * r))
      );
    });

    this.refitGrid();
  }

  /* 屏幕左右边缘各自打在筒壁上的经度差（和着色器 wallUv 同一套解算）。
     uGrid 是"整圈 uv"的单位数，可见跨度随 aspect/半径变，所以按跨度反推，
     保证任何窗口宽度下竖线都稳定在 uGridCols 列 */
  visibleUSpan() {
    const asp = this.gridUniforms.uAspect.value;
    const tanH = this.gridUniforms.uTanH.value;
    const camZ = this.gridUniforms.uCamZ.value;
    const R = this.uniforms.uScale.value.x * 0.5;
    const uAt = (sx) => {
      let dx = (sx - 0.5) * asp * 2 * tanH;
      const dz = -1;
      const L = Math.hypot(dx, dz);
      dx /= L;
      const nz = dz / L;
      const a = dx * dx + nz * nz;
      const b = 2 * camZ * nz;
      const c = camZ * camZ - R * R;
      const t = (-b + Math.sqrt(Math.max(b * b - 4 * a * c, 1e-9))) / (2 * a);
      const hx = dx * t;
      const hz = nz * t + camZ;
      return Math.atan2(-hx, -hz) / Math.PI + 0.5;
    };
    return Math.abs(uAt(1) - uAt(0));
  }

  refitGrid() {
    const span = this.visibleUSpan();
    if (!span || !isFinite(span)) return;
    const n = this.uGridCols / span;
    this.gridUniforms.uGrid.value.set(n, n);
  }

  update(dt, t) {
    this.time = t;
    this.uniforms.uTime.value = t;

    /* kv 镜头：fov -4°、z 后撤 0.5，1s 动画 */
    this.kvZoom += (this.kvTarget - this.kvZoom) * Math.min(1, dt * 3.2);
    const fov = this.baseFov - this.kvZoom * 4;
    this.camera.fov = fov;
    this.camera.position.z = 10 - this.kvZoom * 0.5;
    this.camera.updateProjectionMatrix();

    this.gridUniforms.uTanH.value = Math.tan((fov * Math.PI) / 360);
    this.gridUniforms.uCamZ.value = this.camera.position.z;
    this.refitGrid();

    /* 定时器（官方全部用 setTimeout，这里换成时间累加，重载即清） */
    this._nextShift -= dt;
    this._nextOrg -= dt;
    this._nextChange -= dt;

    if (this._nextChange <= 0) {
      const dur = this._changePattern();
      this._nextChange = Math.random() + dur + 1;
    }
    /* 字标稀疏层换相：新一套随机进 B，A→B 溶解完再把 B 提为 A */
    this._wordCycle -= dt;
    if (this._wordCycle <= 0 && !this._wordFading) {
      this.uniforms.uSeedB.value = Math.random() * 100;
      this._wordFadeT = 0;
      this._wordFading = true;
      this._wordCycle = 3 + Math.random() * 2;
    }
    if (this._wordFading) {
      this._wordFadeT += dt;
      const f = Math.min(1, this._wordFadeT / 0.9);
      this.uniforms.uWordFade.value = f * f * (3 - 2 * f);
      if (f >= 1) {
        this.uniforms.uSeedA.value = this.uniforms.uSeedB.value;
        this.uniforms.uWordFade.value = 0;
        this._wordFading = false;
      }
    }

    if (this._nextShift <= 0) {
      const p = PATTERN_PARAMS[this._patternNext] || PATTERN_PARAMS[0];
      /* 逐面板整块错位：强度按图案参数走（p2/p3 = 0.5），
         power 在 0.8s 内 easeOutCubic 到新随机值 → 是"滑到位"不是瞬间跳 */
      this.uniforms.uUVShift.value = p.uvShift + p.uvShiftRandom * Math.random();
      this._tween("uUVShiftPower", Math.random(), 0.8, Ease.outCubic);
      this._tween("uUVShiftHash", Math.random(), 0.3);
      this._nextShift = p.uvShiftInterval + p.uvShiftIntervalRandom * Math.random();
    }
    if (this._nextOrg <= 0) {
      const p = PATTERN_PARAMS[this._patternNext] || PATTERN_PARAMS[0];
      /* 官方：每次 blackOut 定时器触发时重抽一次 logo 拼贴类型（≈1 s 一次） */
      this.uniforms.uLogoDisplayType.value = Math.floor(Math.random() * 3);
      /* 逐面板整块短暂熄灭 */
      this.uniforms.uBlackOut.value = p.blackOut + p.blackOutRandom * Math.random();
      this._tween("uBlackOutHash", Math.random(), 0.3);
      this._nextOrg = p.blackOutInterval + p.blackOutIntervalRandom * Math.random();
    }
    this._applyTweens(dt);

    /* 几何体每 4 秒换一套（官方只在 kv 换） */
    if (this.kvTarget > 0.5 && Math.floor(t / 4) !== this._geoSlot) {
      this._geoSlot = Math.floor(t / 4);
      const next = this.geoList[Math.floor(Math.random() * this.geoList.length)];
      if (next !== this.wall.geometry) this.wall.geometry = next;
    }

    /* 流体：鼠标速度衰减 */
    const f = this._fluid;
    f.x += (f.tx - f.x) * Math.min(1, dt * 10);
    f.y += (f.ty - f.y) * Math.min(1, dt * 10);
    f.tx *= Math.pow(0.02, dt);
    f.ty *= Math.pow(0.02, dt);
    /* 只保留归一化后的速度（f.x/f.y 已按屏高折算），不再乘 8：×8 会把侧光顶到 0.8，
       整排面板被点亮成白块，是之前''色块乱''的主因之一 */
    this.uniforms.uFluid.value.set(
      Math.max(-0.35, Math.min(0.35, f.x)),
      Math.max(-0.35, Math.min(0.35, f.y))
    );

    this.gridUniforms.uTime.value = t;
    this.noiseMat.uniforms.uTime.value = t;

    /* ---- 把噪声 / 图案渲进各自的 RT（每帧重算，这是"不重复"的根源） ---- */
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    r.setRenderTarget(this.noiseRT);
    r.clear();
    r.render(this.noiseScene, this.rtCam);

    const idx = [this._patternCurrent, this._patternNext];
    for (const i of new Set(idx)) {
      r.setRenderTarget(this.patternRts[i]);
      r.clear();
      r.render(this.patternScenes[i], this.rtCam);
    }
    r.setRenderTarget(prevTarget);
  }

  setRipples(arr) {
    const u = this.gridUniforms.uRip.value;
    for (let i = 0; i < 8; i++) u[i].set(arr[i * 3], arr[i * 3 + 1], arr[i * 3 + 2]);
  }

  setScroll(v) {
    this.gridUniforms.uScroll.value = v;
  }

  dispose() {
    window.removeEventListener("pointermove", this._onMove);
    this.geoList.forEach((g) => g.dispose());
    this.wallMat.dispose();
    this.gridMat.dispose();
    this.noiseMat.dispose();
    this.patternMats.forEach((m) => m.dispose());
    this.noiseRT.dispose();
    this.patternRts.forEach((rt) => rt.dispose());
  }
}
