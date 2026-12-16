// 주소로 가게 찾기 (PC store_db.py by_address · match_in_lines 와 같은 계산, 2026-12-14)
// 영수증의 주소(도로명+건물번호 / 지번)와 전화 지역번호로 전국 상가정보에서 그 건물의 가게들을 찾고,
// 그 가게 이름이 영수증 머리 글줄에 찍혀 있으면 그 가게 하나로 정한다 (후보를 보여 주지 않음).
// 자료: addr/index.json + 시군구별 addr/NNN.json.gz (phone_test/make_addr.py). 필요한 시군구만 받고 기기에 캐시.
const AddrDB = (() => {
  const AREA = { '02': '서울', '031': '경기', '032': '인천', '033': '강원', '041': '충청남', '042': '대전', '043': '충청북', '044': '세종',
    '051': '부산', '052': '울산', '053': '대구', '054': '경상북', '055': '경상남', '061': '전라남|전남', '062': '광주', '063': '전북', '064': '제주' };
  const TEL_RE = /(?<![\d*])(0(?:2|[3-6][1-5]))\s*[-)．.]\s*\d{3,4}\s*[-．.]\s*\d{4}(?!\d)/g;
  const ROAD_RE = /([가-힣]{1,12}\s?\d{0,3}\s?(?:대로|로|길)(?:\s?\d{1,4}(?:번)?(?:가|안)?길)?)\s*(\d{1,4})(?:\s*-\s*(\d{1,4}))?(?!\d)(?!\s*(?:층|호|F|f|동(?![가-힣])))/g;
  const JIBUN_RE = /([가-힣]{1,6}\d{0,2}(?:동|리|가))\s*(?:산\s*)?(\d{1,5})(?:\s*-\s*(\d{1,5}))?(?:\s*번지)?(?!\d)(?!\s*(?:층|호))/g;
  const SGG_RE = /([가-힣]{1,5}(?:시|군|구))(?=\s|$|[가-힣]{1,5}(?:구|동|읍|면|로|길))/g;
  const NOT_ROAD = /^(?:경로|통로|도로|진로|항로|선로|회로|대로)$/;
  const CORP_RE = /주식회사|유한회사|\(주\)|㈜|\(유\)|주\)|\(주|주$|^주/g;
  const GENERIC = /^(?:[가-힣]{0,2}(?:식당|마트|약국|편의점|카페|커피|치킨|분식|정육점|슈퍼|상회|상사|마켓|병원|의원|미용실|부동산|공인중개사사무소|주유소|세탁소|문구|꽃집))$/;
  let INDEX = null; const FILES = new Map(); let glyph = null;

  const roadKey = s => (s || '').replace(/\s|번(?=가?길)/g, '');
  function areaSido(text) {
    const out = new Set();
    for (const m of (text || '').matchAll(TEL_RE)) if (AREA[m[1]]) AREA[m[1]].split('|').forEach(a => out.add(a));
    return out;
  }
  function parseAddresses(text) {
    text = (text || '').replace(/((?:로|길))\s*\(\s*[가-힣0-9]{1,8}(?:동|가|리|읍|면)\s*\)\s*(?=\d)/g, '$1 ');   // '병영로 (서동)74' -> '병영로 74'
    const t = text.replace(/[()\[\],.:]/g, ' ');
    const roads = [];
    for (const m of t.matchAll(ROAD_RE)) {
      let k = roadKey(m[1]).replace(/^(?:주소|소재지|도로명|매장주소|사업장)/, '');
      k = k.replace(/^[가-힣]*?[가-힣](?:시|군|구)(?=[가-힣]{2,8}\d{0,3}(?:대로|로|길))/, '');   // 띄어쓰기 없이 붙은 '남구문수로' -> '문수로'
      if (k.length >= 2 && !NOT_ROAD.test(k)) roads.push([k, +m[2]]);
    }
    const jibuns = [];
    for (const m of t.matchAll(JIBUN_RE)) if (!/(대로|로|길)$/.test(m[1]) && !/^(주소|금액|합계)/.test(m[1])) jibuns.push([m[1], +m[2]]);
    const sgg = new Set();
    for (const m of t.matchAll(SGG_RE)) if (m[1] !== '합계구' && m[1] !== '주소시' && !/일시$|청구$|요금/.test(m[1])) sgg.add(m[1]);
    return { roads, jibuns, sgg };
  }
  // difflib.SequenceMatcher(None, a, b).ratio() 와 같은 값
  function ratio(a, b) {
    if (!a.length && !b.length) return 1;
    const bIdx = new Map(); [...b].forEach((c, j) => { let l = bIdx.get(c); if (!l) bIdx.set(c, l = []); l.push(j); });
    function longest(alo, ahi, blo, bhi) {
      let bi = alo, bj = blo, bs = 0, j2len = new Map();
      for (let i = alo; i < ahi; i++) {
        const nj = new Map();
        for (const j of bIdx.get(a[i]) || []) {
          if (j < blo) continue; if (j >= bhi) break;
          const k = (j2len.get(j - 1) || 0) + 1; nj.set(j, k);
          if (k > bs) { bi = i - k + 1; bj = j - k + 1; bs = k; }
        }
        j2len = nj;
      }
      return [bi, bj, bs];
    }
    let M = 0; const q = [[0, a.length, 0, b.length]];
    while (q.length) {
      const [alo, ahi, blo, bhi] = q.pop(); const [i, j, k] = longest(alo, ahi, blo, bhi);
      if (k) { M += k; if (alo < i && blo < j) q.push([alo, i, blo, j]); if (i + k < ahi && j + k < bhi) q.push([i + k, ahi, j + k, bhi]); }
    }
    return 2 * M / (a.length + b.length);
  }
  const sim = (a, b) => ratio(a.replace(/ /g, ''), b.replace(/ /g, ''));
  function jamo(s) {
    let o = '';
    for (const ch of s) {
      const c = ch.charCodeAt(0) - 0xAC00;
      if (c >= 0 && c < 11172) o += String.fromCharCode(0x1100 + Math.floor(c / 588), 0x1161 + Math.floor(c % 588 / 28)) + (c % 28 ? String.fromCharCode(0x11A7 + c % 28) : '');
      else o += ch;
    }
    return o;
  }
  function oneOff(a, b) {   // '분수로' ↔ '문수로' 처럼 모양이 비슷한 한 글자 차이
    if (a.length !== b.length || !glyph) return false;
    let n = 0, c = 0; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) { n++; c += glyph(a[i], b[i]); }
    return n === 1 && c <= 1.5;
  }

  // ---- 자료 받기
  async function loadIndex() {
    if (!INDEX) INDEX = await (await fetch('addr/index.json?v=a2')).json();
    return INDEX;
  }
  function filesFor(text) {   // 영수증 글의 시군구 낱말 + 전화 지역번호 -> 받을 파일 번호
    const { roads, jibuns, sgg } = parseAddresses(text);
    if (!roads.length && !jibuns.length) return [];
    const areas = areaSido(text), want = new Set();
    const sidoOk = s => !areas.size || [...areas].some(a => s.includes(a)) || [...text.matchAll(/(서울|부산|대구|인천|광주|대전|울산|세종|경기|강원|충북|충남|전북|전남|경북|경남|제주|충청|전라|경상)/g)].some(m => s.includes(m[1].slice(0, 2)));
    for (const [sido, g, k] of INDEX.f) {
      const gs = g.split(/\s+/);
      if ([...sgg].some(t => gs.includes(t) || (t.length > 2 && gs.some(x => x.endsWith(t.slice(-2)) && x.length === 2)))) want.add(k + '|' + sido);
    }
    let ks = [...want];
    if (areas.size) { const near = ks.filter(x => [...areas].some(a => x.split('|')[1].includes(a))); ks = near.length ? near : ks; }
    if (!ks.length && areas.size) {   // 시군구를 못 읽었으면 지역번호의 시도 전체 (3MB 넘으면 안 받음)
      const all = INDEX.f.filter(([s]) => [...areas].some(a => s.includes(a)));
      if (all.reduce((a, x) => a + x[3], 0) <= 3e6) ks = all.map(x => x[2] + '|' + x[0]);
    }
    return ks.slice(0, 8).map(x => +x.split('|')[0]);
  }
  async function loadFile(k) {
    if (FILES.has(k)) return FILES.get(k);
    const res = await fetch(`addr/${String(k).padStart(3, '0')}.json.gz?v=a2`);
    const ds = res.body.pipeThrough(new DecompressionStream('gzip'));
    const j = JSON.parse(await new Response(ds).text());
    FILES.set(k, j); return j;
  }
  async function prepare(texts, glyphCost) {   // 필요한 시군구 파일을 받아 둠 (실패하면 조용히 건너뜀)
    if (glyphCost) glyph = glyphCost;
    try { await loadIndex(); const ks = filesFor(texts.join('\n')); await Promise.all(ks.map(loadFile)); return ks; } catch (e) { console.warn('주소 자료', e); return []; }
  }

  // ---- 찾기 (PC RefDB.by_address)
  function byAddress(text, limit = 60) {
    const { roads, jibuns, sgg } = parseAddresses(text);
    const areas = areaSido(text), out = [], seen = new Set(), how = [];
    const files = [...FILES.values()];
    const add = (rows, tag) => {
      rows = rows.filter(r => !(sgg.size && !([...sgg].some(g => (r.f.s + r.f.g).replace(/\s/g, '').includes(g.slice(0, -1)) || (g.length > 2 && (r.f.s + r.f.g).includes(g.slice(-2)))))));
      if (areas.size) { const near = rows.filter(r => [...areas].some(a => r.f.s.includes(a))); if (near.length) rows = near; }
      for (const r of rows) {
        const [name, branch] = r.f.n[r.i]; const k = r.f.g + '|' + name + '|' + (branch || '');
        if (seen.has(k)) continue; seen.add(k); out.push({ name, branch: branch || '', how: tag, u: r.f.u ? r.f.u[r.i] : '' });   // u: 업종 카테고리 글자 (index.json 의 u 목록 순서, '-' 모름)
      }
    };
    const rowsOf = (f, ids) => (ids || []).map(i => ({ f, i }));
    for (const [road, bno] of roads.slice(0, 4)) {
      const rows = files.flatMap(f => rowsOf(f, (f.r[road] || {})[bno]));
      if (rows.length) { add(rows, `도로명 ${road} ${bno}`); how.push(`${road} ${bno}`); continue; }
      const cand = new Set(); files.forEach(f => { for (const rk in f.r) if (f.r[rk][bno]) cand.add(rk); });   // 도로 이름을 잘못 읽었을 수 있다
      const best = [...cand].map(rk => [sim(road, rk), rk]).sort((x, y) => y[0] - x[0] || (y[1] > x[1] ? 1 : -1)).slice(0, 3);
      for (const [s, rk] of best) if (s >= 0.75 || (sgg.size && oneOff(road, rk))) { add(files.flatMap(f => rowsOf(f, (f.r[rk] || {})[bno])), `도로명≈ ${rk} ${bno}`); how.push(`${road}≈${rk} ${bno}`); }
    }
    if (!out.length) for (const [dong, jno] of jibuns.slice(0, 4)) {
      const rows = files.flatMap(f => rowsOf(f, (f.j[dong] || {})[jno]));
      if (rows.length) { add(rows, `지번 ${dong} ${jno}`); how.push(`${dong} ${jno}`); }
    }
    if (!out.length) for (const [dong, no] of jibuns.slice(0, 4)) {   // '병영로 (서동) 74' 에서 도로 이름을 못 읽은 경우
      const rows = files.flatMap(f => rowsOf(f, (f.b[dong] || {})[no]));
      if (rows.length) { add(rows, `동+건물번호 ${dong} ${no}`); how.push(`${dong} 건물 ${no}`); }
    }
    return [out.slice(0, limit), how.join(', ')];
  }

  // ---- 글줄 일치 (PC match_in_lines)
  const core0 = n => (n || '').replace(CORP_RE, '').replace(/[\s()\[\]·.,&'/-]/g, '');
  function matchInLines(lines, shops) {
    const texts = lines.filter(Boolean).map(t => t.replace(/[\s()\[\]·,]/g, ''));
    const found = [];
    for (const sh of shops) {
      let core = core0(sh.name), br = (sh.branch || '').replace(/\s/g, '');
      const m = core.match(/^(.{3,})([가-힣]{2}점)$/);
      if (m && !br && !GENERIC.test(m[1]) && !/(편의|본|지)$/.test(m[1])) { core = m[1]; br = m[2]; }   // 지점명이 이름에 붙어 등록된 경우
      if (core.length < 2 || GENERIC.test(core) || !/[가-힣A-Za-z]{2}/.test(core)) continue;
      for (const t of texts) {
        let kind = null, key = null;
        if (core.length >= 3 && t.includes(core)) { kind = '정확'; key = core; }
        // 이름 전체가 한두 획만 다르게 읽혔으면 전체 이름으로 (뒷부분만 맞는 것으로 보면 앞이 잘림)
        const whole = () => {
          const jc = jamo(core), n = core.length; let best = 0.85, seg0 = null;
          for (let i = 0; i < Math.max(1, t.length - n + 1); i++) for (const w of [n, n - 1, n + 1]) {
            const seg = t.slice(i, i + w); if (seg.length < n - 1) continue;
            const s = ratio(jamo(seg), jc); if (s > best || (s === best && !seg0)) { best = s; seg0 = seg; }
          }
          return seg0;
        };
        if (!kind && core.length >= 5) { const seg = whole(); if (seg) { kind = '오타'; key = seg; } }
        if (!kind && core.length >= 5) {
          for (let k = core.length - 1; k > 3; k--) { const suf = core.slice(-k); if (t.includes(suf) && !GENERIC.test(suf)) { kind = core.length - k <= 2 ? '오타' : '끝부분'; key = suf; break; } }
        }
        if (!kind && core.length >= 4) {
          const jc = jamo(core), n = core.length;
          outer: for (let i = 0; i < Math.max(1, t.length - n + 1); i++) for (const w of [n - 1, n, n + 1]) {
            const seg = t.slice(i, i + w);
            if (seg.length >= n - 1 && ratio(jamo(seg), jc) >= 0.85) { kind = '오타'; key = seg; break outer; }
          }
        }
        if (kind) { found.push({ kind, core, key, br, t, sh }); break; }
      }
    }
    if (!found.length) return null;
    const rank = { 정확: 0, 끝부분: 1, 오타: 2 };
    found.sort((x, y) => rank[x.kind] - rank[y.kind] || y.core.length - x.core.length);
    const f = found[0];
    if (found.some(g => g.kind === f.kind && g.core !== f.core && !f.core.includes(g.core) && !g.core.includes(f.core) && g.core.length >= f.core.length - 1)) return null;   // 같은 강도로 맞는 다른 가게
    let br = f.br; const base = f.kind === '끝부분' ? f.key : f.core;
    if (!br) {
      const p = f.t.indexOf(f.key), after = p >= 0 ? f.t.slice(p + f.key.length) : '';
      const m = after.match(/^([가-힣A-Za-z0-9]{1,8}?점)(?![가-힣])/) || after.match(/^([가-힣]{1,8}점)/);
      br = m && !GENERIC.test(m[1]) ? m[1] : '';
      if (!br) { const b = (p >= 0 ? f.t.slice(0, p) : '').match(/([가-힣]{1,8}점)$/); br = b ? b[1] : ''; }
    }
    return { name: base + (br && !base.includes(br) ? ' ' + br : ''), how: `주소DB ${f.kind}(${f.sh.name}${f.sh.branch ? ' ' + f.sh.branch : ''})`, exact: f.kind === '정확', u: f.sh.u || '' };
  }

  // ---- 상호에 적용 (PC ref_check 의 글줄 일치 부분). 이름표(표기)·사람 확인·사전으로 정한 상호는 건드리지 않음
  function apply(r, texts) {
    const src = r.store_src || '';
    if (!FILES.size || /표기|label|사람확인|사전|해외/.test(src) || r.dict_hit) return r;
    const head = texts.slice(0, Math.max(12, Math.floor(texts.length / 2))).join('\n');
    const [shops, how] = byAddress(head);
    if (!shops.length) return r;
    const mt = matchInLines(texts.slice(0, Math.max(14, Math.floor(texts.length / 2))), shops);
    r.addr_db = how;
    if (!mt) return r;
    const same = r.store && ratio(jamo(r.store.replace(/\s/g, '')), jamo(mt.name.replace(/\s/g, ''))) >= 0.85;
    const keep = same && mt.exact && r.store.replace(/\s/g, '') === mt.name.replace(/\s/g, '');
    r.store_rule = r.store_rule || r.store;
    if (!keep) r.store = mt.name;
    r.store_src = (src ? src + '+' : '') + (mt.exact ? '주소DB일치' : '주소DB보정');
    r.addr_match = mt.how;
    const cats = INDEX && INDEX.u, ci = mt.u && mt.u !== '-' ? mt.u.charCodeAt(0) - 97 : -1;   // 상가정보 업종 → 카테고리 (음식점·편의점·약국 …)
    if (cats && cats[ci]) r.industry_cat = cats[ci];
    return r;
  }
  async function loadSido(names, max = 3e6) {   // 시·도 전체 자료 (너무 크면 안 받음)
    if (!names.length) return []; await loadIndex();
    const all = INDEX.f.filter(([s]) => names.some(n => s.includes(n))); if (all.reduce((a, x) => a + x[3], 0) > max) return [];
    await Promise.all(all.map(x => loadFile(+x[2]))); return all.map(x => +x[2]);
  }
  return { loadSido, prepare, apply, byAddress, matchInLines, parseAddresses, areaSido, ratio, jamo, filesFor, _files: FILES };
})();
if (typeof module !== 'undefined') module.exports = AddrDB;
