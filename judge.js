// 영수증 전체를 보고 상호 정하기: 흐린 글자의 2~8등 후보 + 주소 + (있으면) 전화 지역·자주 가는 지역을 함께 맞춰 봄
// 이름과 주소가 둘 다 같은 가게를 가리키고 그런 가게가 하나뿐일 때만 바꾸고, 애매하면 읽은 그대로 둔다
const StoreJudge = (() => {
  const CORP = /주식회사|유한회사|\(주\)|㈜|\(유\)/g, core = s => (s || '').replace(CORP, '').replace(/[\s()\[\]·.,&'/-]/g, '');
  const norm = cs => cs.filter(c => /[가-힣A-Za-z0-9]/.test(c[0]));
  function sub(want, cell, glyph) {   // 글자 하나가 다를 때의 값: 후보에 있으면 싸고, 없으면 모양이 비슷한 만큼
    if (want === cell[0]) return [0, true];
    if (!/[가-힣]/.test(want) || !/[가-힣]/.test(cell[0])) return [want.toLowerCase() === cell[0].toLowerCase() ? 0 : 1.6, want.toLowerCase() === cell[0].toLowerCase()];
    if ((cell[2] ?? 1) >= 0.9) return [1.6, false];   // 또렷하게 읽힌 글자는 다른 글자로 보지 않음 (한 글자만 다른 새 가게 보호)
    const top = cell[1] && cell[1][0] ? cell[1][0][1] : 1, a = (cell[1] || []).find(x => x[0] === want);
    if (a && a[1] >= 0.02) return [Math.min(0.9, 0.2 + 0.25 * Math.log10(Math.max(1, top / a[1]))), true];
    const g = glyph(want, cell[0]); return [g <= 1.5 ? 0.5 + 0.4 * g : 1.6, false];
  }
  function find(pat, cells, glyph) {   // 글줄 안에서 pat 과 가장 잘 맞는 자리 → {cost, seen: 후보에 있던 글자 수, hit: 그대로 맞은 글자 수}
    const m = pat.length; let prev = [], cur; for (let i = 0; i <= m; i++) prev[i] = [i, 0, 0, i];
    let best = prev[m];
    for (let j = 1; j <= cells.length; j++) {
      cur = [[0, 0, 0, 0]];
      for (let i = 1; i <= m; i++) {
        const [c, ok] = sub(pat[i - 1], cells[j - 1], glyph), A = prev[i - 1], B = prev[i], C = cur[i - 1];
        const a = A[0] + c, b = B[0] + 1, d = C[0] + 1;
        cur[i] = a <= b && a <= d ? [a, A[1] + (ok ? 1 : 0), A[2] + (c === 0 ? 1 : 0), A[3] + (c >= 1.6 ? 1 : 0)] : b <= d ? [b, B[1], B[2], B[3] + 1] : [d, C[1], C[2], C[3] + 1];
      }
      if (cur[m][0] < best[0]) best = cur[m];
      prev = cur;
    }
    return { cost: best[0] / m, seen: best[1], hit: best[2], bad: best[3], n: m };
  }
  const SIDOS = ['서울', '부산', '대구', '인천', '광주', '대전', '울산', '세종', '경기', '강원', '제주', '충북', '충남', '전북', '전남', '경북', '경남'];
  const FULL = { 충북: '충청북', 충남: '충청남', 전북: '전북', 전남: '전남', 경북: '경상북', 경남: '경상남' };
  const sidoOf = text => SIDOS.filter(s => new RegExp('(?:^|[^가-힣])' + s + '(?:특별|광역|시|도|\\s|[가-힣])').test(text));
  // 자주 가는 지역: 지난 영수증의 주소(세어 둔 값)와 지난 상호에 든 지역 이름. 두 번 이상이고 절반이 넘는 곳 하나만
  function home(counts, stores) {
    const c = { ...(counts || {}) }; for (const s of stores || []) for (const x of SIDOS) if (String(s || '').includes(x)) c[x] = (c[x] || 0) + 1;
    const a = Object.entries(c).sort((p, q) => q[1] - p[1]), sum = a.reduce((t, x) => t + x[1], 0);
    return a.length && a[0][1] >= 2 && a[0][1] * 2 > sum ? [a[0][0]] : [];
  }
  // 시군구를 못 읽었으면 글에 찍힌 시·도, 그것도 없으면 자주 가는 지역의 자료
  async function files(text, region) { const w = sidoOf(text), use = w.length ? w : region || []; return AddrDB.loadSido(use.map(x => FULL[x] || x)); }
  // lines: [{cs, conf}] 본문 줄 + 머리 다시 읽은 줄. 반환: 바꿀 때만 {name, why}
  function judge(r, lines, glyph, ids, dbg) {
    const L = lines.map(l => norm(l.cs || [])).filter(c => c.length >= 2), S = L.map(c => c.map(x => x[0]).join(''));
    const addrL = L.filter((c, i) => /\d/.test(S[i]) && /[가-힣]{2}/.test(S[i]) && !/\d{3}\d{2}\d{5}|카드|승인|POS|Pos|주문|전화|대표/.test(S[i]));
    if (!addrL.length) return null;
    const digs = addrL.map(c => c.map(x => x[0]).join('')), cand = [], memo = new Map();
    for (const f of new Set(ids)) if (AddrDB._files.has(f)) for (const road in AddrDB._files.get(f).r) for (const bno in AddrDB._files.get(f).r[road]) {
      const F = AddrDB._files.get(f);
      const key = road.replace(/\s/g, '') + bno, nums = key.match(/\d+/g).join('');
      let best = null;
      addrL.forEach((c, i) => {
        if (!digs[i].replace(/\D+/g, '').includes(nums)) return;   // 건물 번호(와 길 번호)는 그대로 찍혀 있어야 함
        const h = find(key, c, glyph); if (!best || h.cost < best.cost) best = h;
      });
      if (best && best.cost <= 0.45 && best.hit - nums.length >= (best.cost > 0.15 ? 0 : 1)) for (const i of F.r[road][bno]) cand.push({ f: F, i, a: best.cost, road: key });
    }
    const out = [];
    for (const c of cand) {
      const [name, branch] = c.f.n[c.i], nm = core(name), br = core(branch).replace(/점$/, ''); if (nm.length < 3 && !br) continue;
      const tryP = p => { if (p.length < 3) return null; if (!memo.has(p)) { let b = null; for (const l of L) { const h = find(p, l, glyph); if (!b || h.cost < b.cost) b = h; } memo.set(p, b); } return memo.get(p); };
      let n = nm.length >= 3 ? tryP(nm) : null, full = null, how = '이름';
      const inStore = core(r.store).includes(nm) && nm.length >= 2;
      if (br.length >= 4 && inStore) { full = tryP(br); if (full) { n = full; how = '지점'; } }
      if (!n) continue;
      const strong = c.a <= 0.12;   // 주소가 거의 그대로 맞음
      const ok = n.bad === 0 && n.hit >= Math.ceil(n.n * 0.5) && n.cost <= (strong ? 0.22 : 0.17) && (strong || n.seen === n.n);   // 주소가 흐리면 이름 글자가 모두 후보에 있어야 함
      if (ok) out.push({ name: name + (branch ? ' ' + branch + (/점$/.test(branch) ? '' : '점') : ''), nm, n: n.cost, a: c.a, s: n.cost * 2 + c.a, how, road: c.road });
    }
    out.sort((a, b) => a.s - b.s); if (dbg) dbg.push(...out.slice(0, 5));
    const t = out[0]; if (!t) return null;
    const rival = out.find(o => o.nm !== t.nm && !o.nm.includes(t.nm) && !t.nm.includes(o.nm)); if (rival && rival.s - t.s < 0.2) return null;
    return t;
  }
  function apply(r, lines, glyph, ids, dbg) {
    if (/사람확인|사업자번호사전/.test(r.store_src || '') || r.dict_hit) return r;
    const t = judge(r, lines, glyph, ids, dbg); if (!t) return r;
    const a = core(r.store), b = core(t.name); if (a === b || a === b.replace(/점$/, '') || (a.includes(t.nm) && t.how === '이름')) return r;   // 이미 그 이름이면 그대로
    r.store_before = r.store; r.store = t.name; r.store_src = '전체판단(주소로 추정)'; r.store_why = `주소 ${t.road} · 이름 ${t.n.toFixed(2)} · 주소 ${t.a.toFixed(2)}`;
    return r;
  }
  return { judge, apply, files, find, home, sidoOf };
})();
