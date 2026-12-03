(() => {
  'use strict';

  const TILE = 64;
  const DX = [0, 1, 0, -1];
  const DY = [-1, 0, 1, 0];
  const SP = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
  const STEP = 0.05;
  const SPACING = 15;
  const MAX_WAGONS = 7;
  const SPEED = 1.6;
  const SAVE_KEY = 'trenecitos-v1';
  const COLORS = ['#d9534f', '#4a7fc1', '#4f9d69', '#f0b93a', '#9b72cf', '#ef8a3c', '#3fa7a3'];
  const WAGON_TYPES = ['box', 'logs', 'pass', 'cargo'];
  const PIECES = [[3, 1], [0, 2], [0, 1], [1, 2], [2, 3], [3, 0]];

  const opp = (s) => (s + 2) % 4;
  const isStraight = (a, b) => opp(a) === b;
  const segLen = (a, b) => (isStraight(a, b) ? 1 : Math.PI / 4);
  const key = (x, y) => x + ',' + y;
  const rand = (n) => Math.floor(Math.random() * n);
  const pick = (arr) => arr[rand(arr.length)];
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  const CURVES = {};
  for (let a = 0; a < 4; a++) {
    for (let b = 0; b < 4; b++) {
      if (a === b || isStraight(a, b)) continue;
      const cx = a === 1 || b === 1 ? 1 : 0;
      const cy = a === 2 || b === 2 ? 1 : 0;
      const aa = Math.atan2(SP[a][1] - cy, SP[a][0] - cx);
      const ab = Math.atan2(SP[b][1] - cy, SP[b][0] - cx);
      let d = ab - aa;
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      CURVES[a * 4 + b] = { cx, cy, aa, ab, d };
    }
  }

  function segPoint(a, b, t) {
    if (isStraight(a, b)) {
      const p = SP[a];
      const q = SP[b];
      return { x: p[0] + (q[0] - p[0]) * t, y: p[1] + (q[1] - p[1]) * t, h: Math.atan2(q[1] - p[1], q[0] - p[0]) };
    }
    const c = CURVES[a * 4 + b];
    const an = c.aa + c.d * t;
    return { x: c.cx + 0.5 * Math.cos(an), y: c.cy + 0.5 * Math.sin(an), h: an + Math.sign(c.d) * Math.PI / 2 };
  }

  function statePos(s) {
    const p = segPoint(s.a, s.b, s.t);
    return { x: (s.x + p.x) * TILE, y: (s.y + p.y) * TILE, h: p.h };
  }

  function hash(x, y) {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function seeded(seed) {
    let s = seed >>> 0 || 1;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const f = (c) => clamp(Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt), 0, 255);
    const r = f(n >> 16);
    const g = f((n >> 8) & 255);
    const b = f(n & 255);
    return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
  }

  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = Models.skyTex;
  scene.fog = new THREE.Fog('#e6efd9', 20, 60);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 400);
  scene.add(new THREE.HemisphereLight('#fff7e8', '#8fb874', 0.75));
  const sun = new THREE.DirectionalLight('#fff1d6', 0.85);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.02;
  scene.add(sun);
  scene.add(sun.target);
  const groundMesh = Models.ground(400);
  scene.add(groundMesh);
  const trackRoot = new THREE.Group();
  const decorRoot = new THREE.Group();
  const trainRoot = new THREE.Group();
  const fxRoot = new THREE.Group();
  scene.add(trackRoot, decorRoot, trainRoot, fxRoot);
  const hoverMesh = Models.hoverMarker();
  hoverMesh.visible = false;
  scene.add(hoverMesh);
  let W = 0;
  let H = 0;

  function resize() {
    W = window.innerWidth;
    H = window.innerHeight;
    renderer.setSize(W, H, false);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
    camera.aspect = W / H;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  resize();

  const tiles = new Map();
  const decor = new Map();
  let trains = [];
  let particles = [];
  const cam = { tx: 0.5, tz: 0, dist: 14, yaw: 0.5, yawGoal: 0.5, pitch: 0.95 };
  let stats = freshStats();
  let done = new Set();
  let paused = false;
  let muted = false;
  let tool = 'track';

  function freshStats() {
    return {
      dist: 0, bigLoop: false, switchPass: false, stationStop: false, tunnel: false,
      toot: false, swToggle: false, twoStations: false,
      pTrack: 0, pTrain: 0, pTree: 0, pHouse: 0, pFlowers: 0,
    };
  }

  const getT = (x, y) => tiles.get(key(x, y));
  const hasSide = (t, s) => t.segs.some((g) => g[0] === s || g[1] === s);
  const sameSeg = (g, a, b) => (g[0] === a && g[1] === b) || (g[0] === b && g[1] === a);
  const isSingleStraight = (t) => t && t.segs.length === 1 && isStraight(t.segs[0][0], t.segs[0][1]);

  function connectsBack(x, y, s) {
    const n = getT(x + DX[s], y + DY[s]);
    return !!n && hasSide(n, opp(s));
  }

  function tidy(t) {
    const out = [];
    for (const g of t.segs) {
      if (g[0] === g[1]) continue;
      if (!out.some((o) => sameSeg(o, g[0], g[1]))) out.push(g);
    }
    t.segs = out;
    if (!isSingleStraight(t)) {
      t.station = false;
      t.tunnel = false;
    }
  }

  function newTile(x, y, segs) {
    decor.delete(key(x, y));
    const t = { x, y, segs, sw: 0, station: false, tunnel: false };
    tiles.set(key(x, y), t);
    return t;
  }

  function multiSides(t) {
    const out = [];
    for (let s = 0; s < 4; s++) {
      const c = t.segs.filter((g) => g[0] === s || g[1] === s);
      if (c.length > 1) out.push([s, c]);
    }
    return out;
  }

  let drag = null;

  function leaveTile(px, py, d) {
    const k = key(px, py);
    const t = tiles.get(k);
    if (drag.prov && drag.prov.k === k && t) {
      const g = drag.prov.seg;
      if (g[0] !== d) g[1] = d;
      tidy(t);
      drag.prov = null;
      return;
    }
    drag.prov = null;
    if (!t) {
      newTile(px, py, [[opp(d), d]]);
      return;
    }
    if (hasSide(t, d)) return;
    if (t.segs.length === 1) {
      const g = t.segs[0];
      for (let i = 0; i < 2; i++) {
        if (!connectsBack(px, py, g[i]) && g[1 - i] !== d) {
          g[i] = d;
          tidy(t);
          return;
        }
      }
    }
    if (t.segs.length < 3) {
      const sides = [...new Set(t.segs.flat())].filter((s) => s !== d);
      const e = sides.includes(opp(d)) ? opp(d) : sides[0];
      t.segs.push([e, d]);
      tidy(t);
    }
  }

  function enterTile(x, y, d) {
    const e = opp(d);
    const k = key(x, y);
    const t = tiles.get(k);
    if (!t) {
      const nt = newTile(x, y, [[e, d]]);
      drag.prov = { k, seg: nt.segs[0] };
      return;
    }
    if (hasSide(t, e)) {
      drag.prov = null;
      return;
    }
    if (t.segs.length === 1) {
      const g = t.segs[0];
      for (let i = 0; i < 2; i++) {
        if (!connectsBack(x, y, g[i]) && g[1 - i] !== e) {
          g[i] = e;
          tidy(t);
          drag.prov = null;
          return;
        }
      }
    }
    if (t.segs.length < 3) {
      const g = [e, d];
      t.segs.push(g);
      drag.prov = { k, seg: g };
    } else {
      drag.prov = null;
    }
  }

  function dragTo(cx, cy, silent) {
    let guard = 0;
    while ((drag.cx !== cx || drag.cy !== cy) && guard++ < 200) {
      let d;
      if (drag.cx !== cx) d = cx > drag.cx ? 1 : 3;
      else d = cy > drag.cy ? 2 : 0;
      leaveTile(drag.cx, drag.cy, d);
      drag.cx += DX[d];
      drag.cy += DY[d];
      enterTile(drag.cx, drag.cy, d);
      drag.moved = true;
      if (!silent) {
        stats.pTrack++;
        sfx.clack();
      }
    }
  }

  function buildPath(cells) {
    drag = { cx: cells[0][0], cy: cells[0][1], prov: null, moved: false };
    for (let i = 1; i < cells.length; i++) dragTo(cells[i][0], cells[i][1], true);
    drag = null;
  }

  function clickTrack(cx, cy) {
    const t = getT(cx, cy);
    if (!t) {
      newTile(cx, cy, [[3, 1]]);
      stats.pTrack++;
      sfx.clack();
      return;
    }
    if (t.segs.length === 1) {
      const g = t.segs[0];
      const i = PIECES.findIndex((p) => sameSeg(g, p[0], p[1]));
      const n = PIECES[(i + 1) % PIECES.length];
      t.segs = [[n[0], n[1]]];
      tidy(t);
      sfx.clack();
      return;
    }
    if (multiSides(t).length) toggleSwitch(t);
  }

  function toggleSwitch(t) {
    t.sw = (t.sw + 1) % 6;
    stats.swToggle = true;
    sfx.click();
  }

  const flip = (s) => ({ x: s.x, y: s.y, a: s.b, b: s.a, t: 1 - s.t });

  function step(s, dist) {
    const res = { dead: false, entered: false, multi: false };
    s.t += dist / segLen(s.a, s.b);
    let guard = 0;
    while (s.t >= 1 && guard++ < 8) {
      const over = (s.t - 1) * segLen(s.a, s.b);
      const nx = s.x + DX[s.b];
      const ny = s.y + DY[s.b];
      const e = opp(s.b);
      const t = getT(nx, ny);
      const c = t ? t.segs.filter((g) => g[0] === e || g[1] === e) : [];
      if (!c.length) {
        s.t = 1;
        res.dead = true;
        return res;
      }
      let g = c[0];
      if (c.length > 1) {
        g = c[t.sw % c.length];
        res.multi = true;
      }
      s.x = nx;
      s.y = ny;
      s.a = e;
      s.b = g[0] === e ? g[1] : g[0];
      s.t = over / segLen(s.a, s.b);
      res.entered = true;
    }
    return res;
  }

  function walkBack(from, n) {
    const out = [];
    const b = flip(from);
    let last = { ...from };
    for (let i = 0; i < n; i++) {
      const r = step(b, STEP);
      if (!r.dead) last = flip(b);
      out.push({ ...last });
    }
    return out;
  }

  function makeWagon() {
    return { k: pick(WAGON_TYPES), c: pick(COLORS), v: rand(1000) };
  }

  function makeTrain(x, y) {
    const t = getT(x, y);
    const g = t.segs[0];
    const head = { x, y, a: g[0], b: g[1], t: 0.5 };
    const tr = {
      color: pick(COLORS),
      wagons: [makeWagon(), makeWagon()],
      dir: 1, acc: 0, stop: 0, smokeT: 0,
      speed: 0.9 + Math.random() * 0.2,
      trail: [], seen: new Set(), visited: new Set(), lastSt: null,
    };
    tr.trail = [head, ...walkBack(head, tr.wagons.length * SPACING)];
    trains.push(tr);
    return tr;
  }

  function addWagon(tr) {
    if (tr.wagons.length >= MAX_WAGONS) {
      toast('¡Este tren ya es larguísimo! 🐛');
      return;
    }
    tr.wagons.push(makeWagon());
    const tail = tr.trail[tr.trail.length - 1];
    tr.trail.push(...walkBack(tail, SPACING));
    sfx.pop();
  }

  function reverse(tr) {
    tr.dir *= -1;
    tr.seen.clear();
    tr.stop = 0.5;
    sfx.bump();
  }

  function afterStep(tr, lead, r) {
    if (r.multi) stats.switchPass = true;
    if (r.entered) {
      sfx.tick();
      const k = lead.x + ',' + lead.y + ',' + lead.a;
      if (tr.seen.has(k)) {
        if (tr.seen.size >= 24) stats.bigLoop = true;
        tr.seen.clear();
      }
      tr.seen.add(k);
      if (tr.seen.size > 5000) tr.seen.clear();
    }
    const t = getT(lead.x, lead.y);
    if (!t) return;
    if (t.tunnel) stats.tunnel = true;
    const sk = key(lead.x, lead.y);
    if (t.station) {
      if (tr.lastSt !== sk && lead.t >= 0.45) {
        tr.stop = 2.4;
        tr.lastSt = sk;
        tr.visited.add(sk);
        stats.stationStop = true;
        if (tr.visited.size >= 2) stats.twoStations = true;
        sfx.ding();
      }
    } else {
      tr.lastSt = null;
    }
  }

  function updateTrain(tr, dt) {
    if (tr.stop > 0) {
      tr.stop -= dt;
      return;
    }
    tr.acc += SPEED * tr.speed * dt;
    let guard = 0;
    while (tr.acc >= STEP && guard++ < 100) {
      tr.acc -= STEP;
      if (tr.dir > 0) {
        const h = { ...tr.trail[0] };
        const r = step(h, STEP);
        if (r.dead) { reverse(tr); break; }
        tr.trail.unshift(h);
        tr.trail.pop();
        afterStep(tr, h, r);
      } else {
        const f = flip(tr.trail[tr.trail.length - 1]);
        const r = step(f, STEP);
        if (r.dead) { reverse(tr); break; }
        tr.trail.push(flip(f));
        tr.trail.shift();
        afterStep(tr, f, r);
      }
      stats.dist += STEP;
      if (tr.stop > 0) break;
    }
    tr.smokeT -= dt;
    if (tr.smokeT <= 0 && tr.stop <= 0) {
      tr.smokeT = 0.3;
      const p = locoChimney(tr);
      particles.push({ x: p.x, y: p.y, h: 0.52, vx: (Math.random() - 0.5) * 6, vy: (Math.random() - 0.5) * 6, vh: 0.35 + Math.random() * 0.15, r: 0.045, gr: 0.11, a: 0.6, da: 0.45 });
    }
  }

  function carState(tr, j) {
    return tr.trail[Math.min(j * SPACING, tr.trail.length - 1)];
  }

  function locoChimney(tr) {
    const p = statePos(tr.trail[0]);
    return { x: p.x + Math.cos(p.h) * 0.17 * TILE, y: p.y + Math.sin(p.h) * 0.17 * TILE };
  }

  function trainValid(tr) {
    for (let j = 0; j <= tr.wagons.length; j++) {
      const s = carState(tr, j);
      const t = getT(s.x, s.y);
      if (!t || !t.segs.some((g) => sameSeg(g, s.a, s.b))) return false;
    }
    return true;
  }

  function puff(x, y, n = 8, col) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 15 + Math.random() * 30;
      particles.push({ x, y, h: 0.25, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vh: 0.2 + Math.random() * 0.3, r: 0.06 + Math.random() * 0.05, gr: 0.18, a: 0.75, da: 0.9, col });
    }
  }

  function removeTrain(tr) {
    for (let j = 0; j <= tr.wagons.length; j++) {
      const p = statePos(carState(tr, j));
      puff(p.x, p.y, 5);
    }
    trains = trains.filter((t) => t !== tr);
  }

  function hitTrain(wx, wy) {
    let best = null;
    let bd = TILE * 0.42;
    for (const tr of trains) {
      for (let j = 0; j <= tr.wagons.length; j++) {
        const p = statePos(carState(tr, j));
        const d = Math.hypot(p.x - wx, p.y - wy);
        if (d < bd) { bd = d; best = tr; }
      }
    }
    return best;
  }

  let AC = null;
  let master = null;
  let noiseBuf = null;
  let lastTick = 0;

  function audio() {
    if (!AC) {
      const Ctor = window.AudioContext || window.webkitAudioContext;
      if (!Ctor) return null;
      AC = new Ctor();
      master = AC.createGain();
      master.gain.value = 0.7;
      master.connect(AC.destination);
      noiseBuf = AC.createBuffer(1, AC.sampleRate, AC.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    }
    if (AC.state === 'suspended') AC.resume();
    return AC;
  }

  function tone(freq, dur, type, vol, slide, delay) {
    if (muted) return;
    const a = audio();
    if (!a) return;
    const t0 = a.currentTime + (delay || 0);
    const o = a.createOscillator();
    const g = a.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(freq, t0);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * slide), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g).connect(master);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  function noise(dur, freq, vol, delay) {
    if (muted) return;
    const a = audio();
    if (!a) return;
    const t0 = a.currentTime + (delay || 0);
    const src = a.createBufferSource();
    src.buffer = noiseBuf;
    const f = a.createBiquadFilter();
    f.type = 'bandpass';
    f.frequency.value = freq;
    f.Q.value = 1.2;
    const g = a.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f).connect(g).connect(master);
    src.start(t0, Math.random() * 0.5);
    src.stop(t0 + dur + 0.02);
  }

  const sfx = {
    clack() { tone(420 + Math.random() * 160, 0.08, 'triangle', 0.16, 0.55); noise(0.04, 2200, 0.08); },
    pop() { tone(620 + Math.random() * 120, 0.14, 'sine', 0.14, 1.7); },
    click() { tone(900, 0.05, 'square', 0.05, 0.7); noise(0.03, 3000, 0.06); },
    bump() { tone(170, 0.14, 'sine', 0.14, 0.6); },
    puff() { noise(0.3, 700, 0.12); },
    tick() {
      const now = performance.now();
      if (now - lastTick < 120) return;
      lastTick = now;
      noise(0.025, 2600, 0.025);
    },
    toot() {
      for (const [f, v] of [[466, 0.09], [587, 0.08], [698, 0.05]]) {
        tone(f, 0.22, 'triangle', v, 1, 0);
        tone(f, 0.55, 'triangle', v, 0.98, 0.28);
      }
    },
    ding() { tone(1318, 0.7, 'sine', 0.07); tone(1046, 0.9, 'sine', 0.06, 1, 0.18); },
    chime() { [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.55, 'sine', 0.1, 1, i * 0.09)); },
  };

  const toastEl = document.getElementById('toast');
  const toastQueue = [];
  let toastBusy = false;

  function toast(msg) {
    if (toastQueue.includes(msg)) return;
    toastQueue.push(msg);
    if (!toastBusy) nextToast();
  }

  function nextToast() {
    const msg = toastQueue.shift();
    if (!msg) { toastBusy = false; return; }
    toastBusy = true;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    setTimeout(() => {
      toastEl.classList.remove('show');
      setTimeout(nextToast, 380);
    }, 2600);
  }

  function confetti() {
    const box = document.getElementById('confetti');
    const items = ['🍃', '✨', '🌼', '🍂', '⭐'];
    for (let i = 0; i < 22; i++) {
      const s = document.createElement('span');
      s.textContent = pick(items);
      s.style.left = Math.random() * 100 + 'vw';
      s.style.animationDelay = Math.random() * 0.6 + 's';
      s.style.fontSize = 16 + Math.random() * 14 + 'px';
      box.appendChild(s);
      setTimeout(() => s.remove(), 3400);
    }
  }

  const countTiles = (pred) => { let n = 0; for (const t of tiles.values()) if (pred(t)) n++; return n; };
  const maxWagons = () => trains.reduce((m, t) => Math.max(m, t.wagons.length), 0);
  const hasCross = () => countTiles((t) => t.segs.filter((g) => isStraight(g[0], g[1])).length >= 2) > 0;

  const TASKS = [
    { id: 'track', text: 'Coloca 12 piezas de vía', prog: () => [stats.pTrack, 12] },
    { id: 'toot', text: 'Toca el silbato (✋ Mano sobre un tren)', check: () => stats.toot },
    { id: 'train', text: 'Pon un tren nuevo en las vías', prog: () => [stats.pTrain, 1] },
    { id: 'trees', text: 'Planta 6 árboles', prog: () => [stats.pTree, 6] },
    { id: 'station', text: 'Haz que un tren pare en una estación', check: () => stats.stationStop },
    { id: 'switch', text: 'Haz pasar un tren por un desvío', check: () => stats.switchPass },
    { id: 'swtoggle', text: 'Cambia un desvío con la mano', check: () => stats.swToggle },
    { id: 'cross', text: 'Construye un cruce', check: hasCross },
    { id: 'tunnel', text: 'Atraviesa un túnel', check: () => stats.tunnel },
    { id: 'long', text: 'Un tren largo: 5 vagones', prog: () => [maxWagons(), 5] },
    { id: 'village', text: 'Construye un pueblo de 4 casas', prog: () => [stats.pHouse, 4] },
    { id: 'bigloop', text: 'Un circuito grande (24+ casillas)', check: () => stats.bigLoop },
    { id: 'two', text: 'Un tren visita 2 estaciones distintas', check: () => stats.twoStations },
    { id: 'flowers', text: 'Planta un jardín de 8 flores', prog: () => [stats.pFlowers, 8] },
    { id: 'three', text: 'Tres trenes a la vez', prog: () => [trains.length, 3] },
    { id: 'dist', text: 'Recorre 500 casillas en total', prog: () => [Math.floor(stats.dist), 500] },
  ];

  const taskListEl = document.getElementById('taskList');
  const taskCountEl = document.getElementById('taskCount');
  let lastTaskHtml = '';

  function renderTasks() {
    let html = '';
    let nextMarked = false;
    for (const t of TASKS) {
      const isDone = done.has(t.id);
      let cls = isDone ? 'done' : '';
      if (!isDone && !nextMarked) { cls = 'next'; nextMarked = true; }
      let prog = '';
      if (t.prog && !isDone) {
        const [c, m] = t.prog();
        prog = `<span class="prog">${Math.min(c, m)}/${m}</span>`;
      }
      html += `<li class="${cls}"><span class="chk">${isDone ? '✓' : ''}</span><span class="txt">${t.text}</span>${prog}</li>`;
    }
    if (html !== lastTaskHtml) {
      taskListEl.innerHTML = html;
      lastTaskHtml = html;
    }
    taskCountEl.textContent = `${done.size}/${TASKS.length}`;
  }

  function checkTasks() {
    for (const t of TASKS) {
      if (done.has(t.id)) continue;
      let ok;
      if (t.prog) {
        const [c, m] = t.prog();
        ok = c >= m;
      } else {
        ok = t.check();
      }
      if (ok) {
        done.add(t.id);
        toast('✨ ¡Tarea completada! ' + t.text);
        sfx.chime();
        confetti();
        if (done.size === TASKS.length) toast('🎉 ¡Todas las tareas hechas! Sigue jugando tranquilamente 🌿');
      }
    }
    renderTasks();
  }

  function save() {
    try {
      const data = {
        v: 1,
        tiles: [...tiles.values()].map((t) => [t.x, t.y, t.segs, t.sw, t.station ? 1 : 0, t.tunnel ? 1 : 0]),
        decor: [...decor.values()].map((d) => [d.x, d.y, d.type, d.v]),
        trains: trains.map((tr) => ({
          c: tr.color, w: tr.wagons, d: tr.dir, s: tr.speed,
          tr: tr.trail.map((s) => [s.x, s.y, s.a, s.b, Math.round(s.t * 1000) / 1000]),
        })),
        done: [...done], stats, cam, muted,
      };
      localStorage.setItem(SAVE_KEY, JSON.stringify(data));
    } catch (err) {
      console.warn('No se pudo guardar', err);
    }
  }

  function load() {
    let data;
    try {
      data = JSON.parse(localStorage.getItem(SAVE_KEY) || 'null');
    } catch {
      data = null;
    }
    if (!data || data.v !== 1) return false;
    for (const [x, y, segs, sw, st, tu] of data.tiles) {
      tiles.set(key(x, y), { x, y, segs, sw, station: !!st, tunnel: !!tu });
    }
    for (const [x, y, type, v] of data.decor) decor.set(key(x, y), { x, y, type, v });
    trains = data.trains.map((t) => ({
      color: t.c, wagons: t.w, dir: t.d, speed: t.s, acc: 0, stop: 0, smokeT: Math.random(),
      trail: t.tr.map(([x, y, a, b, tt]) => ({ x, y, a, b, t: tt })),
      seen: new Set(), visited: new Set(), lastSt: null,
    }));
    done = new Set(data.done || []);
    stats = Object.assign(freshStats(), data.stats || {});
    if (data.cam && data.cam.dist) Object.assign(cam, data.cam);
    muted = !!data.muted;
    return true;
  }

  function placeDecor(x, y, type, silent) {
    const k = key(x, y);
    if (tiles.has(k)) return false;
    const cur = decor.get(k);
    if (cur && cur.type === type) return false;
    decor.set(k, { x, y, type, v: rand(100000) });
    if (!silent) {
      if (type === 'tree') stats.pTree++;
      if (type === 'house') stats.pHouse++;
      if (type === 'flowers') stats.pFlowers++;
      sfx.pop();
    }
    return true;
  }

  function starterWorld() {
    buildPath([[-3, -2], [3, -2], [3, 1], [-3, 1], [-3, -2]]);
    const trees = [[-5, -4], [-6, 0], [-4, 3], [1, 4], [5, -3], [6, 1], [2, -5], [-1, -5], [4, 4]];
    for (const [x, y] of trees) placeDecor(x, y, 'tree', true);
    placeDecor(-1, -1, 'house', true);
    placeDecor(1, 0, 'flowers', true);
    placeDecor(-2, 0, 'flowers', true);
    placeDecor(5, 3, 'flowers', true);
    makeTrain(0, -2);
    cam.tx = 0.5;
    cam.tz = 0;
    cam.dist = window.innerWidth < 700 ? 17 : 13;
  }

  function centerView() {
    if (!tiles.size) { cam.tx = 0.5; cam.tz = 0.5; return; }
    let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
    for (const t of tiles.values()) {
      x0 = Math.min(x0, t.x); x1 = Math.max(x1, t.x);
      y0 = Math.min(y0, t.y); y1 = Math.max(y1, t.y);
    }
    cam.tx = (x0 + x1 + 1) / 2;
    cam.tz = (y0 + y1 + 1) / 2;
    cam.dist = clamp(Math.max(x1 - x0 + 1, y1 - y0 + 1) * 1.15 + 4, 6, 45);
  }

  function updateCamera() {
    const cp = Math.cos(cam.pitch);
    camera.position.set(cam.tx + Math.sin(cam.yaw) * cp * cam.dist, Math.sin(cam.pitch) * cam.dist, cam.tz + Math.cos(cam.yaw) * cp * cam.dist);
    camera.lookAt(cam.tx, 0, cam.tz);
    camera.updateMatrixWorld();
    groundMesh.position.set(Math.round(cam.tx / 4) * 4, 0, Math.round(cam.tz / 4) * 4);
    sun.position.set(cam.tx + 5, 12, cam.tz + 3);
    sun.target.position.set(cam.tx, 0, cam.tz);
    const e = Math.max(8, cam.dist * 0.9);
    const sc = sun.shadow.camera;
    sc.left = -e;
    sc.right = e;
    sc.top = e;
    sc.bottom = -e;
    sc.near = 1;
    sc.far = 40;
    sc.updateProjectionMatrix();
    scene.fog.near = cam.dist * 1.4;
    scene.fog.far = cam.dist * 3.6;
  }

  const tileObjs = new Map();
  const decorObjs = new Map();
  const trainObjs = new Map();
  const smokePool = [];
  let hover = null;

  function tileSig(t) {
    return t.segs.map((g) => g[0] + '' + g[1]).join('|') + (t.station ? 'S' : '') + (t.tunnel ? 'T' : '') + '@' + (multiSides(t).length ? t.sw : 0);
  }

  function buildTile(t) {
    const g = new THREE.Group();
    g.position.set(t.x, 0, t.y);
    t.segs.forEach((s, i) => {
      const m = Models.trackPiece(s[0], s[1]);
      m.position.y = i * 0.004;
      g.add(m);
    });
    if (t.station || t.tunnel) {
      const o = t.station ? Models.station() : Models.tunnel(hash(t.x, t.y));
      o.position.set(0.5, 0, 0.5);
      if (t.segs[0][0] % 2 === 0) o.rotation.y = Math.PI / 2;
      g.add(o);
    }
    for (const [s, c] of multiSides(t)) {
      const active = c[t.sw % c.length];
      for (const seg of c) {
        const other = seg[0] === s ? seg[1] : seg[0];
        const p = segPoint(s, other, 0.4);
        const m = Models.peg(seg === active);
        m.position.set(p.x, Models.TRACK_H + 0.02, p.y);
        g.add(m);
      }
    }
    return g;
  }

  function buildDecor(d) {
    const r = seeded(d.v);
    const o = d.type === 'tree' ? Models.tree(d.v) : d.type === 'house' ? Models.house(d.v) : Models.flowers(d.v);
    const wrap = new THREE.Group();
    wrap.add(o);
    wrap.position.set(d.x + 0.5 + (r() - 0.5) * 0.15, 0, d.y + 0.5 + (r() - 0.5) * 0.15);
    return wrap;
  }

  function syncMap(src, objs, root, sigFn, build) {
    for (const [k, v] of src) {
      const sig = sigFn(v);
      const cur = objs.get(k);
      if (cur && cur.sig === sig) continue;
      if (cur) root.remove(cur.obj);
      const obj = build(v);
      root.add(obj);
      objs.set(k, { sig, obj });
    }
    for (const [k, c] of objs) {
      if (!src.has(k)) {
        root.remove(c.obj);
        objs.delete(k);
      }
    }
  }

  function syncTrains() {
    for (const tr of trains) {
      let o = trainObjs.get(tr);
      if (!o || o.n !== tr.wagons.length + 1) {
        if (o) trainRoot.remove(o.group);
        const group = new THREE.Group();
        const cars = [Models.car('loco', tr.color, 0), ...tr.wagons.map((w) => Models.car(w.k, w.c, w.v))];
        for (const c of cars) group.add(c);
        trainRoot.add(group);
        o = { group, cars, n: cars.length };
        trainObjs.set(tr, o);
      }
      o.cars.forEach((c, j) => {
        const p = statePos(carState(tr, j));
        c.position.set(p.x / TILE, 0.075, p.y / TILE);
        c.rotation.y = -p.h;
      });
    }
    for (const [tr, o] of trainObjs) {
      if (!trains.includes(tr)) {
        trainRoot.remove(o.group);
        trainObjs.delete(tr);
      }
    }
  }

  function syncParticles() {
    while (smokePool.length < particles.length) {
      const m = Models.smoke();
      fxRoot.add(m);
      smokePool.push(m);
    }
    smokePool.forEach((m, i) => {
      const p = particles[i];
      if (!p) {
        m.visible = false;
        return;
      }
      m.visible = true;
      m.position.set(p.x / TILE, p.h, p.y / TILE);
      m.scale.setScalar(p.r);
      m.material.opacity = clamp(p.a, 0, 1);
      m.material.color.set(p.col || '#ffffff');
    });
  }

  function render(dt) {
    cam.yaw += (cam.yawGoal - cam.yaw) * Math.min(1, dt * 8);
    updateCamera();
    syncMap(tiles, tileObjs, trackRoot, tileSig, buildTile);
    syncMap(decor, decorObjs, decorRoot, (d) => d.type + d.v, buildDecor);
    syncTrains();
    syncParticles();
    if (hover && tool !== 'hand') {
      hoverMesh.visible = true;
      hoverMesh.position.set(hover.x + 0.5, 0.13, hover.y + 0.5);
      hoverMesh.material.color.set(tool === 'erase' ? '#e0533c' : '#ffffff');
    } else {
      hoverMesh.visible = false;
    }
    renderer.render(scene, camera);
  }

  const TOOLS = [
    { id: 'hand', icon: '✋', label: 'Mano', hint: 'Arrastra para moverte · toca un tren para pitar o un desvío para cambiarlo · clic derecho / dos dedos para girar' },
    { id: 'track', icon: '🛤️', label: 'Vías', hint: 'Arrastra para dibujar vías · toca una pieza para girarla' },
    { id: 'train', icon: '🚂', label: 'Tren', hint: 'Toca una vía para poner un tren' },
    { id: 'wagon', icon: '🚃', label: 'Vagón', hint: 'Toca un tren para engancharle un vagón' },
    { id: 'station', icon: '🚉', label: 'Estación', hint: 'Toca una vía recta para poner (o quitar) una estación' },
    { id: 'tunnel', icon: '⛰️', label: 'Túnel', hint: 'Toca una vía recta para poner (o quitar) un túnel' },
    { id: 'tree', icon: '🌳', label: 'Árbol', hint: 'Toca o arrastra sobre la hierba para plantar árboles' },
    { id: 'house', icon: '🏡', label: 'Casa', hint: 'Toca la hierba para construir una casita' },
    { id: 'flowers', icon: '🌷', label: 'Flores', hint: 'Toca o arrastra para plantar flores' },
    { id: 'erase', icon: '🧽', label: 'Borrar', hint: 'Toca o arrastra para borrar vías, trenes y decoración' },
  ];

  const toolbarEl = document.getElementById('toolbar');
  const hintEl = document.getElementById('hint');

  TOOLS.forEach((t, i) => {
    const b = document.createElement('button');
    b.className = 'tool';
    b.dataset.tool = t.id;
    b.title = t.label + ' (' + ((i + 1) % 10) + ')';
    b.innerHTML = `<span class="ic">${t.icon}</span><span>${t.label}</span><span class="key">${(i + 1) % 10}</span>`;
    b.addEventListener('click', () => setTool(t.id));
    toolbarEl.appendChild(b);
  });

  function setTool(id) {
    tool = id;
    for (const b of toolbarEl.children) b.classList.toggle('active', b.dataset.tool === id);
    hintEl.textContent = TOOLS.find((t) => t.id === id).hint;
    canvas.classList.toggle('hand', id === 'hand');
  }

  const raycaster = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const hitV = new THREE.Vector3();

  function groundAt(sx, sy, h) {
    ndc.set((sx / W) * 2 - 1, -(sy / H) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    plane.constant = -(h || 0);
    const r = raycaster.ray.intersectPlane(plane, hitV);
    return r ? { x: r.x, z: r.z } : null;
  }

  const toWorld = (sx, sy, h) => {
    const g = groundAt(sx, sy, h);
    return g ? { x: g.x * TILE, y: g.z * TILE } : null;
  };
  const cellOf = (w) => ({ x: Math.floor(w.x / TILE), y: Math.floor(w.y / TILE) });

  const pointers = new Map();
  let mode = null;
  let panStart = null;
  let pinch = null;
  let lastW = null;
  let trainW = null;
  let paintCell = null;
  let spaceHeld = false;

  function toolDown(w) {
    const c = cellOf(w);
    lastW = w;
    paintCell = c;
    switch (tool) {
      case 'track':
        drag = { cx: c.x, cy: c.y, prov: null, moved: false };
        break;
      case 'train': {
        const t = getT(c.x, c.y);
        if (!t) { toast('Pon el tren sobre una vía 🛤️'); return; }
        const tr = makeTrain(c.x, c.y);
        stats.pTrain++;
        sfx.toot();
        const p = locoChimney(tr);
        puff(p.x, p.y, 6);
        break;
      }
      case 'wagon': {
        const tr = hitTrain(trainW.x, trainW.y);
        if (tr) addWagon(tr);
        else toast('Toca un tren para engancharle un vagón 🚃');
        break;
      }
      case 'station':
      case 'tunnel': {
        const t = getT(c.x, c.y);
        if (!isSingleStraight(t)) { toast('Solo sobre una vía recta ➖'); return; }
        const prop = tool;
        const other = prop === 'station' ? 'tunnel' : 'station';
        t[prop] = !t[prop];
        if (t[prop]) t[other] = false;
        sfx.pop();
        break;
      }
      case 'tree':
      case 'house':
      case 'flowers':
        if (!placeDecor(c.x, c.y, tool) && tiles.has(key(c.x, c.y))) toast('Aquí hay una vía. ¡Mejor en la hierba! 🌱');
        break;
      case 'erase':
        eraseAt(w);
        break;
      default:
        break;
    }
  }

  function toolMove(w) {
    if (tool === 'track' && drag) {
      const dx = w.x - lastW.x;
      const dy = w.y - lastW.y;
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / (TILE * 0.25)));
      for (let i = 1; i <= n; i++) {
        const c = cellOf({ x: lastW.x + (dx * i) / n, y: lastW.y + (dy * i) / n });
        dragTo(c.x, c.y, false);
      }
    } else if (tool === 'tree' || tool === 'flowers' || tool === 'erase') {
      const c = cellOf(w);
      if (!paintCell || c.x !== paintCell.x || c.y !== paintCell.y) {
        paintCell = c;
        if (tool === 'erase') eraseAt(w);
        else placeDecor(c.x, c.y, tool);
      }
    }
    lastW = w;
  }

  function finishDrag() {
    const p = drag.prov;
    if (!p) return;
    const t = tiles.get(p.k);
    if (!t || t.segs.length < 2) return;
    const g = p.seg;
    if (connectsBack(t.x, t.y, g[1])) return;
    const sides = [...new Set(t.segs.filter((o) => o !== g).flat())].filter((s) => s !== g[0]);
    if (!sides.length) return;
    g[1] = sides.find((s) => s !== opp(g[0])) ?? sides[0];
    tidy(t);
  }

  function toolUp() {
    if (tool === 'track' && drag) {
      if (!drag.moved) clickTrack(drag.cx, drag.cy);
      else finishDrag();
      drag = null;
    }
    paintCell = null;
  }

  function eraseAt(w) {
    const tr = hitTrain(trainW.x, trainW.y);
    if (tr) { removeTrain(tr); sfx.puff(); return; }
    const c = cellOf(w);
    const k = key(c.x, c.y);
    if (tiles.has(k) || decor.has(k)) {
      tiles.delete(k);
      decor.delete(k);
      puff((c.x + 0.5) * TILE, (c.y + 0.5) * TILE, 6, '#f3e3c3');
      sfx.puff();
    }
  }

  function handClick(w) {
    const tr = hitTrain(trainW.x, trainW.y);
    if (tr) {
      sfx.toot();
      stats.toot = true;
      const p = locoChimney(tr);
      puff(p.x, p.y, 10);
      return;
    }
    const c = cellOf(w);
    const t = getT(c.x, c.y);
    if (t && multiSides(t).length) toggleSwitch(t);
  }

  canvas.addEventListener('pointerdown', (e) => {
    audio();
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      if (mode === 'tool') toolUp();
      const [a, b] = [...pointers.values()];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, ang: Math.atan2(b.y - a.y, b.x - a.x), dist: cam.dist, yaw: cam.yaw, anchor: groundAt(mid.x, mid.y) };
      mode = 'pinch';
      return;
    }
    if (pointers.size > 2) return;
    if (e.button === 2 || (e.button === 0 && e.altKey)) {
      mode = 'orbit';
      panStart = { x: e.clientX, y: e.clientY, yaw: cam.yaw, pitch: cam.pitch };
      canvas.classList.add('panning');
      return;
    }
    if (e.button === 1 || spaceHeld || tool === 'hand') {
      mode = 'pan';
      panStart = { x: e.clientX, y: e.clientY, moved: 0, click: tool === 'hand' && e.button === 0, anchor: groundAt(e.clientX, e.clientY) };
      canvas.classList.add('panning');
      return;
    }
    const w = toWorld(e.clientX, e.clientY);
    if (!w) return;
    trainW = toWorld(e.clientX, e.clientY, 0.25) || w;
    mode = 'tool';
    toolDown(w);
  });

  canvas.addEventListener('pointermove', (e) => {
    const w = toWorld(e.clientX, e.clientY);
    hover = e.pointerType === 'mouse' && w ? cellOf(w) : null;
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (mode === 'pinch' && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      cam.dist = clamp((pinch.dist * pinch.d) / d, 4, 45);
      cam.yaw = pinch.yaw + (ang - pinch.ang);
      cam.yawGoal = cam.yaw;
      updateCamera();
      const cur = groundAt(mid.x, mid.y);
      if (cur && pinch.anchor) {
        cam.tx += pinch.anchor.x - cur.x;
        cam.tz += pinch.anchor.z - cur.z;
        updateCamera();
      }
    } else if (mode === 'pan') {
      panStart.moved = Math.max(panStart.moved, Math.hypot(e.clientX - panStart.x, e.clientY - panStart.y));
      const cur = groundAt(e.clientX, e.clientY);
      if (cur && panStart.anchor) {
        cam.tx += panStart.anchor.x - cur.x;
        cam.tz += panStart.anchor.z - cur.z;
        updateCamera();
      }
    } else if (mode === 'orbit') {
      cam.yaw = panStart.yaw - (e.clientX - panStart.x) * 0.006;
      cam.yawGoal = cam.yaw;
      cam.pitch = clamp(panStart.pitch + (e.clientY - panStart.y) * 0.004, 0.45, 1.45);
    } else if (mode === 'tool' && w) {
      trainW = toWorld(e.clientX, e.clientY, 0.25) || w;
      toolMove(w);
    }
  });

  function endPointer(e) {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (mode === 'pinch') {
      if (pointers.size === 0) mode = null;
      return;
    }
    if (mode === 'pan') {
      if (panStart.click && panStart.moved < 6) {
        trainW = toWorld(e.clientX, e.clientY, 0.25);
        const w = toWorld(e.clientX, e.clientY);
        if (w && trainW) handClick(w);
      }
      canvas.classList.remove('panning');
    } else if (mode === 'orbit') {
      canvas.classList.remove('panning');
    } else if (mode === 'tool') {
      toolUp();
    }
    mode = null;
    save();
  }

  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('pointerleave', () => { hover = null; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    const before = groundAt(e.clientX, e.clientY);
    cam.dist = clamp(cam.dist * Math.exp(e.deltaY * 0.0012), 4, 45);
    updateCamera();
    const after = groundAt(e.clientX, e.clientY);
    if (before && after) {
      cam.tx += before.x - after.x;
      cam.tz += before.z - after.z;
    }
  }, { passive: false });

  function rotateView(dir) {
    cam.yawGoal += (dir * Math.PI) / 4;
  }

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') { spaceHeld = true; e.preventDefault(); }
    const n = parseInt(e.key, 10);
    if (!Number.isNaN(n)) {
      const t = TOOLS[(n + 9) % 10];
      if (t) setTool(t.id);
    }
    if (e.key === 'p' || e.key === 'P') togglePause();
    if (e.key === 'q' || e.key === 'Q') rotateView(-1);
    if (e.key === 'e' || e.key === 'E') rotateView(1);
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') spaceHeld = false; });

  document.getElementById('btnRotL').addEventListener('click', () => rotateView(-1));
  document.getElementById('btnRotR').addEventListener('click', () => rotateView(1));

  const btnPause = document.getElementById('btnPause');
  const btnSound = document.getElementById('btnSound');

  function togglePause() {
    paused = !paused;
    btnPause.textContent = paused ? '▶️' : '⏸️';
    btnPause.title = paused ? 'Seguir' : 'Pausar trenes';
  }

  function refreshSoundBtn() {
    btnSound.textContent = muted ? '🔈' : '🔊';
    btnSound.classList.toggle('off', muted);
  }

  btnPause.addEventListener('click', togglePause);
  btnSound.addEventListener('click', () => {
    muted = !muted;
    refreshSoundBtn();
    if (!muted) sfx.pop();
    save();
  });
  document.getElementById('btnCenter').addEventListener('click', centerView);
  document.getElementById('btnReset').addEventListener('click', () => {
    if (!window.confirm('¿Empezar un mundo nuevo? Se borrará todo lo que has construido.')) return;
    localStorage.removeItem(SAVE_KEY);
    window.location.reload();
  });

  const tasksEl = document.getElementById('tasks');
  document.getElementById('tasksHead').addEventListener('click', () => tasksEl.classList.toggle('collapsed'));
  if (window.innerWidth < 760) tasksEl.classList.add('collapsed');

  window.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  window.addEventListener('beforeunload', save);

  if (!load()) {
    starterWorld();
    setTimeout(() => toast('¡Hola! 👋 Dibuja vías, pon trenes y relájate 🌿'), 600);
  }
  refreshSoundBtn();
  setTool('track');
  renderTasks();

  let last = performance.now();
  let taskT = 0;
  let saveT = 0;

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!paused) for (const tr of trains) updateTrain(tr, dt);
    for (const tr of [...trains]) {
      if (!trainValid(tr)) {
        removeTrain(tr);
        sfx.puff();
        toast('¡Uy! Un tren se ha salido de la vía 💨');
      }
    }
    for (const p of particles) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.h += (p.vh || 0) * dt;
      p.vx *= 0.97;
      p.vy *= 0.97;
      p.r += p.gr * dt;
      p.a -= p.da * dt;
    }
    particles = particles.filter((p) => p.a > 0);
    taskT += dt;
    if (taskT > 0.5) { taskT = 0; checkTasks(); }
    saveT += dt;
    if (saveT > 4) { saveT = 0; save(); }
    render(dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
