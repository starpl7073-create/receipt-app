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
  // 종이(영수증) 찾기: 밝은 부분 중 가장 큰 덩어리 → 네 모서리
  function findPaper(G) {
    const { g, w, h } = G, th = otsu(g);
    let m = new Uint8Array(w * h); for (let i = 0; i < m.length; i++) m[i] = g[i] > th ? 1 : 0;
    m = morph(morph(m, w, h, 2, true), w, h, 2, false);   // 닫기 (글자 구멍 메움)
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
    const frac = best / (w * h);
    if (!bid || frac < 0.04) return null;
    let x0 = w, y0 = h, x1 = 0, y1 = 0, sum = 0, glare = 0;
    let tl = [0, 0, 1e9], br = [0, 0, -1e9], tr = [0, 0, -1e9], bl = [0, 0, 1e9];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; if (lab[i] !== bid) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      sum += g[i]; if (g[i] >= 250) glare++;
      const a = x + y, b = x - y;
      if (a < tl[2]) tl = [x, y, a]; if (a > br[2]) br = [x, y, a];
      if (b > tr[2]) tr = [x, y, b]; if (b < bl[2]) bl = [x, y, b];
    }
    const N = (p) => [p[0] / (w - 1), p[1] / (h - 1)];
    const quad = [N(tl), N(tr), N(br), N(bl)];   // 0~1 좌표, 시계 방향
    // 모서리 꼭짓점으로 만든 사각형 넓이 vs 실제 덩어리 넓이 (사각형 모양인지)
    const P = [tl, tr, br, bl]; let qa = 0;
    for (let i = 0; i < 4; i++) { const p = P[i], q = P[(i + 1) % 4]; qa += p[0] * q[1] - q[0] * p[1]; }
    qa = Math.abs(qa) / 2;
    const d = (p, q) => Math.hypot((p[0] - q[0]) * w, (p[1] - q[1]) * h);
    const top = d(quad[0], quad[1]), bot = d(quad[3], quad[2]), lef = d(quad[0], quad[3]), rig = d(quad[1], quad[2]);
    const ang = (p, q) => Math.atan2((q[1] - p[1]) * h, (q[0] - p[0]) * w) * 180 / Math.PI;
    const tilt = Math.max(Math.abs(ang(quad[0], quad[1])), Math.abs(ang(quad[3], quad[2])));   // 가로 변이 수평에서 벗어난 정도
    const mask = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) mask[i] = lab[i] === bid ? 1 : 0;
    return {
      mask, mw: w, mh: h, quad, frac, rect: qa ? Math.min(1, best / qa) : 0,
      box: [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h],
      touch: { t: y0 <= 1, b: y1 >= h - 2, l: x0 <= 1, r: x1 >= w - 2 },
      tilt, keystone: Math.min(Math.min(top, bot) / Math.max(top, bot, 1), Math.min(lef, rig) / Math.max(lef, rig, 1)),
      aspect: Math.max((top + bot) / 2, (lef + rig) / 2) / Math.max(1, Math.min((top + bot) / 2, (lef + rig) / 2)),
      bright: sum / best, glare: glare / best,
    };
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
