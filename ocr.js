// 폰 브라우저에서 PaddleOCR(PP-OCRv5 검출 + 한국어 인식)을 onnxruntime-web으로 실행
const OCR = (() => {
  const ORT = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/';
  const HF = 'https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main/';
  const FILES = {
    det: HF + 'detection/PP-OCRv5_mobile_det_infer.onnx',
    rec: HF + 'recognition/multi/korean/v5/korean_PP-OCRv5_mobile_rec_infer.onnx',
    dict: HF + 'recognition/multi/korean/v5/ppocrv5_korean_dict.txt',
  };
  const CACHE = 'receipt-models-v1';
  let det = null, rec = null, chars = null, ready = null;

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

  function init(onProgress) {
    if (ready) return ready;
    ready = (async () => {
      ort.env.wasm.wasmPaths = ORT;
      ort.env.wasm.numThreads = 1;
      const mb = n => (n / 1048576).toFixed(1);
      const step = (label) => (g, t) => onProgress && onProgress(`${label} ${mb(g)}${t ? ' / ' + mb(t) : ''}MB`);
      const [d, r, t] = await Promise.all([fetchCached(FILES.det, step('검출 모델')), fetchCached(FILES.rec, step('한국어 모델')), fetchCached(FILES.dict)]);
      onProgress && onProgress('모델 준비 중…');
      det = await ort.InferenceSession.create(d, { executionProviders: ['wasm'] });
      rec = await ort.InferenceSession.create(r, { executionProviders: ['wasm'] });
      chars = new TextDecoder().decode(t).split(/\r?\n/).filter(c => c.length);
    })().catch(e => { ready = null; throw e; });
    return ready;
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

  // 글자 영역 검출 -> 원본 좌표의 상자들
  async function detect(src) {
    const W = src.width, H = src.height, s = Math.min(1, 960 / Math.max(W, H));
    const rw = Math.max(32, Math.round(W * s / 32) * 32), rh = Math.max(32, Math.round(H * s / 32) * 32);
    const c = new OffscreenCanvas(rw, rh), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, 0, 0, rw, rh);
    const out = await det.run({ [det.inputNames[0]]: toTensor(x, rw, rh, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]) });
    const prob = out[det.outputNames[0]].data, n = rw * rh, lab = new Int32Array(n), boxes = [];
    const stack = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      if (lab[i] || prob[i] < 0.3) continue;
      let sp = 0, cnt = 0, sum = 0, x0 = rw, y0 = rh, x1 = 0, y1 = 0;
      stack[sp++] = i; lab[i] = 1;
      while (sp) {
        const p = stack[--sp], px = p % rw, py = (p / rw) | 0;
        cnt++; sum += prob[p];
        if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
        const nb = [p - 1, p + 1, p - rw, p + rw];
        for (let k = 0; k < 4; k++) {
          const q = nb[k];
          if (q < 0 || q >= n || lab[q] || prob[q] < 0.3) continue;
          if ((k === 0 && px === 0) || (k === 1 && px === rw - 1)) continue;
          lab[q] = 1; stack[sp++] = q;
        }
      }
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      if (w < 3 || h < 3 || sum / cnt < 0.6) continue;
      const d = (w * h * 1.5) / (2 * (w + h));      // unclip
      const sx = W / rw, sy = H / rh;
      boxes.push({ x0: Math.max(0, (x0 - d) * sx), y0: Math.max(0, (y0 - d) * sy), x1: Math.min(W, (x1 + 1 + d) * sx), y1: Math.min(H, (y1 + 1 + d) * sy) });
    }
    return boxes;
  }

  // 한 줄 글자 인식 (CTC)
  async function recognize(src, b) {
    const w = b.x1 - b.x0, h = b.y1 - b.y0;
    if (w < 4 || h < 4) return { text: '', conf: 0 };
    const tw = Math.min(3200, Math.max(16, Math.round(48 * w / h)));
    const c = new OffscreenCanvas(tw, 48), x = c.getContext('2d', { willReadFrequently: true });
    x.drawImage(src, b.x0, b.y0, w, h, 0, 0, tw, 48);
    const out = await rec.run({ [rec.inputNames[0]]: toTensor(x, tw, 48, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]) });
    const t = out[rec.outputNames[0]], [, T, C] = t.dims, p = t.data;
    const table = C === chars.length + 2 ? ['', ...chars, ' '] : ['', ...chars];
    let text = '', last = 0, cs = 0, cn = 0;
    for (let i = 0; i < T; i++) {
      let mi = 0, mv = -1;
      for (let j = 0; j < C; j++) { const v = p[i * C + j]; if (v > mv) { mv = v; mi = j; } }
      if (mi !== 0 && mi !== last) { text += table[mi] || ''; cs += mv; cn++; }
      last = mi;
    }
    return { text, conf: cn ? cs / cn : 0 };
  }

  async function read(src, onBox) {
    const boxes = (await detect(src)).sort((a, b) => a.y0 - b.y0);
    const outs = [];
    for (let i = 0; i < boxes.length; i++) {
      const r = await recognize(src, boxes[i]);
      if (r.text.trim()) outs.push({ ...boxes[i], ...r });
      onBox && onBox(i + 1, boxes.length);
    }
    return outs;
  }

  return { init, read };
})();
