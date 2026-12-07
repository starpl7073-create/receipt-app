// 문맥(줄 판별) 모델 — PC line_model.py 와 똑같은 계산 (특징 규칙을 바꾸면 양쪽을 같이 바꿀 것)
// 영수증 줄 전체를 한꺼번에 보고 줄마다 역할(상호·날짜·합계·품목·할인·잡음 …)을 정한다.
'use strict';
const LM = (() => {
  let M = null, loading = null;
  const MONEY_RE = /-?\d{1,3}(?:,\d{3})+(?!\d)|-?\d{3,}/g;
  const DATE_RE = /(20\d{2}|\d{2})\s*[.\-/년]\s*\d{1,2}\s*[.\-/월]\s*\d{1,2}/;
  const BIZ_RE = /\d{3}\s*[-.]\s*\d{2}\s*[-.]\s*\d{5}/;
  const TIME_RE = /\d{1,2}\s*[:시]\s*\d{2}/;
  const enc = new TextEncoder();
  function fnv(s) {
    let h = 0x811C9DC5;
    for (const b of enc.encode(s)) { h ^= b; h = Math.imul(h, 0x01000193) >>> 0; }
    return h >>> 0;
  }
  const fixDigits = l => l.replace(/[0-9OoIl|SB][0-9OoIl|SB,.]*[0-9OoIl|SB]/g, t => {
    const d = [...t].filter(c => /[0-9]/.test(c)).length;
    return d >= Math.max(1, Math.floor(t.length / 2)) ? t.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1').replace(/S/g, '5').replace(/B/g, '8') : t;
  });
  const norm = l => l.toLowerCase().replace(/\s+/g, '').replace(/[0-9]/g, '0');
  const words = l => l.toLowerCase().match(/[가-힣]+|[a-z]+/g) || [];
  function moneyOf(l) {
    const ms = l.match(MONEY_RE); if (!ms) return null;
    const v = parseInt(ms[ms.length - 1].replace(/,/g, ''), 10);
    return v !== 0 && Math.abs(v) < 1e8 ? v : null;
  }
  function featurize(lines, dim) {
    lines = lines.map(fixDigits);
    const n = lines.length, amounts = lines.map(moneyOf);
    const ranked = [...new Set(amounts.filter(a => a && a > 0))].sort((a, b) => b - a), rank = new Map(ranked.map((a, i) => [a, i]));
    const counts = new Map(); for (const a of amounts) if (a) counts.set(a, (counts.get(a) || 0) + 1);
    return lines.map((l, i) => {
      const f = ['bias'], t = [...norm(l)];
      for (const k of [1, 2, 3]) for (let j = 0; j <= t.length - k; j++) f.push(`c${k}:${t.slice(j, j + k).join('')}`);
      const ws = words(l);
      for (const w of ws) f.push(`w:${w}`);
      if (ws.length) { f.push(`w0:${ws[0]}`); f.push(`wl:${ws[ws.length - 1]}`); }
      const a = amounts[i];
      f.push(`pos:${Math.min(9, Math.floor(10 * i / Math.max(1, n)))}`, `top:${Math.min(i, 5)}`, `bot:${Math.min(n - 1 - i, 5)}`,
        `len:${Math.min(Math.floor(t.length / 4), 10)}`, `dig:${Math.min(Math.floor(10 * t.filter(c => c === '0').length / Math.max(1, t.length)), 9)}`);
      if (a != null) {
        f.push('money');
        f.push(a > 0 ? `rank:${Math.min(rank.has(a) ? rank.get(a) : 9, 6)}` : 'neg');
        f.push(`dup:${Math.min(counts.get(a) || 1, 3)}`);
        if (/[가-힣a-z]/.test(l.toLowerCase())) f.push('money+letters');
      }
      if (DATE_RE.test(l)) f.push('date');
      if (BIZ_RE.test(l)) f.push('biz');
      if (TIME_RE.test(l)) f.push('time');
      if (l.includes('*')) f.push('star');
      if (/[\[\]:：]/.test(l)) f.push('labelmark');
      if (!/[가-힣A-Za-z]/.test(l)) f.push('noletters');
      for (const [d, tag] of [[-2, 'p2'], [-1, 'p1'], [1, 'n1'], [2, 'n2']]) {
        const j = i + d;
        if (j >= 0 && j < n) {
          for (const w of words(lines[j]).slice(0, 4)) f.push(`${tag}w:${w}`);
          if (amounts[j] != null) {
            f.push(`${tag}money`);
            if (amounts[j] > 0) f.push(`${tag}rank:${Math.min(rank.has(amounts[j]) ? rank.get(amounts[j]) : 9, 4)}`);
          }
          if (a != null && amounts[j] != null && amounts[j] > 0 && a > 0) f.push(`${tag}cmp:${a > amounts[j] ? 'gt' : a === amounts[j] ? 'eq' : 'lt'}`);
        } else f.push(`${tag}none`);
      }
      return [...new Set(f.map(x => fnv(x) % dim))];
    });
  }
  async function load(url = 'line_model.json') {
    if (M) return M;
    if (!loading) loading = (async () => {
      const j = await (await fetch(url)).json();
      const bin = atob(j.w), q = new Int8Array(bin.length);
      for (let i = 0; i < bin.length; i++) q[i] = bin.charCodeAt(i) << 24 >> 24;
      M = { roles: j.roles, dim: j.dim, scale: Float32Array.from(j.scale), q };
      return M;
    })().catch(e => { loading = null; throw e; });
    return loading;
  }
  function useModel(j) {   // 시험용: 이미 읽은 JSON
    const bin = typeof atob === 'function' ? atob(j.w) : Buffer.from(j.w, 'base64').toString('binary'), q = new Int8Array(bin.length);
    for (let i = 0; i < bin.length; i++) q[i] = bin.charCodeAt(i) << 24 >> 24;
    M = { roles: j.roles, dim: j.dim, scale: Float32Array.from(j.scale), q };
  }
  function probs(lines) {
    const K = M.roles.length;
    return featurize(lines, M.dim).map(fs => {
      const s = new Float64Array(K);
      for (const f of fs) for (let k = 0; k < K; k++) s[k] += M.q[f * K + k] * M.scale[k];
      const mx = Math.max(...s), e = s.map(v => Math.exp(v - mx)), z = e.reduce((x, y) => x + y, 0);
      return Array.from(e, v => v / z);
    });
  }
  function cleanStoreLine(s) {
    s = s.replace(/^\s*(\[[^\]]{1,6}\]|(상호명?|가맹점명?|매장명|점포명|주?문?매장|병원명|요양기관명)\s*[:：]?)\s*/, '');
    s = s.replace(/\s*(대표|사업자|tel|전화|결제방식|결제|거래일시|원산지|\d{3}-\d{2}-\d{5}|\d{2,4}-\d{3,4}-\d{4}).*$/i, '');
    s = s.replace(/[\[\]]/g, ' ').replace(/\s*(요금\s*청구서?|청구서|고지서)\s*$/, '').replace(/\(\s*[주유]\s*\)|㈜|주식회사|유한회사/g, ' ');
    return s.replace(/\s{2,}/g, ' ').replace(/^[\s:\-,.]+|[\s:\-,.]+$/g, '');
  }
  // 줄 목록 → {store, total, date, roles}. 모델이 아직 없으면 null
  function fields(lines, parseDate) {
    if (!M || !lines.length) return null;
    lines = lines.map(fixDigits);
    const P = probs(lines), R = M.roles, roles = P.map(p => R[p.indexOf(Math.max(...p))]);
    const out = { roles }, si = R.indexOf('store'), ti = R.indexOf('total'), di = R.indexOf('date');
    const cand = lines.map((l, i) => i).filter(i => /[가-힣A-Za-z]{2,}/.test(lines[i]));
    if (cand.length) {
      const i = cand.reduce((a, b) => P[b][si] > P[a][si] ? b : a);
      let s = lines[i];
      if (i + 1 < lines.length && roles[i + 1] === 'store' && P[i + 1][si] > 0.5) s += ' ' + lines[i + 1];
      out.store = cleanStoreLine(s); out.store_p = P[i][si];
    }
    const mon = lines.map((l, i) => i).filter(i => moneyOf(lines[i]) != null);
    if (mon.length) { const i = mon.reduce((a, b) => P[b][ti] > P[a][ti] ? b : a); out.total = moneyOf(lines[i]); out.total_p = P[i][ti]; }
    if (parseDate) {
      const order = lines.map((l, i) => i).sort((a, b) => P[b][di] - P[a][di]).slice(0, 3);
      for (const i of order) { const d = parseDate([lines[i]]).date; if (d) { out.date = d; out.date_p = P[i][di]; break; } }
    }
    return out;
  }
  return { load, useModel, fields, featurize, fnv, get ready() { return !!M; } };
})();
if (typeof module !== 'undefined') module.exports = LM;
