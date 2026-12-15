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
// ?reset=1 로 열면 이 폰에 남은 영수증 기록·카드 기억·보낼 목록만 지움 (로그인은 유지)
function localReset() { for (const k of ['hist', 'dict', 'regions']) localStorage.removeItem(k); try { indexedDB.deleteDatabase('receipt'); } catch (e) {} }
if (new URLSearchParams(location.search).get('reset') === '1') { localReset(); history.replaceState(null, '', location.pathname); }
document.addEventListener('click', e => {
  if (e.target.id !== 'btnLocalReset') return;
  if (!confirm('이 폰에 남은 최근 기록과 카드 기억(개인/법인)을 지울까요? 서버에 저장된 영수증은 그대로예요.')) return;
  localReset(); setTimeout(() => location.reload(), 300);
});
const T = (k, ...a) => I18N.t(k, ...a);
const ocrMsg = m => String(m).replace('검출 모델', T('detModel')).replace('인식 모델', T('recModel')).replace('모델 준비 중…', T('modelPrep'));
const upLabel = u => ({ uploaded: T('uploaded'), sent: T('sent'), waiting: T('waiting'), '업로드됨': T('uploaded'), '보냄': T('sent'), '대기 중': T('waiting') }[u] || u || '');
const isWaiting = u => u === 'waiting' || u === '대기 중';
// 영수증 통화 금액 + (내 통화와 다르면) 환산 금액
function moneyHtml(n, c, big) {
  c = c || 'KRW';
  if (n == null) return '–';
  const main = esc(I18N.money(n, c));
  if (c === I18N.cur) return main;
  const v = I18N.convert(n, c);
  return v == null ? main : `${main}<span class="conv">${esc(T('approx'))} ${esc(I18N.money(v, I18N.cur))}${big && I18N.fxDay() ? ' · ' + esc(T('fxNote', I18N.fxDay())) : ''}</span>`;
}
let batchTag = '';   // 여러 장일 때 '2/5 · ' 표시
const setSt = (t, p) => { $('st').textContent = batchTag + t; if (p != null) $('pg').style.width = Math.round(p * 100) + '%'; };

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
let flushing = false, flushAgain = false;
async function flush() {
  if (flushing) { flushAgain = true; return; }   // 올리는 중에 새로 읽은 영수증은 끝난 뒤 이어서 올림
  flushAgain = false; flushing = true;
  try {
    const useSb = !!(await SB.token());   // 수퍼베이스 로그인돼 있으면 거기로 바로 저장
    if (!useSb && !(await accessToken())) return;   // 로그인 전이면 자동 업로드 안 함 (공유 버튼 사용)
    // 여러 장은 3장씩 동시에 올림 (한 장씩 차례로 올리면 왕복 시간만큼 기다림)
    const all = await qAll(); let i = 0, stop = false;
    await Promise.all(Array.from({ length: Math.min(3, all.length) }, async () => {
      while (!stop && i < all.length) {
        const x = all[i++];
        try {
          if (useSb) { if (photoUp[x.id]) x.photo = await photoUp[x.id]; await SB.save(x); }
          else {   // 원드라이브: 사진 먼저, 결과 json 나중 (PC가 짝을 맞춰 읽음)
            await uploadFile(x.id + '.jpg', x.blob, 'image/jpeg');
            await uploadFile(x.id + '.json', new Blob([JSON.stringify(x.json)], { type: 'application/json' }), 'application/json');
          }
          await qDel(x.id); delete photoUp[x.id];
          markUploaded(x.id, true);
        } catch (e) { markUploaded(x.id, false, e.message); stop = true; }
      }
    }));
  } finally { flushing = false; showQueue(); if (flushAgain) setTimeout(flush, 0); }
}
// 사진은 읽기 시작할 때 바로 올리기 시작 (글자 읽는 동안 올라감). 결과는 다 읽은 뒤 저장할 때 이 사진에 붙임
const photoUp = {};
function startPhoto(id, blob) {
  if (!SB.signedIn() || !SB.uploadPhoto) return;
  photoUp[id] = SB.uploadPhoto(id, blob).catch(e => { console.warn('사진 먼저 올리기 실패 → 저장할 때 다시', e); return null; });
}
async function showQueue() { const n = (await qAll()).length; $('qinfo').textContent = n ? T('queue', n) : ''; }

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
    await navigator.share({ files, title: T('app') });
    await qDel(x.id); markUploaded(x.id, true, '', 'sent'); showQueue();
  } catch (e) { if (e.name !== 'AbortError') setSt(T('shareFail', e.message)); }
}
let lastItem = null;
const ready = {};   // 기록 목록에서 '보내기' 누를 때 미리 불러 둔 항목

// ===== 기록 =====
function hist() { return ls.get('hist', []); }
function addHist(h) { const a = hist(); a.unshift(h); ls.set('hist', a.slice(0, 100)); drawHist(); }
function markUploaded(id, ok, err, label) {
  const a = hist(); const h = a.find(x => x.id === id);
  if (h) { h.up = ok ? (label || 'uploaded') : 'waiting'; h.err = err || ''; ls.set('hist', a); drawHist(); }
  const n = $('upNote');
  if (n && a[0] && a[0].id === id) n.textContent = ok ? (label === 'sent' ? T('upSent') : SB.signedIn() ? '✓ 저장했어요. PC가 켜지면 정리·학습돼요.' : T('upUploaded')) : SB.signedIn() ? `저장 대기 중 (${err || '연결 확인'}) · 연결되면 자동으로 올라가요` : T('upWait', err);
  if (ok) drawStats();
}
// ===== 홈: 이번 달 vs 지난달 (로그인하면 우리집 전체, 아니면 이 폰 기록) =====
const ymOf = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
const nowYm = () => ymOf(new Date());
const shiftYm = (ym, n) => { const [y, m] = ym.split('-').map(Number); return ymOf(new Date(y, m - 1 + n, 15)); };
const lastDay = ym => { const [y, m] = ym.split('-').map(Number); return new Date(y, m, 0).getDate(); };
let dMonth = nowYm(), dWho = 'all', dKind = '전체', dCache = {}, dMe = null, dTimer = null;
function drawStats() { clearTimeout(dTimer); dTimer = setTimeout(drawDash, 150); }
async function dashRows(ym) {
  const prev = shiftYm(ym, -1), from = prev + '-01', to = ym + '-' + String(lastDay(ym)).padStart(2, '0');
  if (SB.signedIn()) {
    const key = from + to;
    if (!dCache[key] || Date.now() - dCache[key].t > 60000) {
      try {
        const [rows, m] = await Promise.all([SB.list(from, to), SB.me().catch(() => null)]);
        dMe = m; dCache[key] = { t: Date.now(), rows: rows.map(r => ({ id: r.client_id, date: r.date, total: r.total, cur: r.currency, cat: r.category, card: r.card_company ? r.card_company + (r.card_last4 ? ' ' + r.card_last4 : '') : '', kind: r.card_kind, owner: r.owner_id, store: r.store })) };
      } catch (e) { return { rows: [], err: e.message }; }
    }
    // 아직 못 올라간 이 폰 기록도 더함
    const have = new Set(dCache[key].rows.map(r => r.id));
    const local = hist().filter(h => !have.has(h.id) && h.date >= from && h.date <= to).map(h => ({ ...h, owner: dMe && dMe.user_id, cur: h.cur }));
    return { rows: dCache[key].rows.concat(local) };
  }
  return { rows: hist().filter(h => h.date && h.date >= from && h.date <= to), local: true };
}
function dashSum(rows, ym, upto) {
  const by = { cat: {}, card: {} }; let tot = 0, n = 0;
  for (const r of rows) {
    if (!r.date || r.date.slice(0, 7) !== ym || +r.date.slice(8, 10) > upto || !r.total) continue;
    if (dKind !== '전체' && (r.kind || '미분류') !== dKind) continue;
    if (dWho === 'me' && dMe && r.owner && r.owner !== dMe.user_id) continue;
    const v = I18N.convert(r.total, r.cur || 'KRW'); if (v == null) continue;
    const c = r.cat || (r.cats && Object.keys(r.cats)[0]) || CAT.storeCategory(r.store || '')[0] || '기타';
    const k = r.card || '카드 모름';
    by.cat[c] = (by.cat[c] || 0) + v; by.card[k] = (by.card[k] || 0) + v; tot += v; n++;
  }
  return { tot, n, ...by };
}
function dashRows2(a, b) {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort((x, y) => (a[y] || 0) - (a[x] || 0) || (b[y] || 0) - (b[x] || 0));
  const max = Math.max(1, ...keys.map(k => Math.max(a[k] || 0, b[k] || 0)));
  const m = v => esc(I18N.money(v, I18N.cur));
  return keys.length ? keys.map(k => {
    const x = a[k] || 0, y = b[k] || 0, d = x - y;
    const dc = Math.abs(d) < 1 ? 'same' : d > 0 ? 'up' : 'down';
    const dt = dc === 'same' ? '변화 없음' : (d > 0 ? '▲ ' : '▼ ') + m(Math.abs(d));
    return `<div class="crow"><span class="n">${esc(I18N.catName(k))}</span><span class="b"><i style="width:${Math.round(100 * x / max)}%"></i></span><span class="v">${m(x)}</span>
      <span class="b p"><i style="width:${Math.round(100 * y / max)}%"></i></span><span class="d ${dc}">${dt}</span></div>`;
  }).join('') : '<p class="empty">아직 기록이 없어요.</p>';
}
async function drawDash() {
  const cur = nowYm(), isNow = dMonth === cur, prev = shiftYm(dMonth, -1);
  const day = isNow ? new Date().getDate() : lastDay(dMonth);
  const upPrev = isNow ? Math.min(day, lastDay(prev)) : lastDay(prev);
  const ml = ym => +ym.slice(5, 7) + '월';
  $('dMon').textContent = (isNow ? '이번 달 ' : '') + I18N.monthLabel(dMonth) + (isNow ? ` 1~${day}일` : '');
  $('dNext').disabled = isNow;
  $('dLegA').textContent = ml(dMonth); $('dLegB').textContent = ml(prev) + (isNow ? ` 1~${upPrev}일` : '');
  $('dCatSub').textContent = isNow ? `지난달 같은 기간(1~${upPrev}일)과 비교` : `${ml(prev)}과 비교`;
  document.querySelectorAll('#dWho button').forEach(b => b.classList.toggle('on', b.dataset.w === dWho));
  document.querySelectorAll('#dKind button').forEach(b => b.classList.toggle('on', b.dataset.k === dKind));
  $('dWho').hidden = !SB.signedIn();
  const { rows, err, local } = await dashRows(dMonth);
  const A = dashSum(rows, dMonth, day), B = dashSum(rows, prev, upPrev), Bfull = dashSum(rows, prev, 31);
  $('dTotal').textContent = I18N.money(A.tot, I18N.cur);
  const d = A.tot - B.tot, pct = B.tot ? Math.round(100 * Math.abs(d) / B.tot) : 0;
  const sv = $('dSave');
  const full = isNow ? `<small>${ml(prev)} 전체 ${esc(I18N.money(Bfull.tot, I18N.cur))} · 영수증 ${A.n}장</small>` : `<small>영수증 ${A.n}장</small>`;
  if (!B.tot && !A.tot) { sv.className = 'dsave flat'; sv.innerHTML = '영수증을 찍으면 여기에 정리돼요'; }
  else if (!B.tot) { sv.className = 'dsave flat'; sv.innerHTML = `지난달 기록이 없어 비교할 수 없어요${full}`; }
  else if (d <= 0) { sv.className = 'dsave good'; sv.innerHTML = `${isNow ? '지난달 이맘때보다' : ml(prev) + '보다'} ${esc(I18N.money(-d, I18N.cur))} 아꼈어요 (▼${pct}%)${full}`; }
  else { sv.className = 'dsave bad'; sv.innerHTML = `${isNow ? '지난달 이맘때보다' : ml(prev) + '보다'} ${esc(I18N.money(d, I18N.cur))} 더 썼어요 (▲${pct}%)${full}`; }
  $('dCats').innerHTML = dashRows2(A.cat, B.cat);
  $('dCards').innerHTML = dashRows2(A.card, B.card);
  const note = err ? '불러오기 실패: ' + err : local ? '로그인 전이라 이 폰에서 찍은 영수증만 보여요.' : '';
  $('dNote').hidden = !note; $('dNote').textContent = note;
}
$('dPrev').addEventListener('click', () => { dMonth = shiftYm(dMonth, -1); drawDash(); });
$('dNext').addEventListener('click', () => { if (dMonth < nowYm()) { dMonth = shiftYm(dMonth, 1); drawDash(); } });
$('dWho').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { dWho = b.dataset.w; drawDash(); } });
$('dKind').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { dKind = b.dataset.k; drawDash(); } });
function histRow(h) {
  return `<div class="row"><span class="s">${esc(h.store || T('noStore'))}</span><span class="t">${moneyHtml(h.total, h.cur)}</span>
    <span class="m">${esc(h.date || T('noDate'))} · ${esc(h.cat ? I18N.catName(h.cat) : T('noCat'))}${h.card ? ' · ' + esc(h.card) : ''} · ${esc(upLabel(h.up))}${h.err ? ' · ' + esc(h.err) : ''}</span>
    <button type="button" class="send" data-id="${esc(h.id)}">${SB.signedIn() ? '다시 저장' : ready[h.id] ? T('sendNow') : T('send')}</button></div>`;
}
// 홈에는 아직 저장 안 된 것만. 찍은 영수증 전체는 '영수증함'(월별 폴더)에서
function drawHist() {
  drawStats();
  const w = hist().filter(h => isWaiting(h.up));
  $('histSec').hidden = !w.length;
  $('hist').innerHTML = w.map(histRow).join('');
}

// ===== 영수증함: 월 폴더 → 그 달 영수증 =====
let bxMonth = null;
async function boxRows() {
  const to = new Date(), from = new Date(to.getFullYear() - 1, to.getMonth(), 1);
  const f = ymOf(from) + '-01', t = ymOf(to) + '-31';
  let rows = [];
  if (SB.signedIn()) {
    try { rows = (await SB.list(f, '9999-12-31')).map(r => ({ id: r.client_id, date: r.date, total: r.total, cur: r.currency, cat: r.category, store: r.store, card: r.card_company ? r.card_company + (r.card_last4 ? ' ' + r.card_last4 : '') : '', kind: r.card_kind })); }
    catch (e) { $('bxBody').innerHTML = `<p class="empty">불러오기 실패: ${esc(e.message)}</p>`; return null; }
  }
  const have = new Set(rows.map(r => r.id));
  return rows.concat(hist().filter(h => !have.has(h.id))).filter(r => r.total);
}
async function drawBox() {
  $('bxBack').style.visibility = bxMonth ? 'visible' : 'hidden';
  $('bxTitle').textContent = bxMonth ? I18N.monthLabel(bxMonth) : '영수증함';
  $('bxBody').innerHTML = '<p class="empty">불러오는 중…</p>';
  const rows = await boxRows(); if (!rows) return;
  const m = v => esc(I18N.money(v, I18N.cur)), conv = r => I18N.convert(r.total, r.cur || 'KRW') || 0;
  if (!bxMonth) {
    const by = {};
    for (const r of rows) { const k = (r.date || '').slice(0, 7) || '날짜 없음'; (by[k] = by[k] || []).push(r); }
    const keys = Object.keys(by).sort().reverse();
    $('bxBody').innerHTML = keys.length ? keys.map(k => { const a = by[k], sum = a.reduce((x, r) => x + conv(r), 0);
      return `<button type="button" class="folder" data-m="${esc(k)}"><span class="ico">${k.length === 7 ? +k.slice(5) + '월' : '?'}</span><span><b>${esc(k.length === 7 ? I18N.monthLabel(k) : k)}</b><small>영수증 ${a.length}장</small></span><span class="amt">${m(sum)}</span></button>`; }).join('')
      : '<p class="empty">아직 찍은 영수증이 없어요.</p>';
    return;
  }
  const a = rows.filter(r => ((r.date || '').slice(0, 7) || '날짜 없음') === bxMonth).sort((x, y) => (y.date || '').localeCompare(x.date || ''));
  const sum = a.reduce((x, r) => x + conv(r), 0);
  let html = `<div class="bx-sum"><b>${m(sum)}</b><small>영수증 ${a.length}장</small></div>`, day = '';
  for (const r of a) {
    if (r.date !== day) { day = r.date; html += `<div class="bx-day">${esc(day ? new Intl.DateTimeFormat('ko-KR', { month: 'long', day: 'numeric', weekday: 'short' }).format(new Date(day + 'T12:00')) : '날짜 없음')}</div>`; }
    html += `<div class="bx-r"><span class="s">${esc(r.store || T('noStore'))}</span><span class="t">${moneyHtml(r.total, r.cur)}</span><span class="m">${esc(r.cat ? I18N.catName(r.cat) : '분류 없음')}${r.card ? ' · ' + esc(r.card) : ''}${r.kind && r.kind !== '미분류' ? ' · ' + esc(r.kind) : ''}</span></div>`;
  }
  $('bxBody').innerHTML = html;
}
$('btnBox').addEventListener('click', () => { bxMonth = null; $('boxDlg').showModal(); drawBox(); });
$('bxBody').addEventListener('click', e => { const f = e.target.closest('.folder'); if (f) { bxMonth = f.dataset.m; drawBox(); $('boxDlg').scrollTop = 0; } });
$('bxBack').addEventListener('click', () => { bxMonth = null; drawBox(); });
$('bxClose').addEventListener('click', () => $('boxDlg').close());

$('hist').addEventListener('click', async e => {
  const b = e.target.closest('.send'); if (!b) return;
  if (SB.signedIn()) { b.textContent = '저장하는 중…'; return flush(); }
  const id = b.dataset.id;
  if (ready[id]) { const x = ready[id]; delete ready[id]; return shareItem(x); }
  const x = (await qAll()).find(q => q.id === id);   // 첫 번째 탭: 불러오기, 두 번째 탭: 공유 (아이폰 제약)
  if (!x) { b.textContent = T('alreadySent'); return; }
  ready[id] = x; b.textContent = T('sendNow');
});

// ===== 인식 =====
async function loadBitmap(file) {
  try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch (e) {
    const url = URL.createObjectURL(file), im = new Image();
    await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error(T('badPhoto'))); im.src = url; });
    return im;
  }
}
function scaled(src, maxSide) {
  const W = src.width || src.naturalWidth, H = src.height || src.naturalHeight, s = Math.min(1, maxSide / Math.max(W, H));
  const c = new OffscreenCanvas(Math.round(W * s), Math.round(H * s));
  c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
  return c;
}
async function headerCands(canvas, boxes, model, ocr = OCR) {   // 큰 글씨 상호: 머리 부분만 작게 줄여 다시 읽기
  const hb = RP.headerBottom(boxes, canvas.height);
  if (hb < 24) return [];
  const out = [];
  for (const tw of [600, 400, 280]) {
    const s = tw / canvas.width, ch = Math.max(16, Math.round((hb + 6) * s));
    const c = new OffscreenCanvas(tw + 48, ch + 48), x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.drawImage(canvas, 0, 0, canvas.width, hb + 6, 24, 24, tw, ch);
    for (const l of RP.groupRows(await ocr.read(c, null, model))) out.push({ text: l.text, conf: l.conf, cs: l.cs, src: `머리재인식(${tw})` });
  }
  return out;
}
// 옆으로 눕거나 거꾸로 찍힌 사진 세우기: 글자 상자가 대부분 세로로 길면 좌우 90도, 거의 못 읽었으면 180도도 돌려 읽어 보고 훨씬 잘 읽히는 쪽을 씀
async function upright(canvas, boxes, model, ocr) {
  const len = b => b.text.replace(/\s/g, '').length, sc = bs => bs.reduce((a, b) => a + b.conf * len(b), 0);
  const all = boxes.boxes || boxes, ar = b => (b.x1 - b.x0) * (b.y1 - b.y0), sum = all.reduce((a, b) => a + ar(b), 0) || 1;
  const tall = all.filter(b => b.y1 - b.y0 > 1.5 * (b.x1 - b.x0)).reduce((a, b) => a + ar(b), 0) / sum, n = boxes.reduce((a, b) => a + len(b), 0), av = n ? sc(boxes) / n : 0;
  const turns = tall > 0.5 ? [90, 270] : av < 0.6 ? [180] : [];
  let out = { canvas, boxes, turned: 0 }, best = sc(boxes);
  for (const t of turns) {
    const q = t === 180, c = new OffscreenCanvas(q ? canvas.width : canvas.height, q ? canvas.height : canvas.width), x = c.getContext('2d');
    x.translate(c.width / 2, c.height / 2); x.rotate(t * Math.PI / 180); x.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
    const b = await ocr.read(c, null, model), s = sc(b);
    if (s > best * 1.5 + 20) { best = s; out = { canvas: c, boxes: b, turned: t }; }
  }
  return out;
}
// 올리는 사진: 긴 변 2400, jpeg 0.9 (줄이면 PC 상호 인식이 나빠진 영수증이 있어 그대로 둠, 2026-12-14)
const UP_SIDE = 2400, UP_Q = 0.9;
async function processFile(file, cap, ocr = OCR, st = setSt) {
  const t0 = performance.now();
  st(T('engine'), 0.02);
  let model = I18N.model();
  await ocr.init(m => st(ocrMsg(m), 0.05), model);
  const bmp = await loadBitmap(file);
  // 저장·전송용 사진을 먼저 만들어 바로 올리기 시작 (글자 읽는 동안 올라감)
  const now = new Date(), p2 = n => String(n).padStart(2, '0');
  const id = `receipt_${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}_${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}_${Math.random().toString(36).slice(2, 6)}`;
  const blob = await scaled(bmp, UP_SIDE).convertToBlob({ type: 'image/jpeg', quality: UP_Q });
  startPhoto(id, blob);
  // 읽기 전에 사진 보정 (기울기·그림자). 저장하는 사진은 원본 그대로
  // 비스듬히 찍힌 종이는 먼저 네 모서리로 반듯하게 펴고 (수동 찍기·사진첩), 그다음 기울기·그림자 보정
  let base = scaled(bmp, 2000), flat = 'off';
  try { const r = PhotoFix.flatten(base, AutoCap.analyze(base).paper); base = r.canvas; flat = r.why; } catch (e) { console.warn('원근 펴기', e); }
  if (cap) cap.flatten = flat;
  let canvas = PhotoFix.fix(base).canvas;
  // 사진첩 사진: 흐림·잘림 검사 (경고만, 인식·통과 판정은 그대로)
  let photoA = null;
  if (cap && cap.mode === 'library') { try { photoA = AutoCap.analyze(bmp); cap.sharp = +photoA.sharp.toFixed(3); } catch (e) { console.warn('사진 검사', e); } }
  st(T('finding'), 0.1);
  let boxes = await ocr.read(canvas, (i, n) => st(T('reading', i, n), 0.1 + 0.5 * i / n), model);
  try { const u = await upright(canvas, boxes, model, ocr); canvas = u.canvas; boxes = u.boxes; if (cap && u.turned) cap.turned = u.turned; } catch (e) { console.warn('사진 세우기', e); }
  // 다른 나라 영수증: 기본 모델로 잘 안 읽히면 다른 언어 모델로 같은 글자 상자를 다시 읽고, 더 확실한 쪽을 씀
  // 점수 = 확실하게 읽은 글자 수 (모르는 글자는 모델이 건너뛰므로, 숫자만 읽고 확신하는 경우를 걸러냄)
  const len = b => b.text.replace(/\s/g, '').length;
  const len0 = b => b.n0 ?? len(b);   // 기울여 읽은 줄은 반듯하게 읽은 값으로 비교 (언어 모델 고르기가 흔들리지 않게)
  const score = bs => bs.reduce((a, b) => a + (b.s0 ?? b.conf * len(b)), 0);
  const avg = bs => { const n = bs.reduce((a, b) => a + len0(b), 0); return n ? score(bs) / n : 0; };
  const cover = bs => { const all = (bs.boxes || bs), e = all.reduce((a, b) => a + (b.x1 - b.x0) / Math.max(1, b.y1 - b.y0), 0); return e ? bs.reduce((a, b) => a + len0(b), 0) / e : 1; };   // 상자 길이에 비해 읽은 글자 비율
  const hangul = bs => bs.reduce((a, b) => a + (b.text.match(/[가-힣]/g) || []).length, 0);
  let best = score(boxes);
  const tryOthers = avg(boxes) < 0.85 || cover(boxes) < 0.6 || (model === 'korean' && hangul(boxes) < 15);
  if (tryOthers) {
    const order = { korean: ['multi', 'latin'], latin: ['multi', 'korean'], multi: ['latin', 'korean'] }[model] || [];
    for (const m of order) {
      st(T('retry'), 0.62);
      try {
        await ocr.init(x => st(ocrMsg(x), 0.62), m);
        const b2 = await ocr.read(canvas, (i, n) => st(T('reading', i, n), 0.62 + 0.1 * i / n), m, boxes.boxes);
        b2.boxes = boxes.boxes;
        const s2 = score(b2);
        if (s2 > best * 1.05) { boxes = b2; best = s2; model = m; }
        if (avg(boxes) >= 0.9 && cover(boxes) >= 0.75) break;   // 충분히 잘 읽혔으면 그만
      } catch (e) { console.warn('모델 실패', m, e); }
    }
  }
  const lines = RP.groupRows(boxes);
  const dict = ls.get('dict', { stores: {}, corrections: {} });
  const ocrText = lines.map(l => l.text).join('\n');
  const fixed = RP.applyCorrections(ocrText, dict.corrections);
  const texts = fixed.split('\n').filter(l => l.trim());
  let r, checks;
  st(T('findStore'), 0.75);
  if (FP.isForeign(texts)) {   // 해외 영수증: 통화·날짜·품목을 나라 방식대로
    await FP.loadBrands('brands.json?v=nsi1');   // 세계 체인 사전 (해외 영수증일 때만, 약 140KB)
    r = FP.parse(texts); r.store_src = r.store ? '해외' : '';
    r.store = RP.applyCorrections(r.store, dict.corrections);
    CAT.classify(r, dict.cats || {});
    r.card = CAT.parseCard(texts); r.card.kind = CAT.cardKind(r.card, dict.cardKinds || {}); defKind(r.card);
    checks = FP.validate(r);
  } else {
    r = RP.parse(fixed); r.currency = 'KRW';
    if (!window.KCH_OK) try { RP.setChains(await (await fetch('kchains.json?v=k1')).json()); window.KCH_OK = true; } catch (e) { console.warn('체인 사전', e); }   // 국내 체인 사전 (처음 한 번, 약 200KB)
    const heads = await headerCands(canvas, boxes, model, ocr);
    const [store, src] = RP.pickStore(r, lines, heads, dict.stores);
    r.store = RP.applyCorrections(store, dict.corrections); r.store_src = src;
    // 영수증 전체를 보는 문맥 모델: 규칙이 못 찾은 합계·상호를 채우고, 다르면 계산이 맞는 쪽을 고름
    let f = null;
    try { await LM.load('line_model.json?v=lm1'); f = LM.fields(texts, RP.parseDate); RP.useContext(r, f, texts); } catch (e) { console.warn('문맥 모델', e); }
    // 주소의 지역 이름과 전국 상가 이름으로 상호 글자 바로잡기 (융산대공원 → 울산대공원). 자료는 처음 한 번만 내려받음 (약 300KB)
    try { if (!window.NAMES_OK) { RP.setNames(await (await fetch('nametri.json?v=n1')).json()); window.NAMES_OK = true; } } catch (e) { console.warn('상호 글자', e); }
    // 상호 종합 판단: 이름표·상호줄·전표 TID·사업자번호 줄·체인 사전·대표 메뉴를 함께 보고 고름 (기기 안에서, 무료)
    // 합계 종합 판단: 이름표 합계·공급가+부가세·품목 합·반복 금액을 맞춰 보고, 계산으로 확인된 쪽만 고름
    try { RP.decideTotal(r, texts, f); } catch (e) { console.warn('합계 종합', e); }
    try { RP.decideStore(r, texts, lines.map(l => l.conf)); } catch (e) { console.warn('상호 종합', e); }
    let addrIds = [];
    // 주소로 찾은 가게 이름이 영수증 글줄에 찍혀 있으면 그 가게 하나로 정함 (전국 상가정보, 그 시군구 파일만 처음 한 번 받음, PC store_db.py 와 같은 계산)
    try { if (typeof AddrDB !== 'undefined') { addrIds = await AddrDB.prepare(texts, RP.glyphCost); AddrDB.apply(r, texts); } } catch (e) { console.warn('주소 가게', e); }   // const AddrDB 는 window 에 안 붙어서 typeof 로 확인
    try { RP.fixStore(r, texts); } catch (e) { console.warn('상호 글자', e); }
    try { RP.bankSlip(r, texts); } catch (e) { console.warn('은행 전표', e); }
    try {   // 영수증 전체로 상호 판단: 흐린 글자의 다른 후보와 주소를 함께 맞춰, 둘 다 같은 가게 하나를 가리킬 때만 바꿈
      const all = lines.concat(heads), txt = all.map(l => l.text).join('\n');
      const home = StoreJudge.home(ls.get('regions', {}), hist().filter(h => h.cur === 'KRW').map(h => h.store));
      const ids = addrIds.length ? addrIds : await StoreJudge.files(txt, home);
      StoreJudge.apply(r, all, RP.glyphCost, ids);
      const sd = StoreJudge.sidoOf(texts.join('\n')); if (sd.length === 1) { const g = ls.get('regions', {}); g[sd[0]] = (g[sd[0]] || 0) + 1; ls.set('regions', g); }
    } catch (e) { console.warn('전체 판단', e); }
    r.store = RP.applyCorrections(r.store, dict.corrections);
    CAT.classify(r, dict.cats || {});
    r.card = CAT.parseCard(lines.map(l => l.text)); r.card.kind = CAT.cardKind(r.card, dict.cardKinds || {}); defKind(r.card);
    checks = RP.validate(r);
    // 그래도 다르면 표시 (어느 쪽이 맞는지는 PC·사람이 확인)
    {
      if (f) {
        r.lm = { store: f.store || '', total: f.total ?? null, date: f.date || '' };
        if (f.total != null && r.total != null && f.total !== r.total) checks.push(['warn', `합계 판단이 엇갈림: 규칙 ${r.total} / 문맥 모델 ${f.total}`, 'lmTotal', [r.total, f.total]]);
        if (f.store && r.store && RP.sim(f.store, r.store) < 0.5) checks.push(['warn', `상호 판단이 엇갈림: 규칙 '${r.store}' / 문맥 모델 '${f.store}'`, 'lmStore', [r.store, f.store]]);
        if (f.date && r.date && f.date !== r.date) checks.push(['warn', `날짜 판단이 엇갈림: 규칙 ${r.date} / 문맥 모델 ${f.date}`, 'lmDate', [r.date, f.date]]);
      }
    }
  }
  // 사전 항목별 쓰인 횟수 기록 (나중에 안 쓰이는 항목을 폰 사전에서 뺄 근거, PC로 가는 결과에도 남김)
  const hit = r.dict_hit || (r.store_src === '체인사전' ? 'kchain:' + r.store : '');
  if (hit) { const d2 = ls.get('dict', { stores: {}, corrections: {} }); d2.hits = d2.hits || {}; d2.hits[hit] = (d2.hits[hit] || 0) + 1; ls.set('dict', d2); r.dict_hit = hit; }   // 여러 장을 동시에 읽으므로 저장 직전에 다시 읽어서 더함
  // 상호가 사전·사업자번호·사람 확인으로 확인되지 않으면 '통과' 안 함 (틀린 통과 0 목표, 한 번 확인한 가게는 다음부터 통과)
  // 처음 보는 가게라도 사용자에게 묻지 않음: 사진과 함께 PC로 가서 운영자 쪽(Claude)이 사진을 보고 정답을 정해 학습
  if (r.store && !storeConfirmed(r, dict)) r.store_new = true;
  r.ocr_model = model;
  if (photoA) checks.push(...AutoCap.libraryWarnings(photoA, r));
  const status = checks.some(c => c[0] === 'bad') ? '검증필요' : '통과';
  const json = { app: 'receipt-phone-1', created: now.toISOString(), status, result: r, checks, ocr_text: ocrText, ms: Math.round(performance.now() - t0), capture: cap || null };
  await qPut({ id, blob, json });
  const item = { id, blob, json };
  lastItem = item;
  addHist({ id, store: r.store, date: r.date || now.toISOString().slice(0, 10), total: r.total, cur: r.currency, status, up: 'waiting', cat: r.category, cats: r.catTotals, card: r.card.label, cardo: { co: r.card.co, head: r.card.head, tail: r.card.tail }, kind: r.card.kind });
  drawResult(r, checks, status, ocrText, json.ms);
  st(T('done', (json.ms / 1000).toFixed(1)), 1);
  flush();
  return item;
}
function storeConfirmed(r, dict) {
  const src = r.store_src || '', s = (r.store || '').replace(/\s/g, '');
  if (r.dict_hit || src === '표기' || src === '체인사전' || src === '사업자번호사전' || src === '사람확인' || src.includes('사전보정') || src.includes('주소DB일치')) return true;
  const known = Object.values(dict.stores || {}).concat(Object.values(dict.corrections || {}), Object.keys(dict.known || {}));
  return known.some(k => String(k).replace(/\s/g, '') === s);
}
// 사람이 상호를 확인(고치거나 '맞아요')하면 기억하고 '처음 보는 가게' 표시를 지움
async function confirmStore(nv) {
  const r = lastItem.json.result, old = r.store || '';
  const dict = ls.get('dict', { stores: {}, corrections: {} });
  dict.stores = dict.stores || {}; dict.corrections = dict.corrections || {}; dict.known = dict.known || {};
  if (r.bizNo && r.bizOk) dict.stores[r.bizNo] = nv;
  if (nv !== old && old.replace(/\s/g, '').length >= 2 && RP.sim(old, nv) >= 0.4) dict.corrections[old] = nv;
  dict.known[nv] = 1;
  ls.set('dict', dict);
  r.store = nv; r.store_src = '사람확인';
  lastItem.json.confirmed = { ...(lastItem.json.confirmed || {}), store: nv };
  lastItem.json.checks = lastItem.json.checks.filter(c => c[2] !== 'storeNew');
  lastItem.json.status = lastItem.json.checks.some(c => c[0] === 'bad') ? '검증필요' : '통과';
  const queued = (await qAll()).some(q => q.id === lastItem.id);
  await qPut(lastItem);
  if (!queued && await SB.token()) { await qDel(lastItem.id); SB.save({ ...lastItem, blob: null }).catch(e => { qPut(lastItem); console.warn('상호 확인 저장', e); }); }   // 이미 올라간 영수증이면 고친 상호만 다시 저장
  const a = hist(); const h = a.find(x => x.id === lastItem.id); if (h) { h.store = nv; h.status = lastItem.json.status; ls.set('hist', a); drawHist(); }
}
function drawResult(r, checks, status, ocrText, ms) {
  const ok = status === '통과', cur = r.currency || 'KRW';
  $('result').innerHTML = `<div class="slip">
    <span class="badge ${ok ? 'ok' : 'bad'}">${ok ? T('badgeOk') : T('badgeBad')}</span>
    <input class="storeIn" id="storeIn" value="${esc(r.store)}" placeholder="${esc(T('storePh'))}" aria-label="${esc(T('storePh'))}">
    <div class="fixNote" id="fixNote">${esc(T('fixNote'))}</div>
    <div class="catline"><select id="catIn" aria-label="${esc(T('category'))}">${CAT.CATEGORIES.map(c => `<option value="${esc(c)}"${c === r.category ? ' selected' : ''}>${esc(I18N.catName(c))}</option>`).join('')}</select>
      <span class="acct" id="acct">${I18N.lang === 'ko' ? esc(T('account', r.account || '')) : ''}</span></div>
    <div class="cardline"><span class="cl">${esc(T('card', r.card && r.card.label || T('unknown')))}</span>
      <span class="seg" id="kindSeg">${['개인', '법인'].map(k => `<button type="button" data-kind="${k}" class="${r.card && r.card.kind === k ? 'on' : ''}">${esc(I18N.kindName(k))}</button>`).join('')}</span></div>
    ${!(r.card && (r.card.tail || r.card.head)) && !(r.card && ['개인', '법인'].includes(r.card.kind) && !r.card.kindAuto) ? `<div class="acct">${esc(T('noTail'))}</div>` : ''}
    ${!(r.card && ['개인', '법인'].includes(r.card.kind)) || r.card.kindAuto ? `<div class="newcard" id="newCard">${r.card && (r.card.tail || r.card.head) ? '처음 보는 카드라 <b>개인</b>으로 넣었어요. <b>법인</b> 카드면 위에서 바꿔 주세요. 한 번 고르면 다음부터 자동이에요.' : '카드번호를 못 읽어서 <b>개인</b>으로 넣었어요. <b>법인</b>이면 위에서 바꿔 주세요.'}</div>` : ''}
    <div class="meta">${esc(r.date || T('noDate'))} ${esc(r.time || '')}${r.bizNo ? ' · ' + esc(r.bizNo) : ''}</div>
    <table class="items">${r.items.map(it => `<tr><td>${esc(it.name)}${it.category && it.category !== r.category ? ` <span class="ic">${esc(I18N.catName(it.category))}</span>` : ''}</td><td class="q">${it.unit ? esc(I18N.num(it.unit)) + '×' + esc(it.qty) : ''}</td><td class="n">${esc(I18N.money(it.amount, cur))}</td></tr>`).join('') || `<tr><td class="empty">${esc(T('noItems'))}</td></tr>`}</table>
    ${r.discount ? `<div class="meta">${esc(T('discount'))} -${esc(I18N.money(r.discount, cur))}</div>` : ''}
    <div class="total"><span>${esc(T('total'))}</span><b>${moneyHtml(r.total, cur, true)}</b></div>
    <ul class="checks">${checks.map(([t, m, code, args]) => `<li class="${t}">${esc(I18N.chk(code, (args || []).map(v => typeof v === 'number' ? I18N.num(v) : v), m))}${code === 'storeNew' ? ` <button type="button" class="okbtn" id="btnStoreOk">${esc(T('storeOk'))}</button>` : ''}</li>`).join('')}</ul>
    ${SB.signedIn() ? '' : `<button type="button" class="sharebtn" id="btnShare">${esc(T('send'))}</button>`}
    <div class="up" id="upNote">${SB.signedIn() ? '저장하는 중…' : ls.get('tok', null) ? esc(T('upAuto')) : esc(T('upShare'))}</div>
    <details class="raw"><summary>${esc(T('raw'))}</summary><pre>${esc(ocrText)}</pre></details>
  </div>`;
}

$('result').addEventListener('click', async e => {
  if (e.target.id === 'btnShare' && lastItem) return shareItem(lastItem);
  if (e.target.id === 'btnStoreOk' && lastItem) { const v = ($('storeIn').value || '').trim(); if (!v) return; await confirmStore(v); const j = lastItem.json; drawResult(j.result, j.checks, j.status, j.ocr_text, j.ms); return; }
  const b = e.target.closest('#kindSeg button'); if (!b || !lastItem) return;
  await applyKind(lastItem, b.dataset.kind);
  const nc = $('newCard'); if (nc) nc.remove();
  $('kindSeg').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
});
// 모르는 카드는 기본 '개인'으로 저장하고, 사용자가 법인으로 바꿀 수 있게 표시만 함
function defKind(c) { if (c && !['개인', '법인'].includes(c.kind)) { c.kind = '개인'; c.kindAuto = true; } return c; }
// 카드 종류 정하기 -> 이 카드(앞자리·끝자리)는 앞으로 계속 이 종류. 앞만/끝만 보인 기록이 같은 카드면 하나로 합침
async function applyKind(item, kind) {
  const res = item.json.result, card = res.card = res.card || {};
  const hasNo = !!(card.tail || card.head);   // 번호를 못 읽었으면 이 영수증에만 적용 (카드 기억은 안 함)
  const dict = ls.get('dict', { stores: {}, corrections: {} }); const kinds = dict.cardKinds = dict.cardKinds || {};
  if (hasNo) {
  let merged = { co: card.co || CAT.coKey(card.name), head: card.head || '', tail: card.tail || '' }; const old = [];
  for (const k of Object.keys(kinds)) { const c = CAT.cardFromKey(k); if (CAT.cardSame(merged, c)) { merged = CAT.cardMerge(merged, c); old.push(c); delete kinds[k]; } }
  kinds[CAT.cardKey(merged)] = kind;
  ls.set('dict', dict);
  SB.saveCard && SB.signedIn() && SB.saveCard(merged, kind, old).catch(e => console.warn('카드 저장', e));
  const a0 = hist(); for (const h of a0) if (h.cardo ? CAT.cardSame(h.cardo, merged) : (h.card && card.tail && CAT.tailMatch((h.card.split('·')[1] || ''), card.tail))) h.kind = kind;
  ls.set('hist', a0);
  }
  card.kind = kind; delete card.kindAuto; item.json.confirmed = { ...(item.json.confirmed || {}), card_kind: kind };
  const queued = (await qAll()).some(q => q.id === item.id);
  await qPut(item);
  if (!queued && await SB.token()) { await qDel(item.id); SB.save({ ...item, blob: null }).catch(e => { qPut(item); console.warn('카드 종류 저장', e); }); }
  const a = hist(); const me = a.find(x => x.id === item.id); if (me) me.kind = kind;
  ls.set('hist', a); drawHist();
}
// 여러 장을 한꺼번에 올렸을 때: 개인/법인을 모르는 카드를 카드별로 묶어 한 번씩만 물어봄
const kindKnown = it => { const c = (it.json.result || {}).card || {}; return ['개인', '법인'].includes(c.kind) && !c.kindAuto; };
function drawBatchKinds(items) {
  const box = $('batchKinds'); if (!box) return;
  const groups = new Map();
  for (const it of items) {
    if (kindKnown(it)) continue;
    const c = (it.json.result || {}).card || {};
    const has = !!(c.tail || c.head);
    let key = has ? CAT.cardKey({ co: c.co || CAT.coKey(c.name), head: c.head || '', tail: c.tail || '' }) : 'none';
    if (has) for (const k of groups.keys()) if (k !== 'none' && CAT.cardSame(CAT.cardFromKey(k), CAT.cardFromKey(key))) { key = k; break; }
    if (!groups.has(key)) groups.set(key, { label: has ? (c.label || c.name || '카드') : '카드번호 못 읽은 영수증', items: [], sum: 0, cur: (it.json.result || {}).currency || 'KRW' });
    const g = groups.get(key); g.items.push(it); g.sum += +((it.json.result || {}).total) || 0;
  }
  box.hidden = !groups.size;
  if (!groups.size) return;
  box._groups = [...groups.values()];
  box.innerHTML = `<b>카드 정리</b> <small>이번에 올린 ${items.length}장 중 처음 보는 카드만 모았어요. 기본은 개인으로 들어갔고, 법인이면 바꿔 주세요. 한 번 고르면 같은 카드 영수증에 모두 적용돼요. 다 됐으면 완료를 눌러 주세요.</small>` +
    box._groups.map((g, i) => `<div class="bk"><span><b>${esc(g.label)}</b><br><small>${g.items.length}장 · ${moneyHtml(g.sum, g.cur)}</small></span>
      <span class="seg">${['개인', '법인'].map(k => `<button type="button" data-g="${i}" data-kind="${k}" class="${k === '개인' ? 'on' : ''}">${esc(I18N.kindName(k))}</button>`).join('')}</span></div>`).join('') +
    `<button type="button" id="bkDone" style="width:100%;margin-top:10px;padding:10px;border-radius:10px;background:var(--g);color:#fff;border:1px solid var(--g);font-weight:700">완료</button>`;
}
// 완료: 고르지 않은 카드는 기본값(개인)으로 확정하고 카드 정리 칸을 닫음
document.addEventListener('click', async e => {
  if (e.target.id !== 'bkDone') return;
  const box = $('batchKinds'); e.target.disabled = true; e.target.textContent = '저장하는 중…';
  for (const g of box._groups || []) if (!g.picked) for (const it of g.items) await applyKind(it, '개인');
  if (lastItem) { const j = lastItem.json; drawResult(j.result, j.checks, j.status, j.ocr_text, j.ms); }
  box.hidden = true; box.innerHTML = ''; box._groups = [];
});
document.addEventListener('click', async e => {
  const b = e.target.closest('#batchKinds button[data-g]'); if (!b) return;
  const box = $('batchKinds'), g = box._groups[+b.dataset.g]; if (!g) return;
  b.parentNode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  g.picked = b.dataset.kind;
  for (const it of g.items) await applyKind(it, b.dataset.kind);
  if (lastItem && g.items.includes(lastItem)) { const j = lastItem.json; drawResult(j.result, j.checks, j.status, j.ocr_text, j.ms); }
});
// 가게 이름 고치기 -> 폰 사전에 기억 + PC로 보낼 결과에 '사람이 확인한 값'으로 표시
$('result').addEventListener('change', async e => {
  if (e.target.id !== 'storeIn' || !lastItem) return;
  const nv = e.target.value.trim(), r = lastItem.json.result, old = r.store || '';
  if (!nv || nv === old) return;
  await confirmStore(nv);
  const j = lastItem.json; drawResult(j.result, j.checks, j.status, j.ocr_text, j.ms);
  $('fixNote').textContent = T('fixDone');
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
  const queued = (await qAll()).some(q => q.id === lastItem.id);
  await qPut(lastItem);
  if (!queued && await SB.token()) { await qDel(lastItem.id); SB.save({ ...lastItem, blob: null }).catch(e => { qPut(lastItem); console.warn('상호 확인 저장', e); }); }   // 이미 올라간 영수증이면 고친 상호만 다시 저장
  const a = hist(); const h = a.find(x => x.id === lastItem.id);
  if (h) { h.cat = nv; h.cats = { [nv]: +h.total || 0 }; ls.set('hist', a); drawHist(); }
  $('acct').textContent = (I18N.lang === 'ko' ? T('account', r.account) + ' · ' : '') + T('remembered');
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
    setSt(T('dictLoaded', Object.keys(dict.stores).length, Object.keys(dict.corrections).length));
  } catch (err) { setSt(T('dictFail', err.message)); }
  e.target.value = '';
});

async function runFiles(files, cap) {
  $('cam').disabled = $('lib').disabled = $('btnCam').disabled = true;
  const done = [];
  if ($('batchKinds')) $('batchKinds').hidden = true;
  try {
    // 여러 장: 일꾼 수(폰은 최대 2)만큼 동시에 읽고, 다 읽은 장부터 바로 저장·업로드
    // 한 장: 지금과 똑같이 진행 표시
    const n = files.length, lanes = n > 1 ? Math.min(OCRP.N, n) : 1, res = new Array(n);
    let next = 0, fin = 0;
    const tick = () => { batchTag = n > 1 ? `${fin}/${n} ${T('batchDone')} · ` : ''; };
    const bst = n > 1 ? (t, p) => { tick(); $('st').textContent = batchTag + t; $('pg').style.width = Math.round(100 * fin / n) + '%'; } : setSt;
    tick();
    await Promise.all(Array.from({ length: lanes }, async (_, k) => {
      const ocr = OCRP.lane(k);
      while (next < n) {
        const i = next++;
        try { res[i] = await processFile(files[i], cap ? { ...cap } : null, ocr, bst); } catch (e) { setSt(T('fail', e.message), 0); console.error(e); }
        fin++; if (n > 1) bst(T('batchReading'));
      }
    }));
    for (const x of res) if (x) done.push(x);
    if (n > 1) { batchTag = ''; setSt(T('batchAll', done.length, n), 1); }
    if (files.length > 1) drawBatchKinds(done);
  } finally { batchTag = ''; $('cam').disabled = $('lib').disabled = $('btnCam').disabled = false; $('cam').value = $('lib').value = ''; }
}
$('cam').addEventListener('change', e => e.target.files.length && runFiles([...e.target.files], { mode: 'basic' }));
$('lib').addEventListener('change', e => e.target.files.length && runFiles([...e.target.files], { mode: 'library' }));
// 자동 촬영 카메라 (못 열면 폰 기본 카메라)
$('btnCam').addEventListener('click', async () => {
  if ($('cam').disabled) return;
  if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) return $('cam').click();   // 누른 순간에 바로 열어야 아이폰에서 동작
  AutoCap.open((file, info) => runFiles([file], info), $('cam'));
});

// ===== 설정 창 =====
function alertMsg(m) { $('setup').showModal(); $('setupMsg').textContent = m; }
$('btnSetup').addEventListener('click', () => { $('shareUrl').value = ls.get('shareUrl', ''); $('setupMsg').textContent = ''; $('setup').showModal(); });
$('btnClose').addEventListener('click', () => $('setup').close());
$('btnLogin').addEventListener('click', () => { ls.set('shareUrl', $('shareUrl').value.trim()); login(); });
$('btnSave').addEventListener('click', async () => {
  ls.set('shareUrl', $('shareUrl').value.trim()); ls.set('target', null);
  $('setupMsg').textContent = T('checking');
  try { const t = await resolveShare(ls.get('shareUrl', '')); $('setupMsg').textContent = T('connected', t.name); await syncDict(); flush(); refreshWho(); }
  catch (e) { $('setupMsg').textContent = e.message; }
});
async function refreshWho() {
  if (await SB.token()) {
    try { const m = await SB.me(); $('who').textContent = '바로 저장 켜짐'; $('btnSb').textContent = (m.name || '나').slice(0, 2); } catch (e) { $('who').textContent = e.code === 'NEED_JOIN' ? '동의 필요' : '연결 확인 중'; $('btnSb').textContent = '☁'; if (e.code === 'NEED_JOIN' && !$('langDlg').open) openSb(); }
    return;
  }
  $('btnSb').textContent = '☁';
  const tok = await accessToken();
  if (!tok) { $('who').textContent = T('tagline'); return; }
  try { const me = await (await graph('/me')).json(); const t = ls.get('target', null); $('who').textContent = (me.userPrincipalName || me.displayName || '') + (t ? T('inboxOn') : T('inboxOff')); }
  catch (e) { $('who').textContent = T('needLogin'); }
}
window.addEventListener('online', flush);

// ===== 수퍼베이스 로그인 창 (첫 화면 겸용) =====
async function drawSb(msg) {
  const on = SB.signedIn();
  $('sbForm').hidden = on; $('sbProf').hidden = !on; $('sbJoin').hidden = true;
  $('sbTitle').textContent = on ? '바로 저장' : '씀씀이';
  $('sbSub').textContent = on ? '찍는 즉시 내 장부에 저장돼요' : '찍으면 바로 정리되는 가계부·경비 앱';
  $('sbClose').textContent = '닫기';
  $('sbMsg').textContent = msg || '';
  if (!on) return;
  const mail = SB.email();
  $('sbMail').textContent = mail; $('sbName').textContent = '확인 중…'; $('sbAv').textContent = '☁'; $('sbOn').hidden = true;
  try {
    const m = await SB.me();
    $('sbName').textContent = m.name; $('sbAv').textContent = (m.name || '?').slice(0, 1); $('sbOn').hidden = false;
    $('pTrain').checked = !!m.consent_train;
  } catch (e) {
    if (e.code === 'NEED_JOIN') {   // 첫 로그인: 동의 화면
      $('sbProf').hidden = true; $('sbJoin').hidden = false;
      $('sbTitle').textContent = '환영해요'; $('sbSub').textContent = '시작하기 전에 확인해 주세요';
      if (!$('jName').value) $('jName').value = (await SB.profileName()) || '';
      return;
    }
    $('sbName').textContent = mail || '로그인됨'; $('sbMsg').textContent = e.message;
  }
}
$('jSvc').addEventListener('change', () => { $('jGo').disabled = !$('jSvc').checked; });
$('jGo').addEventListener('click', async () => {
  if (!$('jSvc').checked) return;
  $('jGo').disabled = true; $('sbMsg').textContent = '준비 중…';
  try { await SB.join($('jName').value.trim(), $('jTrain').checked); await drawSb(); refreshWho(); flush(); dCache = {}; drawDash(); }
  catch (e) { $('sbMsg').textContent = e.message; $('jGo').disabled = false; }
});
$('pTrain').addEventListener('change', async e => {
  try { const m = await SB.me(); await SB.join(m.name, e.target.checked); $('sbMsg').textContent = e.target.checked ? '고마워요! 다음 영수증부터 사진이 학습에 쓰여요.' : '이제 사진은 올리지 않아요. 인식 결과만 저장돼요.'; }
  catch (err) { e.target.checked = !e.target.checked; $('sbMsg').textContent = err.message; }
});
function openSb(msg) { drawSb(msg); if (!$('sbDlg').open) $('sbDlg').showModal(); }
// 로그인 전에는 전체 화면 로그인(닫기 없음), 로그인 후에는 내 계정 창
function gate() {
  const off = !SB.signedIn();
  document.body.classList.toggle('locked', off);
  $('sbDlg').classList.toggle('gate', off);
  $('sbClose').hidden = true;
  if (off && !$('langDlg').open) openSb();
}
$('sbDlg').addEventListener('cancel', e => { if (!SB.signedIn()) e.preventDefault(); });
$('btnSb').addEventListener('click', () => openSb());
$('sbClose').addEventListener('click', () => $('sbDlg').close());
$('sbGo').addEventListener('click', () => $('sbDlg').close());
async function sbDo(fn) {
  const email = $('sbEmail').value.trim(), pw = $('sbPw').value;
  if (!email || pw.length < 8) { $('sbMsg').textContent = '이메일과 8자 이상 비밀번호를 넣어 주세요.'; return; }
  $('sbMsg').textContent = '확인 중…';
  try {
    const s = await fn(email, pw);
    $('sbPw').value = '';
    if (!s) { $('sbMsg').textContent = '확인 메일을 보냈어요. 메일의 링크를 누른 뒤 여기서 로그인해 주세요.'; return; }
    gate(); await drawSb(); refreshWho(); flush(); dCache = {}; drawDash();
  } catch (e) { $('sbMsg').textContent = e.message; }
}
$('sbKakao').addEventListener('click', () => SB.oauth('kakao'));
$('sbGoogle').addEventListener('click', () => SB.oauth('google'));
$('sbIn').addEventListener('click', () => sbDo(SB.signIn));
$('sbUp').addEventListener('click', () => sbDo(SB.signUp));
$('sbOut').addEventListener('click', () => { SB.signOut(); dCache = {}; dMe = null; drawSb(); refreshWho(); drawDash(); gate(); });

// ===== 언어·통화 =====
function drawLangDlg(sel) {
  $('langList').innerHTML = Object.entries(I18N.LANGS).map(([k, v]) => `<button type="button" data-l="${k}" class="${k === sel ? 'on' : ''}" lang="${k}">${esc(v)}</button>`).join('');
  const cur = $('curIn').value || I18N.cur;
  const dn = (() => { try { return new Intl.DisplayNames([I18N.lang], { type: 'currency' }); } catch (e) { return null; } })();
  const list = [...new Set([cur, ...I18N.CURRENCIES])];
  $('curIn').innerHTML = list.map(c => `<option value="${c}"${c === cur ? ' selected' : ''}>${c} · ${esc(dn ? dn.of(c) : c)}</option>`).join('');
}
let pickLang = I18N.lang;
function openLang(first) {
  pickLang = I18N.lang; $('curIn').value = '';
  drawLangDlg(pickLang); $('curIn').value = I18N.cur;
  $('btnLangOk').textContent = first ? I18N.t('start') : I18N.t('save');
  $('langDlg').showModal();
}
$('langList').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b) return;
  const wasGuess = $('curIn').value === I18N.guessCur(pickLang);
  pickLang = b.dataset.l;
  I18N.setPrefs(pickLang, $('curIn').value);   // 고르는 즉시 그 언어로 보여 줌
  if (wasGuess && !localStorage.getItem('curPicked')) $('curIn').value = I18N.guessCur(pickLang);
  drawLangDlg(pickLang);
});
$('curIn').addEventListener('change', () => { try { localStorage.setItem('curPicked', '1'); } catch (e) {} });
$('btnLangOk').addEventListener('click', async () => {
  I18N.setPrefs(pickLang, $('curIn').value);
  $('langDlg').close();
  await I18N.loadFx(); drawHist();
});
$('btnLang').addEventListener('click', () => openLang(false));
document.addEventListener('i18n', () => {
  $('langCur').textContent = I18N.lang.toUpperCase() + ' · ' + I18N.cur;
  drawHist(); showQueue(); refreshWho();
  if (lastItem) drawResult(lastItem.json.result, lastItem.json.checks, lastItem.json.status, lastItem.json.ocr_text, lastItem.json.ms);
});

(async () => {
  I18N.apply(); setSt(T('firstModel'));
  if (!I18N.isSet()) openLang(true);
  I18N.loadFx().then(drawHist);
  drawHist(); showQueue();
  await handleRedirect();
  let oauthErr = '';
  try { if (await SB.handleOAuth()) { gate(); openSb(); } } catch (e) { oauthErr = e.message; }
  // 언어를 고른 뒤(또는 이미 골랐으면 바로) 로그인 화면
  gate(); if (oauthErr) openSb(oauthErr);
  if ($('langDlg').open) $('langDlg').addEventListener('close', gate, { once: true });
  // 우리집이 정해 둔 카드 종류(개인/법인) 받아오기
  if (SB.signedIn()) SB.loadCards().then(k => { const d = ls.get('dict', { stores: {}, corrections: {} }); d.cardKinds = { ...(d.cardKinds || {}), ...k }; ls.set('dict', d); }).catch(() => {});
  await refreshWho();
  if (await SB.token()) flush();
  else if (await accessToken()) {
    if (!ls.get('target', null) && ls.get('shareUrl', '')) { try { await resolveShare(ls.get('shareUrl', '')); } catch (e) {} }
    syncDict(); flush();
  }
  OCRP.warm(m => setSt(ocrMsg(m)), I18N.model()).then(() => setSt(T('ready'), 0)).catch(e => setSt(T('modelFail', e.message)));
})();
}
