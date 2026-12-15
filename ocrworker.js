// 글자 찾기·읽기(ocr.js)를 화면과 따로 도는 일꾼에서 실행 → 여러 장을 동시에 읽음 (2026-12-14)
// 계산은 ocr.js 그대로라 결과는 같음
importScripts('https://cdn.jsdelivr.net/npm/onnxruntime-web@1.20.1/dist/ort.min.js', 'ocr.js?v=cell1');
if (!self.OffscreenCanvas || !new OffscreenCanvas(1, 1).getContext('2d')) throw new Error('no OffscreenCanvas 2d in worker');
let lastProg = 0;
self.onmessage = async e => {
  const m = e.data, id = m.id;
  const prog = (a, b) => { const t = Date.now(); if (t - lastProg > 150 || a === b) { lastProg = t; self.postMessage({ id, prog: [a, b] }); } };
  try {
    if (m.op === 'init') {
      await OCR.init(msg => self.postMessage({ id, msg: String(msg) }), m.model);
      self.postMessage({ id, ok: true });
    } else if (m.op === 'read') {
      let boxes = null;
      if (m.boxes) { boxes = m.boxes.list; boxes.det = m.boxes.det; }
      await OCR.init(null, m.model);
      const outs = await OCR.read(m.bmp, prog, m.model, boxes);
      m.bmp.close && m.bmp.close();
      const bx = outs.boxes;
      self.postMessage({ id, ok: true, outs: [...outs], boxes: { list: [...bx], det: bx.det } });
    }
  } catch (err) { self.postMessage({ id, err: String(err && err.message || err) }); }
};
self.postMessage({ hello: true });
