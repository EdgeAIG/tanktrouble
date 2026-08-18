import * as THREE from 'three';

const canvas = document.getElementById('c');
const mini = document.getElementById('minimap');
const mctx = mini.getContext('2d');

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x87c8ff);
scene.fog = new THREE.Fog(0x87c8ff, 28, 72);

const camera = new THREE.PerspectiveCamera(50, 1, 0.1, 200);
let camMode = 1; // 1 overview 2 follow 3 chase

// ---------- audio (tiny synth, no assets) ----------
let actx;
function ensureAudio() {
  if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
  if (actx.state === 'suspended') actx.resume();
}
function beep(freq, dur, type = 'square', gain = 0.06, slide = 0) {
  if (!actx) return;
  const o = actx.createOscillator();
  const g = actx.createGain();
  o.type = type; o.frequency.value = freq;
  if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), actx.currentTime + dur);
  g.gain.setValueAtTime(gain, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + dur);
  o.connect(g); g.connect(actx.destination);
  o.start(); o.stop(actx.currentTime + dur + 0.02);
}
addEventListener('pointerdown', ensureAudio, { once: true });
addEventListener('keydown', ensureAudio, { once: true });

const clock = new THREE.Clock();
const tmp = new THREE.Vector3();
const tmp2 = new THREE.Vector3();

// ---------- world constants ----------
const CELL = 2.4;
const COLS = 11;
const ROWS = 8;
const WALL_H = 1.15;
const WALL_T = 0.22;
const ARENA_W = COLS * CELL;
const ARENA_D = ROWS * CELL;

// maze: vertical walls [r][c] between c and c+1, horizontal [r][c] between r and r+1
function generateMaze() {
  const v = Array.from({ length: ROWS }, () => Array(COLS + 1).fill(true));
  const h = Array.from({ length: ROWS + 1 }, () => Array(COLS).fill(true));
  const vis = Array.from({ length: ROWS }, () => Array(COLS).fill(false));
  const stack = [[0, 0]];
  vis[0][0] = true;
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const opts = dirs
      .map(([dx, dy]) => [x + dx, y + dy, dx, dy])
      .filter(([nx, ny]) => nx >= 0 && ny >= 0 && nx < COLS && ny < ROWS && !vis[ny][nx]);
    if (!opts.length) { stack.pop(); continue; }
    const [nx, ny, dx, dy] = opts[(Math.random() * opts.length) | 0];
    if (dx === 1) v[y][x + 1] = false;
    if (dx === -1) v[y][x] = false;
    if (dy === 1) h[y + 1][x] = false;
    if (dy === -1) h[y][x] = false;
    vis[ny][nx] = true;
    stack.push([nx, ny]);
  }
  // punch extra openings so it's Tank Trouble-like, not a perfect maze
  for (let i = 0; i < 18; i++) {
    if (Math.random() < 0.5) {
      const y = (Math.random() * ROWS) | 0;
      const x = 1 + ((Math.random() * (COLS - 1)) | 0);
      v[y][x] = false;
    } else {
      const y = 1 + ((Math.random() * (ROWS - 1)) | 0);
      const x = (Math.random() * COLS) | 0;
      h[y][x] = false;
    }
  }
  return { v, h };
}

let maze = generateMaze();

// ---------- lighting / environment ----------
const hemi = new THREE.HemisphereLight(0xb8e4ff, 0x3d5a2a, 0.85);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff1c9, 1.35);
sun.position.set(18, 28, 10);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 4;
sun.shadow.camera.far = 70;
sun.shadow.camera.left = -24;
sun.shadow.camera.right = 24;
sun.shadow.camera.top = 20;
sun.shadow.camera.bottom = -20;
sun.shadow.bias = -0.0006;
scene.add(sun);
scene.add(new THREE.AmbientLight(0xffffff, 0.22));

// sky blobs
function makeCloud(x, z, s) {
  const g = new THREE.Group();
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  for (let i = 0; i < 5; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(0.8 + Math.random() * 0.7, 12, 10), mat);
    m.position.set((Math.random() - 0.5) * 2.4 * s, Math.random() * 0.4, (Math.random() - 0.5) * 1.2 * s);
    m.scale.setScalar(s);
    g.add(m);
  }
  g.position.set(x, 10 + Math.random() * 3, z);
  scene.add(g);
  return g;
}
const clouds = [makeCloud(-16, -8, 1.4), makeCloud(10, -14, 1.8), makeCloud(18, 6, 1.2), makeCloud(-8, 14, 1.6)];

// ground / grass field beyond arena
{
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(90, 90),
    new THREE.MeshLambertMaterial({ color: 0x4caf50 })
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.02;
  ground.receiveShadow = true;
  scene.add(ground);
  // flowers
  const fgeo = new THREE.SphereGeometry(0.08, 6, 6);
  const fmats = [0xff6b9d, 0xffe066, 0xffffff, 0xc77dff].map(c => new THREE.MeshLambertMaterial({ color: c }));
  for (let i = 0; i < 80; i++) {
    const f = new THREE.Mesh(fgeo, fmats[i % fmats.length]);
    const a = Math.random() * Math.PI * 2;
    const r = 16 + Math.random() * 22;
    f.position.set(Math.cos(a) * r, 0.08, Math.sin(a) * r);
    scene.add(f);
  }
}

const arenaRoot = new THREE.Group();
scene.add(arenaRoot);

function cellCenter(cx, cy) {
  return new THREE.Vector3((cx + 0.5) * CELL - ARENA_W / 2, 0, (cy + 0.5) * CELL - ARENA_D / 2);
}

const wallBoxes = []; // {minx,maxx,minz,maxz}

function addWallBox(x, z, w, d) {
  wallBoxes.push({
    minx: x - w / 2, maxx: x + w / 2,
    minz: z - d / 2, maxz: z + d / 2
  });
}

const wallMat = new THREE.MeshStandardMaterial({
  color: 0xffe08a,
  roughness: 0.55,
  metalness: 0.05,
});
const wallTopMat = new THREE.MeshStandardMaterial({ color: 0xffc857, roughness: 0.4 });
const trimMat = new THREE.MeshStandardMaterial({ color: 0xff8c42, roughness: 0.45 });

function makeWallMesh(w, d) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.BoxGeometry(w, WALL_H, d), wallMat);
  body.position.y = WALL_H / 2;
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);
  const top = new THREE.Mesh(new THREE.BoxGeometry(w + 0.04, 0.08, d + 0.04), wallTopMat);
  top.position.y = WALL_H + 0.02;
  top.castShadow = true;
  g.add(top);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(Math.max(w - 0.08, 0.05), 0.06, Math.max(d - 0.08, 0.05)), trimMat);
  stripe.position.y = WALL_H * 0.55;
  g.add(stripe);
  return g;
}

const floorMat = new THREE.MeshStandardMaterial({ color: 0x5cdb95, roughness: 0.85 });
const tileMatA = new THREE.MeshStandardMaterial({ color: 0x6ee7a8, roughness: 0.9 });
const tileMatB = new THREE.MeshStandardMaterial({ color: 0x57d68d, roughness: 0.9 });

function buildArena() {
  while (arenaRoot.children.length) {
    const o = arenaRoot.children[0];
    arenaRoot.remove(o);
    o.traverse(ch => {
      if (ch.geometry) ch.geometry.dispose();
    });
  }
  wallBoxes.length = 0;

  const floor = new THREE.Mesh(new THREE.BoxGeometry(ARENA_W + 0.6, 0.18, ARENA_D + 0.6), floorMat);
  floor.position.y = -0.09;
  floor.receiveShadow = true;
  arenaRoot.add(floor);

  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      const t = new THREE.Mesh(new THREE.BoxGeometry(CELL - 0.08, 0.02, CELL - 0.08), (x + y) % 2 ? tileMatA : tileMatB);
      const p = cellCenter(x, y);
      t.position.set(p.x, 0.01, p.z);
      t.receiveShadow = true;
      arenaRoot.add(t);
    }
  }

  // outer already included in maze borders
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x <= COLS; x++) {
      if (!maze.v[y][x]) continue;
      const px = x * CELL - ARENA_W / 2;
      const pz = (y + 0.5) * CELL - ARENA_D / 2;
      const mesh = makeWallMesh(WALL_T, CELL + 0.02);
      mesh.position.set(px, 0, pz);
      arenaRoot.add(mesh);
      addWallBox(px, pz, WALL_T, CELL + 0.02);
    }
  }
  for (let y = 0; y <= ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      if (!maze.h[y][x]) continue;
      const px = (x + 0.5) * CELL - ARENA_W / 2;
      const pz = y * CELL - ARENA_D / 2;
      const mesh = makeWallMesh(CELL + 0.02, WALL_T);
      mesh.position.set(px, 0, pz);
      arenaRoot.add(mesh);
      addWallBox(px, pz, CELL + 0.02, WALL_T);
    }
  }

  // corner posts
  const postMat = new THREE.MeshStandardMaterial({ color: 0xff6b35, roughness: 0.4 });
  for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 1.5, 10), postMat);
    p.position.set(sx * (ARENA_W / 2 + 0.15), 0.75, sz * (ARENA_D / 2 + 0.15));
    p.castShadow = true;
    arenaRoot.add(p);
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.22, 10, 8), new THREE.MeshStandardMaterial({ color: 0xffd93d, roughness: 0.3 }));
    cap.position.set(p.position.x, 1.55, p.position.z);
    arenaRoot.add(cap);
  }
}

buildArena();

// ---------- tanks ----------
function roundedBox(w, h, d, r, color) {
  const g = new THREE.BoxGeometry(w, h, d);
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.38, metalness: 0.12 });
  const mesh = new THREE.Mesh(g, m);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  return mesh;
}

function createTank(color, accent) {
  const root = new THREE.Group();
  const body = roundedBox(0.86, 0.32, 1.05, 0.1, color);
  body.position.y = 0.28;
  root.add(body);
  const skirt = roundedBox(0.98, 0.12, 1.12, 0.05, accent);
  skirt.position.y = 0.16;
  root.add(skirt);
  const turret = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.32, 0.22, 16), new THREE.MeshStandardMaterial({ color, roughness: 0.35, metalness: 0.15 }));
  turret.position.y = 0.52;
  turret.castShadow = true;
  root.add(turret);
  const hatch = new THREE.Mesh(new THREE.SphereGeometry(0.16, 12, 10, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.MeshStandardMaterial({ color: accent, roughness: 0.3 }));
  hatch.position.y = 0.62;
  root.add(hatch);
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.085, 0.72, 10), new THREE.MeshStandardMaterial({ color: 0x2b2d42, roughness: 0.4, metalness: 0.4 }));
  barrel.rotation.x = Math.PI / 2;
  barrel.position.set(0, 0.52, 0.52);
  barrel.castShadow = true;
  root.add(barrel);
  const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.12, 10), new THREE.MeshStandardMaterial({ color: 0x1a1a2e, metalness: 0.5 }));
  muzzle.rotation.x = Math.PI / 2;
  muzzle.position.set(0, 0.52, 0.88);
  root.add(muzzle);
  // treads
  const treadMat = new THREE.MeshStandardMaterial({ color: 0x222433, roughness: 0.7 });
  const tL = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.22, 1.14), treadMat);
  tL.position.set(-0.5, 0.14, 0);
  const tR = tL.clone();
  tR.position.x = 0.5;
  root.add(tL, tR);
  // wheels
  const wheelMat = new THREE.MeshStandardMaterial({ color: 0x111118, roughness: 0.6 });
  for (const side of [-0.5, 0.5]) {
    for (const z of [-0.38, 0, 0.38]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.14, 10), wheelMat);
      w.rotation.z = Math.PI / 2;
      w.position.set(side, 0.13, z);
      root.add(w);
    }
  }
  // eyes (playful)
  const eyeW = new THREE.MeshStandardMaterial({ color: 0xffffff });
  const pup = new THREE.MeshStandardMaterial({ color: 0x1a1a2e });
  for (const x of [-0.12, 0.12]) {
    const e = new THREE.Mesh(new THREE.SphereGeometry(0.07, 10, 8), eyeW);
    e.position.set(x, 0.42, 0.48);
    root.add(e);
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 6), pup);
    p.position.set(x, 0.43, 0.53);
    root.add(p);
  }
  const glow = new THREE.PointLight(color, 0.55, 3.2);
  glow.position.y = 0.6;
  root.add(glow);
  return { root, barrel, muzzle, body };
}

const PAL = [
  { color: 0x3aa0ff, accent: 0x1d4ed8, name: 'YOU' },
  { color: 0xff4d6d, accent: 0xb91c3c, name: 'RUBY' },
  { color: 0x7bff6b, accent: 0x16a34a, name: 'LIME' },
];

const tanks = PAL.map((p, i) => {
  const vis = createTank(p.color, p.accent);
  scene.add(vis.root);
  return {
    id: i,
    ...p,
    ...vis,
    x: 0, z: 0, a: 0,
    vx: 0, vz: 0, va: 0,
    alive: true,
    cooldown: 0,
    ammo: 5,
    reload: 0,
    score: 0,
    rec: 0,
    bob: 0,
    ai: i > 0,
    think: 0,
    targetA: 0,
    wantF: 0,
    wantT: 0,
    wantS: false,
  };
});

function spawnPoints() {
  return [
    cellCenter(1, 1),
    cellCenter(COLS - 2, ROWS - 2),
    cellCenter(COLS - 2, 1),
    cellCenter(1, ROWS - 2),
  ];
}

function resetRound(newMaze) {
  if (newMaze) {
    maze = generateMaze();
    buildArena();
  }
  bullets.length = 0;
  particles.length = 0;
  const sp = spawnPoints();
  tanks.forEach((t, i) => {
    const p = sp[i % sp.length];
    t.x = p.x; t.z = p.z;
    t.a = i === 0 ? 0.4 : Math.PI + i;
    t.vx = t.vz = t.va = 0;
    t.alive = true;
    t.cooldown = 0.4;
    t.ammo = 5;
    t.reload = 0;
    t.rec = 0;
    t.root.visible = true;
    t.root.position.set(t.x, 0, t.z);
    t.root.rotation.y = t.a;
  });
  banner('READY?', 0.9);
  setTimeout(() => banner('GO!', 0.55), 900);
}

// collision helpers
const TANK_R = 0.48;

function circleHitsWalls(x, z, r) {
  for (const b of wallBoxes) {
    const cx = Math.max(b.minx, Math.min(x, b.maxx));
    const cz = Math.max(b.minz, Math.min(z, b.maxz));
    const dx = x - cx, dz = z - cz;
    if (dx * dx + dz * dz < r * r) return { dx, dz, hit: true };
  }
  return { hit: false };
}

function resolveTank(t, nx, nz) {
  let x = nx, z = nz;
  for (let i = 0; i < 4; i++) {
    const h = circleHitsWalls(x, z, TANK_R);
    if (!h.hit) break;
    const len = Math.hypot(h.dx, h.dz) || 0.0001;
    const pen = TANK_R - len + 0.001;
    x += (h.dx / len) * pen;
    z += (h.dz / len) * pen;
  }
  t.x = x; t.z = z;
}

// bullets
const bullets = [];
const ballGeo = new THREE.SphereGeometry(0.12, 12, 10);
const ballMat = new THREE.MeshStandardMaterial({ color: 0x222222, metalness: 0.7, roughness: 0.25 });

function fire(t) {
  if (!t.alive || t.cooldown > 0 || t.ammo <= 0) return;
  t.ammo--;
  t.cooldown = 0.28;
  t.rec = 0.18;
  const dirx = Math.sin(t.a), dirz = Math.cos(t.a);
  const bx = t.x + dirx * 0.95;
  const bz = t.z + dirz * 0.95;
  const mesh = new THREE.Mesh(ballGeo, ballMat);
  mesh.castShadow = true;
  mesh.position.set(bx, 0.42, bz);
  scene.add(mesh);
  const light = new THREE.PointLight(0xffcc66, 0.8, 2.4);
  mesh.add(light);
  bullets.push({
    x: bx, z: bz, y: 0.42,
    vx: dirx * 7.2, vz: dirz * 7.2,
    owner: t.id, life: 7.5, mesh, bounces: 0
  });
  spawnMuzzle(bx + dirx * 0.1, 0.42, bz + dirz * 0.1);
  beep(220, 0.08, 'square', 0.05, -80);
}

function bounceBullet(b, dt) {
  let nx = b.x + b.vx * dt;
  let nz = b.z + b.vz * dt;
  const r = 0.12;
  // try x
  if (circleHitsWalls(nx, b.z, r).hit) {
    b.vx *= -1;
    nx = b.x + b.vx * dt;
    b.bounces++;
    spark(b.x, b.y, b.z);
  }
  if (circleHitsWalls(b.x, nz, r).hit) {
    b.vz *= -1;
    nz = b.z + b.vz * dt;
    b.bounces++;
    spark(b.x, b.y, b.z);
  }
  if (circleHitsWalls(nx, nz, r).hit) {
    b.vx *= -1; b.vz *= -1;
    nx = b.x; nz = b.z;
  }
  b.x = nx; b.z = nz;
}

// particles
const particles = [];
function spawnMuzzle(x, y, z) {
  for (let i = 0; i < 10; i++) {
    particles.push({
      x, y, z,
      vx: (Math.random() - 0.5) * 3, vy: Math.random() * 2, vz: (Math.random() - 0.5) * 3,
      life: 0.25 + Math.random() * 0.15, max: 0.4, size: 0.08,
      color: new THREE.Color().setHSL(0.1, 1, 0.6 + Math.random() * 0.2),
      mesh: null
    });
  }
}
function spark(x, y, z) {
  for (let i = 0; i < 6; i++) {
    particles.push({
      x, y, z,
      vx: (Math.random() - 0.5) * 4, vy: Math.random() * 2.5, vz: (Math.random() - 0.5) * 4,
      life: 0.2, max: 0.2, size: 0.05,
      color: new THREE.Color(0xffe066), mesh: null
    });
  }
}
function explode(x, z, color) {
  for (let i = 0; i < 36; i++) {
    const a = Math.random() * Math.PI * 2;
    const s = 2 + Math.random() * 5;
    particles.push({
      x, y: 0.4, z,
      vx: Math.cos(a) * s, vy: 1 + Math.random() * 4, vz: Math.sin(a) * s,
      life: 0.6 + Math.random() * 0.4, max: 1, size: 0.1 + Math.random() * 0.08,
      color: new THREE.Color(color), mesh: null
    });
  }
  shake = 0.45;
}

const pgeo = new THREE.SphereGeometry(1, 6, 5);
function ensurePMesh(p) {
  if (p.mesh) return;
  p.mesh = new THREE.Mesh(pgeo, new THREE.MeshBasicMaterial({ color: p.color }));
  scene.add(p.mesh);
}

let shake = 0;
let roundLock = false;
let roundN = 1;

function kill(t, by) {
  if (!t.alive) return;
  t.alive = false;
  t.root.visible = false;
  explode(t.x, t.z, t.color);
  beep(90, 0.35, 'sawtooth', 0.08, -40);
  if (by != null && by !== t.id) tanks[by].score++;
  updateHud();
  const live = tanks.filter(k => k.alive);
  if (live.length <= 1 && !roundLock) {
    roundLock = true;
    const w = live[0];
    banner(w ? `${w.name} WINS!` : 'DRAW!', 1.8);
    setTimeout(() => {
      roundN++;
      document.getElementById('rn').textContent = roundN;
      resetRound(true);
      roundLock = false;
    }, 2200);
  }
}

function updateHud() {
  document.getElementById('s0').textContent = tanks[0].score;
  document.getElementById('s1').textContent = tanks[1].score;
  document.getElementById('s2').textContent = tanks[2].score;
}

let bannerT = 0;
function banner(text, t) {
  const el = document.getElementById('banner');
  el.textContent = text;
  el.classList.add('show');
  bannerT = t;
}

// input
const keys = Object.create(null);
addEventListener('keydown', e => {
  keys[e.code] = true;
  if (e.code === 'Digit1') camMode = 1;
  if (e.code === 'Digit2') camMode = 2;
  if (e.code === 'Digit3') camMode = 3;
  if (e.code === 'KeyR') { tanks.forEach(t => t.score = 0); roundN = 1; document.getElementById('rn').textContent = 1; updateHud(); resetRound(true); }
  if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) e.preventDefault();
});
addEventListener('keyup', e => { keys[e.code] = false; });

// AI
function losClear(ax, az, bx, bz) {
  const steps = 18;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    const x = ax + (bx - ax) * t;
    const z = az + (bz - az) * t;
    if (circleHitsWalls(x, z, 0.1).hit) return false;
  }
  return true;
}

function updateAI(t, dt) {
  t.think -= dt;
  if (t.think <= 0) {
    t.think = 0.12 + Math.random() * 0.18;
    const foes = tanks.filter(o => o.alive && o.id !== t.id);
    let best = null, bd = 1e9;
    for (const f of foes) {
      const d = (f.x - t.x) ** 2 + (f.z - t.z) ** 2;
      if (d < bd) { bd = d; best = f; }
    }
    t.wantF = 0; t.wantT = 0; t.wantS = false;
    if (!best) return;
    const ang = Math.atan2(best.x - t.x, best.z - t.z);
    let da = ((ang - t.a + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    const see = losClear(t.x, t.z, best.x, best.z);
    // dodge nearby bullets
    let dodge = 0;
    for (const b of bullets) {
      if (b.owner === t.id) continue;
      const dx = b.x - t.x, dz = b.z - t.z;
      if (dx * dx + dz * dz < 6) {
        const cross = dx * b.vz - dz * b.vx;
        dodge = cross > 0 ? 1 : -1;
      }
    }
    if (dodge) {
      t.wantT = dodge;
      t.wantF = 1;
    } else if (see) {
      t.wantT = da > 0.08 ? 1 : da < -0.08 ? -1 : 0;
      t.wantF = Math.abs(da) < 0.5 ? 0.7 : 0.2;
      if (Math.abs(da) < 0.12 && t.ammo > 0) t.wantS = true;
    } else {
      // wander along heading with occasional turns
      t.wantF = 1;
      t.wantT = Math.sin(performance.now() * 0.002 + t.id) > 0.3 ? 1 : Math.sin(performance.now() * 0.002 + t.id) < -0.3 ? -1 : 0;
      if (Math.random() < 0.08) t.wantT = Math.random() < 0.5 ? 1 : -1;
    }
  }
  if (t.wantS) fire(t);
}

function driveTank(t, turn, fwd, dt) {
  const turnSp = 2.55;
  const acc = 14;
  const maxSp = 3.55;
  t.a += turn * turnSp * dt;
  const dirx = Math.sin(t.a), dirz = Math.cos(t.a);
  const spd = Math.hypot(t.vx, t.vz);
  const along = t.vx * dirx + t.vz * dirz;
  let target = fwd * maxSp;
  const na = along + (target - along) * Math.min(1, acc * dt / Math.max(1, Math.abs(target - along) + 0.1));
  // slide damp
  t.vx = dirx * na;
  t.vz = dirz * na;
  resolveTank(t, t.x + t.vx * dt, t.z + t.vz * dt);
  t.bob += Math.abs(na) * dt * 18;
  t.root.position.set(t.x, Math.abs(Math.sin(t.bob)) * 0.02, t.z);
  t.root.rotation.y = t.a;
  t.root.rotation.z = turn * -0.08;
  t.root.rotation.x = fwd * 0.04 - t.rec * 0.6;
  if (t.rec > 0) t.rec = Math.max(0, t.rec - dt);
}

// camera
const camPos = new THREE.Vector3(0, 22, 16);
const camLook = new THREE.Vector3(0, 0, 0);

function updateCamera(dt) {
  const p = tanks[0];
  if (camMode === 1) {
    tmp.set(0, 20.5, 15.2);
    tmp2.set(0, 0, -0.6);
  } else if (camMode === 2) {
    tmp.set(p.x, 16, p.z + 12);
    tmp2.set(p.x, 0, p.z);
  } else {
    tmp.set(p.x - Math.sin(p.a) * 4.2, 2.4, p.z - Math.cos(p.a) * 4.2);
    tmp2.set(p.x + Math.sin(p.a) * 2, 0.6, p.z + Math.cos(p.a) * 2);
  }
  camPos.lerp(tmp, 1 - Math.pow(0.001, dt));
  camLook.lerp(tmp2, 1 - Math.pow(0.002, dt));
  if (shake > 0) {
    camPos.x += (Math.random() - 0.5) * shake * 0.35;
    camPos.y += (Math.random() - 0.5) * shake * 0.2;
    shake = Math.max(0, shake - dt);
  }
  camera.position.copy(camPos);
  camera.lookAt(camLook);
}

function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
addEventListener('resize', resize);
resize();

function drawMini() {
  const w = mini.width, h = mini.height;
  mctx.fillStyle = '#2d6a4f';
  mctx.fillRect(0, 0, w, h);
  const sx = w / ARENA_W, sz = h / ARENA_D;
  const X = x => (x + ARENA_W / 2) * sx;
  const Z = z => (z + ARENA_D / 2) * sz;
  mctx.fillStyle = '#ffe08a';
  for (const b of wallBoxes) {
    mctx.fillRect(X(b.minx), Z(b.minz), (b.maxx - b.minx) * sx, (b.maxz - b.minz) * sz);
  }
  for (const t of tanks) {
    if (!t.alive) continue;
    mctx.fillStyle = '#' + t.color.toString(16).padStart(6, '0');
    mctx.beginPath();
    mctx.arc(X(t.x), Z(t.z), 4, 0, Math.PI * 2);
    mctx.fill();
    mctx.strokeStyle = '#fff';
    mctx.beginPath();
    mctx.moveTo(X(t.x), Z(t.z));
    mctx.lineTo(X(t.x + Math.sin(t.a) * 0.7), Z(t.z + Math.cos(t.a) * 0.7));
    mctx.stroke();
  }
  mctx.fillStyle = '#111';
  for (const b of bullets) {
    mctx.beginPath();
    mctx.arc(X(b.x), Z(b.z), 2, 0, Math.PI * 2);
    mctx.fill();
  }
}

function tick() {
  const dt = Math.min(0.033, clock.getDelta());
  // clouds drift
  for (const c of clouds) c.position.x += dt * 0.25 * (c.position.z > 0 ? 1 : -0.6);

  const p = tanks[0];
  if (p.alive) {
    let turn = 0, fwd = 0;
    if (keys.KeyA || keys.ArrowLeft) turn += 1;
    if (keys.KeyD || keys.ArrowRight) turn -= 1;
    if (keys.KeyW || keys.ArrowUp) fwd += 1;
    if (keys.KeyS || keys.ArrowDown) fwd -= 0.7;
    driveTank(p, turn, fwd, dt);
    if (keys.Space) fire(p);
  }

  for (const t of tanks) {
    if (t.id === 0) continue;
    if (!t.alive) continue;
    updateAI(t, dt);
    driveTank(t, t.wantT, t.wantF, dt);
  }

  for (const t of tanks) {
    if (t.cooldown > 0) t.cooldown -= dt;
    if (t.ammo < 5) {
      t.reload += dt;
      if (t.reload > 1.15) { t.ammo++; t.reload = 0; }
    }
  }

  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.life -= dt;
    bounceBullet(b, dt);
    b.mesh.position.set(b.x, b.y, b.z);
    b.mesh.rotation.x += dt * 8;
    if (b.life <= 0 || b.bounces > 8) {
      scene.remove(b.mesh);
      bullets.splice(i, 1);
      continue;
    }
    for (const t of tanks) {
      if (!t.alive) continue;
      const dx = t.x - b.x, dz = t.z - b.z;
      if (dx * dx + dz * dz < (TANK_R * 0.92) ** 2) {
        // grace: own bullet just fired
        if (b.owner === t.id && b.life > 7.15) continue;
        scene.remove(b.mesh);
        bullets.splice(i, 1);
        kill(t, b.owner);
        break;
      }
    }
  }

  for (let i = particles.length - 1; i >= 0; i--) {
    const ptc = particles[i];
    ensurePMesh(ptc);
    ptc.life -= dt;
    ptc.vy -= 9 * dt;
    ptc.x += ptc.vx * dt; ptc.y += ptc.vy * dt; ptc.z += ptc.vz * dt;
    if (ptc.y < 0.05) { ptc.y = 0.05; ptc.vy *= -0.3; }
    const s = ptc.size * Math.max(0, ptc.life / ptc.max);
    ptc.mesh.position.set(ptc.x, ptc.y, ptc.z);
    ptc.mesh.scale.setScalar(s);
    if (ptc.life <= 0) {
      scene.remove(ptc.mesh);
      ptc.mesh.material.dispose();
      particles.splice(i, 1);
    }
  }

  if (bannerT > 0) {
    bannerT -= dt;
    if (bannerT <= 0) document.getElementById('banner').classList.remove('show');
  }

  updateCamera(dt);
  drawMini();
  renderer.render(scene, camera);
  requestAnimationFrame(tick);
}

resetRound(false);
updateHud();
tick();
