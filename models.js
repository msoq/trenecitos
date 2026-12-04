(() => {
  'use strict';

  const T = THREE;
  const rnd = Math.random;
  const SP = [[0.5, 0], [1, 0.5], [0.5, 1], [0, 0.5]];
  const opp = (s) => (s + 2) % 4;

  function seeded(seed) {
    let s = seed >>> 0 || 1;
    return () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
  }

  function shade(hex, amt) {
    const n = parseInt(hex.slice(1), 16);
    const f = (c) => Math.max(0, Math.min(255, Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt)));
    const r = f(n >> 16);
    const g = f((n >> 8) & 255);
    const b = f(n & 255);
    return '#' + ((1 << 24) | (r << 16) | (g << 8) | b).toString(16).slice(1);
  }

  function canvasTex(w, h, draw) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new T.CanvasTexture(c);
    t.wrapS = T.RepeatWrapping;
    t.wrapT = T.RepeatWrapping;
    t.encoding = T.sRGBEncoding;
    t.anisotropy = 8;
    return t;
  }

  function grain(g, w, h, count, rgb, alphaMin, alphaMax) {
    for (let i = 0; i < count; i++) {
      const y = rnd() * h;
      const amp = 0.5 + rnd() * 3.5;
      const per = 1 + Math.floor(rnd() * 3);
      const ph = rnd() * Math.PI * 2;
      g.strokeStyle = `rgba(${rgb},${alphaMin + rnd() * (alphaMax - alphaMin)})`;
      g.lineWidth = 0.5 + rnd() * 1.6;
      g.beginPath();
      for (let x = 0; x <= w; x += 8) {
        const yy = y + Math.sin((x / w) * Math.PI * 2 * per + ph) * amp;
        if (x === 0) g.moveTo(x, yy);
        else g.lineTo(x, yy);
      }
      g.stroke();
    }
  }

  function tileNoise(size, cells, seedFn) {
    const v = new Float32Array(cells * cells);
    for (let i = 0; i < v.length; i++) v[i] = seedFn();
    const out = new Float32Array(size * size);
    const sm = (t) => t * t * (3 - 2 * t);
    for (let y = 0; y < size; y++) {
      const fy = (y / size) * cells;
      const y0 = Math.floor(fy);
      const ty = sm(fy - y0);
      const r0 = (y0 % cells) * cells;
      const r1 = ((y0 + 1) % cells) * cells;
      for (let x = 0; x < size; x++) {
        const fx = (x / size) * cells;
        const x0 = Math.floor(fx);
        const tx = sm(fx - x0);
        const c0 = x0 % cells;
        const c1 = (x0 + 1) % cells;
        const top = v[r0 + c0] + (v[r0 + c1] - v[r0 + c0]) * tx;
        const bot = v[r1 + c0] + (v[r1 + c1] - v[r1 + c0]) * tx;
        out[y * size + x] = top + (bot - top) * ty;
      }
    }
    return out;
  }

  function woodDraw(g, w, h, light, dark) {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, light);
    grd.addColorStop(0.5, dark);
    grd.addColorStop(1, light);
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 10; i++) {
      const y = rnd() * h;
      const hh = 6 + rnd() * 26;
      g.fillStyle = rnd() < 0.5 ? `rgba(196,140,80,${0.05 + rnd() * 0.07})` : `rgba(255,240,215,${0.06 + rnd() * 0.08})`;
      g.beginPath();
      g.moveTo(0, y);
      for (let x = 0; x <= w; x += 16) g.lineTo(x, y + Math.sin(x / w * Math.PI * 2 + i) * 3);
      for (let x = w; x >= 0; x -= 16) g.lineTo(x, y + hh + Math.sin(x / w * Math.PI * 4 + i) * 3);
      g.fill();
    }
    grain(g, w, h, 170, '150,98,52', 0.035, 0.14);
    grain(g, w, h, 50, '255,246,228', 0.05, 0.16);
    for (let i = 0; i < 5000; i++) {
      g.fillStyle = `rgba(110,68,32,${rnd() * 0.13})`;
      g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 7, 0.8);
    }
    for (let i = 0; i < 380; i++) {
      g.fillStyle = `rgba(165,105,55,${0.08 + rnd() * 0.12})`;
      g.beginPath();
      g.ellipse(rnd() * w, rnd() * h, 1.5 + rnd() * 3.5, 0.6 + rnd() * 0.5, 0, 0, Math.PI * 2);
      g.fill();
    }
  }

  const woodTex = canvasTex(1024, 256, (g, w, h) => woodDraw(g, w, h, '#f4dfb8', '#ecd0a0'));

  const darkWoodTex = canvasTex(256, 64, (g, w, h) => {
    woodDraw(g, w, h, '#a5734a', '#93633c');
    grain(g, w, h, 30, '70,40,20', 0.08, 0.22);
  });

  const paintTex = canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    grain(g, w, h, 60, '0,0,0', 0.02, 0.06);
    for (let i = 0; i < 2000; i++) {
      g.fillStyle = `rgba(0,0,0,${rnd() * 0.035})`;
      g.fillRect(rnd() * w, rnd() * h, 1, 1);
    }
  });

  const grassTex = canvasTex(1024, 1024, (g, w, h) => {
    const n1 = tileNoise(w, 4, rnd);
    const n2 = tileNoise(w, 16, rnd);
    const n3 = tileNoise(w, 128, rnd);
    const img = g.createImageData(w, h);
    const d = img.data;
    for (let i = 0; i < w * h; i++) {
      const t = (n1[i] - 0.5) * 0.5 + (n2[i] - 0.5) * 0.3 + (n3[i] - 0.5) * 0.35 + (rnd() - 0.5) * 0.22;
      d[i * 4] = 240 + t * 30;
      d[i * 4 + 1] = 158 + t * 36;
      d[i * 4 + 2] = 92 + t * 34;
      d[i * 4 + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    g.lineCap = 'round';
    for (let i = 0; i < 9000; i++) {
      const x = rnd() * w;
      const y = rnd() * h;
      const len = 2 + rnd() * 6;
      const a = rnd() * Math.PI * 2;
      const c = Math.cos(a) * len;
      const sn = Math.sin(a) * len;
      g.strokeStyle = rnd() < 0.55 ? `rgba(205,110,45,${0.12 + rnd() * 0.18})` : `rgba(255,214,165,${0.12 + rnd() * 0.2})`;
      g.lineWidth = 0.8 + rnd() * 0.6;
      for (const dx of [-w, 0, w]) {
        for (const dy of [-h, 0, h]) {
          const px = x + dx;
          const py = y + dy;
          if (px + len < 0 || px - len > w || py + len < 0 || py - len > h) continue;
          g.beginPath();
          g.moveTo(px, py);
          g.quadraticCurveTo(px + c * 0.5 + sn * 0.3, py + sn * 0.5 - c * 0.3, px + c, py + sn);
          g.stroke();
        }
      }
    }
    g.fillStyle = 'rgba(180,90,35,.13)';
    for (let x = 0; x <= w; x += 128) {
      for (let y = 0; y <= h; y += 128) {
        g.beginPath();
        g.arc(x, y, 2.6, 0, Math.PI * 2);
        g.fill();
      }
    }
  });

  const ringTex = canvasTex(128, 128, (g) => {
    g.strokeStyle = '#ffffff';
    g.lineWidth = 9;
    const r = 22;
    g.beginPath();
    g.moveTo(10 + r, 10);
    g.arcTo(118, 10, 118, 118, r);
    g.arcTo(118, 118, 10, 118, r);
    g.arcTo(10, 118, 10, 10, r);
    g.arcTo(10, 10, 118, 10, r);
    g.closePath();
    g.stroke();
  });

  const skyTex = canvasTex(4, 256, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h);
    grd.addColorStop(0, '#a9d6ee');
    grd.addColorStop(0.55, '#e3f0e6');
    grd.addColorStop(1, '#f6ecd6');
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  });

  const matCache = new Map();

  function paint(color, opts) {
    const k = 'p' + color + JSON.stringify(opts || {});
    if (!matCache.has(k)) {
      matCache.set(k, new T.MeshStandardMaterial(Object.assign({ color, map: paintTex, roughness: 0.55, metalness: 0 }, opts || {})));
    }
    return matCache.get(k);
  }

  function wood(color) {
    const k = 'w' + (color || '');
    if (!matCache.has(k)) {
      matCache.set(k, new T.MeshStandardMaterial({ color: color || '#ffffff', map: woodTex, roughness: 0.72, metalness: 0 }));
    }
    return matCache.get(k);
  }

  const darkWood = new T.MeshStandardMaterial({ map: darkWoodTex, roughness: 0.8 });
  const trackMat = new T.MeshStandardMaterial({ map: woodTex, vertexColors: true, roughness: 0.7, metalness: 0, side: T.DoubleSide });

  function mesh(geo, mat) {
    const m = new T.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    return m;
  }

  function box(w, h, d, mat, x, y, z) {
    const m = mesh(new T.BoxGeometry(w, h, d), mat);
    m.position.set(x || 0, y || 0, z || 0);
    return m;
  }

  function cylX(r, len, mat, x, y, z, seg) {
    const g = new T.CylinderGeometry(r, r, len, seg || 18);
    g.rotateZ(Math.PI / 2);
    const m = mesh(g, mat);
    m.position.set(x, y, z);
    return m;
  }

  function cylZ(r, len, mat, x, y, z, seg) {
    const g = new T.CylinderGeometry(r, r, len, seg || 18);
    g.rotateX(Math.PI / 2);
    const m = mesh(g, mat);
    m.position.set(x, y, z);
    return m;
  }

  function sphere(r, mat, x, y, z) {
    const m = mesh(new T.SphereGeometry(r, 20, 14), mat);
    m.position.set(x, y, z);
    return m;
  }

  const TRACK_H = 0.1;
  const PROFILE = [
    [-0.285, 0], [0.285, 0], [0.285, 0.082], [0.268, 0.1], [0.175, 0.1], [0.175, 0.064], [0.125, 0.064],
    [0.125, 0.1], [-0.125, 0.1], [-0.125, 0.064], [-0.175, 0.064], [-0.175, 0.1], [-0.268, 0.1], [-0.285, 0.082],
  ];

  function edgeShade(p, q) {
    if (p[1] === 0 && q[1] === 0) return 0.55;
    if (p[1] === q[1] && p[1] === 0.1) return 1;
    if (p[1] === q[1] && p[1] === 0.064) return 0.42;
    if (p[0] === q[0] && Math.abs(p[0]) < 0.2) return 0.55;
    if (p[0] === q[0]) return 0.82;
    return 0.93;
  }

  function trackPath(a, b, ea, eb) {
    if (opp(a) === b) {
      const p = SP[a];
      const q = SP[b];
      const tx = q[0] - p[0];
      const tz = q[1] - p[1];
      return {
        n: 1,
        len: 1,
        at: (t) => {
          const k = ea + (1 - ea - eb) * t;
          return { x: p[0] + tx * k, z: p[1] + tz * k, tx, tz };
        },
      };
    }
    const cx = a === 1 || b === 1 ? 1 : 0;
    const cz = a === 2 || b === 2 ? 1 : 0;
    const aa = Math.atan2(SP[a][1] - cz, SP[a][0] - cx);
    const ab = Math.atan2(SP[b][1] - cz, SP[b][0] - cx);
    let d = ab - aa;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    const s = Math.sign(d);
    const a0 = aa + (ea / 0.5) * s;
    const a1 = ab - (eb / 0.5) * s;
    return {
      n: 16,
      len: Math.PI / 4,
      at: (t) => {
        const an = a0 + (a1 - a0) * t;
        return { x: cx + 0.5 * Math.cos(an), z: cz + 0.5 * Math.sin(an), tx: -Math.sin(an) * s, tz: Math.cos(an) * s };
      },
    };
  }

  function sweep(path, rise) {
    const pos = [];
    const uv = [];
    const col = [];
    const idx = [];
    const m = PROFILE.length;
    const frames = [];
    for (let i = 0; i <= path.n; i++) {
      const f = path.at(i / path.n);
      f.y = rise * (i / path.n);
      frames.push(f);
    }
    const place = (f, p) => [f.x - f.tz * p[0], p[1] + f.y, f.z + f.tx * p[0]];
    for (let k = 0; k < m; k++) {
      const p0 = PROFILE[k];
      const p1 = PROFILE[(k + 1) % m];
      const c = edgeShade(p0, p1);
      const base = pos.length / 3;
      frames.forEach((f, i) => {
        for (const p of [p0, p1]) {
          pos.push(...place(f, p));
          uv.push((i / path.n) * path.len, p[0] + 0.5 + p[1]);
          col.push(c, c, c);
        }
      });
      for (let i = 0; i < path.n; i++) {
        const a = base + i * 2;
        idx.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
      }
    }
    const tri = T.ShapeUtils.triangulateShape(PROFILE.map((p) => new T.Vector2(p[0], p[1])), []);
    for (const f of [frames[0], frames[frames.length - 1]]) {
      const base = pos.length / 3;
      for (const p of PROFILE) {
        pos.push(...place(f, p));
        uv.push(p[0] + 0.5, p[1] * 4);
        col.push(0.78, 0.78, 0.78);
      }
      for (const t of tri) idx.push(base + t[0], base + t[1], base + t[2]);
    }
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
    g.setAttribute('color', new T.Float32BufferAttribute(col, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    return g;
  }

  const trackGeoCache = new Map();
  const EPS = 0.007;

  function trackPiece(a, b, opts) {
    const o = opts || {};
    const rise = o.rise || 0;
    const ea = o.ja ? 0 : EPS;
    const eb = o.jb ? 0 : EPS;
    const k = [a, b, rise, ea, eb].join('_');
    if (!trackGeoCache.has(k)) trackGeoCache.set(k, sweep(trackPath(a, b, ea, eb), rise));
    return mesh(trackGeoCache.get(k), trackMat);
  }

  const pierMat = wood('#f3dcae');

  function pier(h) {
    const g = new T.Group();
    for (const x of [-0.36, 0.36]) g.add(box(0.06, h, 0.06, pierMat, x, h / 2, 0));
    g.add(box(0.8, 0.05, 0.08, pierMat, 0, h - 0.025, 0));
    return g;
  }

  function bumper() {
    const g = new T.Group();
    g.add(box(0.42, 0.13, 0.09, wood('#c9955c'), 0, 0.165, 0.06));
    g.add(box(0.42, 0.03, 0.092, paint('#ffffff'), 0, 0.2, 0.06));
    for (const x of [-0.13, 0.13]) {
      g.add(cylZ(0.035, 0.08, paint('#d6453a'), x, 0.17, 0.13, 14));
    }
    return g;
  }

  const ghostOk = new T.MeshStandardMaterial({ color: '#ffffff', transparent: true, opacity: 0.6, roughness: 0.6, depthWrite: false });
  const ghostBad = new T.MeshStandardMaterial({ color: '#ff6b57', transparent: true, opacity: 0.55, roughness: 0.6, depthWrite: false });

  function ghostify(obj, ok) {
    obj.traverse((m) => {
      if (m.isMesh) {
        m.material = ok ? ghostOk : ghostBad;
        m.castShadow = false;
        m.receiveShadow = false;
        m.renderOrder = 5;
      }
    });
    return obj;
  }

  function prism(halfW, h, depth, mat) {
    const s = new T.Shape();
    s.moveTo(-halfW, 0);
    s.lineTo(halfW, 0);
    s.lineTo(0, h);
    s.closePath();
    const g = new T.ExtrudeGeometry(s, { depth, bevelEnabled: false });
    g.translate(0, 0, -depth / 2);
    g.rotateY(Math.PI / 2);
    return mesh(g, mat);
  }

  function station() {
    const g = new T.Group();
    g.add(box(0.94, 0.1, 0.2, wood('#f4dcb4'), 0, 0.05, -0.4));
    for (const x of [-0.3, 0.3]) {
      const post = mesh(new T.CylinderGeometry(0.022, 0.022, 0.32, 10), paint('#ffffff'));
      post.position.set(x, 0.26, -0.44);
      g.add(post);
    }
    const roof = prism(0.17, 0.11, 0.86, paint('#d4543b'));
    roof.position.set(0, 0.42, -0.4);
    roof.scale.set(1, 1, 1);
    g.add(roof);
    g.add(box(0.88, 0.02, 0.36, paint('#f6efe2'), 0, 0.42, -0.4));
    g.add(box(0.26, 0.04, 0.07, darkWood, -0.08, 0.15, -0.43));
    const lamp = mesh(new T.CylinderGeometry(0.014, 0.014, 0.36, 8), paint('#3b3029'));
    lamp.position.set(0.42, 0.28, -0.35);
    g.add(lamp);
    g.add(sphere(0.035, new T.MeshStandardMaterial({ color: '#ffe48a', emissive: '#ffcf4a', emissiveIntensity: 0.7 }), 0.42, 0.47, -0.35));
    const sign = box(0.2, 0.08, 0.02, paint('#2f6fb3'), 0, 0.33, -0.31);
    g.add(sign);
    return g;
  }

  function tunnel(seed) {
    const g = new T.Group();
    const s = new T.Shape();
    s.moveTo(-0.5, 0);
    s.lineTo(-0.5, 0.3);
    s.absarc(0, 0.3, 0.5, Math.PI, 0, true);
    s.lineTo(0.5, 0);
    s.lineTo(0.31, 0);
    s.lineTo(0.31, 0.24);
    s.absarc(0, 0.24, 0.31, 0, Math.PI, false);
    s.lineTo(-0.31, 0);
    s.closePath();
    const geo = new T.ExtrudeGeometry(s, { depth: 0.66, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.035, bevelSegments: 3, curveSegments: 24 });
    geo.translate(0, 0, -0.33);
    geo.rotateY(Math.PI / 2);
    g.add(mesh(geo, paint('#7fb662', { roughness: 0.75 })));
    const r = seeded(seed);
    const cols = ['#ffffff', '#f7d34c', '#f39ac2', '#c59cf0'];
    for (let i = 0; i < 5; i++) {
      const ang = Math.PI * (0.2 + r() * 0.6);
      const x = (r() - 0.5) * 0.5;
      g.add(sphere(0.03, paint(cols[i % cols.length]), x, 0.3 + Math.sin(ang) * 0.52, Math.cos(ang) * 0.52));
    }
    g.add(sphere(0.11, paint('#5f9e4a'), 0.12, 0.83, -0.05));
    return g;
  }

  function tree(v) {
    const g = new T.Group();
    const r = seeded(v);
    const greens = ['#5f9e4a', '#4f8f45', '#6aa84f', '#78b35a'];
    const green = paint(greens[v % greens.length]);
    const kind = v % 3;
    const trunk = mesh(new T.CylinderGeometry(0.045, 0.06, 0.3, 12), wood('#a87648'));
    trunk.position.y = 0.15;
    g.add(trunk);
    if (kind === 0) {
      const c = sphere(0.27, green, 0, 0.48, 0);
      c.scale.set(1, 1.12, 1);
      g.add(c);
    } else if (kind === 1) {
      for (let i = 0; i < 3; i++) {
        const cone = mesh(new T.ConeGeometry(0.28 - i * 0.065, 0.3, 18), green);
        cone.position.y = 0.34 + i * 0.17;
        g.add(cone);
      }
    } else {
      g.add(sphere(0.2, green, -0.08, 0.38, 0.02));
      g.add(sphere(0.17, green, 0.1, 0.48, -0.04));
      g.add(sphere(0.14, paint(shade(greens[v % greens.length], 0.15)), 0.02, 0.6, 0.06));
    }
    const s = 0.85 + r() * 0.35;
    g.scale.setScalar(s);
    return g;
  }

  function house(v) {
    const g = new T.Group();
    const walls = ['#f4e6c8', '#f7d9c4', '#e6efd7', '#dfe8f3', '#f6e7a8'];
    const roofs = ['#d9583b', '#4f7cac', '#e0a33a', '#8e6bb8', '#4f9d69'];
    g.add(box(0.46, 0.34, 0.42, paint(walls[v % walls.length]), 0, 0.17, 0));
    const roof = prism(0.29, 0.25, 0.52, paint(roofs[(v >> 3) % roofs.length]));
    roof.rotation.y = Math.PI / 2;
    roof.position.y = 0.34;
    g.add(roof);
    g.add(box(0.07, 0.16, 0.07, paint('#9b5b3e'), 0.12, 0.5, 0.08));
    g.add(box(0.1, 0.17, 0.02, wood('#8a5a3b'), 0, 0.085, 0.215));
    const glass = paint('#bfe3f2', { roughness: 0.2 });
    for (const x of [-0.14, 0.14]) g.add(box(0.08, 0.08, 0.02, glass, x, 0.21, 0.215));
    for (const z of [-0.08, 0.08]) {
      g.add(box(0.02, 0.08, 0.08, glass, 0.235, 0.2, z));
      g.add(box(0.02, 0.08, 0.08, glass, -0.235, 0.2, z));
    }
    g.rotation.y = (v % 4) * (Math.PI / 2);
    return g;
  }

  function flowers(v) {
    const g = new T.Group();
    const r = seeded(v + 7);
    const cols = ['#f39ac2', '#f7d34c', '#ffffff', '#c59cf0', '#f07a5a'];
    const stemMat = paint('#5f9e4a');
    const centerMat = paint('#f2b632');
    for (let i = 0; i < 7; i++) {
      const x = (r() - 0.5) * 0.7;
      const z = (r() - 0.5) * 0.7;
      const h = 0.08 + r() * 0.1;
      const stem = mesh(new T.CylinderGeometry(0.008, 0.008, h, 6), stemMat);
      stem.position.set(x, h / 2, z);
      g.add(stem);
      const leaf = sphere(0.03, stemMat, x + 0.02, 0.02, z);
      leaf.scale.set(1.3, 0.3, 0.7);
      g.add(leaf);
      const pm = paint(cols[Math.floor(r() * cols.length)]);
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        const p = sphere(0.022, pm, x + Math.cos(a) * 0.026, h, z + Math.sin(a) * 0.026);
        p.scale.set(1, 0.5, 1);
        g.add(p);
      }
      g.add(sphere(0.016, centerMat, x, h + 0.008, z));
    }
    return g;
  }

  const wheelMat = paint('#2d2a28');
  const hubMat = paint('#e7c35a');
  const magnetMat = paint('#3b3029');

  function chassis(g, len) {
    g.add(box(len, 0.05, 0.28, darkWood, 0, 0.1, 0));
    for (const x of [-len * 0.3, len * 0.3]) {
      for (const z of [-0.155, 0.155]) {
        g.add(cylZ(0.062, 0.035, wheelMat, x, 0.062, z));
        g.add(cylZ(0.025, 0.04, hubMat, x, 0.062, z));
      }
    }
    for (const x of [-len / 2 - 0.02, len / 2 + 0.02]) g.add(cylX(0.026, 0.05, magnetMat, x, 0.1, 0, 10));
  }

  function car(kind, color, v) {
    const g = new T.Group();
    const L = 0.54;
    chassis(g, L);
    const body = paint(color);
    if (kind === 'loco') {
      g.add(cylX(0.115, 0.32, body, 0.08, 0.235, 0, 24));
      g.add(cylX(0.09, 0.02, paint('#2d2a28'), 0.245, 0.235, 0, 24));
      g.add(sphere(0.025, paint('#fff3b0', { emissive: '#ffd86b', emissiveIntensity: 0.6 }), 0.256, 0.27, 0));
      g.add(box(0.2, 0.27, 0.3, paint(shade(color, -0.15)), -0.16, 0.26, 0));
      g.add(box(0.25, 0.035, 0.35, paint(shade(color, -0.4)), -0.16, 0.41, 0));
      for (const z of [-0.152, 0.152]) g.add(box(0.1, 0.08, 0.01, paint('#bfe3f2', { roughness: 0.2 }), -0.16, 0.31, z));
      const chim = mesh(new T.CylinderGeometry(0.058, 0.04, 0.14, 16), paint('#2d2a28'));
      chim.position.set(0.17, 0.4, 0);
      g.add(chim);
      g.add(sphere(0.05, hubMat, 0.03, 0.345, 0));
      g.add(box(0.03, 0.06, 0.3, paint('#c43b30'), 0.29, 0.12, 0));
    } else if (kind === 'logs') {
      g.add(box(L, 0.04, 0.3, wood(), 0, 0.145, 0));
      const logMat = wood('#b07a4a');
      for (const [z, y] of [[-0.09, 0.21], [0, 0.21], [0.09, 0.21], [-0.045, 0.29], [0.045, 0.29]]) g.add(cylX(0.046, 0.5, logMat, 0, y, z, 14));
      for (const x of [-0.22, 0.22]) {
        for (const z of [-0.15, 0.15]) g.add(box(0.02, 0.18, 0.02, darkWood, x, 0.22, z));
      }
    } else if (kind === 'pass') {
      g.add(box(L - 0.02, 0.22, 0.3, body, 0, 0.235, 0));
      g.add(box(L + 0.02, 0.04, 0.34, paint('#f6efe2'), 0, 0.365, 0));
      const glass = paint('#bfe3f2', { roughness: 0.2 });
      for (const x of [-0.17, 0, 0.17]) {
        g.add(box(0.1, 0.08, 0.01, glass, x, 0.27, 0.152));
        g.add(box(0.1, 0.08, 0.01, glass, x, 0.27, -0.152));
      }
    } else if (kind === 'cargo') {
      g.add(box(L, 0.04, 0.3, wood(), 0, 0.145, 0));
      const r = seeded(v + 3);
      const cols = ['#e4572e', '#f3c13a', '#4a90c2', '#7cb85f', '#9b72cf'];
      for (const x of [-0.17, 0, 0.17]) {
        const c = box(0.13, 0.13, 0.13, paint(cols[Math.floor(r() * cols.length)]), x, 0.23, (r() - 0.5) * 0.06);
        c.rotation.y = (r() - 0.5) * 0.5;
        g.add(c);
      }
    } else {
      g.add(box(L - 0.02, 0.2, 0.3, body, 0, 0.225, 0));
      g.add(box(L, 0.03, 0.32, paint(shade(color, 0.35)), 0, 0.34, 0));
      for (const x of [-0.13, 0.13]) g.add(box(0.01, 0.16, 0.31, paint(shade(color, -0.2)), x, 0.225, 0));
    }
    return g;
  }

  function peg(active) {
    return sphere(active ? 0.045 : 0.03, paint(active ? '#e4572e' : '#9c8064'), 0, 0, 0);
  }

  const smokeGeo = new T.SphereGeometry(1, 12, 10);

  function smoke() {
    const m = new T.Mesh(smokeGeo, new T.MeshLambertMaterial({ color: '#ffffff', transparent: true, depthWrite: false }));
    return m;
  }

  function hoverMarker() {
    const g = new T.PlaneGeometry(0.96, 0.96);
    g.rotateX(-Math.PI / 2);
    const m = new T.Mesh(g, new T.MeshBasicMaterial({ map: ringTex, transparent: true, depthTest: false, opacity: 0.9 }));
    m.renderOrder = 10;
    return m;
  }

  function ground(size) {
    const g = new T.PlaneGeometry(size, size);
    g.rotateX(-Math.PI / 2);
    grassTex.repeat.set(size / 8, size / 8);
    const m = new T.Mesh(g, new T.MeshStandardMaterial({ map: grassTex, roughness: 1, metalness: 0 }));
    m.receiveShadow = true;
    return m;
  }

  window.Models = {
    TRACK_H, LH: 0.33, trackPiece, pier, bumper, ghostify, station, tunnel, tree, house, flowers, car, peg, smoke, hoverMarker, ground, skyTex, seeded, shade,
  };
})();
