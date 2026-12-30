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
    return { g, w, h, px };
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
  function morph(m, w, h, r, isMax) {   // 정사각 최대/최소 (가장자리는 안쪽만). 창 안의 1 개수를 이어 세어 r 이 커도 빠름
    let src = m, out;
    for (let pass = 0; pass < 2; pass++) {
      out = new Uint8Array(w * h);
      const L = pass ? h : w, M = pass ? w : h, st = pass ? w : 1, sm = pass ? 1 : w;
      for (let k = 0; k < M; k++) {
        let c = 0; const o = k * sm;
        for (let i = 0; i < Math.min(r, L); i++) c += src[o + i * st];
        for (let i = 0; i < L; i++) {
          if (i + r < L) c += src[o + (i + r) * st];
          if (i - r - 1 >= 0) c -= src[o + (i - r - 1) * st];
          out[o + i * st] = isMax ? (c > 0 ? 1 : 0) : (c === Math.min(L - 1, i + r) - Math.max(0, i - r) + 1 ? 1 : 0);
        }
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
    // 비뚤어진 정도: 가로·세로 중 가까운 쪽에서 벗어난 각도. 가로로 넓은 전표나 옆으로 누운 영수증도 반듯하면 0 (누운 사진은 읽을 때 세움)
    const off = Math.max(...horiz.map(z => { const v = ang(...z); return Math.min(v, 90 - v); }));
    return {
      off,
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
  // 네모의 변마다 '진짜 종이 테두리'인지: 변을 따라 안쪽과 바깥쪽 색을 비교해, 안쪽이 더 밝거나 색이 다른 곳의 비율
  // (격자 매트·책상으로 번진 네모는 변 양쪽이 같은 배경이라 낮게 나옴). 화면 끝에 닿은 변은 확인할 수 없어 0.8 로 봄
  const BORDER = 0.8;
  function edgeSupport(G, C, q) {
    const { g, w, h } = G, { cr, cb } = C, out = [];
    const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    for (let k = 0; k < 4; k++) {
      const a = q[k], b = q[(k + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
      let nx = -dy / len, ny = dx / len; if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; }   // 안쪽 방향
      let ok = 0, n = 0;
      for (let i = 0; i < 24; i++) {
        const t = 0.06 + 0.88 * i / 23, x = a[0] + dx * t, y = a[1] + dy * t;
        const side = s => { let m = 0, r = 0, bl = 0, c = 0; for (const d of [2.5, 4, 5.5]) { const xx = Math.floor(x + nx * d * s), yy = Math.floor(y + ny * d * s); if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const p = yy * w + xx; if (g[p] > m) m = g[p]; r += cr[p]; bl += cb[p]; c++; } return c ? [m, r / c, bl / c] : null; };
        const A = side(1), B = side(-1); n++;
        if (!B || !A) { ok += BORDER; continue; }
        const dc = Math.abs(A[1] - B[1]) + Math.abs(A[2] - B[2]);
        if (dc > 0.035) ok++;
        else if (A[0] - B[0] > 12) ok += dc < 0.025 && B[0] > A[0] * 0.5 ? 0.75 : 1;   // 색은 같고 조금 어두워지기만 한 경계 = 그림자일 수 있음
      }
      out.push(ok / n);
    }
    return out;
  }
  const skew = (a, b, c, d) => { const t = Math.abs(Math.atan2(b[1] - a[1], b[0] - a[0]) - Math.atan2(d[1] - c[1], d[0] - c[0])) * 180 / Math.PI % 360; return Math.min(t, 360 - t); };   // 두 변이 벌어진 각도
  // 그림자에서 끊긴 네모 늘리기: 한 변의 양 끝에서 이웃 두 변을 그대로 이어 가며, 안쪽이 종이 색이고 바깥과 뚜렷이 다른 동안 계속 늘림.
  // 종이가 정말 이어질 때만 양옆 테두리도 이어지므로, 배경으로는 늘어나지 않는다
  function extend(G, C, q) {
    const { g, w, h } = G, { cr, cb, cd } = C; q = q.map(p => p.slice());
    const at = (x, y) => { x = Math.floor(x); y = Math.floor(y); return x < 0 || y < 0 || x >= w || y >= h ? -1 : y * w + x; };
    const cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    let any = false;
    for (let k = 0; k < 4; k++) {
      const run = (from, p) => {   // from→p 방향으로 p 를 지나 계속
        const dx = p[0] - from[0], dy = p[1] - from[1], len = Math.hypot(dx, dy) || 1, ux = dx / len, uy = dy / len;
        let nx = -uy, ny = ux; if ((cx - p[0]) * nx + (cy - p[1]) * ny < 0) { nx = -nx; ny = -ny; }
        let good = 0, miss = 0, hit = 0;
        for (let s = 1; s < 400; s++) {
          const x = p[0] + ux * s, y = p[1] + uy * s; if (at(x, y) < 0) { if (miss < 6) good = s; break; }
          let m = 0, b = 0, ok = false, nin = 0, r1 = 0, b1 = 0, r2 = 0, b2 = 0, no = 0;
          for (const d of [2.5, 4, 5.5]) { const i = at(x + nx * d, y + ny * d), o = at(x - nx * d, y - ny * d);
            if (i >= 0) { if (g[i] > m) m = g[i]; if (cd[i] < 0.045) nin++; r1 += cr[i]; b1 += cb[i]; } if (o >= 0) { if (g[o] > b) b = g[o]; r2 += cr[o]; b2 += cb[o]; no++; } }
          if (no === 3 && nin >= 2 && m > 45) ok = m - b > 12 || Math.abs(r1 - r2) / 3 + Math.abs(b1 - b2) / 3 > 0.035;
          if (ok) { good = s; miss = 0; hit++; } else if (++miss > 9) break;
        }
        return hit > good * 0.8 ? [p[0] + ux * good, p[1] + uy * good, good] : [p[0], p[1], 0];
      };
      // 이 변이 그림자 경계 같을 때만: 바깥도 종이 색이고 아주 어둡지는 않음 (진짜 종이 끝이면 늘리지 않음)
      { const a = q[k], b = q[(k + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1; let nx = -dy / len, ny = dx / len, sh = 0, n = 0; if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
        for (let i = 0; i < 24; i++) { const t = 0.06 + 0.88 * i / 23, x = a[0] + dx * t, y = a[1] + dy * t; let A = 0, B = 0, pc = 0; for (const d of [2.5, 4, 5.5]) { const u = at(x + nx * d, y + ny * d), v = at(x - nx * d, y - ny * d); if (u >= 0 && g[u] > A) A = g[u]; if (v >= 0) { if (g[v] > B) B = g[v]; if (cd[v] < 0.06) pc++; } } n++; if (pc >= 2 && B > A * 0.35) sh++; }
        if (sh < n * 0.35) continue; }
      const a = run(q[(k + 3) % 4], q[k]), b = run(q[(k + 2) % 4], q[(k + 1) % 4]);
      const off = (p, r) => skew(p, r, q[(k + 3) % 4], q[(k + 2) % 4]);   // 맞은편 변과 벌어진 각도: 늘린 뒤 더 비뚤어지면 배경을 따라간 것
      if (Math.max(a[2], b[2]) > 5 && Math.min(a[2], b[2]) > 0 && off(a, b) <= off(q[k], q[(k + 1) % 4]) + 3) { q[k] = [a[0], a[1]]; q[(k + 1) % 4] = [b[0], b[1]]; any = true; }
    }
    // 한 변만 비스듬히(12도 넘게) 잘렸으면, 맞은편 변과 나란한 선으로 바꿔 보고 네 변 모두 진짜 테두리일 때만 받아들임
    for (let k = 0; k < 4; k++) {
      const a = q[k], b = q[(k + 1) % 4], c = q[(k + 2) % 4], d = q[(k + 3) % 4]; if (skew(a, b, d, c) <= 12) continue;
      const vx = c[0] - d[0], vy = c[1] - d[1]; let bq = null, ba = area4(q);
      for (const side of [0, 1]) {   // a 를 지나는 선 → 변 bc 와 만나는 점 / b 를 지나는 선 → 변 ad 와 만나는 점
        const p = side ? b : a, u = side ? d : c, v = side ? a : b, ex = v[0] - u[0], ey = v[1] - u[1], det = vx * -ey + vy * ex; if (Math.abs(det) < 1e-6) continue;
        const t = ((u[0] - p[0]) * -ey + (u[1] - p[1]) * ex) / det, r = [p[0] + t * vx, p[1] + t * vy];
        if (r[0] < -2 || r[1] < -2 || r[0] > w + 2 || r[1] > h + 2) continue;
        const n = q.slice(); n[side ? k : (k + 1) % 4] = r; const ar = area4(n);
        if (ar > ba && Math.min(...edgeSupport(G, C, n)) >= 0.78) { ba = ar; bq = n; }
      }
      if (bq) { q = bq; any = true; }
    }
    return any ? q : null;
  }
  // 네모와 종이 덩어리가 겹치는 정도 (겹친 넓이 / 합친 넓이)
  function quadFit(mask, n, w, h, q) {
    let inq = 0, both = 0;
    for (let y = 0; y < h; y++) {
      let x0 = 1e9, x1 = -1e9; const yy = y + 0.5;
      for (let k = 0; k < 4; k++) { const a = q[k], b = q[(k + 1) % 4]; if ((a[1] <= yy) === (b[1] <= yy)) continue; const x = a[0] + (yy - a[1]) * (b[0] - a[0]) / (b[1] - a[1]); if (x < x0) x0 = x; if (x > x1) x1 = x; }
      for (let x = Math.max(0, Math.ceil(x0 - 0.5)); x <= Math.min(w - 1, Math.floor(x1 - 0.5)); x++) { inq++; if (mask[y * w + x]) both++; }
    }
    return both / Math.max(1, n + inq - both);
  }
  // 종이(영수증) 찾기: 밝기 기준 여러 단계 + 종이 색(그림자가 져도 색은 그대로) + 가운데에서 넓혀 가기로 후보를 만들고,
  // 네모에 잘 맞고 네 변이 실제 종이 테두리인 것 중 큰 것을 고름. 번진 후보가 크다는 이유만으로 뽑히지 않게 한다
  function findPaper0(G) {
    const { g, w, h, px } = G, N = w * h;
    // 밝기와 상관없는 색 비율
    const cr = new Float32Array(N), cb = new Float32Array(N), mx = new Float32Array(N);
    for (let i = 0; i < N; i++) { const r = px[i * 4], gg = px[i * 4 + 1], b = px[i * 4 + 2], s = r + gg + b + 1; cr[i] = r / s; cb[i] = b / s; mx[i] = Math.max(r, gg, b); }
    // 가운데 부근 밝은 점들의 색 = 종이 색
    const cen = []; for (let y = Math.round(h * .3); y < h * .7; y += 2) for (let x = Math.round(w * .35); x < w * .65; x += 2) cen.push(y * w + x);
    const cl = gclose(g, w, h, Math.max(2, Math.round(Math.min(w, h) / 50)));   // 글자를 지운 밝기
    cen.sort((a, b) => cl[b] - cl[a]);
    const med = (A, L) => L.map(i => A[i]).sort((a, b) => a - b)[L.length >> 1], hi = cen.slice(0, Math.max(1, cen.length >> 1)), dk = cen.slice(Math.floor(cen.length * 0.8));
    const pr = med(cr, hi), pb = med(cb, hi); let vr = med(cr, dk) - pr, vb = med(cb, dk) - pb;   // 그림자 진 종이는 색이 조금 푸르거나 누레짐: 밝은 종이 색 ↔ 그늘 종이 색 사이를 모두 종이로 봄
    if (Math.abs(vr) + Math.abs(vb) > 0.10) vr = vb = 0;
    const vv = vr * vr + vb * vb, cd = new Float32Array(N);
    for (let i = 0; i < N; i++) { const a = cr[i] - pr, b = cb[i] - pb, t = vv > 1e-9 ? Math.min(1, Math.max(0, (a * vr + b * vb) / vv)) : 0; cd[i] = Math.abs(a - t * vr) + Math.abs(b - t * vb); }
    const masks = [], add = f => { const m = new Uint8Array(N); let on = 0; for (let i = 0; i < N; i++) if (f(i)) { m[i] = 1; on++; } if (on < N * 0.04 || on > N * 0.97 || masks.some(q => q[1] === on)) return; masks.push([m, on]); };
    const ths = new Set([otsu(g)]); for (let t = 60; t <= 245; t += 18) ths.add(t);
    for (const th of ths) add(i => g[i] > th);
    for (const tc of [0.018, 0.032, 0.05]) for (const lo of [45, 85, 125]) add(i => mx[i] > lo && cd[i] < tc);
    for (const tol of [5, 9]) { const done = []; for (const [fx, fy] of [[.5, .5], [.5, .38], [.5, .62], [.4, .5], [.6, .5]]) {
      const sd = Math.round(fy * (h - 1)) * w + Math.round(fx * (w - 1)); if (done.some(m => m[sd])) continue;
      const r = grow(cl, w, h, sd, tol); done.push(r.m); if (r.n < N * 0.04 || r.n > N * 0.97) continue; masks.push([r.m, r.n]); } }
    const C = { cr, cb, cd }, seen = new Set(); let best = null, bs = -1;
    for (const [m0] of masks) {
      const c = morph(morph(m0, w, h, 2, true), w, h, 2, false);   // 닫기 (글자 사이 메움)
      for (const r of [1, 4]) {   // 열기: 1 = 잡티만, 4 = 격자 선·옆 물건과 가늘게 이어진 곳까지 끊기
        const b = blobOf(morph(morph(c, w, h, r, false), w, h, r, true), w, h);
        if (!b || b.n < N * 0.04 || seen.has(b.n)) continue; seen.add(b.n);
        if (Math.sqrt(b.n / N) <= bs) continue;   // 아무리 좋아도 지금 것을 못 이기면 계산 생략
        const s = shape(G, b.mask, b.n); if (!s) continue;
        const q = s.quad.map(p => [p[0] * w, p[1] * h]), fit = quadFit(b.mask, b.n, w, h, q); if (fit < 0.6) continue;
        const e = edgeSupport(G, C, q), es = (e[0] + e[1] + e[2] + e[3]) / 4, lo = Math.min(...e), sk = Math.max(skew(q[0], q[1], q[3], q[2]), skew(q[1], q[2], q[0], q[3])), nt = Object.values(s.touch).filter(Boolean).length;
        const score = fit * fit * es * es * (0.4 + 0.6 * lo) * Math.sqrt(s.frac) * (nt === 4 || s.frac > 0.82 ? 0.15 : nt === 3 ? 0.5 : 1) * (sk > 12 ? 0.65 : 1);
        if (score > bs) { bs = score; best = s; best.rect = fit; }
      }
    }
    if (best) {
      const q0 = best.quad.map(p => [p[0] * w, p[1] * h]), q = extend(G, C, q0);
      if (q && edgeSupport(G, C, q).sort((a, b) => b - a)[2] >= 0.78) {   // 늘린 변 말고 나머지 세 변은 진짜 테두리여야 함   // 늘린 네모 안을 종이로 보고 모양 정보를 다시 계산
        const m = new Uint8Array(N); let n = 0;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let c = false; for (let i = 0, j = 3; i < 4; j = i++) { const a = q[i], b = q[j]; if ((a[1] > y + .5) !== (b[1] > y + .5) && x + .5 < (b[0] - a[0]) * (y + .5 - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } if (c) { m[y * w + x] = 1; n++; } }
        const s = n ? shape(G, m, n) : null;
        if (s && s.frac > best.frac * 1.03) { s.rect = best.rect; best = s; }
      }
      // 네 변이 다 확실할 때만 사진을 펴게 함 (photofix.flatten 은 sq 0.9 미만이면 펴지 않음): 그림자에서 반만 잡힌 채로 잘라 내지 않게
      best.sq = Math.min(...edgeSupport(G, C, best.quad.map(p => [p[0] * w, p[1] * h]))) >= 0.78 && best.frac >= 0.185 ? best.rect : Math.min(0.5, best.rect);   // 화면의 18.5% 보다 작은 종이는 일부만 잡혔을 수 있어 자르지 않음
    }
    return best;
  }
  // ===== 글자로 영수증 찾기 =====
  // 바닥과 종이가 둘 다 희고 손 그림자가 가로지르면 밝기·색 덩어리로는 종이를 못 가른다 (그림자 경계를 변으로 착각).
  // 그래서 ① 글자가 모인 곳을 먼저 찾고 ② 그 둘레에서 바깥으로 나가며 '안팎이 한결같이 다른 곧은 선'을 종이 변으로 잡는다.
  // 그림자 경계는 글자를 가로지르거나 종이 변과 나란하지 않아서 여기에 걸리지 않는다
  function textMap(G, strict) {   // 주변보다 어두운 가는 획만 (그림자 경계처럼 넓은 명암 변화는 닫기로 지워져 0)
    const { g, w, h } = G, N = w * h, c = gclose(g, w, h, 3), t = new Uint8Array(N);
    for (let i = 0; i < N; i++) if ((c[i] - g[i]) / (c[i] + 12) > 0.10 && c[i] > 35) t[i] = 1;
    if (strict) {   // 종이와 바닥 사이의 좁은 그림자 띠는 뺌: 글자는 양옆이 모두 밝은 종이인데 그림자 띠는 한쪽만 밝음
      const mx = new Float32Array(N), tp = new Float32Array(N), M = 5;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let d = Math.max(0, x - M); d <= Math.min(w - 1, x + M); d++) if (c[y * w + d] > v) v = c[y * w + d]; tp[y * w + x] = v; }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = 0; for (let d = Math.max(0, y - M); d <= Math.min(h - 1, y + M); d++) if (tp[d * w + x] > v) v = tp[d * w + x]; mx[y * w + x] = v; }
      for (let i = 0; i < N; i++) if (t[i] && c[i] - g[i] <= 0.5 * (mx[i] - g[i])) t[i] = 0;
    }
    // 종이 위의 획만: 둘레 바탕이 흰색·회색이어야 함 (나뭇결·색 있는 포장지는 빠짐). 바탕색 = 칸마다 획이 아닌 점들의 평균
    const B = 8, bw = Math.ceil(w / B), bh = Math.ceil(h / B), S = new Float64Array(bw * bh * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (t[i]) continue; const k = (((y / B) | 0) * bw + ((x / B) | 0)) * 4; S[k] += G.px[i * 4]; S[k + 1] += G.px[i * 4 + 1]; S[k + 2] += G.px[i * 4 + 2]; S[k + 3]++; }
    const ok = new Uint8Array(bw * bh); for (let k = 0; k < bw * bh; k++) { const r = S[k * 4], gg = S[k * 4 + 1], b = S[k * 4 + 2]; ok[k] = S[k * 4 + 3] < 6 || (Math.max(r, gg, b) - Math.min(r, gg, b)) / (Math.max(r, gg, b) + 1) < 0.22 ? 1 : 0; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (!ok[((y / B) | 0) * bw + ((x / B) | 0)]) t[y * w + x] = 0;
    return { c, t };
  }
  // 영수증이 사진에 작게 찍혔으면 잘라 읽을 자리(0~1). 자르면 안 될 것 같으면 null. 사각형 밖이나 테두리에 글자 획이 있으면 자르지 않음. 2026-12-15
  function zoomBox(canvas, paper, margin = 0.06, minGain = 1.15) {
    if (!paper || !paper.quad) return null;
    const W = canvas.width, H = canvas.height, xs = paper.quad.map(p => p[0]), ys = paper.quad.map(p => p[1]), ax = Math.min(...xs), bx = Math.max(...xs), ay = Math.min(...ys), by = Math.max(...ys);
    const x0 = Math.max(0, ax - margin * (bx - ax)), x1 = Math.min(1, bx + margin * (bx - ax)), y0 = Math.max(0, ay - margin * (by - ay)), y1 = Math.min(1, by + margin * (by - ay));
    const gain = Math.max(W, H) / Math.max((x1 - x0) * W, (y1 - y0) * H); if (gain < minGain || gain > 3) return null;
    const G = grayOf(canvas, 0, 0, W, H, 640, true), t = textMap(G).t, b = 0.012; let n = 0, out = 0, rim = 0;
    for (let y = 0; y < G.h; y++) for (let x = 0; x < G.w; x++) { if (!t[y * G.w + x]) continue; n++;
      const u = (x + .5) / G.w, v = (y + .5) / G.h, inn = u >= x0 && u <= x1 && v >= y0 && v <= y1; if (!inn) out++;
      if (u > x0 - b && u < x1 + b && v > y0 - b && v < y1 + b && (x0 > 0 && Math.abs(u - x0) < b || x1 < 1 && Math.abs(u - x1) < b || y0 > 0 && Math.abs(v - y0) < b || y1 < 1 && Math.abs(v - y1) < b)) rim++; }
    return n < 200 || out > n * 0.01 || rim > n * 0.004 ? null : [x0, y0, x1, y1];
  }
  function textQuad(G, strict) {
    const { w, h } = G, N = w * h, { c, t } = textMap(G, strict), ink = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let r = 0; for (let x = 0; x < w; x++) { r += t[y * w + x]; ink[(y + 1) * (w + 1) + x + 1] = ink[y * (w + 1) + x + 1] + r; } }
    // 획이 어느 정도 촘촘한 칸만 (흩어진 잡티·바닥 무늬 한 줄은 빠짐)
    const m = new Uint8Array(N), rx = Math.max(4, Math.round(Math.min(w, h) * 0.03)), ry = Math.max(4, Math.round(Math.min(w, h) * 0.035));
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const x0 = Math.max(0, x - rx), x1 = Math.min(w, x + rx + 1), y0 = Math.max(0, y - ry), y1 = Math.min(h, y + ry + 1);
      if ((ink[y1 * (w + 1) + x1] - ink[y0 * (w + 1) + x1] - ink[y1 * (w + 1) + x0] + ink[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0)) > 0.07) m[y * w + x] = 1; }
    // 덩어리마다 획 수 × 가운데 가까움
    const lab = new Int32Array(N), st = new Int32Array(N); let best = null, id = 0; const parts = [];
    for (let i = 0; i < N; i++) { if (!m[i] || lab[i]) continue; id++; let sp = 0, n = 0, sx = 0, sy = 0; st[sp++] = i; lab[i] = id;
      while (sp) { const p = st[--sp], x = p % w, y = (p / w) | 0; if (t[p]) { n++; sx += x; sy += y; }
        if (x > 0 && m[p - 1] && !lab[p - 1]) { lab[p - 1] = id; st[sp++] = p - 1; } if (x < w - 1 && m[p + 1] && !lab[p + 1]) { lab[p + 1] = id; st[sp++] = p + 1; }
        if (y > 0 && m[p - w] && !lab[p - w]) { lab[p - w] = id; st[sp++] = p - w; } if (y < h - 1 && m[p + w] && !lab[p + w]) { lab[p + w] = id; st[sp++] = p + w; } }
      if (n >= 12) parts.push(id); if (n < N * 0.004) continue;
      const d = Math.hypot(sx / n / w - 0.5, sy / n / h - 0.5), sc = n * Math.exp(-4 * d * d); if (!best || sc > best.sc) best = { id, n, sc }; }
    if (!best) return null;
    // 글자 점들을 감싸는 가장 작은 기울어진 네모 (양 끝 0.5%는 잡티로 보고 뺌)
    const P = []; for (let i = 0; i < N; i++) if (t[i] && lab[i] === best.id) P.push([i % w + .5, ((i / w) | 0) + .5]);
    let bx = null; const used = new Set();
    const full = P; let Q = P; if (P.length > 700) { const k = P.length / 700; Q = Array.from({ length: 700 }, (_, i) => P[Math.floor(i * k)]); }   // 빠르게: 점을 추려 큰 걸음으로 찾고 둘레만 촘촘히
    const tryA = (a, P, pen = 0) => { const ca = Math.cos(a * Math.PI / 180), sa = Math.sin(a * Math.PI / 180), U = new Float32Array(P.length), V = new Float32Array(P.length);
      for (let i = 0; i < P.length; i++) { U[i] = P[i][0] * ca + P[i][1] * sa; V[i] = -P[i][0] * sa + P[i][1] * ca; } U.sort(); V.sort();
      const k = Math.floor(P.length * 0.005), u0 = U[k], u1 = U[P.length - 1 - k], v0 = V[k], v1 = V[P.length - 1 - k], ar = (u1 - u0) * (v1 - v0);
      if (!bx || ar < bx.ar) bx = { a, ar, ca, sa, u0, u1, v0, v1 }; };
    for (let a = -45; a < 45; a += 3) tryA(a, Q); { const a0 = bx.a; for (const d of [-2, -1, 1, 2]) tryA(a0 + d, Q); const a1 = bx.a; bx = null; tryA(a1, full); }
    for (let round = 0; round < 3; round++) {   // 글자 네모의 폭 안에 있고 위아래로 이어지는 덩어리를 더함 (빈 줄로 끊긴 머리글·아랫부분)
      let add = 0; const lw = bx.u1 - bx.u0, lh = bx.v1 - bx.v0, tall = lh >= lw * 0.8; if (!tall) break;
      for (const z of parts) { if (z === best.id || used.has(z)) continue; let n = 0, inn = 0, a = 1e9, b = -1e9; const R = [];
        for (let i = 0; i < N; i++) if (t[i] && lab[i] === z) { const x = i % w + .5, y = ((i / w) | 0) + .5, u = x * bx.ca + y * bx.sa, v = -x * bx.sa + y * bx.ca; n++; if (u > bx.u0 - lw * 0.06 && u < bx.u1 + lw * 0.06) inn++; if (v < a) a = v; if (v > b) b = v; R.push([x, y]); }
        const gap = Math.max(a - bx.v1, bx.v0 - b, 0); if (inn < n * 0.95 || gap > 0.22 * Math.max(lh, lw)) continue;
        used.add(z); add++; for (const r of R) P.push(r); }
      if (!add) break; const a1 = bx.a; bx = null; for (const d of [-2, -1, 0, 1, 2]) tryA(a1 + d, P); }

    const at = (u, v) => [u * bx.ca - v * bx.sa, u * bx.sa + v * bx.ca];
    return { c, t, P, q: [at(bx.u0, bx.v0), at(bx.u1, bx.v0), at(bx.u1, bx.v1), at(bx.u0, bx.v1)] };
  }
  // 글자 네모의 네 변을 바깥으로 밀며 종이 변 찾기. 변마다 양 끝을 따로 밀어 원근도 맞춤
  function paperAround(G, T, dbg) {
    const { w, h, px } = G, N = w * h, c = T.c, L = new Float32Array(N), CR = new Float32Array(N), CB = new Float32Array(N);
    for (let i = 0; i < N; i++) { const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2], s = r + g + b + 30; L[i] = Math.log(c[i] + 12); CR[i] = r / s; CB[i] = b / s; }
    const q = T.q, d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]), W = (d(q[0], q[1]) + d(q[3], q[2])) / 2, Hh = (d(q[0], q[3]) + d(q[1], q[2])) / 2;
    const cx = (q[0][0] + q[2][0]) / 2, cy = (q[0][1] + q[2][1]) / 2, sides = [];
    const val = (x, y, A) => A[(y | 0) * w + (x | 0)], inb = (x, y) => x >= 0 && y >= 0 && x < w && y < h;
    const K = 28;
    for (let k = 0; k < 4; k++) {
      const a = q[k], b = q[(k + 1) % 4], len = d(a, b) || 1, ux = (b[0] - a[0]) / len, uy = (b[1] - a[1]) / len; let nx = uy, ny = -ux; if ((a[0] - cx) * nx + (a[1] - cy) * ny < 0) { nx = -nx; ny = -ny; }   // 바깥 방향
      const far = Math.round(Math.min(Math.max(w, h) * 0.3, Math.max(12, 0.45 * Math.min(W, Hh), k % 2 === (W < Hh ? 0 : 1) ? 0.22 * Math.max(W, Hh) : 0))), slope = Math.max(4, Math.round(len * 0.12));
      // 표: 바깥으로 o 만큼 나간 곳(행)·변 위 위치(열)마다 안팎 차이를 한 번만 재어 둠
      const O0 = -3, R = far + 4, E = new Float32Array(R * K), D = new Float32Array(R * K);
      for (let r = 0; r < R; r++) for (let i = 0; i < K; i++) { const t = (i + .5) / K, o = O0 + r, x = a[0] + ux * len * t + nx * o, y = a[1] + uy * len * t + ny * o, z = r * K + i;
        const xi = x - nx * 2.2, yi = y - ny * 2.2, xo = x + nx * 2.2, yo = y + ny * 2.2; if (!inb(xo, yo) || !inb(xi, yi)) { E[z] = 9; continue; }
        const e = val(xi, yi, L) - val(xo, yo, L), dc = Math.abs(val(xi, yi, CR) - val(xo, yo, CR)) + Math.abs(val(xi, yi, CB) - val(xo, yo, CB)), s = Math.min(1, Math.max(0, (Math.abs(e) - 0.012) / 0.035));
        E[z] = e > 0 ? s : -s; D[z] = dc > 0.02 ? Math.min(1, (dc - 0.02) / 0.02) : 0; }
      let pol = 0;   // 변의 밝기 방향: + 안이 밝음(종이 끝), - 안이 어두움(그림자 끝일 수 있음)
      const ev = (o1, o2) => {   // 안팎 차이가 변 전체에서 한쪽으로 한결같아야 함
        let sm = 0, cc = 0, out = 0; for (let i = 0; i < K; i++) { const z = Math.round(o1 + (o2 - o1) * (i + .5) / K - O0) * K + i; if (E[z] === 9) { out++; continue; } sm += E[z]; cc += D[z]; }
        pol = sm / K; return out > K * 0.35 ? -1 : Math.max(sm, -0.8 * sm, cc) / K; };
      const best = []; for (let o1 = -2; o1 <= far; o1++) for (let o2 = Math.max(-2, o1 - slope); o2 <= Math.min(far, o1 + slope); o2++) { const s = ev(o1, o2); if (s < 0.2) continue; best.push([s - 0.10 * (o1 + o2) / 2 / Math.max(1, far) - 0.05 * Math.abs(o1 - o2) / slope, o1, o2, s, pol]); }
      best.sort((x, y) => y[0] - x[0]);
      if (!best.length || best[0][3] < 0.4) {
        const run = (p) => { let o = 0; while (o < 400 && inb(p[0] + nx * o, p[1] + ny * o)) o++; return o; }, e1 = run(a), e2 = run(b), lim = 0.12 * Math.max(W, Hh);
        if (Math.min(e1, e2) < lim && Math.max(e1, e2) < lim * 2) { const e = Math.abs(nx) > Math.abs(ny) ? [nx > 0 ? w : 0, null] : [null, ny > 0 ? h : 0];
          sides.push(e[0] !== null ? { p: [e[0], a[1]], r: [e[0], b[1]], s: 0.5, out: 1 } : { p: [a[0], e[1]], r: [b[0], e[1]], s: 0.5, out: 1 }); continue; }
        if (!best.length) { const o = Math.min(far, Math.max(2, 0.04 * Math.min(W, Hh))); best.push([0, o, o, 0, 0]); } }
      best.sort((x, y) => y[0] - x[0]); const [, o1, o2, s, pl] = best[0];
      sides.push({ p: [a[0] + nx * o1, a[1] + ny * o1], r: [b[0] + nx * o2, b[1] + ny * o2], s, pl });
    }
    const X = (m, n) => { const x1 = m.p, x2 = m.r, x3 = n.p, x4 = n.r, dx = x2[0] - x1[0], dy = x2[1] - x1[1], ex = x4[0] - x3[0], ey = x4[1] - x3[1], det = dx * -ey + dy * ex; if (Math.abs(det) < 1e-6) return null; const t = ((x3[0] - x1[0]) * -ey + (x3[1] - x1[1]) * ex) / det; return [x1[0] + t * dx, x1[1] + t * dy]; };
    const out = [X(sides[3], sides[0]), X(sides[0], sides[1]), X(sides[1], sides[2]), X(sides[2], sides[3])]; if (out.some(p => !p || p[0] < -3 || p[1] < -3 || p[0] > w + 3 || p[1] > h + 3)) return null;
    return { q: out, pol: sides.map(x => x.pl || 0), real: sides.filter(x => !x.out).map(x => x.s), out: sides.some(x => x.out), s: sides.map(x => x.s), lo: Math.min(...sides.map(x => x.s)), avg: sides.reduce((a, x) => a + x.s, 0) / 4 };
  }
  const inQuad = (q, x, y) => { let c = false; for (let i = 0, j = 3; i < 4; j = i++) { const a = q[i], b = q[j]; if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1]) + a[0]) c = !c; } return c; };
  const quadMask = (q, w, h) => { const m = new Uint8Array(w * h); let n = 0; for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inQuad(q, x + .5, y + .5)) { m[y * w + x] = 1; n++; } return [m, n]; };
  // 밝기·색으로 찾은 종이(old)와 글자로 찾은 종이를 견주어 고름. 둘이 거의 같으면 원래 것을 그대로 씀
  function findPaper(G, G2) {
    const old = findPaper0(G); if (!G2) return old;
    let T = null, R = null; try { T = textQuad(G2); R = T && paperAround(G2, T); } catch (e) { return old; }
    if (R && Math.min(...R.pol) < -0.4) try {   // 안이 어두운 변이 있음 → 그림자 띠를 뺀 글자로 다시 찾아, 더 종이답게(안이 밝게) 나왔을 때만 바꿈
      const T1 = textQuad(G2, true), R1 = T1 && paperAround(G2, T1), sum = r => r.pol.reduce((a, v) => a + v, 0);
      if (R1 && sum(R1) >= sum(R) + 0.5 && R1.avg >= R.avg - 0.05 && T1.P.length >= T.P.length * 0.8) { T = T1; R = R1; }
    } catch (e) {}
    if (!R) return old;
    const strong = !R.out && R.lo >= 0.7 && R.avg >= 0.8, sure = !R.out && R.lo >= 0.5 && R.avg >= 0.62, weak = R.avg >= 0.5 && R.real.filter(x => x >= 0.4).length >= 3;   // weak: 한 변이 흐려도 나머지 세 변은 보임
    const sx = G.w / G2.w, sy = G.h / G2.h, q = R.q.map(p => [p[0] * sx, p[1] * sy]), [m, n] = quadMask(q, G.w, G.h); if (n < G.w * G.h * 0.04) return old;
    let fix = false;
    if (old) {
      let both = 0; const oq1 = old.quad.map(p => [p[0] * G.w, p[1] * G.h]), [om, on] = quadMask(oq1, G.w, G.h); for (let i = 0; i < m.length; i++) if (m[i] && om[i]) both++;
      if (both / (n + on - both) >= 0.85) return old;
      const oq = old.quad.map(p => [p[0] * G2.w, p[1] * G2.h]); let inn = 0; for (const p of T.P) if (inQuad(oq, p[0], p[1])) inn++; inn /= T.P.length;   // 원래 네모가 글자를 얼마나 담는지
      const ce = colorEdge(G, oq1); if (ce.ok >= 2 && ce.ok >= ce.n - 1 && old.rect >= 0.85 && !(strong && inn < 0.9)) return old;   // 바닥과 색이 확실히 다른 종이: 그림자로는 색이 바뀌지 않으니 믿음
      const bd = Object.values(old.touch).filter(Boolean).length, cuts = inn < 0.9;   // 글자를 가로질러 자르는 네모는 그림자 경계를 변으로 착각한 것
      let a0 = 0, a1 = 0; for (let y = 0; y < G2.h; y++) for (let x = 0; x < G2.w; x++) if (T.t[y * G2.w + x] && inQuad(oq, x + .5, y + .5)) { a0++; if (inQuad(R.q, x + .5, y + .5)) a1++; }
      if (a1 < a0 * 0.9 && !strong) return old;   // 새 네모가 원래 네모 안의 글자를 놓치면 영수증의 일부만 잡은 것
      const half = inn < 0.85 && R.real.filter(x => x >= 0.7).length >= 2;   // 위아래가 화면 밖인 영수증: 보이는 두 변이 뚜렷하고 원래 네모는 글자를 자름
      if (!sure && !half && !(weak && (cuts || bd >= 2 && on > 1.6 * n))) return old;
      if (inn >= 0.97 && bd === 0 && on < 1.6 * n && Math.min(...edgeSupport(G, ratios(G), oq1)) >= 0.78) return old;   // 글자를 다 담고 네 변도 확실하면 그대로
      fix = strong && inn < 0.9 && old.sq >= 0.9 && bd === 0;   // 원래 자르지 않던 사진(종이가 화면 끝에 닿음)은 그대로 자르지 않음
    } else if (!sure) return old;
    const s = shape(G, m, n); if (!s) return old;
    s.quad = q.map(p => [Math.min(1, Math.max(0, p[0] / G.w)), Math.min(1, Math.max(0, p[1] / G.h))]); s.rect = 0.95; s.sq = fix ? 0.95 : 0.5;   // 사진을 자르고 펴는 것은 잘못 잘린 네모를 바로잡을 때만 (그 밖에는 사진 전체를 읽어 글자를 잃지 않게)
    s.src = 'text'; return s;
  }
  // 네모의 변 안팎 색이 뚜렷이 다른지 (화면 끝에 붙은 변은 세지 않음). 그림자는 밝기만 바꾸므로 색 차이는 진짜 종이 끝이라는 증거
  function colorEdge(G, q) {
    const { w, h } = G, { cr, cb } = ratios(G), cx = (q[0][0] + q[2][0]) / 2, cy = (q[0][1] + q[2][1]) / 2; let ok = 0, cnt = 0;
    for (let k = 0; k < 4; k++) { const a = q[k], b = q[(k + 1) % 4], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1; let nx = -dy / len, ny = dx / len; if ((cx - a[0]) * nx + (cy - a[1]) * ny < 0) { nx = -nx; ny = -ny; }
      let hit = 0, n = 0; for (let i = 0; i < 24; i++) { const t = 0.06 + 0.88 * i / 23, x = a[0] + dx * t, y = a[1] + dy * t, xi = x + nx * 4, yi = y + ny * 4, xo = x - nx * 4, yo = y - ny * 4; if (xo < 0 || yo < 0 || xo >= w || yo >= h || xi < 0 || yi < 0 || xi >= w || yi >= h) continue; const p = (yi | 0) * w + (xi | 0), o = (yo | 0) * w + (xo | 0); n++; if (Math.abs(cr[p] - cr[o]) + Math.abs(cb[p] - cb[o]) > 0.035) hit++; }
      if (n < 12) continue; cnt++; if (hit >= n * 0.7) ok++; }
    return { ok, n: cnt };
  }
  function ratios(G) { const N = G.w * G.h, cr = new Float32Array(N), cb = new Float32Array(N); for (let i = 0; i < N; i++) { const r = G.px[i * 4], g = G.px[i * 4 + 1], b = G.px[i * 4 + 2], s = r + g + b + 1; cr[i] = r / s; cb[i] = b / s; } return { cr, cb }; }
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
    const G2 = grayOf(src, 0, 0, W, H, 320, true), paper = findPaper(grayOf(src, 0, 0, W, H, 200, true), G2), text = paper ? textRate(G2, paper) : 0;
    let sx = 0, sy = 0, sw = W, sh = H;
    if (paper && paper.frac > 0.08) { sx = paper.box[0] * W; sy = paper.box[1] * H; sw = (paper.box[2] - paper.box[0]) * W; sh = (paper.box[3] - paper.box[1]) * H; }
    // 초점은 종이 부분을 고정 크기(긴 변 700 이하)로 보고 잰다
    const k = Math.min(1, 700 / Math.max(sw, sh));
    const s = sharpness(grayOf(src, sx, sy, sw, sh, Math.max(sw, sh) * k));
    const ink = edgeInk(grayOf(src, 0, 0, W, H, 700), paper && paper.frac < 0.97 ? paper : null);
    return { paper, ...s, ink, W, H, text };
  }
  // 종이 안쪽(가장자리 8% 빼고)에서 글자 획이 차지하는 비율. 빈 종이·상자를 영수증으로 알고 찍지 않게
  function textRate(G, paper) {
    const { w, h } = G, t = textMap(G).t, c = [0, 1].map(k => paper.quad.reduce((s, p) => s + p[k], 0) / 4);
    const q = paper.quad.map(p => [(c[0] + (p[0] - c[0]) * 0.84) * w, (c[1] + (p[1] - c[1]) * 0.84) * h]); let n = 0, on = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (inQuad(q, x + .5, y + .5)) { n++; on += t[y * w + x]; }
    return n ? on / n : 0;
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
      tilt: '폰을 영수증과 나란히 들어 주세요', move: '잠깐 멈춰 주세요', blur: '초점 맞추는 중…', hold: '그대로 계세요…', long: '긴 영수증이면 조금 멀리서 전체가 들어오게 — 안 되면 긴 영수증 이어 찍기를 눌러 주세요',
      res: '글자가 작아요 — 조금 더 가까이', split: '긴 영수증이에요 — 위와 아래를 조금 겹치게 나눠 찍어야 해요. 긴 영수증 이어 찍기를 눌러 주세요', notext: '글자가 안 보여요 — 영수증 앞면을 비춰 주세요', hint: '잘 안 되면 아래 수동 찍기를 눌러 주세요',
      secTop: '영수증 맨 위가 보이게 맞춰 주세요', secSide: '영수증 좌우가 다 보이게 맞춰 주세요', secDown: '아래로 천천히 내려 주세요', secLost: '조금 위로 — 앞에 찍은 부분과 겹치게', secStart: '긴 영수증 이어 찍기', secDone: '여기까지 저장', secN: n => `${n}장 찍음`, again: '흔들렸어요 — 다시 찍을게요', giveup: '자동으로 찍기 어려워요 — 수동 찍기를 눌러 주세요',
      shot: '찍었어요', shutter: '수동 찍기', close: '닫기', basic: '폰 기본 카메라', settings: '자동 촬영 기준', loose: '느슨하게', normal: '보통', strict: '꼼꼼하게',
      auto: '글자가 읽힐 만큼 맞으면 자동으로 찍기', noCam: '카메라를 열 수 없어요. 아래 "폰 기본 카메라"로 찍어 주세요.' },
    en: { none: 'Place the receipt in the frame', cut: 'Move back so all four corners show', small: 'Move a little closer', dark: 'Too dark — find more light', glare: 'Glare — tilt the phone slightly',
      tilt: 'Hold the phone parallel to the receipt', move: 'Hold still', blur: 'Focusing…', hold: 'Hold it there…', long: 'Long receipt: step back to fit it all, or tap Manual',
      res: 'Text too small — move closer', split: 'Long receipt — tap Long receipt to take it in parts', notext: 'No text found — show the printed side', hint: 'Having trouble? Tap Manual below',
      secTop: 'Show the top of the receipt', secSide: 'Show both sides of the receipt', secDown: 'Move down slowly', secLost: 'Move up a little to overlap the last shot', secStart: 'Long receipt', secDone: 'Finish here', secN: n => `${n} taken`, again: 'Blurry — retaking', giveup: 'Auto-capture is struggling — tap Manual',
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
    // 가로가 조금 더 긴 전표(1.6배 미만)는 긴 쪽이 글자 줄 방향이므로 그 길이로 봄
    const line = pw > ph && pw < ph * 1.6 ? pw : Math.min(pw, ph);
    if (a.W && line < Math.min(P.minPx, 0.75 * Math.min(a.W, a.H))) return [false, fill > 0.85 && p.aspect > 2.4 ? 'split' : 'res', long];   // 이미 화면에 꽉 찼으면 '더 가까이'는 할 수 없는 안내
    if (p.bright < 90) return [false, 'dark', long];
    if (p.glare > (P.glare ?? 0.35)) return [false, 'glare', long];
    if (corners && ((p.off ?? p.tilt) > P.tilt || p.keystone < P.keystone)) return [false, 'tilt', long];
    if (prev && prev.paper) {
      const mv = p.quad.reduce((s, q, i) => s + Math.hypot(q[0] - prev.paper.quad[i][0], q[1] - prev.paper.quad[i][1]), 0) / 4;
      if (mv > P.motion) return [false, 'move', long];
    }
    if (a.sharp < P.sharp || a.edge < 12) return [false, 'blur', long];
    if (a.text != null && a.text < 0.004) return [false, 'notext', long];
    return [true, 'hold', long];
  }
  // ===== 긴 영수증 이어 찍기: 위에서 아래로 조금씩 겹치게 저절로 찍는다. 글자는 merge.js 가 겹친 줄을 찾아 잇는다 =====
  // 한 토막 판정: 위아래는 화면 밖이어도 되고 좌우는 다 보여야 함. 첫 토막은 영수증 맨 위가 보여야 함
  function judgeSec(a, P, prev, first) {
    const p = a.paper;
    if (!p || p.frac < 0.05 || p.rect < 0.6) return [false, 'none'];
    if (p.touch.l || p.touch.r || !p.quad.every(([x]) => x > P.margin && x < 1 - P.margin)) return [false, 'secSide'];
    if (first && (p.touch.t || p.quad.some(([, y]) => y < P.margin))) return [false, 'secTop'];
    if (first && p.box[3] - p.box[1] < P.fill) return [false, 'small'];
    if (a.W && (p.box[2] - p.box[0]) * a.W < Math.min(P.minPx, 0.75 * Math.min(a.W, a.H))) return [false, 'res'];
    if (p.bright < 90) return [false, 'dark'];
    if (p.glare > (P.glare ?? 0.35)) return [false, 'glare'];
    // 옆선이 곧게 서 있는지 (위아래가 잘려 있어 네 모서리 기울기는 쓰지 않음)
    const q = p.quad.map(([x, y]) => [x * a.W, y * a.H]), lean = (u, v) => Math.abs(Math.atan2(v[0] - u[0], v[1] - u[1])) * 180 / Math.PI;
    if (Math.max(lean(q[0], q[3]), lean(q[1], q[2])) > P.tilt) return [false, 'tilt'];
    if (prev && prev.paper && Math.hypot(...[0, 1].map(k => p.quad.reduce((s, c, i) => s + Math.abs(c[k] - prev.paper.quad[i][k]), 0) / 4)) > P.motion) return [false, 'move'];
    if (a.sharp < P.sharp || a.edge < 12) return [false, 'blur'];
    if (a.text != null && a.text < 0.004) return [false, 'notext'];
    return [true, 'hold'];
  }
  const secEnd = (a, P) => !!a.paper && !a.paper.touch.b && a.paper.quad.every(([, y]) => y < 1 - P.margin);   // 영수증 맨 아래가 보임
  // 종이 부분을 폭 144칸으로 편 뒤 줄무늬만 남긴 그림 (겹친 곳 찾기용)
  function stripOf(src, paper) {
    const W = src.width || src.videoWidth, H = src.height || src.videoHeight, G = grayOf(src, 0, 0, W, H, 960), { w, h } = G, q = paper.quad, N = 144;
    // 가운데 선을 따라 내려가며 그 선에 직각으로 읽음. 위아래가 화면 밖으로 잘린 채 조금 기울어도 글줄이 나란해짐
    const pt = i => [q[i][0] * w, q[i][1] * h], mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], T = mid(pt(0), pt(1)), D = mid(pt(3), pt(2)), tall = Math.hypot(D[0] - T[0], D[1] - T[1]) || 1;
    const ex = (D[1] - T[1]) / tall, ey = -(D[0] - T[0]) / tall, across = (a, b) => (b[0] - a[0]) * ex + (b[1] - a[1]) * ey, w0 = across(pt(0), pt(1)), w1 = across(pt(3), pt(2));
    const M = Math.max(8, Math.round(N * tall / Math.max(1, (w0 + w1) / 2))), o = new Float32Array(N * M), g = G.g;
    for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) {
      const v = (y + .5) / M, u = ((x + .5) / N - .5) * 0.92 * (w0 * (1 - v) + w1 * v), at = k => T[k] * (1 - v) + D[k] * v + u * (k ? ey : ex);
      const X = Math.min(w - 1.001, Math.max(0, at(0) - .5)), Y = Math.min(h - 1.001, Math.max(0, at(1) - .5)), i = X | 0, j = Y | 0, a = X - i, b = Y - j, k = j * w + i;
      o[y * N + x] = (g[k] * (1 - a) + g[k + 1] * a) * (1 - b) + (g[k + w] * (1 - a) + g[k + w + 1] * a) * b;
    }
    // 가는 획이 반 칸 어긋나도 맞도록 살짝 뭉갬
    for (const [st, hz] of [[1, 1], [N, 0]]) { const c = o.slice(); for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) { const i = y * N + x, l = hz ? x > 0 : y > 0, r = hz ? x < N - 1 : y < M - 1; o[i] = (c[l ? i - st : i] + 2 * c[i] + c[r ? i + st : i]) / 4; } }
    // 넓은 명암 차이(그림자)는 빼고 글자 무늬만
    const f = new Float32Array(N * M), R = 8;
    for (let y = 0; y < M; y++) for (let x = 0; x < N; x++) { let s = 0, n = 0; for (let v = Math.max(0, y - R); v <= Math.min(M - 1, y + R); v += 2) for (let u = Math.max(0, x - R); u <= Math.min(N - 1, x + R); u += 2) { s += o[v * N + u]; n++; } f[y * N + x] = o[y * N + x] - s / n; }
    // 줄 간격·칸 위치처럼 어느 줄이나 똑같은 무늬는 빼고, 글자마다 다른 무늬만 남김
    for (let y = 0; y < M; y++) { let s = 0; for (let x = 0; x < N; x++) s += f[y * N + x]; for (let x = 0; x < N; x++) f[y * N + x] -= s / N; }
    for (let x = 0; x < N; x++) { let s = 0; for (let y = 0; y < M; y++) s += f[y * N + x]; for (let y = 0; y < M; y++) f[y * N + x] -= s / M; }
    return { d: f, w: N, h: M };
  }
  // 앞 토막 a 의 아래쪽과 지금 화면 b 의 위쪽이 겹치는 비율(지금 화면 높이 기준). 못 찾으면 null
  // 24줄씩 끊어 위아래 3줄까지 어긋남을 봐주고 맞춰, 거리가 조금 달라져도 찾게 함
  function overlapOf(a, b) {
    const N = a.w, B = 24, J = 3; let best = [0, 0], second = 0; const all = [];
    const ncc = (ya, yb) => { let s = 0, p = 0, q = 0; for (let y = 0; y < B; y++) for (let x = y & 1; x < N; x += 2) { const u = a.d[(ya + y) * N + x], v = b.d[(yb + y) * N + x]; s += u * v; p += u * u; q += v * v; } return p && q ? s / Math.sqrt(p * q) : 0; };
    const at = len => {
      let s = 0, n = 0;
      for (let y = 0; y + B <= len; y += B) { let m = -1; for (let j = -J; j <= J; j++) { const ya = a.h - len + y + j; if (ya >= 0 && ya + B <= a.h) m = Math.max(m, ncc(ya, y)); } s += m; n++; }
      return [s / n, len];
    };
    for (let len = B * 2; len <= Math.min(a.h, b.h); len += 2) all.push(at(len));
    for (const c of all) if (c[0] > best[0]) best = c;
    for (const c of all) if (Math.abs(c[1] - best[1]) > 10 && c[0] > second) second = c[0];
    return best[0] >= 0.45 && best[0] - second >= 0.08 ? best[1] / b.h : null;
  }
  // 다음 토막을 찍어도 되는 자리인지 → [되는지, 안내 코드]
  function secPlace(ov, end) {
    if (ov == null) return [false, 'secLost'];
    if (!end && ov > 0.5) return [false, 'secDown'];   // 맨 아래가 보이면 더 내려갈 곳이 없으니 많이 겹쳐도 찍음
    return ov < 0.2 ? [false, 'secLost'] : [true, 'hold'];
  }
  // 괜찮은 상태가 이어진 시간 재기. 판정이 한 장면만 튀면(테두리·초점 떨림) 처음부터 다시 세지 않음. 움직임·잘림·글자 없음은 바로 다시 셈
  // 화면 분석이 끊긴 시간은 세지 않고, 처음 자리에서 조금씩 밀려난 거리도 모아서 봄 (paper·motion 을 줄 때)
  function holdStep(s, ok, code, now, paper, motion) {
    const gap = s.at ? now - s.at : 0, usual = s.gap || gap; s.at = now;
    if (gap > Math.max(600, 2.5 * usual)) s.okSince = 0; else if (gap) s.gap = usual * 0.8 + gap * 0.2;
    const far = s.okSince && paper && s.from && motion ? paper.quad.reduce((d, q, i) => d + Math.hypot(q[0] - s.from[i][0], q[1] - s.from[i][1]), 0) / 4 : null;
    if (ok && far != null && far > motion * 1.8) s.okSince = 0;
    if (ok) { if (!s.okSince) { s.okSince = now; s.from = paper ? paper.quad : null; } s.miss = 0; return; }
    s.miss = (s.miss || 0) + 1;
    // 한 장면이 흐려지면 테두리도 튀어 '움직임'이 두 번(튈 때·돌아올 때) 나옴. 바로 처음 자리로 돌아왔으면 이어서 셈
    const back = code === 'move' && far != null, most = back && far <= motion ? 2 : 1;
    if (s.miss > most || !back && !['blur', 'tilt', 'small', 'res', 'glare', 'dark'].includes(code)) s.okSince = 0;
  }
  // 찍는 순간 검사에 떨어진 횟수. 3번 잇달아 떨어지면 5초 쉬면서 수동 찍기를 알려 줌
  const RETRY = 3, REST = 5000;
  function retryStep(s, now) { s.retry = (s.retry || 0) + 1; s.fail = (s.fail || 0) + 1; s.again = now; s.okSince = 0; s.miss = 0; s.at = 0; if (s.fail >= RETRY) { s.fail = 0; s.rest = now + REST; } }
  // 늦게 나온 사진(p)이 누른 순간 화면(f)보다 못하지 않은지: 더 흐리거나, 영수증이 사라지거나, 더 잘렸으면 안 씀
  function photoOk(p, f) {
    if (!f) return true;
    if (p.sharp < f.sharp - 0.03) return false;
    if (!f.paper) return true;
    if (!p.paper || p.paper.frac < 0.6 * f.paper.frac) return false;
    if (p.paper.glare > 0.25 && p.paper.glare > f.paper.glare + 0.10 || p.paper.bright < Math.min(90, f.paper.bright - 5)) return false;   // 사진에만 빛이 번지거나 어두워짐
    const n = x => Object.values(x.paper.touch).filter(Boolean).length;
    return n(p) <= n(f);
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
#ac .sec{position:absolute;left:50%;transform:translateX(-50%);bottom:14px;min-height:44px;background:#000a;color:#fff;border:1px solid #ffffff66;border-radius:22px;padding:0 18px;font-size:15px;font-weight:700}#ac .sec.on{background:#00463c;border-color:#7fdc9f}#ac .sec.nudge{border-color:#ffcf5a;color:#ffcf5a}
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
    root.innerHTML = `<div class="vw"><video playsinline muted autoplay></video><canvas class="ov"></canvas><div class="msg">${tx('none')}</div><button type="button" class="sec">${tx('secStart')}</button><div class="set" hidden></div><div class="flash"></div></div>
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
    const secBtn = $q('.sec'); let sec = null;   // 이어 찍기: { files, strip }
    const finish = info => { const files = sec.files; close(); onShot(files.length > 1 ? files : files[0], { ...info, long: files.length }); };
    secBtn.addEventListener('click', () => {
      if (state.busy) return;
      if (sec && sec.files.length) return finish(sec.info);
      sec = sec ? null : { files: [], strip: null, info: null }; state.okSince = 0; state.t0 = performance.now();
      secBtn.classList.toggle('on', !!sec); secBtn.classList.remove('nudge');
    });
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
      const flash = () => { const fl = $q('.flash'); fl.style.opacity = 0.7; setTimeout(() => fl.style.opacity = 0, 120); };
      if (how !== 'auto') flash();
      try {
        // 누른 순간의 화면을 먼저 잡아 둠. 사진 기능은 몇 초 늦게 찍히기도 해서, 그사이 폰이 움직였으면 이 화면을 씀
        const c = document.createElement('canvas'); c.width = video.videoWidth; c.height = video.videoHeight;
        c.getContext('2d').drawImage(video, 0, 0);
        const t1 = performance.now();
        let blob = null, a = null, used = 'frame', lag = 0;
        try { a = analyze(c); } catch (e) { if (how === 'auto') throw e; a = state.lastA; }   // 저절로 찍을 때는 검사 못 한 화면을 쓰지 않음
        // 잇달아 두 장면을 더 보고 가장 선명한 것을 씀 (영수증이 사라지거나 더 잘린 장면은 안 씀)
        const P = PRESETS[prefs().preset] || PRESETS.normal, sharpest = a ? a.sharp : 0; let picked = 0;
        const c2 = document.createElement('canvas'); c2.width = c.width; c2.height = c.height;
        for (let i = 1; i <= 2 && a; i++) {
          await new Promise(r => setTimeout(r, 70));
          if (!ui || ui.root !== root) return;   // 그사이 닫음
          c2.getContext('2d').drawImage(video, 0, 0); let b; try { b = analyze(c2); } catch (e) { break; }
          if (b.sharp > a.sharp + 0.01 && photoOk(b, a) && (how === 'auto' ? (sec ? judgeSec(b, P, null, !sec.files.length) : judge(b, P, null))[0] : true)) { c.getContext('2d').drawImage(c2, 0, 0); a = b; picked = i; }
        }
        c2.width = c2.height = 0;
        if (how === 'auto') {   // 찍는 순간의 화면을 한 번 더 판정: 그사이 흔들리거나 벗어났으면 찍지 않고 계속 봄
          const re = sec ? judgeSec(a, P, state.lastA, !sec.files.length) : judge(a, P, state.lastA);
          if (!setBox.hidden) { state.okSince = 0; state.at = 0; state.busy = false; return; }   // 그사이 설정창을 엶
          if (!re[0]) { retryStep(state, performance.now()); state.busy = false; state.why = state.why || {}; state.why['re_' + re[1]] = (state.why['re_' + re[1]] || 0) + 1; return; }
          flash();
        }
        // 안드로이드 크롬: 사진 기능으로 원래 화질 사진 (안 되면 동영상 한 장면)
        try {
          if (typeof ImageCapture !== 'undefined') {
            const ic = new ImageCapture(stream.getVideoTracks()[0]);
            blob = await Promise.race([ic.takePhoto(), new Promise((_, no) => setTimeout(() => no(new Error('timeout')), 2500))]);
            lag = Math.round(performance.now() - t1);
            const bm = await createImageBitmap(blob), pa = analyze(bm); bm.close();
            if (photoOk(pa, a)) { a = pa; used = 'photo'; } else blob = null;
          }
        } catch (e) { blob = null; }
        if (!blob) blob = await new Promise(ok => c.toBlob(ok, 'image/jpeg', 0.95));
        if (!blob) throw new Error('사진을 만들지 못함');   // 빈 파일을 넘기지 않음
        const info = { mode: how, shot: used, lag, preset: prefs().preset, w: video.videoWidth, h: video.videoHeight,
          sharp: a ? +a.sharp.toFixed(3) : null, tilt: a && a.paper ? +a.paper.tilt.toFixed(1) : null, waited_ms: Math.round(performance.now() - state.t0),
          last: state.code || '', why: state.why || {}, picked, gain: a ? +(a.sharp - sharpest).toFixed(3) : 0, retry: state.retry || 0 };   // why: 기다리는 동안 어떤 이유로 안 찍혔는지 횟수 (기준 조정용)
        const file = new File([blob], sec ? `camera${sec.files.length + 1}.jpg` : 'camera.jpg', { type: 'image/jpeg' });
        if (!ui || ui.root !== root) return;
        if (sec) {   // 이어 찍기: 맨 아래가 보이거나 6장이면 저절로 끝냄
          let fa = null; try { fa = analyze(c); } catch (e) {}
          const end = !!fa && secEnd(fa, P);
          if (how === 'auto' && end && sec.swap) sec.files.pop(); else sec.before = sec.strip;
          sec.files.push(file); sec.info = info; sec.end = end; if (fa && fa.paper) sec.strip = stripOf(c, fa.paper);
          c.width = c.height = 0;
          if (how === 'auto' && end || sec.files.length >= 6) return finish(info);
          secBtn.textContent = tx('secN', sec.files.length) + ' · ' + tx('secDone');
          state.okSince = 0; state.at = 0; state.prev = null; state.t0 = performance.now(); state.busy = false; return;
        }
        close();
        onShot(file, info);
      } catch (e) { console.warn('촬영 실패', e); retryStep(state, performance.now()); state.busy = false; }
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
      let [ok, code, long] = sec ? judgeSec(a, P, state.prev, !sec.files.length) : judge(a, P, state.prev);
      if (sec) {
        long = false;
        if (ok && sec.files.length && sec.strip) { try {
          const end = secEnd(a, P), st = stripOf(video, a.paper), ov = overlapOf(sec.strip, st);
          [ok, code] = sec.end && end && ov > 0.9 ? [false, 'secDone'] : secPlace(ov, end);   // 맨 아래를 이미 손으로 찍었으면 같은 곳을 또 찍지 않음
          sec.swap = ok && end && ov > 0.5 && !!sec.before && (overlapOf(sec.before, st) || 0) >= 0.2;   // 앞 장과 거의 같은 마지막 장: 그 앞 장과도 이어지면 앞 장을 대신함
        } catch (e) { ok = false; code = 'secDown'; } }
        secBtn.classList.toggle('nudge', code === 'secDone');
      }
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
      holdStep(state, ok, code, now, a.paper, P.motion);
      const resting = now < (state.rest || 0);
      if (!setBox.hidden || resting) state.okSince = 0;   // 설정창이 열렸거나 쉬는 동안은 세지 않음 (닫자마자 찍히지 않게)
      sh.style.setProperty('background', ok && pf.auto && state.okSince ? `conic-gradient(#7fdc9f ${Math.min(100, Math.round((now - state.okSince) / P.hold * 100))}%, #fff 0)` : '#fff', 'important');   // 언제 찍히는지 진행 표시
      if (!sec) secBtn.classList.toggle('nudge', !ok && (code === 'split' || code === 'long') && now - state.t0 > 1500);
      const waited = (now - state.t0) / 1000;
      const nudge = resting || !ok && waited >= pf.hintSec;   // 오래 안 맞으면 수동 찍기 버튼을 알려 줌 (저절로 찍지는 않음)
      sh.classList.toggle('nudge', nudge);
      msg.textContent = resting ? tx('giveup') : state.again && now - state.again < 900 ? tx('again') : tx(code) + (long && code !== 'long' ? ' · ' + tx('long') : '') + (nudge && code !== 'long' ? ' · ' + tx('hint') : '');
      if (pf.auto && ok && state.okSince && now - state.okSince >= P.hold) return shoot('auto');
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

  return { open, close, photoOk, zoomBox, textQuad, paperAround, grayOf, analyze, findPaper, sharpness, judge, judgeSec, secEnd, stripOf, overlapOf, secPlace, holdStep, libraryWarnings, PRESETS, prefs, savePrefs };
})();
if (typeof module !== 'undefined') module.exports = AutoCap;
