// 여러 장을 동시에 읽기 위한 일꾼 묶음 (2026-12-14)
// 일꾼(ocrworker.js)마다 ocr.js 를 따로 돌림. 일꾼을 못 쓰는 브라우저면 지금처럼 화면 쪽 OCR 하나로 차례대로 읽음
const OCRP = (() => {
  const N = Math.max(1, Math.min(2, (navigator.hardwareConcurrency || 2) - 1));   // 폰 메모리·발열 때문에 최대 2개
  const lanes = [];
  let broken = typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined', seq = 0;

  function makeLane() {
    const L = { w: null, wait: new Map(), dead: false, started: null };
    L.start = () => L.started || (L.started = new Promise((ok, no) => {
      try { L.w = new Worker('ocrworker.js?v=w3'); } catch (e) { no(e); return; }
      const t = setTimeout(() => no(new Error('일꾼 시작 안 됨')), 20000);
      L.w.onmessage = e => {
        const m = e.data;
        if (m.hello) { clearTimeout(t); ok(); return; }
        const p = L.wait.get(m.id); if (!p) return;
        if (m.prog) { p.onBox && p.onBox(m.prog[0], m.prog[1]); return; }
        if (m.msg) { p.onMsg && p.onMsg(m.msg); return; }
        L.wait.delete(m.id);
        m.err ? p.no(new Error(m.err)) : p.ok(m);
      };
      L.w.onerror = e => { clearTimeout(t); L.dead = true; const err = new Error('일꾼 오류: ' + (e.message || '')); no(err); for (const p of L.wait.values()) p.no(err); L.wait.clear(); };
    }));
    L.call = (msg, transfer, hooks = {}) => L.start().then(() => new Promise((ok, no) => {
      const id = ++seq; L.wait.set(id, { ok, no, ...hooks });
      L.w.postMessage({ ...msg, id }, transfer || []);
    }));
    // ocr.js 와 같은 모양: init(onProgress, model) / read(src, onBox, model, boxes)
    L.init = (onProgress, model = 'korean') => (broken || L.dead) ? OCR.init(onProgress, model)
      : L.call({ op: 'init', model }, [], { onMsg: onProgress }).catch(e => { fail(L, e); return OCR.init(onProgress, model); });
    L.read = async (src, onBox, model = 'korean', boxes = null) => {
      if (broken || L.dead) return OCR.read(src, onBox, model, boxes);
      try {
        const bmp = await createImageBitmap(src);
        const r = await L.call({ op: 'read', bmp, model, boxes: boxes ? { list: [...boxes], det: boxes.det } : null }, [bmp], { onBox });
        const bx = r.boxes.list; bx.det = r.boxes.det;
        const outs = r.outs; outs.boxes = bx;
        return outs;
      } catch (e) { fail(L, e); await OCR.init(null, model); return OCR.read(src, onBox, model, boxes); }   // 일꾼이 죽으면 화면 쪽에서 다시 읽음
    };
    return L;
  }
  function fail(L, e) { console.warn('OCR 일꾼 못 씀 → 화면 쪽에서 읽음', e); L.dead = true; try { L.w && L.w.terminate(); } catch (x) {} }
  function lane(i) { while (lanes.length <= i) lanes.push(makeLane()); return lanes[i]; }
  // 처음 화면: 첫 일꾼만 모델 준비 (내려받기는 한 번만, 나머지 일꾼은 폰에 저장된 모델을 씀)
  async function warm(onProgress, model) {
    await lane(0).init(onProgress, model);
    for (let i = 1; i < N; i++) lane(i).init(null, model).catch(() => {});
  }
  return { N, lane, warm, get broken() { return broken; } };
})();
