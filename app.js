{
// ===== 설정 =====
const CLIENT_ID = '00000000-0000-0000-0000-000000000000';   // 마이크로소프트 앱 등록 후 바꿔 넣음
const AUTH = 'https://login.microsoftonline.com/consumers/oauth2/v2.0';
const SCOPES = 'Files.ReadWrite.All offline_access User.Read';
const GRAPH = 'https://graph.microsoft.com/v1.0';
const REDIRECT = location.origin + location.pathname;

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
const setSt = (t, p) => { $('st').textContent = t; if (p != null) $('pg').style.width = Math.round(p * 100) + '%'; };

// ===== 로그인 (PKCE) =====
const b64url = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function login() {
  const v = b64url(crypto.getRandomValues(new Uint8Array(48)));
  const ch = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)));
  const state = b64url(crypto.getRandomValues(new Uint8Array(12)));
  sessionStorage.setItem('pkce', JSON.stringify({ v, state }));
  location.href = `${AUTH}/authorize?client_id=${CLIENT_ID}&response_type=code&response_mode=query&redirect_uri=${encodeURIComponent(REDIRECT)}` +
    `&scope=${encodeURIComponent(SCOPES)}&code_challenge=${ch}&code_challenge_method=S256&state=${state}&prompt=select_account`;
}
async function tokenRequest(params) {
  const res = await fetch(`${AUTH}/token`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: CLIENT_ID, scope: SCOPES, ...params }) });
  const j = await res.json();
  if (!res.ok) throw new Error(j.error_description || j.error || '로그인 실패');
  ls.set('tok', { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in - 120) * 1000 });
  return j.access_token;
}
async function handleRedirect() {
  const q = new URLSearchParams(location.search);
  if (!q.get('code') && !q.get('error')) return;
  history.replaceState(null, '', REDIRECT);
  if (q.get('error')) { alertMsg('로그인 취소 또는 실패: ' + (q.get('error_description') || q.get('error'))); return; }
  const p = JSON.parse(sessionStorage.getItem('pkce') || '{}');
  if (p.state !== q.get('state')) { alertMsg('로그인 확인값이 맞지 않아요. 다시 시도해 주세요.'); return; }
  try { await tokenRequest({ grant_type: 'authorization_code', code: q.get('code'), redirect_uri: REDIRECT, code_verifier: p.v }); }
  catch (e) { alertMsg(e.message); }
}
async function accessToken() {
  const t = ls.get('tok', null);
  if (!t) return null;
  if (t.access && Date.now() < t.exp) return t.access;
  if (!t.refresh) return null;
  try { return await tokenRequest({ grant_type: 'refresh_token', refresh_token: t.refresh }); }
  catch (e) { ls.set('tok', null); return null; }   // 만료(SPA는 24시간) -> 다시 로그인
}
async function graph(path, opt = {}) {
  const tok = await accessToken();
  if (!tok) throw new Error('로그인이 필요해요');
  const res = await fetch(path.startsWith('http') ? path : GRAPH + path, { ...opt, headers: { Authorization: 'Bearer ' + tok, ...(opt.headers || {}) } });
  if (!res.ok) { let m = res.status; try { const j = await res.json(); m = j.error?.message || m; } catch (e) {} throw new Error(`원드라이브 오류: ${m}`); }
  return res;
}

// ===== 수신함 (공유 링크 -> 폴더) =====
async function resolveShare(url) {
  const id = 'u!' + b64url(new TextEncoder().encode(url.trim()));
  const item = await (await graph(`/shares/${id}/driveItem`)).json();
  if (!item.folder) throw new Error('폴더 공유 링크가 아니에요');
  const target = { driveId: item.parentReference.driveId, itemId: item.id, name: item.name };
  ls.set('target', target);
  return target;
}
async function target() {
  const t = ls.get('target', null);
  if (t) return t;
  const url = ls.get('shareUrl', '');
  if (!url) throw new Error('설정에서 수신함 공유 링크를 넣어 주세요');
  return resolveShare(url);
}
async function uploadFile(name, blob, type) {
  const t = await target();
  await graph(`/drives/${t.driveId}/items/${t.itemId}:/${encodeURIComponent(name)}:/content`, { method: 'PUT', headers: { 'Content-Type': type }, body: blob });
}
async function syncDict() {   // PC가 학습한 가게/교정 사전 받아오기
  try {
    const t = await target();
    const j = await (await graph(`/drives/${t.driveId}/items/${t.itemId}:/${encodeURIComponent('_사전.json')}:/content`)).json();
    ls.set('dict', j);
  } catch (e) {}
}

// ===== 업로드 대기열 (IndexedDB) =====
const idb = () => new Promise((ok, no) => { const r = indexedDB.open('receipt', 1); r.onupgradeneeded = () => r.result.createObjectStore('q', { keyPath: 'id' }); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function qAll() { const d = await idb(); return new Promise(ok => { const r = d.transaction('q').objectStore('q').getAll(); r.onsuccess = () => ok(r.result); r.onerror = () => ok([]); }); }
async function qPut(x) { const d = await idb(); return new Promise(ok => { const t = d.transaction('q', 'readwrite'); t.objectStore('q').put(x); t.oncomplete = ok; t.onerror = ok; }); }
async function qDel(id) { const d = await idb(); return new Promise(ok => { const t = d.transaction('q', 'readwrite'); t.objectStore('q').delete(id); t.oncomplete = ok; t.onerror = ok; }); }
let flushing = false;
async function flush() {
  if (flushing) return;
  if (!(await accessToken())) { showQueue(); return; }   // 로그인 전이면 자동 업로드 안 함 (공유 버튼 사용)
  flushing = true;
  try {
    for (const x of await qAll()) {
      try {
        await uploadFile(x.id + '.jpg', x.blob, 'image/jpeg');
        await uploadFile(x.id + '.json', new Blob([JSON.stringify(x.json)], { type: 'application/json' }), 'application/json');
        await qDel(x.id);
        markUploaded(x.id, true);
      } catch (e) { markUploaded(x.id, false, e.message); break; }
    }
  } finally { flushing = false; showQueue(); }
}
async function showQueue() { const n = (await qAll()).length; $('qinfo').textContent = n ? `업로드 대기 ${n}장` : ''; }

// ===== B: 아이폰 공유 버튼으로 원드라이브에 보내기 (등록 없이) =====
function shareFiles(x) {
  const jpg = new File([x.blob], x.id + '.jpg', { type: 'image/jpeg' });
  const js = new File([JSON.stringify(x.json)], x.id + '.json', { type: 'application/json' });
  if (navigator.canShare && navigator.canShare({ files: [jpg, js] })) return [jpg, js];
  if (navigator.canShare && navigator.canShare({ files: [jpg] })) return [jpg];
  return null;
}
async function shareItem(x) {   // 반드시 버튼 클릭 직후 호출 (아이폰은 클릭 안에서만 공유 허용)
  const files = shareFiles(x);
  if (!files) {   // 공유 기능이 없는 브라우저: 사진 저장으로 대신
    const a = document.createElement('a'); a.href = URL.createObjectURL(x.blob); a.download = x.id + '.jpg'; a.click();
    return;
  }
  try {
    await navigator.share({ files, title: '영수증' });
    await qDel(x.id); markUploaded(x.id, true, '', '보냄'); showQueue();
  } catch (e) { if (e.name !== 'AbortError') setSt('보내기 실패: ' + e.message); }
}
let lastItem = null;
const ready = {};   // 기록 목록에서 '보내기' 누를 때 미리 불러 둔 항목

// ===== 기록 =====
function hist() { return ls.get('hist', []); }
function addHist(h) { const a = hist(); a.unshift(h); ls.set('hist', a.slice(0, 100)); drawHist(); }
function markUploaded(id, ok, err, label) {
  const a = hist(); const h = a.find(x => x.id === id);
  if (h) { h.up = ok ? (label || '업로드됨') : '대기 중'; h.err = err || ''; ls.set('hist', a); drawHist(); }
  const n = $('upNote');
  if (n && a[0] && a[0].id === id) n.textContent = ok ? (label === '보냄' ? '✓ 공유로 보냈어요. 원드라이브 → 영수증_수신함을 골랐다면 PC가 켜질 때 저장돼요.' : '✓ 원드라이브 수신함에 올렸어요. PC가 켜지면 저장·학습돼요.')
    : `자동 업로드 대기 중 (${err || '연결 확인'}) · 아래 버튼으로 바로 보낼 수도 있어요`;
}
// ===== 카테고리별 지출 (이 폰에서 찍은 영수증 기준) =====
let statMonth = new Date().toISOString().slice(0, 7), statKind = '전체';
function drawStats() {
  const a = hist().filter(h => (h.date || '').slice(0, 7) === statMonth && h.total && (statKind === '전체' || (h.kind || '미분류') === statKind));
  document.querySelectorAll('#kindTabs button').forEach(b => b.classList.toggle('on', b.dataset.k === statKind));
  const sum = {};
  for (const h of a) {
    const cats = h.cats && Object.keys(h.cats).length ? h.cats : { [h.cat || CAT.storeCategory(h.store)[0] || '기타']: h.total };   // 예전 기록은 가게 이름으로 추정
    const base = Object.values(cats).reduce((x, y) => x + y, 0) || 1;
    for (const [c, v] of Object.entries(cats)) sum[c] = (sum[c] || 0) + Math.round(h.total * v / base);   // 할인 등은 비율로 나눔
  }
  const rows = Object.entries(sum).sort((x, y) => y[1] - x[1]), tot = rows.reduce((x, y) => x + y[1], 0);
  $('statMonth').textContent = statMonth.replace('-', '년 ') + '월';
  $('statTotal').textContent = tot ? RP.fmt(tot) + '원 · ' + a.length + '건' : '';
  $('stats').innerHTML = rows.length ? rows.map(([c, v]) => `<div class="srow"><span class="sc">${esc(c)}</span>
      <span class="sb"><i style="width:${Math.max(2, Math.round(100 * v / rows[0][1]))}%"></i></span>
      <span class="sv">${esc(RP.fmt(v))}원</span><span class="sa">${esc(CAT.ACCOUNT_MAP[c] || '')}</span></div>`).join('')
    : '<p class="empty">이 달에 찍은 영수증이 없어요.</p>';
}
$('kindTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { statKind = b.dataset.k; drawStats(); } });
$('statPrev').addEventListener('click', () => { const d = new Date(statMonth + '-15'); d.setMonth(d.getMonth() - 1); statMonth = d.toISOString().slice(0, 7); drawStats(); });
$('statNext').addEventListener('click', () => { const d = new Date(statMonth + '-15'); d.setMonth(d.getMonth() + 1); statMonth = d.toISOString().slice(0, 7); drawStats(); });
function drawHist() {
  drawStats();
  const a = hist();
  $('hist').innerHTML = a.length ? a.map(h => `<div class="row"><span class="s">${esc(h.store || '가맹점?')}</span><span class="t">${h.total == null ? '–' : esc(RP.fmt(h.total)) + '원'}</span>
    <span class="m">${esc(h.date || '날짜?')} · ${esc(h.cat || '분류 전')}${h.card ? ' · ' + esc(h.card) + (h.kind && h.kind !== '미분류' ? '(' + esc(h.kind) + ')' : '') : ''} · ${h.status === '통과' ? '✓ 통과' : '⚠ 검증필요'} · ${esc(h.up || '')}</span>
    ${h.up === '대기 중' ? `<button type="button" class="send" data-id="${esc(h.id)}">${ready[h.id] ? '지금 보내기' : '원드라이브로 보내기'}</button>` : ''}</div>`).join('')
    : '<p class="empty">아직 찍은 영수증이 없어요.</p>';
}

$('hist').addEventListener('click', async e => {
  const b = e.target.closest('.send'); if (!b) return;
  const id = b.dataset.id;
  if (ready[id]) { const x = ready[id]; delete ready[id]; return shareItem(x); }
  const x = (await qAll()).find(q => q.id === id);   // 첫 번째 탭: 불러오기, 두 번째 탭: 공유 (아이폰 제약)
  if (!x) { b.textContent = '이미 보냈어요'; return; }
  ready[id] = x; b.textContent = '지금 보내기';
});

// ===== 인식 =====
async function loadBitmap(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) {
    const url = URL.createObjectURL(file), im = new Image();
    await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error('사진을 열 수 없어요')); im.src = url; });
    return im;
  }
}
function scaled(src, maxSide) {
  const W = src.width || src.naturalWidth, H = src.height || src.naturalHeight, s = Math.min(1, maxSide / Math.max(W, H));
  const c = new OffscreenCanvas(Math.round(W * s), Math.round(H * s));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}
async function headerCands(canvas, boxes) {   // 큰 글씨 상호: 머리 부분만 작게 줄여 다시 읽기
  const hb = RP.headerBottom(boxes, canvas.height);
  if (hb < 24) return [];
  const out = [];
  for (const tw of [600, 400, 280]) {
    const s = tw / canvas.width, ch = Math.max(16, Math.round((hb + 6) * s));
    const c = new OffscreenCanvas(tw + 48, ch + 48), x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(canvas, 0, 0, canvas.width, hb + 6, 24, 24, tw, ch);
    for (const l of RP.groupRows(await OCR.read(c))) out.push({ text: l.text, conf: l.conf, src: `머리재인식(${tw})` });
  }
  return out;
}
async function processFile(file) {
  const t0 = performance.now();
  setSt('인식 엔진 준비 중…', 0.02);
  await OCR.init(m => setSt(m, 0.05));
  const bmp = await loadBitmap(file);
  const canvas = scaled(bmp, 2000);
  setSt('글자 찾는 중…', 0.1);
  const boxes = await OCR.read(canvas, (i, n) => setSt(`글자 읽는 중 ${i}/${n}`, 0.1 + 0.6 * i / n));
  const lines = RP.groupRows(boxes);
  const dict = ls.get('dict', { stores: {}, corrections: {} });
  const ocrText = lines.map(l => l.text).join('\n');
  const fixed = RP.applyCorrections(ocrText, dict.corrections);
  const r = RP.parse(fixed);
  setSt('가게 이름 찾는 중…', 0.75);
  const [store, src] = RP.pickStore(r, lines, await headerCands(canvas, boxes), dict.stores);
  r.store = RP.applyCorrections(store, dict.corrections); r.store_src = src;
  CAT.classify(r, dict.cats || {});
  r.card = CAT.parseCard(lines.map(l => l.text)); r.card.kind = CAT.cardKind(r.card, dict.cardKinds || {});
  const checks = RP.validate(r), status = checks.some(c => c[0] === 'bad') ? '검증필요' : '통과';
  const now = new Date(), p2 = n => String(n).padStart(2, '0');
  const id = `receipt_${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}_${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}_${Math.random().toString(36).slice(2, 6)}`;
  const up = scaled(bmp, 2400);
  const blob = await up.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
  const json = { app: 'receipt-phone-1', created: now.toISOString(), status, result: r, checks, ocr_text: ocrText, ms: Math.round(performance.now() - t0) };
  await qPut({ id, blob, json });
  lastItem = { id, blob, json };
  addHist({ id, store: r.store, date: r.date || now.toISOString().slice(0, 10), total: r.total, status, up: '대기 중', cat: r.category, cats: r.catTotals, card: r.card.label, kind: r.card.kind });
  drawResult(r, checks, status, ocrText, json.ms);
  setSt(`완료 · ${(json.ms / 1000).toFixed(1)}초`, 1);
  flush();
}
function drawResult(r, checks, status, ocrText, ms) {
  const ok = status === '통과';
  $('result').innerHTML = `<div class="slip">
    <span class="badge ${ok ? 'ok' : 'bad'}">${ok ? '✓ 통과' : '⚠ 검증필요 · PC에서 다시 확인해요'}</span>
    <input class="storeIn" id="storeIn" value="${esc(r.store)}" placeholder="가맹점 이름 (눌러서 고치기)" aria-label="가맹점 이름">
    <div class="fixNote" id="fixNote">이름이 틀리면 눌러서 고치세요. 다음부터 자동으로 맞춰요.</div>
    <div class="catline"><select id="catIn" aria-label="카테고리">${CAT.CATEGORIES.map(c => `<option${c === r.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
      <span class="acct" id="acct">회사 경비: ${esc(r.account || '')}</span></div>
    <div class="cardline"><span class="cl">카드 ${esc(r.card && r.card.label || '모름')}</span>
      ${r.card && r.card.tail ? `<span class="seg" id="kindSeg">${['법인', '개인', '미분류'].map(k => `<button type="button" data-kind="${k}" class="${r.card.kind === k ? 'on' : ''}">${k}</button>`).join('')}</span>` : '<span class="acct">끝자리가 안 보여요 · 결제 문자와 합쳐지면 채워져요</span>'}</div>
    <div class="meta">${esc(r.date || '날짜?')} ${esc(r.time || '')}${r.bizNo ? ' · ' + esc(r.bizNo) : ''}</div>
    <table class="items">${r.items.map(it => `<tr><td>${esc(it.name)}${it.category && it.category !== r.category ? ` <span class="ic">${esc(it.category)}</span>` : ''}</td><td class="q">${it.unit ? esc(RP.fmt(it.unit)) + '×' + esc(it.qty) : ''}</td><td class="n">${esc(RP.fmt(it.amount))}</td></tr>`).join('') || '<tr><td class="empty">품목을 못 찾았어요</td></tr>'}</table>
    ${r.discount ? `<div class="meta">할인 -${esc(RP.fmt(r.discount))}</div>` : ''}
    <div class="total"><span>합계</span><b>${esc(RP.fmt(r.total))}원</b></div>
    <ul class="checks">${checks.map(([t, m]) => `<li class="${t}">${esc(m)}</li>`).join('')}</ul>
    <button type="button" class="sharebtn" id="btnShare">원드라이브로 보내기</button>
    <div class="up" id="upNote">${ls.get('tok', null) ? '원드라이브 수신함으로 자동으로 올리는 중…' : '위 버튼 → 원드라이브 → 영수증_수신함을 고르면 보내져요'}</div>
    <details class="raw"><summary>읽은 글자 원문 보기</summary><pre>${esc(ocrText)}</pre></details>
  </div>`;
}

$('result').addEventListener('click', async e => {
  if (e.target.id === 'btnShare' && lastItem) return shareItem(lastItem);
  const b = e.target.closest('#kindSeg button'); if (!b || !lastItem) return;
  // 카드 종류 정하기 -> 이 카드(끝 네 자리)는 앞으로 계속 이 종류 + PC에도 전달
  const kind = b.dataset.kind, card = lastItem.json.result.card;
  const dict = ls.get('dict', { stores: {}, corrections: {} }); dict.cardKinds = dict.cardKinds || {};
  if (kind === '미분류') delete dict.cardKinds['끝:' + card.tail]; else dict.cardKinds['끝:' + card.tail] = kind;
  ls.set('dict', dict);
  card.kind = kind; lastItem.json.confirmed = { ...(lastItem.json.confirmed || {}), card_kind: kind };
  await qPut(lastItem);
  const a = hist(); for (const h of a) if (h.card && card.tail && CAT.tailMatch((h.card.split('·')[1] || ''), card.tail)) h.kind = kind;
  ls.set('hist', a); drawHist();
  $('kindSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
});
// 가게 이름 고치기 -> 폰 사전에 기억 + PC로 보낼 결과에 '사람이 확인한 값'으로 표시
$('result').addEventListener('change', async e => {
  if (e.target.id !== 'storeIn' || !lastItem) return;
  const nv = e.target.value.trim(), r = lastItem.json.result, old = r.store || '';
  if (!nv || nv === old) return;
  const dict = ls.get('dict', { stores: {}, corrections: {} });
  dict.stores = dict.stores || {}; dict.corrections = dict.corrections || {};
  if (r.bizNo && r.bizOk) dict.stores[r.bizNo] = nv;
  if (old.replace(/\s/g, '').length >= 2 && RP.sim(old, nv) >= 0.4) dict.corrections[old] = nv;
  ls.set('dict', dict);
  r.store = nv; r.store_src = '사람확인';
  lastItem.json.confirmed = { ...(lastItem.json.confirmed || {}), store: nv };
  await qPut(lastItem);
  const a = hist(); const h = a.find(x => x.id === lastItem.id); if (h) { h.store = nv; ls.set('hist', a); drawHist(); }
  $('fixNote').textContent = '✓ 기억했어요. 다음부터 이 가게는 자동으로 맞춰요.';
});
// 카테고리 고치기 -> 이 가게는 다음부터 이 카테고리 + PC에도 '사람이 확인한 값'으로 보냄
$('result').addEventListener('change', async e => {
  if (e.target.id !== 'catIn' || !lastItem) return;
  const nv = e.target.value, r = lastItem.json.result;
  const dict = ls.get('dict', { stores: {}, corrections: {} }); dict.cats = dict.cats || {};
  const biz = (r.bizNo || '').replace(/\D/g, '');
  if (biz.length === 10 && r.bizOk) dict.cats['store:' + biz] = nv;
  ls.set('dict', dict);
  r.category = nv; r.category_src = '사람확인'; r.account = CAT.ACCOUNT_MAP[nv] || '잡비';
  lastItem.json.confirmed = { ...(lastItem.json.confirmed || {}), category: nv };
  await qPut(lastItem);
  const a = hist(); const h = a.find(x => x.id === lastItem.id);
  if (h) { h.cat = nv; h.cats = { [nv]: +h.total || 0 }; ls.set('hist', a); drawHist(); }
  $('acct').textContent = '회사 경비: ' + r.account + ' · ✓ 기억했어요';
});
// PC가 배운 사전(_사전.json) 불러오기
$('dictFile').addEventListener('change', async e => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const j = JSON.parse(await f.text());
    const dict = ls.get('dict', { stores: {}, corrections: {} });
    dict.stores = { ...(dict.stores || {}), ...(j.stores || {}) };
    dict.corrections = { ...(dict.corrections || {}), ...(j.corrections || {}) };
    dict.cats = { ...(dict.cats || {}), ...(j.categories || {}) };
    ls.set('dict', dict);
    setSt(`사전을 불러왔어요 · 가게 ${Object.keys(dict.stores).length}곳, 교정 ${Object.keys(dict.corrections).length}개`);
  } catch (err) { setSt('사전 파일을 읽지 못했어요: ' + err.message); }
  e.target.value = '';
});

async function runFiles(files) {
  $('cam').disabled = $('lib').disabled = true;
  try { for (const f of files) { try { await processFile(f); } catch (e) { setSt('실패: ' + e.message, 0); console.error(e); } } }
  finally { $('cam').disabled = $('lib').disabled = false; $('cam').value = $('lib').value = ''; }
}
$('cam').addEventListener('change', e => e.target.files.length && runFiles([...e.target.files]));
$('lib').addEventListener('change', e => e.target.files.length && runFiles([...e.target.files]));

// ===== 설정 창 =====
function alertMsg(m) { $('setup').showModal(); $('setupMsg').textContent = m; }
$('btnSetup').addEventListener('click', () => { $('shareUrl').value = ls.get('shareUrl', ''); $('setupMsg').textContent = ''; $('setup').showModal(); });
$('btnClose').addEventListener('click', () => $('setup').close());
$('btnLogin').addEventListener('click', () => { ls.set('shareUrl', $('shareUrl').value.trim()); login(); });
$('btnSave').addEventListener('click', async () => {
  ls.set('shareUrl', $('shareUrl').value.trim()); ls.set('target', null);
  $('setupMsg').textContent = '확인 중…';
  try { const t = await resolveShare(ls.get('shareUrl', '')); $('setupMsg').textContent = `연결됨: ${t.name}`; await syncDict(); flush(); refreshWho(); }
  catch (e) { $('setupMsg').textContent = e.message; }
});
async function refreshWho() {
  const tok = await accessToken();
  if (!tok) { $('who').textContent = '찍고 → 원드라이브로 보내기'; return; }
  try { const me = await (await graph('/me')).json(); const t = ls.get('target', null); $('who').textContent = (me.userPrincipalName || me.displayName || '') + (t ? ' · 수신함 연결됨' : ' · 수신함 미설정'); }
  catch (e) { $('who').textContent = '로그인 필요'; }
}
window.addEventListener('online', flush);

(async () => {
  drawHist(); showQueue();
  await handleRedirect();
  await refreshWho();
  if (await accessToken()) {
    if (!ls.get('target', null) && ls.get('shareUrl', '')) { try { await resolveShare(ls.get('shareUrl', '')); } catch (e) {} }
    syncDict(); flush();
  }
  OCR.init(m => setSt(m)).then(() => setSt('준비됐어요. 영수증을 찍어 주세요.', 0)).catch(e => setSt('모델 준비 실패: ' + e.message));
})();
}
