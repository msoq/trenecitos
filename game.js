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
  const MAX_LV = 6;
  const LH = Models.LH;
  const SAVE_KEY = 'trenecitos-v2';
  const COLORS = ['#d9534f', '#4a7fc1', '#4f9d69', '#f0b93a', '#9b72cf', '#ef8a3c', '#3fa7a3'];
  const WAGON_TYPES = ['box', 'logs', 'pass', 'cargo'];
  const PIECES = [[3, 1], [0, 2], [0, 1], [1, 2], [2, 3], [3, 0]];

  const opp = (s) => (s + 2) % 4;
  const isStraight = (a, b) => opp(a) === b;
  const segLen = (a, b) => (isStraight(a, b) ? 1 : Math.PI / 4);
  const key = (x, y) => x + ',' + y;
  const tkey = (x, y, l) => x + ',' + y + ',' + l;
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

  function hash(x, y) {
    let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return (h ^ (h >>> 16)) >>> 0;
  }

  const seeded = Models.seeded;

  const canvas = document.getElementById('c');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputEncoding = THREE.sRGBEncoding;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#f7ae6b');
  scene.fog = new THREE.Fog('#f7ae6b', 20, 60);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 400);
  scene.add(new THREE.HemisphereLight('#fff1de', '#e8935a', 0.8));
  const sun = new THREE.DirectionalLight('#ffe4c4', 0.8);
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
  const ghostRoot = new THREE.Group();
  scene.add(trackRoot, decorRoot, trainRoot, fxRoot, ghostRoot);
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
  let paused = false;
  let muted = false;
  let tool = 'track';

  function freshStats() {
    return {
      dist: 0, bigLoop: false, switchPass: false, stationStop: false, tunnel: false,
      toot: false, swToggle: false, twoStations: false, climb: false, under: false, triple: false,
      pTrack: 0, pTrain: 0, pTree: 0, pHouse: 0, pFlowers: 0,
    };
  }

  const getTile = (x, y, l) => tiles.get(tkey(x, y, l));
  const hasSide = (t, s) => t.segs.some((g) => g[0] === s || g[1] === s);
  const sameSeg = (g, a, b) => (g[0] === a && g[1] === b) || (g[0] === b && g[1] === a);
  const isSingleStraight = (t) => !!t && t.segs.length === 1 && isStraight(t.segs[0][0], t.segs[0][1]);
  const topLv = (t) => t.lv + (t.ramp ? 1 : 0);

  function tilesAt(x, y) {
    const out = [];
    for (let l = 0; l <= MAX_LV; l++) {
      const t = getTile(x, y, l);
      if (t) out.push(t);
    }
    return out;
  }

  function sideH(t, s) {
    if (!t.ramp) return t.lv;
    return s === t.segs[0][1] ? t.lv + 1 : t.lv;
  }

  function endAt(x, y, s, h) {
    for (const t of tilesAt(x, y)) {
      if (t.bumper === s) continue;
      if (hasSide(t, s) && sideH(t, s) === h) return t;
    }
    return null;
  }

  function connectsBack(x, y, s, h) {
    return !!endAt(x + DX[s], y + DY[s], opp(s), h);
  }

  function clashes(t, lo, hi) {
    return lo <= topLv(t) + 1 && t.lv <= hi + 1;
  }

  function cellBlocked(x, y, lo, hi, ignoreSameLv) {
    for (const t of tilesAt(x, y)) {
      if (ignoreSameLv && t.lv === lo) continue;
      if (clashes(t, lo, hi)) return true;
    }
    return false;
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
      t.ramp = false;
      t.bumper = null;
    }
  }

  function newTile(x, y, lv, segs, extra) {
    decor.delete(key(x, y));
    const t = Object.assign({ x, y, lv, segs, sw: 0, station: false, tunnel: false, ramp: false, bumper: null, j: 0 }, extra || {});
    tiles.set(tkey(x, y, lv), t);
    return t;
  }

  function removeTile(t) {
    tiles.delete(tkey(t.x, t.y, t.lv));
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

  function dragTile(x, y) {
    return getTile(x, y, drag.lv);
  }

  function leaveTile(px, py, d) {
    const t = dragTile(px, py);
    const k = tkey(px, py, drag.lv);
    if (t && (t.ramp || t.bumper !== null)) { drag.prov = null; return; }
    if (drag.prov && drag.prov.k === k && t) {
      const g = drag.prov.seg;
      if (g[0] !== d) g[1] = d;
      tidy(t);
      drag.prov = null;
      return;
    }
    drag.prov = null;
    if (!t) {
      newTile(px, py, drag.lv, [[opp(d), d]]);
      return;
    }
    if (hasSide(t, d)) return;
    if (t.segs.length === 1) {
      const g = t.segs[0];
      for (let i = 0; i < 2; i++) {
        if (!connectsBack(px, py, g[i], drag.lv) && g[1 - i] !== d) {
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
    const k = tkey(x, y, drag.lv);
    const t = dragTile(x, y);
    if (!t) {
      const nt = newTile(x, y, drag.lv, [[e, d]]);
      drag.prov = { k, seg: nt.segs[0] };
      return;
    }
    if (t.ramp || t.bumper !== null || hasSide(t, e)) {
      drag.prov = null;
      return;
    }
    if (t.segs.length === 1) {
      const g = t.segs[0];
      for (let i = 0; i < 2; i++) {
        if (!connectsBack(x, y, g[i], drag.lv) && g[1 - i] !== e) {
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
    while (!drag.blocked && (drag.cx !== cx || drag.cy !== cy) && guard++ < 200) {
      let d;
      if (drag.cx !== cx) d = cx > drag.cx ? 1 : 3;
      else d = cy > drag.cy ? 2 : 0;
      const nx = drag.cx + DX[d];
      const ny = drag.cy + DY[d];
      if (cellBlocked(nx, ny, drag.lv, drag.lv, true)) {
        drag.blocked = true;
        return;
      }
      leaveTile(drag.cx, drag.cy, d);
      drag.cx = nx;
      drag.cy = ny;
      enterTile(drag.cx, drag.cy, d);
      drag.moved = true;
      if (!silent) {
        stats.pTrack++;
        sfx.clack();
      }
    }
  }

  function buildPath(cells) {
    drag = { cx: cells[0][0], cy: cells[0][1], lv: 0, prov: null, moved: false, blocked: false };
    for (let i = 1; i < cells.length; i++) dragTo(cells[i][0], cells[i][1], true);
    drag = null;
  }

  function finishDrag() {
    const p = drag.prov;
    if (!p) return;
    const t = tiles.get(p.k);
    if (!t || t.segs.length < 2) return;
    const g = p.seg;
    if (connectsBack(t.x, t.y, g[1], t.lv)) return;
    const sides = [...new Set(t.segs.filter((o) => o !== g).flat())].filter((s) => s !== g[0]);
    if (!sides.length) return;
    g[1] = sides.find((s) => s !== opp(g[0])) ?? sides[0];
    tidy(t);
  }

  function clickTrack(cx, cy, lv) {
    const t = getTile(cx, cy, lv);
    if (!t) {
      if (cellBlocked(cx, cy, lv, lv, true)) return;
      newTile(cx, cy, lv, [[3, 1]]);
      stats.pTrack++;
      sfx.clack();
      return;
    }
    if (t.ramp) return;
    if (t.segs.length === 1) {
      const g = t.segs[0];
      const i = PIECES.findIndex((p) => sameSeg(g, p[0], p[1]));
      const n = PIECES[(i + 1) % PIECES.length];
      t.segs = [[n[0], n[1]]];
      t.bumper = null;
      t.j = 0;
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

  const PIECE_DEFS = [
    { id: 'draw', name: 'Dibujar', draw: true },
    { id: 's1', name: 'Recta corta', cells: [[0, 0, [[2, 0]]]] },
    { id: 's2', name: 'Recta media', cells: [[0, 0, [[2, 0]]], [0, -1, [[2, 0]]]] },
    { id: 's3', name: 'Recta larga', cells: [[0, 0, [[2, 0]]], [0, -1, [[2, 0]]], [0, -2, [[2, 0]]]] },
    { id: 'curve', name: 'Curva', cells: [[0, 0, [[2, 1]]]] },
    { id: 'up', name: 'Rampa sube', cells: [[0, 0, [[2, 0]], { ramp: true }]] },
    { id: 'down', name: 'Rampa baja', cells: [[0, 0, [[0, 2]], { ramp: true }]] },
    { id: 'swL', name: 'Desvío izq.', cells: [[0, 0, [[2, 0], [2, 3]]]] },
    { id: 'swR', name: 'Desvío dcha.', cells: [[0, 0, [[2, 0], [2, 1]]]] },
    { id: 'swY', name: 'Desvío Y', cells: [[0, 0, [[2, 3], [2, 1]]]] },
    { id: 'sw3', name: 'Triple', cells: [[0, 0, [[2, 0], [2, 3], [2, 1]]]] },
    { id: 'cross', name: 'Cruce', cells: [[0, 0, [[2, 0], [3, 1]]]] },
    { id: 'stop', name: 'Tope', cells: [[0, 0, [[2, 0]], { bumper: 0 }]] },
  ];

  let piece = PIECE_DEFS[1];
  let pieceRot = 0;
  let manualLv = 0;
  let rotTouched = false;
  let ghostSig = '';
  let ghostCell = null;
  let touchCell = null;
  let currentPlan = null;

  function rotOff(dx, dy, r) {
    let x = dx;
    let y = dy;
    for (let i = 0; i < r; i++) {
      const nx = -y;
      y = x;
      x = nx;
    }
    return [x, y];
  }

  function planPiece(def, cx, cy, rot) {
    const cells = def.cells.map(([dx, dy, segs, extra]) => {
      const [ox, oy] = rotOff(dx, dy, rot);
      const e = extra || {};
      return {
        x: cx + ox,
        y: cy + oy,
        segs: segs.map((g) => [(g[0] + rot) % 4, (g[1] + rot) % 4]),
        ramp: !!e.ramp,
        bumper: e.bumper === undefined ? null : (e.bumper + rot) % 4,
        j: 0,
      };
    });
    const inPiece = (x, y) => cells.some((c) => c.x === x && c.y === y);
    const ends = [];
    for (const c of cells) {
      const sides = [...new Set(c.segs.flat())];
      for (const s of sides) {
        const nx = c.x + DX[s];
        const ny = c.y + DY[s];
        if (inPiece(nx, ny)) {
          c.j |= 1 << s;
          continue;
        }
        if (c.bumper === s) continue;
        const off = c.ramp && s === c.segs[0][1] ? 1 : 0;
        ends.push({ nx, ny, s, off, entry: c === cells[0] && s === (2 + rot) % 4 });
      }
    }
    ends.sort((a, b) => b.entry - a.entry);
    let lv = null;
    let entrySnap = false;
    for (const e of ends) {
      for (const t of tilesAt(e.nx, e.ny)) {
        const back = opp(e.s);
        if (t.bumper === back || !hasSide(t, back)) continue;
        const cand = sideH(t, back) - e.off;
        if (cand >= 0 && cand < MAX_LV) {
          lv = cand;
          entrySnap = e.entry;
          break;
        }
      }
      if (lv !== null) break;
    }
    const snapped = lv !== null;
    if (!snapped) lv = manualLv;
    let valid = lv >= 0 && lv < MAX_LV;
    for (const c of cells) {
      if (cellBlocked(c.x, c.y, lv, lv + (c.ramp ? 1 : 0), true)) valid = false;
    }
    return { def, cells, lv, valid, snapped, entrySnap, rot };
  }

  function placePlan(plan) {
    if (!plan.valid) {
      toast('Aquí no cabe 🙈 Prueba otra altura o sitio');
      sfx.bump();
      return;
    }
    for (const c of plan.cells) {
      const old = getTile(c.x, c.y, plan.lv);
      if (old) removeTile(old);
      newTile(c.x, c.y, plan.lv, c.segs.map((g) => [...g]), { ramp: c.ramp, bumper: c.bumper, j: c.j });
    }
    stats.pTrack += plan.cells.length;
    if (plan.def.id === 'sw3') stats.triple = true;
    sfx.clack();
    setTimeout(() => sfx.clack(), 70);
  }

  function cellAtScreen(sx, sy, lv) {
    const w = toWorld(sx, sy, lv * LH + Models.TRACK_H);
    return w ? cellOf(w) : null;
  }

  function computePlan() {
    if (tool !== 'track' || piece.draw) return null;
    let cell = touchCell;
    if (!cell && hoverScreen) {
      cell = cellAtScreen(hoverScreen.x, hoverScreen.y, 0);
      if (!cell) return null;
      const first = planPiece(piece, cell.x, cell.y, pieceRot);
      if (first.lv > 0) {
        const c2 = cellAtScreen(hoverScreen.x, hoverScreen.y, first.lv);
        if (c2) cell = c2;
      }
    }
    if (!cell) return null;
    if (!ghostCell || ghostCell.x !== cell.x || ghostCell.y !== cell.y) {
      ghostCell = cell;
      rotTouched = false;
    }
    let plan = planPiece(piece, cell.x, cell.y, pieceRot);
    if (!plan.entrySnap && !rotTouched) {
      const opts = [1, 2, 3].map((r) => planPiece(piece, cell.x, cell.y, (pieceRot + r) % 4)).filter((p) => p.valid);
      const better = opts.find((p) => p.entrySnap) || (!plan.snapped && opts.find((p) => p.snapped));
      if (better) {
        pieceRot = better.rot;
        plan = better;
      }
    }
    return plan;
  }

  function updateGhost() {
    currentPlan = computePlan();
    const sig = currentPlan ? JSON.stringify([currentPlan.cells, currentPlan.lv, currentPlan.valid]) : '';
    if (sig === ghostSig) return;
    ghostSig = sig;
    ghostRoot.clear();
    if (!currentPlan) return;
    for (const c of currentPlan.cells) {
      const g = buildTile(Object.assign({ x: c.x, y: c.y, lv: currentPlan.lv, sw: 0, station: false, tunnel: false }, c), true);
      Models.ghostify(g, currentPlan.valid);
      g.position.y += 0.015;
      ghostRoot.add(g);
    }
    levelEl.textContent = currentPlan.lv;
  }

  function rotatePiece() {
    pieceRot = (pieceRot + 1) % 4;
    rotTouched = true;
    sfx.click();
  }

  const flip = (s) => ({ x: s.x, y: s.y, l: s.l, a: s.b, b: s.a, t: 1 - s.t });

  function step(s, dist) {
    const res = { dead: false, entered: false, multi: false };
    s.t += dist / segLen(s.a, s.b);
    let guard = 0;
    while (s.t >= 1 && guard++ < 8) {
      const over = (s.t - 1) * segLen(s.a, s.b);
      const cur = getTile(s.x, s.y, s.l);
      if (!cur || cur.bumper === s.b) {
        s.t = 1;
        res.dead = true;
        return res;
      }
      const h = sideH(cur, s.b);
      const nx = s.x + DX[s.b];
      const ny = s.y + DY[s.b];
      const e = opp(s.b);
      const t = endAt(nx, ny, e, h);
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
      s.l = t.lv;
      s.a = e;
      s.b = g[0] === e ? g[1] : g[0];
      s.t = over / segLen(s.a, s.b);
      res.entered = true;
    }
    return res;
  }

  function statePos(s) {
    const p = segPoint(s.a, s.b, s.t);
    const t = getTile(s.x, s.y, s.l);
    let z = s.l * LH;
    let slope = 0;
    if (t && t.ramp) {
      const up = s.a === t.segs[0][0];
      z = (t.lv + (up ? s.t : 1 - s.t)) * LH;
      slope = Math.atan(LH) * (up ? 1 : -1);
    }
    return { x: (s.x + p.x) * TILE, y: (s.y + p.y) * TILE, h: p.h, z, slope };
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

  function makeTrain(t) {
    const g = t.segs[0];
    const head = { x: t.x, y: t.y, l: t.lv, a: g[0], b: g[1], t: 0.5 };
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
      const k = lead.x + ',' + lead.y + ',' + lead.l + ',' + lead.a;
      if (tr.seen.has(k)) {
        if (tr.seen.size >= 24) stats.bigLoop = true;
        tr.seen.clear();
      }
      tr.seen.add(k);
      if (tr.seen.size > 5000) tr.seen.clear();
      for (const o of tilesAt(lead.x, lead.y)) if (o.lv >= lead.l + 2) stats.under = true;
    }
    const t = getTile(lead.x, lead.y, lead.l);
    if (!t) return;
    if (t.tunnel) stats.tunnel = true;
    if (t.ramp && lead.a === t.segs[0][0]) stats.climb = true;
    const sk = tkey(lead.x, lead.y, lead.l);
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
      particles.push({ x: p.x, y: p.y, h: p.z + 0.52, vx: (Math.random() - 0.5) * 6, vy: (Math.random() - 0.5) * 6, vh: 0.35 + Math.random() * 0.15, r: 0.045, gr: 0.11, a: 0.6, da: 0.45 });
    }
  }

  function carState(tr, j) {
    return tr.trail[Math.min(j * SPACING, tr.trail.length - 1)];
  }

  function locoChimney(tr) {
    const p = statePos(tr.trail[0]);
    return { x: p.x + Math.cos(p.h) * 0.17 * TILE, y: p.y + Math.sin(p.h) * 0.17 * TILE, z: p.z };
  }

  function trainValid(tr) {
    for (let j = 0; j <= tr.wagons.length; j++) {
      const s = carState(tr, j);
      const t = getTile(s.x, s.y, s.l);
      if (!t || !t.segs.some((g) => sameSeg(g, s.a, s.b))) return false;
    }
    return true;
  }

  function puff(x, y, z, n, col) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const v = 15 + Math.random() * 30;
      particles.push({ x, y, h: z + 0.25, vx: Math.cos(a) * v, vy: Math.sin(a) * v, vh: 0.2 + Math.random() * 0.3, r: 0.06 + Math.random() * 0.05, gr: 0.18, a: 0.75, da: 0.9, col });
    }
  }

  function removeTrain(tr) {
    for (let j = 0; j <= tr.wagons.length; j++) {
      const p = statePos(carState(tr, j));
      puff(p.x, p.y, p.z, 5);
    }
    trains = trains.filter((t) => t !== tr);
  }

  const projV = new THREE.Vector3();

  function hitTrain(sx, sy) {
    let best = null;
    let bd = Infinity;
    const ppuK = H / (2 * Math.tan((camera.fov * Math.PI) / 360));
    for (const tr of trains) {
      for (let j = 0; j <= tr.wagons.length; j++) {
        const p = statePos(carState(tr, j));
        projV.set(p.x / TILE, p.z + 0.25, p.y / TILE);
        const dc = camera.position.distanceTo(projV);
        projV.project(camera);
        const px = ((projV.x + 1) / 2) * W;
        const py = ((1 - projV.y) / 2) * H;
        const d = Math.hypot(px - sx, py - sy);
        const r = (0.42 * ppuK) / dc;
        if (d < r && d < bd) { bd = d; best = tr; }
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

  function save() {
    try {
      const data = {
        v: 1,
        tiles: [...tiles.values()].map((t) => [t.x, t.y, t.segs, t.sw, t.station ? 1 : 0, t.tunnel ? 1 : 0, t.lv, t.ramp ? 1 : 0, t.bumper, t.j]),
        decor: [...decor.values()].map((d) => [d.x, d.y, d.type, d.v]),
        trains: trains.map((tr) => ({
          c: tr.color, w: tr.wagons, d: tr.dir, s: tr.speed,
          tr: tr.trail.map((s) => [s.x, s.y, s.a, s.b, Math.round(s.t * 1000) / 1000, s.l]),
        })),
        stats, cam, muted,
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
    for (const [x, y, segs, sw, st, tu, lv, ramp, bumper, j] of data.tiles) {
      const l = lv || 0;
      tiles.set(tkey(x, y, l), { x, y, lv: l, segs, sw, station: !!st, tunnel: !!tu, ramp: !!ramp, bumper: bumper ?? null, j: j || 0 });
    }
    for (const [x, y, type, v] of data.decor) decor.set(key(x, y), { x, y, type, v });
    trains = data.trains.map((t) => ({
      color: t.c, wagons: t.w, dir: t.d, speed: t.s, acc: 0, stop: 0, smokeT: Math.random(),
      trail: t.tr.map(([x, y, a, b, tt, l]) => ({ x, y, l: l || 0, a, b, t: tt })),
      seen: new Set(), visited: new Set(), lastSt: null,
    }));
    stats = Object.assign(freshStats(), data.stats || {});
    if (data.cam && data.cam.dist) Object.assign(cam, data.cam);
    muted = !!data.muted;
    return true;
  }

  function placeDecor(x, y, type, silent) {
    const k = key(x, y);
    if (tilesAt(x, y).length) return false;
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
    makeTrain(getTile(0, -2, 0));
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
    groundMesh.position.set(Math.round(cam.tx / 8) * 8, 0, Math.round(cam.tz / 8) * 8);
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
  let hoverScreen = null;

  function tileSig(t) {
    return [t.segs.map((g) => g[0] + '' + g[1]).join('|'), t.station, t.tunnel, t.ramp, t.bumper, t.j, multiSides(t).length ? t.sw : 0].join('/');
  }

  const BUMPER_ROT = [0, -Math.PI / 2, Math.PI, Math.PI / 2];

  function buildTile(t, ghost) {
    const g = new THREE.Group();
    g.position.set(t.x, t.lv * LH, t.y);
    g.userData.tile = ghost ? null : t;
    t.segs.forEach((s, i) => {
      const a = s[0];
      const b = s[1];
      const m = Models.trackPiece(a, b, { rise: t.ramp ? LH : 0, ja: !!(t.j & (1 << a)), jb: !!(t.j & (1 << b)) });
      m.position.y = i * 0.004;
      g.add(m);
    });
    if (t.station || t.tunnel) {
      const o = t.station ? Models.station() : Models.tunnel(hash(t.x, t.y));
      o.position.set(0.5, 0, 0.5);
      if (t.segs[0][0] % 2 === 0) o.rotation.y = Math.PI / 2;
      g.add(o);
    }
    if (t.bumper !== null && t.bumper !== undefined) {
      const bmp = Models.bumper();
      const s = t.bumper;
      bmp.position.set(SP[s][0], 0, SP[s][1]);
      bmp.rotation.y = BUMPER_ROT[s];
      g.add(bmp);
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
    const sides = new Set(t.segs.flat());
    for (const s of sides) {
      const hEnd = sideH(t, s) * LH;
      if (hEnd <= 0 || t.j & (1 << s)) continue;
      const pr = Models.pier(hEnd);
      const inX = SP[s][0] + (0.5 - SP[s][0]) * 0.1;
      const inZ = SP[s][1] + (0.5 - SP[s][1]) * 0.1;
      pr.position.set(inX, -t.lv * LH, inZ);
      if (s % 2 === 1) pr.rotation.y = Math.PI / 2;
      g.add(pr);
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
      if (cur && cur.sig === sig && cur.src === v) continue;
      if (cur) root.remove(cur.obj);
      const obj = build(v);
      root.add(obj);
      objs.set(k, { sig, obj, src: v });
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
        for (const c of cars) {
          c.rotation.order = 'YZX';
          group.add(c);
        }
        trainRoot.add(group);
        o = { group, cars, n: cars.length };
        trainObjs.set(tr, o);
      }
      o.cars.forEach((c, j) => {
        const p = statePos(carState(tr, j));
        c.position.set(p.x / TILE, p.z + 0.075, p.y / TILE);
        c.rotation.set(0, -p.h, p.slope);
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
    syncMap(tiles, tileObjs, trackRoot, tileSig, (t) => buildTile(t, false));
    syncMap(decor, decorObjs, decorRoot, (d) => d.type + d.v, buildDecor);
    syncTrains();
    syncParticles();
    updateGhost();
    const showMarker = hover && tool !== 'hand' && !(tool === 'track' && !piece.draw);
    if (showMarker) {
      hoverMesh.visible = true;
      hoverMesh.position.set(hover.x + 0.5, (hover.lv || 0) * LH + 0.13, hover.y + 0.5);
      hoverMesh.material.color.set(tool === 'erase' ? '#e0533c' : '#ffffff');
    } else {
      hoverMesh.visible = false;
    }
    renderer.render(scene, camera);
  }

  const ico = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
  const ICONS = {
    hand: ico('<path d="M8 13V6.5a1.5 1.5 0 0 1 3 0V11M11 11V4.5a1.5 1.5 0 0 1 3 0V11M14 11V5.5a1.5 1.5 0 0 1 3 0V12M17 12V8.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-1a6 6 0 0 1-5-2.7l-2.7-3.9a1.6 1.6 0 0 1 2.6-1.8L8 14"/>'),
    track: ico('<path d="M8 3L6 21M16 3l2 18M6.4 7h11.2M5.9 12h12.2M5.3 17h13.4"/>'),
    train: ico('<path d="M3 16v-5h10V6h7v10Z"/><path d="M6 11V7.5h3V11M15.5 9h2.5"/><circle cx="7" cy="18.5" r="2"/><circle cx="16.5" cy="18.5" r="2"/>'),
    wagon: ico('<rect x="3.5" y="6.5" width="17" height="9.5" rx="1.5"/><path d="M7 10h3M14 10h3M1.5 14h2M20.5 14h2"/><circle cx="7.5" cy="18.5" r="2"/><circle cx="16.5" cy="18.5" r="2"/>'),
    station: ico('<path d="M2.5 9.5L12 4l9.5 5.5M5 9.5V20M19 9.5V20M3 20h18"/><circle cx="12" cy="13" r="2.4"/><path d="M12 11.8V13l.8.6"/>'),
    tunnel: ico('<path d="M2 20L8.5 7.5l3 4 3.5-6L22 20Z"/><path d="M9 20v-2.5a3 3 0 0 1 6 0V20"/>'),
    tree: ico('<path d="M12 3a6 6 0 0 1 4.3 10.2A6 6 0 0 1 7.7 13.2 6 6 0 0 1 12 3Z"/><path d="M12 9v12M9 21h6M12 13l2.5-2"/>'),
    house: ico('<path d="M3.5 11L12 4l8.5 7M6 9v11h12V9"/><path d="M10 20v-5h4v5"/>'),
    flowers: ico('<circle cx="12" cy="7.5" r="1.6"/><path d="M12 3.6a2 2 0 0 1 0 2.3M15.9 7.5a2 2 0 0 1-2.3 0M12 11.4a2 2 0 0 1 0-2.3M8.1 7.5a2 2 0 0 1 2.3 0"/><circle cx="12" cy="7.5" r="4"/><path d="M12 11.5V21M12 17c-2.8 0-4.3-1.6-4.5-3.5 2.4 0 4.2 1.2 4.5 3.5ZM12 19c2.6 0 4-1.4 4.2-3.2-2.3 0-3.9 1-4.2 3.2Z"/>'),
    erase: ico('<path d="M4.5 16.5L14.5 6.5a2 2 0 0 1 2.8 0l2.2 2.2a2 2 0 0 1 0 2.8L11 20H8Z"/><path d="M9.5 11.5l5 5M11 20h9"/>'),
    pause: ico('<path d="M9 5.5v13M15 5.5v13"/>'),
    play: ico('<path d="M8 5.5l11 6.5-11 6.5Z"/>'),
    sound: ico('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>'),
    mute: ico('<path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4Z"/><path d="M16 9.5l5 5M21 9.5l-5 5"/>'),
    rotL: ico('<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9"/><path d="M4.5 4.5V9H9"/>'),
    rotR: ico('<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3L19.5 9"/><path d="M19.5 4.5V9H15"/>'),
    center: ico('<circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="1.6" fill="currentColor"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/>'),
    reset: ico('<path d="M5 8h14l-1.2 12a1.5 1.5 0 0 1-1.5 1.3H7.7a1.5 1.5 0 0 1-1.5-1.3Z"/><path d="M3.5 8h17M9 8V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V8"/>'),
    draw: ico('<path d="M4 20l1-4.2L16 4.8a2 2 0 0 1 2.8 0l.4.4a2 2 0 0 1 0 2.8L8.2 19Z"/><path d="M14 6.8l3.2 3.2M4 20h5"/>'),
  };

  const TOOLS = [
    { id: 'hand', label: 'Mano' },
    { id: 'track', label: 'Vías' },
    { id: 'train', label: 'Tren' },
    { id: 'wagon', label: 'Vagón' },
    { id: 'station', label: 'Estación' },
    { id: 'tunnel', label: 'Túnel' },
    { id: 'tree', label: 'Árbol' },
    { id: 'house', label: 'Casa' },
    { id: 'flowers', label: 'Flores' },
    { id: 'erase', label: 'Borrar' },
  ];

  const toolbarEl = document.getElementById('toolbar');
  const piecesEl = document.getElementById('pieces');
  const pieceListEl = document.getElementById('pieceList');
  const levelEl = document.getElementById('levelVal');

  TOOLS.forEach((t, i) => {
    const b = document.createElement('button');
    b.className = 'tool';
    b.dataset.tool = t.id;
    b.title = t.label + ' (' + ((i + 1) % 10) + ')';
    b.innerHTML = `<span class="ic">${ICONS[t.id]}</span><span class="lbl">${t.label}</span>`;
    b.addEventListener('click', () => setTool(t.id));
    toolbarEl.appendChild(b);
  });

  function svgSeg(x, y, a, b, off) {
    if (isStraight(a, b)) {
      const p = SP[a];
      const q = SP[b];
      const nx = -(q[1] - p[1]) * off;
      const ny = (q[0] - p[0]) * off;
      return `M${x + p[0] + nx} ${y + p[1] + ny}L${x + q[0] + nx} ${y + q[1] + ny}`;
    }
    const c = CURVES[a * 4 + b];
    const r = 0.5 + off;
    const sx = x + c.cx + Math.cos(c.aa) * r;
    const sy = y + c.cy + Math.sin(c.aa) * r;
    const ex = x + c.cx + Math.cos(c.ab) * r;
    const ey = y + c.cy + Math.sin(c.ab) * r;
    return `M${sx} ${sy}A${r} ${r} 0 0 ${c.d > 0 ? 1 : 0} ${ex} ${ey}`;
  }

  function pieceSVG(def) {
    if (def.draw) return `<span class="draw-ic">${ICONS.draw}</span>`;
    const plan = { cells: def.cells.map(([dx, dy, segs, extra]) => {
      const [ox, oy] = rotOff(dx, dy, 1);
      return { x: ox, y: oy, segs: segs.map((g) => [(g[0] + 1) % 4, (g[1] + 1) % 4]), extra: extra || {} };
    }) };
    const minX = Math.min(...plan.cells.map((c) => c.x));
    const n = plan.cells.length;
    let base = '';
    let rails = '';
    let extra = '';
    for (const c of plan.cells) {
      const x = c.x - minX;
      for (const [a, b] of c.segs) {
        base += svgSeg(x, 0, a, b, 0);
        rails += svgSeg(x, 0, a, b, -0.15) + svgSeg(x, 0, a, b, 0.15);
      }
      if (c.extra.ramp) {
        const upRight = c.segs[0][1] === 1;
        extra += `<path d="${upRight ? 'M0.32 0.72L0.72 0.5L0.32 0.28' : 'M0.68 0.72L0.28 0.5L0.68 0.28'}" fill="none" stroke="#e0662f" stroke-width="0.09" stroke-linecap="round" stroke-linejoin="round"/>`;
      }
      if (c.extra.bumper !== undefined) {
        extra += '<rect x="0.8" y="0.25" width="0.14" height="0.5" rx="0.04" fill="#e0662f"/>';
      }
    }
    return `<svg viewBox="-0.05 -0.05 ${n + 0.1} 1.1" style="width:${18 + n * 24}px"><path d="${base}" fill="none" stroke="#c9a06c" stroke-width="0.62"/><path d="${base}" fill="none" stroke="#f1dbb3" stroke-width="0.54"/><path d="${rails}" fill="none" stroke="#a87a4c" stroke-width="0.07" stroke-linecap="round"/>${extra}</svg>`;
  }

  PIECE_DEFS.forEach((def) => {
    const b = document.createElement('button');
    b.className = 'piece';
    b.dataset.piece = def.id;
    b.innerHTML = `<span class="pic">${pieceSVG(def)}</span><span>${def.name}</span>`;
    b.addEventListener('click', () => setPiece(def.id));
    pieceListEl.appendChild(b);
  });

  function setPiece(id) {
    piece = PIECE_DEFS.find((p) => p.id === id);
    for (const b of pieceListEl.children) b.classList.toggle('active', b.dataset.piece === id);
    touchCell = null;
    ghostSig = '';
  }

  document.getElementById('btnRotPiece').addEventListener('click', rotatePiece);
  document.getElementById('btnLvDown').addEventListener('click', () => { manualLv = Math.max(0, manualLv - 1); levelEl.textContent = manualLv; sfx.click(); });
  document.getElementById('btnLvUp').addEventListener('click', () => { manualLv = Math.min(MAX_LV - 1, manualLv + 1); levelEl.textContent = manualLv; sfx.click(); });

  function setTool(id) {
    tool = id;
    for (const b of toolbarEl.children) b.classList.toggle('active', b.dataset.tool === id);
    piecesEl.classList.toggle('open', id === 'track');
    canvas.classList.toggle('hand', id === 'hand');
    touchCell = null;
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

  function pickTile(sx, sy) {
    ndc.set((sx / W) * 2 - 1, -(sy / H) * 2 + 1);
    raycaster.setFromCamera(ndc, camera);
    const hits = raycaster.intersectObjects(trackRoot.children, true);
    for (const h of hits) {
      let o = h.object;
      while (o && !o.userData.tile) o = o.parent;
      if (o) return o.userData.tile;
    }
    return null;
  }

  function pickCell(sx, sy) {
    const t = pickTile(sx, sy);
    if (t) return { x: t.x, y: t.y, lv: t.lv, tile: t };
    const w = toWorld(sx, sy);
    if (!w) return null;
    const c = cellOf(w);
    return { x: c.x, y: c.y, lv: 0, tile: getTile(c.x, c.y, 0) || null };
  }

  const pointers = new Map();
  let mode = null;
  let panStart = null;
  let pinch = null;
  let paintCell = null;
  let lastScreen = null;
  let spaceHeld = false;

  function toolDown(sx, sy, touch) {
    lastScreen = { x: sx, y: sy };
    const pc = pickCell(sx, sy);
    if (!pc) return;
    paintCell = pc;
    switch (tool) {
      case 'track':
        if (piece.draw) {
          const lv = pc.tile ? pc.tile.lv : 0;
          drag = { cx: pc.x, cy: pc.y, lv, prov: null, moved: false, blocked: false, last: { x: sx, y: sy } };
          return;
        }
        if (touch) {
          const c = cellAtScreen(sx, sy, 0);
          updateGhost();
          const onGhost = touchCell && currentPlan && [c, cellAtScreen(sx, sy, currentPlan.lv)].some((q) => q && currentPlan.cells.some((cc) => cc.x === q.x && cc.y === q.y));
          if (onGhost) {
            updateGhost();
            if (currentPlan) placePlan(currentPlan);
            touchCell = null;
          } else if (c) {
            touchCell = c;
            toast('Toca otra vez para colocar 👆');
          }
          return;
        }
        updateGhost();
        if (currentPlan) placePlan(currentPlan);
        return;
      case 'train': {
        if (!pc.tile) { toast('Pon el tren sobre una vía 🛤️'); return; }
        const tr = makeTrain(pc.tile);
        stats.pTrain++;
        sfx.toot();
        const p = locoChimney(tr);
        puff(p.x, p.y, p.z, 6);
        return;
      }
      case 'wagon': {
        const tr = hitTrain(sx, sy);
        if (tr) addWagon(tr);
        else toast('Toca un tren para engancharle un vagón 🚃');
        return;
      }
      case 'station':
      case 'tunnel': {
        const t = pc.tile;
        if (!isSingleStraight(t) || t.ramp || t.bumper !== null) { toast('Solo sobre una vía recta ➖'); return; }
        if (tool === 'tunnel' && t.lv > 0) { toast('Los túneles van en el suelo ⛰️'); return; }
        const prop = tool;
        const other = prop === 'station' ? 'tunnel' : 'station';
        t[prop] = !t[prop];
        if (t[prop]) t[other] = false;
        sfx.pop();
        return;
      }
      case 'tree':
      case 'house':
      case 'flowers': {
        const g = toWorld(sx, sy);
        if (!g) return;
        const c = cellOf(g);
        paintCell = c;
        if (!placeDecor(c.x, c.y, tool) && tilesAt(c.x, c.y).length) toast('Aquí hay una vía 🛤️');
        return;
      }
      case 'erase':
        eraseAt(sx, sy);
        return;
      default:
    }
  }

  function toolMove(sx, sy) {
    lastScreen = { x: sx, y: sy };
    if (tool === 'track' && drag) {
      const from = drag.last;
      const dx = sx - from.x;
      const dy = sy - from.y;
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 8));
      for (let i = 1; i <= n; i++) {
        const c = cellAtScreen(from.x + (dx * i) / n, from.y + (dy * i) / n, drag.lv);
        if (c) dragTo(c.x, c.y, false);
      }
      drag.last = { x: sx, y: sy };
    } else if (tool === 'tree' || tool === 'flowers') {
      const g = toWorld(sx, sy);
      if (!g) return;
      const c = cellOf(g);
      if (!paintCell || c.x !== paintCell.x || c.y !== paintCell.y) {
        paintCell = c;
        placeDecor(c.x, c.y, tool);
      }
    } else if (tool === 'erase') {
      const pc = pickCell(sx, sy);
      if (pc && (!paintCell || pc.x !== paintCell.x || pc.y !== paintCell.y || pc.lv !== paintCell.lv)) {
        paintCell = pc;
        eraseAt(sx, sy);
      }
    }
  }

  function toolUp() {
    if (tool === 'track' && drag) {
      if (!drag.moved) clickTrack(drag.cx, drag.cy, drag.lv);
      else finishDrag();
      drag = null;
    }
    paintCell = null;
  }

  function eraseAt(sx, sy) {
    const tr = hitTrain(sx, sy);
    if (tr) { removeTrain(tr); sfx.puff(); return; }
    const pc = pickCell(sx, sy);
    if (!pc) return;
    if (pc.tile) {
      removeTile(pc.tile);
      puff((pc.x + 0.5) * TILE, (pc.y + 0.5) * TILE, pc.lv * LH, 6, '#f3e3c3');
      sfx.puff();
      return;
    }
    const k = key(pc.x, pc.y);
    if (decor.has(k)) {
      decor.delete(k);
      puff((pc.x + 0.5) * TILE, (pc.y + 0.5) * TILE, 0, 6, '#f3e3c3');
      sfx.puff();
    }
  }

  function handClick(sx, sy) {
    const tr = hitTrain(sx, sy);
    if (tr) {
      sfx.toot();
      stats.toot = true;
      const p = locoChimney(tr);
      puff(p.x, p.y, p.z + 0.3, 10);
      return;
    }
    const t = pickTile(sx, sy);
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
    mode = 'tool';
    toolDown(e.clientX, e.clientY, e.pointerType !== 'mouse');
  });

  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse') {
      hoverScreen = { x: e.clientX, y: e.clientY };
      const pc = pickCell(e.clientX, e.clientY);
      hover = pc ? { x: pc.x, y: pc.y, lv: pc.lv } : null;
    }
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
    } else if (mode === 'tool') {
      toolMove(e.clientX, e.clientY);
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
      if (panStart.click && panStart.moved < 6) handClick(e.clientX, e.clientY);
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
  canvas.addEventListener('pointerleave', () => { hover = null; hoverScreen = null; });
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
    const k = e.key.toLowerCase();
    if (k === 'p') togglePause();
    if (k === 'q') rotateView(-1);
    if (k === 'e') rotateView(1);
    if (k === 'r') rotatePiece();
  });
  window.addEventListener('keyup', (e) => { if (e.code === 'Space') spaceHeld = false; });

  document.getElementById('btnRotL').addEventListener('click', () => rotateView(-1));
  document.getElementById('btnRotR').addEventListener('click', () => rotateView(1));

  const btnPause = document.getElementById('btnPause');
  const btnSound = document.getElementById('btnSound');

  function togglePause() {
    paused = !paused;
    btnPause.innerHTML = paused ? ICONS.play : ICONS.pause;
    btnPause.title = paused ? 'Seguir' : 'Pausar trenes';
  }

  function refreshSoundBtn() {
    btnSound.innerHTML = muted ? ICONS.mute : ICONS.sound;
    btnSound.classList.toggle('off', muted);
  }

  btnPause.innerHTML = ICONS.pause;
  for (const [id, ic] of [['btnRotL', 'rotL'], ['btnRotR', 'rotR'], ['btnCenter', 'center'], ['btnReset', 'reset'], ['btnRotPiece', 'rotR']]) document.getElementById(id).innerHTML = ICONS[ic];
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


  window.addEventListener('visibilitychange', () => { if (document.hidden) save(); });
  window.addEventListener('beforeunload', save);

  if (!load()) starterWorld();
  refreshSoundBtn();
  setPiece('s1');
  setTool('track');

  let last = performance.now();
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
    saveT += dt;
    if (saveT > 4) { saveT = 0; save(); }
    render(dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
