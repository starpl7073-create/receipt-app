// 사진 보정 (글자 인식 전에): 종이 영역 찾기 → 기울기 바로잡기 → 그림자·조명 고르게
// PC photo_fix.py 를 OpenCV 없이 옮긴 것. 실제 영수증 15장에서 정답 낱말 67% → 74% (2026-12-08, fix_sim.py)
// 순수 계산만 써서 폰 브라우저와 Node 시험에서 결과가 같다. 확신이 없으면 그 단계는 건너뛴다.
const PhotoFix = (() => {
  // 흑백 (0~255 실수)
  function grayOf(px, w, h) {
    const g = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) g[i] = px[i * 4] * 0.299 + px[i * 4 + 1] * 0.587 + px[i * 4 + 2] * 0.114;
    return g;
  }

  // 줄이기: PIL 의 BILINEAR(삼각 필터) 와 같은 계산. 파이썬에서 잰 결과와 똑같이 나오게
  // (칸 평균으로 줄이면 글자 점이 달라져 실제 영수증 점수가 74% → 69% 로 떨어짐)
  function coeffs(inSize, outSize) {
    const scale = inSize / outSize, fs = Math.max(scale, 1), support = fs, list = [];
    for (let i = 0; i < outSize; i++) {
      const center = (i + 0.5) * scale;
      const a = Math.max(0, Math.trunc(center - support + 0.5)), b = Math.min(inSize, Math.trunc(center + support + 0.5));
      const ws = []; let tot = 0;
      for (let j = a; j < b; j++) { const v = Math.max(0, 1 - Math.abs((j - center + 0.5) / fs)); ws.push(v); tot += v; }
      list.push({ a, ws: ws.map(v => tot ? v / tot : 0) });
    }
    return list;
  }
  function shrink(g, w, h, k) {
    const nw = Math.max(1, Math.round(w * k)), nh = Math.max(1, Math.round(h * k));
    const cx = coeffs(w, nw), cy = coeffs(h, nh), tmp = new Float32Array(nw * h), out = new Float32Array(nw * nh);
    for (let y = 0; y < h; y++) for (let x = 0; x < nw; x++) {   // 가로 (입력은 0~255 정수로 자름: PIL 과 같게)
      const { a, ws } = cx[x]; let s = 0;
      for (let j = 0; j < ws.length; j++) s += Math.min(255, Math.max(0, Math.trunc(g[y * w + a + j]))) * ws[j];
      tmp[y * nw + x] = Math.min(255, Math.max(0, Math.round(s)));
    }
    for (let y = 0; y < nh; y++) {
      const { a, ws } = cy[y];
      for (let x = 0; x < nw; x++) { let s = 0; for (let j = 0; j < ws.length; j++) s += tmp[(a + j) * nw + x] * ws[j]; out[y * nw + x] = Math.min(255, Math.max(0, Math.round(s))); }
    }
    return { g: out, w: nw, h: nh };
  }

  function otsu(g) {
    const hist = new Float64Array(256);
    for (let i = 0; i < g.length; i++) hist[Math.max(0, Math.min(255, g[i] | 0))]++;
    let tot = g.length, sumAll = 0;
    for (let t = 0; t < 256; t++) sumAll += t * hist[t];
    let wb = 0, sb = 0, best = -1, th = 128;
    for (let t = 0; t < 256; t++) {
      wb += hist[t];
      if (wb === 0 || wb === tot) continue;
      sb += t * hist[t];
      const mb = sb / wb, mf = (sumAll - sb) / (tot - wb), v = wb * (tot - wb) * (mb - mf) ** 2;
      if (v > best) { best = v; th = t; }
    }
    return th;
  }

  // 정사각 최대/최소 필터 (0/1 또는 실수), 가장자리는 반대쪽으로 이어 붙임(np.roll 과 같음)
  function boxMax(m, w, h, r, isMin = false) {
    let src = Float32Array.from(m), out = Float32Array.from(m);
    const better = isMin ? (a, b) => a < b : (a, b) => a > b;
    for (let pass = 0; pass < 2; pass++) {
      src = Float32Array.from(out);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        let v = out[y * w + x];
        for (let d = 1; d <= r; d++) {
          let a, b;
          if (pass === 0) { a = src[y * w + (x - d + w) % w]; b = src[y * w + (x + d) % w]; }
          else { a = src[((y - d + h) % h) * w + x]; b = src[((y + d) % h) * w + x]; }
          if (better(a, v)) v = a; if (better(b, v)) v = b;
        }
        out[y * w + x] = v;
      }
    }
    return out;
  }

  function largestComponent(m, w, h) {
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
    const out = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) out[i] = lab[i] === bid && bid ? 1 : 0;
    return { m: out, n: best };
  }

  function fillHoles(m, w, h) {   // 바깥에서 닿지 않는 빈칸 = 글자 구멍 → 채움
    const outside = new Uint8Array(w * h), st = new Int32Array(w * h); let sp = 0;
    const push = p => { if (!m[p] && !outside[p]) { outside[p] = 1; st[sp++] = p; } };
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    while (sp) {
      const p = st[--sp], x = p % w, y = (p / w) | 0;
      if (x > 0) push(p - 1); if (x < w - 1) push(p + 1); if (y > 0) push(p - w); if (y < h - 1) push(p + w);
    }
    const out = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) out[i] = outside[i] ? 0 : 1;
    return out;
  }

  // 종이 마스크 (긴 변 200). 종이가 사진의 20~92%일 때만, 아니면 null
  function paperMask(g, w, h) {
    const s = shrink(g, w, h, 200 / Math.max(w, h)), th = otsu(s.g);
    let b = new Float32Array(s.g.length);
    for (let i = 0; i < b.length; i++) b[i] = s.g[i] > th ? 1 : 0;
    b = boxMax(boxMax(b, s.w, s.h, 3), s.w, s.h, 3, true);   // 닫기
    const c = largestComponent(b, s.w, s.h), frac = c.n / b.length;
    if (frac < 0.2 || frac > 0.92) return null;
    const m = boxMax(fillHoles(c.m, s.w, s.h), s.w, s.h, 1);
    return { m, w: s.w, h: s.h };
  }

  // 글자 줄 기울기(도). 어두운 글자 점을 여러 각도로 돌려 가로 투영 → 줄이 가장 또렷한 각도.
  // 왼쪽 절반과 오른쪽 절반이 같은 각도를 가리킬 때만 믿는다 (배경 모니터·벽 글자에 속지 않게)
  function textAngle(g, w, h, mask) {
    const s = 800 / Math.max(w, h) < 1 ? shrink(g, w, h, 800 / Math.max(w, h)) : { g, w, h };
    const W = s.w, H = s.h, S = s.g, ii = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += S[y * W + x]; ii[(y + 1) * (W + 1) + x + 1] = ii[y * (W + 1) + x + 1] + row; } }
    const r = 7, PX = [], PY = [];
    for (let y = 0; y < H; y++) {
      const y0 = Math.max(0, y - r), y1 = Math.min(H, y + r + 1);
      for (let x = 0; x < W; x++) {
        const x0 = Math.max(0, x - r), x1 = Math.min(W, x + r + 1);
        const mean = (ii[y1 * (W + 1) + x1] - ii[y0 * (W + 1) + x1] - ii[y1 * (W + 1) + x0] + ii[y0 * (W + 1) + x0]) / ((y1 - y0) * (x1 - x0));
        if (S[y * W + x] >= mean - 25) continue;
        if (mask) { const my = Math.min(mask.h - 1, Math.floor(y * mask.h / H)), mx = Math.min(mask.w - 1, Math.floor(x * mask.w / W)); if (!mask.m[my * mask.w + mx]) continue; }
        PX.push(x - W / 2); PY.push(y - H / 2);
      }
    }
    if (PX.length < 200) return 0;
    const n = PX.length, R = Math.ceil(Math.hypot(W, H)) + 4, hist = new Float64Array(2 * R + 1);
    const score = (a, side = 0) => {   // side: 0 전체, -1 왼쪽, 1 오른쪽
      const t = a * Math.PI / 180, c = Math.cos(t), sn = Math.sin(t);
      hist.fill(0);
      for (let i = 0; i < n; i++) {
        if (side < 0 ? PX[i] >= 0 : side > 0 ? PX[i] < 0 : false) continue;
        hist[Math.round(PY[i] * c - PX[i] * sn) + R]++;
      }
      let v = 0; for (let i = 0; i < hist.length; i++) v += hist[i] * hist[i];
      return v;
    };
    const argmax = (list, f) => { let b = list[0], bv = -1; for (const a of list) { const v = f(a); if (v > bv) { bv = v; b = a; } } return b; };
    const coarse = []; for (let a = -15; a <= 15.001; a += 0.5) coarse.push(Math.round(a * 10) / 10);
    const best = argmax(coarse, a => score(a));
    const fineList = []; for (let a = best - 0.5; a <= best + 0.501; a += 0.1) fineList.push(Math.round(a * 10) / 10);
    const fine = argmax(fineList, a => score(a));
    if (score(fine) < score(0) * 1.03) return 0;   // 돌려도 별 차이 없음
    let nl = 0; for (let i = 0; i < n; i++) if (PX[i] < 0) nl++;
    if (nl < 100 || n - nl < 100) return 0;
    const la = argmax(coarse, a => score(a, -1)), ra = argmax(coarse, a => score(a, 1));
    if (Math.abs(la - ra) > 2.5) return 0;
    return fine;
  }

  // 돌리기 (양수 = 시계 반대). 캔버스가 커지고 테두리는 가장자리 색 반복. 이중 선형 보간
  function rotate(px, w, h, angle) {
    const t = angle * Math.PI / 180, c = Math.cos(t), s = Math.sin(t);
    const nw = Math.floor(h * Math.abs(s) + w * Math.abs(c)), nh = Math.floor(h * Math.abs(c) + w * Math.abs(s));
    const out = new Uint8ClampedArray(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      const yy = y - nh / 2;
      for (let x = 0; x < nw; x++) {
        const xx = x - nw / 2;
        let sx = c * xx - s * yy + w / 2, sy = s * xx + c * yy + h / 2;
        sx = Math.min(Math.max(sx, 0), w - 1.001); sy = Math.min(Math.max(sy, 0), h - 1.001);
        const x0 = sx | 0, y0 = sy | 0, fx = sx - x0, fy = sy - y0, o = (y * nw + x) * 4;
        const a = (y0 * w + x0) * 4, b = a + 4, d = a + w * 4, e = d + 4;
        for (let k = 0; k < 3; k++)
          out[o + k] = px[a + k] * (1 - fx) * (1 - fy) + px[b + k] * fx * (1 - fy) + px[d + k] * (1 - fx) * fy + px[e + k] * fx * fy;
        out[o + 3] = 255;
      }
    }
    return { px: out, w: nw, h: nh };
  }

  function percentile(arr, p) {
    const a = Float32Array.from(arr).sort(), i = (a.length - 1) * p / 100, lo = Math.floor(i), hi = Math.ceil(i);
    return a[lo] + (a[hi] - a[lo]) * (i - lo);
  }

  // 키우기: 이중 선형 (픽셀 중심 맞춤)
  function sampleUp(src, sw, sh, w, h) {
    const out = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      let fy = (y + 0.5) * sh / h - 0.5; fy = Math.min(Math.max(fy, 0), sh - 1);
      const y0 = Math.floor(fy), y1 = Math.min(sh - 1, y0 + 1), ty = fy - y0;
      for (let x = 0; x < w; x++) {
        let fx = (x + 0.5) * sw / w - 0.5; fx = Math.min(Math.max(fx, 0), sw - 1);
        const x0 = Math.floor(fx), x1 = Math.min(sw - 1, x0 + 1), tx = fx - x0;
        out[y * w + x] = (src[y0 * sw + x0] * (1 - tx) + src[y0 * sw + x1] * tx) * (1 - ty) + (src[y1 * sw + x0] * (1 - tx) + src[y1 * sw + x1] * tx) * ty;
      }
    }
    return out;
  }

  // 그림자·조명 지우기: 작게 줄인 종이 밝기(글자 지우고 흐림)로 나눈다. 종이 안이 고르지 않을 때만
  function flattenLight(px, w, h, mask) {
    const s = shrink(grayOf(px, w, h), w, h, 150 / Math.max(w, h)), SW = s.w, SH = s.h;
    let bg = boxMax(s.g, SW, SH, 2);
    for (let it = 0; it < 3; it++) {   // 평균 흐림 3번 (세로, 가로)
      let t = new Float32Array(bg.length);
      for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) t[y * SW + x] = (bg[y * SW + x] + bg[((y + 1) % SH) * SW + x] + bg[((y - 1 + SH) % SH) * SW + x]) / 3;
      bg = new Float32Array(t.length);
      for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) bg[y * SW + x] = (t[y * SW + x] + t[y * SW + (x + 1) % SW] + t[y * SW + (x - 1 + SW) % SW]) / 3;
    }
    let mm = null; const inside = [];
    if (mask) {
      mm = new Float32Array(SW * SH);
      for (let y = 0; y < SH; y++) for (let x = 0; x < SW; x++) {
        const v = mask.m[Math.min(mask.h - 1, Math.floor(y * mask.h / SH)) * mask.w + Math.min(mask.w - 1, Math.floor(x * mask.w / SW))];
        mm[y * SW + x] = v; if (v) inside.push(bg[y * SW + x]);
      }
    } else for (const v of bg) inside.push(v);
    if (!inside.length || percentile(inside, 95) - percentile(inside, 5) < 35) return false;
    for (let i = 0; i < bg.length; i++) bg[i] = Math.min(255, Math.max(1, Math.round(bg[i])));
    const big = sampleUp(bg, SW, SH, w, h), soft = mm ? sampleUp(mm, SW, SH, w, h) : null;
    for (let i = 0; i < w * h; i++) {
      let gain = 235 / Math.max(big[i], 1);
      if (soft) gain = gain * soft[i] + (1 - soft[i]);
      const o = i * 4; px[o] = px[o] * gain; px[o + 1] = px[o + 1] * gain; px[o + 2] = px[o + 2] * gain;   // Uint8Clamped 가 0~255 로 자름
    }
    return true;
  }

  // RGBA 픽셀 → 보정된 RGBA 픽셀 (Node 시험에서도 이 함수를 그대로 씀)
  function fixPixels(px, w, h) {
    const info = { angle: 0, shadow: false, paper: false };
    let g = grayOf(px, w, h), mask = paperMask(g, w, h);
    if (!mask) return { px, w, h, info };   // 종이를 못 찾으면 건드리지 않음 (배경 선·손에 속지 않게, PC 와 같음)
    const a = textAngle(g, w, h, mask);
    if (Math.abs(a) >= 0.4 && Math.abs(a) <= 15) {
      const r = rotate(px, w, h, a); px = r.px; w = r.w; h = r.h;
      info.angle = Math.round(a * 100) / 100;
      if (mask) mask = paperMask(grayOf(px, w, h), w, h);   // 돌린 뒤 종이 영역 다시
    } else px = new Uint8ClampedArray(px);
    info.shadow = flattenLight(px, w, h, mask);
    info.paper = !!mask;
    return { px, w, h, info };
  }

  // 캔버스 → 보정된 캔버스 (실패하면 원래 캔버스)
  function fix(canvas) {
    try {
      const W = canvas.width, H = canvas.height, ctx = canvas.getContext('2d', { willReadFrequently: true });
      const r = fixPixels(ctx.getImageData(0, 0, W, H).data, W, H);
      if (!r.info.angle && !r.info.shadow) return { canvas, info: r.info };
      const c = new OffscreenCanvas(r.w, r.h);
      c.getContext('2d').putImageData(new ImageData(r.px, r.w, r.h), 0, 0);
      return { canvas: c, info: r.info };
    } catch (e) { console.warn('사진 보정 실패', e); return { canvas, info: null }; }
  }

  // 원근 펴기: 종이 네 모서리(0~1, 왼쪽 위부터 시계 방향) → 반듯한 직사각형. 비스듬히 찍은 사진(특히 수동 찍기)용
  function homography(src, dst) {   // dst(출력) 점 → src(원본) 점 으로 가는 3x3
    const A = [], b = [];
    for (let i = 0; i < 4; i++) { const [x, y] = dst[i], [u, v] = src[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v); }
    for (let c = 0; c < 8; c++) {   // 가우스 소거
      let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
      if (Math.abs(A[c][c]) < 1e-12) return null;
      for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c]; }
    }
    return b.map((v, i) => v / A[i][i]).concat(1);
  }
  function warp(canvas, quad, pad = 0.012) {
    const W = canvas.width, H = canvas.height;
    const cx = quad.reduce((s, q) => s + q[0], 0) / 4, cy = quad.reduce((s, q) => s + q[1], 0) / 4;
    const P = quad.map(([x, y]) => [Math.min(W - 1, Math.max(0, (x + (x - cx) * pad * 2) * W)), Math.min(H - 1, Math.max(0, (y + (y - cy) * pad * 2) * H))]);
    const d = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    let ow = Math.round((d(P[0], P[1]) + d(P[3], P[2])) / 2), oh = Math.round((d(P[0], P[3]) + d(P[1], P[2])) / 2);
    const k = Math.min(1, 2000 / Math.max(ow, oh)); ow = Math.max(8, Math.round(ow * k)); oh = Math.max(8, Math.round(oh * k));
    const m = homography(P, [[0, 0], [ow - 1, 0], [ow - 1, oh - 1], [0, oh - 1]]); if (!m) return null;
    const sp = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data, out = new Uint8ClampedArray(ow * oh * 4);
    for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
      const z = m[6] * x + m[7] * y + 1, u = (m[0] * x + m[1] * y + m[2]) / z, v = (m[3] * x + m[4] * y + m[5]) / z;
      const x0 = Math.min(W - 2, Math.max(0, Math.floor(u))), y0 = Math.min(H - 2, Math.max(0, Math.floor(v))), fx = Math.min(1, Math.max(0, u - x0)), fy = Math.min(1, Math.max(0, v - y0));
      const i00 = (y0 * W + x0) * 4, i10 = i00 + 4, i01 = i00 + W * 4, i11 = i01 + 4, o = (y * ow + x) * 4;
      for (let c = 0; c < 3; c++) out[o + c] = (sp[i00 + c] * (1 - fx) + sp[i10 + c] * fx) * (1 - fy) + (sp[i01 + c] * (1 - fx) + sp[i11 + c] * fx) * fy;
      out[o + 3] = 255;
    }
    const c = new OffscreenCanvas(ow, oh); c.getContext('2d').putImageData(new ImageData(out, ow, oh), 0, 0);
    return c;
  }
  // 종이를 확실히 찾았고 비스듬할 때만 편다 (못 찾았거나 이미 반듯하면 그대로)
  function flatten(canvas, paper) {
    if (!paper || !paper.quad) return { canvas, why: 'nopaper' };
    if (paper.frac < 0.12 || paper.frac > 0.96) return { canvas, why: 'frac' };
    if ((paper.sq || paper.rect || 0) < 0.9) return { canvas, why: 'shape' };
    // 화면 가장자리에 닿은 종이(잘린 긴 영수증 등)는 모서리를 잘못 잡기 쉬워서 펴지 않음 (합성 300장: 닿은 것까지 펴면 잘못 편 것 19% → 빼면 2%)
    if (paper.touch && Object.values(paper.touch).some(Boolean)) return { canvas, why: 'touch' };
    if (paper.keystone > 0.97 && paper.tilt < 1.5 && paper.frac > 0.6) return { canvas, why: 'straight' };
    const c = warp(canvas, paper.quad); return c ? { canvas: c, why: 'warp' } : { canvas, why: 'fail' };
  }

  return { fix, fixPixels, warp, flatten };
})();
if (typeof module !== 'undefined') module.exports = PhotoFix;
