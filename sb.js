// 수퍼베이스 저장 (찍자마자 바로). 로그인: 이메일 + 비밀번호 (사람이 직접 입력).
// 공개 키(publishable)는 원래 앱에 넣는 키. 데이터는 RLS로 로그인한 가구만 보고, 본인 것만 고침.
const SB = (() => {
const URL_ = 'https://iiiegkaaphjtqbcampug.supabase.co';
const KEY = 'sb_publishable_uGTrO-pThs04MJX6P4v0_Q_CsbHPjBT';
const PHOTO = 'temp';   // 'temp' = 사진을 잠깐 올리고 PC가 받은 뒤 지움 / 'none' = 사진은 안 올림
const get = k => { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } };
const set = (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

async function auth(path, body) {
  const res = await fetch(`${URL_}/auth/v1/${path}`, { method: 'POST', headers: { apikey: KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.msg || j.error_description || j.message || ('로그인 오류 ' + res.status));
  return j;
}
function keep(j) {
  if (!j.access_token) return null;
  const s = { access: j.access_token, refresh: j.refresh_token, exp: Date.now() + (j.expires_in - 60) * 1000, email: j.user && j.user.email };
  set('sb_sess', s); return s;
}
async function signIn(email, pw) { const s = keep(await auth('token?grant_type=password', { email, password: pw })); set('sb_me2', null); return s; }
async function signUp(email, pw) { const j = await auth('signup', { email, password: pw }); return keep(j); }   // 확인 메일이 오면 링크를 한 번 눌러야 함
// 카카오·구글 로그인: 수퍼베이스가 그 회사 로그인 화면으로 보냈다가 이 앱 주소#access_token=... 으로 돌려줌
function oauth(provider) {
  const back = location.origin + location.pathname;
  location.href = `${URL_}/auth/v1/authorize?provider=${provider}&redirect_to=${encodeURIComponent(back)}&prompt=select_account`;
}
async function handleOAuth() {
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('error_description')) { history.replaceState(null, '', location.pathname); throw new Error('로그인 실패: ' + h.get('error_description')); }
  if (!h.get('access_token')) return false;
  history.replaceState(null, '', location.pathname + location.search);
  const access = h.get('access_token');
  let email = '';
  try { const u = await (await fetch(`${URL_}/auth/v1/user`, { headers: { apikey: KEY, Authorization: 'Bearer ' + access } })).json(); email = u.email || (u.user_metadata && (u.user_metadata.name || u.user_metadata.full_name)) || ''; } catch (e) {}
  set('sb_sess', { access, refresh: h.get('refresh_token'), exp: Date.now() + ((+h.get('expires_in') || 3600) - 60) * 1000, email });
  set('sb_me2', null);
  return true;
}
function signOut() { set('sb_sess', null); set('sb_me2', null); }
let refreshing = null;
async function token() {
  const s = get('sb_sess');
  if (!s) return null;
  if (Date.now() < s.exp) return s.access;
  if (!refreshing) refreshing = auth('token?grant_type=refresh_token', { refresh_token: s.refresh }).then(keep).catch(e => { if (/invalid|not found|revoked/i.test(e.message)) signOut(); return null; }).finally(() => { refreshing = null; });
  const n = await refreshing; return n && n.access;
}
async function api(path, opt = {}) {
  const tok = await token();
  if (!tok) throw new Error('수퍼베이스 로그인이 필요해요');
  const res = await fetch(URL_ + path, { ...opt, headers: { apikey: KEY, Authorization: 'Bearer ' + tok, ...(opt.headers || {}) } });
  if (!res.ok) { let m = res.status; try { const j = await res.json(); m = j.message || j.error || m; } catch (e) {} throw new Error('수퍼베이스 오류: ' + m); }
  return res;
}
// 내 이름·공간. 첫 로그인이면 동의 화면(join)을 먼저 거쳐야 함 → code NEED_JOIN
async function me() {
  const c = get('sb_me2'); if (c) return c;
  const s = get('sb_sess'); if (!s) return null;
  const uid = JSON.parse(atob((await token()).split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub;
  const rows = await (await api(`/rest/v1/rc_members?user_id=eq.${uid}&select=user_id,household_id,name,consent_train`)).json();
  if (!rows.length) { const e = new Error('처음 오셨네요. 동의하고 시작해 주세요.'); e.code = 'NEED_JOIN'; throw e; }
  set('sb_me2', rows[0]); return rows[0];
}
// 첫 로그인 가입(혼자 쓰는 공간 자동 생성) 또는 학습 동의 바꾸기
async function join(name, train) {
  await api('/rest/v1/rpc/rc_join', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p_name: name || '', p_train: !!train }) });
  set('sb_me2', null); return me();
}
const int = v => (v == null || v === '' || isNaN(+v)) ? null : Math.round(+v);
const day = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v : null;
// 사진만 먼저 올리기. 사진은 학습 제공에 동의한 사람만 (운영자 PC로 옮겨진 뒤 서버에서 지움). 올린 경로를 돌려줌 (안 올리면 null)
async function uploadPhoto(id, blob) {
  const m = await me();
  if (PHOTO !== 'temp' || !blob || !m.consent_train) return null;
  const photo = `${m.household_id}/${id}.jpg`;
  await api(`/storage/v1/object/rc-photos/${photo}`, { method: 'POST', headers: { 'Content-Type': 'image/jpeg', 'x-upsert': 'true' }, body: blob });
  return photo;
}
// 폰 대기열 항목 하나 저장: 사진(선택) → 영수증 → 품목. 같은 client_id 는 한 번만 들어감.
async function save(x) {
  const m = await me();
  const r = x.json.result || {}, card = r.card || {};
  let photo = x.photo || null;   // 읽기 시작할 때 이미 올린 사진 (uploadPhoto)
  if (!photo && x.blob) photo = await uploadPhoto(x.id, x.blob);
  const row = {
    client_id: x.id, household_id: m.household_id, owner_id: m.user_id,
    status: x.json.status, store: r.store || null, store_src: r.store_src || null, biz_no: r.bizNo || null,
    date: day(r.date), time: r.time || null, approval: r.approval || null,
    supply: int(r.supply), vat: int(r.vat), discount: int(r.discount), total: int(r.total),
    currency: r.currency || 'KRW', category: r.category || null,
    card_company: card.name || null, card_last4: card.tail || null, card_head: card.head || null,
    card_kind: ['개인', '법인', '미분류'].includes(card.kind) ? card.kind : null,
    result: r, checks: x.json.checks || [], ocr_text: x.json.ocr_text || null, capture: x.json.capture || null,
    created_at: x.json.created || undefined,
  };
  if (photo) row.photo_path = photo;
  const ins = await (await api('/rest/v1/rc_receipts?on_conflict=client_id', { method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(row) })).json();
  const rid = ins[0].id;
  await api(`/rest/v1/rc_receipt_items?receipt_id=eq.${rid}`, { method: 'DELETE' });   // 다시 올릴 때 품목이 두 번 들어가지 않게
  const items = (r.items || []).map((it, i) => ({ receipt_id: rid, line_no: i + 1, name: it.name || null, unit: int(it.unit), qty: int(it.qty), amount: int(it.amount), category: it.category || null }));
  if (items.length) await api('/rest/v1/rc_receipt_items', { method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify(items) });
  return rid;
}
// 우리집 영수증 (기간). 통계용 칸만
async function list(from, to) {
  const m = await me();   // 운영자 계정은 남의 것도 읽을 수 있으므로 내 공간만 꼭 걸러서
  const q = `select=client_id,date,total,currency,category,store,card_company,card_last4,card_kind,owner_id&result->>replaced_by=is.null&household_id=eq.${m.household_id}&date=gte.${from}&date=lte.${to}&order=date.desc&limit=5000`;
  return (await api('/rest/v1/rc_receipts?' + q)).json();
}
// 다시 찍기: 옛 기록에 '새 기록으로 바뀜' 표시만 남김 (지우지 않음 → 옛 사진·결과는 PC로 가서 학습 자료로 씀)
// 돌려주는 값: true = 표시함, false = 아직 서버에 없음 (폰 대기열에 있으면 거기서 표시)
async function retire(oldId, newId) {
  const rows = await (await api(`/rest/v1/rc_receipts?client_id=eq.${encodeURIComponent(oldId)}&select=result`)).json();
  if (!rows.length) return false;
  const result = { ...(rows[0].result || {}), replaced_by: newId };
  await api(`/rest/v1/rc_receipts?client_id=eq.${encodeURIComponent(oldId)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' }, body: JSON.stringify({ result }) });
  return true;
}
// 우리집에서 PC·사람이 확인한 가게 목록 (상호 글자 맞추기 + 가게별 카테고리 기억)
async function knownShops() {
  const m = await me();
  const rows = await (await api(`/rest/v1/rc_receipts?select=store,biz_no,category&household_id=eq.${m.household_id}&store_src=eq.${encodeURIComponent('확인')}&limit=5000`)).json();
  return rows.filter(r => r.store).map(r => ({ store: r.store, biz: r.biz_no || '', category: r.category || '' }));
}
// 카드 종류 기억(우리집 공유): 카드사 + 앞자리 + 끝자리 -> 개인/법인
async function loadCards() {
  const rows = await (await api('/rest/v1/rc_cards?select=company,head,last4,kind')).json();
  const out = {}; for (const r of rows) out[[r.company, r.head, r.last4].join('|')] = r.kind; return out;
}
async function saveCard(c, kind, old = []) {
  const m = await me();
  for (const o of old) { if (o.co === c.co && o.head === c.head && o.tail === c.tail) continue;
    await api(`/rest/v1/rc_cards?company=eq.${encodeURIComponent(o.co || '')}&head=eq.${encodeURIComponent(o.head || '')}&last4=eq.${encodeURIComponent(o.tail || '')}`, { method: 'DELETE' }).catch(() => {}); }
  await api('/rest/v1/rc_cards?on_conflict=household_id,company,head,last4', { method: 'POST', headers: { 'Content-Type': 'application/json', Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ household_id: m.household_id, owner_id: m.user_id, company: c.co || '', head: c.head || '', last4: c.tail || '', kind }) });
}
async function members() { const m = await me(); return (await api(`/rest/v1/rc_members?household_id=eq.${m.household_id}&select=user_id,name`)).json(); }
// 로그인한 사람 이름 (카카오·구글 프로필)
async function profileName() { try { const u = await (await api('/auth/v1/user')).json(); const md = u.user_metadata || {}; return md.name || md.full_name || md.nickname || md.preferred_username || ''; } catch (e) { return ''; } }
return { uploadPhoto, retire, list, knownShops, members, loadCards, saveCard, signIn, signUp, signOut, oauth, handleOAuth, token, me, join, profileName, save, email: () => (get('sb_sess') || {}).email || '', signedIn: () => !!get('sb_sess') };
})();
