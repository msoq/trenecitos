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
  const ctx = canvas.getContext('2d');
  let W = 0;
  let H = 0;
  let DPR = 1;

  function resize() {
    DPR = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth;
    H = window.innerHeight;
    canvas.width = Math.round(W * DPR);
    canvas.height = Math.round(H * DPR);
    canvas.style.width = W + 'px';
    canvas.style.height = H + 'px';
  }
  window.addEventListener('resize', resize);
  resize();

  const tiles = new Map();
  const decor = new Map();
  let trains = [];
  let particles = [];
  const cam = { x: 0, y: 0, z: 1 };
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
      particles.push({ x: p.x, y: p.y, vx: (Math.random() - 0.5) * 6, vy: -8 - Math.random() * 6, r: 4, gr: 9, a: 0.55, da: 0.45 });
    }
  }

  function carState(tr, j) {
    return tr.trail[Math.min(j * SPACING, tr.trail.length - 1)];
  }

  function locoChimney(tr) {
    const p = statePos(tr.trail[0]);
    return { x: p.x + Math.cos(p.h) * 8, y: p.y + Math.sin(p.h) * 8 };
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
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 5 + Math.random() * 5, gr: 12, a: 0.7, da: 0.9, col });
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
    if (data.cam) Object.assign(cam, data.cam);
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
    cam.x = 0.5 * TILE;
    cam.y = 0;
    cam.z = window.innerWidth < 700 ? 0.75 : 1;
  }

  function centerView() {
    if (!tiles.size) { cam.x = 0; cam.y = 0; return; }
    let x0 = Infinity; let x1 = -Infinity; let y0 = Infinity; let y1 = -Infinity;
    for (const t of tiles.values()) {
      x0 = Math.min(x0, t.x); x1 = Math.max(x1, t.x);
      y0 = Math.min(y0, t.y); y1 = Math.max(y1, t.y);
    }
    cam.x = ((x0 + x1 + 1) / 2) * TILE;
    cam.y = ((y0 + y1 + 1) / 2) * TILE;
    const z = Math.min(W / ((x1 - x0 + 4) * TILE), H / ((y1 - y0 + 5) * TILE));
    cam.z = clamp(z, 0.35, 1.4);
  }

  function segPath(x, y, a, b, off) {
    const ox = x * TILE;
    const oy = y * TILE;
    if (isStraight(a, b)) {
      const p = SP[a];
      const q = SP[b];
      const nx = -(q[1] - p[1]) * off;
      const ny = (q[0] - p[0]) * off;
      ctx.moveTo(ox + (p[0] + nx) * TILE, oy + (p[1] + ny) * TILE);
      ctx.lineTo(ox + (q[0] + nx) * TILE, oy + (q[1] + ny) * TILE);
      return;
    }
    const c = CURVES[a * 4 + b];
    const r = (0.5 + off) * TILE;
    const cx = ox + c.cx * TILE;
    const cy = oy + c.cy * TILE;
    ctx.moveTo(cx + Math.cos(c.aa) * r, cy + Math.sin(c.aa) * r);
    ctx.arc(cx, cy, r, c.aa, c.ab, c.d < 0);
  }

  function strokeSegs(list, offs, width, color) {
    ctx.beginPath();
    for (const t of list) {
      for (const g of t.segs) for (const o of offs) segPath(t.x, t.y, g[0], g[1], o);
    }
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke();
  }

  function drawGround(x0, x1, y0, y1) {
    if ((x1 - x0) * (y1 - y0) > 9000) return;
    ctx.beginPath();
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) ctx.rect(x * TILE - 1.5, y * TILE - 1.5, 3, 3);
    }
    ctx.fillStyle = 'rgba(80, 120, 60, 0.13)';
    ctx.fill();
    ctx.beginPath();
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const h = hash(x, y);
        if (h % 4 !== 0) continue;
        const px = (x + ((h >>> 4) & 15) / 16) * TILE;
        const py = (y + ((h >>> 9) & 15) / 16) * TILE;
        ctx.moveTo(px - 3, py); ctx.lineTo(px - 1.5, py - 6);
        ctx.moveTo(px, py); ctx.lineTo(px + 0.5, py - 7.5);
        ctx.moveTo(px + 3, py); ctx.lineTo(px + 4, py - 5);
      }
    }
    ctx.strokeStyle = 'rgba(95, 145, 70, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.lineCap = 'butt';
  }

  function drawSeams(list) {
    ctx.beginPath();
    for (const t of list) {
      const sides = new Set(t.segs.flat());
      for (const s of sides) {
        const [sx, sy] = SP[s];
        const px = (t.x + sx) * TILE;
        const py = (t.y + sy) * TILE;
        const inward = 1.2;
        if (s === 0 || s === 2) {
          const yy = py + (s === 0 ? inward : -inward);
          ctx.moveTo(px - 0.28 * TILE, yy); ctx.lineTo(px + 0.28 * TILE, yy);
        } else {
          const xx = px + (s === 3 ? inward : -inward);
          ctx.moveTo(xx, py - 0.28 * TILE); ctx.lineTo(xx, py + 0.28 * TILE);
        }
      }
    }
    ctx.strokeStyle = 'rgba(140, 95, 50, 0.35)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }

  function withTileFrame(t, fn) {
    const g = t.segs[0];
    ctx.save();
    ctx.translate((t.x + 0.5) * TILE, (t.y + 0.5) * TILE);
    if (g[0] === 0 || g[0] === 2) ctx.rotate(Math.PI / 2);
    fn();
    ctx.restore();
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function fillRR(x, y, w, h, r, color) {
    roundRect(x, y, w, h, r);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function circle(x, y, r, color) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  }

  function drawStation(t) {
    withTileFrame(t, () => {
      const T = TILE;
      fillRR(-0.44 * T + 2, -0.52 * T + 3, 0.88 * T, 0.22 * T, 4, 'rgba(40,60,30,.2)');
      fillRR(-0.44 * T, -0.52 * T, 0.88 * T, 0.22 * T, 4, '#e2c8a0');
      ctx.strokeStyle = '#c4a272';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      fillRR(-0.26 * T, -0.6 * T, 0.52 * T, 0.2 * T, 3, '#c8553d');
      ctx.beginPath();
      for (let i = 1; i < 5; i++) {
        const x = -0.26 * T + (0.52 * T * i) / 5;
        ctx.moveTo(x, -0.6 * T); ctx.lineTo(x, -0.4 * T);
      }
      ctx.strokeStyle = 'rgba(255,255,255,.45)';
      ctx.lineWidth = 2;
      ctx.stroke();
      circle(0.36 * T, -0.41 * T, 3, '#f3d36b');
    });
  }

  function drawTunnel(t) {
    withTileFrame(t, () => {
      const T = TILE;
      ctx.beginPath();
      ctx.ellipse(3, 5, 0.38 * T, 0.6 * T, 0, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(40,60,30,.22)';
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(0, 0, 0.38 * T, 0.6 * T, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#7fb662';
      ctx.fill();
      ctx.strokeStyle = '#5f9a48';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(-6, -10, 0.22 * T, 0.34 * T, -0.3, 0, Math.PI * 2);
      ctx.fillStyle = '#95c977';
      ctx.fill();
      fillRR(-0.4 * T, -0.2 * T, 0.07 * T, 0.4 * T, 3, '#4a3a2a');
      fillRR(0.33 * T, -0.2 * T, 0.07 * T, 0.4 * T, 3, '#4a3a2a');
      const rnd = seeded(hash(t.x, t.y));
      for (let i = 0; i < 4; i++) {
        circle((rnd() - 0.5) * 0.4 * T, (rnd() - 0.5) * 0.8 * T, 2.2, pick(['#fff', '#f7d34c', '#f39ac2']));
      }
    });
  }

  function drawSwitchMarks(list) {
    for (const t of list) {
      if (t.segs.length < 2) continue;
      for (const [s, c] of multiSides(t)) {
        const active = c[t.sw % c.length];
        for (const g of c) {
          const other = g[0] === s ? g[1] : g[0];
          const p = segPoint(s, other, 0.42);
          const on = g === active;
          circle((t.x + p.x) * TILE, (t.y + p.y) * TILE, on ? 4.5 : 3, on ? '#e4572e' : 'rgba(120,90,60,.35)');
        }
      }
    }
  }

  function drawTree(cx, cy, v) {
    const r = TILE * (0.28 + (v % 3) * 0.03);
    const pal = [['#5f9e4a', '#7dbb5f', '#4d8a3c'], ['#4f8f45', '#6fae55', '#3f7a37'], ['#6aa84f', '#8cc46c', '#578f40']][v % 3];
    ctx.beginPath();
    ctx.ellipse(cx + 6, cy + 8, r * 1.05, r * 0.9, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(40,60,30,.22)';
    ctx.fill();
    circle(cx, cy, r, pal[2]);
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2 + v;
      circle(cx + Math.cos(a) * r * 0.45, cy + Math.sin(a) * r * 0.45, r * 0.55, pal[0]);
    }
    circle(cx - r * 0.22, cy - r * 0.28, r * 0.42, pal[1]);
    circle(cx - r * 0.32, cy - r * 0.38, r * 0.14, 'rgba(255,255,255,.25)');
  }

  function drawHouse(cx, cy, v) {
    const s = TILE * 0.62;
    const roofs = [['#d9583b', '#b8452c'], ['#4f7cac', '#3e6690'], ['#e0a33a', '#c4862a'], ['#8e6bb8', '#74559c'], ['#4f9d69', '#3d8155']];
    const [ra, rb] = roofs[v % roofs.length];
    fillRR(cx - s / 2 + 6, cy - s * 0.42 + 7, s, s * 0.84, 4, 'rgba(40,60,30,.22)');
    fillRR(cx - s / 2 - 2, cy - s * 0.42 - 2, s + 4, s * 0.84 + 4, 5, '#f4e6c8');
    ctx.fillStyle = ra;
    ctx.fillRect(cx - s / 2, cy - s * 0.42, s, s * 0.42);
    ctx.fillStyle = rb;
    ctx.fillRect(cx - s / 2, cy, s, s * 0.42);
    ctx.beginPath();
    for (let i = 1; i < 4; i++) {
      const yy = cy - s * 0.42 + (s * 0.84 * i) / 4;
      ctx.moveTo(cx - s / 2, yy); ctx.lineTo(cx + s / 2, yy);
    }
    ctx.strokeStyle = 'rgba(0,0,0,.08)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = 'rgba(255,255,255,.4)';
    ctx.fillRect(cx - s / 2, cy - 1, s, 2);
    ctx.fillStyle = '#9b5b3e';
    ctx.fillRect(cx + s * 0.18, cy - s * 0.32, 7, 9);
    ctx.fillStyle = '#5e3a29';
    ctx.fillRect(cx + s * 0.18 + 1.5, cy - s * 0.32 + 1.5, 4, 3);
  }

  function drawFlowers(cx, cy, v) {
    const rnd = seeded(v + 7);
    const cols = ['#f39ac2', '#f7d34c', '#ffffff', '#c59cf0', '#f07a5a'];
    for (let i = 0; i < 7; i++) {
      const x = cx + (rnd() - 0.5) * TILE * 0.7;
      const y = cy + (rnd() - 0.5) * TILE * 0.7;
      ctx.beginPath();
      ctx.ellipse(x + 3, y + 3, 3.5, 2, rnd() * 3, 0, Math.PI * 2);
      ctx.fillStyle = '#6aa84f';
      ctx.fill();
      const col = cols[Math.floor(rnd() * cols.length)];
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        circle(x + Math.cos(a) * 2.6, y + Math.sin(a) * 2.6, 2.2, col);
      }
      circle(x, y, 1.6, '#f2b632');
    }
  }

  function drawCar(p, kind, color, w) {
    const L = 36;
    const Wd = 22;
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.h);
    fillRR(-L / 2 + 3, -Wd / 2 + 4, L, Wd, 6, 'rgba(30,40,20,.22)');
    ctx.fillStyle = '#3b3029';
    for (const x of [-L * 0.3, L * 0.3]) {
      ctx.fillRect(x - 4, -Wd / 2 - 3, 8, 4);
      ctx.fillRect(x - 4, Wd / 2 - 1, 8, 4);
    }
    if (kind === 'loco') {
      fillRR(-L / 2, -Wd / 2, L, Wd, 6, color);
      fillRR(-L / 2 + 14, -Wd / 2 + 5, L - 19, Wd - 10, 4, shade(color, 0.25));
      fillRR(-L / 2, -Wd / 2, 14, Wd, 5, shade(color, -0.25));
      fillRR(-L / 2 + 2, -Wd / 2 + 2, 10, Wd - 4, 3, shade(color, -0.1));
      circle(1, 0, 3.5, '#e7c35a');
      circle(8, 0, 4.6, '#2d2a28');
      circle(8, 0, 2.4, '#5a5450');
      fillRR(L / 2 - 2, -Wd / 2 + 3, 4, Wd - 6, 2, '#2d2a28');
    } else if (kind === 'logs') {
      fillRR(-L / 2, -Wd / 2, L, Wd, 5, '#c99a64');
      for (const y of [-7.5, -2, 3.5]) {
        fillRR(-L / 2 + 3, y, L - 6, 5, 2.5, '#8b5a33');
        ctx.fillStyle = 'rgba(255,255,255,.15)';
        ctx.fillRect(-L / 2 + 5, y + 1, L - 10, 1.2);
        circle(L / 2 - 4, y + 2.5, 1.6, '#e1b98a');
      }
    } else if (kind === 'pass') {
      fillRR(-L / 2, -Wd / 2, L, Wd, 6, color);
      fillRR(-L / 2 + 3, -Wd / 2 + 4, L - 6, Wd - 8, 4, shade(color, 0.3));
      ctx.fillStyle = '#bfe3f2';
      for (let i = 0; i < 4; i++) {
        const x = -L / 2 + 5 + i * 7.5;
        ctx.fillRect(x, -Wd / 2 + 1, 5, 2.5);
        ctx.fillRect(x, Wd / 2 - 3.5, 5, 2.5);
      }
    } else if (kind === 'cargo') {
      fillRR(-L / 2, -Wd / 2, L, Wd, 5, '#d9b98a');
      const rnd = seeded(w.v + 3);
      const cols = ['#e4572e', '#f3c13a', '#4a90c2', '#7cb85f', '#9b72cf'];
      for (const x of [-11, 0, 11]) {
        const c = cols[Math.floor(rnd() * cols.length)];
        fillRR(x - 4.5, -4.5, 9, 9, 2, c);
        ctx.fillStyle = 'rgba(255,255,255,.3)';
        ctx.fillRect(x - 3.5, -3.5, 7, 2);
      }
    } else {
      fillRR(-L / 2, -Wd / 2, L, Wd, 5, color);
      fillRR(-L / 2 + 3, -Wd / 2 + 3, L - 6, Wd - 6, 3, shade(color, -0.15));
      ctx.strokeStyle = 'rgba(255,255,255,.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(-L / 2 + 3, 0); ctx.lineTo(L / 2 - 3, 0);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawTrain(tr) {
    const n = tr.wagons.length + 1;
    const ps = [];
    for (let j = 0; j < n; j++) ps.push(statePos(carState(tr, j)));
    ctx.beginPath();
    for (let j = 0; j < n - 1; j++) {
      ctx.moveTo(ps[j].x, ps[j].y);
      ctx.lineTo(ps[j + 1].x, ps[j + 1].y);
    }
    ctx.strokeStyle = '#5b4330';
    ctx.lineWidth = 3;
    ctx.stroke();
    for (let j = n - 1; j >= 1; j--) drawCar(ps[j], tr.wagons[j - 1].k, tr.wagons[j - 1].c, tr.wagons[j - 1]);
    drawCar(ps[0], 'loco', tr.color, null);
  }

  const clouds = Array.from({ length: 4 }, (_, i) => ({ x: Math.random() * 2000, y: i * 380 + Math.random() * 200, r: 160 + Math.random() * 140 }));

  let hover = null;

  function render(dt) {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = '#cfe3b0';
    ctx.fillRect(0, 0, W, H);
    const z = cam.z;
    ctx.setTransform(DPR * z, 0, 0, DPR * z, DPR * (W / 2 - cam.x * z), DPR * (H / 2 - cam.y * z));
    const x0 = Math.floor((cam.x - W / 2 / z) / TILE) - 1;
    const x1 = Math.ceil((cam.x + W / 2 / z) / TILE) + 1;
    const y0 = Math.floor((cam.y - H / 2 / z) / TILE) - 1;
    const y1 = Math.ceil((cam.y + H / 2 / z) / TILE) + 1;
    drawGround(x0, x1, y0, y1);

    const vis = [];
    for (const t of tiles.values()) if (t.x >= x0 && t.x <= x1 && t.y >= y0 && t.y <= y1) vis.push(t);

    ctx.save();
    ctx.translate(3, 5);
    strokeSegs(vis, [0], 0.66 * TILE, 'rgba(50,75,35,.18)');
    ctx.restore();
    strokeSegs(vis, [0], 0.64 * TILE, '#c39457');
    strokeSegs(vis, [0], 0.57 * TILE, '#ebcd98');
    strokeSegs(vis, [-0.07, 0.07], 0.012 * TILE, 'rgba(170,120,65,.18)');
    drawSeams(vis);
    strokeSegs(vis, [-0.15, 0.15], 0.07 * TILE, '#bb8c55');
    strokeSegs(vis, [-0.15, 0.15], 0.03 * TILE, '#a77845');
    for (const t of vis) if (t.station) drawStation(t);
    drawSwitchMarks(vis);

    const ds = [];
    for (const d of decor.values()) if (d.x >= x0 && d.x <= x1 && d.y >= y0 && d.y <= y1) ds.push(d);
    ds.sort((a, b) => a.y - b.y || a.x - b.x);
    for (const d of ds) {
      const rnd = seeded(d.v);
      const cx = (d.x + 0.5) * TILE + (rnd() - 0.5) * 10;
      const cy = (d.y + 0.5) * TILE + (rnd() - 0.5) * 10;
      if (d.type === 'tree') drawTree(cx, cy, d.v);
      else if (d.type === 'house') drawHouse(cx, cy, d.v);
      else drawFlowers(cx, cy, d.v);
    }

    for (const tr of trains) drawTrain(tr);
    for (const t of vis) if (t.tunnel) drawTunnel(t);

    for (const p of particles) {
      ctx.globalAlpha = clamp(p.a, 0, 1);
      circle(p.x, p.y, p.r, p.col || '#ffffff');
    }
    ctx.globalAlpha = 1;

    if (hover && tool !== 'hand') {
      ctx.strokeStyle = tool === 'erase' ? 'rgba(200,70,50,.7)' : 'rgba(255,255,255,.85)';
      ctx.lineWidth = 2.5 / z;
      roundRect(hover.x * TILE + 3, hover.y * TILE + 3, TILE - 6, TILE - 6, 10);
      ctx.stroke();
    }

    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    for (const c of clouds) {
      c.x += dt * 9;
      if (c.x - c.r > W + 200) c.x = -c.r - 200;
      const g = ctx.createRadialGradient(c.x, c.y % (H + 300), 0, c.x, c.y % (H + 300), c.r);
      g.addColorStop(0, 'rgba(40,60,90,.07)');
      g.addColorStop(1, 'rgba(40,60,90,0)');
      ctx.fillStyle = g;
      ctx.fillRect(c.x - c.r, (c.y % (H + 300)) - c.r, c.r * 2, c.r * 2);
    }
    const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.35, W / 2, H / 2, Math.max(W, H) * 0.75);
    vg.addColorStop(0, 'rgba(90,60,30,0)');
    vg.addColorStop(1, 'rgba(90,60,30,.16)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
  }

  const TOOLS = [
    { id: 'hand', icon: '✋', label: 'Mano', hint: 'Arrastra para moverte · toca un tren para pitar · toca un desvío para cambiarlo' },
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

  const toWorld = (sx, sy) => ({ x: (sx - W / 2) / cam.z + cam.x, y: (sy - H / 2) / cam.z + cam.y });
  const cellOf = (w) => ({ x: Math.floor(w.x / TILE), y: Math.floor(w.y / TILE) });

  const pointers = new Map();
  let mode = null;
  let panStart = null;
  let pinch = null;
  let lastW = null;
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
        const tr = hitTrain(w.x, w.y);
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
    const tr = hitTrain(w.x, w.y);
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
    const tr = hitTrain(w.x, w.y);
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
      pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, z: cam.z, world: toWorld(mid.x, mid.y) };
      mode = 'pinch';
      return;
    }
    if (pointers.size > 2) return;
    if (e.button === 1 || e.button === 2 || spaceHeld || tool === 'hand') {
      mode = 'pan';
      panStart = { x: e.clientX, y: e.clientY, cx: cam.x, cy: cam.y, moved: 0, click: tool === 'hand' && e.button === 0 };
      canvas.classList.add('panning');
      return;
    }
    mode = 'tool';
    toolDown(toWorld(e.clientX, e.clientY));
  });

  canvas.addEventListener('pointermove', (e) => {
    const w = toWorld(e.clientX, e.clientY);
    hover = e.pointerType === 'mouse' ? cellOf(w) : null;
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (mode === 'pinch' && pointers.size >= 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y) || 1;
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      cam.z = clamp((pinch.z * d) / pinch.d, 0.35, 2.6);
      cam.x = pinch.world.x - (mid.x - W / 2) / cam.z;
      cam.y = pinch.world.y - (mid.y - H / 2) / cam.z;
    } else if (mode === 'pan') {
      const dx = e.clientX - panStart.x;
      const dy = e.clientY - panStart.y;
      panStart.moved = Math.max(panStart.moved, Math.hypot(dx, dy));
      cam.x = panStart.cx - dx / cam.z;
      cam.y = panStart.cy - dy / cam.z;
    } else if (mode === 'tool') {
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
      if (panStart.click && panStart.moved < 6) handClick(toWorld(e.clientX, e.clientY));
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
    const before = toWorld(e.clientX, e.clientY);
    cam.z = clamp(cam.z * Math.exp(-e.deltaY * 0.0015), 0.35, 2.6);
    const after = toWorld(e.clientX, e.clientY);
    cam.x += before.x - after.x;
    cam.y += before.y - after.y;
  }, { passive: false });

  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') { spaceHeld = true; e.preventDefault(); }
    const n = parseInt(e.key, 10);
    if (!Number.isNaN(n)) {
      const t = TOOLS[(n + 9) % 10];
      if (t) setTool(t.id);
    }
    if (e.key === 'p' || e.key === 'P') togglePause();
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') spaceHeld = false; });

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
