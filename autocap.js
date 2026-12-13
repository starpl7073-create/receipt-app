// 자동 촬영 (신분증 찍기처럼): 카메라 화면에서 영수증 테두리를 잡아 보여 주고,
// 네 모서리·기울기·흔들림·밝기·초점·글자 크기가 글자를 읽을 만큼 괜찮을 때만 저절로 찍는다. 기준은 느슨/보통/꼼꼼 (기본 보통).
// 안 맞으면 절대 저절로 찍지 않고, 오래 걸리면 '수동 찍기' 버튼을 깜빡여 사용자가 직접 누르게 한다.
// 사진첩 사진은 같은 검사(흐림·잘림·어두움)로 경고만 띄운다. 인식 과정(photofix·ocr)은 건드리지 않는다.
const AutoCap = (() => {
  // ===== 기준 =====
  // minPx: 영수증 가로(짧은 변)가 실제 사진에서 이만큼 픽셀은 돼야 글자가 읽힘 (영수증 폭 ≈ 글자 27칸, 글자 높이 25px 이상)
  // glare: 빛 반사 허용 비율, hold: 이만큼(ms) 계속 괜찮아야 찍음(흔들림 방지)
  const PRESETS = {
    loose:  { loose: true, fill: 0.50, tilt: 15, keystone: 0.75, sharp: 0.60, motion: 0.025, hold: 600, margin: 0.010, minPx: 600, glare: 0.25 },
    normal: { fill: 0.60, tilt: 10, keystone: 0.82, sharp: 0.66, motion: 0.016, hold: 900, margin: 0.015, minPx: 720, glare: 0.18 },
    strict: { fill: 0.68, tilt: 6,  keystone: 0.88, sharp: 0.71, motion: 0.010, hold: 1200, margin: 0.020, minPx: 850, glare: 0.12 },
  };
  // 시간이 지나도 저절로 찍지 않는다. hintSec 지나면 '수동 찍기' 버튼을 깜빡여 알려 줌
  const DEF = { preset: 'normal', auto: true, hintSec: 7 };
  const KEY = 'autocap2';   // 기준을 깐깐하게 바꾸면서 새 이름 (예전 '느슨' 설정은 버림)
  const prefs = () => { try { return { ...DEF, ...(JSON.parse(localStorage.getItem(KEY) || '{}')) }; } catch (e) { return { ...DEF }; } };
  const savePrefs = p => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch (e) {} };

  // ===== 그림 분석 (순수 계산) =====
  function grayOf(src, sx, sy, sw, sh, maxSide, minCh) {
    const k = Math.min(1, maxSide / Math.max(sw, sh)), w = Math.max(1, Math.round(sw * k)), h = Math.max(1, Math.round(sh * k));
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(w, h) : Object.assign(document.createElement('canvas'), { width: w, height: h });
    const x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, sx, sy, sw, sh, 0, 0, w, h);
    const px = x.getImageData(0, 0, w, h).data, g = new Float32Array(w * h);
    if (minCh) for (let i = 0; i < w * h; i++) g[i] = Math.min(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]);
    else for (let i = 0; i < w * h; i++) g[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;
    return { g, w, h };
  }
  function otsu(g) {
    const hist = new Float64Array(256);
    for (let i = 0; i < g.length; i++) hist[Math.max(0, Math.min(255, g[i] | 0))]++;
    let sumAll = 0; for (let t = 0; t < 256; t++) sumAll += t * hist[t];
    let wb = 0, sb = 0, best = -1, th = 128;
    for (let t = 0; t < 256; t++) {
      wb += hist[t]; if (!wb || wb === g.length) continue;
      sb += t * hist[t];
      const mb = sb / wb, mf = (sumAll - sb) / (g.length - wb), v = wb * (g.length - wb) * (mb - mf) ** 2;
      if (v > best) { best = v; th = t; }
    }
    return th;
  }
  function morph(m, w, h, r, isMax) {   // 정사각 최대/최소 (가장자리는 안쪽만)
    let src = m, out;
    for (let pass = 0; pass < 2; pass++) {
      out = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let v = isMax ? 0 : 1;
        for (let d = -r; d <= r; d++) {
          const xx = pass ? x : x + d, yy = pass ? y + d : y;
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const s = src[yy * w + xx];
          if (isMax ? s : !s) { v = isMax ? 1 : 0; break; }
        }
        out[y * w + x] = v;
      }
      src = out;
    }
    return out;
  }
  // ---- 사각형 맞추기 도우미 ----
  function hull(P) {   // 볼록 껍질 (단조 사슬), P: [[x,y]...]
    P = P.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
    for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  const area4 = q => { let s = 0; for (let i = 0; i < 4; i++) { const p = q[i], r = q[(i + 1) % 4]; s += p[0] * r[1] - r[0] * p[1]; } return Math.abs(s) / 2; };
  // 껍질 위 네 점 중 넓이가 가장 큰 사각형 (한 꼭짓점씩 옮기며 키우기)
  function maxQuad(H) {
    const n = H.length; if (n < 4) return null;
    let id = [0, n >> 2, n >> 1, (3 * n) >> 2], best = area4(id.map(i => H[i]));
    // 시작점 여러 개 시도
    for (let s = 0; s < n; s += Math.max(1, n >> 4)) {
      let cur = [s, (s + (n >> 2)) % n, (s + (n >> 1)) % n, (s + ((3 * n) >> 2)) % n].sort((a, b) => a - b), a = area4(cur.map(i => H[i]));
      for (let it = 0, moved = true; it < 20 && moved; it++) {
        moved = false;
        for (let k = 0; k < 4; k++) {
          const lo = cur[(k + 3) % 4], hi = cur[(k + 1) % 4];
          for (let j = (lo + 1) % n; j !== hi; j = (j + 1) % n) {
            const t = cur.slice(); t[k] = j; const v = area4(t.map(i => H[i]));
            if (v > a + 1e-9) { a = v; cur = t; moved = true; }
          }
        }
      }
      if (a > best) { best = a; id = cur; }
    }
    return id.map(i => H[i]);
  }
  // 각 변 근처의 경계점으로 직선을 다시 맞추고 서로 만나는 점을 모서리로 (둥글거나 접힌 모서리, 손가락에 강함)
  function refine(q, B) {
    const L = [];
    for (let k = 0; k < 4; k++) {
      const a = q[k], b = q[(k + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1, nx = -dy / len, ny = dx / len;
      let pts = [];
      for (const p of B) {
        const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (len * len);
        if (t < 0.15 || t > 0.85) continue;
        const d = (p[0] - a[0]) * nx + (p[1] - a[1]) * ny;
        if (Math.abs(d) < Math.max(2, len * 0.03)) pts.push(p);
      }
      if (pts.length < 6) { L.push(null); continue; }
      // 총 최소제곱 직선 (두 번: 멀리 떨어진 점 빼고 다시)
      let line = null;
      for (let r = 0; r < 2; r++) {
        let mx = 0, my = 0; for (const p of pts) { mx += p[0]; my += p[1]; } mx /= pts.length; my /= pts.length;
        let sxx = 0, sxy = 0, syy = 0; for (const p of pts) { const u = p[0] - mx, v = p[1] - my; sxx += u * u; sxy += u * v; syy += v * v; }
        const th = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(th), uy = Math.sin(th);
        line = { mx, my, ux, uy };
        if (r === 0) { const ds = pts.map(p => Math.abs((p[0] - mx) * -uy + (p[1] - my) * ux)), srt = ds.slice().sort((x, y) => x - y), cut = Math.max(1, srt[Math.floor(srt.length * 0.8)]) * 1.5; const keep = pts.filter((p, i) => ds[i] <= cut); if (keep.length >= 6) pts = keep; }
      }
      L.push(line);
    }
    const out = [];
    for (let k = 0; k < 4; k++) {
      const l1 = L[(k + 3) % 4], l2 = L[k];
      if (!l1 || !l2) { out.push(q[k]); continue; }
      const det = l1.ux * -l2.uy - l1.uy * -l2.ux;
      if (Math.abs(det) < 0.2) { out.push(q[k]); continue; }   // 거의 평행이면 그대로
      const rx = l2.mx - l1.mx, ry = l2.my - l1.my, t = (rx * -l2.uy - ry * -l2.ux) / det;
      const p = [l1.mx + t * l1.ux, l1.my + t * l1.uy];
      out.push(Math.hypot(p[0] - q[k][0], p[1] - q[k][1]) < 0.15 * Math.sqrt(area4(q)) ? p : q[k]);
    }
    return out;
  }
  // 덩어리 하나 → 모양 정보
  function blobOf(m, w, h) {
    const lab = new Int32Array(w * h), st = new Int32Array(w * h);
    let best = 0, bid = 0, nid = 0;
    for (let i = 0; i < w * h; i++) {
      if (!m[i] || lab[i]) continue;
      nid++; let sp = 0, n = 0; st[sp++] = i; lab[i] = nid;
      while (sp) {
        const p = st[--sp], x = p % w, y = (p / w) | 0; n++;
        if (x > 0 && m[p - 1] && !lab[p - 1]) { lab[p - 1] = nid; st[sp++] = p - 1; }
        if (x < w - 1 && m[p + 1] && !lab[p + 1]) { lab[p + 1] = nid; st[sp++] = p + 1; }
        if (y > 0 && m[p - w] && !lab[p - w]) { lab[p - w] = nid; st[sp++] = p - w; }
        if (y < h - 1 && m[p + w] && !lab[p + w]) { lab[p + w] = nid; st[sp++] = p + w; }
      }
      if (n > best) { best = n; bid = nid; }
    }
    if (!bid) return null;
    const mask = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) mask[i] = lab[i] === bid ? 1 : 0;
    // 구멍 메우기 (글자·로고 때문에 생긴 빈 곳): 바깥에서 닿지 않는 빈칸은 종이
    const out = new Uint8Array(w * h); let sp = 0;
    const push = i => { if (!mask[i] && !out[i]) { out[i] = 1; st[sp++] = i; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); } for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (sp) { const p = st[--sp], x = p % w, y = (p / w) | 0; if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (y > 0) push(p - w); if (y < h - 1) push(p + w); }
    let n = 0; for (let i = 0; i < w * h; i++) if (!out[i]) { mask[i] = 1; n++; }
    return { mask, n };
  }
  function shape(G, mask, n) {
    const { g, w, h } = G;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, sum = 0, glare = 0; const B = [];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (!mask[i]) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      sum += g[i]; if (g[i] >= 250) glare++;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) B.push([x + 0.5, y + 0.5]);
    }
    const Hh = hull(B); let q = maxQuad(Hh); if (!q) return null;
    q = refine(q, B);
    // 시계 방향 + 왼쪽 위부터
    const cx = q.reduce((s, p) => s + p[0], 0) / 4, cy = q.reduce((s, p) => s + p[1], 0) / 4;
    q.sort((a, b) => Math.atan2(a[1] - cy, a[0] - cx) - Math.atan2(b[1] - cy, b[0] - cx));
    let s0 = 0, bs = 1e18; q.forEach((p, i) => { const v = p[0] + p[1]; if (v < bs) { bs = v; s0 = i; } });
    q = [0, 1, 2, 3].map(i => q[(s0 + i) % 4]);
    const qa = area4(q);
    const quad = q.map(p => [Math.min(1, Math.max(0, p[0] / w)), Math.min(1, Math.max(0, p[1] / h))]);
    const d = (p, r) => Math.hypot((p[0] - r[0]) * w, (p[1] - r[1]) * h);
    const top = d(quad[0], quad[1]), bot = d(quad[3], quad[2]), lef = d(quad[0], quad[3]), rig = d(quad[1], quad[2]);
    // 가로 변: 짧은 쪽 두 변 (세로로 긴 영수증 기준). 기울기는 가로 변이 수평에서 벗어난 정도 (90° 넘게 누운 건 짧은 변 기준)
    const ang = (p, r) => { let a = Math.atan2((r[1] - p[1]) * h, (r[0] - p[0]) * w) * 180 / Math.PI; a = Math.abs(a) % 180; return Math.min(a, 180 - a); };
    const horiz = (top + bot) <= (lef + rig) ? [[quad[0], quad[1]], [quad[3], quad[2]]] : [[quad[0], quad[3]], [quad[1], quad[2]]];
    const tilt = Math.max(ang(...horiz[0]), ang(...horiz[1]));
    return {
      mask, mw: w, mh: h, quad, frac: n / (w * h), rect: qa ? Math.min(1, n / qa) : 0,
      box: [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h],
      touch: { t: y0 <= 1, b: y1 >= h - 2, l: x0 <= 1, r: x1 >= w - 2 },
      tilt, keystone: Math.min(Math.min(top, bot) / Math.max(top, bot, 1), Math.min(lef, rig) / Math.max(lef, rig, 1)),
      aspect: Math.max((top + bot) / 2, (lef + rig) / 2) / Math.max(1, Math.min((top + bot) / 2, (lef + rig) / 2)),
      bright: sum / n, glare: glare / n, sq: qa ? Math.min(1, n / qa) : 0,
    };
  }
  // 회색조 닫기 (밝은 종이 위 어두운 글자를 지움): 최대 → 최소
  function gclose(g, w, h, r) {
    const pass = (src, horiz, isMax) => { const o = new Float32Array(w * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = isMax ? -1 : 1e9;
        for (let d = -r; d <= r; d++) { const xx = horiz ? x + d : x, yy = horiz ? y : y + d; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const s = src[yy * w + xx]; if (isMax ? s > v : s < v) v = s; }
        o[y * w + x] = v; } return o; };
    return pass(pass(pass(pass(g, true, true), false, true), true, false), false, false);
  }
  // 가운데에서 시작해 이웃과 밝기 차이가 작으면 넓혀 가기 (조명 그라데이션에 강함, 종이 테두리의 밝기 계단에서 멈춤)
  function grow(c, w, h, seed, tol) {
    const m = new Uint8Array(w * h), st = new Int32Array(w * h); let sp = 0, n = 0;
    m[seed] = 1; st[sp++] = seed;
    while (sp) { const p = st[--sp], x = p % w, y = (p / w) | 0, v = c[p]; n++;
      const tryq = q => { if (!m[q] && Math.abs(c[q] - v) < tol) { m[q] = 1; st[sp++] = q; } };
      if (x > 0) tryq(p - 1); if (x < w - 1) tryq(p + 1); if (y > 0) tryq(p - w); if (y < h - 1) tryq(p + w); }
    return { m, n };
  }
  // 종이(영수증) 찾기: 밝기 기준을 여러 단계로 나눠 보고, 사각형에 가깝고 화면 가장자리에 덜 붙은 덩어리 중 가장 큰 것을 고름
  // (그림자 진 종이는 낮은 기준에서, 밝은 책상 위 종이는 높은 기준에서 잡힘)
  function findPaper(G) {
    const { g, w, h } = G, N = w * h;
    const ths = new Set([otsu(g)]);
    for (let t = 60; t <= 245; t += 18) ths.add(t);
    const cands = [], masks = [];
    for (const th of ths) {
      let m = new Uint8Array(N), on = 0; for (let i = 0; i < N; i++) if (g[i] > th) { m[i] = 1; on++; }
      if (on < N * 0.04 || on > N * 0.95) continue;   // 너무 적거나 화면 전체면 볼 필요 없음
      if (masks.length && Math.abs(on - masks[masks.length - 1][3]) < N * 0.01) continue;   // 앞 기준과 거의 같음
      masks.push([th, m, true, on]);
    }
    // 넓혀 가기 후보: 글자를 지운 그림에서, 가운데 부근 밝은 점 몇 곳에서 시작
    const cl = gclose(g, w, h, Math.max(2, Math.round(Math.min(w, h) / 50)));
    const seeds = [];
    for (const [fx, fy] of [[.5, .5], [.5, .38], [.5, .62], [.4, .5], [.6, .5]]) { const x = Math.round(fx * (w - 1)), y = Math.round(fy * (h - 1)); seeds.push(y * w + x); }
    for (const tol of [5, 9]) { const done = []; for (const sd of seeds) {
      if (done.some(m => m[sd])) continue;   // 이미 같은 덩어리
      const r = grow(cl, w, h, sd, tol); done.push(r.m); if (r.n < N * 0.04 || r.n > N * 0.95) continue;
      masks.push([tol, r.m, false]);
    } }
    for (const [th, m0, isTh] of masks) {
      let m = m0;
      m = morph(morph(m, w, h, 2, true), w, h, 2, false);   // 닫기 (글자 사이 메움)
      m = morph(morph(m, w, h, 1, false), w, h, 1, true);   // 열기 (가는 잡티·배경 무늬 연결 끊기)
      const b = blobOf(m, w, h); if (!b || b.n < N * 0.04) continue;
      // 빠른 1차 점수: 볼록 껍질 대비 채움(사각형이면 1에 가까움), 가장자리 닿은 수
      let x0 = w, y0 = h, x1 = 0, y1 = 0; const B = [];
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!b.mask[i]) continue; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !b.mask[i - 1] || !b.mask[i + 1] || !b.mask[i - w] || !b.mask[i + w]) B.push([x + .5, y + .5]); }
      const Hh = hull(B); let ha = 0; for (let i = 0; i < Hh.length; i++) { const p = Hh[i], r = Hh[(i + 1) % Hh.length]; ha += p[0] * r[1] - r[0] * p[1]; } ha = Math.abs(ha) / 2;
      const nt = (y0 <= 1) + (y1 >= h - 2) + (x0 <= 1) + (x1 >= w - 2), frac = b.n / N;
      cands.push({ th, isTh, b, solid: ha ? b.n / ha : 0, nt, frac });
    }
    if (!cands.length) return null;
    const good = c => c.solid > 0.9 && c.nt <= 1 && c.frac < 0.92;
    const pre = cands.filter(good).sort((a, b) => b.frac - a.frac);
    const pick = (pre.length ? pre : cands.slice().sort((a, b) => (b.solid * (b.nt >= 3 ? .3 : 1)) - (a.solid * (a.nt >= 3 ? .3 : 1)))).slice(0, 2);
    let best = null, bs = -1;
    for (const c of pick) {
      const s = shape(G, c.b.mask, c.b.n); if (!s) continue;
      const score = (s.rect > 0.88 ? 1 : s.rect) * s.frac;
      if (score > bs) { bs = score; best = s; }
    }
    return best;
  }
  // 초점: 3x3 흐림을 한 번 더 했을 때 가장자리(라플라시안)가 얼마나 줄어드는지.
  // 또렷한 사진은 많이 줄고(값 큼), 이미 흐린 사진은 별로 안 줄어듦(값 작음). 글자 양과 거의 무관.
  function sharpness(G) {
    const { g, w, h } = G;
    if (w < 8 || h < 8) return { sharp: 0, edge: 0 };
    const b = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      let s = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) s += g[(y + dy) * w + x + dx];
      b[y * w + x] = s / 9;
    }
    // 강한 가장자리(상위 2%)만 비교: 빈 종이 부분의 잡티에 덜 휘둘리게 (정렬 대신 칸 세기로 빠르게)
    const H1 = new Uint32Array(1025), H2 = new Uint32Array(1025), S1 = new Float64Array(1025), S2 = new Float64Array(1025);
    for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
      const i = y * w + x;
      const v1 = Math.abs(4 * g[i] - g[i - 1] - g[i + 1] - g[i - w] - g[i + w]), v2 = Math.abs(4 * b[i] - b[i - 1] - b[i + 1] - b[i - w] - b[i + w]);
      const k1 = Math.min(1024, v1 | 0), k2 = Math.min(1024, v2 | 0);
      H1[k1]++; S1[k1] += v1; H2[k2]++; S2[k2] += v2;
    }
    const total = (w - 4) * (h - 4), n = Math.max(1, Math.floor(total * 0.02));
    const top = (H, S) => { let c = 0, s = 0; for (let k = 1024; k >= 0 && c < n; k--) { const take = Math.min(H[k], n - c); if (H[k]) s += S[k] * take / H[k]; c += take; } return s / n; };
    const e1 = top(H1, S1), e2 = top(H2, S2);
    return { sharp: e1 > 1 ? 1 - e2 / e1 : 0, edge: e1 };
  }
  // 가장자리에 글자가 걸쳐 있는지 (잘린 글자 줄): 종이 위의 가장자리 띠에서 글자 점이 있는 칸의 비율
  // 배경(나뭇결·책상 무늬)은 종이 마스크로 뺀다. 종이가 가장자리까지 이어져도 빈 여백이면 잘린 게 아님
  function edgeInk(G, paper) {
    const { g, w, h } = G, ii = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; ii[(y + 1) * (w + 1) + x + 1] = ii[y * (w + 1) + x + 1] + row; } }
    const r = 6, bh = Math.max(3, Math.round(h * 0.012)), bw = Math.max(3, Math.round(w * 0.012));
    const onPaper = (x, y) => !paper || paper.mask[Math.min(paper.mh - 1, (y * paper.mh / h) | 0) * paper.mw + Math.min(paper.mw - 1, (x * paper.mw / w) | 0)];
    const isInk = (x, y) => {
      const x0 = Math.max(0, x - r), x1 = Math.min(w, x + r + 1), y0 = Math.max(0, y - r), y1 = Math.min(h, y + r + 1);
      const mean = (ii[y1 * (w + 1) + x1] - ii[y0 * (w + 1) + x1] - ii[y1 * (w + 1) + x0] + ii[y0 * (w + 1) + x0]) / ((y1 - y0) * (x1 - x0));
      return g[y * w + x] < mean - 25 && mean > 110;
    };
    // 가로 띠(위·아래): 열마다 / 세로 띠(왼·오른): 행마다
    const band = (n, len, at) => { let pap = 0, ink = 0;
      for (let i = 0; i < len; i++) { let p = false, k = false; for (let j = 0; j < n && !k; j++) { const [x, y] = at(i, j); if (!onPaper(x, y)) continue; p = true; if (isInk(x, y)) k = true; } if (p) pap++; if (k) ink++; }
      return pap >= len * 0.1 ? ink / len : 0; };
    return { top: band(bh, w, (i, j) => [i, j]), bottom: band(bh, w, (i, j) => [i, h - 1 - j]), left: band(bw, h, (i, j) => [j, i]), right: band(bw, h, (i, j) => [w - 1 - j, i]) };
  }  // 사진 한 장 검사 (사진첩 사진·찍은 사진 공통)
  function analyze(src) {
    const W = src.width || src.videoWidth || src.naturalWidth, H = src.height || src.videoHeight || src.naturalHeight;
    const paper = findPaper(grayOf(src, 0, 0, W, H, 200, true));
    let sx = 0, sy = 0, sw = W, sh = H;
    if (paper && paper.frac > 0.08) { sx = paper.box[0] * W; sy = paper.box[1] * H; sw = (paper.box[2] - paper.box[0]) * W; sh = (paper.box[3] - paper.box[1]) * H; }
    // 초점은 종이 부분을 고정 크기(긴 변 700 이하)로 보고 잰다
    const k = Math.min(1, 700 / Math.max(sw, sh));
    const s = sharpness(grayOf(src, sx, sy, sw, sh, Math.max(sw, sh) * k));
    const ink = edgeInk(grayOf(src, 0, 0, W, H, 700), paper && paper.frac < 0.97 ? paper : null);
    return { paper, ...s, ink, W, H };
  }
  // 사진첩 사진 경고 (인식 결과·통과 여부는 바꾸지 않고 경고만).
  // 잘림은 배경 무늬(나뭇결·격자 매트)에 잘 속아서, 상호나 합계를 못 찾았을 때만 같이 본다 (실제 영수증 69장으로 확인)
  function libraryWarnings(a, r) {
    const out = [], p = a.paper, ink = a.ink || {};
    if (a.edge > 8 && a.sharp < 0.55) out.push(['warn', '사진이 흐려 보여요 — 글자가 틀리게 읽혔을 수 있어요', 'photoBlur']);
    if (r && ((!r.store && ink.top > 0.12) || (r.total == null && ink.bottom > 0.12))) out.push(['warn', '영수증 위나 아래가 잘렸을 수 있어요 — 다시 찍으면 더 잘 읽혀요', 'photoCut']);
    if (p && p.bright < 85) out.push(['warn', '사진이 어두워요', 'photoDark']);
    return out;
  }
  // ===== 카메라 화면 =====
  const TX = {
    ko: { none: '영수증을 화면 안에 놓아 주세요', cut: '네 모서리가 다 보이게 조금 멀리서', small: '조금 더 가까이', dark: '너무 어두워요 — 밝은 곳에서', glare: '빛 반사가 있어요 — 각도를 조금 바꿔 주세요',
      tilt: '폰을 영수증과 나란히 들어 주세요', move: '잠깐 멈춰 주세요', blur: '초점 맞추는 중…', hold: '그대로 계세요…', long: '긴 영수증이면 조금 멀리서 전체가 들어오게 — 안 되면 수동 찍기를 눌러 주세요',
      res: '글자가 작아요 — 조금 더 가까이', hint: '잘 안 되면 아래 수동 찍기를 눌러 주세요',
      shot: '찍었어요', shutter: '수동 찍기', close: '닫기', basic: '폰 기본 카메라', settings: '자동 촬영 기준', loose: '느슨하게', normal: '보통', strict: '꼼꼼하게',
      auto: '글자가 읽힐 만큼 맞으면 자동으로 찍기', noCam: '카메라를 열 수 없어요. 아래 "폰 기본 카메라"로 찍어 주세요.' },
    en: { none: 'Place the receipt in the frame', cut: 'Move back so all four corners show', small: 'Move a little closer', dark: 'Too dark — find more light', glare: 'Glare — tilt the phone slightly',
      tilt: 'Hold the phone parallel to the receipt', move: 'Hold still', blur: 'Focusing…', hold: 'Hold it there…', long: 'Long receipt: step back to fit it all, or tap Manual',
      res: 'Text too small — move closer', hint: 'Having trouble? Tap Manual below',
      shot: 'Captured', shutter: 'Manual', close: 'Close', basic: 'Phone camera', settings: 'Auto-capture strictness', loose: 'Relaxed', normal: 'Normal', strict: 'Strict',
      auto: 'Shoot automatically when text is readable', noCam: 'Cannot open the camera. Use "Phone camera" below.' },
  };
  const tx = (k, ...a) => { const L = (typeof I18N !== 'undefined' && I18N.lang === 'ko') ? 'ko' : (typeof I18N !== 'undefined' ? 'en' : 'ko'); const v = TX[L][k] ?? TX.ko[k]; return typeof v === 'function' ? v(...a) : v; };

  // 한 장면 판정 → [모두 괜찮은지, 안내 문구 코드, 긴 영수증인지]
  // 느슨하게: 모서리가 화면 밖이어도 가장자리에 걸린 글자가 없으면(빈 여백만 잘림) 괜찮다고 봄
  function judge(a, P, prev) {
    const p = a.paper, ink = a.ink || { top: 0, bottom: 0, left: 0, right: 0 };
    if (!p || p.frac < 0.05 || p.rect < 0.6) return [false, 'none', false];
    const long = p.aspect > 3 || (p.touch.t && p.touch.b && !p.touch.l && !p.touch.r);
    const corners = p.quad.every(([x, y]) => x > P.margin && x < 1 - P.margin && y > P.margin && y < 1 - P.margin) && !Object.values(p.touch).some(Boolean);
    const textCut = Math.max(ink.top, ink.bottom, ink.left, ink.right) > 0.12;
    if (!corners && (!P.loose || textCut || p.frac > 0.95)) return [false, long ? 'long' : 'cut', long];
    const fill = Math.max(p.box[2] - p.box[0], p.box[3] - p.box[1]);
    if (fill < P.fill) return [false, 'small', long];
    // 실제 사진 해상도에서 영수증 폭(짧은 변)이 충분한지: 글자가 너무 작으면 못 읽음
    const pw = (p.box[2] - p.box[0]) * (a.W || 0), ph = (p.box[3] - p.box[1]) * (a.H || 0);
    // 카메라 화질이 낮은 폰은 기준을 화면 짧은 변의 75%까지 낮춤 (아예 못 찍는 일 없게)
    if (a.W && Math.min(pw, ph) < Math.min(P.minPx, 0.75 * Math.min(a.W, a.H))) return [false, 'res', long];
    if (p.bright < 90) return [false, 'dark', long];
    if (p.glare > (P.glare ?? 0.35)) return [false, 'glare', long];
    if (corners && (p.tilt > P.tilt || p.keystone < P.keystone)) return [false, 'tilt', long];
    if (prev && prev.paper) {
      const mv = p.quad.reduce((s, q, i) => s + Math.hypot(q[0] - prev.paper.quad[i][0], q[1] - prev.paper.quad[i][1]), 0) / 4;
      if (mv > P.motion) return [false, 'move', long];
    }
    if (a.sharp < P.sharp || a.edge < 12) return [false, 'blur', long];
    return [true, 'hold', long];
  }
  let ui = null;
  function css() {
    if (document.getElementById('acCss')) return;
    const s = document.createElement('style'); s.id = 'acCss';
    s.textContent = `#ac{position:fixed;inset:0;z-index:50;background:#000;display:flex;flex-direction:column;color:#fff}
#ac .vw{position:relative;flex:1;overflow:hidden}#ac video,#ac canvas.ov{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
#ac .msg{position:absolute;left:12px;right:12px;top:calc(12px + env(safe-area-inset-top));text-align:center;font-weight:700;font-size:17px;background:#000a;border-radius:12px;padding:10px}
#ac .bot{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:14px 16px calc(14px + env(safe-area-inset-bottom));background:#000}
#ac .bot button,#ac .bot label{min-height:44px;background:#ffffff1f;color:#fff;border:1px solid #ffffff44;border-radius:12px;padding:0 12px;font-size:14px;display:flex;align-items:center;cursor:pointer}
#ac .bot label input{display:none}
#ac .sh{width:74px;height:74px;min-height:74px!important;border-radius:50%!important;background:#fff!important;border:5px solid #00463c!important;padding:0!important;justify-content:center;color:#00463c!important;font-weight:800}
#ac .sh{font-size:13px;line-height:1.15;text-align:center}
#ac .sh.ok{border-color:#7fdc9f!important}
#ac .sh.nudge{animation:acPulse 1.1s ease-in-out infinite;border-color:#ffcf5a!important}
@keyframes acPulse{0%,100%{transform:scale(1);box-shadow:0 0 0 0 #ffcf5a99}50%{transform:scale(1.08);box-shadow:0 0 0 12px #ffcf5a00}}
#ac .set{position:absolute;left:12px;right:12px;bottom:12px;background:#111e;border-radius:14px;padding:12px;font-size:14px}
#ac .set .seg{display:flex;gap:6px;margin:8px 0}#ac .set .seg button{flex:1;min-height:38px;background:#ffffff14;color:#fff;border:1px solid #ffffff44;border-radius:10px}
#ac .set .seg button.on{background:#00463c;border-color:#7fdc9f;font-weight:700}#ac .set label{display:flex;gap:8px;align-items:center;margin-top:6px}
#ac .flash{position:absolute;inset:0;background:#fff;opacity:0;pointer-events:none;transition:opacity .25s}`;
    document.head.appendChild(s);
  }
  function drawSettings(box) {
    const p = prefs();
    box.innerHTML = `<b>${tx('settings')}</b><div class="seg">${['loose', 'normal', 'strict'].map(k => `<button type="button" data-p="${k}" class="${p.preset === k ? 'on' : ''}">${tx(k)}</button>`).join('')}</div>
      <label><input type="checkbox" id="acAuto" ${p.auto ? 'checked' : ''}> ${tx('auto')}</label>`;
  }

  // 카메라 열기. onShot(file, info) 로 찍은 사진을 넘김. 카메라를 못 열면 false
  async function open(onShot, basicInput) {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return false;
    css(); close();
    const root = document.createElement('div'); root.id = 'ac';
    root.innerHTML = `<div class="vw"><video playsinline muted autoplay></video><canvas class="ov"></canvas><div class="msg">${tx('none')}</div><div class="set" hidden></div><div class="flash"></div></div>
      <div class="bot"><button type="button" class="x">${tx('close')}</button><button type="button" class="sh" aria-label="${tx('shutter')}">${tx('shutter').replace(' ', '<br>')}</button>
      <span style="display:flex;gap:6px"><button type="button" class="gear" aria-label="${tx('settings')}">⚙︎</button><label class="basic">${tx('basic')}</label></span></div>`;
    document.body.appendChild(root);
    const $q = s => root.querySelector(s), video = $q('video'), ov = $q('canvas.ov'), msg = $q('.msg'), setBox = $q('.set'), sh = $q('.sh');
    // '폰 기본 카메라' = 기존 촬영 입력 (사용자가 누르는 순간에 열어야 아이폰에서 동작)
    $q('.basic').addEventListener('click', () => { close(); basicInput && basicInput.click(); });
    $q('.x').addEventListener('click', close);
    $q('.gear').addEventListener('click', () => { setBox.hidden = !setBox.hidden; if (!setBox.hidden) drawSettings(setBox); });
    setBox.addEventListener('click', e => { const b = e.target.closest('button[data-p]'); if (b) { savePrefs({ ...prefs(), preset: b.dataset.p }); drawSettings(setBox); } });
    setBox.addEventListener('change', e => { const p = prefs(); if (e.target.id === 'acAuto') p.auto = e.target.checked; savePrefs(p); state.t0 = performance.now(); });
    const state = { prev: null, okSince: 0, t0: performance.now(), busy: false, last: 0, timer: 0 };
    ui = { root, stream: null, state };
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } });
    } catch (e) {
      msg.textContent = tx('noCam'); sh.disabled = true; return true;
    }
    if (!ui || ui.root !== root) { stream.getTracks().forEach(t => t.stop()); return true; }   // 그사이 닫음
    ui.stream = stream;
    video.srcObject = stream;
    try { await video.play(); } catch (e) {}
    try {   // 연속 초점 (되는 폰만)
      const tr = stream.getVideoTracks()[0], cap = tr.getCapabilities ? tr.getCapabilities() : {};
      if (cap.focusMode && cap.focusMode.includes('continuous')) await tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
    } catch (e) {}

    async function shoot(how) {
      if (state.busy || !ui) return; state.busy = true;
      const fl = $q('.flash'); fl.style.opacity = 0.7; setTimeout(() => fl.style.opacity = 0, 120);
      try {
        let blob = null;
        // 안드로이드 크롬: 사진 기능으로 원래 화질 사진 (안 되면 동영상 한 장면)
        try {
          if (typeof ImageCapture !== 'undefined') {
            const ic = new ImageCapture(stream.getVideoTracks()[0]);
            blob = await Promise.race([ic.takePhoto(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 2500))]);
          }
        } catch (e) { blob = null; }
        if (!blob) {
          const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
          c.getContext('2d').drawImage(video, 0, 0);
          blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.95));
        }
        const a = state.lastA;
        const info = { mode: how, preset: prefs().preset, w: video.videoWidth, h: video.videoHeight,
          sharp: a ? +a.sharp.toFixed(3) : null, tilt: a && a.paper ? +a.paper.tilt.toFixed(1) : null, waited_ms: Math.round(performance.now() - state.t0),
          last: state.code || '', why: state.why || {} };   // why: 기다리는 동안 어떤 이유로 안 찍혔는지 횟수 (기준 조정용)
        const file = new File([blob], 'camera.jpg', { type: 'image/jpeg' });
        close();
        onShot(file, info);
      } catch (e) { console.warn('촬영 실패', e); state.busy = false; }
    }
    sh.addEventListener('click', () => shoot('manual'));

    function loop() {
      if (!ui || ui.root !== root) return;
      state.timer = setTimeout(loop, 140);   // 1초에 7번 정도만 검사
      const now = performance.now();
      if (state.busy || !video.videoWidth) return;
      state.last = now;
      const P = PRESETS[prefs().preset] || PRESETS.loose, pf = prefs();
      let a; try { a = analyze(video); } catch (e) { return; }
      const [ok, code, long] = judge(a, P, state.prev);
      state.prev = a; state.lastA = a; state.code = code;
      if (!ok) { state.why = state.why || {}; state.why[code] = (state.why[code] || 0) + 1; }
      // 테두리 그리기 (화면에 맞춘 동영상 위치 계산)
      const rw = ov.clientWidth, rh = ov.clientHeight; ov.width = rw * devicePixelRatio; ov.height = rh * devicePixelRatio;
      const cx = ov.getContext('2d'); cx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0); cx.clearRect(0, 0, rw, rh);
      const k = Math.min(rw / video.videoWidth, rh / video.videoHeight), vw = video.videoWidth * k, vh = video.videoHeight * k, ox = (rw - vw) / 2, oy = (rh - vh) / 2;
      if (a.paper && a.paper.frac > 0.05) {
        cx.beginPath(); a.paper.quad.forEach(([x, y], i) => (i ? cx.lineTo : cx.moveTo).call(cx, ox + x * vw, oy + y * vh)); cx.closePath();
        cx.lineWidth = 4; cx.strokeStyle = ok ? '#7fdc9f' : '#ffcf5a'; cx.fillStyle = ok ? '#7fdc9f33' : '#ffcf5a1a'; cx.fill(); cx.stroke();
      }
      sh.classList.toggle('ok', ok);
      if (ok) { if (!state.okSince) state.okSince = now; } else state.okSince = 0;
      const waited = (now - state.t0) / 1000;
      const nudge = !ok && waited >= pf.hintSec;   // 오래 안 맞으면 수동 찍기 버튼을 알려 줌 (저절로 찍지는 않음)
      sh.classList.toggle('nudge', nudge);
      msg.textContent = tx(code) + (long && code !== 'long' ? ' · ' + tx('long') : '') + (nudge && code !== 'long' ? ' · ' + tx('hint') : '');
      if (pf.auto && ok && now - state.okSince >= P.hold) return shoot('auto');
    }
    state.timer = setTimeout(loop, 300);
    return true;
  }
  function close() {
    if (!ui) { const r = document.getElementById('ac'); if (r) r.remove(); return; }
    clearTimeout(ui.state.timer);
    if (ui.stream) ui.stream.getTracks().forEach(t => t.stop());
    ui.root.remove(); ui = null;
  }

  return { open, close, analyze, findPaper, sharpness, judge, libraryWarnings, PRESETS, prefs, savePrefs };
})();
if (typeof module !== 'undefined') module.exports = AutoCap;
