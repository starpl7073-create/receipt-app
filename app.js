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
function localReset() { for (const k of ['hist', 'dict', 'regions', 'shops']) localStorage.removeItem(k); try { indexedDB.deleteDatabase('receipt'); } catch (e) {} }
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
    if (useSb && !stop) await retirePending();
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
function addHist(h) { const a = hist().filter(x => x.id !== h.id); a.unshift(h); ls.set('hist', a.slice(0, 100)); drawHist(); }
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
const catOf = r => r.cat || (r.cats && Object.keys(r.cats)[0]) || CAT.storeCategory(r.store || '')[0] || '기타';
const dashPass = (r, who, kind) => (kind === '전체' || (r.kind || '미분류') === kind) && !(who === 'me' && dMe && r.owner && r.owner !== dMe.user_id);
function dashSum(rows, ym, upto, who = 'all', kind = '전체') {
  const out = { cat: {}, card: {}, cnt: {}, top: {}, tot: 0, n: 0 };
  for (const r of rows) {
    if (!r.date || r.date.slice(0, 7) !== ym || +r.date.slice(8, 10) > upto || !r.total || !dashPass(r, who, kind)) continue;
    const v = I18N.convert(r.total, r.cur || 'KRW'); if (v == null) continue;
    const c = catOf(r), k = r.card || '카드 모름';
    out.cat[c] = (out.cat[c] || 0) + v; out.card[k] = (out.card[k] || 0) + v; out.cnt[c] = (out.cnt[c] || 0) + 1;
    if (!out.top[c] || v > out.top[c].v) out.top[c] = { v, store: r.store || '' };
    out.tot += v; out.n++;
  }
  return out;
}
// 이번 달은 오늘까지, 지난달은 같은 날짜까지만 비교. 지나간 달은 한 달 전체끼리
function span(ym) {
  const isNow = ym === nowYm(), prev = shiftYm(ym, -1), day = isNow ? new Date().getDate() : lastDay(ym);
  return { isNow, prev, day, upPrev: isNow ? Math.min(day, lastDay(prev)) : lastDay(prev) };
}
const ml = ym => +ym.slice(5, 7) + '월';
const mny = v => esc(I18N.money(v, I18N.cur));
const svgI = p => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${p}</svg>`;
const ICONS = {
  '식비': '<path d="M7 4v7M4.5 4v4.5a2.5 2.5 0 0 0 5 0V4M7 11v9M16.5 20v-7M16.5 13c-2 0-2.5-2-2.5-4.500S15 4 16.500 4z"/>',
  '카페·간식': '<path d="M5 9h11v5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5zM16 10.500h1.500a2.300 2.300 0 0 1 0 4.600H16M8.500 3.500v2M12 3.500v2"/>',
  '장보기': '<path d="M3.500 5h2l2 10.500h9.500l2-7.500H6.500"/><circle cx="9" cy="19" r="1.300"/><circle cx="16" cy="19" r="1.300"/>',
  '생활용품': '<path d="M4 10h16l-1.500 9h-13zM8 10l2.500-5.500M16 10l-2.500-5.500M9.500 13v3M14.500 13v3"/>',
  '교통·차량': '<path d="M4.500 16v-4l2-5h11l2 5v4zM4.500 12h15M6.500 16v2.500M17.500 16v2.500"/>',
  '주거·통신': '<path d="M4 11.500 12 5l8 6.500M6 10v9h12v-9M10 19v-5h4v5"/>',
  '의료·건강': '<rect x="3.500" y="8.500" width="17" height="7" rx="3.500"/><path d="M12 8.500v7"/>',
  '쇼핑': '<path d="M5.500 8.500h13l1 11h-15zM9 8.500V7a3 3 0 0 1 6 0v1.500"/>',
  '문화·여가': '<path d="M4 7h16v3.500a1.500 1.500 0 0 0 0 3V17H4v-3.500a1.500 1.500 0 0 0 0-3zM14 7v10"/>',
  '교육·도서': '<path d="M12 7c-2-1.500-4.500-2-8-2v12.500c3.500 0 6 .5 8 2 2-1.500 4.500-2 8-2V5c-3.500 0-6 .5-8 2zM12 7v12.500"/>',
  '경조사·선물': '<path d="M4.500 9h15v3.500h-15zM6 12.500V19h12v-6.500M12 9v10M12 9c-4 0-5-4.500-2.500-4.500C11.500 4.500 12 9 12 9zM12 9c4 0 5-4.500 2.500-4.500C12.500 4.500 12 9 12 9z"/>',
  '우편·배송': '<rect x="3.500" y="6" width="17" height="12.500" rx="2"/><path d="m4 7.500 8 6 8-6"/>',
  '보험': '<path d="M12 3.500 5 6v5.500c0 4.300 2.900 7.500 7 9 4.100-1.500 7-4.700 7-9V6z"/><path d="m9 12 2.200 2.200L15.200 10"/>',
  '기타': '<circle cx="6" cy="12" r="1.200"/><circle cx="12" cy="12" r="1.200"/><circle cx="18" cy="12" r="1.200"/>',
  card: '<rect x="3.500" y="5.500" width="17" height="13" rx="2.500"/><path d="M3.500 10h17M7 15h3"/>',
};
const ico = k => `<div class="ci">${svgI(ICONS[k] || ICONS['기타'])}</div>`;
function moverHtml(up, A, B, s) {
  let best = null;
  for (const k of new Set([...Object.keys(A.cat), ...Object.keys(B.cat)])) {
    const d = ((A.cat[k] || 0) - (B.cat[k] || 0)) * (up ? 1 : -1);
    if (d >= 1 && (!best || d > best.d)) best = { k, d };
  }
  const head = `<div class="tg">${up ? '▲ 가장 많이 늘었어요' : '▼ 가장 많이 줄었어요'}</div>`;
  if (!best) return head + `<div class="non">${up ? '늘어난 곳이 없어요' : '줄어든 곳이 없어요'}</div>`;
  const { k, d } = best, a = A.cnt[k] || 0, b = B.cnt[k] || 0;
  const why = up ? (A.top[k] && A.top[k].store) || `${b}번에서 ${a}번으로` : !a ? (s.isNow ? '이번 달엔 아직 없어요' : `${ml(dMonth)}엔 없어요`) : a !== b ? `${b}번에서 ${a}번으로` : `횟수는 ${a}번 그대로`;
  return head + `<div class="it">${ico(k)}<div>${esc(I18N.catName(k))}<small>${esc(why)}</small></div></div><div class="am">${up ? '+' : '−'}${mny(d)}</div>`;
}
async function drawDash() {
  const ym = dMonth, s = span(ym), { isNow, prev, day, upPrev } = s;
  $('dMon').textContent = isNow ? `${ml(ym)} 1일 ~ ${day}일` : I18N.monthLabel(ym);
  $('dLab').textContent = isNow ? '이번 달 총 지출' : `${ml(ym)} 총 지출`;
  $('dNext').disabled = isNow;
  $('dLegA').textContent = isNow ? '이번 달' : ml(ym); $('dLegB').textContent = isNow ? '지난달' : ml(prev);
  const { rows, err, local } = await dashRows(ym);
  if (ym !== dMonth) return;   // 그사이 다른 달로 넘겼으면 버림
  const A = dashSum(rows, ym, day), B = dashSum(rows, prev, upPrev), F = dashSum(rows, prev, 31);
  const txt = I18N.money(A.tot, I18N.cur);
  $('dTotal').innerHTML = esc(txt).replace(/원$/, '<small>원</small>'); $('dTotal').classList.toggle('long', txt.length > 9);
  const d = A.tot - B.tot, than = isNow ? '지난달 이맘때보다' : ml(prev) + '보다', sv = $('dSave');
  if (!A.tot && !B.tot) { sv.className = 'pl'; sv.textContent = '영수증을 찍으면 여기에 정리돼요'; }
  else if (!B.tot) { sv.className = 'pl'; sv.textContent = `${isNow ? '지난달 이맘때' : ml(prev)} 기록이 없어 비교할 수 없어요`; }
  else if (Math.abs(d) < 1) { sv.className = 'pl good'; sv.textContent = `${isNow ? '지난달 이맘때와' : ml(prev) + '과'} 똑같이 썼어요`; }
  else { sv.className = 'pl ' + (d < 0 ? 'good' : 'bad'); sv.textContent = `${than} ${I18N.money(Math.abs(d), I18N.cur)} ${d < 0 ? '덜' : '더'} 썼어요`; }
  const max = Math.max(1, A.tot, F.tot);
  $('dBarA').style.width = 100 * A.tot / max + '%'; $('dBarB').style.width = 100 * F.tot / max + '%';
  $('dValA').textContent = txt; $('dValB').textContent = I18N.money(F.tot, I18N.cur);
  $('dSame').hidden = !isNow; $('dSameL').textContent = `지난달 1일 ~ ${upPrev}일까지는`; $('dSameV').textContent = I18N.money(B.tot, I18N.cur);
  $('dTwo').hidden = !B.tot;
  $('dUp').innerHTML = moverHtml(true, A, B, s); $('dDown').innerHTML = moverHtml(false, A, B, s);
  const note = err ? '불러오기 실패: ' + err : local ? '로그인 전이라 이 폰에서 찍은 영수증만 보여요.' : '';
  $('dNote').hidden = !note; $('dNote').textContent = note;
}
$('dPrev').addEventListener('click', () => { dMonth = shiftYm(dMonth, -1); drawDash(); });
$('dNext').addEventListener('click', () => { if (dMonth < nowYm()) { dMonth = shiftYm(dMonth, 1); drawDash(); } });
function histRow(h) {
  return `<div class="row"><span class="s">${esc(h.store || T('noStore'))}</span><span class="t">${moneyHtml(h.total, h.cur)}</span>
    <span class="m">${esc(h.date || T('noDate'))} · ${esc(h.cat ? I18N.catName(h.cat) : T('noCat'))}${h.card ? ' · ' + esc(h.card) : ''} · ${esc(upLabel(h.up))}${h.err ? ' · ' + esc(h.err) : ''}</span>
    <button type="button" class="send" data-id="${esc(h.id)}">${SB.signedIn() ? '다시 저장' : ready[h.id] ? T('sendNow') : T('send')}</button></div>`;
}
// 홈에는 아직 저장 안 된 것만. 찍은 영수증 전체는 '보관함'에서
function drawHist() {
  drawStats();
  const w = hist().filter(h => isWaiting(h.up));
  $('histSec').hidden = !w.length;
  $('hist').innerHTML = w.map(histRow).join('');
}

// ===== 보관함: 달마다 영수증 내역 / 카테고리별 / 카드별 (지난달과 비교) =====
let bxMonth = nowYm(), bxTab = 'list', bxSeq = 0;
// 날짜를 못 읽었거나 오늘보다 뒤로 읽힌 영수증. 합계에는 안 넣고 이번 달 맨 아래에 따로 보여 줌
async function oddRows(today) {
  let far = [];
  if (SB.signedIn()) { try { far = (await SB.list(today, '9999-12-31')).filter(r => r.date > today).map(r => ({ id: r.client_id, date: r.date, total: r.total, cur: r.currency, cat: r.category, store: r.store, card: r.card_company ? r.card_company + (r.card_last4 ? ' ' + r.card_last4 : '') : '', kind: r.card_kind, owner: r.owner_id })); } catch (e) {} }
  const have = new Set(far.map(r => r.id));
  return far.concat(hist().filter(h => !have.has(h.id) && (!h.date || h.date > today)));
}
const boxRow = r => `<div class="rw" data-id="${esc(r.id)}">${ico(catOf(r))}<div>${esc(r.store || T('noStore'))}<small>${esc(I18N.catName(catOf(r)))}${r.card ? ' · ' + esc(r.card) : ''}${r.kind && r.kind !== '미분류' ? ' · ' + esc(I18N.kindName(r.kind)) : ''}</small></div><b>${moneyHtml(r.total, r.cur)}</b></div>`;
function diffHtml(d, same) { return Math.abs(d) < 1 ? ['same', same] : d > 0 ? ['up', '▲ ' + mny(d)] : ['dw', '▼ ' + mny(-d)]; }
function boxCompare(a, b, A, B, s, isCard) {
  const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort((x, y) => (a[y] || 0) - (a[x] || 0) || (b[y] || 0) - (b[x] || 0));
  if (!keys.length) return '<p class="empty">이 달과 지난달에 찍은 영수증이 없어요.</p>';
  const max = Math.max(1, ...keys.map(k => Math.max(a[k] || 0, b[k] || 0)));
  const la = s.isNow ? `이번 달 1~${s.day}일` : ml(bxMonth), lb = s.isNow ? `지난달 1~${s.upPrev}일` : ml(s.prev);
  const [tc, tt] = diffHtml(A.tot - B.tot, '같아요');
  const bar = (v, p) => `<div class="bx${p}"><i style="width:${v ? Math.max(1.5, 100 * v / max) : 0}%"></i></div><u class="${p.trim()}">${v ? mny(v) : '없음'}</u>`;
  return `<div class="cd sm"><div><small>${la}</small><b>${mny(A.tot)}</b></div><div><small>${lb}</small><b class="p">${mny(B.tot)}</b></div><div class="dl ${tc}">${tt}</div></div>
    <div class="lg"><span><i></i>${s.isNow ? '이번 달' : ml(bxMonth)}</span><span><i class="p"></i>${s.isNow ? '지난달 같은 기간' : ml(s.prev)}</span></div>
    <div class="cd gp">${keys.map(k => { const x = a[k] || 0, y = b[k] || 0, [c, t] = diffHtml(x - y, s.isNow ? '지난달과 같아요' : ml(s.prev) + '과 같아요');
      return `<div class="cr">${ico(isCard ? 'card' : k)}<div><div class="t1"><span>${esc(isCard ? k : I18N.catName(k))}</span><em class="${c}">${t}</em></div>${bar(x, '')}${bar(y, ' p')}</div></div>`; }).join('')}</div>`;
}
async function drawBox() {
  const ym = bxMonth, s = span(ym), seq = ++bxSeq, me = SB.signedIn();
  $('bxMon').textContent = I18N.monthLabel(ym); $('bxNext').disabled = s.isNow;
  document.querySelectorAll('#bxTabs button').forEach(b => { b.classList.toggle('on', b.dataset.t === bxTab); b.setAttribute('aria-pressed', b.dataset.t === bxTab); });
  document.querySelectorAll('#dWho button').forEach(b => b.classList.toggle('on', b.dataset.w === dWho));
  document.querySelectorAll('#dKind button').forEach(b => b.classList.toggle('on', b.dataset.k === dKind));
  $('dWho').style.visibility = me ? 'visible' : 'hidden';
  const today = `${nowYm()}-${String(new Date().getDate()).padStart(2, '0')}`;
  const [{ rows, err }, odd] = await Promise.all([dashRows(ym), s.isNow && bxTab === 'list' ? oddRows(today) : []]);
  if (seq !== bxSeq) return;
  const who = me ? dWho : 'all';
  const A = dashSum(rows, ym, s.day, who, dKind), B = dashSum(rows, s.prev, s.upPrev, who, dKind);
  $('bxSum').textContent = `총 ${I18N.money(A.tot, I18N.cur)} · ${A.n}장`;
  if (err) { $('bxBody').innerHTML = `<p class="empty">불러오기 실패: ${esc(err)}</p>`; return; }
  if (bxTab !== 'list') { $('bxBody').innerHTML = bxTab === 'cat' ? boxCompare(A.cat, B.cat, A, B, s) : boxCompare(A.card, B.card, A, B, s, true); return; }
  const a = rows.filter(r => r.total && r.date && r.date.slice(0, 7) === ym && +r.date.slice(8, 10) <= s.day && dashPass(r, who, dKind)).sort((x, y) => y.date.localeCompare(x.date));
  const days = new Map(); for (const r of a) { if (!days.has(r.date)) days.set(r.date, []); days.get(r.date).push(r); }
  const fmt = new Intl.DateTimeFormat(document.documentElement.lang || 'ko', { day: 'numeric', weekday: 'long' });
  let html = [...days].map(([d, l]) => `<div class="dy"><span>${esc(fmt.format(new Date(d + 'T12:00')))}</span><span>${mny(l.reduce((t, r) => t + (I18N.convert(r.total, r.cur || 'KRW') || 0), 0))}</span></div><div class="cd gp">${l.map(boxRow).join('')}</div>`).join('');
  const o = odd.filter(r => r.total && dashPass(r, who, dKind));
  bxRows = a.concat(o);
  if (o.length) html += `<div class="dy"><span>날짜를 확인해 주세요 (합계에서 뺌)</span></div><div class="cd gp">${o.map(boxRow).join('')}</div>`;
  $('bxBody').innerHTML = html || '<p class="empty">이 달에 찍은 영수증이 없어요.</p>';
}
$('btnBox').addEventListener('click', () => { bxMonth = dMonth; bxTab = 'list'; $('bxBody').innerHTML = '<p class="empty">불러오는 중…</p>'; $('boxDlg').showModal(); $('boxDlg').scrollTop = 0; drawBox(); });
$('bxPrev').addEventListener('click', () => { bxMonth = shiftYm(bxMonth, -1); drawBox(); });
$('bxNext').addEventListener('click', () => { if (bxMonth < nowYm()) { bxMonth = shiftYm(bxMonth, 1); drawBox(); } });
$('bxTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { bxTab = b.dataset.t; drawBox(); } });
$('dWho').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { dWho = b.dataset.w; drawBox(); } });
$('dKind').addEventListener('click', e => { const b = e.target.closest('button'); if (b) { dKind = b.dataset.k; drawBox(); } });
$('bxClose').addEventListener('click', () => $('boxDlg').close());
let bxRows = [];   // 지금 보관함에 보이는 줄 (다시 찍기 대상 찾기용)
$('bxBody').addEventListener('click', e => {
  const btn = e.target.closest('button[data-rt]');
  if (btn) { const r = bxRows.find(x => x.id === btn.dataset.rt); if (r) startRetake({ id: r.id, store: r.store, total: r.total, cur: r.cur, date: r.date }); return; }
  const row = e.target.closest('.rw[data-id]'); if (!row) return;
  const open = row.nextElementSibling && row.nextElementSibling.classList.contains('rwAct');
  $('bxBody').querySelectorAll('.rwAct').forEach(x => x.remove());
  if (open) return;
  const r = bxRows.find(x => x.id === row.dataset.id); if (!r) return;
  const mine = !SB.signedIn() || !r.owner || !dMe || r.owner === dMe.user_id;
  row.insertAdjacentHTML('afterend', mine ? `<div class="rwAct"><span>흐리거나 잘렸으면</span><button type="button" data-rt="${esc(r.id)}">다시 찍기</button></div>`
    : '<div class="rwAct"><span>찍은 사람만 다시 찍을 수 있어요</span></div>');
});

// 읽는 중 표시는 아래 버튼 위에, 방금 찍은 영수증은 맨 위에. 할 일이 없으면 둘 다 숨김
let stTimer = null;
function syncDock() {
  clearTimeout(stTimer); const t = $('st').textContent;
  $('dockSt').classList.toggle('idle', !t || t === T('ready'));
  if ($('pg').style.width === '100%' && !$('cam').disabled) stTimer = setTimeout(() => $('dockSt').classList.add('idle'), 6000);
}
function syncWork() { $('work').hidden = !$('result').firstChild && $('batchKinds').hidden && $('blankBox').hidden && $('retakeBar').hidden; $('wkClose').hidden = !$('batchKinds').hidden; }
new MutationObserver(syncDock).observe($('st'), { childList: true, characterData: true, subtree: true });
new MutationObserver(syncDock).observe($('cam'), { attributes: true, attributeFilter: ['disabled'] });
new MutationObserver(syncWork).observe($('result'), { childList: true });
new MutationObserver(syncWork).observe($('batchKinds'), { attributes: true, attributeFilter: ['hidden'] });
$('wkClose').addEventListener('click', () => { $('result').innerHTML = ''; blanks = []; drawBlanks(); scrollTo(0, 0); });
syncDock(); syncWork();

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
// 가게·날짜·금액을 모두 못 찾고 글자도 이보다 적으면 못 쓰는 사진. 지금까지 183장: 못 쓰는 3장은 22자 이하, 나머지는 모두 110자 이상
const MIN_CH = 40;
const isBlank = (r, txt) => !r.store && r.total == null && !r.date && txt.replace(/\s/g, '').length < MIN_CH;
let blanks = [];
function drawBlanks() {
  const box = $('blankBox'); for (const i of box.querySelectorAll('img')) URL.revokeObjectURL(i.src);
  box.innerHTML = blanks.length ? `<b>${blanks.length > 1 ? blanks.length + '장은 ' : ''}글자를 거의 못 읽어서 저장하지 않았어요</b><small>영수증 전체가 화면에 들어오게 하고, 잠깐 멈춰서 다시 찍어 주세요.</small>` +
    blanks.map((x, i) => `<div class="bl"><img src="${URL.createObjectURL(x.blob)}" alt="못 읽은 사진"><button type="button" data-b="${i}">그래도 저장</button></div>`).join('') + '<button type="button" id="blRetry">다시 찍기</button>' : '';
  box.hidden = !blanks.length; syncWork();
}
$('blankBox').addEventListener('click', async e => {
  if (e.target.id === 'blRetry') return $('btnCam').click();
  const b = e.target.closest('button[data-b]'); if (!b) return;
  const x = blanks.splice(+b.dataset.b, 1)[0]; drawBlanks(); if (retakeFor) await replaceWith(retakeFor, x); else await keepItem(x);
});
// ===== 다시 찍기: 흐리거나 잘린 영수증을 새 사진으로 바꿈 =====
// 새 사진은 새 기록으로 저장(retake_of = 옛 id)하고, 옛 기록에는 replaced_by 표시만 남김.
// 옛 기록은 합계·목록에서 빠지지만 지우지 않음 → 옛 사진·결과는 PC로 가서 학습 자료로 씀.
let retakeFor = null;   // { id, store, total, cur, date }
function drawRetake() {
  const t = retakeFor, box = $('retakeBar');
  box.hidden = !t;
  box.innerHTML = t ? `<span><b>다시 찍는 중</b><small>${esc(t.store || T('noStore'))} · ${t.total != null ? esc(I18N.money(t.total, t.cur || 'KRW')) : ''}${t.date ? ' · ' + esc(t.date) : ''}<br>새 사진이 이 기록을 대신해요.</small></span><button type="button" id="rtCancel">취소</button>` : '';
  syncWork();
}
function startRetake(t) {
  if ($('cam').disabled) return;
  retakeFor = t; drawRetake();
  if ($('boxDlg').open) $('boxDlg').close();
  scrollTo(0, 0);
  $('btnCam').click();
}
$('retakeBar').addEventListener('click', e => { if (e.target.id === 'rtCancel') { retakeFor = null; drawRetake(); } });
async function retirePending() {
  const a = ls.get('retire', []); if (!a.length) return;
  const left = [];
  for (const x of a) {
    try { if (!(await SB.retire(x.old, x.new)) && Date.now() - x.at < 7 * 864e5) left.push(x); }   // 옛 기록이 아직 안 올라갔으면 다음에 다시 (일주일까지)
    catch (e) { left.push(x); }
  }
  ls.set('retire', left);
  dCache = {}; drawStats();
}
async function replaceWith(t, x) {
  const r = x.json.result;
  r.retake_of = t.id; x.json.retake_of = t.id;
  r.retake_prev = { store: t.store || '', total: t.total ?? null, date: t.date || '' };
  // 옛 기록이 아직 폰 대기열에 있으면 거기에 표시 (올라갈 때 같이 감)
  const q = (await qAll()).find(y => y.id === t.id);
  if (q) { q.json.result.replaced_by = x.id; q.json.replaced_by = x.id; await qPut(q); }
  if (SB.signedIn()) { const a = ls.get('retire', []);   // 대기열에 있던 옛 기록이 마침 올라가는 중일 수도 있어서 서버에도 따로 표시
    a.push({ old: t.id, new: x.id, at: Date.now() }); ls.set('retire', a); }
  ls.set('hist', hist().filter(h => h.id !== t.id));
  if (lastItem && lastItem.id === t.id) lastItem = null;
  retakeFor = null; drawRetake();
  const it = await keepItem(x);   // 저장 → flush 끝에 옛 기록 표시
  setSt('다시 찍은 사진으로 바꿨어요', 1);
  return it;
}
async function keepItem(item) {
  const { id, blob, json } = item, r = json.result;
  if (!photoUp[id]) startPhoto(id, blob);
  await qPut(item);
  lastItem = item;
  addHist({ id, store: r.store, date: r.date || json.created.slice(0, 10), total: r.total, cur: r.currency, status: json.status, up: 'waiting', cat: r.category, cats: r.catTotals, card: r.card.label, cardo: { co: r.card.co, head: r.card.head, tail: r.card.tail }, kind: r.card.kind });
  drawResult(r, json.checks, json.status, json.ocr_text, json.ms);
  flush();
  return item;
}
// ===== 길어서 나눠 찍은 영수증 합치기 (merge.js): 겹친 줄은 한 번만, 그 아래 줄부터 이어 붙여 한 장으로 다시 읽음
function reparse(texts, base) {
  const dict = ls.get('dict', { stores: {}, corrections: {} });
  let r;
  if (base.foreign || FP.isForeign(texts)) { r = FP.parse(texts); r.store_src = r.store ? '해외' : ''; }
  else {
    r = RP.parse(texts.join('\n')); r.currency = 'KRW';
    let f = null; try { f = LM.fields(texts, RP.parseDate); RP.useContext(r, f, texts); } catch (e) { console.warn('문맥 모델', e); }
    try { RP.decideTotal(r, texts, f); } catch (e) { console.warn('합계 종합', e); }
  }
  if (base.store) { r.store = base.store; r.store_src = base.store_src; }   // 상호·지점은 윗부분 사진에서
  if (!r.date && base.date) { r.date = base.date; r.time = r.time || base.time; }
  if (base.industry_cat) r.industry_cat = base.industry_cat;
  if (!r.bizNo && base.bizNo) { r.bizNo = base.bizNo; r.bizOk = base.bizOk; }
  r.store = RP.applyCorrections(r.store, dict.corrections);
  CAT.classify(r, dict.cats || {}, shopMem(shopRows));
  r.card = CAT.parseCard(texts); r.card.kind = CAT.cardKind(r.card, dict.cardKinds || {}); defKind(r.card);
  return r;
}
function mergeTwo(a, b) {
  if (typeof Merge === 'undefined') return null;
  const ta = (a.json.ocr_text || '').split('\n').filter(t => t.trim()), tb = (b.json.ocr_text || '').split('\n').filter(t => t.trim());
  const texts = Merge.join(ta, tb);
  if (!texts) return null;
  const r = reparse(texts, a.json.result), checks = r.foreign ? FP.validate(r) : RP.validate(r);
  if (r.store && !storeConfirmed(r, ls.get('dict', { stores: {}, corrections: {} }))) r.store_new = true;
  const status = checks.some(c => c[0] === 'bad') ? '검증필요' : '통과';
  const parts = (a.json.parts || [a.id]).concat(b.id);
  return { id: a.id, blob: a.blob, json: { ...a.json, result: r, checks, status, ocr_text: texts.join('\n'), parts } };
}
function mergeParts(items) {   // 고른 순서대로 이웃한 두 장씩 보고, 이어지면 합침 (세 장 이상도)
  const out = [];
  for (const it of items) { const m = out.length ? mergeTwo(out[out.length - 1], it) : null; if (m) out[out.length - 1] = m; else out.push(it); }
  return out;
}
// 우리집에서 확인된 가게 목록 (30분마다 새로 받음). 인터넷이 안 되면 같은 계정으로 지난번에 받은 것을 씀
let shopJob = null, shopAt = 0, shopWho = null, shopRows = [];
function loadShops() {
  if (!SB.signedIn() || !SB.knownShops) { shopJob = null; shopRows = []; return Promise.resolve([]); }
  if (!shopJob || shopWho !== SB.email() || Date.now() - shopAt > 30 * 60e3) {
    shopAt = Date.now(); shopWho = SB.email();
    shopJob = SB.knownShops().then(rows => { ls.set('shops', { who: SB.email(), rows }); return rows; }).catch(() => {
      shopAt = 0; const s = ls.get('shops', null); return s && s.who && s.who === SB.email() ? s.rows : []; });
  }
  return shopJob.then(rows => (shopRows = rows));
}
const shopMem = rows => CAT.shopMemory(rows.map(x => ({ ...x, biz: RP.bizValid(x.biz.replace(/\D/g, '')) ? x.biz : '' })));
async function processFile(file, cap, ocr = OCR, st = setSt, defer = false) {
  const t0 = performance.now();
  st(T('engine'), 0.02);
  let model = I18N.model();
  await ocr.init(m => st(ocrMsg(m), 0.05), model);
  const bmp = await loadBitmap(file);
  // 저장·전송용 사진을 먼저 만들어 바로 올리기 시작 (글자 읽는 동안 올라감)
  const now = new Date(), p2 = n => String(n).padStart(2, '0');
  const id = `receipt_${now.getFullYear()}${p2(now.getMonth() + 1)}${p2(now.getDate())}_${p2(now.getHours())}${p2(now.getMinutes())}${p2(now.getSeconds())}_${Math.random().toString(36).slice(2, 6)}`;
  const blob = await scaled(bmp, UP_SIDE).convertToBlob({ type: 'image/jpeg', quality: UP_Q });
  // 읽기 전에 사진 보정 (기울기·그림자). 저장하는 사진은 원본 그대로
  // 비스듬히 찍힌 종이는 먼저 네 모서리로 반듯하게 펴고 (수동 찍기·사진첩), 그다음 기울기·그림자 보정
  let base = scaled(bmp, 2000), flat = 'off';
    try {
      const paper = AutoCap.analyze(base).paper, r = PhotoFix.flatten(base, paper), z = r.why === 'warp' ? null : AutoCap.zoomBox(base, paper); flat = r.why;
      if (z) {   // 작게 찍힌 영수증: 원본 크기에서 그 자리만 잘라 크게 읽음
        const x = Math.round(z[0] * bmp.width), y = Math.round(z[1] * bmp.height), w = Math.round((z[2] - z[0]) * bmp.width), h = Math.round((z[3] - z[1]) * bmp.height), cut = new OffscreenCanvas(w, h);
        cut.getContext('2d').drawImage(bmp, x, y, w, h, 0, 0, w, h); base = scaled(cut, 2000); flat = 'zoom';
      } else base = r.canvas;
    } catch (e) { console.warn('원근 펴기', e); }
  if (cap) cap.flatten = flat;
  let canvas = PhotoFix.fix(base).canvas;
  // 사진첩·자동·수동·기본 카메라 모두: 흐림·잘림 검사 (경고만, 인식·통과 판정은 그대로)
  let photoA = null;
  if (cap) { try { photoA = AutoCap.analyze(bmp); cap.sharp = +photoA.sharp.toFixed(3); } catch (e) { console.warn('사진 검사', e); } }
  st(T('finding'), 0.1);
  let boxes = await ocr.read(canvas, (i, n) => st(T('reading', i, n), 0.1 + 0.5 * i / n), model);
  // 글자가 어느 정도 보이면 바로 사진을 올리기 시작. 거의 안 보이면 저장이 정해진 뒤에 올림 (못 쓰는 사진을 서버에 남기지 않게)
  if (boxes.reduce((t, b) => t + b.text.replace(/\s/g, '').length, 0) >= MIN_CH) startPhoto(id, blob);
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
    CAT.classify(r, dict.cats || {}, shopMem(await loadShops()));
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
    try {   // 우리집에서 확인된 상호와 한두 글자만 비슷하게 다르면 맞춤 (울산간절꽃DT점 → 울산간절곶DT점). 목록은 앱을 열 때 한 번 받음
      RP.snapKnown(r, [...new Set((await loadShops()).map(x => x.store))].concat(Object.keys(dict.known || {})));
    } catch (e) { console.warn('확인된 상호', e); }
    r.store = RP.applyCorrections(r.store, dict.corrections);
    CAT.classify(r, dict.cats || {}, shopMem(await loadShops()));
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
  if (isBlank(r, ocrText)) { blanks.push({ id, blob, json }); drawBlanks(); st('다시 찍어 주세요', 1); return null; }
  if (defer) { st(T('done', (json.ms / 1000).toFixed(1)), 1); return { id, blob, json }; }   // 여러 장: 다 읽은 뒤 이어 찍은 사진을 합치고 저장
  // 한 장씩 찍을 때: 바로 전 사진(5분 안)의 아랫부분이면 그 영수증에 이어 붙임
  if (lastItem && Date.now() - Date.parse(lastItem.json.created) < 5 * 60e3) {
    const m = mergeTwo(lastItem, { id, blob, json });
    if (m) { await keepItem(m); st('앞 사진에 이어 붙였어요 (나눠 찍은 영수증)', 1); return m; }
  }
  await keepItem({ id, blob, json });
  st(T('done', (json.ms / 1000).toFixed(1)), 1);
  return lastItem && lastItem.id === id ? lastItem : { id, blob, json };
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
    <button type="button" class="retakebtn" id="btnRetake">흐리거나 잘렸으면 다시 찍기</button>
    ${SB.signedIn() ? '' : `<button type="button" class="sharebtn" id="btnShare">${esc(T('send'))}</button>`}
    <div class="up" id="upNote">${SB.signedIn() ? '저장하는 중…' : ls.get('tok', null) ? esc(T('upAuto')) : esc(T('upShare'))}</div>
    <details class="raw"><summary>${esc(T('raw'))}</summary><pre>${esc(ocrText)}</pre></details>
  </div>`;
}

$('result').addEventListener('click', async e => {
  if (e.target.id === 'btnShare' && lastItem) return shareItem(lastItem);
  if (e.target.id === 'btnRetake' && lastItem) { const r = lastItem.json.result || {}; return startRetake({ id: lastItem.id, store: r.store, total: r.total, cur: r.currency, date: r.date }); }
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
  $('result').innerHTML = ''; blanks = []; drawBlanks(); scrollTo(0, 0);
  $('cam').disabled = $('lib').disabled = $('btnCam').disabled = true;
  const done = [];
  if ($('batchKinds')) $('batchKinds').hidden = true;
  try {
    // 여러 장: 일꾼 수(폰은 최대 2)만큼 동시에 읽고, 다 읽은 장부터 바로 저장·업로드
    // 한 장: 지금과 똑같이 진행 표시
    const n = files.length, lanes = n > 1 ? Math.min(OCRP.N, n) : 1, res = new Array(n);
    const rt = n === 1 ? retakeFor : null;   // 다시 찍기는 한 장일 때만 (여러 장을 고르면 평소처럼 새로 저장)
    if (n > 1 && retakeFor) { retakeFor = null; drawRetake(); }
    let joined = 0;
    let next = 0, fin = 0;
    const tick = () => { batchTag = n > 1 ? `${fin}/${n} ${T('batchDone')} · ` : ''; };
    const bst = n > 1 ? (t, p) => { tick(); $('st').textContent = batchTag + t; $('pg').style.width = Math.round(100 * fin / n) + '%'; } : setSt;
    tick();
    await Promise.all(Array.from({ length: lanes }, async (_, k) => {
      const ocr = OCRP.lane(k);
      while (next < n) {
        const i = next++;
        try { res[i] = await processFile(files[i], cap ? { ...cap } : null, ocr, bst, n > 1 || !!rt); } catch (e) { setSt(T('fail', e.message), 0); console.error(e); }
        fin++; if (n > 1) bst(T('batchReading'));
      }
    }));
    if (n > 1) { const all = mergeParts(res.filter(Boolean)); for (const x of all) done.push(await keepItem(x)); joined = res.filter(Boolean).length - all.length; }
    else if (rt) { if (res[0]) done.push(await replaceWith(rt, res[0])); }
    else for (const x of res) if (x) done.push(x);
    if (n > 1) { batchTag = ''; setSt(T('batchAll', done.length, n) + (joined ? ` · 나눠 찍은 영수증 ${joined}장은 앞 사진에 이어 붙였어요` : '') + (cap && cap.long > 1 && done.length > 1 ? ' · 긴 영수증이 다 이어지지 않아 나뉘어 저장됐어요. 겹치게 다시 찍어 주세요' : ''), 1); }
    if (files.length > 1) drawBatchKinds(done);
  } finally { batchTag = ''; $('cam').disabled = $('lib').disabled = $('btnCam').disabled = false; $('cam').value = $('lib').value = ''; }
}
$('cam').addEventListener('change', e => e.target.files.length && runFiles([...e.target.files], { mode: 'basic' }));
$('lib').addEventListener('change', e => e.target.files.length && runFiles([...e.target.files], { mode: 'library' }));
// 자동 촬영 카메라 (못 열면 폰 기본 카메라)
$('btnCam').addEventListener('click', async () => {
  if ($('cam').disabled) return;
  if (!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) return $('cam').click();   // 누른 순간에 바로 열어야 아이폰에서 동작
  AutoCap.open((file, info) => runFiles([].concat(file), info), $('cam'));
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
const SB_TXT = { start: ['영수증만 찍으세요\n정리는 씀씀이가 할게요', ''], mail: ['이메일로\n시작하기', '처음이면 아래에서 새로 가입해 주세요.'], prof: ['바로 저장', '찍는 즉시 내 장부에 저장돼요'], join: ['환영해요', '시작하기 전에 확인해 주세요'] };
function sbView(v) { $('sbDlg').dataset.view = v; $('sbTitle').textContent = SB_TXT[v][0]; $('sbSub').textContent = SB_TXT[v][1]; $('sbDlg').scrollTop = 0; }
function showPw(on) { $('sbPw').type = on ? 'text' : 'password'; $('sbEye').classList.toggle('on', on); $('sbEye').setAttribute('aria-pressed', on); }
$('sbMailBtn').addEventListener('click', () => { $('sbMsg').textContent = ''; sbView('mail'); $('sbEmail').focus(); });
$('sbBack').addEventListener('click', () => { $('sbMsg').textContent = ''; showPw(false); sbView('start'); });
$('sbEye').addEventListener('click', () => showPw($('sbPw').type === 'password'));
async function drawSb(msg) {
  const on = SB.signedIn();
  $('sbForm').hidden = on; $('sbProf').hidden = !on; $('sbJoin').hidden = true;
  sbView(on ? 'prof' : 'start');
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
      sbView('join');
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
    $('sbPw').value = ''; showPw(false);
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
  if (lastItem && $('result').firstChild) drawResult(lastItem.json.result, lastItem.json.checks, lastItem.json.status, lastItem.json.ocr_text, lastItem.json.ms);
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
