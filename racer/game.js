// WANTED HEAT — Night City Racer
// Прототип гонки в духе NFS Most Wanted (погони, "тепло", маршруты-чекпоинты)
// с ночной неоновой картинкой в стиле NFS (2015): мокрый асфальт, дождь, фары.
// Three.js r160 (vendor/three.module.min.js, MIT). Вся графика — процедурные
// текстуры на canvas, ассетов извне нет.
import * as THREE from './vendor/three.module.min.js';

// ---------------------------------------------------------------- utils
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (a, b, lambda, dt) => lerp(a, b, 1 - Math.exp(-lambda * dt));
const wrapAngle = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
const angleDamp = (a, b, lambda, dt) => a + wrapAngle(b - a) * (1 - Math.exp(-lambda * dt));
function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rng = mulberry32(20151023); // NFS (2015) — дата выхода
const rand = (a, b) => a + rng() * (b - a);
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
function storeGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function storeSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* iframe sandbox */ } }

// ---------------------------------------------------------------- DOM
const $ = (id) => document.getElementById(id);
const hudEl = $('hud'), scoreEl = $('score'), timeEl = $('route-time'), heatEl = $('heat');
const speedEl = $('speed-value'), nitroFill = $('nitro-fill'), distEl = $('dist-value'), navArrow = $('nav-arrow');
const popupsEl = $('popups'), menuEl = $('menu'), pauseEl = $('pause'), bustedEl = $('busted');
const minimapCtx = $('minimap').getContext('2d');

function showPopup(text, cls = '') {
  const d = document.createElement('div');
  d.className = 'popup ' + cls; d.textContent = text;
  popupsEl.appendChild(d);
  setTimeout(() => d.remove(), 1550);
  while (popupsEl.children.length > 4) popupsEl.firstChild.remove();
}

// ---------------------------------------------------------------- renderer / scene
const container = $('game');
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.29; // +15% яркости по итогам плейтеста
container.appendChild(renderer.domElement);

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x070b16);
scene.fog = new THREE.FogExp2(0x0d1628, 0.0031);

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 1600);
camera.position.set(0, 8, -14);

scene.add(new THREE.HemisphereLight(0x8fb4ff, 0x201812, 0.68));
const moonLight = new THREE.DirectionalLight(0xbfd4ff, 0.66);
moonLight.position.set(-140, 220, -80);
scene.add(moonLight);

// ---------------------------------------------------------------- procedural textures
function makeGlowTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(0.25, 'rgba(255,255,255,.55)');
  grad.addColorStop(0.6, 'rgba(255,255,255,.16)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
}
const glowTex = makeGlowTexture();

function makeBuildingTexture(base, litRatio) {
  const c = document.createElement('canvas'); c.width = 128; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = base; g.fillRect(0, 0, 128, 256);
  const cols = 8, rows = 18, ww = 128 / cols, wh = 256 / rows;
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
    const lit = rng() < litRatio;
    if (lit) g.fillStyle = pick(['#ffd9a0', '#fff3cf', '#bfe3ff', '#ffc4e0', '#d8fff0']);
    else g.fillStyle = rng() < 0.5 ? '#0b1018' : '#141b28';
    g.globalAlpha = lit ? rand(0.55, 1) : 1;
    g.fillRect(x * ww + 2.5, y * wh + 3, ww - 5, wh - 6);
  }
  g.globalAlpha = 1;
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const buildingSideMats = ['#232b3a', '#2b2430', '#1d2833', '#33291f'].map((base) => {
  const tex = makeBuildingTexture(base, 0.42);
  return new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: 0xffffff, emissiveIntensity: 0.63, color: 0x8a93a3, roughness: 0.85, metalness: 0.15 });
});
const buildingRoofMat = new THREE.MeshStandardMaterial({ color: 0x11151d, roughness: 0.95 });
const buildingMatSets = buildingSideMats.map((s) => [s, s, buildingRoofMat, buildingRoofMat, s, s]);

function makeNeonTexture(text, color) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 128;
  const g = c.getContext('2d');
  g.clearRect(0, 0, 512, 128);
  g.font = 'italic 900 62px Arial';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.shadowColor = color; g.shadowBlur = 34;
  g.strokeStyle = color; g.lineWidth = 4;
  g.strokeText(text, 256, 66); g.strokeText(text, 256, 66);
  g.shadowBlur = 12; g.fillStyle = '#ffffff';
  g.fillText(text, 256, 66);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
function makeGlowSprite(color, scale, opacity) {
  const m = new THREE.SpriteMaterial({ map: glowTex, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending });
  const s = new THREE.Sprite(m); s.scale.set(scale, scale, 1);
  return s;
}

// ---------------------------------------------------------------- city
// Расширенный город v4: НЕравномерная сетка (разные интервалы по осям) +
// две диагональные авеню. Играбельная зона ~900x900 м (было 570x570).
const ROAD_X = [-410, -327, -252, -176, -98, -21, 58, 139, 219, 307, 410];
const ROAD_Z = [-418, -331, -259, -184, -103, -27, 51, 132, 205, 292, 398];
const ROADS = ROAD_X; // совместимость для pick() и старых мест
const ROAD_HALF = 7;
const WORLD_BOUND = 448;
const DIAGONALS = [
  { ax: -438, az: -438, bx: 438, bz: 438 },   // главная диагональ СЗ->ЮВ
  { ax: -438, az: 318, bx: 318, bz: -438 },   // авеню x+z=-120
];
function distToSegment(x, z, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const len2 = dx * dx + dz * dz;
  const t = len2 ? clamp(((x - ax) * dx + (z - az) * dz) / len2, 0, 1) : 0;
  return Math.hypot(x - (ax + dx * t), z - (az + dz * t));
}
function nearDiagonal(x, z, clearance) {
  return DIAGONALS.some((d) => distToSegment(x, z, d.ax, d.az, d.bx, d.bz) <= clearance);
}
const unitBox = new THREE.BoxGeometry(1, 1, 1); unitBox.translate(0, 0.5, 0);
const flatBox = new THREE.BoxGeometry(1, 1, 1);
const colliders = []; // {minX,maxX,minZ,maxZ}

{ // земля + дальний горизонт-силуэты
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(2600, 2600),
    new THREE.MeshStandardMaterial({ color: 0x14171e, roughness: 0.95, metalness: 0.05 }));
  ground.rotation.x = -Math.PI / 2; ground.receiveShadow = true; scene.add(ground);

  const silhouetteMat = new THREE.MeshBasicMaterial({ color: 0x0a0f1a, fog: false });
  for (let i = 0; i < 56; i++) {
    const a = (i / 56) * Math.PI * 2 + rand(-0.05, 0.05);
    const r = rand(540, 720);
    const h = rand(50, 150);
    const b = new THREE.Mesh(unitBox, silhouetteMat);
    b.scale.set(rand(30, 60), h, rand(30, 60));
    b.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
    b.rotation.y = a;
    scene.add(b);
  }
}

{ // дороги (мокрый асфальт) + разметка: неравномерная сетка + диагонали
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x232936, roughness: 0.30, metalness: 0.35 });
  const cityLen = 880;
  for (const x of ROAD_X) {
    const v = new THREE.Mesh(new THREE.PlaneGeometry(ROAD_HALF * 2, cityLen), roadMat);
    v.rotation.x = -Math.PI / 2; v.position.set(x, 0.02, 0); v.receiveShadow = true; scene.add(v);
  }
  for (const z of ROAD_Z) {
    const hz = new THREE.Mesh(new THREE.PlaneGeometry(cityLen, ROAD_HALF * 2), roadMat);
    hz.rotation.x = -Math.PI / 2; hz.position.set(0, 0.021, z); hz.receiveShadow = true; scene.add(hz);
  }
  for (const d of DIAGONALS) {
    const len = Math.hypot(d.bx - d.ax, d.bz - d.az);
    const geo = new THREE.PlaneGeometry(len, ROAD_HALF * 2 + 2);
    geo.rotateX(-Math.PI / 2);
    const av = new THREE.Mesh(geo, roadMat);
    av.position.set((d.ax + d.bx) / 2, 0.024, (d.az + d.bz) / 2);
    av.rotation.y = -Math.atan2(d.bz - d.az, d.bx - d.ax);
    av.receiveShadow = true; scene.add(av);
  }
  const dashGeoZ = new THREE.PlaneGeometry(0.35, 3); dashGeoZ.rotateX(-Math.PI / 2);
  const dashGeoX = new THREE.PlaneGeometry(3, 0.35); dashGeoX.rotateX(-Math.PI / 2);
  const dashMat = new THREE.MeshBasicMaterial({ color: 0xcbb26a });
  const perRoad = Math.floor(cityLen / 7);
  const dashesZ = new THREE.InstancedMesh(dashGeoZ, dashMat, perRoad * ROAD_X.length);
  const dashesX = new THREE.InstancedMesh(dashGeoX, dashMat, perRoad * ROAD_Z.length);
  const dummy = new THREE.Object3D();
  let iz = 0, ix = 0;
  for (const x of ROAD_X) for (let i = 0; i < perRoad; i++) {
    const t = -cityLen / 2 + 3.5 + i * 7;
    dummy.position.set(x, 0.045, t); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
    dashesZ.setMatrixAt(iz++, dummy.matrix);
  }
  for (const z of ROAD_Z) for (let i = 0; i < perRoad; i++) {
    const t = -cityLen / 2 + 3.5 + i * 7;
    dummy.position.set(t, 0.046, z); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
    dashesX.setMatrixAt(ix++, dummy.matrix);
  }
  scene.add(dashesZ, dashesX);
  let diagDashCount = 0;
  for (const d of DIAGONALS) diagDashCount += Math.max(0, Math.floor((Math.hypot(d.bx - d.ax, d.bz - d.az) - 3.5) / 7) + 1);
  const diagDashes = new THREE.InstancedMesh(dashGeoX, dashMat, diagDashCount);
  let id = 0;
  for (const d of DIAGONALS) {
    const len = Math.hypot(d.bx - d.ax, d.bz - d.az);
    const ux = (d.bx - d.ax) / len, uz = (d.bz - d.az) / len;
    const rot = -Math.atan2(d.bz - d.az, d.bx - d.ax);
    for (let t = 3.5; t < len; t += 7) {
      dummy.position.set(d.ax + ux * t, 0.047, d.az + uz * t);
      dummy.rotation.set(0, rot, 0); dummy.updateMatrix();
      diagDashes.setMatrixAt(id++, dummy.matrix);
    }
  }
  scene.add(diagDashes);
}

const neonWords = ['TURBO', 'SPEED', 'GARAGE 24H', 'HOTEL', 'NITRO', 'DOWNTOWN', 'RAMEN', 'CLUB HEAT', '24H', 'OCTANE'];
{
  // Здания по НЕравномерным ячейкам сетки: каждый квартал — свой тип застройки
  // (4 дома / башня с пристроями / плиты / двор-периметр / почти пустая площадь),
  // часть зданий повёрнута на малый угол. Коллайдер повёрнутого здания —
  // честный AABB по полуосям. Вдоль диагональных авеню здания не ставим.
  const signCandidates = [];
  const padGeo = new THREE.PlaneGeometry(1, 1); padGeo.rotateX(-Math.PI / 2);
  const cellCount = (ROAD_X.length - 1) * (ROAD_Z.length - 1);
  const pads = new THREE.InstancedMesh(padGeo,
    new THREE.MeshStandardMaterial({ color: 0x191e27, roughness: 0.92, metalness: 0.08 }), cellCount);
  const dummy = new THREE.Object3D();
  let padIdx = 0;
  function addBuilding(cx, cz, w, d, rot, minH, maxH, cell) {
    const cos = Math.abs(Math.cos(rot)), sin = Math.abs(Math.sin(rot));
    const hx = (w / 2) * cos + (d / 2) * sin;
    const hz = (w / 2) * sin + (d / 2) * cos;
    if (cell.maxX - cell.minX < hx * 2 + 1 || cell.maxZ - cell.minZ < hz * 2 + 1) return false;
    const x = clamp(cx, cell.minX + hx, cell.maxX - hx);
    const z = clamp(cz, cell.minZ + hz, cell.maxZ - hz);
    if (nearDiagonal(x, z, Math.max(hx, hz) + ROAD_HALF + 3)) return false;
    const distC = Math.hypot(x, z);
    const h = rand(minH, maxH) + Math.max(0, 1 - distC / 560) * rand(14, 38);
    const mesh = new THREE.Mesh(unitBox, pick(buildingMatSets));
    mesh.scale.set(w, h, d);
    mesh.position.set(x, 0, z);
    mesh.rotation.y = rot;
    scene.add(mesh);
    colliders.push({ minX: x - hx - 0.4, maxX: x + hx + 0.4, minZ: z - hz - 0.4, maxZ: z + hz + 0.4 });
    const rot90 = Math.round(rot / (Math.PI / 2)) * (Math.PI / 2);
    if (h > 19 && Math.abs(wrapAngle(rot - rot90)) < 0.02 && rng() < 0.55) {
      signCandidates.push({ x, z, w: hx * 2, d: hz * 2, h });
    }
    return true;
  }
  for (let i = 0; i < ROAD_X.length - 1; i++) for (let j = 0; j < ROAD_Z.length - 1; j++) {
    const cell = {
      minX: ROAD_X[i] + ROAD_HALF + 3, maxX: ROAD_X[i + 1] - ROAD_HALF - 3,
      minZ: ROAD_Z[j] + ROAD_HALF + 3, maxZ: ROAD_Z[j + 1] - ROAD_HALF - 3,
    };
    const W = cell.maxX - cell.minX, D = cell.maxZ - cell.minZ;
    const cx = (cell.minX + cell.maxX) / 2, cz = (cell.minZ + cell.maxZ) / 2;
    dummy.position.set(cx, 0.012, cz); dummy.rotation.set(0, 0, 0);
    dummy.scale.set(W + 4, 1, D + 4); dummy.updateMatrix();
    pads.setMatrixAt(padIdx++, dummy.matrix);
    dummy.scale.set(1, 1, 1);
    const layout = rng();
    const rotBase = rng() < 0.25 ? rand(-0.14, 0.14) : 0;
    if (layout < 0.30) { // четыре дома по углам
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        if (rng() < 0.14) continue;
        addBuilding(cx + sx * W * 0.25 + rand(-2, 2), cz + sz * D * 0.25 + rand(-2, 2),
          W * rand(0.30, 0.40), D * rand(0.30, 0.40), rotBase + (rng() < 0.2 ? Math.PI / 2 : 0), 12, 30, cell);
      }
    } else if (layout < 0.55) { // башня + пристрои (L/T-масса)
      addBuilding(cx + rand(-3, 3), cz + rand(-3, 3), W * rand(0.34, 0.46), D * rand(0.32, 0.44), rotBase, 18, 36, cell);
      addBuilding(cx - W * 0.33, cz - D * 0.32, W * rand(0.20, 0.28), D * rand(0.18, 0.26), rotBase, 9, 20, cell);
      addBuilding(cx + W * 0.33, cz + D * 0.33, W * rand(0.20, 0.28), D * rand(0.18, 0.26), rotBase, 9, 20, cell);
      if (rng() < 0.5) addBuilding(cx + W * 0.32, cz - D * 0.33, W * rand(0.16, 0.24), D * rand(0.16, 0.24), rotBase, 8, 18, cell);
    } else if (layout < 0.75) { // три плиты, средняя может отсутствовать
      for (let k = 0; k < 3; k++) {
        if (k === 1 && rng() < 0.25) continue;
        addBuilding(cell.minX + W * (k + 0.5) / 3, cz + rand(-3, 3),
          W * rand(0.24, 0.29), D * rand(0.55, 0.78), rng() < 0.18 ? Math.PI / 2 + rotBase : rotBase, 10, 26, cell);
      }
    } else if (layout < 0.90) { // периметр вокруг двора
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
        addBuilding(cx + sx * W * 0.29, cz + sz * D * 0.29,
          W * rand(0.28, 0.36), D * rand(0.28, 0.36), rotBase, 10, 24, cell);
      }
      if (rng() < 0.45) addBuilding(cx, cz, W * 0.22, D * 0.22, rotBase, 8, 18, cell);
    } else { // почти пустая площадь/парковка: здания только по краям
      addBuilding(cx - W * 0.28, cz - D * 0.32, W * rand(0.36, 0.44), D * 0.26, rotBase, 10, 22, cell);
      addBuilding(cx + W * 0.30, cz + D * 0.33, W * rand(0.28, 0.36), D * 0.26, rotBase, 14, 30, cell);
    }
  }
  scene.add(pads);
  // неоновые вывески на части зданий
  for (let i = 0; i < Math.min(20, signCandidates.length); i++) {
    const b = pick(signCandidates);
    const word = pick(neonWords);
    const color = pick(['#35e0ff', '#ff4757', '#ffd76a', '#ff8a2a', '#b45cff']);
    const tex = makeNeonTexture(word, color);
    const sign = new THREE.Mesh(new THREE.PlaneGeometry(Math.min(b.w * 0.85, 15), Math.min(b.w * 0.85, 15) / 4),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    const nearRoadX = ROAD_X.reduce((best, r) => Math.abs(r - b.x) < Math.abs(best - b.x) ? r : best, ROAD_X[0]);
    const nearRoadZ = ROAD_Z.reduce((best, r) => Math.abs(r - b.z) < Math.abs(best - b.z) ? r : best, ROAD_Z[0]);
    const dx = Math.abs(nearRoadX - b.x), dz = Math.abs(nearRoadZ - b.z);
    if (dx < dz) {
      const sgn = Math.sign(nearRoadX - b.x) || 1;
      sign.position.set(b.x + sgn * (b.w / 2 + 0.4), rand(7, Math.min(16, b.h - 3)), b.z);
      sign.rotation.y = sgn > 0 ? Math.PI / 2 : -Math.PI / 2;
    } else {
      const sgn = Math.sign(nearRoadZ - b.z) || 1;
      sign.position.set(b.x, rand(7, Math.min(16, b.h - 3)), b.z + sgn * (b.d / 2 + 0.4));
      sign.rotation.y = sgn > 0 ? 0 : Math.PI;
    }
    scene.add(sign);
  }
}

{ // фонари: стойки instanced + светящиеся точки одним draw call
  const poleGeo = new THREE.CylinderGeometry(0.09, 0.13, 6, 6); poleGeo.translate(0, 3, 0);
  const bulbGeo = new THREE.SphereGeometry(0.24, 8, 6); bulbGeo.translate(0, 6.05, 0);
  const positions = [];
  for (const x of ROAD_X) for (let t = -400; t <= 400; t += 32) {
    positions.push([x - ROAD_HALF - 1.2, t]); positions.push([x + ROAD_HALF + 1.2, t + 16]);
  }
  for (const z of ROAD_Z) for (let t = -400; t <= 400; t += 32) {
    positions.push([t, z - ROAD_HALF - 1.2]); positions.push([t + 16, z + ROAD_HALF + 1.2]);
  }
  for (const d of DIAGONALS) {
    const len = Math.hypot(d.bx - d.ax, d.bz - d.az);
    const ux = (d.bx - d.ax) / len, uz = (d.bz - d.az) / len;
    const px = -uz, pz = ux;
    for (let t = 26; t < len - 12; t += 32) {
      const bx = d.ax + ux * t, bz = d.az + uz * t;
      positions.push([bx + px * (ROAD_HALF + 2.2), bz + pz * (ROAD_HALF + 2.2)]);
      positions.push([bx - px * (ROAD_HALF + 2.2), bz - pz * (ROAD_HALF + 2.2)]);
    }
  }
  const poles = new THREE.InstancedMesh(poleGeo, new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.7, metalness: 0.6 }), positions.length);
  const bulbs = new THREE.InstancedMesh(bulbGeo, new THREE.MeshBasicMaterial({ color: 0xffd9a0 }), positions.length);
  const dummy = new THREE.Object3D();
  const glowPos = [], glowCol = [];
  positions.forEach(([x, z], i) => {
    dummy.position.set(x, 0, z); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
    poles.setMatrixAt(i, dummy.matrix); bulbs.setMatrixAt(i, dummy.matrix);
    glowPos.push(x, 6.05, z);
    const warm = rng() < 0.75;
    const c = warm ? [1, 0.82, 0.55] : [0.65, 0.85, 1];
    glowCol.push(c[0], c[1], c[2]);
  });
  scene.add(poles, bulbs);
  const gg = new THREE.BufferGeometry();
  gg.setAttribute('position', new THREE.Float32BufferAttribute(glowPos, 3));
  gg.setAttribute('color', new THREE.Float32BufferAttribute(glowCol, 3));
  const glows = new THREE.Points(gg, new THREE.PointsMaterial({ size: 3.4, map: glowTex, vertexColors: true, transparent: true, opacity: 0.58, depthWrite: false, blending: THREE.AdditiveBlending }));
  scene.add(glows);
}

{ // звёзды + луна
  const starPos = [];
  for (let i = 0; i < 700; i++) {
    const a = rand(0, Math.PI * 2), e = rand(0.25, 1.4), r = 900;
    starPos.push(Math.cos(a) * Math.cos(e) * r, Math.sin(e) * r, Math.sin(a) * Math.cos(e) * r);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.Float32BufferAttribute(starPos, 3));
  scene.add(new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xcfe4ff, size: 1.4, sizeAttenuation: false, transparent: true, opacity: 0.75, fog: false, depthWrite: false })));
  const moon = makeGlowSprite(0xdfeaff, 130, 0.85);
  moon.position.set(-420, 330, -620); scene.add(moon);
}

let rainPoints, rainPosAttr;
{ // дождь вокруг камеры
  const N = 850;
  const pos = new Float32Array(N * 3);
  for (let i = 0; i < N; i++) { pos[i * 3] = rand(-50, 50); pos[i * 3 + 1] = rand(0, 42); pos[i * 3 + 2] = rand(-50, 50); }
  const g = new THREE.BufferGeometry();
  rainPosAttr = new THREE.BufferAttribute(pos, 3);
  g.setAttribute('position', rainPosAttr);
  rainPoints = new THREE.Points(g, new THREE.PointsMaterial({ color: 0x9db8d8, size: 0.16, map: glowTex, transparent: true, opacity: 0.36, depthWrite: false, blending: THREE.AdditiveBlending }));
  scene.add(rainPoints);
}
function updateRain(dt, focus) {
  rainPoints.position.set(focus.x, 0, focus.z);
  const arr = rainPosAttr.array;
  for (let i = 0; i < arr.length; i += 3) {
    arr[i + 1] -= 30 * dt; arr[i] -= 4 * dt;
    if (arr[i + 1] < 0) { arr[i + 1] = 42; arr[i] = rand(-50, 50); arr[i + 2] = rand(-50, 50); }
    if (arr[i] < -50) arr[i] += 100;
  }
  rainPosAttr.needsUpdate = true;
}

// ---------------------------------------------------------------- car factory
const glassMat = new THREE.MeshStandardMaterial({ color: 0x0d1622, metalness: 0.9, roughness: 0.18 });
const darkTrimMat = new THREE.MeshStandardMaterial({ color: 0x101216, metalness: 0.4, roughness: 0.8 });
const tireSideMat = new THREE.MeshStandardMaterial({ color: 0x0a0a0c, roughness: 0.95 });
const rimMat = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.9, roughness: 0.35 });
const wheelGeo = new THREE.CylinderGeometry(0.38, 0.38, 0.32, 16); wheelGeo.rotateZ(Math.PI / 2);
const headlightMat = new THREE.MeshStandardMaterial({ color: 0xfff6d8, emissive: 0xfff2c0, emissiveIntensity: 3.2 });
const taillightMatBase = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff2038, emissiveIntensity: 1.6 });

function box(parent, mat, w, h, d, x, y, z, castShadow = true) {
  const m = new THREE.Mesh(flatBox, mat);
  m.scale.set(w, h, d); m.position.set(x, y, z);
  m.castShadow = castShadow;
  parent.add(m);
  return m;
}

function buildCar(bodyColor, opts = {}) {
  const group = new THREE.Group();
  const body = new THREE.Group(); group.add(body);
  const paint = new THREE.MeshStandardMaterial({ color: bodyColor, metalness: 0.62, roughness: 0.36 });
  const tailMat = taillightMatBase.clone();

  box(body, paint, 1.9, 0.62, 4.6, 0, 0.58, 0);                       // низ
  const hood = box(body, paint, 1.82, 0.16, 1.35, 0, 0.93, 1.35); hood.rotation.x = -0.10;
  box(body, glassMat, 1.66, 0.55, 2.1, 0, 1.12, -0.28);               // салон/стёкла
  box(body, paint, 1.72, 0.10, 1.55, 0, 1.43, -0.28);                 // крыша
  box(body, darkTrimMat, 1.94, 0.3, 0.35, 0, 0.45, 2.32);             // передний бампер
  box(body, darkTrimMat, 1.94, 0.34, 0.3, 0, 0.48, -2.32);            // задний бампер
  box(body, headlightMat, 0.42, 0.16, 0.08, -0.62, 0.72, 2.32, false);
  box(body, headlightMat, 0.42, 0.16, 0.08, 0.62, 0.72, 2.32, false);
  box(body, tailMat, 1.7, 0.15, 0.08, 0, 0.74, -2.32, false);         // задняя светополоса
  // фары: свечение
  const headGlows = [], tailGlows = [];
  for (const sx of [-0.62, 0.62]) {
    const hg = makeGlowSprite(0xffedb8, 1.15, 0.8); hg.position.set(sx, 0.72, 2.42); body.add(hg); headGlows.push(hg);
    const tg = makeGlowSprite(0xff2038, 0.95, 0.55); tg.position.set(sx, 0.74, -2.44); body.add(tg); tailGlows.push(tg);
  }
  if (opts.player || opts.police) { // спойлер
    box(body, paint, 1.92, 0.07, 0.46, 0, 1.3, -2.42).rotation.x = 0.14;
    box(body, darkTrimMat, 0.1, 0.42, 0.24, -0.7, 1.05, -2.42);
    box(body, darkTrimMat, 0.1, 0.42, 0.24, 0.7, 1.05, -2.42);
  }
  // колёса: пивот руления + спин
  const wheelPivots = [], wheelSpins = [];
  for (const [wx, wz, front] of [[-0.98, 1.45, 1], [0.98, 1.45, 1], [-0.98, -1.45, 0], [0.98, -1.45, 0]]) {
    const pivot = new THREE.Group(); pivot.position.set(wx, 0.38, wz); group.add(pivot);
    const spin = new THREE.Mesh(wheelGeo, [tireSideMat, rimMat, rimMat]);
    spin.castShadow = true; pivot.add(spin);
    wheelPivots.push({ pivot, front: !!front }); wheelSpins.push(spin);
  }
  const car = { group, body, wheelPivots, wheelSpins, headGlows, tailGlows, tailMat, paint };
  if (opts.player) {
    const under = new THREE.Mesh(new THREE.PlaneGeometry(2.7, 5.3),
      new THREE.MeshBasicMaterial({ color: 0x18c8ff, transparent: true, opacity: 0.20, blending: THREE.AdditiveBlending, depthWrite: false }));
    under.rotation.x = -Math.PI / 2; under.position.y = 0.04; group.add(under);
    const flameGeo = new THREE.ConeGeometry(0.17, 0.85, 10); flameGeo.rotateX(-Math.PI / 2);
    const flame = new THREE.Mesh(flameGeo, new THREE.MeshBasicMaterial({ color: 0xff9a2a, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    flame.position.set(0.55, 0.48, -2.75); body.add(flame); car.flame = flame;
    const spot = new THREE.SpotLight(0xfff2cc, 320, 95, 0.52, 0.55, 1.15);
    spot.position.set(0, 0.85, 2.2);
    spot.castShadow = true; spot.shadow.mapSize.set(1024, 1024); spot.shadow.bias = -0.0004;
    spot.target.position.set(0, 0.1, 22);
    group.add(spot, spot.target);
  }
  if (opts.police) {
    const redMat = new THREE.MeshStandardMaterial({ color: 0x330000, emissive: 0xff2038, emissiveIntensity: 3 });
    const blueMat = new THREE.MeshStandardMaterial({ color: 0x000033, emissive: 0x2255ff, emissiveIntensity: 3 });
    box(body, darkTrimMat, 1.34, 0.12, 0.4, 0, 1.54, -0.28);
    box(body, redMat, 0.64, 0.15, 0.34, -0.34, 1.58, -0.28, false);
    box(body, blueMat, 0.64, 0.15, 0.34, 0.34, 1.58, -0.28, false);
    const redGlow = makeGlowSprite(0xff2038, 2.4, 0); redGlow.position.set(-0.34, 1.62, -0.28); body.add(redGlow);
    const blueGlow = makeGlowSprite(0x3366ff, 2.4, 0); blueGlow.position.set(0.34, 1.62, -0.28); body.add(blueGlow);
    const redLight = new THREE.PointLight(0xff2038, 0, 20, 1.8); redLight.position.set(-0.34, 1.8, -0.28); body.add(redLight);
    const blueLight = new THREE.PointLight(0x3366ff, 0, 20, 1.8); blueLight.position.set(0.34, 1.8, -0.28); body.add(blueLight);
    Object.assign(car, { redMat, blueMat, redGlow, blueGlow, redLight, blueLight });
  }
  return car;
}

// ---------------------------------------------------------------- player
const playerCar = buildCar(0x1450c8, { player: true });
scene.add(playerCar.group);
const player = {
  vel: new THREE.Vector3(), heading: Math.PI / 2, steer: 0,
  nitro: 60, nitroActive: false,
};
const fwdOf = (h) => new THREE.Vector3(Math.sin(h), 0, Math.cos(h));
const rightOf = (h) => new THREE.Vector3(-Math.cos(h), 0, Math.sin(h));

// ---------------------------------------------------------------- traffic
const TRAFFIC_COLORS = [0x8a8f96, 0x5a2020, 0x20304a, 0x3a3f35, 0x6b5a2a, 0x4a2a4d, 0x707078, 0x1d4d3a];
const traffic = [];
for (let i = 0; i < 16; i++) {
  const car = buildCar(pick(TRAFFIC_COLORS), {});
  scene.add(car.group);
  const axisX = rng() < 0.5;
  const dir = rng() < 0.5 ? 1 : -1;
  const road = pick((axisX ? ROAD_Z : ROAD_X).slice(1, -1));
  traffic.push({
    car, axisX, dir, road,
    lane: dir > 0 ? -3.4 : 3.4,
    along: rand(-390, 390),
    speed: rand(9, 15), crashTimer: 0, nearMissCd: 0,
    heading: axisX ? dir * Math.PI / 2 : (dir > 0 ? 0 : Math.PI),
  });
}
for (let i = 0; i < 5; i++) { // машины на диагональных авеню
  const car = buildCar(pick(TRAFFIC_COLORS), {});
  scene.add(car.group);
  const diag = DIAGONALS[i % DIAGONALS.length];
  const len = Math.hypot(diag.bx - diag.ax, diag.bz - diag.az);
  const ux = (diag.bx - diag.ax) / len, uz = (diag.bz - diag.az) / len;
  const dir = rng() < 0.5 ? 1 : -1;
  traffic.push({
    car, diag, ux, uz, px: -uz, pz: ux, diagLen: len, dir,
    lane: dir > 0 ? -3.6 : 3.6,
    along: rand(40, len - 40),
    speed: rand(11, 16), crashTimer: 0, nearMissCd: 0,
    heading: dir > 0 ? Math.atan2(ux, uz) : Math.atan2(-ux, -uz),
  });
}
function updateTraffic(dt) {
  for (const t of traffic) {
    t.crashTimer = Math.max(0, t.crashTimer - dt);
    t.nearMissCd = Math.max(0, t.nearMissCd - dt);
    const sp = t.crashTimer > 0 ? 0 : t.speed;
    t.along += t.dir * sp * dt;
    if (t.diag) {
      if (t.along > t.diagLen) t.along -= t.diagLen;
      if (t.along < 0) t.along += t.diagLen;
      t.car.group.position.set(
        t.diag.ax + t.ux * t.along + t.px * t.lane, 0,
        t.diag.az + t.uz * t.along + t.pz * t.lane);
    } else {
      if (t.along > 405) t.along = -405; if (t.along < -405) t.along = 405;
      if (t.axisX) t.car.group.position.set(t.along, 0, t.road + t.lane);
      else t.car.group.position.set(t.road + t.lane, 0, t.along);
    }
    t.car.group.rotation.y = t.heading;
    for (const w of t.car.wheelSpins) w.rotation.x += sp * dt / 0.38;
  }
}

// ---------------------------------------------------------------- police
const POLICE_TOPS = [34.5, 35.5, 36.5]; // м/с: чуть быстрее обычной скорости игрока (~33.5), медленнее нитро (~39)
const policePool = [];
for (let i = 0; i < 3; i++) {
  const car = buildCar(0x14161a, { police: true });
  car.group.visible = false;
  scene.add(car.group);
  policePool.push({ car, heading: 0, speed: 0, stuckTimer: 0, reverseTimer: 0, contactCd: 0, breakTimer: 0 });
}
function respawnPolice(p, idx) {
  const f = fwdOf(player.heading), r = rightOf(player.heading);
  const pos = playerCar.group.position.clone()
    .addScaledVector(f, -46 - idx * 8)
    .addScaledVector(r, (idx - 1) * 13);
  pos.x = clamp(pos.x, -WORLD_BOUND, WORLD_BOUND);
  pos.z = clamp(pos.z, -WORLD_BOUND, WORLD_BOUND);
  pos.y = 0;
  resolveBuildings(pos, 2.3);
  p.car.group.position.copy(pos);
  p.heading = Math.atan2(playerCar.group.position.x - pos.x, playerCar.group.position.z - pos.z);
  p.speed = clamp(player.vel.length() * 0.7, 0, 30);
  p.stuckTimer = 0; p.reverseTimer = 0; p.contactCd = 0; p.breakTimer = 0;
}
function updatePolice(dt, time) {
  const desired = heat >= 1 ? Math.min(3, Math.ceil(heat)) : 0;
  policePool.forEach((p, idx) => {
    p.car.group.visible = idx < desired;
    if (idx >= desired) return;
    const pos = p.car.group.position;
    const toPlayer = new THREE.Vector3().subVectors(playerCar.group.position, pos);
    const dist = Math.hypot(toPlayer.x, toPlayer.z);
    if (dist > 175) { respawnPolice(p, idx); return; }
    // Полиция v4 (фикс плейтеста №3): чуть быстрее игрока, но от неё можно уйти.
    // Потолок 34.5-36.5 м/с против ~33.5 м/с у игрока без нитро и ~39 м/с на нитро:
    // без нитро она настигает медленно (+1..3 м/с), на нитро — отстаёт.
    // Разгон специально вялый (damp 0.55), в поворотах не телепортируется за тобой
    // (turnRate 1.25 на дистанции), а вплотную по-прежнему не липнет: цель позади/
    // сбоку, скорость почти вровень, после контакта отстаёт на 1.1 с.
    p.breakTimer = Math.max(0, (p.breakTimer || 0) - dt);
    const playerSpeed = player.vel.length();
    const pf = fwdOf(player.heading);
    const pr = rightOf(player.heading);
    const laneOffset = (idx - 1) * 5;
    const topSpeed = POLICE_TOPS[idx] || 35.5;
    const target = (p.breakTimer > 0 || dist < 11)
      ? playerCar.group.position.clone()
          .addScaledVector(pf, -(10 + idx * 2)).addScaledVector(pr, laneOffset)
          .addScaledVector(player.vel, 0.05)
      : dist < 26
        ? playerCar.group.position.clone()
            .addScaledVector(pf, -3).addScaledVector(pr, laneOffset)
            .addScaledVector(player.vel, 0.12)
        : playerCar.group.position.clone().addScaledVector(player.vel, 0.32);
    const desiredAngle = Math.atan2(target.x - pos.x, target.z - pos.z);
    const diff = wrapAngle(desiredAngle - p.heading);
    const turnRate = dist < 12 ? 2.0 : 1.25;
    p.heading += clamp(diff, -turnRate * dt, turnRate * dt);
    let want;
    if (p.breakTimer > 0) want = Math.max(0, playerSpeed * 0.6 - 2);   // после удара отстаёт
    else if (playerSpeed < 3 && dist < 14) want = 5;                    // зажат неподвижный игрок — поджимает для bust
    else if (dist < 9) want = clamp(playerSpeed + 0.3, 0, topSpeed - 2); // вплотную: почти вровень, не липнет
    else if (dist < 18) want = Math.min(topSpeed - 0.8, playerSpeed + 1.2);
    else if (dist < 45) want = Math.min(topSpeed, playerSpeed + 2.5);
    else want = topSpeed;                                               // далеко: свой потолок (чуть быстрее тебя, медленнее нитро)
    if (p.reverseTimer > 0) { p.reverseTimer -= dt; want = -11; }
    else if (Math.abs(diff) > 2.15) want = -9;
    p.speed = damp(p.speed, want, p.speed < want ? 0.55 : 1.8, dt);
    if (Math.abs(p.speed) < 1.6 && dist > 11) { p.stuckTimer += dt; if (p.stuckTimer > 1.2) { p.reverseTimer = 0.85; p.stuckTimer = 0; } }
    else p.stuckTimer = 0;
    const f = fwdOf(p.heading);
    pos.addScaledVector(f, p.speed * dt);
    pos.x = clamp(pos.x, -WORLD_BOUND, WORLD_BOUND);
    pos.z = clamp(pos.z, -WORLD_BOUND, WORLD_BOUND);
    resolveBuildings(pos, 2.3);
    p.car.group.rotation.y = p.heading;
    for (const s of p.car.wheelSpins) s.rotation.x += p.speed * dt / 0.38;
    // мигалка
    const phase = Math.sin(time * 9 + idx * 1.7) > 0;
    p.car.redMat.emissiveIntensity = phase ? 4.2 : 0.25;
    p.car.blueMat.emissiveIntensity = phase ? 0.25 : 4.2;
    p.car.redGlow.material.opacity = phase ? 0.85 : 0.05;
    p.car.blueGlow.material.opacity = phase ? 0.05 : 0.85;
    p.car.redLight.intensity = phase ? 55 : 0;
    p.car.blueLight.intensity = phase ? 0 : 55;
    // Контакт с игроком v3: разделяем машины в основном за счёт полиции
    // (85% сдвига — ей, 15% — игроку), скорость игрока целиком НЕ режем.
    // Удар раз в 1.6 с: импульс только по нормали сближения + полиция
    // уходит в breakTimer (отстаёт и не может снова прилипнуть сразу).
    p.contactCd = Math.max(0, (p.contactCd || 0) - dt);
    if (state === 'playing' && dist < 4.9 && dist > 0.001) {
      const push = new THREE.Vector3().subVectors(playerCar.group.position, pos); push.y = 0;
      push.normalize();
      const overlap = 4.9 - dist;
      pos.addScaledVector(push, -overlap * 0.85);
      playerCar.group.position.addScaledVector(push, overlap * 0.15);
      if (p.contactCd <= 0) {
        p.contactCd = 1.6;
        p.breakTimer = 1.1;
        const policeVel = f.clone().multiplyScalar(p.speed);
        const closing = player.vel.clone().sub(policeVel).dot(push.clone().negate());
        if (closing > 4) player.vel.addScaledVector(push, closing * 0.35);
        p.speed = Math.max(0, p.speed * 0.35);
        shake = Math.max(shake, closing > 7 ? 0.35 : 0.12);
        if (closing > 7) thud(0.7);
      }
    }
  });
}

// ---------------------------------------------------------------- collisions with buildings
function resolveBuildings(pos, radius) {
  let hit = false;
  for (const b of colliders) {
    if (pos.x < b.minX - radius || pos.x > b.maxX + radius || pos.z < b.minZ - radius || pos.z > b.maxZ + radius) continue;
    const cx = clamp(pos.x, b.minX, b.maxX), cz = clamp(pos.z, b.minZ, b.maxZ);
    let dx = pos.x - cx, dz = pos.z - cz;
    let d2 = dx * dx + dz * dz;
    if (d2 > radius * radius) continue;
    hit = true;
    if (d2 < 0.0001) { // центр внутри бокса — вытолкнуть по минимальной оси
      const left = pos.x - b.minX, right = b.maxX - pos.x, top = pos.z - b.minZ, bot = b.maxZ - pos.z;
      const m = Math.min(left, right, top, bot);
      if (m === left) pos.x = b.minX - radius; else if (m === right) pos.x = b.maxX + radius;
      else if (m === top) pos.z = b.minZ - radius; else pos.z = b.maxZ + radius;
      continue;
    }
    const d = Math.sqrt(d2); dx /= d; dz /= d;
    pos.x = cx + dx * radius; pos.z = cz + dz * radius;
  }
  return hit;
}
function onRoad(pos) {
  const nearX = ROAD_X.some((r) => Math.abs(pos.x - r) <= ROAD_HALF + 1.5);
  const nearZ = ROAD_Z.some((r) => Math.abs(pos.z - r) <= ROAD_HALF + 1.5);
  const nearDiag = DIAGONALS.some((d) => distToSegment(pos.x, pos.z, d.ax, d.az, d.bx, d.bz) <= ROAD_HALF + 1.5);
  return nearX || nearZ || nearDiag;
}

// ---------------------------------------------------------------- route / checkpoints
const ROUTE = [
  [-327, -259], [-176, -259], [219, -259], [307, -259], [307, 205], [139, 205],
  [139, -27], [-98, -27], [-98, 292], [-252, 292], [-252, -27], [-252, -259],
].map(([x, z]) => new THREE.Vector3(x, 0, z));

const beacon = new THREE.Group();
{
  const column = new THREE.Mesh(new THREE.CylinderGeometry(5, 5, 36, 20, 1, true),
    new THREE.MeshBasicMaterial({ color: 0x35e0ff, transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  column.position.y = 18; beacon.add(column);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(5, 0.16, 8, 40),
    new THREE.MeshBasicMaterial({ color: 0x8ff2ff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false }));
  ring.rotation.x = Math.PI / 2; ring.position.y = 0.5; ring.name = 'ring'; beacon.add(ring);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(5, 28),
    new THREE.MeshBasicMaterial({ color: 0x35e0ff, transparent: true, opacity: 0.20, blending: THREE.AdditiveBlending, depthWrite: false }));
  disc.rotation.x = -Math.PI / 2; disc.position.y = 0.06; beacon.add(disc);
  const glow = makeGlowSprite(0x35e0ff, 17, 0.5); glow.position.y = 6; beacon.add(glow);
  const light = new THREE.PointLight(0x35e0ff, 70, 38, 1.7); light.position.y = 6; beacon.add(light);
}
beacon.position.copy(ROUTE[1]);
scene.add(beacon);

// вспышки при прохождении чекпоинта
const bursts = [];
for (let i = 0; i < 18; i++) {
  const s = makeGlowSprite(0x8ff2ff, 2.2, 0); s.visible = false; scene.add(s);
  bursts.push({ s, vel: new THREE.Vector3(), life: 0 });
}
function spawnBurst(pos) {
  for (const b of bursts) {
    b.s.visible = true; b.s.position.copy(pos); b.s.position.y = rand(0.5, 2);
    b.s.material.color.set(pick([0x8ff2ff, 0xffd76a, 0xffffff]));
    b.vel.set(rand(-7, 7), rand(4, 11), rand(-7, 7));
    b.life = rand(0.5, 0.95);
  }
}
function updateBursts(dt) {
  for (const b of bursts) {
    if (b.life <= 0) continue;
    b.life -= dt;
    b.vel.y -= 14 * dt;
    b.s.position.addScaledVector(b.vel, dt);
    b.s.material.opacity = clamp(b.life, 0, 1) * 0.9;
    if (b.life <= 0) b.s.visible = false;
  }
}

// ---------------------------------------------------------------- audio (WebAudio, стартует по клику)
const AudioSys = {
  ctx: null, master: null, muted: false,
  init() {
    if (this.ctx) { this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = this.ctx = new AC();
    this.master = ctx.createGain(); this.master.gain.value = 0.9; this.master.connect(ctx.destination);
    // двигатель: пила + квадрат через фильтр
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0;
    const filt = ctx.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 600; filt.Q.value = 2;
    this.engFilter = filt;
    this.osc1 = ctx.createOscillator(); this.osc1.type = 'sawtooth'; this.osc1.frequency.value = 50;
    this.osc2 = ctx.createOscillator(); this.osc2.type = 'square'; this.osc2.frequency.value = 25;
    const g2 = ctx.createGain(); g2.gain.value = 0.5;
    this.osc1.connect(filt); this.osc2.connect(g2); g2.connect(filt);
    filt.connect(this.engGain); this.engGain.connect(this.master);
    this.osc1.start(); this.osc2.start();
    // шум: скрип шин + шипение нитро
    const len = ctx.sampleRate;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    const mkNoise = (type, freq) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
      const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
      const g = ctx.createGain(); g.gain.value = 0;
      src.connect(f); f.connect(g); g.connect(this.master); src.start();
      return g;
    };
    this.skidGain = mkNoise('bandpass', 900);
    this.nitroGain = mkNoise('highpass', 2600);
    // сирена
    this.sirenOsc = ctx.createOscillator(); this.sirenOsc.type = 'triangle'; this.sirenOsc.frequency.value = 750;
    this.sirenGain = ctx.createGain(); this.sirenGain.gain.value = 0;
    this.sirenOsc.connect(this.sirenGain); this.sirenGain.connect(this.master); this.sirenOsc.start();
  },
  update(rpmRatio, throttle, slip, speed, nitroOn, nearestPoliceDist, t) {
    if (!this.ctx) return;
    const c = this.ctx;
    const freq = 42 + rpmRatio * 175;
    this.osc1.frequency.setTargetAtTime(freq, c.currentTime, 0.05);
    this.osc2.frequency.setTargetAtTime(freq * 0.5, c.currentTime, 0.05);
    this.engFilter.frequency.setTargetAtTime(420 + rpmRatio * 1100, c.currentTime, 0.08);
    this.engGain.gain.setTargetAtTime(state === 'playing' ? 0.045 + (throttle ? 0.03 : 0) : 0.012, c.currentTime, 0.09);
    this.skidGain.gain.setTargetAtTime(clamp(slip * 0.02, 0, 0.14) * clamp(speed / 18, 0, 1), c.currentTime, 0.06);
    this.nitroGain.gain.setTargetAtTime(nitroOn ? 0.07 : 0, c.currentTime, 0.08);
    const siren = (nearestPoliceDist !== null && nearestPoliceDist < 95) ? (1 - nearestPoliceDist / 95) * 0.028 : 0;
    this.sirenGain.gain.setTargetAtTime(siren, c.currentTime, 0.15);
    this.sirenOsc.frequency.setTargetAtTime(720 + Math.sin(t * 3.4) * 260, c.currentTime, 0.05);
  },
  tone(freqA, freqB, dur, vol, type = 'sine', when = 0) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime + when;
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(freqA, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20, freqB), t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master); o.start(t); o.stop(t + dur + 0.02);
  },
  beep() { this.tone(880, 880, 0.12, 0.16); this.tone(1320, 1320, 0.2, 0.16, 'sine', 0.09); },
  thud(vol = 1) { this.tone(95, 34, 0.18, 0.32 * vol, 'sine'); },
  bustedSting() { this.tone(392, 392, 0.3, 0.2, 'triangle'); this.tone(311, 311, 0.3, 0.2, 'triangle', 0.32); this.tone(233, 233, 0.55, 0.2, 'triangle', 0.64); },
  setMuted(m) { this.muted = m; if (this.master) this.master.gain.value = m ? 0 : 0.9; },
};
function thud(vol) { AudioSys.thud(vol); }

// ---------------------------------------------------------------- input
const keys = {};
const touch = { left: false, right: false, gas: false, brake: false, nitro: false };
window.addEventListener('keydown', (e) => {
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
  keys[e.code] = true;
  if (e.code === 'KeyM') { AudioSys.setMuted(!AudioSys.muted); showPopup(AudioSys.muted ? 'ЗВУК ВЫКЛ' : 'ЗВУК ВКЛ', 'cyan'); }
  if (e.code === 'KeyC' && state === 'playing') cycleCamera();
  if (e.code === 'KeyR' && state === 'playing') resetCarToRoute();
  if ((e.code === 'Escape' || e.code === 'KeyP') && (state === 'playing' || state === 'paused')) togglePause();
  if (e.code === 'Enter' && state === 'menu') startGame();
  if (e.code === 'Enter' && state === 'busted') resetRun(false);
});
window.addEventListener('keyup', (e) => { keys[e.code] = false; });
document.querySelectorAll('.touch-btn').forEach((btn) => {
  const a = btn.dataset.action;
  const on = (e) => { e.preventDefault(); touch[a] = true; };
  const off = (e) => { e.preventDefault(); touch[a] = false; };
  btn.addEventListener('pointerdown', on);
  btn.addEventListener('pointerup', off);
  btn.addEventListener('pointercancel', off);
  btn.addEventListener('pointerleave', off);
});
const input = {
  get throttle() { return keys.KeyW || keys.ArrowUp || touch.gas; },
  get brake() { return keys.KeyS || keys.ArrowDown || touch.brake; },
  get left() { return keys.KeyA || keys.ArrowLeft || touch.left; },
  get right() { return keys.KeyD || keys.ArrowRight || touch.right; },
  get handbrake() { return !!keys.Space; },
  get nitroKey() { return keys.ShiftLeft || keys.ShiftRight || touch.nitro; },
};

// ---------------------------------------------------------------- game state
let state = 'menu'; // menu | playing | paused | busted
let score = 0, heat = 0, bustTimer = 0;
let routeIdx = 1, routeTime = 0, bustedShownAt = 0, globalTime = 0;
let cameraMode = 0, camHeading = Math.PI / 2, shake = 0, crashSoundCd = 0;
let bestTime = parseFloat(storeGet('wantedHeatBest') || 'NaN');
const CAMERA_NAMES = ['КАМЕРА: ОБЫЧНАЯ', 'КАМЕРА: БЛИЖНЯЯ', 'КАМЕРА: КАПОТ'];

function addHeat(x) { heat = clamp(heat + x, 0, 5); }
function formatTime(s) {
  const m = Math.floor(s / 60), sec = Math.floor(s % 60), cs = Math.floor((s * 100) % 100);
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}
function resetCarToRoute() {
  const from = ROUTE[(routeIdx - 1 + ROUTE.length) % ROUTE.length];
  const to = ROUTE[routeIdx];
  playerCar.group.position.set(from.x, 0, from.z);
  player.heading = Math.atan2(to.x - from.x, to.z - from.z);
  camHeading = player.heading;
  player.vel.set(0, 0, 0); player.steer = 0;
}
function resetRun(keepScore) {
  if (!keepScore) score = 0;
  heat = 0; bustTimer = 0; routeIdx = 1; routeTime = 0;
  if (player.nitro < 40) player.nitro = 60;
  resetCarToRoute();
  beacon.position.copy(ROUTE[routeIdx]);
  bustedEl.classList.add('hidden');
  state = 'playing';
  hudEl.classList.remove('hidden');
}
function startGame() {
  AudioSys.init();
  menuEl.classList.add('hidden');
  resetRun(false);
  showPopup('МАРШРУТ НАЧАЛСЯ!', 'cyan');
}
function togglePause() {
  if (state === 'playing') { state = 'paused'; pauseEl.classList.remove('hidden'); }
  else if (state === 'paused') { state = 'playing'; pauseEl.classList.add('hidden'); }
}
function cycleCamera() {
  cameraMode = (cameraMode + 1) % 3;
  showPopup(CAMERA_NAMES[cameraMode], 'cyan');
}
function doBusted() {
  state = 'busted'; bustedShownAt = globalTime;
  bustedEl.classList.remove('hidden');
  AudioSys.bustedSting();
  showPopup('BUSTED', 'red');
}
$('start-btn').addEventListener('click', startGame);
$('resume-btn').addEventListener('click', togglePause);
$('restart-btn').addEventListener('click', () => { pauseEl.classList.add('hidden'); resetRun(false); showPopup('МАРШРУТ ЗАНОВО', 'cyan'); });
$('busted-btn').addEventListener('click', () => resetRun(true));
if (!isNaN(bestTime)) $('best-time').textContent = 'Лучшее время маршрута: ' + formatTime(bestTime);

// ---------------------------------------------------------------- player physics
const _fwd = new THREE.Vector3(), _right = new THREE.Vector3(), _tmp = new THREE.Vector3();
function updatePlayer(dt) {
  const pos = playerCar.group.position;
  const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0); // + = влево (heading растёт)
  const fwd = _fwd.copy(fwdOf(player.heading));
  const right = _right.copy(rightOf(player.heading));
  let vf = player.vel.dot(fwd);
  let vl = player.vel.dot(right);
  const speedAbs = Math.abs(vf);

  const nitroWanted = input.nitroKey && player.nitro > 1 && vf > 2;
  player.nitroActive = !!nitroWanted;
  if (player.nitroActive) player.nitro = Math.max(0, player.nitro - 42 * dt);

  // --- Переднеприводная аркада, вариант 4 (фикс плейтеста №3) ---
  // Вариант 3 дал обратный эффект в дрифте: лимиты yaw/сцепления были так
  // зажаты, что занос получался «тугим и затянутым» — машина ползла по
  // длинной дуге и неохотно выходила обратно. Теперь дрифт резче на входе
  // (yaw до 1.55 рад/с, сцепление 8/с) и на выходе (контр-руль/отпускание —
  // сцепление 10-16/с), угол держится ~26° вместо 18°, а ручник чуть сильнее
  // давит скорость, чтобы занос сам заканчивался. Обычный режим не тронут
  // по стабильности: занос ~6°, yaw ограничен боковым ускорением.
  // Резина по-прежнему разворачивает вектор скорости, сохраняя модуль.
  const totalSpeed = player.vel.length();
  const speedRatio = clamp(totalSpeed / 52, 0, 1);
  const steerMax = lerp(0.46, 0.065, Math.pow(speedRatio, 1.25));
  player.steer = damp(player.steer, steerInput * steerMax, 11, dt);
  let yawRate = (vf / 2.9) * Math.tan(player.steer);
  if (Math.abs(vf) < 4 && input.throttle) {
    yawRate += steerInput * 0.60 * clamp(totalSpeed / 4, 0, 1);
  }
  const maxYaw = clamp((input.handbrake ? 34 : 17) / Math.max(totalSpeed, 9),
    input.handbrake ? 0.55 : 0.34, input.handbrake ? 1.55 : 1.05);
  yawRate = clamp(yawRate, -maxYaw, maxYaw);
  player.heading = wrapAngle(player.heading + yawRate * dt);
  fwd.copy(fwdOf(player.heading)); right.copy(rightOf(player.heading));
  vf = player.vel.dot(fwd); vl = player.vel.dot(right);
  const speedAfterTurn = Math.hypot(vf, vl);

  // двигатель / тормоз / задний ход (тяга считается от полной скорости,
  // а не от проекции на нос — иначе в заносе тяга падала вместе с vf)
  const maxSpeed = player.nitroActive ? 66 : 52;
  if (input.throttle) {
    const base = vf < 0 ? 26 : 20 * (1 - clamp(speedAfterTurn / maxSpeed, 0, 1) * 0.93) + 2;
    const hbCut = input.handbrake ? 0.90 : 1; // FWD: передок тянет и в заносе, но ручник чувствуется
    vf += base * dt * (player.nitroActive ? 1.45 : 1) * hbCut;
  }
  if (input.brake) {
    if (vf > 1) vf = Math.max(0, vf - 34 * dt);
    else vf = Math.max(-13, vf - 13 * dt * (1 - clamp(Math.abs(vf) / 13, 0, 1) * 0.7));
  }
  vf -= vf * (input.handbrake ? 0.13 : 0.30) * dt; // в дрифте сопротивление небольшое
  if (input.handbrake) vf *= Math.exp(-0.08 * dt); // ручник слегка давит скорость — дрифт не бесконечен
  if (!onRoad(pos) && speedAbs > 4) { vf *= Math.exp(-0.5 * dt); shake = Math.max(shake, 0.12); }

  // Резина: боковую скорость ведём к целевому углу заноса, а не гасим в ноль.
  // Обычный режим — цель 0° при жёстком сцеплении; дрифт — цель ~23° и потолок
  // ~26°; контр-руль возвращает цель в 0° с высоким сцеплением (ловим занос).
  const slipNow = Math.atan2(vl, Math.max(1, Math.abs(vf)));
  const drifting = input.handbrake && totalSpeed > 7 && vf > 3;
  if (drifting) {
    const slipSign = Math.abs(slipNow) > 0.03 ? Math.sign(slipNow)
      : (yawRate > 0.001 ? 1 : (yawRate < -0.001 ? -1 : 0));
    const counterSteering = slipSign !== 0 && steerInput !== 0 && Math.sign(steerInput) !== slipSign;
    const targetSlip = (!slipSign || counterSteering) ? 0 : slipSign * 0.40;
    const gripRate = counterSteering ? 10 : 8;
    vl = damp(vl, Math.tan(targetSlip) * vf, gripRate, dt);
  } else if (vf > 0.5) {
    vl *= Math.exp(-16 * dt);
  }
  // Жёсткий потолок угла заноса С сохранением модуля скорости: вектор
  // скорости разворачиваем к носу, а не укорачиваем. Обычный режим ~6°,
  // дрифт ~26° — больше кузов не разворачивает ни при каком руле.
  if (vf > 3) {
    const maxSlip = drifting ? 0.46 : 0.10;
    const curSlip = Math.atan2(vl, vf);
    if (Math.abs(curSlip) > maxSlip) {
      const spd = Math.hypot(vf, vl);
      const cappedSlip = maxSlip * Math.sign(curSlip);
      vf = spd * Math.cos(cappedSlip);
      vl = spd * Math.sin(cappedSlip);
    }
  }
  const slipAngle = vf > 3 ? Math.atan2(vl, vf) : 0;

  // дрифт заряжает нитро (по углу заноса, а не по остаточной скорости)
  const slip = Math.abs(vl);
  if (drifting && speedAbs > 13 && Math.abs(slipAngle) > 0.14) {
    player.nitro = Math.min(100, player.nitro + 24 * dt);
  }

  player.vel.copy(fwd).multiplyScalar(vf).addScaledVector(right, vl);
  pos.addScaledVector(player.vel, dt);
  pos.y = 0;
  if (pos.x > WORLD_BOUND) { pos.x = WORLD_BOUND; player.vel.x = Math.min(0, player.vel.x); }
  if (pos.x < -WORLD_BOUND) { pos.x = -WORLD_BOUND; player.vel.x = Math.max(0, player.vel.x); }
  if (pos.z > WORLD_BOUND) { pos.z = WORLD_BOUND; player.vel.z = Math.min(0, player.vel.z); }
  if (pos.z < -WORLD_BOUND) { pos.z = -WORLD_BOUND; player.vel.z = Math.max(0, player.vel.z); }

  crashSoundCd = Math.max(0, crashSoundCd - dt);
  if (resolveBuildings(pos, 2.3)) {
    // гасим скорость по нормали здания (упрощённо — вся скорость *0.35)
    if (player.vel.length() > 7 && crashSoundCd <= 0) { thud(1); shake = Math.max(shake, 0.55); crashSoundCd = 0.5; showPopup('УДАР!', 'red'); }
    player.vel.multiplyScalar(0.35);
  }

  // трафик: столкновения и near miss
  for (const t of traffic) {
    const tp = t.car.group.position;
    const dx = pos.x - tp.x, dz = pos.z - tp.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 3.9 && dist > 0.001) {
      const push = (3.9 - dist);
      pos.x += (dx / dist) * push; pos.z += (dz / dist) * push; // полное разделение кругов
      // Скорость режем ТОЛЬКО в момент удара (кулдаун), а не каждый кадр контакта —
      // иначе машина «прилипает» к трафику на нуле.
      if (player.vel.length() > 6 && crashSoundCd <= 0) {
        thud(0.8); shake = Math.max(shake, 0.45); crashSoundCd = 0.45;
        player.vel.multiplyScalar(0.5);
      }
      if (t.crashTimer <= 0) { addHeat(0.6); showPopup('ТЕПЛО +', 'red'); }
      t.crashTimer = 1.4;
    } else if (dist < 6.2 && t.nearMissCd <= 0 && speedAbs > t.speed + 9) {
      t.nearMissCd = 4;
      score += 150;
      player.nitro = Math.min(100, player.nitro + 22);
      addHeat(0.15);
      showPopup('ОБГОН ВПРИТЫК +150');
    }
  }

  // визуал машины
  playerCar.group.rotation.y = player.heading;
  for (const w of playerCar.wheelPivots) if (w.front) w.pivot.rotation.y = player.steer;
  for (const s of playerCar.wheelSpins) s.rotation.x += vf * dt / 0.38;
  const driving = input.throttle ? 1 : 0;
  playerCar.body.rotation.z = damp(playerCar.body.rotation.z, clamp(vl * 0.012, -0.09, 0.09), 8, dt);
  playerCar.body.rotation.x = damp(playerCar.body.rotation.x, clamp((driving && vf < 48 ? -0.02 : 0) + (input.brake && vf > 4 ? 0.035 : 0), -0.05, 0.06), 6, dt);
  playerCar.tailMat.emissiveIntensity = input.brake ? 4.2 : 1.6;
  for (const g of playerCar.tailGlows) g.material.opacity = input.brake ? 0.95 : 0.55;
  if (playerCar.flame) {
    const on = player.nitroActive;
    playerCar.flame.material.opacity = on ? 0.75 + Math.random() * 0.25 : 0;
    playerCar.flame.scale.set(1, 1, on ? rand(0.8, 1.5) : 0.01);
  }

  return { vf, vl, slip, speedAbs };
}

// ---------------------------------------------------------------- checkpoints / heat / bust
function updateRoute(dt) {
  routeTime += dt;
  const target = ROUTE[routeIdx];
  beacon.position.set(target.x, 0, target.z);
  const ring = beacon.getObjectByName('ring');
  if (ring) { ring.rotation.z += dt * 1.8; const s = 1 + Math.sin(globalTime * 4) * 0.06; ring.scale.set(s, s, 1); }
  const pos = playerCar.group.position;
  const dist = Math.hypot(target.x - pos.x, target.z - pos.z);
  if (dist < 8.5) {
    spawnBurst(target);
    AudioSys.beep();
    score += 1000;
    player.nitro = Math.min(100, player.nitro + 30);
    if (heat < 1) addHeat(1); else addHeat(0.25);
    const passedIdx = routeIdx;
    routeIdx = (routeIdx + 1) % ROUTE.length; // после последнего чекпоинта цель — старт/финиш (точка 0)
    if (passedIdx === 0) {
      // пройден стартовый чекпоинт после полного круга — это финиш
      const total = routeTime;
      score += 2500;
      addHeat(1);
      let bestMsg = 'МАРШРУТ ПРОЙДЕН! +2500';
      if (isNaN(bestTime) || total < bestTime) { bestTime = total; storeSet('wantedHeatBest', String(total)); bestMsg = 'НОВЫЙ РЕКОРД! +2500'; }
      showPopup(bestMsg, 'cyan');
      showPopup('ВРЕМЯ: ' + formatTime(total), 'cyan');
      routeTime = 0;
    } else {
      showPopup('ЧЕКПОИНТ +1000', 'cyan');
    }
  }
  // bust: полиция рядом, а игрок почти стоит
  let nearestPolice = null;
  if (heat >= 1) {
    for (const p of policePool) {
      if (!p.car.group.visible) continue;
      const d = p.car.group.position.distanceTo(pos);
      if (nearestPolice === null || d < nearestPolice) nearestPolice = d;
    }
  }
  const vf = player.vel.length();
  if (nearestPolice !== null && nearestPolice < 10 && vf < 2.5) {
    bustTimer += dt;
    if (bustTimer > 0.6) showPopup('УХОДИ!', 'red');
    if (bustTimer >= 3.2) {
      doBusted();
      return;
    }
  } else {
    bustTimer = Math.max(0, bustTimer - dt * 0.7);
  }
  return nearestPolice;
}

// ---------------------------------------------------------------- camera
const _camTarget = new THREE.Vector3(), _lookTarget = new THREE.Vector3();
function updateCamera(dt, vf) {
  const pos = playerCar.group.position;
  const speedRatio = clamp(Math.abs(vf) / 52, 0, 1);
  if (cameraMode === 2) { // капот
    const f = fwdOf(player.heading);
    _camTarget.copy(pos).addScaledVector(f, 1.5); _camTarget.y = 1.28;
    camera.position.copy(_camTarget);
    _lookTarget.copy(pos).addScaledVector(f, 24); _lookTarget.y = 1.0;
    camera.lookAt(_lookTarget);
  } else {
    camHeading = angleDamp(camHeading, player.heading, 4.2, dt);
    const dist = cameraMode === 1 ? 6.8 : 9.6;
    const height = cameraMode === 1 ? 2.3 : 3.2;
    const off = new THREE.Vector3(0, height, -dist).applyAxisAngle(new THREE.Vector3(0, 1, 0), camHeading);
    _camTarget.copy(pos).add(off);
    camera.position.x = damp(camera.position.x, _camTarget.x, 7, dt);
    camera.position.y = damp(camera.position.y, _camTarget.y, 7, dt);
    camera.position.z = damp(camera.position.z, _camTarget.z, 7, dt);
    const f = fwdOf(camHeading);
    _lookTarget.copy(pos).addScaledVector(f, 7); _lookTarget.y = 1.25;
    if (shake > 0.01) {
      _lookTarget.x += (Math.random() - 0.5) * shake * 1.4;
      _lookTarget.y += (Math.random() - 0.5) * shake * 0.9;
      shake = Math.max(0, shake - dt * 1.8);
    }
    camera.lookAt(_lookTarget);
  }
  const targetFov = 62 + speedRatio * 7 + (player.nitroActive ? 9 : 0);
  if (Math.abs(camera.fov - targetFov) > 0.05) {
    camera.fov = damp(camera.fov, targetFov, 5, dt);
    camera.updateProjectionMatrix();
  }
}

// ---------------------------------------------------------------- HUD / minimap
let hudTimer = 0;
function updateHud(dt, vf, nearestPolice) {
  hudTimer += dt;
  const pos = playerCar.group.position;
  const target = ROUTE[routeIdx];
  const dist = Math.hypot(target.x - pos.x, target.z - pos.z);
  // стрелка на каждый кадр — дёшево и плавно
  const angTo = Math.atan2(target.x - pos.x, target.z - pos.z);
  const rel = wrapAngle(angTo - player.heading);
  navArrow.style.transform = `rotate(${(-rel * 180 / Math.PI) - 90}deg)`;
  if (hudTimer < 0.08) return;
  hudTimer = 0;
  scoreEl.textContent = score.toLocaleString('ru-RU');
  timeEl.textContent = formatTime(routeTime);
  speedEl.textContent = Math.round(Math.abs(vf) * 3.6);
  nitroFill.style.width = player.nitro + '%';
  nitroFill.classList.toggle('active', player.nitroActive);
  distEl.textContent = Math.round(dist);
  const stars = Math.round(heat);
  heatEl.innerHTML = Array.from({ length: 5 }, (_, i) =>
    i < stars ? '★' : '<span class="star-off">★</span>').join('');
  drawMinimap(target);
}
function drawMinimap(target) {
  const S = 170, world = (WORLD_BOUND + 36) * 2, k = S / world;
  const mx = (x) => (x + world / 2) * k, mz = (z) => (z + world / 2) * k;
  minimapCtx.clearRect(0, 0, S, S);
  minimapCtx.strokeStyle = 'rgba(120,150,190,.45)'; minimapCtx.lineWidth = 3;
  for (const r of ROAD_X) {
    minimapCtx.beginPath(); minimapCtx.moveTo(mx(r), 0); minimapCtx.lineTo(mx(r), S); minimapCtx.stroke();
  }
  for (const r of ROAD_Z) {
    minimapCtx.beginPath(); minimapCtx.moveTo(0, mz(r)); minimapCtx.lineTo(S, mz(r)); minimapCtx.stroke();
  }
  for (const d of DIAGONALS) {
    minimapCtx.beginPath(); minimapCtx.moveTo(mx(d.ax), mz(d.az)); minimapCtx.lineTo(mx(d.bx), mz(d.bz)); minimapCtx.stroke();
  }
  minimapCtx.strokeStyle = 'rgba(53,224,255,.85)'; minimapCtx.lineWidth = 2;
  minimapCtx.setLineDash([4, 3]);
  minimapCtx.beginPath();
  for (let i = routeIdx; i < ROUTE.length; i++) {
    const x = mx(ROUTE[i].x), y = mz(ROUTE[i].z);
    if (i === routeIdx) minimapCtx.moveTo(x, y); else minimapCtx.lineTo(x, y);
  }
  minimapCtx.stroke(); minimapCtx.setLineDash([]);
  const pulse = 4 + Math.sin(globalTime * 5) * 1.6;
  minimapCtx.fillStyle = '#35e0ff';
  minimapCtx.beginPath(); minimapCtx.arc(mx(target.x), mz(target.z), pulse, 0, Math.PI * 2); minimapCtx.fill();
  minimapCtx.fillStyle = '#ff3348';
  for (const p of policePool) {
    if (!p.car.group.visible) continue;
    minimapCtx.fillRect(mx(p.car.group.position.x) - 3, mz(p.car.group.position.z) - 3, 6, 6);
  }
  const pos = playerCar.group.position;
  minimapCtx.save();
  minimapCtx.translate(mx(pos.x), mz(pos.z));
  // треугольник по направлению forward=(sin,cos) в экранных координатах (x вправо, z вниз):
  minimapCtx.rotate(Math.atan2(Math.cos(player.heading), Math.sin(player.heading)));
  minimapCtx.fillStyle = '#ffffff';
  minimapCtx.beginPath();
  minimapCtx.moveTo(9, 0); minimapCtx.lineTo(-6, -5); minimapCtx.lineTo(-6, 5); minimapCtx.closePath();
  minimapCtx.fill();
  minimapCtx.restore();
}

// ---------------------------------------------------------------- resize
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---------------------------------------------------------------- main loop
resetCarToRoute();
beacon.position.copy(ROUTE[1]);
const clock = new THREE.Clock();
let menuAngle = 0;

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(clock.getDelta(), 0.05);
  globalTime += dt;

  if (state === 'playing') {
    const st = updatePlayer(dt);
    const nearestPolice = updateRoute(dt);
    updateTraffic(dt);
    updatePolice(dt, globalTime);
    updateCamera(dt, st.vf);
    updateHud(dt, st.vf, nearestPolice);
    updateRain(dt, playerCar.group.position);
    const rpm = clamp(Math.abs(st.vf) / 52 * 0.8 + (input.throttle ? 0.22 : 0), 0, 1);
    AudioSys.update(rpm, input.throttle, st.slip * 0.12, Math.abs(st.vf), player.nitroActive, nearestPolice, globalTime);
  } else if (state === 'menu') {
    updateTraffic(dt);
    updateRain(dt, playerCar.group.position);
    menuAngle += dt * 0.22;
    const pos = playerCar.group.position;
    camera.position.set(pos.x + Math.sin(menuAngle) * 9, 2.4 + Math.sin(globalTime * 0.4) * 0.5, pos.z + Math.cos(menuAngle) * 9);
    camera.lookAt(pos.x, 0.9, pos.z);
    if (Math.abs(camera.fov - 58) > 0.1) { camera.fov = damp(camera.fov, 58, 3, dt); camera.updateProjectionMatrix(); }
    AudioSys.update(0.06, false, 0, 0, false, null, globalTime);
  } else if (state === 'busted') {
    updateTraffic(dt * 0.25);
    updatePolice(dt * 0.25, globalTime);
    if (globalTime - bustedShownAt > 2.8) resetRun(true);
  }
  updateBursts(dt);
  renderer.render(scene, camera);
}
animate();
