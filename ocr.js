// 폰 브라우저에서 PaddleOCR(PP-OCRv5 검출 + 언어별 인식)을 onnxruntime-web으로 실행
const OCR = (() => {
  const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
  const HF = 'https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main/';
  const DET = HF + 'detection/PP-OCRv5_mobile_det_infer.onnx';
  // 글자 인식 모델: 언어마다 하나씩, 필요할 때만 내려받음 (폰에 저장)
  const MODELS = {
    korean: { rec: HF + 'recognition/multi/korean/v5/korean_PP-OCRv5_mobile_rec_infer.onnx', dict: HF + 'recognition/multi/korean/v5/ppocrv5_korean_dict.txt' },  // 한국어+영어 13MB
    latin: { rec: HF + 'recognition/multi/latin/v5/latin_PP-OCRv5_mobile_rec_infer.onnx', dict: HF + 'recognition/multi/latin/v5/ppocrv5_latin_dict.txt' },     // 영어·스페인어 등 라틴 문자 8MB
    multi: { rec: HF + 'recognition/PP-OCRv5_mobile_rec_infer.onnx', dict: HF + 'recognition/ppocrv5_dict.txt' },                                              // 중국어·일본어·영어 17MB
  };
  const CACHE = 'receipt-models-v1';
  let det = null, ready = null;
  const recs = {}, loading = {};

  async function fetchCached(url, onBytes) {
    let cache = null;
    try { cache = await caches.open(CACHE); const hit = await cache.match(url); if (hit) return hit.arrayBuffer(); } catch (e) { cache = null; }
    const res = await fetch(url);
    if (!res.ok) throw new Error(`모델 내려받기 실패 (${res.status})`);
    const total = +res.headers.get('content-length') || 0, reader = res.body.getReader(), parts = [];
    let got = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onBytes && onBytes(got, total); }
    const buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
    try { cache && await cache.put(url, new Response(buf.slice())); } catch (e) {}
    return buf.buffer;
  }

  const mb = n => (n / 1048576).toFixed(1);
  const step = (label, onProgress) => (g, t) => onProgress && onProgress(`${label} ${mb(g)}${t ? ' / ' + mb(t) : ''}MB`);
  function loadRec(name, onProgress) {
    if (recs[name]) return Promise.resolve(recs[name]);
    if (loading[name]) return loading[name];
    const M = MODELS[name] || MODELS.korean;
    loading[name] = (async () => {
      const [r, t] = await Promise.all([fetchCached(M.rec, step('인식 모델', onProgress)), fetchCached(M.dict)]);
      onProgress && onProgress('모델 준비 중…');
      const sess = await ort.InferenceSession.create(r, { executionProviders: ['wasm'] });
      recs[name] = { sess, chars: new TextDecoder().decode(t).split(/\r?\n/).filter(c => c.length) };
      return recs[name];
    })().finally(() => { delete loading[name]; });
    return loading[name];
  }
  function init(onProgress, model = 'korean') {
    if (!ready) {
      ready = (async () => {
        ort.env.wasm.wasmPaths = ORT;
        ort.env.wasm.numThreads = 1;
        const d = await fetchCached(DET, step('검출 모델', onProgress));
        det = await ort.InferenceSession.create(d, { executionProviders: ['wasm'] });
      })().catch(e => { ready = null; throw e; });
    }
    return ready.then(() => loadRec(model, onProgress));
  }

  // BGR 순서, 채널별 정규화한 [1,3,h,w] 텐서
  function toTensor(ctx, w, h, mean, std) {
    const px = ctx.getImageData(0, 0, w, h).data, n = w * h, f = new Float32Array(3 * n);
    for (let i = 0; i < n; i++) {
      const r = px[i * 4] / 255, g = px[i * 4 + 1] / 255, b = px[i * 4 + 2] / 255;
      f[i] = (b - mean[0]) / std[0]; f[n + i] = (g - mean[1]) / std[1]; f[2 * n + i] = (r - mean[2]) / std[2];
    }
    return new ort.Tensor('float32', f, [1, 3, h, w]);
  }

  // 확률 맵 -> 글자 덩어리 상자 (검출 해상도 좌표). 줄 간격이 좁아 여러 줄이 붙은 덩어리는 가로로 잘라 줄마다 나눈다
  function postprocess(prob, rw, rh, th = 0.3) {
    const n = rw * rh, lab = new Int32Array(n), stack = new Int32Array(n), comps = [];
    for (let i = 0; i < n; i++) {
      if (lab[i] || prob[i] < th) continue;
      const id = comps.length + 1;
      let sp = 0, cnt = 0, sum = 0, x0 = rw, y0 = rh, x1 = 0, y1 = 0;
      stack[sp++] = i; lab[i] = id;
      while (sp) {
        const p = stack[--sp], px = p % rw, py = (p / rw) | 0;
        cnt++; sum += prob[p];
        if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
        if (px > 0 && !lab[p - 1] && prob[p - 1] >= th) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (px < rw - 1 && !lab[p + 1] && prob[p + 1] >= th) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (py > 0 && !lab[p - rw] && prob[p - rw] >= th) { lab[p - rw] = id; stack[sp++] = p - rw; }
        if (py < rh - 1 && !lab[p + rw] && prob[p + rw] >= th) { lab[p + rw] = id; stack[sp++] = p + rw; }
      }
      comps.push({ id, cnt, sum, x0, y0, x1, y1 });
    }
    const good = comps.filter(c => c.x1 - c.x0 >= 2 && c.y1 - c.y0 >= 2 && c.sum / c.cnt >= 0.6);
    const hs = good.map(c => c.y1 - c.y0 + 1).sort((a, b) => a - b), mh = hs.length ? hs[hs.length >> 1] : 10;
    const out = [];
    for (const c of good) {
      const h = c.y1 - c.y0 + 1;
      if (h <= mh * 1.7 || h < 10) { out.push(c); continue; }
      // 여러 줄이 붙은 덩어리: 행마다 픽셀 수를 세서 골짜기에서 자른다
      const rows = [];
      for (let y = c.y0; y <= c.y1; y++) { let k = 0; for (let x = c.x0; x <= c.x1; x++) if (lab[y * rw + x] === c.id) k++; rows.push(k); }
      const mx = Math.max(...rows), cut = Math.max(1, mx * 0.12);
      let s = -1;
      const flush = (a, b) => {
        if (b - a + 1 < 3) return;
        let x0 = rw, x1 = 0, cnt = 0, sum = 0;
        for (let y = a; y <= b; y++) for (let x = c.x0; x <= c.x1; x++) { const q = y * rw + x; if (lab[q] === c.id) { cnt++; sum += prob[q]; if (x < x0) x0 = x; if (x > x1) x1 = x; } }
        if (cnt && x1 - x0 >= 2) out.push({ id: c.id, x0, x1, y0: a, y1: b, cnt, sum });
      };
      for (let i = 0; i < rows.length; i++) {
        if (rows[i] > cut) { if (s < 0) s = i; }
        else if (s >= 0) { flush(c.y0 + s, c.y0 + i - 1); s = -1; }
      }
      if (s >= 0) flush(c.y0 + s, c.y1);
    }
    return out;
  }

  // 글자 영역 검출 -> 원본 좌표의 상자들
  async function detect(src) {
    // 글자 찾기 해상도 1280 (960보다 실제 영수증 15장에서 정답 낱말 45→48개, 2026-12-08 phone_sim.py)
    const W = src.width, H = src.height, s = Math.min(1, 1280 / Math.max(W, H));
    const rw = Math.max(32, Math.round(W * s / 32) * 32), rh = Math.max(32, Math.round(H * s / 32) * 32);
    const c = new OffscreenCanvas(rw, rh), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, 0, 0, rw, rh);
    const out = await det.run({ [det.inputNames[0]]: toTensor(x, rw, rh, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]) });
    const prob = out[det.outputNames[0]].data, sx = W / rw, sy = H / rh;
    const lab = labelMap(prob, rw, rh);
    const boxes = postprocess(prob, rw, rh).map(b => {
      const w = b.x1 - b.x0 + 1, h = b.y1 - b.y0 + 1, d = (w * h * 1.5) / (2 * (w + h));   // unclip
      return { id: b.id, x0: Math.max(0, (b.x0 - d) * sx), y0: Math.max(0, (b.y0 - d) * sy), x1: Math.min(W, (b.x1 + 1 + d) * sx), y1: Math.min(H, (b.y1 + 1 + d) * sy) };
    });
    for (const b of boxes) tiltOf(b, lab, rw, rh, sx, sy);
    boxes.det = { lab, rw, rh, sx, sy };
    return boxes;
  }

  // 기울어진 줄: 덩어리 픽셀로 상자의 왼쪽 끝·오른쪽 끝 가운데 높이(yl, yr)를 잼 → 같은 줄끼리 묶을 때 씀
  function tiltOf(b, lab, rw, rh, sx, sy) {
    const x0 = Math.max(0, Math.floor(b.x0 / sx)), x1 = Math.min(rw - 1, Math.ceil(b.x1 / sx)), y0 = Math.max(0, Math.floor(b.y0 / sy)), y1 = Math.min(rh - 1, Math.ceil(b.y1 / sy));
    let n = 0, mx = 0, my = 0, xx = 0, xy = 0, th = 0;
    for (let x = x0; x <= x1; x++) {
      let a = -1, z = -1;
      for (let y = y0; y <= y1; y++) if (lab[y * rw + x] === b.id) { if (a < 0) a = y; z = y; }
      if (a < 0) continue;
      const c = (a + z) / 2 + 0.5; n++; th += z - a + 1; mx += x; my += c; xx += x * x; xy += x * c;
    }
    if (n < 3) return;
    mx /= n; my /= n;
    const v = xx / n - mx * mx, k = v > 0 && (x1 - x0) > 2.5 * (y1 - y0) ? (xy / n - mx * my) / v : 0;
    b.th = th / n * sy;   // 덩어리의 실제 두께 (기울기를 뺀 줄 높이)
    b.k = k * sy / sx; b.yl = (my + k * (x0 - mx)) * sy; b.yr = (my + k * (x1 - mx)) * sy;
  }

  // 덩어리 번호 지도 (postprocess 와 같은 순서로 번호를 매김 → 상자의 id 와 맞음)
  function labelMap(prob, rw, rh, th = 0.3) {
    const n = rw * rh, lab = new Int32Array(n), stack = new Int32Array(n);
    let id = 0;
    for (let i = 0; i < n; i++) {
      if (lab[i] || prob[i] < th) continue;
      id++; let sp = 0; stack[sp++] = i; lab[i] = id;
      while (sp) {
        const p = stack[--sp], px = p % rw, py = (p / rw) | 0;
        if (px > 0 && !lab[p - 1] && prob[p - 1] >= th) { lab[p - 1] = id; stack[sp++] = p - 1; }
        if (px < rw - 1 && !lab[p + 1] && prob[p + 1] >= th) { lab[p + 1] = id; stack[sp++] = p + 1; }
        if (py > 0 && !lab[p - rw] && prob[p - rw] >= th) { lab[p - rw] = id; stack[sp++] = p - rw; }
        if (py < rh - 1 && !lab[p + rw] && prob[p + rw] >= th) { lab[p + rw] = id; stack[sp++] = p + rw; }
      }
    }
    return lab;
  }

  // 줄 간격이 좁으면 상자에 위아래 줄 글자가 걸린다 → 그 옆 줄 덩어리 자리만 흰색으로 지움 (자기 줄은 그대로)
  // 실제 영수증 15장: 정답 낱말 53 → 55개, 상호 그대로 (2026-12-08 mask_sim2.py). 예: '01.기셀' → '01.불고기버거 세트'
  function maskNeighbors(x, tw, b, det, G) {
    if (!det || !b.id) return;
    const { lab, rw, rh, sx, sy } = det;
    const gx0 = Math.max(0, Math.floor(b.x0 / sx) - 1), gx1 = Math.min(rw - 1, Math.ceil(b.x1 / sx) + 1);
    const gy0 = Math.max(0, Math.floor(b.y0 / sy) - 1), gy1 = Math.min(rh - 1, Math.ceil(b.y1 / sy) + 1);
    const GW = gx1 - gx0 + 1, GH = gy1 - gy0 + 1, at = (X, Y) => lab[(gy0 + Y) * rw + gx0 + X];
    const near = (X, Y, r, f) => { for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const a = X + dx, c = Y + dy; if (a >= 0 && c >= 0 && a < GW && c < GH && f(at(a, c))) return true; } return false; };
    const wipe = new Uint8Array(GW * GH); let any = false;
    for (let Y = 0; Y < GH; Y++) for (let X = 0; X < GW; X++) {
      // 다른 덩어리(한 칸 넓힘) 이면서, 자기 덩어리에서 두 칸 넘게 떨어진 곳
      if (near(X, Y, 1, v => v > 0 && v !== b.id) && !near(X, Y, 2, v => v === b.id)) { wipe[Y * GW + X] = 1; any = true; }
    }
    if (!any) return;
    const img = x.getImageData(0, 0, tw, 48), px = img.data, w = b.x1 - b.x0, h = b.y1 - b.y0;
    for (let v = 0; v < 48; v++) {
      let Y = Math.min(GH - 1, Math.max(0, Math.floor((b.y0 + (v + 0.5) * h / 48) / sy) - gy0));
      for (let u = 0; u < tw; u++) {
        const X = Math.min(GW - 1, Math.max(0, Math.floor((b.x0 + (u + 0.5) * w / tw) / sx) - gx0));
        if (G) { const r = Math.floor((G.yl + b.k * (u + 0.5) * w / tw - G.hh / 2 + (v + 0.5) * G.hh / 48) / sy) - gy0; if (r < 0 || r >= GH) continue; Y = r; }
        if (wipe[Y * GW + X]) { const o = (v * tw + u) * 4; px[o] = px[o + 1] = px[o + 2] = 255; }
      }
    }
    x.putImageData(img, 0, 0);
  }

  // 한 줄 글자 인식 (CTC)
  // 줄이 기울었으면 반듯한 네모 대신 기울기대로 잘라 읽음 (네모로 자르면 위아래 줄이 섞여 들어감, 2026-12-15)
  async function recognize(src, b, R, det) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0, drop = Math.abs(b.k || 0) * w, mode = self.SL ?? 3;
    if (!mode || !b.th || drop < 0.15 * h || w < 2.5 * h) return recognizeAt(src, b, R, det);
    const hh = Math.max(0.4 * h, Math.min(h, b.th * 2.6)), s = await recognizeAt(src, b, R, det, { yl: b.yl, hh });
    const a = await recognizeAt(src, b, R, det), n = r => r.text.replace(/\s/g, '').length;
    // 글자를 더 많이 확실하게 읽었을 때만 기울인 쪽. 글자 수가 비슷한데 확신이 떨어졌으면 원래대로
    const win = s.conf * n(s) >= a.conf * n(a) && (mode === 2 || s.conf >= a.conf - 0.03 || n(s) >= n(a) * 1.3);
    // s0: 반듯하게 자른 쪽의 점수. 언어 모델을 고를 때는 이 값으로 비교함 (app.js)
    return { ...(win ? s : a), s0: a.conf * n(a), n0: n(a) };
  }
  async function recognizeAt(src, b, R, det, G) {
    const rec = R.sess, chars = R.chars;
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    if (w < 4 || h < 4) return { text: '', conf: 0 };
    const tw = Math.min(3200, Math.max(16, Math.round(48 * w / (G ? G.hh : h))));
    const c = new OffscreenCanvas(tw, 48), x = c.getContext('2d', { willReadFrequently: true });
    if (G) {
      const a = tw / w, d = 48 / G.hh, y0 = Math.max(0, b.y0 - 4), y1 = Math.min(src.height, b.y1 + 4);
      x.fillStyle = '#fff'; x.fillRect(0, 0, tw, 48);
      x.setTransform(a, -b.k * d, 0, d, -b.x0 * a, (G.hh / 2 - G.yl + b.k * b.x0) * d);
      x.drawImage(src, b.x0, y0, w, y1 - y0, b.x0, y0, w, y1 - y0); x.setTransform(1, 0, 0, 1, 0, 0);
    } else x.drawImage(src, b.x0, b.y0, w, h, 0, 0, tw, 48);
    maskNeighbors(x, tw, b, det, G);
    const out = await rec.run({ [rec.inputNames[0]]: toTensor(x, tw, 48, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]) });
    const t = out[rec.outputNames[0]], [, T, C] = t.dims, p = t.data;
    const table = C === chars.length + 2 ? ['', ...chars, ' '] : ['', ...chars];
    let text = '', last = 0, cs = 0, cn = 0; const cells = [];   // cells: 글자마다 [글자, 흐리면 다른 후보들, 확신] (judge.js 가 씀)
    for (let i = 0; i < T; i++) {
      let mi = 0, mv = -1;
      for (let j = 0; j < C; j++) { const v = p[i * C + j]; if (v > mv) { mv = v; mi = j; } }
      if (mi !== 0 && mi !== last) { text += table[mi] || ''; cs += mv; cn++;
        if ((table[mi] || ' ').trim()) { const z = []; if (mv < 0.97) for (let j = 1; j < C; j++) { const v = p[i * C + j]; if (v > 0.01) z.push([table[j] || '', +v.toFixed(3)]); } cells.push([table[mi], z.sort((a, b) => b[1] - a[1]).slice(0, 8), +mv.toFixed(3)]); } }
      last = mi;
    }
    return { text, conf: cn ? cs / cn : 0, cs: cells };
  }

  // 글자 찾기 + 읽기. 결과 상자는 boxes 로도 돌려줘서 다른 언어 모델로 다시 읽을 때 찾기를 반복하지 않음
  async function read(src, onBox, model = 'korean', boxes = null) {
    const R = await loadRec(model);
    if (!boxes) { const d = await detect(src); boxes = d.sort((a, b) => a.y0 - b.y0); boxes.det = d.det; }
    const outs = [];
    for (let i = 0; i < boxes.length; i++) {
      const r = await recognize(src, boxes[i], R, boxes.det);
      if (r.text.trim()) outs.push({ ...boxes[i], ...r });
      onBox && onBox(i + 1, boxes.length);
    }
    outs.boxes = boxes;
    return outs;
  }

  return { init, read, loadRec, postprocess, MODELS: Object.keys(MODELS), _test: { postprocess, labelMap, maskNeighbors } };
})();
