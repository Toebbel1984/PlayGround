import * as THREE from '../vendor/three.module.min.js';

/* ------------------------------------------------------------------ */
/* Utilities                                                           */
/* ------------------------------------------------------------------ */
const $ = (selector, root = document) => root.querySelector(selector);
const clamp = (v, min, max) => Math.max(min, Math.min(max, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
const rand = (min = 0, max = 1) => min + Math.random() * (max - min);
const randInt = (min, max) => Math.floor(rand(min, max + 1));
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const pad = (n, len = 2) => String(Math.max(0, Math.floor(n))).padStart(len, '0');
const angleLerp = (a, b, t) => {
  let d = ((b - a + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};
const isTouch = window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
const ARENA = 27;
const PLAY_RADIUS = 26;

function mergeBoxParts(parts) {
  const positions = [], normals = [], uvs = [];
  for (const [w, h, d, x, y, z] of parts) {
    const geo = new THREE.BoxGeometry(w, h, d);
    geo.translate(x, y, z);
    const flat = geo.index ? geo.toNonIndexed() : geo;
    positions.push(...flat.attributes.position.array);
    normals.push(...flat.attributes.normal.array);
    uvs.push(...flat.attributes.uv.array);
    if (flat !== geo) geo.dispose();
    flat.dispose();
  }
  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  merged.computeBoundingSphere();
  return merged;
}

/* ------------------------------------------------------------------ */
/* Renderer / scene                                                    */
/* ------------------------------------------------------------------ */
const canvas = $('#scene');
const probeCanvas = document.createElement('canvas');
const probeGl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
const glExt = probeGl && probeGl.getExtension('WEBGL_debug_renderer_info');
const rendererName = glExt ? probeGl.getParameter(glExt.UNMASKED_RENDERER_WEBGL) : '';
const PERF = /llvmpipe|swiftshader|software|basic render/i.test(String(rendererName));
if (probeGl) probeGl.getExtension('WEBGL_lose_context')?.loseContext();
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !PERF, powerPreference: 'high-performance' });
const StandardMaterial = THREE.MeshStandardMaterial;
function makeMat(options = {}) {
  if (!PERF) return new StandardMaterial(options);
  const { roughness, metalness, ...rest } = options;
  return new THREE.MeshLambertMaterial(rest);
}
renderer.setPixelRatio(PERF ? 0.82 : Math.min(window.devicePixelRatio || 1, isTouch ? 1.4 : 1.8));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = !PERF;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.3;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x05070b);
scene.fog = new THREE.FogExp2(0x071019, 0.0125);

const camera = new THREE.PerspectiveCamera(46, window.innerWidth / window.innerHeight, 0.1, 220);
camera.position.set(0, 26, 19);
camera.lookAt(0, 0, -2);

const clock = new THREE.Clock();
const worldUp = new THREE.Vector3(0, 1, 0);
const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpV3 = new THREE.Vector3();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -0.9);
const raycaster = new THREE.Raycaster();

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(PERF ? 0.82 : Math.min(window.devicePixelRatio || 1, isTouch ? 1.4 : 1.8));
  renderer.setSize(window.innerWidth, window.innerHeight);
});

/* ------------------------------------------------------------------ */
/* Procedural textures                                                 */
/* ------------------------------------------------------------------ */
function canvasTexture(w, h, draw, repeatX = 1, repeatY = 1) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  draw(ctx, w, h);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

const asphaltTexture = canvasTexture(512, 512, (ctx, w, h) => {
  ctx.fillStyle = '#242a2e';
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) {
    const v = randInt(25, 80);
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 3},${rand(0.04, 0.2)})`;
    const s = rand(0.5, 2.4);
    ctx.fillRect(rand(0, w), rand(0, h), s, s);
  }
  for (let i = 0; i < 24; i++) {
    const x = rand(0, w), y = rand(0, h);
    const g = ctx.createRadialGradient(x, y, 0, x, y, rand(8, 55));
    g.addColorStop(0, 'rgba(5,8,9,.2)');
    g.addColorStop(1, 'rgba(5,8,9,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - 60, y - 60, 120, 120);
  }
  ctx.strokeStyle = 'rgba(8,10,11,.5)';
  for (let i = 0; i < 14; i++) {
    ctx.beginPath();
    let x = rand(0, w), y = rand(0, h);
    ctx.moveTo(x, y);
    const segs = randInt(2, 6);
    for (let s = 0; s < segs; s++) {
      x += rand(-38, 38);
      y += rand(-30, 38);
      ctx.lineTo(x, y);
    }
    ctx.lineWidth = rand(0.4, 1.4);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(210,220,220,.025)';
  for (let i = 0; i < 22; i++) ctx.fillRect(rand(0, w), rand(0, h), rand(10, 80), rand(1, 4));
}, 9, 9);

const concreteTexture = canvasTexture(256, 256, (ctx, w, h) => {
  ctx.fillStyle = '#5a5c58';
  ctx.fillRect(0, 0, w, h);
  for (let i = 0; i < 4200; i++) {
    const v = randInt(50, 115);
    ctx.fillStyle = `rgba(${v},${v},${v - 2},${rand(0.04, 0.16)})`;
    ctx.fillRect(rand(0, w), rand(0, h), rand(1, 3), rand(1, 3));
  }
  for (let i = 0; i < 9; i++) {
    ctx.strokeStyle = `rgba(30,30,28,${rand(0.12, 0.3)})`;
    ctx.lineWidth = rand(0.5, 1.5);
    ctx.beginPath();
    let x = rand(0, w), y = rand(0, h);
    ctx.moveTo(x, y);
    for (let j = 0; j < 4; j++) {
      x += rand(-30, 30); y += rand(-30, 30);
      ctx.lineTo(x, y);
    }
    ctx.stroke();
  }
}, 2, 2);

const hazardTexture = canvasTexture(256, 64, (ctx, w, h) => {
  ctx.fillStyle = '#141412';
  ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.translate(0, 0);
  ctx.fillStyle = '#c97624';
  for (let x = -h; x < w + h; x += 44) {
    ctx.beginPath();
    ctx.moveTo(x, h);
    ctx.lineTo(x + 22, h);
    ctx.lineTo(x + 22 + h, 0);
    ctx.lineTo(x + h, 0);
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
  ctx.fillStyle = 'rgba(0,0,0,.28)';
  for (let i = 0; i < 70; i++) ctx.fillRect(rand(0, w), rand(0, h), rand(1, 12), rand(1, 3));
}, 3, 1);

const chainTexture = canvasTexture(128, 128, (ctx, w, h) => {
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(175,188,190,.75)';
  ctx.lineWidth = 1.5;
  for (let i = -h; i < w + h; i += 14) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + h, h);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i + h, 0);
    ctx.lineTo(i, h);
    ctx.stroke();
  }
}, 18, 1.5);

const glowTexture = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.16, 'rgba(255,255,255,.95)');
  g.addColorStop(0.42, 'rgba(255,255,255,.32)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

const circleTexture = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  ctx.arc(32, 32, 28, 0, Math.PI * 2);
  ctx.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

const moonTexture = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(128, 128, 42, 128, 128, 128);
  g.addColorStop(0, 'rgba(225,232,224,1)');
  g.addColorStop(0.38, 'rgba(180,193,190,.9)');
  g.addColorStop(0.56, 'rgba(140,160,165,.28)');
  g.addColorStop(1, 'rgba(100,130,150,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  ctx.fillStyle = 'rgba(100,112,110,.25)';
  [[98, 100, 13], [150, 125, 20], [120, 158, 9], [168, 94, 8]].forEach(([x, y, r]) => {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
})();

/* ------------------------------------------------------------------ */
/* Shared materials / geometry                                         */
/* ------------------------------------------------------------------ */
const MAT = {
  metal: makeMat({ color: 0x343d42, roughness: 0.55, metalness: 0.72 }),
  darkMetal: makeMat({ color: 0x11171b, roughness: 0.48, metalness: 0.8 }),
  concrete: makeMat({ map: concreteTexture, color: 0x999b93, roughness: 0.92, metalness: 0.05 }),
  hazard: makeMat({ map: hazardTexture, roughness: 0.65, metalness: 0.25 }),
  rust: makeMat({ color: 0x5c2b1e, roughness: 0.86, metalness: 0.2 }),
  wood: makeMat({ color: 0x4a3928, roughness: 0.9, metalness: 0.02 }),
  black: makeMat({ color: 0x080a0c, roughness: 0.65, metalness: 0.2 }),
  amber: makeMat({ color: 0xff7b32, emissive: 0xff5a18, emissiveIntensity: 2.4, roughness: 0.35 }),
  redLight: makeMat({ color: 0xff2f20, emissive: 0xff1808, emissiveIntensity: 2.8, roughness: 0.3 }),
  glass: makeMat({ color: 0x0c171e, roughness: 0.15, metalness: 0.9 }),
};

/* ------------------------------------------------------------------ */
/* Environment                                                         */
/* ------------------------------------------------------------------ */
const environment = new THREE.Group();
scene.add(environment);

const outerGround = new THREE.Mesh(
  new THREE.PlaneGeometry(240, 240),
  makeMat({ color: 0x070a0c, roughness: 1 })
);
outerGround.rotation.x = -Math.PI / 2;
outerGround.position.y = -0.06;
outerGround.receiveShadow = true;
environment.add(outerGround);

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(58, 58),
  makeMat({ map: asphaltTexture, color: 0xb9c0c0, roughness: 0.66, metalness: 0.2 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
environment.add(ground);

// Puddles catch the streetlights.
const puddleMat = makeMat({
  color: 0x07151c, roughness: 0.12, metalness: 0.92, transparent: true, opacity: 0.72,
  polygonOffset: true, polygonOffsetFactor: -1,
});
{
  const puddles = new THREE.InstancedMesh(new THREE.CircleGeometry(1, 18), puddleMat, 8);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 8; i++) {
    dummy.position.set(rand(-22, 22), 0.012, rand(-22, 22));
    dummy.rotation.set(-Math.PI / 2, 0, 0);
    dummy.scale.set(rand(1.1, 3.2), rand(0.4, 0.9), 1);
    dummy.updateMatrix();
    puddles.setMatrixAt(i, dummy.matrix);
  }
  environment.add(puddles);
}

// Landing pad / extraction circle.
const landingPad = new THREE.Group();
const padDisc = new THREE.Mesh(new THREE.CircleGeometry(5.2, 64), makeMat({ color: 0x151b1d, roughness: 0.46, metalness: 0.6 }));
padDisc.rotation.x = -Math.PI / 2;
padDisc.position.y = 0.02;
padDisc.receiveShadow = true;
landingPad.add(padDisc);
const padRing = new THREE.Mesh(new THREE.RingGeometry(5.16, 5.34, 72), MAT.amber);
padRing.rotation.x = -Math.PI / 2;
padRing.position.y = 0.034;
landingPad.add(padRing);
const hMat = makeMat({ color: 0xffa457, emissive: 0xff6b2c, emissiveIntensity: 0.9, roughness: 0.5 });
for (const [x, z, w, d] of [[-1.15, 0, 0.32, 3.3], [1.15, 0, 0.32, 3.3], [0, 0, 2.62, 0.3]]) {
  const bar = new THREE.Mesh(new THREE.BoxGeometry(w, 0.025, d), hMat);
  bar.position.set(x, 0.045, z);
  landingPad.add(bar);
}
{
  const dashGeo = new THREE.BoxGeometry(0.08, 0.022, 0.62);
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xb98443, transparent: true, opacity: 0.5 });
  const dashes = new THREE.InstancedMesh(dashGeo, dashMat, 24);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    dummy.position.set(Math.sin(a) * 6.2, 0.028, Math.cos(a) * 6.2);
    dummy.rotation.set(0, a, 0);
    dummy.updateMatrix();
    dashes.setMatrixAt(i, dummy.matrix);
  }
  landingPad.add(dashes);
}
environment.add(landingPad);

// Scattered parking / lane markings.
{
  const stripeMat = new THREE.MeshBasicMaterial({ color: 0xa7a27b, transparent: true, opacity: 0.18 });
  const stripes = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), stripeMat, 22);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < 22; i++) {
    const side = i % 4;
    const along = rand(-24, 24);
    dummy.position.set(side === 0 || side === 1 ? along : (side === 2 ? -24 : 24), 0.011, side === 0 || side === 1 ? (side === 0 ? -24 : 24) : along);
    dummy.rotation.set(-Math.PI / 2, 0, side < 2 ? Math.PI / 2 : 0);
    dummy.scale.set(0.11, rand(2.4, 4.2), 1);
    dummy.updateMatrix();
    stripes.setMatrixAt(i, dummy.matrix);
  }
  environment.add(stripes);
}

// Debris.
{
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const inst = new THREE.InstancedMesh(geo, makeMat({ color: 0x22272a, roughness: 0.95 }), 95);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const s = new THREE.Vector3();
  const p = new THREE.Vector3();
  for (let i = 0; i < 95; i++) {
    p.set(rand(-26, 26), rand(0.015, 0.07), rand(-26, 26));
    if (p.length() < 7) p.multiplyScalar(rand(1.4, 2.8));
    q.setFromEuler(new THREE.Euler(rand(0, 0.3), rand(0, Math.PI), rand(0, 0.3)));
    s.set(rand(0.08, 0.6), rand(0.04, 0.18), rand(0.08, 0.5));
    m.compose(p, q, s);
    inst.setMatrixAt(i, m);
  }
  inst.receiveShadow = true;
  environment.add(inst);
}

// Chain-link perimeter.
{
  const fenceMat = makeMat({
    map: chainTexture, color: 0x7d898b, transparent: true, alphaTest: 0.18,
    side: THREE.DoubleSide, metalness: 0.6, roughness: 0.65, depthWrite: false,
  });
  const sides = [
    [0, -28, 0], [0, 28, Math.PI], [-28, 0, Math.PI / 2], [28, 0, -Math.PI / 2],
  ];
  const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.13, 3.6, 0.13), MAT.darkMetal, 60);
  const rails = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.1, 0.1), MAT.darkMetal, 8);
  const lamps = new THREE.InstancedMesh(new THREE.SphereGeometry(0.07, 6, 5), MAT.redLight, 28);
  const dummy = new THREE.Object3D();
  let postIndex = 0, railIndex = 0, lampIndex = 0;
  for (const [x, z, rot] of sides) {
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(56, 3.4), fenceMat);
    panel.position.set(x, 1.72, z);
    panel.rotation.y = rot;
    environment.add(panel);
    for (const y of [3.42, 0.12]) {
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, rot, 0);
      dummy.scale.set(56, 1, 1);
      dummy.updateMatrix();
      rails.setMatrixAt(railIndex++, dummy.matrix);
    }
    for (let i = -28; i <= 28; i += 4) {
      dummy.position.set(rot === 0 || rot === Math.PI ? i : x, 1.8, rot === 0 || rot === Math.PI ? z : i);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      posts.setMatrixAt(postIndex++, dummy.matrix);
      if (i % 8 === 0) {
        dummy.position.y = 3.55;
        dummy.updateMatrix();
        lamps.setMatrixAt(lampIndex++, dummy.matrix);
      }
    }
  }
  environment.add(posts, rails, lamps);
}

// Jersey barriers around the edge.
{
  const placements = [
    [-19, -24, 0.04], [-12, -24, -0.02], [12, -24, 0.03], [20, -24, -0.02],
    [-19, 24, Math.PI], [19, 24, Math.PI], [-24, -13, Math.PI / 2], [-24, 13, Math.PI / 2],
    [24, -14, -Math.PI / 2], [24, 14, -Math.PI / 2],
  ];
  const base = new THREE.InstancedMesh(new THREE.BoxGeometry(2.9, 0.45, 0.75), MAT.concrete, placements.length);
  const top = new THREE.InstancedMesh(new THREE.BoxGeometry(2.9, 0.62, 0.48), MAT.concrete, placements.length);
  const stripe = new THREE.InstancedMesh(new THREE.BoxGeometry(2.55, 0.15, 0.5), MAT.hazard, placements.length);
  const dummy = new THREE.Object3D();
  placements.forEach(([x, z, r], i) => {
    for (const [mesh, y] of [[base, 0.23], [top, 0.72], [stripe, 0.82]]) {
      dummy.position.set(x, y, z);
      dummy.rotation.set(0, r, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
  });
  environment.add(base, top, stripe);
}

// Abandoned cars, merged and instanced to keep the draw count low.
const carWheels = [], carHeads = [], carTails = [];
function addCar(x, z, rot, color) {
  const g = new THREE.Group();
  const paint = makeMat({ color, roughness: 0.5, metalness: 0.55 });
  const shell = new THREE.Mesh(mergeBoxParts([
    [1.9, 0.55, 4.05, 0, 0.64, 0],
    [1.78, 0.22, 1.25, 0, 0.98, 1.26],
    [1.58, 0.12, 1.55, 0, 1.38, -0.25],
  ]), paint);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.55, 1.72), MAT.glass);
  cabin.position.set(0, 1.06, -0.22);
  g.add(shell, cabin);
  g.position.set(x, 0, z);
  g.rotation.y = rot;
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  environment.add(g);

  const carMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(x, 0, z),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0, rot, 0)),
    new THREE.Vector3(1, 1, 1)
  );
  for (const wx of [-0.94, 0.94]) for (const wz of [-1.25, 1.26]) {
    const local = new THREE.Matrix4().compose(
      new THREE.Vector3(wx, 0.36, wz),
      new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, Math.PI / 2)),
      new THREE.Vector3(1, 1, 1)
    );
    carWheels.push(carMatrix.clone().multiply(local));
  }
  for (const hx of [-0.62, 0.62]) {
    carHeads.push(new THREE.Matrix4().makeTranslation(hx, 0.68, 2.04).premultiply(carMatrix));
    carTails.push(new THREE.Matrix4().makeTranslation(hx, 0.68, -2.04).premultiply(carMatrix));
  }
}
addCar(-17, 8.5, 0.35, 0x2d3b42);
addCar(18.5, -10, -0.95, 0x40342c);
addCar(9.5, 19.5, 1.28, 0x26332d);
addCar(-20.5, -12.5, 2.6, 0x352b32);
{
  const wheels = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 10), MAT.black, carWheels.length);
  const heads = new THREE.InstancedMesh(new THREE.BoxGeometry(0.32, 0.14, 0.05), makeMat({ color: 0x8f7f62, emissive: 0x5c431f, emissiveIntensity: 0.5 }), carHeads.length);
  const tails = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 0.12, 0.05), makeMat({ color: 0x5c120c, emissive: 0xa51208, emissiveIntensity: 0.65 }), carTails.length);
  carWheels.forEach((m, i) => wheels.setMatrixAt(i, m));
  carHeads.forEach((m, i) => heads.setMatrixAt(i, m));
  carTails.forEach((m, i) => tails.setMatrixAt(i, m));
  environment.add(wheels, heads, tails);
}

// Dumpster and crates.
{
  const dump = new THREE.Group();
  const bin = new THREE.Mesh(new THREE.BoxGeometry(2.35, 1.15, 1.3), makeMat({ color: 0x193128, roughness: 0.72, metalness: 0.4 }));
  bin.position.y = 0.66;
  const lid = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.12, 1.36), makeMat({ color: 0x213c31, roughness: 0.65, metalness: 0.4 }));
  lid.position.set(0, 1.27, -0.03);
  lid.rotation.x = -0.08;
  dump.add(bin, lid);
  dump.position.set(-21.5, 0, 17);
  dump.rotation.y = 0.3;
  dump.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  environment.add(dump);
}
{
  const crateData = [];
  for (const [x, z, n, r] of [[15, 9, 3, 0.2], [-11, -18, 2, -0.3], [21, 18, 2, 0.6]]) {
    for (let i = 0; i < n; i++) {
      crateData.push([x + rand(-0.5, 0.5), 0.37 + i * 0.73, z + rand(-0.5, 0.5), r + rand(-0.2, 0.2)]);
    }
  }
  const crates = new THREE.InstancedMesh(new THREE.BoxGeometry(0.86, 0.72, 0.86), MAT.wood, crateData.length);
  const dummy = new THREE.Object3D();
  crateData.forEach(([x, y, z, r], i) => {
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, r, 0);
    dummy.updateMatrix();
    crates.setMatrixAt(i, dummy.matrix);
  });
  environment.add(crates);
}

// Streetlights + warm pools.
const flickerLights = [];
function addStreetlight(x, z, rot = 0) {
  const g = new THREE.Group();
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.13, 7.2, 8), MAT.darkMetal);
  pole.position.y = 3.6;
  const arm = new THREE.Mesh(new THREE.BoxGeometry(1.35, 0.09, 0.09), MAT.darkMetal);
  arm.position.set(0.62, 7.1, 0);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.16, 0.28), MAT.darkMetal);
  head.position.set(1.2, 7.03, 0);
  const bulb = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.05, 0.18), makeMat({
    color: 0xffe2a8, emissive: 0xffb35c, emissiveIntensity: 4.5, roughness: 0.2,
  }));
  bulb.position.set(1.2, 6.93, 0);
  g.add(pole, arm, head, bulb);
  g.position.set(x, 0, z);
  g.rotation.y = rot;
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  environment.add(g);

  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color: 0xffb35c, transparent: true, opacity: 0.42,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  glow.position.set(x + Math.cos(rot) * 1.2, 6.95, z - Math.sin(rot) * 1.2);
  glow.scale.set(2.3, 2.3, 1);
  environment.add(glow);

  if (!PERF) {
    const spot = new THREE.SpotLight(0xffc27b, 520, 24, 0.72, 0.72, 1.6);
    spot.position.set(x + Math.cos(rot) * 1.2, 6.9, z - Math.sin(rot) * 1.2);
    spot.target.position.set(x + Math.cos(rot) * 2.8, 0, z - Math.sin(rot) * 2.8);
    environment.add(spot, spot.target);
    flickerLights.push({ light: spot, base: 520, phase: rand(0, 10), speed: rand(0.8, 1.8), chance: rand(0, 1) });
  } else {
    const pool = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: glowTexture, color: 0xffc27b, transparent: true, opacity: 0.32,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(x + Math.cos(rot) * 2.2, 0.026, z - Math.sin(rot) * 2.2);
    pool.scale.set(15, 10, 1);
    environment.add(pool);
    flickerLights.push({ pool, base: 0.32, phase: rand(0, 10), speed: rand(0.8, 1.8), chance: rand(0, 1) });
  }
}
addStreetlight(-22, -15, -0.3);
addStreetlight(22, -14, 2.8);
addStreetlight(-19, 21, 0.4);
addStreetlight(20, 21, 2.7);

// Burning barrels.
const fires = [];
function addFireBarrel(x, z) {
  const g = new THREE.Group();
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 1.05, 14), MAT.rust);
  barrel.position.y = 0.53;
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.43, 0.035, 6, 16), MAT.darkMetal);
  rim.rotation.x = Math.PI / 2;
  rim.position.y = 1.04;
  const coals = new THREE.Mesh(new THREE.CircleGeometry(0.34, 16), new THREE.MeshBasicMaterial({ color: 0xff5a18 }));
  coals.rotation.x = -Math.PI / 2;
  coals.position.y = 1.05;
  g.add(barrel, rim, coals);
  g.position.set(x, 0, z);
  g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
  environment.add(g);

  let light = null;
  let pool = null;
  if (!PERF) {
    light = new THREE.PointLight(0xff5a18, 120, 11, 1.7);
    light.position.set(x, 1.5, z);
    environment.add(light);
  } else {
    pool = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.MeshBasicMaterial({
        map: glowTexture, color: 0xff5a18, transparent: true, opacity: 0.38,
        blending: THREE.AdditiveBlending, depthWrite: false,
      })
    );
    pool.rotation.x = -Math.PI / 2;
    pool.position.set(x, 0.024, z);
    pool.scale.set(7.5, 5.5, 1);
    environment.add(pool);
  }
  const sprites = [];
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowTexture, color: i === 0 ? 0xffd17a : 0xff5a18, transparent: true, opacity: 0.7,
      blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    s.position.set(x + rand(-0.14, 0.14), 1.3 + i * 0.3, z + rand(-0.14, 0.14));
    s.scale.setScalar(rand(0.8, 1.3));
    environment.add(s);
    sprites.push(s);
  }
  fires.push({ light, pool, sprites, x, z, phase: rand(0, 10) });
}
addFireBarrel(-8.5, -10.5);
addFireBarrel(10, 13.5);

// Quarantine billboard.
{
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#070b0e';
  ctx.fillRect(0, 0, 1024, 512);
  ctx.strokeStyle = 'rgba(236,231,216,.22)';
  ctx.lineWidth = 4;
  ctx.strokeRect(26, 26, 972, 460);
  ctx.fillStyle = '#c97624';
  for (let x = -100; x < 1100; x += 78) {
    ctx.save(); ctx.translate(x, 0); ctx.rotate(-0.18);
    ctx.fillRect(0, 0, 38, 512); ctx.restore();
  }
  ctx.fillStyle = '#070b0e';
  ctx.fillRect(70, 80, 884, 352);
  ctx.strokeStyle = 'rgba(255,107,44,.7)';
  ctx.lineWidth = 2;
  ctx.strokeRect(84, 94, 856, 324);
  ctx.textAlign = 'center';
  ctx.font = '900 112px Impact, Arial Black, sans-serif';
  ctx.fillStyle = '#e7e0ce';
  ctx.fillText('QUARANTINE', 512, 214);
  ctx.font = '700 36px monospace';
  ctx.fillStyle = '#ff6b2c';
  ctx.fillText('SECTOR 07  //  NO ENTRY', 512, 276);
  ctx.font = '22px monospace';
  ctx.fillStyle = 'rgba(236,231,216,.55)';
  ctx.fillText('LETHAL FORCE AUTHORIZED', 512, 334);
  ctx.fillStyle = 'rgba(255,59,48,.9)';
  ctx.fillRect(430, 365, 164, 5);
  for (let i = 0; i < 240; i++) {
    ctx.fillStyle = `rgba(0,0,0,${rand(0.05, 0.28)})`;
    ctx.fillRect(rand(0, 1024), rand(0, 512), rand(2, 30), rand(1, 4));
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const billboard = new THREE.Mesh(
    new THREE.PlaneGeometry(22, 11),
    new THREE.MeshBasicMaterial({ map: tex, toneMapped: false })
  );
  billboard.position.set(0, 10, -43);
  environment.add(billboard);
  const frame = new THREE.Mesh(new THREE.BoxGeometry(23, 12, 0.5), MAT.darkMetal);
  frame.position.set(0, 10, -43.35);
  environment.add(frame);
  for (const px of [-10.3, 10.3]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.22, 10.5, 8), MAT.darkMetal);
    leg.position.set(px, 5.2, -43.3);
    environment.add(leg);
  }
  if (!PERF) {
    const wash = new THREE.PointLight(0xff6b2c, 100, 30, 1.8);
    wash.position.set(0, 6, -37);
    environment.add(wash);
  }
}

// Distant skyline.
{
  const cityMat = makeMat({ color: 0x080d12, roughness: 0.95 });
  const litMat = new THREE.MeshBasicMaterial({ color: 0xffb35c, transparent: true, opacity: 0.45 });
  const buildings = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), cityMat, 28);
  const windows = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), litMat, 22);
  const dummy = new THREE.Object3D();
  let winIndex = 0;
  for (let i = 0; i < 28; i++) {
    const north = i < 17;
    const x = north ? rand(-55, 55) : (i % 2 ? rand(46, 85) : rand(-85, -46));
    const z = north ? rand(-85, -48) : rand(-60, 60);
    const h = rand(6, 26);
    const w = rand(4, 12);
    const d = rand(4, 11);
    dummy.position.set(x, h / 2, z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    buildings.setMatrixAt(i, dummy.matrix);
    if (north && i < 11) {
      for (let wnd = 0; wnd < 2; wnd++) {
        dummy.position.set(x + rand(-w * 0.3, w * 0.3), rand(2, h - 1), z + d / 2 + 0.02);
        dummy.scale.set(rand(0.3, 0.8), rand(0.25, 0.6), 1);
        dummy.updateMatrix();
        windows.setMatrixAt(winIndex++, dummy.matrix);
      }
    }
  }
  environment.add(buildings, windows);
}

// Moon + atmospheric glow.
{
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color: 0x8bb6d8, transparent: true, opacity: 0.18,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  glow.position.set(-39, 22, -76);
  glow.scale.set(36, 36, 1);
  scene.add(glow);
  const moon = new THREE.Sprite(new THREE.SpriteMaterial({ map: moonTexture, color: 0xdfe9e4, transparent: true, opacity: 0.92, depthWrite: false }));
  moon.position.set(-39, 22, -75.8);
  moon.scale.set(9.5, 9.5, 1);
  scene.add(moon);
}

// Ground haze.
const hazeSprites = [];
for (let i = 0; i < 9; i++) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color: 0x7b94a8, transparent: true, opacity: rand(0.018, 0.045),
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  s.position.set(rand(-26, 26), rand(0.25, 1.2), rand(-26, 26));
  s.scale.set(rand(9, 20), rand(4, 8), 1);
  environment.add(s);
  hazeSprites.push({ sprite: s, phase: rand(0, 9), speed: rand(0.1, 0.3) });
}

/* ------------------------------------------------------------------ */
/* Lighting                                                            */
/* ------------------------------------------------------------------ */
const hemi = new THREE.HemisphereLight(0x86a4cf, 0x24130c, 1.15);
scene.add(hemi);
const ambient = new THREE.AmbientLight(0x31425c, 0.42);
scene.add(ambient);
const moonLight = new THREE.DirectionalLight(0xa9c7f0, 2.05);
moonLight.position.set(-20, 38, -16);
moonLight.castShadow = !PERF;
moonLight.shadow.mapSize.set(isTouch ? 1024 : 2048, isTouch ? 1024 : 2048);
moonLight.shadow.camera.left = -38;
moonLight.shadow.camera.right = 38;
moonLight.shadow.camera.top = 38;
moonLight.shadow.camera.bottom = -38;
moonLight.shadow.camera.near = 1;
moonLight.shadow.camera.far = 95;
moonLight.shadow.bias = -0.0006;
moonLight.shadow.normalBias = 0.025;
scene.add(moonLight);
const fillLight = new THREE.DirectionalLight(0x4d6b99, 0.65);
fillLight.position.set(24, 16, 20);
fillLight.visible = !PERF;
scene.add(fillLight);

// Rain.
const RAIN_COUNT = PERF ? 260 : isTouch ? 420 : 760;
const rainPositions = new Float32Array(RAIN_COUNT * 6);
const rainSpeed = new Float32Array(RAIN_COUNT);
for (let i = 0; i < RAIN_COUNT; i++) {
  const x = rand(-38, 38), y = rand(0, 32), z = rand(-38, 38);
  rainPositions[i * 6] = x;
  rainPositions[i * 6 + 1] = y;
  rainPositions[i * 6 + 2] = z;
  rainPositions[i * 6 + 3] = x + 0.05;
  rainPositions[i * 6 + 4] = y - rand(0.35, 0.9);
  rainPositions[i * 6 + 5] = z + 0.04;
  rainSpeed[i] = rand(14, 24);
}
const rainGeo = new THREE.BufferGeometry();
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
const rain = new THREE.LineSegments(rainGeo, new THREE.LineBasicMaterial({
  color: 0x9bb4c6, transparent: true, opacity: 0.2, depthWrite: false,
}));
scene.add(rain);

/* ------------------------------------------------------------------ */
/* Player model                                                        */
/* ------------------------------------------------------------------ */
const player = {
  root: new THREE.Group(),
  body: null,
  legL: null,
  legR: null,
  armL: null,
  armR: null,
  gun: null,
  muzzle: new THREE.Object3D(),
  velocity: new THREE.Vector3(),
  aimDir: new THREE.Vector3(0, 0, -1),
  aimPoint: new THREE.Vector3(0, 0.9, -8),
  walkPhase: 0,
  health: 100,
  maxHealth: 100,
  speed: 6.1,
  dashCooldown: 0,
  dashTimer: 0,
  invuln: 0,
  alive: true,
};

{
  const root = player.root;
  const body = new THREE.Group();
  player.body = body;
  root.add(body);

  const jacket = makeMat({ color: 0x46565f, roughness: 0.78, metalness: 0.18 });
  const vest = makeMat({ color: 0x1d262b, roughness: 0.68, metalness: 0.4 });
  const pants = makeMat({ color: 0x252d31, roughness: 0.88 });
  const skin = makeMat({ color: 0xb98b6b, roughness: 0.82 });
  const helmetMat = makeMat({ color: 0x5b6b70, roughness: 0.52, metalness: 0.4 });
  const accent = makeMat({ color: 0xff6b2c, emissive: 0xff4a12, emissiveIntensity: 1.2, roughness: 0.5 });

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.34, 0.6, 4, 8), jacket);
  torso.position.y = 1.16;
  torso.scale.z = 0.72;
  const plate = new THREE.Mesh(new THREE.BoxGeometry(0.57, 0.5, 0.2), vest);
  plate.position.set(0, 1.22, 0.24);
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.12, 0.4), MAT.darkMetal);
  belt.position.y = 0.85;
  const backpack = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.52, 0.23), MAT.darkMetal);
  backpack.position.set(0, 1.22, -0.33);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.255, 12, 9), skin);
  head.position.y = 1.72;
  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.285, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.58), helmetMat);
  helmet.position.y = 1.76;
  helmet.scale.y = 0.78;
  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.31, 0.075, 0.05), makeMat({
    color: 0xffa457, emissive: 0xff6b2c, emissiveIntensity: 1.6, roughness: 0.25,
  }));
  visor.position.set(0, 1.73, 0.245);
  const headLamp = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.09, 0.05), accent);
  headLamp.position.set(0, 1.82, 0.255);

  body.add(torso, plate, belt, backpack, head, helmet, visor, headLamp);

  const limbGeo = new THREE.CapsuleGeometry(0.1, 0.47, 3, 6);
  const legGeo = new THREE.CapsuleGeometry(0.135, 0.5, 3, 7);
  function makeLimb(x, y, mat, geo, pivotRot) {
    const pivot = new THREE.Group();
    pivot.position.set(x, y, 0);
    pivot.rotation.x = pivotRot;
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = -0.29;
    pivot.add(mesh);
    body.add(pivot);
    return pivot;
  }
  player.armL = makeLimb(-0.36, 1.42, jacket, limbGeo, -1.15);
  player.armR = makeLimb(0.36, 1.42, jacket, limbGeo, -1.32);
  player.armL.rotation.z = 0.18;
  player.armR.rotation.z = -0.18;
  player.legL = makeLimb(-0.17, 0.72, pants, legGeo, 0);
  player.legR = makeLimb(0.17, 0.72, pants, legGeo, 0);
  // Boots.
  for (const [leg, x] of [[player.legL, -0.17], [player.legR, 0.17]]) {
    const boot = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.4), MAT.darkMetal);
    boot.position.set(0, -0.61, 0.06);
    leg.add(boot);
  }

  // Rifle.
  const gun = new THREE.Group();
  player.gun = gun;
  const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.16, 0.62), MAT.darkMetal);
  receiver.position.z = 0.1;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.72, 8), MAT.metal);
  barrel.rotation.x = Math.PI / 2;
  barrel.position.z = 0.66;
  const stock = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.38), makeMat({ color: 0x202629, roughness: 0.8 }));
  stock.position.z = -0.38;
  const mag = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.3, 0.2), MAT.darkMetal);
  mag.position.set(0, -0.18, 0.14);
  mag.rotation.x = 0.18;
  const sight = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.13), MAT.metal);
  sight.position.set(0, 0.12, 0.1);
  const muzzleGlow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color: 0xffb35c, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  muzzleGlow.scale.set(0.8, 0.8, 1);
  muzzleGlow.position.z = 1.06;
  player.muzzleGlow = muzzleGlow;
  gun.add(receiver, barrel, stock, mag, sight, muzzleGlow);
  gun.position.set(0.16, 1.2, 0.46);
  gun.rotation.x = -0.03;
  body.add(gun);
  player.muzzle.position.set(0, 0, 1.08);
  gun.add(player.muzzle);

  // Accent strips catch the eye from the top-down camera.
  const strip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.32, 0.04), accent);
  strip.position.set(-0.23, 1.2, 0.34);
  const shoulderStripe = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.045, 0.32), accent);
  shoulderStripe.position.set(0.4, 1.48, 0.02);
  const packStripe = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.05, 0.03), accent);
  packStripe.position.set(0, 1.36, -0.46);
  body.add(strip, shoulderStripe, packStripe);

  root.traverse((o) => {
    if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; }
  });
  root.position.set(0, 0, 0);
  scene.add(root);
}

const playerShadow = new THREE.Mesh(
  new THREE.CircleGeometry(0.62, 24),
  new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false })
);
playerShadow.rotation.x = -Math.PI / 2;
playerShadow.position.y = 0.008;
scene.add(playerShadow);

const flashlight = new THREE.SpotLight(0xffd9a3, 720, 32, 0.58, 0.72, 1.45);
flashlight.position.set(0, 2.2, 0);
flashlight.target.position.set(0, 0, -8);
scene.add(flashlight, flashlight.target);
const heroLight = new THREE.PointLight(0xbfd8ff, 22, 6.5, 2);
heroLight.position.set(0, 2.8, 0);
scene.add(heroLight);

/* ------------------------------------------------------------------ */
/* Zombie model                                                        */
/* ------------------------------------------------------------------ */
const ZGEO = {
  torso: new THREE.CapsuleGeometry(0.34, 0.58, 4, 8),
  head: new THREE.SphereGeometry(0.26, 10, 8),
  limb: new THREE.CapsuleGeometry(0.095, 0.52, 3, 6),
  leg: new THREE.CapsuleGeometry(0.135, 0.52, 3, 6),
  eye: new THREE.SphereGeometry(0.035, 5, 4),
  horn: new THREE.ConeGeometry(0.075, 0.35, 5),
};
const ZTYPE = {
  walker: { hp: 38, speed: 1.55, damage: 9, score: 100, radius: 0.58, scale: 1, eye: 0xff2f20 },
  runner: { hp: 23, speed: 3.15, damage: 6, score: 145, radius: 0.46, scale: 0.84, eye: 0xffa02a },
  brute: { hp: 210, speed: 1.15, damage: 21, score: 520, radius: 0.98, scale: 1.46, eye: 0xff1808 },
  boss: { hp: 900, speed: 1.25, damage: 34, score: 3600, radius: 1.55, scale: 2.28, eye: 0xff0000 },
};
const shirtPalette = [0x35413a, 0x4b3c33, 0x2b3a44, 0x51493a, 0x50302b, 0x34343d];
const skinPalette = [0x77836c, 0x6d7b69, 0x84866d, 0x6a7062];
const zombieEyeMat = new THREE.MeshBasicMaterial({ color: 0xff2a18 });
const zombieEyeMatOrange = new THREE.MeshBasicMaterial({ color: 0xffa02a });

function createZombie(typeName, x, z, wave) {
  const type = ZTYPE[typeName];
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  const shirtColor = typeName === 'boss' ? 0x4a1714 : typeName === 'brute' ? 0x2e2c24 : pick(shirtPalette);
  const skinColor = typeName === 'boss' ? 0x5d4d45 : pick(skinPalette);
  const shirtMat = makeMat({ color: shirtColor, roughness: 0.92, metalness: 0.02 });
  const skinMat = makeMat({ color: skinColor, roughness: 0.9, metalness: 0.01 });
  const pantMat = makeMat({ color: typeName === 'boss' ? 0x1d1514 : 0x222726, roughness: 0.95 });

  const torso = new THREE.Mesh(ZGEO.torso, shirtMat);
  torso.position.y = 1.03;
  torso.rotation.x = 0.18;
  torso.scale.z = 0.78;
  const head = new THREE.Mesh(ZGEO.head, skinMat);
  head.position.set(0, 1.64, 0.09);
  head.rotation.z = rand(-0.18, 0.18);
  const eyeMat = typeName === 'runner' ? zombieEyeMatOrange : zombieEyeMat;
  const eyeBar = new THREE.Mesh(new THREE.BoxGeometry(0.21, 0.045, 0.05), eyeMat);
  eyeBar.position.set(0, 1.67, 0.31);
  const glowMat = new THREE.SpriteMaterial({
    map: glowTexture, color: typeName === 'runner' ? 0xff8a2a : 0xff2a18,
    transparent: true, opacity: 0.36, blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const glow = new THREE.Sprite(glowMat);
  glow.position.set(0, 1.64, 0.05);
  glow.scale.setScalar(typeName === 'boss' ? 1.7 : 0.75);
  body.add(torso, head, eyeBar, glow);

  // Per-zombie resources, released when the corpse is removed.
  const ownedGeos = [eyeBar.geometry];
  const ownedMats = [shirtMat, skinMat, pantMat, glowMat];

  if (typeName === 'boss') {
    const hornMat = makeMat({ color: 0xb9b09a, roughness: 0.8 });
    ownedMats.push(hornMat);
    for (const sx of [-1, 1]) {
      const horn = new THREE.Mesh(ZGEO.horn, hornMat);
      horn.position.set(sx * 0.2, 1.91, 0.04);
      horn.rotation.z = sx * -0.38;
      horn.rotation.x = -0.15;
      body.add(horn);
    }
    const spikeMat = makeMat({ color: 0x7d241c, roughness: 0.65, metalness: 0.1 });
    const spikeGeo = new THREE.ConeGeometry(0.1, 0.38, 5);
    ownedMats.push(spikeMat);
    ownedGeos.push(spikeGeo);
    for (let i = 0; i < 5; i++) {
      const spike = new THREE.Mesh(spikeGeo, spikeMat);
      spike.position.set(rand(-0.28, 0.28), 1.32 + rand(-0.25, 0.25), -0.3);
      spike.rotation.x = -0.5;
      body.add(spike);
    }
  }

  const arms = [];
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.38, 1.32, 0);
    pivot.rotation.x = -1.02 + rand(-0.15, 0.15);
    pivot.rotation.z = sx * 0.13;
    const limb = new THREE.Mesh(ZGEO.limb, shirtMat);
    limb.position.y = -0.31;
    pivot.add(limb);
    body.add(pivot);
    arms.push(pivot);
  }
  const legs = [];
  for (const sx of [-1, 1]) {
    const pivot = new THREE.Group();
    pivot.position.set(sx * 0.16, 0.66, 0);
    const limb = new THREE.Mesh(ZGEO.leg, pantMat);
    limb.position.y = -0.33;
    pivot.add(limb);
    body.add(pivot);
    legs.push(pivot);
  }

  const scale = type.scale;
  g.scale.setScalar(scale);
  g.position.set(x, 0, z);
  g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
  scene.add(g);

  const waveScale = 1 + Math.max(0, wave - 1) * 0.115;
  const hp = Math.round(type.hp * (typeName === 'boss' ? 1 + wave * 0.09 : waveScale));
  return {
    type: typeName,
    group: g,
    body,
    torso,
    head,
    arms,
    legs,
    shirtMat,
    skinMat,
    glowMat,
    ownedGeos,
    ownedMats,
    hp,
    maxHp: hp,
    speed: type.speed * (1 + Math.min(0.32, wave * 0.018)),
    damage: type.damage,
    score: type.score,
    radius: type.radius,
    scale,
    alive: true,
    hitFlash: 0,
    attackCd: rand(0.2, 0.8),
    walkPhase: rand(0, 10),
    velocity: new THREE.Vector3(),
    knock: new THREE.Vector3(),
    lunge: 0,
    deathTime: 0,
    shockCd: rand(4, 7),
    isBoss: typeName === 'boss',
  };
}

/* ------------------------------------------------------------------ */
/* Particle systems                                                    */
/* ------------------------------------------------------------------ */
function createParticleSystem(count, { size, color, blending = THREE.NormalBlending, gravity = 0, floor = true }) {
  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const velocities = new Float32Array(count * 3);
  const life = new Float32Array(count);
  const maxLife = new Float32Array(count);
  const baseR = new Float32Array(count);
  const baseG = new Float32Array(count);
  const baseB = new Float32Array(count);
  for (let i = 0; i < count; i++) positions[i * 3 + 1] = -999;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  const mat = new THREE.PointsMaterial({
    size, map: circleTexture, vertexColors: true, transparent: true,
    depthWrite: false, blending, alphaTest: 0.02, sizeAttenuation: true,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  scene.add(points);
  let cursor = 0;
  const c = new THREE.Color(color);
  return {
    spawn(origin, n, power = 1, spread = 1, lifeScale = 1, colorOverride = null) {
      const cc = colorOverride === null ? c : new THREE.Color(colorOverride);
      for (let k = 0; k < n; k++) {
        let idx = -1;
        for (let j = 0; j < count; j++) {
          const test = (cursor + j) % count;
          if (life[test] <= 0) { idx = test; break; }
        }
        if (idx < 0) idx = cursor;
        cursor = (idx + 1) % count;
        const theta = rand(0, Math.PI * 2);
        const phi = Math.acos(rand(-1, 1));
        const sp = rand(0.25, 1) * power;
        velocities[idx * 3] = Math.sin(phi) * Math.cos(theta) * sp * spread;
        velocities[idx * 3 + 1] = Math.abs(Math.cos(phi)) * sp * (0.65 + spread * 0.3);
        velocities[idx * 3 + 2] = Math.sin(phi) * Math.sin(theta) * sp * spread;
        positions[idx * 3] = origin.x + rand(-0.12, 0.12);
        positions[idx * 3 + 1] = origin.y + rand(-0.12, 0.12);
        positions[idx * 3 + 2] = origin.z + rand(-0.12, 0.12);
        const lm = rand(0.35, 0.85) * lifeScale;
        life[idx] = lm;
        maxLife[idx] = lm;
        baseR[idx] = cc.r * rand(0.72, 1.15);
        baseG[idx] = cc.g * rand(0.72, 1.15);
        baseB[idx] = cc.b * rand(0.72, 1.15);
        colors[idx * 3] = baseR[idx];
        colors[idx * 3 + 1] = baseG[idx];
        colors[idx * 3 + 2] = baseB[idx];
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
    },
    update(dt) {
      for (let i = 0; i < count; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        if (life[i] <= 0) {
          positions[i * 3 + 1] = -999;
          continue;
        }
        velocities[i * 3 + 1] -= gravity * dt;
        positions[i * 3] += velocities[i * 3] * dt;
        positions[i * 3 + 1] += velocities[i * 3 + 1] * dt;
        positions[i * 3 + 2] += velocities[i * 3 + 2] * dt;
        if (floor && positions[i * 3 + 1] < 0.03) {
          positions[i * 3 + 1] = 0.03;
          velocities[i * 3 + 1] *= -0.22;
          velocities[i * 3] *= 0.7;
          velocities[i * 3 + 2] *= 0.7;
        }
        const f = life[i] / maxLife[i];
        colors[i * 3] = baseR[i] * f;
        colors[i * 3 + 1] = baseG[i] * f;
        colors[i * 3 + 2] = baseB[i] * f;
      }
      geo.attributes.position.needsUpdate = true;
      geo.attributes.color.needsUpdate = true;
    },
    reset() {
      life.fill(0);
      for (let i = 0; i < count; i++) positions[i * 3 + 1] = -999;
      geo.attributes.position.needsUpdate = true;
    },
  };
}
const bloodParticles = createParticleSystem(360, { size: 0.15, color: 0x5c0c0b, gravity: 11 });
const sparkParticles = createParticleSystem(260, { size: 0.11, color: 0xffa24a, blending: THREE.AdditiveBlending, gravity: 5 });
const emberParticles = createParticleSystem(120, { size: 0.08, color: 0xff6b2c, blending: THREE.AdditiveBlending, gravity: 1.5, floor: false });

/* ------------------------------------------------------------------ */
/* Effects                                                             */
/* ------------------------------------------------------------------ */
const tracers = [];
for (let i = 0; i < 34; i++) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(6), 3));
  const mat = new THREE.LineBasicMaterial({
    color: 0xffc37a, transparent: true, opacity: 1,
    blending: THREE.AdditiveBlending, depthWrite: false,
  });
  const line = new THREE.Line(geo, mat);
  line.frustumCulled = false;
  line.visible = false;
  scene.add(line);
  tracers.push({ line, life: 0, max: 0.08 });
}
let tracerCursor = 0;
function addTracer(start, end) {
  const t = tracers[tracerCursor];
  tracerCursor = (tracerCursor + 1) % tracers.length;
  const arr = t.line.geometry.attributes.position.array;
  arr[0] = start.x; arr[1] = start.y; arr[2] = start.z;
  arr[3] = end.x; arr[4] = end.y; arr[5] = end.z;
  t.line.geometry.attributes.position.needsUpdate = true;
  t.line.material.opacity = 1;
  t.line.visible = true;
  t.life = t.max;
}

const muzzleFlash = new THREE.Sprite(new THREE.SpriteMaterial({
  map: glowTexture, color: 0xffd08a, transparent: true, opacity: 0,
  blending: THREE.AdditiveBlending, depthWrite: false,
}));
muzzleFlash.scale.set(1.3, 1.3, 1);
muzzleFlash.visible = false;
scene.add(muzzleFlash);
const muzzleLight = new THREE.PointLight(0xffa04a, 0, 7, 2);
muzzleLight.visible = false;
scene.add(muzzleLight);
let muzzleLife = 0;

const impactLight = new THREE.PointLight(0xff7a30, 0, 5, 2);
impactLight.visible = false;
scene.add(impactLight);
let impactLife = 0;

const decals = [];
function addBloodDecal(x, z, big = false) {
  const mat = new THREE.MeshBasicMaterial({ color: 0x360606, transparent: true, opacity: 0.52, depthWrite: false });
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(big ? rand(0.8, 1.5) : rand(0.35, 0.8), 12), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, 0.017, z);
  mesh.scale.y = rand(0.5, 1);
  scene.add(mesh);
  decals.push({ mesh, life: 26 });
  if (decals.length > 60) {
    const old = decals.shift();
    scene.remove(old.mesh);
    old.mesh.geometry.dispose();
    old.mesh.material.dispose();
  }
}

const spawnRings = [];
function addSpawnRing(x, z, color = 0xff3b30, max = 2.5) {
  const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(new THREE.RingGeometry(0.72, 1, 32), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, 0.035, z);
  mesh.scale.setScalar(0.35);
  scene.add(mesh);
  spawnRings.push({ mesh, life: 0.72, max: 0.72, maxScale: max });
}

const shockwaves = [];
function addShockwave(x, z, maxRadius = 6.5, damage = 20) {
  const mat = new THREE.MeshBasicMaterial({ color: 0xff2f1e, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(new THREE.RingGeometry(0.88, 1, 56), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.set(x, 0.05, z);
  mesh.scale.setScalar(0.4);
  scene.add(mesh);
  shockwaves.push({ mesh, life: 0.95, max: 0.95, maxRadius, damage, hit: false, x, z });
  addSpawnRing(x, z, 0xff5a18, maxRadius * 0.8);
}

const dashTrails = [];
for (let i = 0; i < 12; i++) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color: 0xff7b32, transparent: true, opacity: 0,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  s.visible = false;
  scene.add(s);
  dashTrails.push({ sprite: s, life: 0 });
}
let dashTrailCursor = 0;

const damageNumbers = [];
function addDamageNumber(pos, value, crit = false, kill = false) {
  let item = damageNumbers.find((d) => d.life <= 0);
  if (!item) {
    if (damageNumbers.length >= 70) item = damageNumbers.shift();
    else {
      const el = document.createElement('div');
      el.className = 'dmg-number';
      $('#damage-layer').appendChild(el);
      item = { el, life: 0, pos: new THREE.Vector3(), drift: 0, crit: false };
      damageNumbers.push(item);
    }
  }
  item.life = 1;
  item.max = 1;
  item.pos.copy(pos);
  item.pos.y += rand(0.1, 0.45);
  item.drift = rand(-18, 18);
  item.crit = crit;
  item.el.textContent = `${kill ? '+' : ''}${Math.round(value)}`;
  item.el.className = `dmg-number${crit ? ' crit' : ''}${kill ? ' kill' : ''}`;
}

/* ------------------------------------------------------------------ */
/* Audio                                                               */
/* ------------------------------------------------------------------ */
class GameAudio {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.muted = false;
    this.noiseBuffer = null;
    this.drone = null;
  }
  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 20;
    comp.ratio.value = 8;
    comp.attack.value = 0.003;
    comp.release.value = 0.25;
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.52;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    const len = this.ctx.sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.startAmbient();
  }
  startAmbient() {
    if (!this.ctx) return;
    const ctx = this.ctx;
    const wind = ctx.createBufferSource();
    wind.buffer = this.noiseBuffer;
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'lowpass';
    windFilter.frequency.value = 380;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.045;
    wind.connect(windFilter).connect(windGain).connect(this.master);
    wind.start();
    const droneGain = ctx.createGain();
    droneGain.gain.value = 0.022;
    const droneFilter = ctx.createBiquadFilter();
    droneFilter.type = 'lowpass';
    droneFilter.frequency.value = 180;
    droneFilter.Q.value = 3;
    for (const f of [55, 82.41, 110]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.value = f;
      o.detune.value = rand(-7, 7);
      o.connect(droneFilter);
      o.start();
    }
    droneFilter.connect(droneGain).connect(this.master);
    this.drone = droneGain;
  }
  tone(freq, dur, type = 'sine', vol = 0.1, slide = 0, delay = 0) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
  noise(dur, freq, vol = 0.1, type = 'lowpass', delay = 0) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = 0.8;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t);
    src.stop(t + dur + 0.03);
  }
  shoot() {
    this.noise(0.09, 2100, 0.16, 'bandpass');
    this.tone(135, 0.09, 'square', 0.07, -75);
  }
  hit() { this.tone(90, 0.055, 'sine', 0.055, -30); }
  kill() { this.noise(0.22, 480, 0.12, 'lowpass'); this.tone(62, 0.18, 'sine', 0.07, -24); }
  reload() {
    this.tone(560, 0.045, 'square', 0.035);
    this.tone(340, 0.05, 'square', 0.03, 0, 0.13);
  }
  reloadDone() { this.tone(780, 0.05, 'square', 0.045); this.tone(1040, 0.06, 'square', 0.04, 0, 0.07); }
  hurt() { this.noise(0.24, 300, 0.2, 'lowpass'); this.tone(48, 0.24, 'sawtooth', 0.12, -18); }
  dash() { this.noise(0.22, 1500, 0.09, 'highpass'); }
  pickup() { this.tone(620, 0.08, 'sine', 0.09); this.tone(940, 0.16, 'sine', 0.08, 0, 0.07); }
  wave(n) {
    this.tone(58, 0.9, 'sawtooth', 0.09, 8);
    this.tone(87, 0.75, 'sawtooth', 0.05, -4, 0.08);
    this.noise(0.8, 220, 0.05, 'lowpass', 0.05);
  }
  upgrade() { this.tone(520, 0.18, 'sine', 0.07); this.tone(780, 0.28, 'sine', 0.06, 0, 0.12); }
  boss() { this.tone(42, 1.1, 'sawtooth', 0.16, -12); this.noise(1.2, 180, 0.12, 'lowpass'); }
  slam() { this.tone(38, 0.55, 'sine', 0.22, -16); this.noise(0.55, 220, 0.2, 'lowpass'); }
  death() {
    this.tone(180, 0.5, 'sawtooth', 0.1, -130);
    this.tone(90, 1.1, 'sine', 0.12, -50, 0.25);
    this.noise(1.2, 260, 0.12, 'lowpass', 0.2);
  }
  setMuted(muted) {
    this.muted = muted;
    if (this.master) this.master.gain.setTargetAtTime(muted ? 0 : 0.52, this.ctx.currentTime, 0.03);
  }
}
const audio = new GameAudio();

/* ------------------------------------------------------------------ */
/* Game state                                                          */
/* ------------------------------------------------------------------ */
const zombies = [];
const pickups = [];
const state = {
  mode: 'menu',
  prevMode: 'playing',
  wave: 0,
  score: 0,
  kills: 0,
  combo: 0,
  comboTimer: 0,
  waveQueue: [],
  spawnTimer: 0,
  waveTotal: 0,
  waveKilled: 0,
  waveActive: false,
  intermissionTimer: 0,
  boss: null,
  shake: 0,
  elapsed: 0,
  clearBonus: 0,
  upgradeChoices: [],
  best: { score: 0, wave: 0 },
  lastMouseMove: 0,
};

try {
  const saved = JSON.parse(localStorage.getItem('deadzone_best_v1') || 'null');
  if (saved && Number.isFinite(saved.score)) state.best = { score: saved.score, wave: saved.wave || 0 };
} catch {}

const mods = {
  damage: 1, fireRate: 1, magBonus: 0, speed: 1, maxHealthBonus: 0,
  reload: 1, pierce: 0, lifesteal: 0, crit: 0, dashCooldown: 1, pellets: 1,
};
const weapon = {
  name: 'M4 // SURVIVOR', damage: 14, fireRate: 8.2, magSize: 30, mag: 30,
  reloadTime: 1.55, reloading: false, reloadTimer: 0, fireTimer: 0,
};

function recalcStats() {
  player.maxHealth = 100 + mods.maxHealthBonus;
  player.health = Math.min(player.health, player.maxHealth);
  player.speed = 6.1 * mods.speed;
  weapon.magSize = 30 + mods.magBonus;
  weapon.mag = Math.min(weapon.mag, weapon.magSize);
  weapon.damage = 14 * mods.damage;
  weapon.fireRate = 8.2 * mods.fireRate;
  weapon.reloadTime = 1.55 * mods.reload;
}

const input = {
  keys: new Set(),
  mouseNDC: new THREE.Vector2(0, -0.15),
  mouseX: window.innerWidth / 2,
  mouseY: window.innerHeight / 2,
  firing: false,
  touchMove: new THREE.Vector2(),
  touchFiring: false,
};

/* ------------------------------------------------------------------ */
/* UI references                                                       */
/* ------------------------------------------------------------------ */
const ui = {
  hud: $('#hud'), menu: $('#menu'), upgrade: $('#upgrade'), pause: $('#pause'), gameover: $('#gameover'),
  waveLabel: $('#wave-label'), waveFill: $('#wave-fill'), hostiles: $('#hostile-count'), waveStatus: $('#wave-status'),
  score: $('#score'), kills: $('#kills'), best: $('#best-score'),
  hpNum: $('#hp-num'), hpFill: $('#hp-fill'), hpStatus: $('#hp-status'), threat: $('#threat-readout'),
  ammo: $('#ammo'), reserve: $('#reserve'), ammoFill: $('#ammo-fill'), reload: $('#reload-readout'), weaponName: $('#weapon-name'),
  dashFill: $('#dash-fill'), combo: $('#combo'), comboNum: $('#combo-num'),
  bossBar: $('#boss-bar'), bossFill: $('#boss-fill'), bossHp: $('#boss-hp-text'),
  banner: $('#wave-banner'), bannerKicker: $('#banner-kicker'), bannerTitle: $('#banner-title'), bannerSub: $('#banner-sub'),
  cards: $('#upgrade-cards'), upgradeWave: $('#upgrade-wave'), upgradeScore: $('#upgrade-score'),
  crosshair: $('#crosshair'), toast: $('#toast'),
  goWave: $('#go-wave'), goKills: $('#go-kills'), goScore: $('#go-score'), goBest: $('#go-best'), goLine: $('#gameover-line'),
  menuBest: $('#menu-best'), audioToggle: $('#audio-toggle'), pauseBtn: $('#pause-btn'), pauseAudio: $('#pause-audio-btn'),
};

/* ------------------------------------------------------------------ */
/* Upgrades                                                            */
/* ------------------------------------------------------------------ */
const ICONS = {
  damage: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/><circle cx="12" cy="12" r="1.4"/></svg>',
  rate: '<svg viewBox="0 0 24 24"><path d="M13 2 4 14h6l-1 8 10-13h-6z"/></svg>',
  mag: '<svg viewBox="0 0 24 24"><path d="M7 3h10v5H7zM8 8v12M16 8v12M5 20h14M10 11h4M10 15h4"/></svg>',
  speed: '<svg viewBox="0 0 24 24"><path d="M4 12h15M13 6l6 6-6 6M4 6v12"/></svg>',
  health: '<svg viewBox="0 0 24 24"><path d="M12 21S4 16.2 4 9.8A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8 2.8C20 16.2 12 21 12 21z"/><path d="M7 12h3l1-2 2 4 1-2h3"/></svg>',
  reload: '<svg viewBox="0 0 24 24"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/></svg>',
  pierce: '<svg viewBox="0 0 24 24"><path d="M3 12h16M14 6l6 6-6 6M3 6v12"/></svg>',
  lifesteal: '<svg viewBox="0 0 24 24"><path d="M12 2s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/><path d="M9 13h6"/></svg>',
  crit: '<svg viewBox="0 0 24 24"><path d="m12 2 2.6 6.7 7.4.5-5.7 4.8 1.8 7.1L12 17l-6.1 4.1 1.8-7.1L2 9.2l7.4-.5z"/></svg>',
  dash: '<svg viewBox="0 0 24 24"><path d="M4 7h9M2 12h10M4 17h9M15 8l6 4-6 4"/></svg>',
  pellets: '<svg viewBox="0 0 24 24"><path d="M3 8h11M3 12h15M3 16h11M18 5l3 3-3 3M18 13l3 3-3 3"/></svg>',
};

const UPGRADES = [
  { id: 'damage', name: 'HOLLOW POINT', tag: 'OFFENSE', icon: ICONS.damage, desc: 'High-impact rounds. +28% weapon damage.', apply() { mods.damage *= 1.28; } },
  { id: 'rate', name: 'TRIGGER DISCIPLINE', tag: 'OFFENSE', icon: ICONS.rate, desc: 'A lighter, faster action. +18% fire rate.', apply() { mods.fireRate *= 1.18; } },
  { id: 'mag', name: 'EXTENDED MAG', tag: 'SUSTAIN', icon: ICONS.mag, desc: 'Drum conversion. +10 magazine capacity.', apply() { mods.magBonus += 10; weapon.mag += 10; } },
  { id: 'speed', name: 'COMBAT STIMS', tag: 'MOBILITY', icon: ICONS.speed, desc: 'Move 12% faster through the kill zone.', apply() { mods.speed *= 1.12; } },
  { id: 'health', name: 'PLATE CARRIER', tag: 'SURVIVAL', icon: ICONS.health, desc: '+20 max health and immediately restore 30 HP.', apply() { mods.maxHealthBonus += 20; player.health = Math.min(player.maxHealth + 20, player.health + 30); } },
  { id: 'reload', name: 'QUICK HANDS', tag: 'SUSTAIN', icon: ICONS.reload, desc: 'Muscle-memory reloads. 22% faster reloads.', apply() { mods.reload *= 0.78; } },
  { id: 'pierce', name: 'AP ROUNDS', tag: 'OFFENSE', icon: ICONS.pierce, desc: 'Rounds punch through one additional target.', apply() { mods.pierce += 1; } },
  { id: 'lifesteal', name: 'VAMPIRIC ROUNDS', tag: 'SURVIVAL', icon: ICONS.lifesteal, desc: 'Recover 3 HP with every kill.', apply() { mods.lifesteal += 3; } },
  { id: 'crit', name: 'CRITICAL MASS', tag: 'OFFENSE', icon: ICONS.crit, desc: '+14% critical chance. Critical hits deal double damage.', apply() { mods.crit += 0.14; } },
  { id: 'dash', name: 'AFTERBURNER', tag: 'MOBILITY', icon: ICONS.dash, desc: 'Dash cooldown reduced by 28%.', apply() { mods.dashCooldown *= 0.72; } },
  { id: 'pellets', name: 'SPLIT SHOT', tag: 'OFFENSE', icon: ICONS.pellets, desc: 'Fire one extra round per trigger pull. Slight spread increase.', apply() { mods.pellets += 1; } },
];

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */
function showToast(text, time = 1600) {
  ui.toast.textContent = text;
  ui.toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => ui.toast.classList.remove('show'), time);
}

function showBanner(kicker, title, sub) {
  ui.bannerKicker.textContent = kicker;
  ui.bannerTitle.textContent = title;
  ui.bannerSub.textContent = sub;
  ui.banner.classList.remove('show');
  void ui.banner.offsetWidth;
  ui.banner.classList.add('show');
}

function nearestZombie(maxDist = Infinity) {
  let best = null, bestD = maxDist * maxDist;
  for (const z of zombies) {
    if (!z.alive) continue;
    const d = z.group.position.distanceToSquared(player.root.position);
    if (d < bestD) { bestD = d; best = z; }
  }
  return best;
}

function activeZombieCount() {
  let n = 0;
  for (const z of zombies) if (z.alive) n++;
  return n;
}

function disposeZombieResources(z) {
  for (const geo of z.ownedGeos) geo.dispose();
  for (const mat of z.ownedMats) mat.dispose();
  z.ownedGeos.length = 0;
  z.ownedMats.length = 0;
}

function clearZombies() {
  for (const z of zombies) {
    scene.remove(z.group);
    disposeZombieResources(z);
  }
  zombies.length = 0;
  state.boss = null;
  ui.bossBar.classList.add('hidden');
}

function clearPickups() {
  for (const p of pickups) {
    scene.remove(p.group);
    p.group.traverse((o) => {
      if (o.isMesh) { o.geometry.dispose(); if (o.material !== MAT.darkMetal) o.material.dispose(); }
      else if (o.isSprite) o.material.dispose();
    });
  }
  pickups.length = 0;
}

function clearEffects() {
  for (const d of decals) { scene.remove(d.mesh); d.mesh.geometry.dispose(); d.mesh.material.dispose(); }
  decals.length = 0;
  for (const s of spawnRings) { scene.remove(s.mesh); s.mesh.geometry.dispose(); s.mesh.material.dispose(); }
  spawnRings.length = 0;
  for (const s of shockwaves) { scene.remove(s.mesh); s.mesh.geometry.dispose(); s.mesh.material.dispose(); }
  shockwaves.length = 0;
  for (const d of damageNumbers) { d.life = 0; d.el.style.opacity = '0'; }
  bloodParticles.reset(); sparkParticles.reset(); emberParticles.reset();
  for (const t of tracers) { t.life = 0; t.line.visible = false; }
}

function saveBest() {
  if (state.score > state.best.score) {
    state.best = { score: state.score, wave: state.wave };
    try { localStorage.setItem('deadzone_best_v1', JSON.stringify(state.best)); } catch {}
  }
  updateMenuBest();
}

function updateMenuBest() {
  ui.menuBest.textContent = `WAVE ${pad(state.best.wave)} · ${pad(state.best.score, 6)}`;
  ui.best.textContent = pad(state.best.score, 6);
}

/* ------------------------------------------------------------------ */
/* Player                                                              */
/* ------------------------------------------------------------------ */
function updateAim(dt) {
  if (isTouch) {
    const z = nearestZombie(34);
    if (z) {
      tmpV.copy(z.group.position).sub(player.root.position);
      tmpV.y = 0;
      if (tmpV.lengthSq() > 0.01) player.aimDir.copy(tmpV.normalize());
      player.aimPoint.copy(z.group.position);
    } else {
      player.aimDir.set(0, 0, -1);
      player.aimPoint.copy(player.root.position).addScaledVector(player.aimDir, 8);
    }
    return;
  }
  raycaster.setFromCamera(input.mouseNDC, camera);
  if (raycaster.ray.intersectPlane(groundPlane, tmpV)) {
    player.aimPoint.copy(tmpV);
    const dx = player.aimPoint.x - player.root.position.x;
    const dz = player.aimPoint.z - player.root.position.z;
    const len = Math.hypot(dx, dz);
    if (len > 0.4) player.aimDir.set(dx / len, 0, dz / len);
  }
}

function spawnDashTrail() {
  const t = dashTrails[dashTrailCursor];
  dashTrailCursor = (dashTrailCursor + 1) % dashTrails.length;
  t.sprite.position.set(player.root.position.x + rand(-0.25, 0.25), rand(0.6, 1.3), player.root.position.z + rand(-0.25, 0.25));
  t.sprite.scale.set(rand(1.4, 2.2), rand(1.4, 2.2), 1);
  t.sprite.material.opacity = 0.5;
  t.sprite.visible = true;
  t.life = 0.32;
}

function updatePlayer(dt) {
  if (!player.alive) return;
  const move = tmpV.set(0, 0, 0);
  if (input.keys.has('KeyW') || input.keys.has('ArrowUp')) move.z -= 1;
  if (input.keys.has('KeyS') || input.keys.has('ArrowDown')) move.z += 1;
  if (input.keys.has('KeyA') || input.keys.has('ArrowLeft')) move.x -= 1;
  if (input.keys.has('KeyD') || input.keys.has('ArrowRight')) move.x += 1;
  move.x += input.touchMove.x;
  move.z += input.touchMove.y;
  if (move.lengthSq() > 1) move.normalize();

  player.dashCooldown = Math.max(0, player.dashCooldown - dt);
  player.invuln = Math.max(0, player.invuln - dt);
  if (player.dashTimer > 0) {
    player.dashTimer -= dt;
    if (Math.random() < 0.65) spawnDashTrail();
  }
  const speed = player.speed * (player.dashTimer > 0 ? 3.15 : 1);
  const targetVX = move.x * speed;
  const targetVZ = move.z * speed;
  player.velocity.x = damp(player.velocity.x, targetVX, player.dashTimer > 0 ? 25 : 12, dt);
  player.velocity.z = damp(player.velocity.z, targetVZ, player.dashTimer > 0 ? 25 : 12, dt);
  player.root.position.x += player.velocity.x * dt;
  player.root.position.z += player.velocity.z * dt;
  player.root.position.x = clamp(player.root.position.x, -PLAY_RADIUS, PLAY_RADIUS);
  player.root.position.z = clamp(player.root.position.z, -PLAY_RADIUS, PLAY_RADIUS);

  updateAim(dt);
  const targetRot = Math.atan2(player.aimDir.x, player.aimDir.z);
  player.root.rotation.y = angleLerp(player.root.rotation.y, targetRot, 1 - Math.exp(-dt * 17));

  const sp = Math.hypot(player.velocity.x, player.velocity.z);
  player.walkPhase += dt * (3 + sp * 1.25);
  const stride = Math.sin(player.walkPhase) * Math.min(1, sp / 4.8);
  player.legL.rotation.x = stride * 0.72;
  player.legR.rotation.x = -stride * 0.72;
  player.armL.rotation.x = -1.15 - stride * 0.12;
  player.armR.rotation.x = -1.32 + stride * 0.06;
  player.body.position.y = Math.abs(Math.sin(player.walkPhase * 2)) * 0.035 * Math.min(1, sp / 5);
  player.body.rotation.z = -stride * 0.025;

  if (player.gun.userData.recoil > 0) {
    player.gun.userData.recoil = Math.max(0, player.gun.userData.recoil - dt * 9);
    player.gun.position.z = 0.37 - player.gun.userData.recoil * 0.12;
  }

  playerShadow.position.x = player.root.position.x;
  playerShadow.position.z = player.root.position.z;

  flashlight.position.set(player.root.position.x, 2.1, player.root.position.z);
  flashlight.target.position.set(
    player.root.position.x + player.aimDir.x * 9,
    0,
    player.root.position.z + player.aimDir.z * 9
  );
  heroLight.position.set(player.root.position.x, 2.8, player.root.position.z);
}

function startDash() {
  if (state.mode !== 'playing' || player.dashCooldown > 0 || player.dashTimer > 0) return;
  player.dashTimer = 0.18;
  player.dashCooldown = 2.4 * mods.dashCooldown;
  player.invuln = Math.max(player.invuln, 0.3);
  player.velocity.addScaledVector(player.aimDir, 8);
  audio.dash();
  state.shake = Math.max(state.shake, 0.12);
}

/* ------------------------------------------------------------------ */
/* Weapon                                                              */
/* ------------------------------------------------------------------ */
function startReload() {
  if (weapon.reloading || weapon.mag >= weapon.magSize || state.mode !== 'playing') return;
  weapon.reloading = true;
  weapon.reloadTimer = weapon.reloadTime;
  audio.reload();
}

function finishReload() {
  weapon.reloading = false;
  weapon.mag = weapon.magSize;
  audio.reloadDone();
}

function fireWeapon() {
  if (weapon.reloading) return;
  if (weapon.mag <= 0) { startReload(); return; }
  weapon.mag--;
  weapon.fireTimer = 1 / weapon.fireRate;
  player.gun.userData.recoil = 1;
  audio.shoot();
  state.shake = Math.max(state.shake, 0.045);

  const baseAngle = Math.atan2(player.aimDir.x, player.aimDir.z);
  const spread = 0.014 + Math.min(0.035, Math.hypot(player.velocity.x, player.velocity.z) * 0.0035);
  let firstHitPoint = null;

  for (let p = 0; p < mods.pellets; p++) {
    const a = baseAngle + rand(-spread, spread);
    const dir = tmpV.set(Math.sin(a), 0, Math.cos(a));
    const right = tmpV2.set(dir.z, 0, -dir.x);
    const origin = tmpV3.copy(player.root.position)
      .addScaledVector(dir, 0.78)
      .addScaledVector(right, 0.26);
    origin.y = 1.18;

    const hits = [];
    for (const z of zombies) {
      if (!z.alive) continue;
      const zx = z.group.position.x - origin.x;
      const zz = z.group.position.z - origin.z;
      const t = zx * dir.x + zz * dir.z;
      if (t < 0.3 || t > 55) continue;
      const cx = origin.x + dir.x * t;
      const cz = origin.z + dir.z * t;
      const d = Math.hypot(z.group.position.x - cx, z.group.position.z - cz);
      const hitRadius = (z.radius * Math.min(z.scale, 1.35)) + 0.22;
      if (d < hitRadius) hits.push({ z, t });
    }
    hits.sort((a, b) => a.t - b.t);
    const maxHits = 1 + mods.pierce;
    const used = hits.slice(0, maxHits);
    let endPoint = null;
    for (const h of used) {
      const crit = Math.random() < mods.crit;
      const dmg = weapon.damage * rand(0.92, 1.08) * (crit ? 2 : 1);
      const point = new THREE.Vector3(h.z.group.position.x, 1.05 + rand(-0.18, 0.3), h.z.group.position.z);
      if (!endPoint) endPoint = point;
      damageZombie(h.z, dmg, crit, point);
      sparkParticles.spawn(point, 4, 3.4, 1, 0.5, 0xffb35c);
    }
    if (used.length) {
      bloodParticles.spawn(used[0].z.group.position.clone().setY(1.05), 3, 2.4, 1, 0.5);
      impactLight.position.copy(endPoint);
      impactLight.intensity = 35;
      impactLight.visible = true;
      impactLife = 0.08;
    }
    const end = endPoint || origin.clone().addScaledVector(dir, 44);
    if (!firstHitPoint) firstHitPoint = end;
    addTracer(origin, end);
  }

  // Muzzle flash.
  player.muzzle.getWorldPosition(tmpV);
  muzzleFlash.position.copy(tmpV);
  muzzleFlash.scale.setScalar(rand(0.85, 1.35));
  muzzleFlash.material.opacity = 1;
  muzzleFlash.visible = true;
  muzzleLight.position.copy(tmpV);
  muzzleLight.intensity = 45;
  muzzleLight.visible = true;
  muzzleLife = 0.055;

  updateHUD();
}

function damageZombie(z, amount, crit, point) {
  if (!z.alive) return;
  z.hp -= amount;
  z.hitFlash = 0.1;
  z.knock.x += (z.group.position.x - player.root.position.x) * 0.018;
  z.knock.z += (z.group.position.z - player.root.position.z) * 0.018;
  addDamageNumber(point, amount, crit, false);
  if (z.hp <= 0) {
    killZombie(z, crit);
  } else {
    audio.hit();
  }
}

function killZombie(z, crit = false) {
  if (!z.alive) return;
  z.alive = false;
  z.deathTime = 0;
  state.kills++;
  state.waveKilled++;
  state.combo++;
  state.comboTimer = 2.8;
  const mult = 1 + Math.min(10, state.combo - 1) * 0.07;
  const points = Math.round(z.score * mult);
  state.score += points;
  addDamageNumber(z.group.position.clone().setY(1.55 * z.scale), points, crit, true);
  addBloodDecal(z.group.position.x, z.group.position.z, z.isBoss);
  bloodParticles.spawn(z.group.position.clone().setY(0.85), z.isBoss ? 34 : 14, 4.2, 1.2, 1);
  if (z.isBoss) {
    state.shake = Math.max(state.shake, 0.85);
    sparkParticles.spawn(z.group.position.clone().setY(1.2), 55, 9, 1.4, 1.2, 0xff6b2c);
    addShockwave(z.group.position.x, z.group.position.z, 9, 0);
    showBanner('TARGET ELIMINATED', 'ABOMINATION', 'The horde falters.');
    audio.boss();
  } else {
    audio.kill();
  }
  if (mods.lifesteal > 0) {
    player.health = Math.min(player.maxHealth, player.health + mods.lifesteal);
    flashHeal();
  }
  if (z.isBoss) {
    state.boss = null;
    ui.bossBar.classList.add('hidden');
    spawnPickup(z.group.position.x, z.group.position.z, 'health');
  } else if (player.health < player.maxHealth && Math.random() < 0.13) {
    spawnPickup(z.group.position.x, z.group.position.z, 'health');
  }
  updateHUD();
}

/* ------------------------------------------------------------------ */
/* Damage / health                                                     */
/* ------------------------------------------------------------------ */
let damageFlashTimer = 0;
let healFlashTimer = 0;
function flashDamage() {
  $('#damage-flash').classList.add('on');
  damageFlashTimer = 0.12;
}
function flashHeal() {
  $('#heal-flash').classList.add('on');
  healFlashTimer = 0.18;
}

function damagePlayer(amount, sourcePos = null) {
  if (state.mode !== 'playing' || !player.alive || player.invuln > 0 || player.dashTimer > 0) return;
  player.health -= amount;
  player.invuln = 0.55;
  state.shake = Math.max(state.shake, 0.32);
  flashDamage();
  audio.hurt();
  if (sourcePos) {
    tmpV.copy(player.root.position).sub(sourcePos);
    tmpV.y = 0;
    if (tmpV.lengthSq() > 0.01) player.velocity.addScaledVector(tmpV.normalize(), 3.2);
  }
  if (player.health <= 0) {
    player.health = 0;
    die();
  }
  updateHUD();
}

function die() {
  if (!player.alive) return;
  player.alive = false;
  state.mode = 'gameover';
  state.shake = 0.9;
  saveBest();
  audio.death();
  clearTimeout(die.timer);
  die.timer = setTimeout(() => {
    ui.goWave.textContent = pad(state.wave);
    ui.goKills.textContent = pad(state.kills);
    ui.goScore.textContent = pad(state.score, 6);
    ui.goBest.textContent = pad(state.best.score, 6);
    ui.goLine.textContent = state.best.score === state.score ? 'A new personal best. The night remembers.' : 'The night took another one.';
    ui.gameover.classList.remove('hidden');
    ui.hud.classList.add('hidden');
  }, 700);
}

/* ------------------------------------------------------------------ */
/* Pickups                                                             */
/* ------------------------------------------------------------------ */
function spawnPickup(x, z, type = 'health') {
  if (pickups.length > 7) return;
  const g = new THREE.Group();
  const mat = makeMat({
    color: 0x67ffc3, emissive: 0x2bd28d, emissiveIntensity: 1.8, roughness: 0.4, metalness: 0.1,
  });
  const crossA = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.48, 0.13), mat);
  const crossB = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.13, 0.13), mat);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.05, 16), MAT.darkMetal);
  base.position.y = -0.22;
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.58, 0.68, 24), new THREE.MeshBasicMaterial({
    color: 0x5effc0, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false,
  }));
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = -0.23;
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({
    map: glowTexture, color: 0x4effb0, transparent: true, opacity: 0.35,
    blending: THREE.AdditiveBlending, depthWrite: false,
  }));
  glow.scale.set(2.2, 2.2, 1);
  g.add(base, ring, crossA, crossB, glow);
  g.position.set(x, 0.65, z);
  scene.add(g);
  pickups.push({ group: g, type, age: 0, phase: rand(0, 10) });
}

function updatePickups(dt) {
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    p.age += dt;
    p.group.position.y = 0.7 + Math.sin(p.age * 2.8 + p.phase) * 0.12;
    p.group.rotation.y += dt * 1.1;
    const dx = p.group.position.x - player.root.position.x;
    const dz = p.group.position.z - player.root.position.z;
    if (dx * dx + dz * dz < 1.3) {
      if (p.type === 'health') {
        player.health = Math.min(player.maxHealth, player.health + 32);
        flashHeal();
        audio.pickup();
        showToast('+32 VITALS RESTORED', 1200);
      }
      scene.remove(p.group);
      p.group.traverse((o) => {
        if (o.isMesh) { o.geometry.dispose(); if (o.material !== MAT.darkMetal) o.material.dispose(); }
        else if (o.isSprite) o.material.dispose();
      });
      pickups.splice(i, 1);
      updateHUD();
    } else if (p.age > 35) {
      scene.remove(p.group);
      pickups.splice(i, 1);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Waves / spawning                                                    */
/* ------------------------------------------------------------------ */
function chooseZombieType(wave) {
  const r = Math.random();
  if (wave >= 4 && r < Math.min(0.17, 0.07 + wave * 0.007)) return 'brute';
  if (wave >= 2 && r < 0.42) return 'runner';
  return 'walker';
}

function perimeterSpawn() {
  for (let tries = 0; tries < 30; tries++) {
    const side = randInt(0, 3);
    const t = rand(-25.5, 25.5);
    let x, z;
    if (side === 0) { x = t; z = -26; }
    else if (side === 1) { x = t; z = 26; }
    else if (side === 2) { x = -26; z = t; }
    else { x = 26; z = t; }
    if (Math.hypot(x - player.root.position.x, z - player.root.position.z) > 12) return { x, z };
  }
  return { x: 26, z: 26 };
}

function startWave(n) {
  state.wave = n;
  state.waveActive = true;
  state.waveKilled = 0;
  state.waveQueue = [];
  state.spawnTimer = 0.35;
  state.intermissionTimer = 0;
  state.boss = null;
  const count = 5 + Math.floor(n * 2.15) + Math.floor(Math.pow(n, 1.34) * 0.55);
  for (let i = 0; i < count; i++) state.waveQueue.push(chooseZombieType(n));
  if (n % 5 === 0) state.waveQueue.push('boss');
  state.waveTotal = state.waveQueue.length;
  const bossWave = n % 5 === 0;
  showBanner(bossWave ? 'BIOHAZARD SIGNATURE DETECTED' : 'INCOMING', `WAVE ${pad(n)}`, bossWave ? 'An Abomination is among them.' : n === 1 ? 'Hold the line. They are coming.' : 'The horde grows restless.');
  audio.wave(n);
  if (bossWave) setTimeout(() => audio.boss(), 900);
  updateHUD();
}

function spawnZombie(typeName) {
  const pos = perimeterSpawn();
  const z = createZombie(typeName, pos.x, pos.z, state.wave);
  z.group.rotation.y = Math.atan2(player.root.position.x - pos.x, player.root.position.z - pos.z);
  zombies.push(z);
  addSpawnRing(pos.x, pos.z, typeName === 'boss' ? 0xff1808 : typeName === 'brute' ? 0xff6b2c : 0xff3b30, typeName === 'boss' ? 5 : 2.2);
  if (typeName === 'boss') {
    state.boss = z;
    ui.bossBar.classList.remove('hidden');
    updateBossBar();
    showToast('CLASS 5 BIOHAZARD // ABOMINATION', 2600);
  }
  return z;
}

function completeWave() {
  if (!state.waveActive) return;
  state.waveActive = false;
  state.mode = 'intermission';
  state.intermissionTimer = 2.1;
  state.clearBonus = 180 + state.wave * 90;
  state.score += state.clearBonus;
  player.health = Math.min(player.maxHealth, player.health + 8);
  showBanner('SECTOR SECURED', `WAVE ${pad(state.wave)} CLEARED`, 'Field upgrade available.');
  audio.upgrade();
  if (state.boss) {
    state.boss = null;
    ui.bossBar.classList.add('hidden');
  }
  updateHUD();
}

function updateSpawning(dt) {
  if (state.waveQueue.length > 0) {
    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnZombie(state.waveQueue.shift());
      state.spawnTimer = Math.max(0.24, 0.92 - state.wave * 0.035);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Zombie update                                                       */
/* ------------------------------------------------------------------ */
function updateZombies(dt) {
  const px = player.root.position.x;
  const pz = player.root.position.z;
  for (let i = zombies.length - 1; i >= 0; i--) {
    const z = zombies[i];
    if (!z.alive) {
      z.deathTime += dt;
      const t = z.deathTime;
      z.group.rotation.z = Math.min(1.5, t * 3.2);
      z.group.position.y = -Math.max(0, t - 0.55) * 1.1;
      if (t > 1.5) {
        scene.remove(z.group);
        disposeZombieResources(z);
        zombies.splice(i, 1);
      }
      continue;
    }
    if (z.hitFlash > 0) {
      z.hitFlash -= dt;
      const flash = Math.max(0, z.hitFlash / 0.1);
      z.shirtMat.emissive.setHex(0xff2a12);
      z.shirtMat.emissiveIntensity = flash * 1.8;
      z.skinMat.emissive.setHex(0xff2a12);
      z.skinMat.emissiveIntensity = flash * 1.2;
    } else {
      z.shirtMat.emissiveIntensity = 0;
      z.skinMat.emissiveIntensity = 0;
    }

    const dx = px - z.group.position.x;
    const dz = pz - z.group.position.z;
    const dist = Math.hypot(dx, dz) || 0.001;
    let dirX = dx / dist;
    let dirZ = dz / dist;

    // Local separation keeps the horde from collapsing into one body.
    let sepX = 0, sepZ = 0;
    for (const o of zombies) {
      if (o === z || !o.alive) continue;
      const ox = z.group.position.x - o.group.position.x;
      const oz = z.group.position.z - o.group.position.z;
      const d2 = ox * ox + oz * oz;
      if (d2 > 0.001 && d2 < 2.2) {
        const inv = 1 / Math.sqrt(d2);
        sepX += ox * inv * (1 - Math.sqrt(d2) / 1.48);
        sepZ += oz * inv * (1 - Math.sqrt(d2) / 1.48);
      }
    }
    dirX += sepX * 1.5;
    dirZ += sepZ * 1.5;
    const dl = Math.hypot(dirX, dirZ) || 1;
    dirX /= dl; dirZ /= dl;

    z.attackCd = Math.max(0, z.attackCd - dt);
    z.lunge = Math.max(0, z.lunge - dt);
    if (z.isBoss) {
      z.shockCd -= dt;
      if (z.shockCd <= 0 && dist < 9) {
        z.shockCd = 6.5;
        addShockwave(z.group.position.x, z.group.position.z, 6.8, 22);
        audio.slam();
        state.shake = Math.max(state.shake, 0.5);
        showToast('SHOCKWAVE // DASH TO EVADE', 1300);
      }
    }

    const moveSpeed = z.speed * (z.lunge > 0 ? 2.1 : 1);
    const targetVX = dirX * moveSpeed;
    const targetVZ = dirZ * moveSpeed;
    z.velocity.x = damp(z.velocity.x, targetVX, 5.5, dt);
    z.velocity.z = damp(z.velocity.z, targetVZ, 5.5, dt);
    z.group.position.x += (z.velocity.x + z.knock.x) * dt;
    z.group.position.z += (z.velocity.z + z.knock.z) * dt;
    z.knock.multiplyScalar(Math.exp(-8 * dt));
    z.group.position.x = clamp(z.group.position.x, -27.5, 27.5);
    z.group.position.z = clamp(z.group.position.z, -27.5, 27.5);

    const face = Math.atan2(dx, dz);
    z.group.rotation.y = angleLerp(z.group.rotation.y, face, 1 - Math.exp(-dt * 6));
    z.walkPhase += dt * (3.4 + z.speed * 1.4);
    const swing = Math.sin(z.walkPhase) * 0.7;
    z.legs[0].rotation.x = swing;
    z.legs[1].rotation.x = -swing;
    z.arms[0].rotation.x = -1.02 + Math.sin(z.walkPhase + 1) * 0.12;
    z.arms[1].rotation.x = -1.02 - Math.sin(z.walkPhase + 1) * 0.12;
    z.body.position.y = Math.abs(Math.sin(z.walkPhase * 2)) * 0.045;
    z.torso.rotation.x = 0.18 + (z.lunge > 0 ? 0.2 : 0);
    z.body.rotation.z = Math.sin(z.walkPhase) * 0.035;

    const attackRange = z.radius * Math.min(z.scale, 1.3) + 0.95;
    if (dist < attackRange && z.attackCd <= 0) {
      z.attackCd = z.isBoss ? 1.35 : 1.1;
      z.lunge = 0.16;
      damagePlayer(z.damage, z.group.position);
      if (z.isBoss) {
        state.shake = Math.max(state.shake, 0.7);
      }
    }
  }
  if (state.mode === 'playing' && state.waveActive && state.waveQueue.length === 0 && activeZombieCount() === 0) {
    completeWave();
  }
}

/* ------------------------------------------------------------------ */
/* Effects update                                                      */
/* ------------------------------------------------------------------ */
function updateEffects(dt) {
  bloodParticles.update(dt);
  sparkParticles.update(dt);
  emberParticles.update(dt);

  for (const t of tracers) {
    if (t.life > 0) {
      t.life -= dt;
      t.line.material.opacity = Math.max(0, t.life / t.max);
      if (t.life <= 0) t.line.visible = false;
    }
  }
  if (muzzleLife > 0) {
    muzzleLife -= dt;
    muzzleFlash.material.opacity = Math.max(0, muzzleLife / 0.055);
    muzzleLight.intensity = Math.max(0, muzzleLife / 0.055) * 45;
    if (muzzleLife <= 0) {
      muzzleFlash.visible = false;
      muzzleLight.intensity = 0;
      muzzleLight.visible = false;
    }
  }
  if (impactLife > 0) {
    impactLife -= dt;
    impactLight.intensity = Math.max(0, impactLife / 0.08) * 35;
    if (impactLife <= 0) impactLight.visible = false;
  }

  for (let i = decals.length - 1; i >= 0; i--) {
    const d = decals[i];
    d.life -= dt;
    d.mesh.material.opacity = Math.min(0.52, d.life * 0.08);
    if (d.life <= 0) {
      scene.remove(d.mesh);
      d.mesh.geometry.dispose();
      d.mesh.material.dispose();
      decals.splice(i, 1);
    }
  }

  for (let i = spawnRings.length - 1; i >= 0; i--) {
    const r = spawnRings[i];
    r.life -= dt;
    const t = 1 - r.life / r.max;
    r.mesh.scale.setScalar(0.35 + t * r.maxScale);
    r.mesh.material.opacity = (1 - t) * 0.9;
    if (r.life <= 0) {
      scene.remove(r.mesh);
      r.mesh.geometry.dispose();
      r.mesh.material.dispose();
      spawnRings.splice(i, 1);
    }
  }

  for (let i = shockwaves.length - 1; i >= 0; i--) {
    const s = shockwaves[i];
    s.life -= dt;
    const t = 1 - s.life / s.max;
    const radius = 0.4 + t * s.maxRadius;
    s.mesh.scale.setScalar(radius);
    s.mesh.material.opacity = (1 - t) * 0.95;
    if (!s.hit && s.damage > 0) {
      const d = Math.hypot(player.root.position.x - s.x, player.root.position.z - s.z);
      if (Math.abs(d - radius) < 0.55) {
        s.hit = true;
        damagePlayer(s.damage, tmpV.set(s.x, 0, s.z));
      }
    }
    if (s.life <= 0) {
      scene.remove(s.mesh);
      s.mesh.geometry.dispose();
      s.mesh.material.dispose();
      shockwaves.splice(i, 1);
    }
  }

  for (const d of dashTrails) {
    if (d.life > 0) {
      d.life -= dt;
      d.sprite.material.opacity = Math.max(0, d.life / 0.32) * 0.5;
      if (d.life <= 0) d.sprite.visible = false;
    }
  }

  if (damageFlashTimer > 0) { damageFlashTimer -= dt; if (damageFlashTimer <= 0) $('#damage-flash').classList.remove('on'); }
  if (healFlashTimer > 0) { healFlashTimer -= dt; if (healFlashTimer <= 0) $('#heal-flash').classList.remove('on'); }

  for (const d of damageNumbers) {
    if (d.life <= 0) continue;
    d.life -= dt * 0.9;
    if (d.life <= 0) { d.el.style.opacity = '0'; continue; }
    tmpV.copy(d.pos);
    tmpV.y += (1 - d.life) * 1.2;
    tmpV.project(camera);
    const x = (tmpV.x * 0.5 + 0.5) * window.innerWidth + d.drift * (1 - d.life);
    const y = (-tmpV.y * 0.5 + 0.5) * window.innerHeight;
    const scale = d.crit ? 1.15 : 0.95;
    d.el.style.left = `${x}px`;
    d.el.style.top = `${y}px`;
    d.el.style.opacity = String(Math.min(1, d.life * 2.2));
    d.el.style.transform = `translate(-50%,-50%) scale(${scale + (1 - d.life) * 0.2})`;
  }
}

function updateAtmosphere(dt) {
  state.elapsed += dt;

  // Rain follows the camera focus so the arena always feels wet.
  const rp = rain.geometry.attributes.position.array;
  const cx = player.root.position.x;
  const cz = player.root.position.z;
  for (let i = 0; i < RAIN_COUNT; i++) {
    const speed = rainSpeed[i];
    rp[i * 6 + 1] -= speed * dt;
    rp[i * 6 + 4] -= speed * dt;
    rp[i * 6] += dt * 1.6;
    rp[i * 6 + 3] += dt * 1.6;
    if (rp[i * 6 + 1] < 0) {
      const x = cx + rand(-38, 38);
      const z = cz + rand(-38, 38);
      rp[i * 6] = x;
      rp[i * 6 + 1] = 30 + rand(0, 6);
      rp[i * 6 + 2] = z;
      rp[i * 6 + 3] = x + 0.05;
      rp[i * 6 + 4] = rp[i * 6 + 1] - rand(0.35, 0.9);
      rp[i * 6 + 5] = z + 0.04;
    }
  }
  rain.geometry.attributes.position.needsUpdate = true;

  for (const f of fires) {
    const flick = 0.7 + Math.sin(state.elapsed * 11 + f.phase) * 0.18 + Math.sin(state.elapsed * 23 + f.phase * 2) * 0.1;
    if (f.light) f.light.intensity = 105 * flick;
    if (f.pool) f.pool.material.opacity = 0.27 + flick * 0.16;
    f.sprites.forEach((s, i) => {
      s.scale.setScalar((0.8 + i * 0.3) * (0.88 + flick * 0.25));
      s.position.y = 1.28 + i * 0.27 + Math.sin(state.elapsed * 8 + i + f.phase) * 0.06;
      s.material.opacity = 0.52 + flick * 0.22;
    });
    if (Math.random() < dt * 7) {
      emberParticles.spawn(tmpV.set(f.x + rand(-0.3, 0.3), 1.35, f.z + rand(-0.3, 0.3)), 1, 1.5, 0.5, 1.4);
    }
  }

  for (const l of flickerLights) {
    const n = Math.sin(state.elapsed * l.speed + l.phase) * 0.5 + 0.5;
    let value = l.base * (0.88 + n * 0.12);
    if (Math.sin(state.elapsed * 0.37 + l.chance * 20) > 0.985) value *= 0.22;
    if (l.light) l.light.intensity = value;
    else if (l.pool) l.pool.material.opacity = value;
  }

  for (const h of hazeSprites) {
    h.sprite.position.x += Math.sin(state.elapsed * h.speed + h.phase) * dt * 0.12;
    h.sprite.position.y = 0.7 + Math.sin(state.elapsed * h.speed + h.phase) * 0.25;
  }
}

/* ------------------------------------------------------------------ */
/* Camera                                                              */
/* ------------------------------------------------------------------ */
const cameraLook = new THREE.Vector3(0, 1, -2);
const cameraDesired = new THREE.Vector3();
function updateCamera(dt) {
  if (state.mode === 'menu') {
    const a = state.elapsed * 0.055 + 0.7;
    cameraDesired.set(Math.sin(a) * 23, 18.5 + Math.sin(state.elapsed * 0.09) * 0.8, Math.cos(a) * 23);
    camera.position.lerp(cameraDesired, 1 - Math.exp(-dt * 2.5));
    cameraLook.lerp(tmpV.set(0, 1.1, -2), 1 - Math.exp(-dt * 3));
    camera.lookAt(cameraLook);
    return;
  }

  const inGame = state.mode === 'playing' || state.mode === 'intermission' || state.mode === 'paused' || state.mode === 'upgrade' || state.mode === 'gameover';
  if (!inGame) return;
  const follow = state.mode === 'gameover' ? 0.55 : 1;
  cameraDesired.set(
    player.root.position.x + player.aimDir.x * 1.5 * follow,
    26.5,
    player.root.position.z + 19.2 + player.aimDir.z * 1.1 * follow
  );
  camera.position.lerp(cameraDesired, 1 - Math.exp(-dt * 4.8));
  tmpV.copy(player.root.position).addScaledVector(player.aimDir, state.mode === 'gameover' ? 0 : 2.8);
  tmpV.y = 1.0;
  cameraLook.lerp(tmpV, 1 - Math.exp(-dt * 5.5));
  if (state.shake > 0.001) {
    camera.position.x += rand(-1, 1) * state.shake * 0.36;
    camera.position.y += rand(-1, 1) * state.shake * 0.24;
    camera.position.z += rand(-1, 1) * state.shake * 0.26;
    state.shake *= Math.exp(-7.5 * dt);
  }
  camera.lookAt(cameraLook);
}

/* ------------------------------------------------------------------ */
/* HUD                                                                 */
/* ------------------------------------------------------------------ */
function updateBossBar() {
  if (!state.boss || !state.boss.alive) {
    ui.bossBar.classList.add('hidden');
    return;
  }
  ui.bossBar.classList.remove('hidden');
  const pct = clamp(state.boss.hp / state.boss.maxHp, 0, 1);
  ui.bossFill.style.width = `${pct * 100}%`;
  ui.bossHp.textContent = `${Math.ceil(pct * 100)}%`;
}

function updateHUD() {
  ui.waveLabel.textContent = `WAVE ${pad(Math.max(1, state.wave))}`;
  const progress = state.waveTotal > 0 ? clamp(state.waveKilled / state.waveTotal, 0, 1) : 0;
  ui.waveFill.style.width = `${progress * 100}%`;
  const hostiles = activeZombieCount() + state.waveQueue.length;
  ui.hostiles.textContent = `HOSTILES ${pad(hostiles)}`;
  if (state.mode === 'intermission') ui.waveStatus.textContent = 'CLEARED';
  else if (state.waveActive) ui.waveStatus.textContent = hostiles > 0 ? 'ENGAGED' : 'SWEEPING';
  else ui.waveStatus.textContent = 'STANDBY';

  ui.score.textContent = pad(state.score, 6);
  ui.kills.textContent = pad(state.kills);
  ui.best.textContent = pad(state.best.score, 6);

  const hpPct = clamp(player.health / player.maxHealth, 0, 1);
  ui.hpNum.textContent = Math.ceil(player.health);
  ui.hpFill.style.width = `${hpPct * 100}%`;
  if (hpPct < 0.3) {
    ui.hpFill.style.background = 'linear-gradient(90deg,#b3120a,#ff4b3a)';
    ui.hpStatus.textContent = 'CRITICAL';
    ui.hpStatus.style.color = 'var(--red)';
  } else if (hpPct < 0.6) {
    ui.hpFill.style.background = 'linear-gradient(90deg,#b3681a,#ffb35c)';
    ui.hpStatus.textContent = 'WOUNDED';
    ui.hpStatus.style.color = 'var(--amber)';
  } else {
    ui.hpFill.style.background = 'linear-gradient(90deg,#25b77f,#6dffca)';
    ui.hpStatus.textContent = 'STABLE';
    ui.hpStatus.style.color = 'var(--teal)';
  }

  const nearest = nearestZombie(80);
  if (nearest) {
    const d = nearest.group.position.distanceTo(player.root.position);
    ui.threat.textContent = d < 5 ? `CONTACT ${d.toFixed(0)}M // CLOSE` : `CONTACT ${d.toFixed(0)}M`;
  } else {
    ui.threat.textContent = 'NO CONTACT';
  }

  ui.ammo.textContent = pad(weapon.mag);
  ui.reserve.textContent = '∞';
  if (weapon.reloading) {
    const p = 1 - weapon.reloadTimer / weapon.reloadTime;
    ui.ammoFill.style.width = `${clamp(p, 0, 1) * 100}%`;
    ui.ammoFill.style.background = 'var(--amber)';
    ui.reload.textContent = 'RELOADING';
    ui.reload.classList.add('active');
  } else {
    ui.ammoFill.style.width = `${clamp(weapon.mag / weapon.magSize, 0, 1) * 100}%`;
    ui.ammoFill.style.background = weapon.mag === 0 ? 'var(--red)' : 'var(--orange)';
    ui.reload.textContent = weapon.mag === 0 ? 'EMPTY // R TO RELOAD' : 'READY';
    ui.reload.classList.remove('active');
  }

  const maxCd = 2.4 * mods.dashCooldown;
  ui.dashFill.style.width = `${clamp(1 - player.dashCooldown / maxCd, 0, 1) * 100}%`;

  if (state.combo > 1 && state.comboTimer > 0) {
    ui.combo.classList.add('show');
    ui.comboNum.textContent = state.combo;
  } else {
    ui.combo.classList.remove('show');
  }

  updateBossBar();

  let hot = false;
  for (const z of zombies) {
    if (!z.alive) continue;
    const dx = z.group.position.x - player.aimPoint.x;
    const dz = z.group.position.z - player.aimPoint.z;
    if (dx * dx + dz * dz < 1.8) { hot = true; break; }
  }
  ui.crosshair.classList.toggle('hot', hot);
}

/* ------------------------------------------------------------------ */
/* Game flow                                                           */
/* ------------------------------------------------------------------ */
function resetMods() {
  mods.damage = 1; mods.fireRate = 1; mods.magBonus = 0; mods.speed = 1;
  mods.maxHealthBonus = 0; mods.reload = 1; mods.pierce = 0; mods.lifesteal = 0;
  mods.crit = 0; mods.dashCooldown = 1; mods.pellets = 1;
}

function startRun() {
  audio.init();
  saveBest();
  clearZombies();
  clearPickups();
  clearEffects();
  ui.gameover.classList.add('hidden');
  ui.pause.classList.add('hidden');
  ui.upgrade.classList.add('hidden');
  ui.menu.classList.add('hidden');
  ui.hud.classList.remove('hidden');

  resetMods();
  player.alive = true;
  player.root.position.set(0, 0, 0);
  player.root.rotation.y = Math.PI;
  player.aimDir.set(0, 0, -1);
  player.aimPoint.set(0, 0.9, -8);
  player.velocity.set(0, 0, 0);
  player.health = 100;
  player.maxHealth = 100;
  player.dashCooldown = 0;
  player.dashTimer = 0;
  player.invuln = 0;
  player.walkPhase = 0;

  weapon.magSize = 30;
  weapon.mag = 30;
  weapon.reloading = false;
  weapon.reloadTimer = 0;
  weapon.fireTimer = 0;
  recalcStats();

  state.mode = 'playing';
  state.wave = 0;
  state.score = 0;
  state.kills = 0;
  state.combo = 0;
  state.comboTimer = 0;
  state.waveKilled = 0;
  state.waveTotal = 0;
  state.waveQueue = [];
  state.boss = null;
  state.shake = 0;
  state.clearBonus = 0;
  input.firing = false;
  input.touchMove.set(0, 0);
  input.mouseNDC.set(0, -0.15);

  camera.position.set(0, 25.4, 18.2);
  cameraLook.set(0, 1, -2);
  input.mouseX = window.innerWidth / 2;
  input.mouseY = window.innerHeight * 0.44;
  input.mouseNDC.set(0, 0.08);
  if (!isTouch) setCrosshair(input.mouseX, input.mouseY);
  playerShadow.position.set(0, 0.008, 0);
  updateMenuBest();
  startWave(1);
  updateHUD();
}

function returnToMenu() {
  saveBest();
  clearZombies();
  clearPickups();
  clearEffects();
  ui.gameover.classList.add('hidden');
  ui.pause.classList.add('hidden');
  ui.upgrade.classList.add('hidden');
  ui.hud.classList.add('hidden');
  ui.menu.classList.remove('hidden');
  ui.banner.classList.remove('show');
  state.mode = 'menu';
  state.score = 0;
  state.kills = 0;
  state.wave = 0;
  state.combo = 0;
  player.alive = true;
  player.health = player.maxHealth;
  player.root.position.set(0, 0, 0);
  player.root.rotation.y = Math.PI;
  player.velocity.set(0, 0, 0);
  player.body.position.y = 0;
  input.firing = false;
  updateMenuBest();
}

function pauseGame() {
  if (state.mode !== 'playing' && state.mode !== 'intermission') return;
  state.prevMode = state.mode;
  state.mode = 'paused';
  input.firing = false;
  ui.pause.classList.remove('hidden');
}

function resumeGame() {
  if (state.mode !== 'paused') return;
  state.mode = state.prevMode;
  ui.pause.classList.add('hidden');
  audio.init();
}

function openUpgrade() {
  if (state.mode !== 'intermission') return;
  state.mode = 'upgrade';
  input.firing = false;
  state.upgradeChoices = [...UPGRADES].sort(() => Math.random() - 0.5).slice(0, 3);
  ui.upgradeWave.textContent = pad(state.wave);
  ui.upgradeScore.textContent = state.clearBonus;
  ui.cards.innerHTML = '';
  state.upgradeChoices.forEach((u, i) => {
    const btn = document.createElement('button');
    btn.className = 'upgrade-card';
    btn.type = 'button';
    btn.innerHTML = `
      <div class="uc-top"><div class="uc-icon">${u.icon}</div><div class="uc-key">[${i + 1}]</div></div>
      <div><div class="uc-name">${u.name}</div></div>
      <p class="uc-desc">${u.desc}</p>
      <div class="uc-tag"><span>${u.tag}</span><b>SELECT</b></div>
    `;
    btn.addEventListener('click', () => chooseUpgrade(i));
    ui.cards.appendChild(btn);
  });
  ui.upgrade.classList.remove('hidden');
  audio.upgrade();
}

function chooseUpgrade(index) {
  if (state.mode !== 'upgrade') return;
  const upgrade = state.upgradeChoices[index];
  if (!upgrade) return;
  upgrade.apply();
  recalcStats();
  player.health = Math.min(player.maxHealth, player.health);
  if (upgrade.id === 'health') player.health = Math.min(player.maxHealth, player.health + 30);
  ui.upgrade.classList.add('hidden');
  state.mode = 'playing';
  audio.upgrade();
  showToast(`${upgrade.name} INSTALLED`, 1500);
  startWave(state.wave + 1);
  updateHUD();
}

/* ------------------------------------------------------------------ */
/* Input                                                               */
/* ------------------------------------------------------------------ */
function setCrosshair(x, y) {
  ui.crosshair.style.left = `${x}px`;
  ui.crosshair.style.top = `${y}px`;
}

window.addEventListener('mousemove', (e) => {
  input.mouseX = e.clientX;
  input.mouseY = e.clientY;
  input.mouseNDC.x = (e.clientX / window.innerWidth) * 2 - 1;
  input.mouseNDC.y = -(e.clientY / window.innerHeight) * 2 + 1;
  if (!isTouch) setCrosshair(e.clientX, e.clientY);
});

canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse' && e.button === 0 && state.mode === 'playing') {
    input.firing = true;
  }
});
window.addEventListener('pointerup', (e) => {
  if (e.pointerType === 'mouse' && e.button === 0) input.firing = false;
});
window.addEventListener('blur', () => {
  input.keys.clear();
  input.firing = false;
  input.touchFiring = false;
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && (state.mode === 'playing' || state.mode === 'intermission')) pauseGame();
});
document.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  if (e.repeat) {
    if (['KeyW', 'KeyA', 'KeyS', 'KeyD'].includes(e.code)) input.keys.add(e.code);
    return;
  }
  input.keys.add(e.code);
  if (e.code === 'Space') startDash();
  if (e.code === 'KeyR') startReload();
  if (e.code === 'Escape' || e.code === 'KeyP') {
    if (state.mode === 'paused') resumeGame();
    else pauseGame();
  }
  if (e.code === 'KeyM') toggleAudio();
  if (state.mode === 'upgrade') {
    if (e.code === 'Digit1') chooseUpgrade(0);
    if (e.code === 'Digit2') chooseUpgrade(1);
    if (e.code === 'Digit3') chooseUpgrade(2);
  }
  if (state.mode === 'menu' && e.code === 'Enter') startRun();
});
window.addEventListener('keyup', (e) => input.keys.delete(e.code));

// Touch joystick.
{
  const joy = $('#joystick');
  const knob = $('#joystick-knob');
  let joyId = null;
  const updateJoy = (e) => {
    const rect = joy.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    let dx = e.clientX - cx;
    let dy = e.clientY - cy;
    const len = Math.hypot(dx, dy);
    const max = rect.width * 0.36;
    if (len > max) { dx = dx / len * max; dy = dy / len * max; }
    input.touchMove.set(dx / max, dy / max);
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  joy.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    joyId = e.pointerId;
    joy.setPointerCapture(joyId);
    updateJoy(e);
  });
  joy.addEventListener('pointermove', (e) => {
    if (e.pointerId === joyId) updateJoy(e);
  });
  const release = (e) => {
    if (e.pointerId !== joyId) return;
    joyId = null;
    input.touchMove.set(0, 0);
    knob.style.transform = 'translate(0,0)';
  };
  joy.addEventListener('pointerup', release);
  joy.addEventListener('pointercancel', release);
}

const fireBtn = $('#fire-btn');
fireBtn.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  if (state.mode === 'playing') {
    input.firing = true;
    fireBtn.setPointerCapture(e.pointerId);
  }
});
const releaseFire = () => { input.firing = false; };
fireBtn.addEventListener('pointerup', releaseFire);
fireBtn.addEventListener('pointercancel', releaseFire);
fireBtn.addEventListener('pointerleave', releaseFire);
$('#dash-btn').addEventListener('pointerdown', (e) => { e.preventDefault(); startDash(); });
$('#reload-btn').addEventListener('pointerdown', (e) => { e.preventDefault(); startReload(); });

/* ------------------------------------------------------------------ */
/* UI bindings                                                         */
/* ------------------------------------------------------------------ */
$('#start-btn').addEventListener('click', startRun);
$('#resume-btn').addEventListener('click', resumeGame);
$('#restart-btn').addEventListener('click', () => { ui.pause.classList.add('hidden'); startRun(); });
$('#redeploy-btn').addEventListener('click', startRun);
$('#menu-btn').addEventListener('click', returnToMenu);

function updateAudioUI() {
  ui.audioToggle.classList.toggle('off', audio.muted);
  ui.audioToggle.innerHTML = `AUDIO <b>${audio.muted ? 'OFF' : 'ON'}</b>`;
  ui.pauseAudio.textContent = `AUDIO // ${audio.muted ? 'OFF' : 'ON'}`;
}
function toggleAudio() {
  audio.init();
  audio.setMuted(!audio.muted);
  updateAudioUI();
  try { localStorage.setItem('deadzone_muted', audio.muted ? '1' : '0'); } catch {}
}
ui.audioToggle.addEventListener('click', toggleAudio);
ui.pauseAudio.addEventListener('click', toggleAudio);
ui.pauseBtn.addEventListener('click', () => {
  if (state.mode === 'paused') resumeGame();
  else pauseGame();
});

/* ------------------------------------------------------------------ */
/* Main loop                                                           */
/* ------------------------------------------------------------------ */
function updateWeapon(dt) {
  if (weapon.reloading) {
    weapon.reloadTimer -= dt;
    if (weapon.reloadTimer <= 0) finishReload();
    return;
  }
  weapon.fireTimer = Math.max(0, weapon.fireTimer - dt);
  if (input.firing && state.mode === 'playing') {
    if (weapon.mag <= 0) startReload();
    else if (weapon.fireTimer <= 0) fireWeapon();
  }
}

function updateCombo(dt) {
  if (state.comboTimer > 0) {
    state.comboTimer -= dt;
    if (state.comboTimer <= 0) state.combo = 0;
  }
}

function updateGame(dt) {
  updatePlayer(dt);
  updateWeapon(dt);
  updatePickups(dt);
  updateCombo(dt);
  if (state.mode === 'playing') {
    updateSpawning(dt);
    updateZombies(dt);
  } else if (state.mode === 'intermission') {
    state.intermissionTimer -= dt;
    if (state.intermissionTimer <= 0) openUpgrade();
  }
}

let fpsSmooth = 60;
function animate() {
  requestAnimationFrame(animate);
  const rawDt = clock.getDelta();
  fpsSmooth = lerp(fpsSmooth, 1 / Math.max(0.001, rawDt), 0.04);
  const dt = Math.min(rawDt, PERF ? 0.1 : 0.05);
  updateAtmosphere(dt);
  if (state.mode === 'playing' || state.mode === 'intermission') updateGame(dt);
  updateCamera(dt);
  updateEffects(dt);
  if (state.mode !== 'menu') updateHUD();
  if (state.mode === 'menu') {
    player.body.position.y = Math.sin(state.elapsed * 1.4) * 0.012;
    player.armL.rotation.x = -0.55 + Math.sin(state.elapsed * 0.8) * 0.02;
    player.armR.rotation.x = -0.8 + Math.sin(state.elapsed * 0.8 + 1) * 0.015;
  }
  renderer.render(scene, camera);
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */
try {
  if (localStorage.getItem('deadzone_muted') === '1') audio.muted = true;
} catch {}
updateAudioUI();

setCrosshair(window.innerWidth / 2, window.innerHeight / 2);
updateMenuBest();
ui.reserve.textContent = '∞';
ui.best.textContent = pad(state.best.score, 6);
updateHUD();
window.__deadzone = {
  state, player, zombies, weapon, mods, camera, scene, renderer, environment, PERF,
  startRun, spawnZombie, startWave, completeWave, damageZombie, killZombie, damagePlayer, openUpgrade, chooseUpgrade,
  pauseGame, resumeGame, returnToMenu,
  get fps() { return fpsSmooth; },
};
animate();


