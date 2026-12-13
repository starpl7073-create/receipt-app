// 영수증 정리·검증·가게 이름 찾기 (PC 프로그램 receipt_ocr.py 와 같은 규칙)
const RP = (() => {
  const strip = s => s.replace(/\s+/g, '');
  const hasLetters = s => /[가-힣A-Za-z]{2,}/.test(s.replace(/\s/g, ''));

  // ---------- 상자 -> 줄
  // 같은 줄 찾기: 상자마다 잰 기울기(k)와 양 끝 높이(yl, yr)로 옆 상자가 있을 높이를 어림해서 이어 붙인다.
  // (영수증이 휘거나 기울면 한 줄의 왼쪽·오른쪽 높이가 줄 간격만큼 어긋나, 가운데 높이만 보면 위아래 줄이 섞임. 2026-12-10)
  function groupRows(boxes) {
    if (!boxes.length) return [];
    const hs = boxes.map(b => b.y1 - b.y0).sort((a, b) => a - b);
    const mh = Math.max(4, hs[hs.length >> 1]);
    const med = a => { const s = [...a].sort((p, q) => p - q); return s.length ? s[s.length >> 1] : 0; };
    const L = b => b.yl ?? (b.y0 + b.y1) / 2, R = b => b.yr ?? (b.y0 + b.y1) / 2, mid = b => (L(b) + R(b)) / 2;
    const wide = boxes.filter(b => b.yl != null && b.x1 - b.x0 > 4 * (b.y1 - b.y0));
    const slope = y => med([...wide].sort((a, b) => Math.abs(mid(a) - y) - Math.abs(mid(b) - y)).slice(0, 9).map(b => b.k || 0));
    for (const b of boxes) b._s = slope(mid(b));
    const rows = [];
    // 이어 붙일 후보 쌍을 어긋남이 작은 것부터 잇는다 (왼쪽 상자의 오른끝 ↔ 오른쪽 상자의 왼끝)
    const pairs = [];
    for (const a of boxes) for (const b of boxes) {
      if (a === b || b.x0 < a.x0 || b.x0 < a.x1 - Math.min(mh, 0.3 * (b.x1 - b.x0))) continue;
      const gap = Math.max(0, b.x0 - a.x1), d = Math.abs(R(a) + (a._s + b._s) / 2 * gap - L(b));
      if (d < mh * 0.5) pairs.push({ a, b, gap, cost: d / mh + 0.15 * gap / (mh * 10) });
    }
    const next = new Map(), prev = new Map();
    for (const p of pairs.sort((p, q) => p.cost - q.cost)) if (!next.has(p.a) && !prev.has(p.b)) { next.set(p.a, p.b); prev.set(p.b, p.a); }
    for (const b of boxes) if (!prev.has(b)) { const items = []; for (let q = b; q; q = next.get(q)) items.push(q); rows.push({ items }); }
    const X = Math.min(...boxes.map(b => b.x0));   // 줄 순서는 왼쪽 끝으로 옮겨 놓은 높이로
    for (const r of rows) { const b = r.items[0]; r.cy = L(b) - b._s * (b.x0 - X); }
    return rows.sort((a, b) => a.cy - b.cy).map(r => ({ text: r.items.map(b => b.text.trim()).filter(Boolean).join(' '), conf: Math.min(...r.items.map(b => b.conf)) })).filter(l => l.text);
  }
  // ---------- 교정 사전
  function applyCorrections(text, corr) {
    for (const w of Object.keys(corr || {}).sort((a, b) => b.length - a.length))
      if (w.length >= 2) text = text.split(w).join(corr[w]);
    return text;
  }

  // ---------- 숫자
  function fixNumbers(line) {
    let s = line.replace(/[0-9OoIl|][0-9OoIl|,.]*[0-9OoIl|]/g, t => {
      const d = [...t].filter(c => c >= '0' && c <= '9').length;
      return d >= Math.max(1, t.length >> 1) ? t.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1') : t;
    });
    s = s.replace(/(\d{1,3})\s*[.,]\s+(\d{3})(?!\d)/g, '$1,$2');
    s = s.replace(/(\d{1,3})\s+[.,]\s*(\d{3})(?!\d)/g, '$1,$2');
    s = s.replace(/(?<![\d.])(\d{1,3})\.(\d{3})\.(\d{3})(?![\d.])/g, '$1,$2,$3');
    s = s.replace(/(?<![\d.])(\d{1,3})\.(\d{3})(?![\d.])/g, '$1,$2');
    return s;
  }
  function numbers(line) {
    const out = [], re = /-?\d{1,3}(?:,\d{3})+(?!\d)|-?\d+/g; let m;
    while ((m = re.exec(line))) {
      const raw = m[0], digits = raw.replace(/[-,]/g, '');
      out.push({ raw, value: parseInt(raw.replace(/,/g, ''), 10), index: m.index, len: digits.length, comma: raw.includes(',') });
    }
    return out;
  }
  const priceTok = n => n.len <= 9 && !(n.len >= 8 && !n.comma);
  const lastMoney = l => { const ns = numbers(l).filter(priceTok); return ns.length ? ns[ns.length - 1].value : null; };

  const DATE_RE = /(20\d{2}|\d{2})\s*[.\-\/년]\s*(\d{1,2})\s*[.\-\/월]\s*(\d{1,2})/;
  const DATE8_RE = /(?<!\d)(20\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])/;
  const TIME_RE = /(?<!\d)([01]?\d|2[0-3])\s*:\s*([0-5]\d)/;
  const BIZ_RE = /(?<!\d)(\d{3})\s*[-.]\s*(\d{2})\s*[-.]\s*(\d{5})(?!\d)/;
  const TOTAL_KEYS = [['수납금액', 10], ['납부할금액', 10], ['납부하실금액', 10], ['본인부담금', 9], ['납부한금액', 9], ['주유금액', 9], ['징수금액', 9],
    ['총요금', 9], ['당월요금합계', 9], ['결제금액', 10], ['받을금액', 10], ['총결제금액', 10], ['판매금액', 9], ['결제액', 9], ['실결제', 9], ['카드결제', 8], ['승인금액', 9], ['청구금액', 9], ['합계금액', 9], ['총결제', 9],
    ['총액', 8], ['총합계', 8], ['총구매액', 8], ['판매총액', 7], ['총금액', 8], ['합계', 6], ['total', 6]];
  const NOT_TOTAL = /공단|보험자|진료비총액|총약제비|환자부담총액|이미납부|면세|누적|잔여|가용/;   // 합계처럼 보이지만 실제 낸 돈이 아닌 줄
  const NON_ITEM = ['합계', '총액', '부가세', '부가가치세', '과세', '면세', '공급가', 'vat', '카드', '승인', '거스름', '받은', '현금', '포인트',
    '사업자', '전화', 'tel', '주소', '대표', '일시', '영수증', '단가', '수량', '금액', '결제', '할부', '가맹', '매출', '신용',
    '잔액', '적립', '번호', 'pos', '계산원', '캐셔', '고객', '감사', '교환', '환불', '상호', '매장', '점포', '봉사료', '물품가액'];

  function bizValid(d) {
    const n = [...d].map(Number), w = [1, 3, 7, 1, 3, 7, 1, 3, 5];
    let s = 0; for (let i = 0; i < 9; i++) s += n[i] * w[i];
    s += Math.floor(n[8] * 5 / 10);
    return (10 - s % 10) % 10 === n[9];
  }
  // 사업자번호 체크섬 복구: 숫자 하나를 비슷하게 생긴 숫자로 바꿔 맞는 후보가 하나뿐일 때만
  const BIZ_CONFUSE = { 0: '86', 8: '036', 1: '7', 7: '1', 5: '6', 6: '58', 3: '8', 9: '4', 4: '9', 2: '7' };
  function bizRepair(d) {
    const hits = new Set();
    for (let i = 0; i < d.length; i++) for (const c of BIZ_CONFUSE[d[i]] || '') { const x = d.slice(0, i) + c + d.slice(i + 1); if (bizValid(x)) hits.add(x); }
    return hits.size === 1 ? [...hits][0] : '';
  }
  const pad = n => String(n).padStart(2, '0');
  function parseDate(lines) {
    const year = new Date().getFullYear();
    const cand = lines.filter(l => !(BIZ_RE.test(l) || /사\s*업\s*자|등록번호|전화|tel|\d{2,4}-\d{3,4}-\d{4}/i.test(l)));   // 사업자번호·전화번호를 날짜로 읽지 않게
    const payKw = /거래\s*일시|결제\s*일|승인\s*일시|판매\s*일|매출\s*일|납부\s*일|출차|하차|체크\s*아웃/, lateKw = /체크\s*인|입실|입차|납기|검침|유효|만료|청구\s*년월/;
    const ordered = cand.filter(l => payKw.test(l)).concat(cand.filter(l => !payKw.test(l) && !lateKw.test(l)), cand.filter(l => lateKw.test(l)));   // 거래일시 줄 먼저, 체크인·납기 줄은 나중에
    for (const four of [true, false]) {   // 4자리 연도 먼저, 없으면 2자리
      for (const l of ordered) {
        let m = l.match(DATE_RE), y, mo, d;
        if (m && (m[1].length === 4) === four) { y = +m[1]; mo = +m[2]; d = +m[3]; if (y < 100) y += 2000; }
        else if (four && (m = l.match(DATE8_RE))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
        else continue;
        if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < year - 15 || y > year + 1) continue;
        const t = l.slice(m.index + m[0].length).match(TIME_RE) || l.match(TIME_RE);
        return { date: `${y}-${pad(mo)}-${pad(d)}`, time: t ? `${pad(+t[1])}:${t[2]}` : '' };
      }
    }
    return { date: '', time: '' };
  }

  function parse(text) {
    const raw = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    const lines = raw.map(fixNumbers);
    const key = l => strip(l).toLowerCase().replace(/(?<=[가-힣])['"`°·](?=[가-힣])/g, '');   // 합'계 -> 합계
    const r = { store: '', store_src: '', date: '', time: '', bizNo: '', bizOk: null, approval: '', items: [], discount: 0,
      supply: null, vat: null, total: null, taxFree: false };
    Object.assign(r, parseDate(lines));
    for (const l of lines) {
      const m = l.match(BIZ_RE);
      let d = m ? m[1] + m[2] + m[3] : '';
      if (!d) {   // 사업자번호 뒤에 전화번호가 붙은 경우: 체크섬이 맞을 때만
        const mg = l.match(/(?<!\d)(\d{3})\s*[-.]\s*(\d{2})\s*[-.]\s*(\d{5})(?=\d)/);
        if (mg && bizValid(mg[1] + mg[2] + mg[3])) d = mg[1] + mg[2] + mg[3];
      }
      if (!d && strip(l).includes('사업자')) {
        const m2 = l.match(/사\s*업\s*자.*?(\d[\d\-.\s]{8,16}\d)/);
        const dd = m2 ? m2[1].replace(/\D/g, '') : '';
        d = dd.length === 10 ? dd : '';
      }
      if (!d && /te[l1]|전화|\d{2,4}-\d{3,4}-\d{4}/i.test(l)) {   // 이름표 없이 '1234567890 Tel:02-…' 처럼 10자리만 찍힌 경우: 체크섬이 맞을 때만
        const m3 = l.match(/(?<![\d\-])([1-9]\d{9})(?![\d\-])/);
        if (m3 && bizValid(m3[1])) d = m3[1];
      }
      if (d) { if (!bizValid(d)) d = bizRepair(d) || d; r.bizNo = `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`; r.bizOk = bizValid(d); break; }
    }
    for (let i = 0; i < lines.length; i++) {
      if (/승\s*[인민]\s*번\s*호/.test(lines[i])) {
        for (const c of [lines[i].replace(/승\s*[인민]\s*번\s*호/, ''), lines[i + 1] || '', lines[i - 1] || '']) {
          const m = c.match(/\d[\d\s]{5,11}\d/);
          if (m) { r.approval = m[0].replace(/\s/g, ''); break; }
        }
        break;
      }
    }
    if (!r.approval) {   // '승인번호' 글자를 잘못 읽은 경우: 카드·번호 줄에 홀로 찍힌 8자리 숫자가 하나뿐이면 그것
      const c8 = new Set(lines.filter(l => /카드|승|슴|번호/.test(l) && !/TID|가맹|전표|사업/i.test(l)).flatMap(l => l.match(/(?<![\d\-*\/,.])(?!20\d{6})\d{8}(?![\d\-*\/,.])/g) || []));
      if (c8.size === 1) r.approval = [...c8][0];
    }
    for (const l of lines) {
      const m = l.match(/(?:^|[\s\[(])(?:상\s*호\s*명?|가\s*맹\s*점\s*명|주\s*문?\s*매\s*장|매\s*장\s*명|점\s*포\s*명|병\s*원\s*명|요\s*양\s*기\s*관\s*명)\s*[\]):：]\s*(.+)/) ||
        l.match(/^\s*(?:상호명?|가맹점명|매장명|점포명|병원명|요양기관명)\s+(?=[가-힣A-Za-z])(.+)/) ||
        l.match(/^\s*\[\s*(?:상\s*호|가맹점|가\s*게|매\s*장|점\s*포)\s*\]\s*(.+)/);   // 줄 맨 앞 라벨은 콜론 없이도, [가맹점]OO
      if (m && /[가-힣A-Za-z]{2,}/.test(m[1]) && storeScore(m[1], 1)[0] >= 3) { r.store = m[1].replace(/\s*(대표|사업자|tel|전화|결제방식|결제|거래일시|원산지).*/i, '').trim(); r.store_src = 'label'; break; }
    }
    if (!r.store) for (const l of lines) {   // 카드 단말기 전표(KIS 등): '대표자(TEL:0212345678)   상호' → 전화 칸 오른쪽이 상호
      const m = l.match(/\(\s*tel\s*[:.]?\s*\d[\d\-]{7,12}\s*\)[\s.,]*([가-힣A-Za-z][^\d:]{1,20})$/i);
      if (m && storeScore(m[1], 1)[0] >= 3) { r.store = m[1].trim(); r.store_src = 'tel'; break; }
    }
    if (!r.store) for (const l of lines.slice(0, 6)) {
      const k = key(l);
      if (/[가-힣]{2,}/.test(k) && !/[<>≤≥]/.test(k) && lastMoney(l) == null && !/영수증|receipt|사업자|주소|전화|tel|대표|\d{3}-\d{2}/.test(k) && !DATE_RE.test(l)) {
        r.store = l.replace(/^[*\[\]()#=\-<>\s]+|[*\[\]()#=\-<>\s]+$/g, ''); break;
      }
    }
    // 이름표를 잘못 읽어도 믿을 수 있는 합계: 나란한 줄에 찍힌 세 금액이 공급가 + 부가세 = 합계 이고, 부가세가 합계의 1/11
    const one = lines.map(l => { const ns = numbers(l).filter(n => priceTok(n) && n.value > 0); return ns.length && (ns.length === 1 || (ns.length === 2 && ns[0].value === 1)) ? ns[ns.length - 1].value : null; });
    let tri = null;
    for (let i = 0; i + 2 < lines.length && !tri; i++) {
      if (one[i] == null || one[i + 1] == null || one[i] < 900) continue;
      const c = one[i] + one[i + 1];
      if (Math.abs(one[i + 1] - c / 11) <= 1 && lines.slice(i + 2, i + 5).some((_, j) => one[i + 2 + j] === c)) tri = { i, supply: one[i], vat: one[i + 1], total: c };
    }
    const labeled = {};   // 합계 이름표 줄마다 찍힌 금액 (몇 번 찍혔는지)
    let score = -1; const used = new Set();
    lines.forEach((l, i) => {
      const k = key(l);
      let amt = lastMoney(l);
      if (amt == null && i + 1 < lines.length && !hasLetters(lines[i + 1]) && TOTAL_KEYS.some(([kw]) => k.includes(kw)) && k.length <= 8) {
        amt = lastMoney(lines[i + 1]); if (amt != null) used.add(i + 1);   // '총액' 다음 줄에 금액만
      }
      if (amt == null) return;
      if (/(금액|결제)\/.{0,3}(포인트|잔여|적립)/.test(k)) {   // '결제금액/잔여포인트 12,300/4,560' → 앞의 금액만. 나눠지지 않으면 안 씀
        const ms = l.match(/(\d{1,3}(?:,\d{3})+|\d+)\s*\/\s*[\d,]+\s*$/);
        if (!ms) { used.add(i); return; }
        amt = parseInt(ms[1].replace(/,/g, ''), 10);
      }
      if (k.includes('면세') && amt > 0) r.taxFree = true;
      for (const [kw, sc] of TOTAL_KEYS) {
        if (k.includes(kw) && !k.includes('부가') && !k.includes('공급') && !NOT_TOTAL.test(k)) {
          if (sc > score || (sc === score && amt > (r.total || 0))) { r.total = amt; score = sc; }
          used.add(i); labeled[amt] = (labeled[amt] || 0) + 1; break;
        }
      }
      if (/부가세|부가가치세|vat/.test(k)) { r.vat = amt; used.add(i); }
      if (/공급가|과세물품|물품가액|과세금액|과세합|과세액/.test(k)) { r.supply = amt; used.add(i); }
      if (/할인|에누리|쿠폰/.test(k) && !/할인전|할인가/.test(k)) { r.discount += Math.abs(amt); used.add(i); }
    });
    if (r.total == null && r.supply && r.vat != null) {   // 합계 라벨을 못 찾으면: 공급가액 + 부가세 와 같은 금액이 찍힌 줄
      const want = r.supply + r.vat;
      if (lines.some(l => numbers(l).some(n => priceTok(n) && n.value === want))) r.total = want;
    }
    if (tri && (r.total == null || r.total === tri.total)) { r.total = tri.total; r.supply = tri.supply; r.vat = tri.vat; }
    // 같은 합계가 두 번 이상 찍혔거나 공급가+부가세와 맞음 → 품목 없는 카드 전표도 금액을 믿을 수 있음
    r.totalSure = r.total != null && ((labeled[r.total] || 0) >= 2 || (r.supply > 0 && r.vat > 0 && r.supply + r.vat === r.total && Math.abs(r.vat - r.total / 11) <= 1));
    const maker = lines.some(l => /(상품명|제품명|품명|약품명)\/?(제약|제조)/.test(strip(l)));   // 약국: 품목 이름 줄 다음에 '제약사 단가 수량 금액'
    const SUMMARY = TOTAL_KEYS.map(x => x[0]).concat(['면세', '과세', '부가세', '부가가치세', '공급가', 'vat']);
    let end = lines.findIndex(l => SUMMARY.some(kw => key(l).includes(kw)) && lastMoney(l) != null);
    if (end < 0) end = lines.length;
    if (tri) end = Math.min(end, tri.i);
    let makerName = '';
    for (let i = 0; i < end;) {
      const l = lines[i], k = key(l);
      if (used.has(i) || NON_ITEM.some(w => k.includes(w)) || DATE_RE.test(l) || BIZ_RE.test(l) || !hasLetters(l)) { i++; continue; }
      if (/[가-힣](시|도|구|군|읍|면|동|로|길)\s+\S*[가-힣](로|길|번길)\s*\d+(-\d+)?\s*$|[가-힣](로|길)\s*\d+(-\d+)?(번지)?\s*$/.test(l) && !/,\d{3}/.test(l)) { i++; continue; }   // 주소 줄 (테헤란로 123)
      if (maker && /^\s*\d{1,3}[\s.)]*[가-힣A-Za-z]/.test(l) && i + 1 < end && !/^\s*\d{1,3}[\s.)]*[가-힣A-Za-z]/.test(lines[i + 1]) && /\d,\d{3}/.test(lines[i + 1]) && !/\d,\d{3}/.test(l)) {
        makerName = l; i++; continue;
      }
      const ns = numbers(l), tail = [];
      let nameEnd = ns.length ? ns[ns.length - 1].index : l.length;
      for (let j = ns.length - 1; j >= 0; j--) {
        const n = ns[j], after = l.slice(n.index + n.raw.length, j === ns.length - 1 ? l.length : ns[j + 1].index);
        if (/[가-힣A-Za-z]/.test(after.replace(/[원개*xX×@]/g, ''))) break;
        tail.unshift(n); nameEnd = n.index;
      }
      let toks = tail.filter(n => !(n.len >= 8 && !n.comma)), name = l.slice(0, nameEnd);
      if (!toks.length || (toks.length === 1 && !toks[0].comma && toks[0].value < 100)) {
        const nx = lines[i + 1];
        if (nx != null && !hasLetters(nx) && !used.has(i + 1)) { toks = numbers(nx).filter(n => !(n.len >= 8 && !n.comma)); name = l; i++; }
      }
      i++;
      if (!toks.length) continue;
      if (makerName) { name = makerName; makerName = ''; }
      name = name.replace(/^\s*\d{1,3}(?:[\s.)\]]+|(?=[가-힣A-Za-z]))/, '').replace(/[*#@_|~"'”“‘’]+/g, ' ').replace(/\s{2,}/g, ' ').trim();
      if (!/[가-힣A-Za-z]/.test(name)) continue;
      const v = toks.map(n => n.value);
      let unit = null, qty = 1, amount = v[v.length - 1];
      if (v.length >= 3) {
        const [a, b, c] = v.slice(-3);
        if (b > 0 && b < 1000 && a * b === c) { unit = a; qty = b; amount = c; }
        else if (a > 0 && a < 1000 && a * b === c) { unit = b; qty = a; amount = c; }
        else { unit = a; qty = b < 1000 ? b : 1; amount = c; }
      } else if (v.length === 2) {
        const [a, b] = v;
        if (a > 0 && a < 1000 && b >= 100) { qty = a; amount = b; unit = Math.round(b / a); }
        else if (b > 0 && b < 1000 && a >= 100) { unit = a; qty = b; amount = a * b; }
        else { unit = a; amount = b; }
      }
      if (amount >= 10 && amount <= 1e8) r.items.push({ name, unit, qty, amount });
    }
    return r;
  }

  const fmt = n => n == null || isNaN(n) ? '–' : Number(n).toLocaleString('ko-KR');
  function validate(r) {
    const c = [], s = r.items.reduce((a, it) => a + (+it.amount || 0), 0);
    if (r.total == null) c.push(['bad', '합계 금액을 찾지 못함', 'noTotal']);
    else if (!r.items.length) c.push(r.totalSure && /^\d{8}$/.test(r.approval) && r.date ? ['ok', '품목 없는 카드 전표 (합계 확인됨)', 'slipOk'] : ['bad', '품목을 찾지 못함', 'noItems']);
    else {
      const net = s - (+r.discount || 0);
      c.push(net === r.total ? ['ok', `품목 합계 ${fmt(net)} = 합계 ${fmt(r.total)}`, 'sumOk', [net, r.total]] : ['bad', `품목 합계 ${fmt(net)} ≠ 합계 ${fmt(r.total)}`, 'sumBad', [net, r.total]]);
    }
    for (const it of r.items) if (it.unit && it.qty && it.unit * it.qty !== it.amount) c.push(['warn', `'${it.name}' 단가×수량 ≠ 금액`, 'unitBad', [it.name]]);
    if (r.supply != null && r.vat != null && r.total != null)
      c.push(r.supply + r.vat === r.total ? ['ok', '공급가액 + 부가세 = 합계', 'supplyOk'] : ['warn', '공급가액 + 부가세 ≠ 합계', 'supplyBad']);
    if (r.vat != null && r.total && !r.taxFree) {
      const e = Math.round(r.total / 11);
      c.push(Math.abs(e - r.vat) <= 2 ? ['ok', '부가세 = 합계의 1/11', 'vatOk'] : ['warn', `부가세 ${fmt(r.vat)}, 예상 ${fmt(e)}`, 'vatBad', [r.vat, e]]);
    }
    c.push(r.bizNo ? (r.bizOk ? ['ok', `사업자번호 ${r.bizNo} 정상`, 'bizOk', [r.bizNo]] : ['bad', `사업자번호 ${r.bizNo} 체크섬 불일치`, 'bizBad', [r.bizNo]]) : ['warn', '사업자번호 없음', 'noBiz']);
    if (!r.store) c.push(['bad', '가맹점 이름 없음', 'noStore']);   // 상호 없이 '통과'시키지 않음
    if (!r.date) c.push(['warn', '날짜 없음', 'noDate']);
    else { const t = new Date(), td = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; if (r.date > td) c.push(['bad', `날짜 ${r.date} 가 미래`, 'future', [r.date]]); }
    return c;
  }

  // ---------- 가게 이름
  const STORE_SUFFIX = /(편의점|마트|슈퍼|식당|카페|커피|약국|주유소|충전소|병원|의원|치과|한의원|센터|상회|상사|스토어|베이커리|제과|빵집|정육|분식|반점|치킨|피자|호프|주점|포차|김밥|국밥|식육|문구|서점|미용실|세탁|마켓|상점|매장|본점|지점|직영점|점)$/;
  const BRANDS = ['GS25', 'CU', '세븐일레븐', '7-ELEVEN', '이마트24', 'EMART24', '미니스톱', '이마트', '홈플러스', '롯데마트', '코스트코',
    '다이소', '올리브영', '스타벅스', 'STARBUCKS', '투썸', '이디야', '메가커피', '메가MGC', '컴포즈', '빽다방', '파리바게뜨', '뚜레쥬르',
    '맥도날드', '버거킹', '롯데리아', 'KFC', '맘스터치', '배스킨', '던킨', '교촌', 'BBQ', 'BHC', '노브랜드', '하나로마트', '농협', '쿠팡',
    'SK에너지', 'GS칼텍스', 'S-OIL', '현대오일뱅크', 'KT', 'SKT', 'SK브로드밴드', 'LG U+', 'LGU+', '한국전력', '도시가스', '상수도', '카카오T'];
  const STORE_STOP = /^(매장|포장|회원용|고객용|가맹점|가게)$|소득공제|일회용품|필요없음|영수증|영수종|주문서|수저|포크|coupang\s*eats|쿠팡이츠|고객용|receipt|사업자|주소|대표|전화|tel|pos|계산원|캐셔|일시|번호|카드|합계|감사|교환|환불|품명|단가|수량|금액|책임자|담당자|판매자|재발행|매출전표|승인$|신용승인/i;
  const ADDR_LINE = /특별시|광역시|특별자치|[가-힣]{1,10}\s?\d{0,3}\s?(?:대로|로|길)\s*\d{1,4}(?!\d*\s*호?점)|(?:^|\s)[가-힣]{1,4}(?:시|군|구)\s+[가-힣]{1,5}(?:구|읍|면|동)(?:\s|$)/;
  const BRANCH_ONLY = /^[가-힣0-9]{1,12}(점|지점|직영점|본점|역점|호점|센터점)$/;
  const HEADER_ANCHOR = /사업자|주소|대표|전화|te[l1]|등록번호/i;
  // 로고가 영어로 찍힌 브랜드: 머리줄에 로고가 있으면 흐리게 읽힌 한글 이름을 바로잡음 (PC logo_fix 와 같음)
  const LOGO = { parisbaguette: '파리바게뜨', touslesjours: '뚜레쥬르', starbucks: '스타벅스', momstouch: '맘스터치', lotteria: '롯데리아',
    burgerking: '버거킹', mcdonald: '맥도날드', oliveyoung: '올리브영', homeplus: '홈플러스', paikdabang: '빽다방', compose: '컴포즈' };
  function logoFix(name, head) {
    const top = head.join(' ').toLowerCase().replace(/[^a-z]/g, '');
    for (const [en, ko] of Object.entries(LOGO)) if (top.includes(en) && !name.includes(ko)) {
      const ts = name.split(' '), i = ts.findIndex(t => Math.abs(t.length - ko.length) <= 1 && sim(t, ko) >= 0.5);
      if (i >= 0) { ts[i] = ko; return ts.join(' '); }
    }
    return name;
  }
  const SUFFIX_WORDS = ['편의점', '마트', '슈퍼', '식당', '카페', '커피', '약국', '주유소', '병원', '의원', '치과', '한의원', '센터', '상회', '상사',
    '스토어', '베이커리', '제과', '정육점', '분식', '반점', '치킨', '피자', '김밥', '국밥', '문구', '서점', '미용실', '세탁소', '마켓', '본점', '지점', '직영점'];

  function cleanStore(text) {
    if (BIZ_RE.test(text) || /\s\/\s/.test(text)) text = text.split(/\s*[/|]\s*|(?<!\d)\d{3}\s*[-.]\s*\d{2}\s*[-.]\s*\d{5}/)[0] || text;   // '상호(지점) / 사업자번호 / 대표자' 한 줄 → 앞 칸만
    text = text.replace(/\(\s*[주유]\s*\)|㈜|주식회사|유한회사/g, ' ').replace(/\s*(요금\s*청구서?|청구서|고지서)\s*$/, '');   // 회사 꾸밈말 ('(주)소문난순대'의 '주 소'가 '주소'로 읽히지 않게)
    const toks = text.replace(/[^가-힣A-Za-z0-9&\-\s:]/g, ' ').split(/\s+/).filter(w => w &&
      !(w.includes(':') || /^[\d\-.,]+$/.test(w) || (/[가-힣]/.test(w) && /\d/.test(w) && !/[가-힣]*\d+\s*(호점|차점|번가점)$/.test(w) &&
        !BRANDS.some(b => /\d/.test(b) && w.toLowerCase().includes(b.toLowerCase())))));   // 범어1호점·이마트24는 남김
    for (let i = 0; i < toks.length; i++) {   // 한 글자만 틀리게 읽은 브랜드 (파리비게뜨 → 파리바게뜨)
      const t = toks[i], b = t.length >= 5 && BRANDS.find(b => b.length === t.length && /^[가-힣]+$/.test(b) && [...b].filter((c, j) => c !== t[j]).length === 1);
      if (b) toks[i] = b;
    }
    while (toks.length && toks[0].length === 1 && !/[가-힣]/.test(toks[0])) toks.shift();
    let s = toks.join(' ');
    if (/^(?:[가-힣]\s)+[가-힣]$/.test(s)) s = s.replace(/\s/g, '');
    const k = s.replace(/\s/g, '');
    if (!SUFFIX_WORDS.some(x => k.endsWith(x))) {
      for (const w of [...SUFFIX_WORDS].sort((a, b) => b.length - a.length)) {
        const tail = k.slice(-w.length);
        if (w.length >= 3 && k.length > w.length && tail !== w && tail.slice(0, -1) === w.slice(0, -1)) {   // PC와 같게 3글자 이상 끝말만
          if (s.endsWith(tail)) s = s.slice(0, s.length - w.length) + w;
          break;
        }
      }
    }
    return s;
  }
  function storeScore(text, conf) {
    if (ADDR_LINE.test(text) && /\d/.test(text)) return [0, cleanStore(text)];   // 주소는 번지 숫자가 있음
    const s = cleanStore(text), k = s.replace(/\s/g, '');
    if (k.length < 2 || STORE_STOP.test(k) || STORE_STOP.test(strip(text)) || /사업|번호|번오/.test(k)) return [0, s];
    const han = (k.match(/[가-힣]/g) || []).length, eng = (k.match(/[A-Za-z]/g) || []).length;
    if (han + eng < 2) return [0, s];
    let sc = conf * Math.min(han + eng * 0.5, 10);
    if (STORE_SUFFIX.test(k)) sc += 5;
    if (BRANDS.some(b => k.toLowerCase().includes(b.toLowerCase()))) sc += 6;
    return [sc, s];
  }
  // difflib.SequenceMatcher.ratio 와 비슷한 유사도 (LCS 기반)
  function sim(a, b) {
    a = a.replace(/\s/g, ''); b = b.replace(/\s/g, '');
    if (!a.length && !b.length) return 1;
    const dp = Array(b.length + 1).fill(0);
    for (let i = 1; i <= a.length; i++) {
      let prev = 0;
      for (let j = 1; j <= b.length; j++) {
        const tmp = dp[j];
        dp[j] = a[i - 1] === b[j - 1] ? prev + 1 : Math.max(dp[j], dp[j - 1]);
        prev = tmp;
      }
    }
    return 2 * dp[b.length] / (a.length + b.length);
  }
  // cands: [{text, conf, src}]
  // 이름만 비슷한 다른 가게인지: 두 글자 넘게 연달아 다른 부분이 있으면 OCR 오타가 아니라 다른 지점 (PC other_branch 와 같음)
  function otherBranch(a, b) {
    a = (a || '').replace(/\s/g, ''); b = (b || '').replace(/\s/g, '');
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    let j = 0; while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
    return Math.max(a.length - i - j, b.length - i - j) >= 2;
  }
  // 국내 체인 이름 사전 (상가정보에서 전국 5곳·3개 시군구 이상 있는 상호, 약 45,000개). app.js 가 불러서 넣어 줌
  let KCH = null;
  const knorm = s => String(s || '').replace(/[\s()（）\[\]·.,&'\-]/g, '').toLowerCase();
  function setChains(arr) { KCH = new Map(); for (const d of arr) KCH.set(knorm(d), d); }
  function chainIn(text) {   // 줄 안에서 가장 긴 체인 이름
    if (!KCH) return null;
    const n = knorm(text);
    for (let len = Math.min(n.length, 20); len >= 3; len--) for (let i = 0; i + len <= n.length; i++) { const d = KCH.get(n.substr(i, len)); if (d) return d; }
    return null;
  }
  function chainStore(texts, best) {   // 머리줄에 체인 이름이 있으면 그 이름(+같은 줄의 'OO점')
    for (const t of texts) {
      if (ADDR_LINE.test(t)) continue;   // 주소 줄의 '101호' 같은 것
      const part = t.split(/tel|전화|주소|사업자|대표/i)[0], c = chainIn(part);
      if (!c) continue;
      if (knorm(c).length < 0.5 * knorm(part.replace(/[가-힣A-Za-z0-9]{1,10}점(?=\s|$)/, '')).length) continue;   // 줄의 절반 이상이 체인 이름일 때만 (주식회사 솔밭식당 같은 줄의 일부 낱말은 무시)
      if (best && knorm(best).includes(knorm(c))) return null;   // 이미 체인 이름이 들어 있는 상호(지점명 포함)는 그대로
      const br = new RegExp(c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*') + '\\s*([가-힣A-Za-z0-9]{1,10}점)').exec(t);
      return br ? `${c} ${br[1]}` : c;
    }
    return null;
  }
  function pickStore(r, lines, cands, stores) {
    if (r.store_src === 'label' && r.store) return [r.store, '표기'];
    if (r.store_src === 'tel' && r.store) {   // 처음 보는 가게면 사람 확인을 한 번 거침
      const kb = r.bizOk ? (stores || {})[r.bizNo] : null;
      return kb ? [kb, '사업자번호사전'] : [cleanStore(r.store) || r.store, '전표'];
    }
    const anchor = lines.findIndex(l => HEADER_ANCHOR.test(strip(l.text)));
    const head = lines.slice(0, Math.max(anchor < 0 ? Math.min(6, lines.length) : anchor, 1));
    const all = cands.concat(head.map((l, i) => ({ text: l.text, conf: l.conf + (i === head.length - 1 && anchor >= 0 ? 0.15 : 0), src: '머리줄' })));   // 사업자·주소 줄 바로 위 가산
    for (let i = 0; i + 1 < head.length; i++)   // 브랜드와 지점이 두 줄 (맘스터치 / 문수로아이파크점)
      if (BRANCH_ONLY.test(strip(head[i + 1].text)) && !STORE_STOP.test(strip(head[i].text)))
        all.push({ text: head[i].text + ' ' + head[i + 1].text, conf: Math.min(head[i].conf, head[i + 1].conf) + 0.1, src: '머리줄+지점' });
    const scored = [];
    for (const c of all) { const [sc, s] = storeScore(c.text, c.conf); if (sc > 0) scored.push({ sc, s, src: c.src }); }
    for (const x of scored) x.total = x.sc + scored.filter(y => y !== x && sim(x.s, y.s) >= 0.5).reduce((a, y) => a + 2 * sim(x.s, y.s), 0);
    let best = scored.sort((a, b) => b.total - a.total)[0];
    if (best) best.s = logoFix(best.s, head.map(l => l.text));
    stores = stores || {};
    if (best && best.total >= 3) {
      const kb = r.bizOk ? stores[r.bizNo] : null;
      if (kb && sim(best.s, kb) >= 0.4) return [kb, best.src + '+사전보정'];
      const ch = chainStore(head.map(l => l.text).concat(cands.map(c => c.text)), best.s);
      if (ch) return [ch, '체인사전'];
      const pool = Object.entries(stores).filter(([b]) => !(r.bizOk && r.bizNo !== b));
      const k2 = pool.sort((x, y) => sim(best.s, y[1]) - sim(best.s, x[1]))[0];
      if (k2 && sim(best.s, k2[1]) >= 0.6 && !otherBranch(best.s, k2[1])) return [k2[1], best.src + '+사전보정'];
      return [best.s, best.src];
    }
    if (r.bizNo && r.bizOk && stores[r.bizNo]) return [stores[r.bizNo], '사업자번호사전'];
    { const ch = chainStore(lines.slice(0, 8).map(l => l.text).concat(cands.map(c => c.text)), ''); if (ch) return [ch, '체인사전']; }
    return r.store && storeScore(r.store, 1)[0] >= 3 ? [r.store, '추정'] : ['', ''];
  }
  // 머리 부분(사업자번호/주소 줄 위) 범위: 원본 좌표 y
  function headerBottom(boxes, H) {
    const a = boxes.filter(b => HEADER_ANCHOR.test(strip(b.text))).sort((p, q) => p.y0 - q.y0)[0];
    return Math.min(Math.max(a ? a.y1 : H * 0.22, 0), H * 0.4);
  }

  // 규칙과 문맥 모델(영수증 전체를 보고 줄마다 역할을 정함)의 판단을 합친다.
  // 규칙이 합계를 못 찾았으면 문맥 쪽을 쓰고, 둘이 다르면 품목 합·공급가+부가세로 계산이 맞는 쪽을 고른다. 계산이 안 맞으면 '통과'가 안 됨
  function useContext(r, f, lines) {
    if (!f || (lines.join('').match(/[가-힣]/g) || []).length < 15) return r;   // 국내 영수증으로 배운 모델이라 한글이 거의 없으면 안 씀
    const net = r.items.reduce((a, it) => a + (+it.amount || 0), 0) - (+r.discount || 0);
    const fits = t => (r.items.length > 0 && t === net) || (r.supply > 0 && r.vat > 0 && r.supply + r.vat === t);
    if (f.total > 0 && f.total !== r.total && ((!r.total && f.total_p >= 0.4) || (!fits(r.total) && fits(f.total)))) {
      r.total_rule = r.total; r.total = f.total; r.total_src = '문맥'; r.totalSure = false;
    }
    if (!r.date && f.date) r.date = f.date;
    // 상호: 규칙이 이름표·사전 없이 머리줄에서 짐작만 했는데 문맥 모델이 확신하는 다른 줄이 있으면 그 줄 (둘 다 사람 확인을 거침)
    const guess = !r.store || /^(머리줄|추정)/.test(r.store_src || '');
    if (guess && f.store && f.store_p >= (r.store ? 0.95 : 0.5) && sim(f.store, r.store || '') < 0.5 && storeScore(f.store, 1)[0] >= 3) {
      r.store_rule = r.store; r.store = cleanStore(f.store); r.store_src = '문맥';
    }
    return r;
  }

  // ---------- 상호 글자 바로잡기 (PC name_fix.py 와 같은 계산): '융산대공원' → '울산대공원'
  // 전국 상가 이름 275만 개의 세 글자 이음 횟수(nametri.json)로, 세상에 없는 이음을 모양이 비슷한 글자 하나로 바꿔 흔한 이음이 될 때만 고침
  const CHO = 'ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ', JUNG = 'ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ';
  const G_CHO = ['ㄱㄲㅋ', 'ㄷㄸㅌㄹ', 'ㅂㅃㅍㅁ', 'ㅅㅆㅈㅉㅊ', 'ㅇㅎㅁ', 'ㅊㅎ'], G_JUNG = ['ㅗㅛㅜㅠㅡ', 'ㅏㅑㅣ', 'ㅓㅕㅣ', 'ㅐㅒㅔㅖ', 'ㅘㅚㅙ', 'ㅝㅟㅞ'];
  let TRI = null, SYL = ''; const NEAR = new Map();
  function setNames(j) {
    TRI = new Map(); SYL = j.syl;
    j.tri.forEach((s, lv) => { for (let i = 0; i < s.length; i += 3) TRI.set(s.substr(i, 3), j.level[lv]); });
  }
  function glyphCost(a, b) {
    a = a.charCodeAt(0) - 0xAC00; b = b.charCodeAt(0) - 0xAC00;
    if (!(a >= 0 && a < 11172 && b >= 0 && b < 11172)) return 9;
    const c1 = CHO[Math.floor(a / 588)], c2 = CHO[Math.floor(b / 588)], v1 = JUNG[Math.floor(a % 588 / 28)], v2 = JUNG[Math.floor(b % 588 / 28)], f1 = a % 28, f2 = b % 28;
    const grp = (G, x, y) => G.some(g => g.includes(x) && g.includes(y)) ? 0.5 : 2;
    return (c1 !== c2 ? grp(G_CHO, c1, c2) : 0) + (v1 !== v2 ? grp(G_JUNG, v1, v2) : 0) + (f1 !== f2 ? (f1 && f2 ? 0.7 : 1.2) : 0);
  }
  function nearOf(ch) {
    if (!NEAR.has(ch)) NEAR.set(ch, [...SYL].filter(c => c !== ch).map(c => [c, glyphCost(ch, c)]).filter(x => x[1] <= 1.5));
    return NEAR.get(ch);
  }
  function fixName(name, places = []) {
    if (!TRI) return name;
    // 지점 이름이 붙어 있으면(와우양끄치달동점) 가게 이름과 지점을 나눠서 고침 → '와우양꼬치 달동점'
    if (/점$/.test(name) && !/\s/.test(name)) for (let n = 2; n <= 5; n++) {
      const head = name.slice(0, -(n + 1)), tail = name.slice(-(n + 1));
      if ([...head].length < 3 || !/^[가-힣]+점$/.test(tail)) continue;
      const f = fixName0(head, places);
      if (f !== head && known(f + tail) >= known(name) + 2) return f + ' ' + tail;   // 고친 뒤 이름 전체가 더 '있을 법한' 이음이 될 때만
    }
    return fixName0(name, places);
  }
  function known(str) { const p = ['^', ...str.replace(/\s/g, ''), '$']; let n = 0; for (let j = 0; j + 3 <= p.length; j++) if (TRI.has(p.slice(j, j + 3).join(''))) n++; return n; }
  function fixName0(name, places = []) {
    for (let t = 0; t < 2; t++) {
      const idx = [...name].map((c, i) => /\s/.test(c) ? -1 : i).filter(i => i >= 0), p = ['^', ...idx.map(i => name[i]), '$'], cand = [], at = (q, j) => q.slice(j, j + 3).join('');
      for (let k = 1; k < p.length - 1; k++) {
        if (!/[가-힣]/.test(p[k])) continue;
        const w = []; for (let j = Math.max(0, k - 2); j <= Math.min(k, p.length - 3); j++) w.push(j);
        if (!w.length || w.some(j => TRI.has(at(p, j)))) continue;
        for (const [c, d] of nearOf(p[k])) {
          const q = p.slice(); q[k] = c;
          const ns = w.map(j => TRI.get(at(q, j)) || 0), mx = Math.max(...ns), qs = q.join(''), ps = p.join('');
          const local = places.some(x => qs.includes(x) && !ps.includes(x));
          if (local ? mx >= 60 : idx.length >= 4 && ns.length >= 2 && Math.min(...ns) >= 20 && mx >= 300 && d <= 0.8)
            cand.push([(local ? 2 : 0) + Math.min(mx, 5000) ** 0.25 / 4 - d, k - 1, c]);
        }
      }
      cand.sort((a, b) => b[0] - a[0]);
      if (!cand.length || (cand.length > 1 && cand[0][0] - cand[1][0] < 0.15)) break;
      const i = idx[cand[0][1]]; name = name.slice(0, i) + cand[0][2] + name.slice(i + 1);
    }
    return name;
  }
  const SIDO = '서울 부산 대구 인천 광주 대전 울산 세종 경기 강원 충북 충남 전북 전남 경북 경남 제주'.split(' ');
  function placesOf(text) {   // 영수증 주소의 시·도와 시·군 이름 (글자가 조금 틀려도)
    const out = new Set();
    for (const m of text.matchAll(/([가-힣]{2})\s*(?:광역시|특별시|특별자치시)/g)) {
      const w = m[1], h = SIDO.find(x => x === w) || SIDO.find(x => [...x].filter((c, i) => c !== w[i]).length === 1 && [...x].reduce((a, c, i) => a + (c === w[i] ? 0 : glyphCost(c, w[i])), 0) <= 1.5);
      if (h) out.add(h);
    }
    for (const m of text.matchAll(new RegExp('(?:^|[\\s:：])(' + SIDO.join('|') + ')\\s+[가-힣]{1,4}(?:시|군|구)(?=\\s)', 'g'))) out.add(m[1]);
    for (const m of text.matchAll(/(?:^|\s)([가-힣]{2,4})(?:시|군)\s+[가-힣]{1,6}(?:구|읍|면|동|대로|로|길)/g)) if (!/광역|특별/.test(m[1])) out.add(m[1]);
    return [...out];
  }
  // 사전·사업자번호로 확인된 상호는 두고, 나머지를 고치면 '글자보정'으로 표시 (사람 확인을 한 번 거침)
  // 지점 이름은 낱말 사전이 아니라 영수증 주소의 동네 이름으로 맞춤: 주소에 '옥동'이 있는데 상호가 '옥돔점'/'독동점'이면 '옥동점'
  function fixBranch(name, text) {
    const dongs = new Set(); for (const m of text.matchAll(/([가-힣]{1,3}(?:동|읍|면|리|가))(?=[\s),.\d]|$)/g)) dongs.add(m[1]);
    const m = name.match(/([가-힣]{2,6})(지점|점)(?=$|[\s)])/); if (!m) return name;
    let best = null, bd = 9;
    for (let L = 2; L <= Math.min(4, m[1].length); L++) {
      const stem = m[1].slice(-L); if (dongs.has(stem) || dongs.has(stem + '동')) return name;
      if (L === 2 && TRI && (TRI.get(stem + m[2][0]) || 0) >= 80) return name;   // '목동점'처럼 흔한 지점 이름은 그대로 (다른 동네 지점일 수 있음)
      for (const d of dongs) for (const c of [d, d.slice(0, -1)]) {
        if (c.length !== L || c.length < 2) continue;
        let cost = 0; for (let i = 0; i < L; i++) if (c[i] !== stem[i]) cost += glyphCost(c[i], stem[i]);
        if (cost > 0 && cost < bd) { bd = cost; best = [stem, c]; }
      }
    }
    if (!best || bd > 1.5) return name;
    const at = m.index + m[1].length - best[0].length;
    return name.slice(0, at) + best[1] + name.slice(at + best[0].length);
  }
  function fixStore(r, lines) {
    if (!r.store || r.dict_hit || /사전|사람확인/.test(r.store_src || '')) return r;
    const text = lines.join('\n');
    const n = fixBranch(fixName(r.store, placesOf(text)), text);
    if (n !== r.store) { r.store_read = r.store; r.store = n; r.store_src = '글자보정'; }
    return r;
  }

  return { fixStore, fixName, placesOf, setNames, useContext, setChains, groupRows, applyCorrections, parse, parseDate, validate, pickStore, headerBottom, storeScore, cleanStore, sim, bizValid, fmt };
})();
if (typeof module !== 'undefined') module.exports = RP;
