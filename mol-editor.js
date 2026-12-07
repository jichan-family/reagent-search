/*
 * 간단 구조 그리기 도구 (외부 파일 없이 동작)
 * - 결합: 빈 곳 클릭 = 탄소 / 원자 클릭 = 가지 추가 / 원자에서 끌기 = 원하는 방향으로 결합 / 결합 클릭 = 결합 차수 변경
 * - 원소: 원자 클릭 = 원소 바꾸기
 * - 고리: 빈 곳 = 새 고리 / 원자·결합 클릭 = 붙이기(접합)
 * - 지우개: 원자·결합 지우기
 * toSmiles()로 SMILES를 만들어 PubChem 검색에 사용
 */
(function () {
  const BL = 50;                 // 결합 길이(px)
  const NS = 'http://www.w3.org/2000/svg';
  const VALENCE = { C: 4, N: 3, O: 2, S: 2, P: 3, B: 3, F: 1, Cl: 1, Br: 1, I: 1, H: 1, Si: 4 };
  const ORGANIC = ['B', 'C', 'N', 'O', 'P', 'S', 'F', 'Cl', 'Br', 'I'];
  const AROM_OK = ['B', 'C', 'N', 'O', 'P', 'S'];
  const COLORS = { N: '#2563eb', O: '#dc2626', S: '#ca8a04', P: '#ea580c', F: '#16a34a', Cl: '#16a34a', Br: '#9a3412', I: '#7e22ce', B: '#db2777', Si: '#475569' };

  function MolEditor(host, onChange) {
    this.host = host;
    this.onChange = onChange || function () {};
    this.atoms = []; this.bonds = []; this.rings = [];
    this.seq = 0;
    this.tool = { kind: 'bond', order: 1 };
    this.undo = []; this.redo = [];
    this.build();
    this.render();
  }

  const P = MolEditor.prototype;

  /* ---------- 화면 구성 ---------- */
  P.build = function () {
    const h = this.host;
    h.innerHTML = '';
    h.classList.add('mol-editor');
    const bar = document.createElement('div');
    bar.className = 'mol-bar';
    // 도구 아이콘 (그림)
    const poly = (n, r, circle) => {
      let pts = [];
      for (let k = 0; k < n; k++) {
        const a = -Math.PI / 2 + k * 2 * Math.PI / n;
        pts.push((14 + r * Math.cos(a)).toFixed(1) + ',' + (14 + r * Math.sin(a)).toFixed(1));
      }
      return '<svg viewBox="0 0 28 28"><polygon points="' + pts.join(' ') + '" fill="none" stroke="currentColor" stroke-width="2"/>' +
        (circle ? '<circle cx="14" cy="14" r="' + (r * 0.5) + '" fill="none" stroke="currentColor" stroke-width="1.6"/>' : '') + '</svg>';
    };
    const lines = n => {
      let o = '<svg viewBox="0 0 28 28">';
      const off = n === 1 ? [0] : n === 2 ? [-3, 3] : [-5, 0, 5];
      off.forEach(d => { o += '<line x1="' + (5 + d * 0.5) + '" y1="' + (21 + d * 0.87) + '" x2="' + (23 + d * 0.5) + '" y2="' + (7 + d * 0.87) + '" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>'; });
      return o + '</svg>';
    };
    const ICON = {
      'chain': '<svg viewBox="0 0 28 28"><polyline points="3,18 9,10 15,18 21,10 26,16" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/></svg>',
      'redo': '<svg viewBox="0 0 28 28"><path d="M19 9H11a6 6 0 0 0 0 12h7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M16 5l4 4-4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      'bond:1': lines(1), 'bond:2': lines(2), 'bond:3': lines(3),
      'ring:6:ar': poly(6, 11, true), 'ring:6': poly(6, 11), 'ring:5': poly(5, 11), 'ring:4': poly(4, 11), 'ring:3': poly(3, 11),
      'erase': '<svg viewBox="0 0 28 28"><path d="M6 19l9-9 6 6-6 6H9z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><line x1="12" y1="22" x2="23" y2="22" stroke="currentColor" stroke-width="2"/></svg>',
      'undo': '<svg viewBox="0 0 28 28"><path d="M9 9H17a6 6 0 0 1 0 12H10" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M12 5L8 9l4 4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>'
    };
    const tools = [
      ['bond:1', '단일 결합'], ['bond:2', '이중 결합'], ['bond:3', '삼중 결합'], ['chain', '탄소 사슬 (끌어서 길이 지정)'], ['|'],
      ['ring:6:ar', '벤젠 고리'], ['ring:6', '6각 고리 (사이클로헥산)'], ['ring:5', '5각 고리'], ['ring:4', '4각 고리'], ['ring:3', '3각 고리'], ['|'],
      ['el:C', 'C'], ['el:N', 'N'], ['el:O', 'O'], ['el:S', 'S'], ['el:P', 'P'], ['el:F', 'F'], ['el:Cl', 'Cl'], ['el:Br', 'Br'], ['el:I', 'I'], ['el:B', 'B'], ['el:Si', 'Si'], ['|'],
      ['erase', '지우개 (원자·결합 지우기)'], ['undo', '되돌리기 (Ctrl+Z)'], ['redo', '다시 실행 (Ctrl+Y)'], ['clear', '모두 지우기']
    ];
    tools.forEach(t => {
      if (t[0] === '|') { const s = document.createElement('span'); s.className = 'mol-sep'; bar.appendChild(s); return; }
      const b = document.createElement('button');
      b.type = 'button'; b.title = t[1]; b.dataset.t = t[0];
      if (ICON[t[0]]) { b.innerHTML = ICON[t[0]]; b.classList.add('ico'); }
      else if (t[0] === 'clear') { b.textContent = '모두 지우기'; b.classList.add('txt'); }
      else { b.textContent = t[1]; b.classList.add('elem'); if (COLORS[t[1]]) b.style.color = COLORS[t[1]]; }
      b.onclick = () => this.pick(t[0]);
      bar.appendChild(b);
    });
    h.appendChild(bar);
    this.bar = bar;
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('class', 'mol-svg');
    h.appendChild(svg);
    this.svg = svg;
    const hint = document.createElement('div');
    hint.className = 'mol-hint';
    hint.textContent = '빈 곳 클릭: 탄소 · 원자 클릭: 가지 추가 · 원자에서 끌기: 방향 지정 · 결합 클릭: 차수 변경 · 사슬 도구로 끌기: 탄소 사슬 · Ctrl+Z 되돌리기 / Ctrl+Y 다시 실행';
    h.appendChild(hint);
    this.bindMouse();
    this.pick('bond:1');
    // Ctrl+Z 되돌리기, Ctrl+Y / Ctrl+Shift+Z 다시 실행 (그리기 화면이 보일 때, 글자 입력칸 밖에서)
    document.addEventListener('keydown', e => {
      if (!(e.ctrlKey || e.metaKey) || !this.host.offsetParent) return;
      const tg = e.target && e.target.tagName;
      if (tg === 'INPUT' || tg === 'TEXTAREA') return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) { e.preventDefault(); this.doUndo(); }
      else if (k === 'y' || (k === 'z' && e.shiftKey)) { e.preventDefault(); this.doRedo(); }
    });
  };

  P.pick = function (t) {
    if (t === 'undo') { this.doUndo(); return; }
    if (t === 'redo') { this.doRedo(); return; }
    if (t === 'clear') { this.save(); this.atoms = []; this.bonds = []; this.rings = []; this.changed(); return; }
    const p = t.split(':');
    if (p[0] === 'bond') this.tool = { kind: 'bond', order: +p[1] };
    else if (p[0] === 'ring') this.tool = { kind: 'ring', n: +p[1], ar: p[2] === 'ar' };
    else if (p[0] === 'el') this.tool = { kind: 'el', el: p[1] };
    else if (p[0] === 'erase') this.tool = { kind: 'erase' };
    else if (p[0] === 'chain') this.tool = { kind: 'chain' };
    this.bar.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.t === t));
  };

  /* ---------- 데이터 ---------- */
  P.snap = function () { return JSON.stringify({ a: this.atoms, b: this.bonds, r: this.rings, s: this.seq }); };
  P.load = function (str) {
    const d = JSON.parse(str);
    this.atoms = d.a; this.bonds = d.b; this.rings = d.r; this.seq = d.s;
  };
  P.save = function () {
    this.undo.push(this.snap());
    if (this.undo.length > 100) this.undo.shift();
    this.redo = [];
  };
  P.doUndo = function () {
    const s = this.undo.pop();
    if (!s) return;
    (this.redo = this.redo || []).push(this.snap());
    this.load(s);
    this.changed();
  };
  P.doRedo = function () {
    const s = (this.redo || []).pop();
    if (!s) return;
    this.undo.push(this.snap());
    this.load(s);
    this.changed();
  };
  P.changed = function () { this.render(); this.onChange(this.toSmiles()); };
  P.isEmpty = function () { return !this.atoms.length; };
  P.clear = function () { this.atoms = []; this.bonds = []; this.rings = []; this.undo = []; this.changed(); };

  P.atom = function (id) { return this.atoms.find(a => a.id === id); };
  P.addAtom = function (x, y, el) {
    const ex = this.atomNear(x, y, 0.25);
    if (ex) return ex;
    const a = { id: ++this.seq, el: el || 'C', x: x, y: y };
    this.atoms.push(a);
    return a;
  };
  P.bondBetween = function (a, b) { return this.bonds.find(x => (x.a === a && x.b === b) || (x.a === b && x.b === a)); };
  P.addBond = function (a, b, o) {
    if (a === b) return null;
    let bd = this.bondBetween(a, b);
    if (bd) return bd;
    bd = { a: a, b: b, o: o || 1 };
    this.bonds.push(bd);
    return bd;
  };
  P.neighbors = function (id) {
    const out = [];
    this.bonds.forEach(b => { if (b.a === id) out.push(b.b); else if (b.b === id) out.push(b.a); });
    return out;
  };
  P.atomNear = function (x, y, f) {
    let best = null, bd = (f || 0.4) * BL;
    this.atoms.forEach(a => { const d = Math.hypot(a.x - x, a.y - y); if (d < bd) { bd = d; best = a; } });
    return best;
  };
  P.bondNear = function (x, y) {
    let best = null, bd = 0.25 * BL;
    this.bonds.forEach(b => {
      const A = this.atom(b.a), B = this.atom(b.b);
      const dx = B.x - A.x, dy = B.y - A.y, L2 = dx * dx + dy * dy;
      let t = ((x - A.x) * dx + (y - A.y) * dy) / L2;
      if (t < 0.15 || t > 0.85) return;
      const d = Math.hypot(A.x + t * dx - x, A.y + t * dy - y);
      if (d < bd) { bd = d; best = b; }
    });
    return best;
  };
  P.removeAtom = function (id) {
    this.atoms = this.atoms.filter(a => a.id !== id);
    this.bonds = this.bonds.filter(b => b.a !== id && b.b !== id);
    this.cleanRings();
  };
  P.cleanRings = function () {
    this.rings = this.rings.filter(r => r.ids.every((id, i) => {
      const nx = r.ids[(i + 1) % r.ids.length];
      const b = this.bondBetween(id, nx);
      return b && b.o === 'ar';
    }));
  };

  // 원자에서 새 결합을 놓을 방향: 비어 있는 방향 중 가장 넓은 쪽
  P.freeAngle = function (a) {
    const nb = this.neighbors(a.id).map(id => this.atom(id));
    if (!nb.length) return -Math.PI / 6;
    const angs = nb.map(n => Math.atan2(n.y - a.y, n.x - a.x)).sort((p, q) => p - q);
    if (angs.length === 1) {
      const base = angs[0];
      const c1 = base + 2 * Math.PI / 3, c2 = base - 2 * Math.PI / 3;
      // 지그재그: 이웃의 이웃 반대편 쪽으로
      const n0 = nb[0], nn = this.neighbors(n0.id).filter(id => id !== a.id).map(id => this.atom(id))[0];
      if (nn) {
        const p1 = { x: a.x + Math.cos(c1) * BL, y: a.y + Math.sin(c1) * BL };
        const p2 = { x: a.x + Math.cos(c2) * BL, y: a.y + Math.sin(c2) * BL };
        return Math.hypot(p1.x - nn.x, p1.y - nn.y) > Math.hypot(p2.x - nn.x, p2.y - nn.y) ? c1 : c2;
      }
      return c1;
    }
    let best = 0, gap = -1;
    for (let i = 0; i < angs.length; i++) {
      const s = angs[i], e = i + 1 < angs.length ? angs[i + 1] : angs[0] + 2 * Math.PI;
      if (e - s > gap) { gap = e - s; best = s + (e - s) / 2; }
    }
    return best;
  };

  /* ---------- 마우스 ---------- */
  P.pos = function (e) {
    const r = this.svg.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  P.bindMouse = function () {
    let down = null;
    this.svg.addEventListener('mousedown', e => {
      e.preventDefault();
      const p = this.pos(e);
      down = { p: p, atom: this.atomNear(p.x, p.y), bond: null };
      if (!down.atom) down.bond = this.bondNear(p.x, p.y);
    });
    this.svg.addEventListener('mouseleave', () => this.hover(null));
    this.svg.addEventListener('mousemove', e => {
      if (!down) {
        const p = this.pos(e);
        const a = this.atomNear(p.x, p.y);
        this.hover(a ? { atom: a } : (this.bondNear(p.x, p.y) ? { bond: this.bondNear(p.x, p.y) } : null));
      }
      if (down && this.tool.kind === 'chain') {
        const p = this.pos(e);
        if (Math.hypot(p.x - down.p.x, p.y - down.p.y) < 0.3 * BL) { this.preview(null); return; }
        this.previewChain(this.chainPoints(down.atom || down.p, p));
        return;
      }
      if (!down || this.tool.kind !== 'bond' || !down.atom) { this.preview(null); return; }
      const p = this.pos(e);
      if (Math.hypot(p.x - down.p.x, p.y - down.p.y) < 0.3 * BL) { this.preview(null); return; }
      this.preview(down.atom, this.dragTarget(down.atom, p));
    });
    window.addEventListener('mouseup', e => {
      if (!down) return;
      const d = down; down = null;
      this.preview(null);
      const p = this.pos(e);
      const r = this.svg.getBoundingClientRect();
      if (e.clientX < r.left - 20 || e.clientX > r.right + 20 || e.clientY < r.top - 20 || e.clientY > r.bottom + 20) return;
      const dragged = Math.hypot(p.x - d.p.x, p.y - d.p.y) >= 0.3 * BL;
      this.save();
      if (dragged && d.atom && this.tool.kind === 'bond') this.dragBond(d.atom, p);
      else if (dragged && this.tool.kind === 'chain') this.makeChain(this.chainPoints(d.atom || d.p, p), d.atom);
      else this.click(d.p, d.atom, d.bond);
      this.changed();
    });
  };

  P.dragTarget = function (a, p) {
    const hit = this.atomNear(p.x, p.y);
    if (hit && hit !== a) return { x: hit.x, y: hit.y, atom: hit };
    let ang = Math.atan2(p.y - a.y, p.x - a.x);
    ang = Math.round(ang / (Math.PI / 6)) * (Math.PI / 6);
    return { x: a.x + Math.cos(ang) * BL, y: a.y + Math.sin(ang) * BL };
  };

  P.dragBond = function (a, p) {
    const t = this.dragTarget(a, p);
    const b = t.atom || this.addAtom(t.x, t.y, 'C');
    const bd = this.addBond(a.id, b.id, this.tool.order);
    if (bd) bd.o = this.tool.order;
  };

  P.click = function (p, atom, bond) {
    const T = this.tool;
    if (T.kind === 'erase') {
      if (atom) this.removeAtom(atom.id);
      else if (bond) { this.bonds = this.bonds.filter(b => b !== bond); this.cleanRings(); }
      return;
    }
    if (T.kind === 'el') {
      if (atom) atom.el = T.el;
      else if (!bond) this.addAtom(p.x, p.y, T.el);
      return;
    }
    if (T.kind === 'chain') {
      if (atom) {
        const ang = this.freeAngle(atom);
        const n = this.addAtom(atom.x + Math.cos(ang) * BL, atom.y + Math.sin(ang) * BL, 'C');
        this.addBond(atom.id, n.id, 1);
      } else if (!bond) this.addAtom(p.x, p.y, 'C');
      return;
    }
    if (T.kind === 'bond') {
      if (bond) {
        if (bond.o === T.order && T.order === 1) bond.o = 2;
        else if (bond.o === T.order) bond.o = T.order === 3 ? 1 : T.order + 1;
        else bond.o = T.order;
        this.cleanRings();
      } else if (atom) {
        const ang = this.freeAngle(atom);
        const n = this.addAtom(atom.x + Math.cos(ang) * BL, atom.y + Math.sin(ang) * BL, 'C');
        this.addBond(atom.id, n.id, T.order);
      } else {
        const a = this.addAtom(p.x, p.y, 'C');
        if (!this.atoms.some(x => x !== a)) return;
      }
      return;
    }
    if (T.kind === 'ring') {
      if (bond) this.ringOnBond(bond, T.n, T.ar);
      else if (atom) this.ringOnAtom(atom, T.n, T.ar);
      else this.ringAt(p.x, p.y, T.n, T.ar);
    }
  };

  /* ---------- 탄소 사슬 ---------- */
  // 시작점에서 끈 방향으로 지그재그 점들 (첫 점 = 시작점)
  P.chainPoints = function (start, p) {
    const sx = start.x, sy = start.y;
    let ang = Math.atan2(p.y - sy, p.x - sx);
    ang = Math.round(ang / (Math.PI / 6)) * (Math.PI / 6);
    const step = BL * Math.cos(Math.PI / 6);
    const n = Math.max(1, Math.min(30, Math.round(Math.hypot(p.x - sx, p.y - sy) / step)));
    // 마우스가 축의 어느 쪽에 있는지에 따라 지그재그 시작 방향
    const cross = Math.cos(ang) * (p.y - sy) - Math.sin(ang) * (p.x - sx);
    const side = cross >= 0 ? 1 : -1;
    const pts = [{ x: sx, y: sy }];
    for (let i = 1; i <= n; i++) {
      const a = ang + (i % 2 ? 1 : -1) * side * Math.PI / 6;
      const prev = pts[i - 1];
      pts.push({ x: prev.x + Math.cos(a) * BL, y: prev.y + Math.sin(a) * BL });
    }
    return pts;
  };
  P.makeChain = function (pts, startAtom) {
    let prev = startAtom || this.addAtom(pts[0].x, pts[0].y, 'C');
    for (let i = 1; i < pts.length; i++) {
      const a = this.addAtom(pts[i].x, pts[i].y, 'C');
      this.addBond(prev.id, a.id, 1);
      prev = a;
    }
  };
  P.previewChain = function (pts) {
    if (this.previewG) { this.previewG.remove(); this.previewG = null; }
    const g = document.createElementNS(NS, 'g');
    const pl = document.createElementNS(NS, 'polyline');
    pl.setAttribute('points', pts.map(p => p.x + ',' + p.y).join(' '));
    pl.setAttribute('class', 'mol-preview');
    pl.setAttribute('fill', 'none');
    g.appendChild(pl);
    const last = pts[pts.length - 1];
    const t = document.createElementNS(NS, 'text');
    t.setAttribute('x', last.x + 10); t.setAttribute('y', last.y - 10);
    t.setAttribute('class', 'mol-count');
    const fromAtom = !!this.atomNear(pts[0].x, pts[0].y, 0.05);
    t.textContent = (fromAtom ? '+' : '') + (pts.length - (fromAtom ? 1 : 0)) + 'C';
    g.appendChild(t);
    this.svg.appendChild(g);
    this.previewG = g;
  };

  /* ---------- 고리 ---------- */
  P.makeRing = function (pts, ar) {
    const ids = pts.map(pt => (pt.atom ? pt.atom : this.addAtom(pt.x, pt.y, 'C')).id);
    for (let i = 0; i < ids.length; i++) {
      const a = ids[i], b = ids[(i + 1) % ids.length];
      const ex = this.bondBetween(a, b);
      if (ex) { if (ar) ex.o = 'ar'; }
      else this.addBond(a, b, ar ? 'ar' : 1);
    }
    if (ar) this.rings.push({ ids: ids });
  };
  P.polygon = function (cx, cy, n, startAng, dir) {
    const R = BL / (2 * Math.sin(Math.PI / n));
    const pts = [];
    for (let k = 0; k < n; k++) {
      const ang = startAng + dir * k * 2 * Math.PI / n;
      pts.push({ x: cx + R * Math.cos(ang), y: cy + R * Math.sin(ang) });
    }
    return pts;
  };
  P.ringAt = function (x, y, n, ar) {
    const start = -Math.PI / 2 + (n % 2 ? 0 : Math.PI / n);
    this.makeRing(this.polygon(x, y, n, start, 1), ar);
  };
  P.ringOnBond = function (bond, n, ar) {
    const A = this.atom(bond.a), B = this.atom(bond.b);
    const mx = (A.x + B.x) / 2, my = (A.y + B.y) / 2;
    let nx = -(B.y - A.y) / BL, ny = (B.x - A.x) / BL;
    const L = Math.hypot(nx, ny); nx /= L; ny /= L;
    const ap = BL / (2 * Math.tan(Math.PI / n));
    // 이웃 원자들이 적은 쪽에 고리를 붙임
    const others = this.neighbors(A.id).concat(this.neighbors(B.id)).filter(id => id !== A.id && id !== B.id).map(id => this.atom(id));
    const score = s => others.reduce((t, o) => t + Math.hypot(o.x - (mx + s * nx * ap), o.y - (my + s * ny * ap)), 0);
    const sgn = !others.length || score(1) >= score(-1) ? 1 : -1;
    const cx = mx + sgn * nx * ap, cy = my + sgn * ny * ap;
    const aA = Math.atan2(A.y - cy, A.x - cx), aB = Math.atan2(B.y - cy, B.x - cx);
    let diff = aB - aA;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    const dir = diff > 0 ? 1 : -1;
    const pts = this.polygon(cx, cy, n, aA, dir);
    pts[0].atom = A; pts[1].atom = B;
    this.makeRing(pts, ar);
  };
  P.ringOnAtom = function (atom, n, ar) {
    const ang = this.neighbors(atom.id).length ? this.freeAngle(atom) : Math.PI / 2;
    const R = BL / (2 * Math.sin(Math.PI / n));
    const hasNb = this.neighbors(atom.id).length > 0;
    // 이웃이 있으면 결합 하나를 두고 고리를 매달고, 없으면 원자를 고리의 한 꼭짓점으로
    if (hasNb) {
      const nb = this.addAtom(atom.x + Math.cos(ang) * BL, atom.y + Math.sin(ang) * BL, 'C');
      this.addBond(atom.id, nb.id, 1);
      const cx = nb.x + Math.cos(ang) * R, cy = nb.y + Math.sin(ang) * R;
      const pts = this.polygon(cx, cy, n, ang + Math.PI, 1);
      pts[0].atom = nb;
      this.makeRing(pts, ar);
    } else {
      const cx = atom.x + Math.cos(ang) * R, cy = atom.y + Math.sin(ang) * R;
      const pts = this.polygon(cx, cy, n, ang + Math.PI, 1);
      pts[0].atom = atom;
      this.makeRing(pts, ar);
    }
  };

  /* ---------- 그리기 ---------- */
  P.hCount = function (a) {
    let v = 0, ar = 0;
    this.bonds.forEach(b => {
      if (b.a !== a.id && b.b !== a.id) return;
      if (b.o === 'ar') ar++; else v += b.o;
    });
    if (ar) v += ar === 1 ? 1 : ar === 2 ? 3 : 4; // 방향족: 결합 2개 = 1.5+1.5
    const val = VALENCE[a.el];
    return val ? Math.max(0, val - v) : 0;
  };
  P.el = function (tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    (parent || this.svg).appendChild(e);
    return e;
  };
  P.render = function () {
    const svg = this.svg;
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    this.previewG = null; this.hoverG = null;
    const shown = a => a.el !== 'C' || this.neighbors(a.id).length === 0;
    this.bonds.forEach(b => {
      const A = this.atom(b.a), B = this.atom(b.b);
      let x1 = A.x, y1 = A.y, x2 = B.x, y2 = B.y;
      const L = Math.hypot(x2 - x1, y2 - y1), ux = (x2 - x1) / L, uy = (y2 - y1) / L;
      if (shown(A)) { x1 += ux * 9; y1 += uy * 9; }
      if (shown(B)) { x2 -= ux * 9; y2 -= uy * 9; }
      const line = (dx, dy) => this.el('line', { x1: x1 + dx, y1: y1 + dy, x2: x2 + dx, y2: y2 + dy, class: 'mol-bond' });
      const px = -uy * 3.5, py = ux * 3.5;
      if (b.o === 2) { line(px, py); line(-px, -py); }
      else if (b.o === 3) { line(0, 0); line(px * 1.6, py * 1.6); line(-px * 1.6, -py * 1.6); }
      else line(0, 0);
    });
    this.rings.forEach(r => {
      const pts = r.ids.map(id => this.atom(id));
      const cx = pts.reduce((s, p) => s + p.x, 0) / pts.length, cy = pts.reduce((s, p) => s + p.y, 0) / pts.length;
      const R = BL / (2 * Math.tan(Math.PI / pts.length)) * 0.62;
      this.el('circle', { cx: cx, cy: cy, r: R, class: 'mol-arom' });
    });
    this.atoms.forEach(a => {
      if (!shown(a)) return;
      const h = this.hCount(a);
      const label = a.el + (h ? 'H' + (h > 1 ? h : '') : '');
      this.el('circle', { cx: a.x, cy: a.y, r: 10, class: 'mol-bg' });
      const t = this.el('text', { x: a.x, y: a.y + 5, class: 'mol-label', fill: COLORS[a.el] || '#111' });
      t.textContent = label;
    });
  };
  // 마우스를 올린 원자·결합 강조
  P.hover = function (h) {
    if (this.hoverG) { this.hoverG.remove(); this.hoverG = null; }
    if (!h) return;
    const g = document.createElementNS(NS, 'g');
    if (h.atom) {
      const c = document.createElementNS(NS, 'circle');
      c.setAttribute('cx', h.atom.x); c.setAttribute('cy', h.atom.y); c.setAttribute('r', 13);
      c.setAttribute('class', 'mol-hover');
      g.appendChild(c);
    } else if (h.bond) {
      const A = this.atom(h.bond.a), B = this.atom(h.bond.b);
      const l = document.createElementNS(NS, 'line');
      l.setAttribute('x1', A.x); l.setAttribute('y1', A.y); l.setAttribute('x2', B.x); l.setAttribute('y2', B.y);
      l.setAttribute('class', 'mol-hover-bond');
      g.appendChild(l);
    }
    this.svg.insertBefore(g, this.svg.firstChild);
    this.hoverG = g;
  };

  P.preview = function (a, t) {
    if (this.previewG) { this.previewG.remove(); this.previewG = null; }
    if (!a || !t) return;
    this.previewG = this.el('line', { x1: a.x, y1: a.y, x2: t.x, y2: t.y, class: 'mol-preview' });
  };

  /* ---------- SMILES ---------- */
  P.toSmiles = function () {
    if (!this.atoms.length) return '';
    const adj = {};
    this.atoms.forEach(a => (adj[a.id] = []));
    this.bonds.forEach(b => { adj[b.a].push({ n: b.b, b: b }); adj[b.b].push({ n: b.a, b: b }); });
    const arom = {};
    this.atoms.forEach(a => (arom[a.id] = AROM_OK.indexOf(a.el) >= 0 && adj[a.id].some(e => e.b.o === 'ar')));

    // 1단계: 깊이 우선 탐색으로 나무 결합 / 고리 닫힘 결합 구분
    const visited = {}, tree = new Set(), order = [];
    const dfs = (id, from) => {
      visited[id] = true; order.push(id);
      adj[id].forEach(e => {
        if (e.b === from) return;
        if (!visited[e.n]) { tree.add(e.b); dfs(e.n, e.b); }
      });
    };
    const comps = [];
    const sorted = this.atoms.slice().sort((p, q) => adj[p.id].length - adj[q.id].length);
    sorted.forEach(a => { if (!visited[a.id]) { comps.push(a.id); dfs(a.id, null); } });
    const closures = this.bonds.filter(b => !tree.has(b));

    // 2단계: 쓰기
    const written = {}, ringNum = new Map(), free = [];
    let nextNum = 1;
    const takeNum = () => (free.length ? free.sort((p, q) => p - q).shift() : nextNum++);
    const bsym = (b) => {
      if (b.o === 2) return '=';
      if (b.o === 3) return '#';
      if (b.o === 'ar') return arom[b.a] && arom[b.b] ? '' : '';
      return arom[b.a] && arom[b.b] ? '-' : '';
    };
    const asym = (a) => {
      if (arom[a.id]) return a.el.toLowerCase();
      if (ORGANIC.indexOf(a.el) >= 0) return a.el;
      const h = this.hCount(a);
      return '[' + a.el + (h ? 'H' + (h > 1 ? h : '') : '') + ']';
    };
    const numStr = n => (n < 10 ? String(n) : '%' + n);
    const write = (id, from) => {
      written[id] = true;
      const a = this.atom(id);
      let s = asym(a);
      closures.forEach(b => {
        if (b.a !== id && b.b !== id) return;
        const other = b.a === id ? b.b : b.a;
        if (written[other] && ringNum.has(b)) {
          const n = ringNum.get(b); ringNum.delete(b); free.push(n);
          s += numStr(n);
        } else if (!written[other]) {
          const n = takeNum(); ringNum.set(b, n);
          s += bsym(b) + numStr(n);
        }
      });
      const kids = adj[id].filter(e => e.b !== from && tree.has(e.b) && !written[e.n]);
      kids.forEach((e, i) => {
        if (written[e.n]) return;
        const sub = bsym(e.b) + write(e.n, e.b);
        s += i < kids.length - 1 ? '(' + sub + ')' : sub;
      });
      return s;
    };
    return comps.map(id => write(id, null)).join('.');
  };

  window.MolEditor = MolEditor;
})();
