/* ------------------------------------------------------------------
   XINMO 7.0 立体 X 标识（等价重建，移植自启动器 js/hero.js）
   - 几何：照搬 hero.js buildXGeometry() 的胶囊交叉轮廓 + 挤出/倒角参数；
   - 材质：envmap 六面反射（复用 /common/xm/assets/envmap，与启动器逐字节一致）+
     清漆/透射/虹彩，白色背面壳描边（hero.js makeShellGeo，offset 0.006）；
   - 机位/拟合：照搬 hero.js 的 fov=35+18/aspect-4、camZ=9.5、X z=4.0、
     目标占屏高 0.65、中心 (0.5, 0.485)；基准姿态 baseRot=(-0.02,-0.10,0.045)；
   - 交互：KV 档无自转，仅指针视差 + 轻微呼吸摆动（hero.js KV baseRotationSpeed=0）。
   说明：启动器原版是自定义玻璃折射 shader（折射整张背景+字标离屏纹理），
   本复刻用 Three.js MeshPhysicalMaterial 的透射/清漆/虹彩等价还原观感，未搬 84KB
   的离屏 RT/流体速度场链路；形态、反射来源、机位节奏与原版一致。
------------------------------------------------------------------ */
import * as THREE from "./vendor/three.module.js";

const canvas = document.getElementById("xm-x-canvas");
if (!canvas) throw new Error("xm-x canvas missing");

const host = document.documentElement;

const CAM_Z = 9.5;
const X_Z = 4.0;
const X_TARGET_H = 0.65;
const X_CENTER_X = 0.5;
const X_CENTER_Y = 0.485;

const renderer = new THREE.WebGLRenderer({
  canvas,
  antialias: true,
  alpha: true,
  powerPreference: "high-performance"
});
renderer.setClearColor(0x000000, 0);
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const persp = new THREE.PerspectiveCamera(38, 1, 0.1, 200);
persp.position.set(0, 0, CAM_Z);

/* envmap 六面（与启动器同一份素材） */
const cube = new THREE.CubeTextureLoader().setPath(new URL("./assets/envmap/", import.meta.url).href).load([
  "px.png", "nx.png", "py.png", "ny.png", "pz.png", "nz.png"
]);
cube.colorSpace = THREE.SRGBColorSpace;
scene.environment = cube;

/* 程序几何：胶囊交叉 X（hero.js buildXGeometry 原样搬） */
function buildXGeometry() {
  const w = 0.135;
  const L = 1.20;
  const cr = w * 0.30;

  const s = new THREE.Shape();
  s.moveTo(-w, L - w);
  s.absarc(0, L - w, w, Math.PI, 0, true);
  s.lineTo(w, w + cr);
  s.absarc(w + cr, w + cr, cr, Math.PI, Math.PI * 1.5, false);
  s.lineTo(L - w, w);
  s.absarc(L - w, 0, w, Math.PI / 2, -Math.PI / 2, true);
  s.lineTo(w + cr, -w);
  s.absarc(w + cr, -w - cr, cr, Math.PI / 2, Math.PI, false);
  s.lineTo(w, -L + w);
  s.absarc(0, -L + w, w, 0, Math.PI, true);
  s.lineTo(-w, -w - cr);
  s.absarc(-w - cr, -w - cr, cr, 0, Math.PI / 2, false);
  s.lineTo(-L + w, -w);
  s.absarc(-L + w, 0, w, -Math.PI / 2, -Math.PI * 1.5, true);
  s.lineTo(-w - cr, w);
  s.absarc(-w - cr, w + cr, cr, -Math.PI / 2, 0, false);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.36,
    bevelEnabled: true,
    bevelThickness: 0.05,
    bevelSize: 0.046,
    bevelSegments: 6,
    curveSegments: 14
  });
  geo.rotateZ(Math.PI / 4);
  geo.scale(0.86, 1.0, 1.0);
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

const aGeo = buildXGeometry();

const aMat = new THREE.MeshPhysicalMaterial({
  /* 玻璃/镀铬：基底近白偏冷蓝紫，靠 envmap + 虹彩出蓝紫彩虹反光，
     清漆出亮边；透射只留一点让内腔半透（SwiftShader 下透射过强会近乎不可见）。 */
  color: 0x9aa6dd,
  metalness: 0.24,
  roughness: 0.09,
  clearcoat: 1.0,
  clearcoatRoughness: 0.05,
  transmission: 0.32,
  thickness: 0.75,
  ior: 1.5,
  attenuationColor: new THREE.Color(0x5d66d8),
  attenuationDistance: 1.5,
  emissive: new THREE.Color(0x2a3180),
  emissiveIntensity: 0.28,
  iridescence: 1.0,
  iridescenceIOR: 1.3,
  iridescenceThicknessRange: [120, 420],
  envMapIntensity: 1.3,
  transparent: true,
  opacity: 0.95,
  side: THREE.FrontSide
});

const aMesh = new THREE.Mesh(aGeo, aMat);

/* 白色描边壳：背面沿法线外扩 0.006（hero.js makeShellGeo） */
function makeShellGeo(g) {
  const sg = g.clone();
  const sp = sg.attributes.position;
  const sn = sg.attributes.normal;
  const off = 0.0100;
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
}
const shellMat = new THREE.MeshBasicMaterial({
  color: 0xffffff,
  side: THREE.BackSide,
  transparent: true,
  opacity: 0.95,
  depthWrite: false,
  toneMapped: false
});
const aShell = new THREE.Mesh(makeShellGeo(aGeo), shellMat);
aShell.renderOrder = 1;
aMesh.renderOrder = 1;
aMesh.add(aShell);

const baseRot = new THREE.Euler(-0.02, -0.10, 0.045);
aMesh.rotation.copy(baseRot);
scene.add(aMesh);

/* 补光：主光 + 紫/蓝/青多色轮廓光，边缘出彩虹色散高光 */
const key = new THREE.DirectionalLight(0xffffff, 1.4);
key.position.set(2, 3, 4);
scene.add(key);
const rimPurple = new THREE.DirectionalLight(0x9a6bff, 1.1);
rimPurple.position.set(-3, 1, -2);
scene.add(rimPurple);
const rimBlue = new THREE.DirectionalLight(0x66aaff, 0.9);
rimBlue.position.set(3, -1, -2);
scene.add(rimBlue);
const rimCyan = new THREE.DirectionalLight(0x7fe8ff, 0.6);
rimCyan.position.set(0, -3, 2);
scene.add(rimCyan);

const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
window.addEventListener("pointermove", (e) => {
  pointer.tx = (e.clientX / window.innerWidth - 0.5) * 2;
  pointer.ty = (e.clientY / window.innerHeight - 0.5) * 2;
});

function fit() {
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  const dpr = Math.max(0.5, Math.min(window.devicePixelRatio || 1, 1.6));
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  canvas.style.width = w + "px";
  canvas.style.height = h + "px";

  persp.aspect = w / h;
  persp.fov = 35 + 18 / persp.aspect - 4;
  persp.position.z = CAM_Z;
  persp.updateProjectionMatrix();

  const visH = 2 * Math.tan((persp.fov * Math.PI) / 360) * persp.position.z;
  const visW = visH * persp.aspect;

  /* X 放在 z=X_Z，按平面上的可视高度反解 scale */
  const dist = Math.max(0.001, persp.position.z - X_Z);
  const visHAt = 2 * Math.tan((persp.fov * Math.PI) / 360) * dist;
  const box = aGeo.boundingBox;
  const geoH = box.max.y - box.min.y;
  const geoW = box.max.x - box.min.x;
  const targetH = X_TARGET_H * visHAt;
  const scale = targetH / geoH;
  aMesh.scale.setScalar(scale);
  aMesh.position.set(0, 0, X_Z);

  /* 中心投影偏差折回世界坐标（hero.js 迭代思路） */
  const wantCx = X_CENTER_X * 2 - 1;
  const wantCy = 1 - X_CENTER_Y * 2;
  const cx = 0, cy = 0; // 几何已居中
  aMesh.position.x -= ((cx - wantCx) * visW * persp.aspect) / 2;
  aMesh.position.y -= ((cy - wantCy) * visH) / 2;

  document.body.dataset.xfit = JSON.stringify({
    camZ: persp.position.z, fov: +persp.fov.toFixed(2),
    aspect: +persp.aspect.toFixed(3), letterZ: X_Z,
    scale: +scale.toFixed(4), geoH: +geoH.toFixed(3), geoW: +geoW.toFixed(3)
  });
}

fit();
window.addEventListener("resize", fit);

const clock = new THREE.Clock();
function frame() {
  requestAnimationFrame(frame);
  const dt = Math.min(clock.getDelta(), 0.05);
  const t = clock.elapsedTime;

  pointer.x += (pointer.tx - pointer.x) * 0.045;
  pointer.y += (pointer.ty - pointer.y) * 0.045;

  /* KV：基准姿态 + 呼吸摆动 + 指针视差（无持续自转） */
  const breatheY = Math.sin(t * 0.4) * 0.03;
  const breatheX = Math.sin(t * 0.3) * 0.02;
  aMesh.rotation.x = baseRot.x + breatheX + pointer.y * 0.08;
  aMesh.rotation.y = baseRot.y + breatheY + pointer.x * 0.12;
  aMesh.rotation.z = baseRot.z;

  persp.position.x = pointer.x * visW() * 0.012;
  persp.position.y = -pointer.y * visH() * 0.008;
  persp.lookAt(0, 0, 0);

  renderer.render(scene, persp);
}
function visH() { return 2 * Math.tan((persp.fov * Math.PI) / 360) * persp.position.z; }
function visW() { return visH() * persp.aspect; }
frame();
