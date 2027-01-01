// 영수증 정리·검증·가게 이름 찾기 (PC 프로그램 receipt_ocr.py 와 같은 규칙)
const RP = (() => {
  const strip = s => s.replace(/\s+/g, '');
  const hasLetters = s => /[가-힣A-Za-z]{2,}/.test(s.replace(/\s/g, ''));

  // ---------- 상자 -> 줄
  // 같은 줄 찾기: 상자마다 잰 기울기(k)와 양 끝 높이(yl, yr)로 옆 상자가 있을 높이를 어림해서 이어 붙인다.
  // (영수증이 휘거나 기울면 한 줄의 왼쪽·오른쪽 높이가 줄 간격만큼 어긋나, 가운데 높이만 보면 위아래 줄이 섞임. 2026-12-10)
  // 휜 종이: 기울기 k = a + b·x + c·y 를 긴 글자 상자들로 맞춤. 상자를 하나씩 빼고 맞혀 봐서 지금 방식(가까운 상자들의 가운데값)보다
  // 뚜렷이 잘 맞을 때만 돌려주고, 아니면 null (평평한 영수증은 그대로). 2026-12-15
  function bendOf(boxes) {
    const P = boxes.filter(b => b.yl != null && b.k && b.x1 - b.x0 > 3 * Math.min(b.th || 1e9, b.y1 - b.y0)).map(b => ({ x: (b.x0 + b.x1) / 2, y: (b.yl + b.yr) / 2, k: b.k, w: Math.min(6, (b.x1 - b.x0) / (b.y1 - b.y0)) }));
    if (P.length < 12) return null;
    const X0 = Math.min(...boxes.map(b => b.x0)), W = Math.max(1, Math.max(...boxes.map(b => b.x1)) - X0), Y0 = Math.min(...boxes.map(b => b.y0)), H = Math.max(1, Math.max(...boxes.map(b => b.y1)) - Y0);
    for (const p of P) { p.u = (p.x - X0) / W - 0.5; p.v = (p.y - Y0) / H - 0.5; }
    const us = P.map(p => p.u).sort((a, b) => a - b), lo = us[Math.floor(us.length * 0.1)], hi = us[Math.floor(us.length * 0.9)];
    if (hi - lo < 0.12) return null;
    const solve = (Q, curve) => {   // 튼튼한 가중 최소제곱, 휨(b)은 0 쪽으로 조금 당김
      let g = [0, 0, 0];
      for (let it = 0; it < 6; it++) {
        const A = [[1e-9, 0, 0], [0, 0.02, 0], [0, 0, 0.02]], B = [0, 0, 0];
        for (const p of Q) {
          const f = [1, curve ? p.u : 0, p.v], e = Math.abs(p.k - g[0] - g[1] * f[1] - g[2] * p.v), w = p.w * (it && e > 0.015 ? 0.015 / e : 1);
          for (let i = 0; i < 3; i++) { B[i] += w * f[i] * p.k; for (let j = 0; j < 3; j++) A[i][j] += w * f[i] * f[j]; }
        }
        for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) { const q = A[j][i] / A[i][i]; for (let t = 0; t < 3; t++) A[j][t] -= q * A[i][t]; B[j] -= q * B[i]; }
        g = [0, 0, 0]; for (let i = 2; i >= 0; i--) { let z = B[i]; for (let j = i + 1; j < 3; j++) z -= A[i][j] * g[j]; g[i] = z / A[i][i]; }
      }
      return g;
    };
    const md = a => { const q = [...a].sort((x, y) => x - y); return q[q.length >> 1]; };
    let e0 = 0, e1 = 0, e2 = 0, n = 0; const cap = e => Math.min(Math.abs(e), 0.08);
    for (const p of P) {
      const Q = P.filter(q => q !== p), g = solve(Q, true), f = solve(Q, false);
      e0 += p.w * cap(p.k - md([...Q].sort((a, b) => Math.abs(a.y - p.y) - Math.abs(b.y - p.y)).slice(0, 9).map(q => q.k)));
      e1 += p.w * cap(p.k - g[0] - g[1] * p.u - g[2] * p.v); e2 += p.w * cap(p.k - f[0] - f[2] * p.v); n += p.w;
    }
    const g = solve(P, true);
    if (!(e1 <= 0.75 * Math.min(e0, e2) && Math.abs(g[1]) * (hi - lo) >= 0.02)) return null;
    const at = (x, y) => { const u = Math.max(lo - 0.3, Math.min(hi + 0.3, (x - X0) / W - 0.5)); return g[0] + g[1] * u + g[2] * ((y - Y0) / H - 0.5); };
    return { at, g, err: [e0 / n, e2 / n, e1 / n] };
  }
  function groupRows(boxes) {
    const bend = boxes.length ? bendOf(boxes) : null;
    if (!boxes.length) return [];
    const hs = boxes.map(b => b.y1 - b.y0).sort((a, b) => a - b);
    const mh = Math.max(4, hs[hs.length >> 1]);
    const med = a => { const s = [...a].sort((p, q) => p - q); return s.length ? s[s.length >> 1] : 0; };
    let L = b => b.yl ?? (b.y0 + b.y1) / 2, R = b => b.yr ?? (b.y0 + b.y1) / 2; const mid = b => ((b.yl ?? (b.y0 + b.y1) / 2) + (b.yr ?? (b.y0 + b.y1) / 2)) / 2;
    const wide = boxes.filter(b => b.yl != null && b.x1 - b.x0 > 4 * (b.y1 - b.y0));
    const slope = y => med([...wide].sort((a, b) => Math.abs(mid(a) - y) - Math.abs(mid(b) - y)).slice(0, 9).map(b => b.k || 0));
    for (const b of boxes) b._s = slope(mid(b));
    const rows = [], X0 = () => Math.min(...boxes.map(b => b.x0));
    // x1 에서 x2 까지 줄이 얼마나 내려가는지. 휜 모형이 있으면 휜 줄을 따라, 없으면 곧은 기울기로
    let drop = (a, b, gap) => (a._s + b._s) / 2 * gap, tol = mh * 0.5;
    if (bend) {
      const cx = b => (b.x0 + b.x1) / 2, run = (x1, x2, y) => (bend.at(x1, y) + 4 * bend.at((x1 + x2) / 2, y) + bend.at(x2, y)) / 6 * (x2 - x1);
      L = b => mid(b) + run(cx(b), b.x0, mid(b)); R = b => mid(b) + run(cx(b), b.x1, mid(b));   // 짧은 상자는 기울기를 못 재므로 가운데 높이에서 휜 줄을 따라 끝 높이를 구함
      drop = (a, b) => run(a.x1, b.x0, (mid(a) + mid(b)) / 2);
      const ls = boxes.filter(b => b.x1 - b.x0 > 2 * (b.y1 - b.y0)).map(b => mid(b) + run(cx(b), X0(), mid(b))).sort((a, b) => a - b), gaps = ls.slice(1).map((y, i) => y - ls[i]).filter(d => d > mh * 0.35);
      if (gaps.length > 5) tol = Math.min(tol, 0.45 * med(gaps));   // 줄 간격이 좁으면 윗줄에 붙지 않게 허용 폭도 좁힘
    }
    // 이어 붙일 후보 쌍을 어긋남이 작은 것부터 잇는다 (왼쪽 상자의 오른끝 ↔ 오른쪽 상자의 왼끝)
    const pairs = [];
    for (const a of boxes) for (const b of boxes) {
      if (a === b || b.x0 < a.x0 || b.x0 < a.x1 - Math.min(mh, 0.3 * (b.x1 - b.x0))) continue;
      const gap = Math.max(0, b.x0 - a.x1), d = Math.abs(R(a) + drop(a, b, gap) - L(b));
      if (d < tol) pairs.push({ a, b, gap, cost: d / mh + 0.15 * gap / (mh * 10) });
    }
    const next = new Map(), prev = new Map();
    for (const p of pairs.sort((p, q) => p.cost - q.cost)) if (!next.has(p.a) && !prev.has(p.b)) { next.set(p.a, p.b); prev.set(p.b, p.a); }
    for (const b of boxes) if (!prev.has(b)) { const items = []; for (let q = b; q; q = next.get(q)) items.push(q); rows.push({ items }); }
    const X = Math.min(...boxes.map(b => b.x0));   // 줄 순서는 왼쪽 끝으로 옮겨 놓은 높이로
    for (const r of rows) { const b = r.items[0]; r.cy = bend ? L(b) - (bend.at(X, mid(b)) + 4 * bend.at((X + b.x0) / 2, mid(b)) + bend.at(b.x0, mid(b))) / 6 * (b.x0 - X) : L(b) - b._s * (b.x0 - X); }
    return rows.sort((a, b) => a.cy - b.cy).map(r => ({ text: r.items.map(b => b.text.trim()).filter(Boolean).join(' '), conf: Math.min(...r.items.map(b => b.conf)), cs: r.items.flatMap(b => b.cs || []) })).filter(l => l.text);
  }
  // ---------- 교정 사전
  function applyCorrections(text, corr) {
    for (const w of Object.keys(corr || {}).sort((a, b) => b.length - a.length))
      if (w.length >= 2) text = text.split(w).join(corr[w]);
    return text;
  }

  // ---------- 숫자
  function fixNumbers(line) {
    line = line.replace(/(?<![\d.,])(\d{1,3}),\s?(?=[0OoCcD]{3}(?![0-9A-Za-z가-힣]))(?=[0Oo]*[CcD])([0OoCcD]{3})/g, '$1,000');   // 160, COC · 5,CO0 → 160,000 (0을 C로 읽음, 00으로 끝나는 금액만)
    let s = line.replace(/[0-9OoIl|][0-9OoIl|,.]*[0-9OoIl|]/g, t => {
      const d = [...t].filter(c => c >= '0' && c <= '9').length;
      return d >= Math.max(1, t.length >> 1) ? t.replace(/[Oo]/g, '0').replace(/[Il|]/g, '1') : t;
    });
    s = s.replace(/(\d{1,3})\s*[.,]\s+(\d{3})(?!\d)/g, '$1,$2');
    s = s.replace(/(\d{1,3})\s+[.,]\s*(\d{3})(?!\d)/g, '$1,$2');
    s = s.replace(/(?<![\d.])(\d{1,3})\.(\d{3})\.(\d{3})(?![\d.])/g, '$1,$2,$3');
    s = s.replace(/(?<![\d.])(\d{1,3})\.(\d{3})(?![\d.])/g, '$1,$2');
    s = s.replace(/(?<![\d:.,\-])(\d{1,3}):(\d{3})(?=\s*(?:원|$))/g, '$1,$2');   // 34:000 -> 34,000 (쉼표를 쌍점으로 읽음. 시각은 뒤가 두 자리)
    return s;
  }
  // 식당 계산서: 품목마다 부가세를 원 아래로 버리면 합계의 1/11 과 몇 원 어긋남. 금액이 클수록 5원까지 봐줌 (세 금액이 정확히 더해질 때만 씀, PC vat_tol 과 같음)
  const vatTol = t => Math.max(1, Math.min(5, t / 5000));
  // 가게 이름도 품목도 아닌 줄: '계산서', '테이블: 12', '[테이블] 홀-3', '인원 4명', '재발행 시간 19:28:05' (PC META_LINE 과 같음). 금액이 찍힌 줄은 아님
  const META_LINE = /^[^가-힣A-Za-z0-9]*(?:(?:(?:가|중간|고객|매출|테이블)?계산서|(?:테이블|좌석)(?:명|번호|no)?[^가-힣A-Za-z0-9]*(?:홀|룸)?[^가-힣A-Za-z0-9]*\d{0,3}(?:번|호)?|(?:인원|손님)수?[^가-힣A-Za-z0-9]*\d{0,3}(?:명|인)?)[^가-힣A-Za-z0-9]*)+$/i;
  const TIME_LINE = /^[^가-힣A-Za-z0-9]*(?:재발행|(?:재?출력|발행|주문|입장|퇴장|계산)(?:시간|시각)[^가-힣A-Za-z0-9]*\d{1,2}:\d{2})/;
  const isMeta = l => { const k = strip(l); return !/\d,\d{3}/.test(k) && (META_LINE.test(k) || TIME_LINE.test(k) || /^(?:상품명?|품명|품목|메뉴명?)(?:규격|단위|단가|수량)+금액$/.test(k) || /^주문번.?[^가-힣A-Za-z0-9]*\d{0,14}$/.test(k) || /^[^가-힣A-Za-z0-9]*[가-힣]{2,6}[^가-힣A-Za-z0-9]*20\d\d[-.\/]\d\d[-.\/]\d\d\(?.{0,2}?\d{1,2}:\d{2}(?::\d{2})?$/.test(k)); };
  // 식당 계산서에서 합계 줄이 흐려 못 읽고 공급가와 부가세만 읽혔을 때: 아래쪽에 나란히 찍힌 두 금액 b ≈ (a+b)/11 이고 a 를 합계로 골랐으면 a+b. 합계가 직접 보인 것이 아니라서 '확인 필요'로 남긴다
  function billGuess(lines, total) {
    if (!lines.slice(0, 10).some(isMeta)) return null;
    const one = lines.map(l => { const m = [...l.matchAll(/(?<![\d,.])(\d{1,3}(?:,\d{3})+)(?![\d,])/g)]; return m.length === 1 && !DATE_RE.test(l) && !/할인|에누리|쿠폰|거스름|받은|합계|포인트/.test(strip(l)) ? parseInt(m[0][1].replace(/,/g, ''), 10) : null; });
    for (let i = Math.max(0, lines.length - 8); i + 1 < lines.length; i++) {
      const a = one[i], b = one[i + 1];
      if (a >= 5000 && b && (total == null || total === a) && Math.abs(b - (a + b) / 11) <= vatTol(a + b) && !one.some(v => v > a)) return [a, b, a + b];
    }
    return null;
  }
  // 가까이 찍힌 세 금액이 공급가 + 부가세 = 합계 이고 부가세가 합계의 1/11 → [공급가, 부가세, 합계]. 서로 다른 답이 나오면 null (PC 와 같음)
  // '50,0008'·'55, 0001' 처럼 끝의 '원'을 숫자로 읽은 것도 떼고 봄 (세 금액이 맞아떨어질 때만 쓰므로 안전)
  function vatTriple(lines) {
    const vals = [];
    lines.forEach((l, i) => {
      if (/\d{3}-\d{2}-\d{5}|\d{2,4}-\d{3,4}-\d{4}/.test(l)) return;
      for (const m of l.matchAll(/(?<![\d,.])(\d{1,3})((?:,\d{3})+)(?!\d)/g)) vals.push([i, parseInt(m[1] + m[2].replace(/,/g, ''), 10)]);
      for (const m of l.matchAll(/(?<![\d,.])(\d{1,3}),\s?(\d{3})\d(?!\d)/g)) vals.push([i, parseInt(m[1] + m[2], 10)]);
      for (const m of l.matchAll(/(?<![\d,.\-/:])([1-9]\d{2})(?=\s*원)/g)) vals.push([i, parseInt(m[1], 10)]);
    });
    for (const [tol, up] of [[() => 1, 0], [vatTol, 0], [vatTol, 3]]) {   // 1원 안에서 맞는 답을 먼저 찾고, 하나도 없을 때만 조금 넓게. 마지막은 합계가 공급가보다 먼저 찍힌 계산서
      const hit = new Map();
      for (const [i, a] of vals) for (const [j, v] of vals)
        if (a >= 900 && j >= i && j - i <= 4 && Math.abs(v - (a + v) / 11) <= tol(a + v) && vals.some(([k, t]) => t === a + v && k >= i - up && k <= j + 4)) hit.set(a + '/' + v, [a, v, a + v]);
      if (hit.size) return hit.size === 1 ? [...hit.values()][0] : null;
    }
    return null;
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
  const MDY_RE = /(?<!\d)(0?[1-9]|1[0-2])\s*\/\s*(0?[1-9]|[12]\d|3[01])\s*\/\s*(20\d{2})/;   // 월/일/연도 (코스트코 12/30/2026). 빗금과 4자리 연도일 때만 (PC와 같음)
  const TIME_RE = /(?<!\d)([01]?\d|2[0-3])\s*:\s*([0-5]\d)/;
  const BIZ_RE = /(?<!\d)(\d{3})\s*[-.]\s*(\d{2})\s*[-.]\s*(\d{5})(?!\d)/;
  const TOTAL_KEYS = [['수납금액', 10], ['납부할금액', 10], ['납부하실금액', 10], ['본인부담금', 9], ['납부한금액', 9], ['주유금액', 9], ['징수금액', 9],
    ['총요금', 9], ['당월요금합계', 9], ['결제금액', 10], ['받을금액', 10], ['결제대상금액', 10], ['결제할금액', 10], ['총결제금액', 10], ['판매금액', 9], ['결제액', 9], ['실결제', 9], ['카드결제', 8], ['바로결제', 8], ['승인금액', 9], ['청구금액', 9], ['합계금액', 9], ['총결제', 9],
    ['총액', 8], ['총합계', 8], ['총구매액', 8], ['판매총액', 7], ['총금액', 8], ['합계', 6], ['total', 6]];
  const NOT_TOTAL = /공단|보험자|진료비총액|총약제비|환자부담총액|이미납부|면세|누적|잔여|가용/;   // 합계처럼 보이지만 실제 낸 돈이 아닌 줄
  const NON_ITEM = ['합계', '소계', '총액', '부가세', '부가가치세', '과세', '면세', '공급가', 'vat', '카드', '승인', '거스름', '받은', '현금', '포인트',
    '사업자', '전화', 'tel', '주소', '대표', '일시', '영수증', '단가', '수량', '금액', '결제', '할부', '가맹', '매출', '신용',
    '잔액', '적립', '번호', 'pos', '계산원', '캐셔', '고객', '감사', '교환', '환불', '상호', '매장', '점포', '봉사료', '물품가액'];

  function bizValid(d) {
    if (!/^\d{10}$/.test(d) || d.slice(0, 3) < '101' || d.slice(3, 5) === '00' || new Set(d).size === 1) return false; // 가짜·견본 번호(000-00-00000 등)는 체크섬이 맞아도 무효 (PC와 같음)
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
    const cand = lines.filter(l => !(/(?:가능|교환|적립|유효|행사|사용)\s*기간|\d\s*까지/.test(l) || BIZ_RE.test(l) || /사\s*업\s*자|등록번호|전화|tel|\d{2,4}-\d{3,4}-\d{4}/i.test(l)));   // 사업자번호·전화번호를 날짜로 읽지 않게
    const payKw = /거래\s*일시|결제\s*일|승인\s*일시|판매\s*일|매출\s*일|납부\s*일|출차|하차|체크\s*아웃/, lateKw = /체크\s*인|입실|입차|납기|검침|유효|만료|청구\s*년월/;
    const ordered = cand.filter(l => payKw.test(l)).concat(cand.filter(l => !payKw.test(l) && !lateKw.test(l)), cand.filter(l => lateKw.test(l)));   // 거래일시 줄 먼저, 체크인·납기 줄은 나중에
    for (const pass of ['four', 'mdy', 'two']) {   // 4자리 연도 먼저, 다음 월/일/4자리 연도, 없으면 2자리 연도
      const four = pass === 'four';
      for (const l0 of ordered) {
        const l = pass === 'two' ? l0.replace(MDY_RE, ' ') : l0;   // 12/11/2026 을 2012-11-20 으로 읽지 않게
        let m = l.match(pass === 'mdy' ? MDY_RE : DATE_RE), y, mo, d;
        if (pass === 'mdy') { if (!m) continue; y = +m[3]; mo = +m[1]; d = +m[2]; }
        else if (m && (m[1].length === 4) === four) { y = +m[1]; mo = +m[2]; d = +m[3]; if (y < 100) y += 2000; }
        else if (four && (m = l.match(DATE8_RE))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
        else continue;
        if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < year - 15 || y > year + 1) continue;
        const t = l.slice(m.index + m[0].length).match(TIME_RE) || l.match(TIME_RE);
        return { date: `${y}-${pad(mo)}-${pad(d)}`, time: t ? `${pad(+t[1])}:${t[2]}` : '' };
      }
    }
    for (const l of cand) {   // 날짜와 시각이 붙고 빗금이 빠진 카드 전표: 26/110310:45:40 → 2026-11-03 10:45
      const m = l.match(/(?<!\d)(\d{2})\/(\d{2})\/?(\d{2})\s?(\d{2}):(\d{2})(?::\d{2})?/); if (!m) continue;
      const y = 2000 + +m[1], mo = +m[2], d = +m[3];
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= year - 15 && y <= year + 1 && +m[4] < 24) return { date: `${y}-${pad(mo)}-${pad(d)}`, time: `${m[4]}:${m[5]}` };
    }
    // 배달 주문서: '12-29 19:23 배달(쿠팡)' 처럼 줄 맨 앞에 연도 없이 월-일 시각만 찍힘 → 올해 (앞날이면 작년)
    if (lines.some(l => /배달|쿠팡이츠|배달의민족|요기요/.test(l))) for (const l of cand) {
      const m = l.match(/^\s*(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\s+([01]\d|2[0-3]):(\d{1,2})(?!\d)/); if (!m) continue;
      const now = new Date(), y = `${pad(now.getMonth() + 1)}-${pad(now.getDate())}` < `${m[1]}-${m[2]}` ? year - 1 : year;
      return { date: `${y}-${m[1]}-${m[2]}`, time: m[4].length === 2 && +m[4] < 60 ? `${m[3]}:${m[4]}` : '' };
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
      if (!d && !/CAT\s*(?:[1Il|]\s*[D0O])?\s*[:;.]?\s*\d{10}/i.test(l) && /te[l1]|전화|\d{2,4}-\d{3,4}-\d{4}/i.test(l)) {   // 단말기 번호(CAT ID)는 우연히 체크섬이 맞아도 사업자번호가 아님
        // 이름표 없이 '1234567890 Tel:02-…' 처럼 10자리만 찍힌 경우: 체크섬이 맞을 때만
        const m3 = l.match(/(?<![\d\-])([1-9]\d{9})(?![\d\-])/);
        if (m3 && bizValid(m3[1])) d = m3[1];
      }
      if (d) { if (!bizValid(d)) d = bizRepair(d) || d; r.bizNo = `${d.slice(0, 3)}-${d.slice(3, 5)}-${d.slice(5)}`; r.bizOk = bizValid(d); break; }
    }
    if (!r.bizNo) for (const l of lines.slice(0, 8)) {
      const m = l.match(/^\s*[가-힣]{2,4}\s+(\d{10})\s*$/);
      if (m && bizValid(m[1])) { r.bizNo = `${m[1].slice(0, 3)}-${m[1].slice(3, 5)}-${m[1].slice(5)}`; r.bizOk = true; break; }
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
      const m = l.match(/(?:^|[\s\[(/])(?:상\s*호\s*명?|(?<=^|\s)[0Oㅇ○]\s*호(?=\s*[:：])|가\s*맹\s*점\s*명|[가-힣]{0,2}문\s*매\s*장|주\s*매\s*장|매\s*장\s*명|점\s*포\s*명|병\s*원\s*명|요\s*양\s*기\s*관\s*명)\s*[\]):：]\s*(.+)/) ||
        l.match(/^\s*(?:상호명?|가맹점명|매장명|점포명|병원명|요양기관명)\s+(?=[가-힣A-Za-z])(.+)/) ||
        l.match(/^\s*\[\s*(?:상\s*호|가맹점|가\s*게|매\s*장|점\s*포)\s*\]\s*(.+)/);   // 줄 맨 앞 라벨은 콜론 없이도, [가맹점]OO
      if (m) m[1] = m[1].replace(/\s*(대표|사업자|tel|전화|결제방식|결제|거래일시|원산지).*/i, '');
      if (m) m[1] = m[1].replace(/(?<=[가-힣])\s*\/\s*(?=[(가-힣])/g, ' ');   // 상호/매장명: 가나다/(라마)바사점 → 가나다 (라마)바사점 (지어낸 예)
      if (m && /[가-힣A-Za-z]{2,}/.test(m[1]) && storeScore(m[1], 1)[0] >= 2) { r.store = m[1].replace(/\s*(대표|사업자|tel|전화|결제방식|결제|거래일시|원산지).*/i, '').trim(); r.store_src = 'label'; break; }
    }
    if (!r.store) for (const l of lines) {   // 카드 단말기 전표(KIS 등): '대표자(TEL:0212345678)   상호' → 전화 칸 오른쪽이 상호
      const m = l.match(/\(\s*tel\s*[:.]?\s*\d[\d\-]{7,12}\s*\)[\s.,]*([가-힣A-Za-z][^\d:]{1,20})$/i);
      if (m && storeScore(m[1], 1)[0] >= 3) { r.store = m[1].trim(); r.store_src = 'tel'; break; }
    }
    if (!r.store) for (const l of lines.slice(0, 6)) {
      const k = key(l);
      if (!isMeta(l) && /[가-힣]{2,}/.test(k) && !/[<>≤≥]/.test(k) && lastMoney(l) == null && !/영수증|receipt|사업자|주소|전화|tel|대표|\d{3}-\d{2}/.test(k) && !DATE_RE.test(l)) {
        r.store = l.replace(/^[*\[\]()#=\-<>\s]+|[*\[\]()#=\-<>\s]+$/g, ''); break;
      }
    }
    // 이름표를 잘못 읽어도 믿을 수 있는 합계: 나란한 줄에 찍힌 세 금액이 공급가 + 부가세 = 합계 이고, 부가세가 합계의 1/11
    const one = lines.map(l => { const ns = numbers(l).filter(n => priceTok(n) && n.value > 0); return ns.length && (ns.length === 1 || (ns.length === 2 && ns[0].value === 1)) ? ns[ns.length - 1].value : null; });
    let tri = null;
    for (const tol of [() => 1, vatTol, t => Math.min(15, t * 0.002)]) for (let i = 0; i + 2 < lines.length && !tri; i++) {   // 마지막은 품목이 많은 계산서 (바로 이어진 세 줄이 정확히 더해질 때만)
      if (one[i] == null || one[i + 1] == null || one[i] < 900) continue;
      const c = one[i] + one[i + 1];
      if (Math.abs(one[i + 1] - c / 11) <= tol(c) && lines.slice(i + 2, i + 5).some((_, j) => one[i + 2 + j] === c)) tri = { i, supply: one[i], vat: one[i + 1], total: c };
    }
    const labeled = {};   // 합계 이름표 줄마다 찍힌 금액 (몇 번 찍혔는지)
    // 현금 받은 돈·거스름돈: 거스름돈이 찍힌 영수증의 '받은 금액'은 손님이 낸 돈이지 합계가 아님 (받은 20,000 - 거스름 2,900 = 합계 17,100) (PC와 같음)
    const chgLine = lines.find(l => /거스름|잔돈|거스른/.test(key(l)) && lastMoney(l) != null), change = chgLine ? lastMoney(chgLine) : null;
    let received = null;
    let score = -1; const used = new Set();
    lines.forEach((l, i) => {
      const k = key(l);
      let amt = lastMoney(l);
      if (amt == null && i + 1 < lines.length && !hasLetters(lines[i + 1]) && TOTAL_KEYS.some(([kw]) => k.includes(kw)) && k.length <= 8) {
        amt = lastMoney(lines[i + 1]); if (amt != null) used.add(i + 1);   // '총액' 다음 줄에 금액만
      }
      if (amt == null) return;
      if (change != null && /받은|받을돈|내신|투입/.test(k) && !/받을금액/.test(k)) { received = amt; used.add(i); return; }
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
    if (r.total == null && received && change != null && received > change) r.total = received - change; // 합계 줄이 없으면 받은 돈 - 거스름돈
    if (r.total == null && r.supply && r.vat != null) {   // 합계 라벨을 못 찾으면: 공급가액 + 부가세 와 같은 금액이 찍힌 줄
      const want = r.supply + r.vat;
      if (lines.some(l => numbers(l).some(n => priceTok(n) && n.value === want))) r.total = want;
    }
    if (tri && (r.total == null || r.total === tri.total)) { r.total = tri.total; r.supply = tri.supply; r.vat = tri.vat; }
    if (!tri || r.total !== tri.total) {
      const vt = tri ? [tri.supply, tri.vat, tri.total] : vatTriple(lines);
      if (vt && (r.total == null || r.total < 100 || r.total === vt[0])) [r.supply, r.vat, r.total] = vt;   // 합계를 못 찾았거나 말이 안 되는 값, 또는 공급가를 합계로 고른 경우만
      else if (!vt && !tri && !labeled[r.total]) { const g = billGuess(lines, r.total); if (g) { [r.supply, r.vat, r.total] = g; r.totalGuess = true; } }
    }
    // 같은 합계가 두 번 이상 찍혔거나 공급가+부가세와 맞음 → 품목 없는 카드 전표도 금액을 믿을 수 있음
    r.totalSure = r.total != null && !r.totalGuess && ((labeled[r.total] || 0) >= 2 || (r.supply > 0 && r.vat > 0 && r.supply + r.vat === r.total && Math.abs(r.vat - r.total / 11) <= vatTol(r.total)));
    const maker = lines.some(l => /(상품명|제품명|품명|약품명)\/?(제약|제조)/.test(strip(l)));   // 약국: 품목 이름 줄 다음에 '제약사 단가 수량 금액'
    const SUMMARY = TOTAL_KEYS.map(x => x[0]).concat(['면세', '과세', '부가세', '부가가치세', '공급가', 'vat']);
    let end = lines.findIndex(l => SUMMARY.some(kw => key(l).includes(kw)) && lastMoney(l) != null);
    if (end < 0) end = lines.length;
    if (tri) end = Math.min(end, tri.i);
    let makerName = '';
    const top = lines.findIndex(l => /상품명|품명|품목|메뉴/.test(strip(l)) && /수량|단가|금액/.test(strip(l)));
    for (let i = top >= 0 && end - top > 1 ? top + 1 : 0; i < end;) {
      const l = lines[i], k = key(l);
      if (used.has(i) || isMeta(l) || NON_ITEM.some(w => k.includes(w)) || DATE_RE.test(l) || BIZ_RE.test(l) || !hasLetters(l)) { i++; continue; }
      if (/(^|\D)0\d{1,2}(?:-|\)\s*)\d{3,4}-?\d{4}(\D|$)/.test(l) && !/\d,\d{3}/.test(l) || /입차|출차|주차시간/.test(k) || /^\s*\d{2}-\d{2}\s+\d{2}:\d/.test(l)) { i++; continue; }   // 전화번호 줄(02)123-4567 꼴 포함)·주차 시각 줄은 품목 아님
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
      const bar = lines[i + 1], cut = toks.length && toks[toks.length - 1].value < 0 && bar != null && /^\W{0,2}\d{8,14}(?!\d)/.test(bar) && numbers(bar).some(n => n.comma && n.value > 0);
      if (cut || !toks.length || (toks.length === 1 && !toks[0].comma && toks[0].value < 100)) {
        const nx = lines[i + 1];
        if (nx != null && !hasLetters(nx) && !used.has(i + 1) && !/^\D*(?:(?:20\d{2}|\d{2})\s*[.\/-]\s*\d{1,2}\s*[.\/-]\s*\d{1,2}(?!\d)|20\d{6}(?!\d)|\d{1,2}\s*:\s*\d{2}(?:\s*:\s*\d{2})?\D*$)/.test(nx)) { /* 다음 줄이 날짜·시각이면 금액이 아님 */ toks = numbers(nx).filter(n => !(n.len >= 8 && !n.comma)); name = l; i++; }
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
        else if (a < 10 && b > 0 && b < 100 && c >= 100 && c % b === 0 && /[가-힣A-Za-z]/.test(l[toks[toks.length - 3].index - 1] || '')) { qty = b; amount = c; unit = c / b; }   // 이름 끝에 붙은 숫자는 단가가 아님 (호밀샌드2 1 3,700)
        else { unit = a; qty = b < 1000 ? b : 1; amount = c; }
      } else if (v.length === 2) {
        const [a, b] = v;
        if (a === 7 && b >= 100 && b % 7) { unit = amount = b; }   // 수량 1을 7로 읽음: 7로 나눠지지 않는 금액
        else if (a > 0 && a < 1000 && b >= 100) { qty = a; amount = b; unit = Math.round(b / a); }
        else if (b > 0 && b < 1000 && a >= 100) { unit = a; qty = b; amount = a * b; }
        else { unit = a; amount = b; }
      }
      if (amount >= 10 && amount <= 1e8) r.items.push({ name, unit, qty, amount });
    }
    // 이름이 떨어져 읽혀 빠진 품목 줄: 표 안의 '단가 수량 금액' 줄을 더해 합계와 정확히 맞을 때만 넣는다
    const got = r.items.reduce((s, x) => s + x.amount, 0);
    if (top >= 0 && r.items.length && r.total > got) {
      const have = r.items.map(x => [x.unit, x.qty, x.amount].join()), lost = [];
      let near = '';
      for (let i = top + 1; i < end; i++) {
        const v = numbers(lines[i]).filter(n => !(n.len >= 8 && !n.comma)).map(n => n.value), word = lines[i].replace(/[^가-힣A-Za-z]/g, '');
        if (word.length > 2) { near = ''; continue; }
        if (word) near = word;
        if (v.length !== 3 || v.some(n => n <= 0) || v[1] >= 1000 || v[2] < 100) continue;
        const h = have.indexOf(v.join());
        if (h >= 0) { have.splice(h, 1); continue; }
        lost.push({ name: near || '이름 확인', unit: v[0], qty: v[1], amount: v[2] });
      }
      if (lost.length && got + lost.reduce((s, x) => s + x.amount, 0) === r.total) r.items.push(...lost);
    }
    // 합계를 못 찾았거나 공급가를 합계로 골랐는데, 공급가 + 부가세 = 품목 합이고 두 금액이 다 찍혀 있으면 품목 합이 낸 돈 (이름표가 '계'·'받으실 돈' 처럼 낯설 때, PC 와 같음)
    const net = r.items.reduce((a, it) => a + it.amount, 0) - r.discount, base = net - (r.vat || 0), printed = v => lines.some(l => numbers(l).some(n => priceTok(n) && n.value === v));
    if (r.items.length >= 2 && r.vat > 0 && base >= 900 && Math.abs(r.vat - net / 11) <= Math.max(2, net * 0.002) && (r.total == null || r.total === base) && printed(net) && printed(base)) {
      r.supply = base; r.total = net; r.totalSure = true;
    }
    return r;
  }

  const fmt = n => n == null || isNaN(n) ? '–' : Number(n).toLocaleString('ko-KR');
  const perTen = it => it.unit >= 50 && it.unit <= 500 && it.qty >= 50 && it.qty <= 3000 && Math.abs(it.unit * it.qty / 10 - it.amount) < 10;   // 직접 따라 마시는 맥주: 10ml당 단가 × ml (160 292 4,670), categories.js 와 같음
  function validate(r) {
    const c = [], s = r.items.reduce((a, it) => a + (+it.amount || 0), 0);
    if (r.total == null) c.push(['bad', '합계 금액을 찾지 못함', 'noTotal']);
    else if (r.total === 0 && r.total_src === '0원 영수증') c.push(['ok', '0원 영수증 (전액 할인)', 'zeroOk']);
    else if (!r.items.length) c.push(r.totalSure && /^\d{8}$/.test(r.approval) && r.date ? ['ok', '품목 없는 카드 전표 (합계 확인됨)', 'slipOk'] : ['bad', '품목을 찾지 못함', 'noItems']);
    else {
      const net = s - (+r.discount || 0);
      c.push(net === r.total ? ['ok', `품목 합계 ${fmt(net)} = 합계 ${fmt(r.total)}`, 'sumOk', [net, r.total]] : ['bad', `품목 합계 ${fmt(net)} ≠ 합계 ${fmt(r.total)}`, 'sumBad', [net, r.total]]);
    }
    for (const it of r.items) if (it.unit && it.qty && it.unit * it.qty !== it.amount && !perTen(it)) c.push(['warn', `'${it.name}' 단가×수량 ≠ 금액`, 'unitBad', [it.name]]);
    if (r.totalGuess && r.total === r.supply + r.vat) c.push(['bad', '합계 줄을 못 읽어 공급가와 부가세를 더함', 'noTotal']);   // 추정한 합계는 꼭 사람 확인을 거침
    if (r.supply != null && r.vat != null && r.total != null)
      c.push(r.supply + r.vat === r.total ? ['ok', '공급가액 + 부가세 = 합계', 'supplyOk'] : ['warn', '공급가액 + 부가세 ≠ 합계', 'supplyBad']);
    if (r.vat != null && r.total && !r.taxFree) {
      const e = Math.round(r.total / 11);
      c.push(Math.abs(e - r.vat) <= (r.supply + r.vat === r.total ? Math.max(2, vatTol(r.total)) : 2) ? ['ok', '부가세 = 합계의 1/11', 'vatOk'] : ['warn', `부가세 ${fmt(r.vat)}, 예상 ${fmt(e)}`, 'vatBad', [r.vat, e]]);
    }
    c.push(r.bizNo ? (r.bizOk ? ['ok', `사업자번호 ${r.bizNo} 정상`, 'bizOk', [r.bizNo]] : ['bad', `사업자번호 ${r.bizNo} 체크섬 불일치`, 'bizBad', [r.bizNo]]) : ['warn', '사업자번호 없음', 'noBiz']);
    if (!r.store) c.push(['bad', '가맹점 이름 없음', 'noStore']);   // 상호 없이 '통과'시키지 않음
    if (!r.date) c.push(['bad', '날짜 없음', 'noDate']);   // 날짜 없이 '통과'시키지 않음 (날짜를 못 읽은 영수증이 통과로 나감)
    else { const t = new Date(), td = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; if (r.date > td) c.push(['bad', `날짜 ${r.date} 가 미래`, 'future', [r.date]]); }
    return c;
  }

  // ---------- 가게 이름
  const STORE_SUFFIX = /(편의점|마트|슈퍼|식당|카페|커피|약국|주유소|충전소|병원|의원|치과|한의원|센터|상회|상사|스토어|베이커리|제과|빵집|정육|분식|반점|치킨|피자|호프|주점|포차|김밥|국밥|식육|문구|서점|미용실|세탁|마켓|상점|매장|본점|지점|직영점|점)$/;
  const BRANDS = ['GS25', 'CU', '세븐일레븐', '7-ELEVEN', '이마트24', 'EMART24', '미니스톱', '이마트', '홈플러스', '롯데마트', '코스트코',
    '다이소', '올리브영', '스타벅스', 'STARBUCKS', '투썸', '이디야', '메가커피', '메가MGC', '컴포즈', '빽다방', '파리바게뜨', '뚜레쥬르',
    '맥도날드', '버거킹', '롯데리아', 'KFC', '맘스터치', '배스킨', '던킨', '교촌', 'BBQ', 'BHC', '노브랜드', '하나로마트', '농협', '쿠팡',
    'SK에너지', 'GS칼텍스', 'S-OIL', '현대오일뱅크', 'KT', 'SKT', 'SK브로드밴드', 'LG U+', 'LGU+', '한국전력', '도시가스', '상수도', '카카오T'];
  const STORE_STOP = /^(매장|포장|회원용|고객용|가맹점|가게)$|소득공제|일회용품|필요없음|영수증|영수종|주문서|수저|포크|coupang\s*eats|쿠팡이츠|고객용|receipt|사업자|(?<![가-힣])주소|가맹점주소|실제와\s*다른|신고\s*안내|대표|전화|tel|pos|계산원|캐셔|일시|번호|카드|합계|감사|교환|환불|품명|단가|수량|금액|책임자|담당자|판매자|재발행|매출전표|승인$|신용승인|유효기간|할부개월|매입사|^부가세|[<>]{2}|[↑↓←→]|^(?=[A-Z]*\d)(?=\d*[A-Z])[A-Z0-9]{5,7}$/i;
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
    text = text.replace(/^\s*\[+\s*영\s*수\s*증\s*\]+\s*|^\s*\[+|\]+\s*$/g, '');
    text = text.replace(/\(\s*[주유]\s*\)|㈜|주식회사|유한회사/g, ' ').replace(/\s*(요금\s*청구서?|청구서|고지서)\s*$/, '');   // 회사 꾸밈말 ('(주)소문난순대'의 '주 소'가 '주소'로 읽히지 않게)
    const toks = text.replace(/[^가-힣A-Za-z0-9&\-\s:]/g, ' ').split(/\s+/).filter(w => w &&
      !(w.includes(':') || /^[\d\-.,]+$/.test(w) || (/[가-힣]/.test(w) && /\d/.test(w) && !/[가-힣]*\d+\s*(호점|차점|번가점)$/.test(w) && !/^[가-힣]{2,8}(24|25|365)$/.test(w) &&
        !BRANDS.some(b => /\d/.test(b) && w.toLowerCase().includes(b.toLowerCase())))));   // 범어1호점·이마트24는 남김
    for (let i = 0; i < toks.length; i++) {   // 한 글자만 틀리게 읽은 브랜드 (파리비게뜨 → 파리바게뜨)
      const t = toks[i], b = t.length >= 5 && BRANDS.find(b => b.length === t.length && /^[가-힣]+$/.test(b) && [...b].filter((c, j) => c !== t[j]).length === 1);
      if (b) toks[i] = b;
    }
    while (toks.length && toks[0].length === 1 && !/[가-힣]/.test(toks[0])) toks.shift();
    let s = toks.join(' ');
    if (/^(?:[가-힣]\s)+[가-힣]$/.test(s)) s = s.replace(/\s/g, '');
    const k = s.replace(/\s/g, '');
    if (!SUFFIX_WORDS.some(x => k.endsWith(x)) && !(TRI && /^[가-힣]+$/.test(k) && unknownTri(k) === 0)) {   // 이미 '있을 법한' 이름(○○스토리, ○○유통)은 끝말을 고치지 않음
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
    if (isMeta(text) || (ADDR_LINE.test(text) && /\d/.test(text))) return [0, cleanStore(text)];   // 계산서·테이블 줄. 주소는 번지 숫자가 있음
    const s = cleanStore(text), k = s.replace(/\s/g, '');
    if (k.length < 2 || STORE_STOP.test(k) || STORE_STOP.test(strip(text)) || /사업|번호|번오/.test(k)) return [0, s];
    const han = (k.match(/[가-힣]/g) || []).length, eng = (k.match(/[A-Za-z]/g) || []).length;
    if (han + eng < 2) return [0, s];
    let sc = conf * Math.min(han + eng * 0.5, 10);
    if (STORE_SUFFIX.test(k) || /^[가-힣]{2,8}(24|25|365)$/.test(k)) sc += 5;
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
  const cutLatin = (d, text) => /^[a-z0-9]+$/.test(knorm(d)) && !new RegExp('(?<![A-Za-z])' + [...knorm(d)].join('[\\s().,&\'\\-]*') + '(?![A-Za-z])', 'i').test(text);   // 영문 체인 이름이 다른 영문 낱말의 일부 (COSTCO 속 STCO)
  function chainIn(text) {   // 줄 안에서 가장 긴 체인 이름
    if (!KCH) return null;
    const n = knorm(text);
    for (let len = Math.min(n.length, 20); len >= 3; len--) for (let i = 0; i + len <= n.length; i++) { const d = KCH.get(n.substr(i, len)); if (d && !cutLatin(d, text)) return d; }
    return null;
  }
  function chainStore(texts, best) {   // 머리줄에 체인 이름이 있으면 그 이름(+같은 줄의 'OO점')
    for (const t of texts) {
      if (ADDR_LINE.test(t) || isMeta(t)) continue;   // 주소 줄의 '101호' 같은 것, '테이블: 12' (체인 사전에 '테이블'이라는 가게가 있음)
      const part = t.split(/tel|전화|주소|사업자|대표/i)[0], c = chainIn(part);
      if (!c) continue;
      if (knorm(c).length < 0.5 * knorm(part.replace(/[가-힣A-Za-z0-9]{1,10}점(?=\s|$)/, '')).length) continue;   // 줄의 절반 이상이 체인 이름일 때만 (주식회사 솔밭식당 같은 줄의 일부 낱말은 무시)
      if (best && knorm(best).includes(knorm(c))) return null;   // 이미 체인 이름이 들어 있는 상호(지점명 포함)는 그대로
      const br = new RegExp(c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*') + '\\s*([가-힣A-Za-z0-9]{1,10}점)').exec(t);
      return br ? `${c} ${br[1]}` : c;
    }
    return null;
  }
  // 위쪽에 '계산서'·'테이블' 줄이 있는 영수증인지. s 를 주면 그런 영수증이면서 s 가 품목 이름인지 (PC bill_item 과 같음)
  function billItem(r, texts, s) {
    if (!texts.slice(0, 10).some(isMeta)) return false;
    if (s == null) return true;
    const k = knorm(s); return k.length >= 2 && r.items.some(it => knorm(it.name) === k);
  }
  function pickStore(r, lines, cands, stores) {
    if (r.store_src === 'label' && r.store) return [r.store.replace(/^(.{2,}?)\s+(신협|새마을금고)$/, '$1'), '표기'];   // 영수증 용지 바탕 무늬('신협')가 매장명 줄에 붙어 읽힘
    if (r.store_src === 'tel' && r.store) {   // 처음 보는 가게면 사람 확인을 한 번 거침
      const kb = r.bizOk ? (stores || {})[r.bizNo] : null;
      return kb ? [kb, '사업자번호사전'] : [cleanStore(r.store) || r.store, '전표'];
    }
    const anchor = lines.findIndex(l => HEADER_ANCHOR.test(strip(l.text)));
    let head = lines.slice(0, Math.max(anchor < 0 ? Math.min(6, lines.length) : anchor, 1));
    let top8 = lines.slice(0, 8);
    if (billItem(r, lines.map(l => l.text))) {   // 상호가 안 찍힌 계산서: 품목 줄을 상호로 고르지 않음 (없으면 빈칸으로 두고 확인 요청)
      const no = t => /\d,\d{3}/.test(t) || billItem(r, lines.map(l => l.text), t);
      top8 = top8.filter(l => !no(l.text)); head = head.filter(l => !no(l.text)); cands = cands.filter(c => !no(c.text));
      if (r.store && no(r.store)) r.store = '';
    }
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
      // 스타벅스·우체국처럼 지점이 달라도 사업자번호가 같은 곳: 또렷하게 읽힌 다른 이름이면 사전 이름으로 바꾸지 않음
      const sure = lines.concat(cands).some(l => l.conf >= 0.85 && strip(l.text).includes(strip(best.s)));
      if (kb && sim(best.s, kb) >= 0.4 && !(sure && otherBranch(best.s, kb))) return [kb, best.src + '+사전보정'];
      const ch = chainStore(head.map(l => l.text).concat(cands.map(c => c.text)), best.s);
      if (ch) return [ch, '체인사전'];
      const pool = Object.entries(stores).filter(([b]) => !(r.bizOk && r.bizNo !== b));
      const k2 = pool.sort((x, y) => sim(best.s, y[1]) - sim(best.s, x[1]))[0];
      if (k2 && sim(best.s, k2[1]) >= 0.6 && !otherBranch(best.s, k2[1])) return [k2[1], best.src + '+사전보정'];
      return [best.s, best.src];
    }
    if (r.bizNo && r.bizOk && stores[r.bizNo]) return [stores[r.bizNo], '사업자번호사전'];
    { const ch = chainStore(top8.map(l => l.text).concat(cands.map(c => c.text)), ''); if (ch) return [ch, '체인사전']; }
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
    if (guess && f.store && !billItem(r, lines, f.store) && f.store_p >= (r.store ? 0.95 : 0.5) && sim(f.store, r.store || '') < 0.5 && storeScore(f.store, 1)[0] >= 3) {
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
  // 우리집에서 이미 확인된 상호와 글자 한두 개만 모양이 비슷하게 다르면 그 상호로 맞춤 (울산간절꽃DT점 → 울산간절곶DT점)
  // 길이가 같고, 다른 글자가 2개 이하, 모양 비용 합 2 이하이며, 두 번째로 가까운 상호보다 확실히 가까울 때만
  function snapKnown(r, list) {
    if (!r.store || !list || !list.length) return r;
    const n = x => String(x || '').replace(/\s/g, ''), s = [...n(r.store)];
    if (list.some(k => n(k) === s.join(''))) return r;
    let best = null, second = Infinity;
    for (const k of new Set(list)) {
      const t = [...n(k)]; if (t.length !== s.length || t.length < 5) continue;
      let cost = 0, diff = 0;
      for (let i = 0; i < t.length && cost <= 2; i++) if (s[i] !== t[i]) { diff++; cost += s[i].toLowerCase() === t[i].toLowerCase() ? 0.2 : glyphCost(s[i], t[i]); }
      if (!diff || diff > 2 || cost > 2) continue;
      if (!best || cost < best[0]) { second = best ? best[0] : second; best = [cost, k]; } else second = Math.min(second, cost);
    }
    if (best && second - best[0] >= 0.5) { r.store_read = r.store; r.store = best[1]; r.store_src = '사전보정(확인 상호)'; }
    return r;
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
    if (!r.store || r.dict_hit || /사전|사람확인|주소DB/.test(r.store_src || '')) return r;
    const text = lines.join('\n');
    const n = fixBranch(fixName(r.store, placesOf(text)), text);
    if (n !== r.store) { r.store_read = r.store; r.store = n; r.store_src = '글자보정'; }
    return r;
  }

  // ---------- 상호 종합 판단 (무료, 기기 안에서): 후보를 모두 모은 뒤 증거를 더해 한 곳에서 고름
  // 후보: 지금 고른 상호, '상호/사업자번호/대표' 줄의 앞 칸, 카드 전표의 'OO TID' 앞, 체인 사전과 글자 모양이 비슷한 머리줄, 대표 메뉴로 알아낸 브랜드
  // 증거: 이름표, 체인 사전, 사업자번호·주소 줄과의 거리, 메뉴가 말하는 브랜드와 일치. 벌점: 요청문·광고 문구·품목 줄·대표자 이름
  const MENU_BRAND = [
    ['맘스터치', /싸이버거|싸이순살|싸이플렉스|불싸이|딥치즈버거|휠렛버거|인크레더블버거/],
    ['메가MGC커피', /메가리카노|메가초코|메가에이드/],
    ['지코바치킨', /순살양[념녕]구이|순살소금구이|숯불양념구이|숯불소금구이|뼈양념구이/],
    ['버거킹', /와퍼|콰트로치즈와퍼|몬스터와퍼/],
    ['맥도날드', /빅맥|맥스파이시|상하이버거|맥너겟|맥모닝|맥플러리/],
    ['롯데리아', /데리버거|리아\s*불고기|핫크리스피버거|모짜렐라인더버거/],
    ['교촌치킨', /허니콤보|레드콤보|교촌오리지[날널]|살살치킨/],
    ['BHC', /뿌링클|맛초킹|골드킹|하바네로/],
    ['BBQ', /황금올리브/],
    ['굽네치킨', /고추바사삭|볼케이노|갈비천왕/],
    ['네네치킨', /스노윙/],
    ['처갓집양념치킨', /슈프림양념/],
    ['빽다방', /앗메리카노|빽스치노|원조커피/],
    ['배스킨라빈스', /엄마는외계인|아몬드봉봉|민트초콜릿칩|파인트|패밀리\(?\d/],
    ['스타벅스', /자바\s*칩\s*프라푸치노|돌체\s*콜드\s*브루|슈크림\s*라떼|STARBUCKS/i],
    ['엽기떡볶이', /엽기떡볶이|엽기오뎅/],
    ['서브웨이', /이탈리안\s*비엠티|에그마요|써브웨이클럽|15cm|30cm/],
    ['투썸플레이스', /스트로베리\s*초콜릿\s*생크림|떠먹는\s*스트로베리/],
  ];
  const BAD_STORE = /주세요|넣어|빼\s*주|감사합니다|입니다|하세요|드립니다|되세요|!|^\s*\[(포장|매장|배달)\]|\((ICE|HOT)\)|요청|주문내역|주문번호|대기번호/i;
  let KIDX = null;   // 체인 이름 글자 색인 (비슷한 글자 찾기용, 처음 한 번)
  function chainIndex() {
    if (KIDX || !KCH) return KIDX;
    KIDX = { names: [], post: new Map() };
    for (const [k, d] of KCH) {
      if (k.length < 4 || k.length > 10 || !/^[가-힣]+$/.test(k)) continue;
      const id = KIDX.names.push([k, d]) - 1;
      for (const c of new Set(k)) { let a = KIDX.post.get(c); if (!a) KIDX.post.set(c, a = []); a.push(id); }
    }
    return KIDX;
  }
  function unknownTri(str) { const p = ['^', ...str.replace(/\s/g, ''), '$']; let n = 0; for (let j = 0; j + 3 <= p.length; j++) if (!TRI.has(p.slice(j, j + 3).join(''))) n++; return n; }
  function subCost(a, b) { if (a === b) return 0; const g = glyphCost(a, b); return g <= 1.5 ? g * 0.7 : 1.5; }
  function fuzzyFind(pat, text) {   // text 안에서 pat 과 가장 비슷한 부분 (시작·끝 자유). [거리, 시작, 끝]
    const m = pat.length, n = text.length; let prev = new Array(m + 1), cur = new Array(m + 1), st = new Array(m + 1), pst = new Array(m + 1);
    for (let i = 0; i <= m; i++) { prev[i] = i; pst[i] = 0; }
    let best = [prev[m], 0, 0];
    for (let j = 1; j <= n; j++) {
      cur[0] = 0; st[0] = j;
      for (let i = 1; i <= m; i++) {
        const s = prev[i - 1] + subCost(pat[i - 1], text[j - 1]), d = prev[i] + 1, ins = cur[i - 1] + 1;
        if (s <= d && s <= ins) { cur[i] = s; st[i] = pst[i - 1]; } else if (d <= ins) { cur[i] = d; st[i] = pst[i]; } else { cur[i] = ins; st[i] = st[i - 1]; }
      }
      if (cur[m] < best[0]) best = [cur[m], st[m], j];
      [prev, cur] = [cur, prev]; [pst, st] = [st, pst];
    }
    return best;
  }
  function fuzzyChain(line) {   // 줄 안에 글자 모양이 조금 틀린 체인 이름이 있으면 [체인, 거리, 줄에서 그 부분]
    const X = chainIndex(); if (!X) return null;
    const t = line.replace(/[^가-힣]/g, ''); if (t.length < 3) return null;
    const cnt = new Map();
    for (const c of new Set(t)) for (const id of X.post.get(c) || []) cnt.set(id, (cnt.get(id) || 0) + 1);
    let best = null;
    for (const [id, c] of cnt) {
      const [k, d] = X.names[id];
      if (c < k.length - 2 || c < 3) continue;
      const [dist, s, e] = fuzzyFind(k, t);
      if (dist === 0) { if (!best || best[1] > 0 || k.length > best[3]) best = [d, 0, t.slice(s, e), k.length]; continue; }
      if (dist > Math.min(0.34 * k.length, 2.2)) continue;
      const sc = dist - k.length * 0.05;
      if (!best || sc < best[1] - best[3] * 0.05) best = [d, dist, t.slice(s, e), k.length];
    }
    return best;
  }
  function menuBrand(texts) {
    const all = texts.join('\n');
    for (const [b, re] of MENU_BRAND) if (re.test(all)) return b;
    return '';
  }
  const DOMAINS = { megamart: '메가마트', emart: '이마트', emart24: '이마트24', homeplus: '홈플러스', lottemart: '롯데마트', costco: '코스트코', starbucks: '스타벅스', istarbucks: '스타벅스',
    oliveyoung: '올리브영', daiso: '다이소', daisomall: '다이소', ediya: '이디야커피', gs25: 'GS25', cu: 'CU', lottesuper: '롯데슈퍼', gsretail: 'GS THE FRESH', nobrand: '노브랜드', traders: '트레이더스',
    hanaromart: '하나로마트', nhhanaro: '하나로마트', lotteshopping: '롯데백화점', ehyundai: '현대백화점', shinsegae: '신세계백화점', paris: '파리바게뜨', paris_baguette: '파리바게뜨', twosome: '투썸플레이스',
    megacoffee: '메가MGC커피', mega_mgc: '메가MGC커피', paikdabang: '빽다방', mcdonalds: '맥도날드', burgerking: '버거킹', lotteria: '롯데리아', momstouch: '맘스터치', kyochon: '교촌치킨', bbq: 'BBQ', bhc: 'bhc', ikea: '이케아', abcmart: 'ABC마트' };
  const SURE = 0.93;   // 글자 확신이 이보다 높은 줄은 '비슷한 체인 이름'으로 바꾸지 않음 (처음 보는 가게 '하람치킨'이 '하림치킨'이 되지 않게)
  function decideStore(r, texts, conf) {
    const sureOf = s => { const k = strip(s); return !!conf && k.length >= 2 && texts.some((t, i) => conf[i] >= SURE && strip(t).includes(k)); };
    if (/사전|사람확인/.test(r.store_src || '') || r.dict_hit) return r;
    const lines = texts.map(t => t.replace(/^\s*\[\s*영\s*수\s*증\s*\]+\s*/, '').trim()).filter(Boolean);
    const anchor = lines.findIndex(l => /사\s*업\s*자|(?<!\d)\d{3}\s*-\s*\d{2}\s*-\s*\d{5}(?!\d)/.test(l));   // 사업자번호 줄
    const headN = Math.min(lines.length, Math.max(anchor < 0 ? 6 : anchor + 2, 6), 10);
    const head = lines.slice(0, headN), C = [];
    const add = (s, sc, src) => { s = (s || '').trim(); if (s && /[가-힣A-Za-z]{2,}/.test(s)) C.push({ s, sc, src }); };
    const srcScore = { label: 9, 표기: 9, 전표: 6, 체인사전: 6, 글자보정: 5 };
    add(r.store, r.store ? (srcScore[r.store_src] ?? (/문맥/.test(r.store_src) ? 3.5 : 3)) : 0, r.store_src || '');
    head.forEach((l, i) => {
      if (/\//.test(l) && /\d{3}\s*-\s*\d{2}\s*-\s*\d{5}|\d{2,4}-\d{3,4}-\d{4}/.test(l + ' ' + (lines[i + 1] || ''))) {   // '상호/사업자번호/대표' 줄
        const p = l.split('/')[0].trim(); if (storeScore(p, 1)[0] >= 3) add(cleanStore(p), 7, '상호줄');
      }
      const t = l.match(/^([가-힣A-Za-z0-9()&\s]{2,24}?)\s+TID\s*[:：]/i);   // 카드 전표 'OO TID:'
      if (t && storeScore(t[1], 1)[0] >= 3) add(cleanStore(t[1]), 7, '전표TID');
      const part = l.split(/tel|전화|주소|사업자|대표|TID/i)[0], ph = part.replace(/[가-힣]{2,8}점(?=[\s\d)]|$)/g, '').replace(/[^가-힣]/g, '');
      let fc = !ADDR_LINE.test(l) && !BAD_STORE.test(l) && fuzzyChain(part);
      if (fc && (fc[1] === 0 || fc[2].length !== knorm(fc[0]).length || fc[2].length < 0.6 * ph.length)) fc = null;   // 글자 모양만 틀린 체인 이름 (그대로 있는 체인은 체인사전이 이미 봄)
      if (fc && sureOf(l)) fc = null;
      if (fc && TRI && unknownTri(fc[2]) === 0) fc = null;   // 읽힌 글자가 이미 세상에 있는 이름이면 고치지 않음 (아담식당 → 미담식당 X)
      if (fc) {
        const raw = part.replace(/\s/g, ''), k = raw.indexOf(fc[2]);
        const fixed = k >= 0 ? raw.slice(0, k) + fc[0] + raw.slice(k + fc[2].length) : fc[0];
        const nx = lines[i + 1] && strip(lines[i + 1]).match(/^[^가-힣]*([가-힣]{2,8}점)$/);
        add(cleanStore(nx && !/점$/.test(fixed) ? fixed + ' ' + nx[1] : fixed), 5.5 - 1.5 * fc[1], '체인사전(비슷)');
      }
    });
    for (let i = anchor - 1; i >= Math.max(0, anchor - 2); i--) {   // 사업자번호 줄 바로 위 줄 = 상호 자리 (영수증 배치)
      const l = lines[i]; if (ADDR_LINE.test(l) || BAD_STORE.test(l) || /\d{2,4}-\d{3,4}-\d{4}/.test(l) || /외\s*\d+\s*명|대\s*표/.test(l)) continue;   // 대표자 이름 줄('홍길동 외 1명')은 건너뜀
      const [sc, sv] = storeScore(l.split('/')[0], 1); if (sc >= 3) { add(sv, 5, '사업자줄위'); break; }
    }
    if (anchor >= 0) {   // 사업자번호와 같은 줄 앞부분: '병영점 기아오토큐 홍길동 000-00-00000' → 대표자 이름 빼고, 지점이 앞이면 뒤로
      let p = lines[anchor].split(/(?<!\d)\d{3}\s*-\s*\d{2}\s*-\s*\d{5}|사\s*업\s*자|대\s*표|tel|전화/i)[0].replace(/[^가-힣A-Za-z0-9()&\s]/g, ' ').trim();
      let tk = p.split(/\s+/).filter(Boolean);
      if (tk.length >= 2 && /^[가-힣]{2,3}$/.test(tk[tk.length - 1]) && !STORE_SUFFIX.test(tk[tk.length - 1]) && !(KCH && KCH.has(knorm(tk[tk.length - 1])))) tk.pop();   // 끝의 사람 이름
      const gl = KCH && tk.length === 1 && tk[0].match(/^([가-힣]{2,6}점)([가-힣]{3,})$/);   // 붙어 읽힌 '온산점기아오토큐' → 지점 + 체인 이름
      if (gl && KCH.has(knorm(gl[2]))) tk = [gl[1], gl[2]];
      if (tk.length >= 2 && /^[가-힣]{2,8}점$/.test(tk[0]) && !/점$/.test(tk[tk.length - 1])) tk = tk.slice(1).concat(tk[0]);
      p = tk.join(' ');
      if (p && !BAD_STORE.test(p) && !ADDR_LINE.test(p) && storeScore(p, 1)[0] >= 3) add(cleanStore(p), 5, '사업자줄');
    }
    { const l0 = lines[0] || ''; if (!BAD_STORE.test(l0) && !ADDR_LINE.test(l0) && !/외\s*\d+\s*명/.test(l0)) { const [sc, sv] = storeScore(l0, 1); if (sc >= 3) add(sv, 4, '첫줄'); } }   // 맨 윗줄 = 상호 자리
    for (const l of texts) {   // 영수증에 찍힌 누리집 주소 → 상호 (www.megamart.com → 메가마트)
      let m = l.toLowerCase().replace(/\s/g, '').match(/(?:www\.|https?:\/\/)?([a-z0-9-]{2,20})\.(?:co\.kr|com|kr|net)\b/);
      const w = m ? null : l.toLowerCase().replace(/\s/g, '').match(/^www[.,]?([a-z0-9-]{4,20}?)[.,]?(?:cokr|co\.kr|com)(?![a-z0-9])/);   // 점이 빠지고 읽힌 주소: wwwgsretailcom
      if (w && DOMAINS[w[1]]) m = w;
      if (m && DOMAINS[m[1]]) {   // 머리 줄의 지점 이름을 붙임 ('울산 KTX점 T:1522-3232' → 스타벅스 울산KTX점)
        let br = head.map(l => (l.replace(/\s*\(신\)\s*$/, '').split(/\s*(?:t\s*[:.]|tel|전화|\d{2,4}-\d{3,4})/i)[0].match(/^([가-힣A-Za-z0-9\s]{2,14}점)$/) || [])[1]).find(Boolean);
        if (!br) {   // 읽는 순서가 뒤바뀌어 '점'만 따로 떨어진 경우: '점 T:1522-3232' / '울산간절곶DT' → 울산간절곶DT점
          const k = head.findIndex(l => /^\s*점(?:\s*(?:t\s*[:.]|tel|전화)|\s*$)/i.test(l));
          const nb = k < 0 ? null : [head[k + 1], head[k - 1]].find(x => x && /^[가-힣A-Za-z0-9]{3,12}$/.test(x.replace(/\s+/g, '')) && /[가-힣]{2}/.test(x) && !/점$/.test(x.trim()));
          if (nb) br = nb.replace(/\s+/g, '') + '점';
        }
        add(br ? DOMAINS[m[1]] + ' ' + br.replace(/\s+/g, '') : DOMAINS[m[1]], 6, '누리집'); break;
      }
    }
    const mb = menuBrand(texts);
    if (mb) {
      const br = head.map(l => (strip(l).match(/([가-힣]{2,8}점)(?=\d|$|[A-Za-z(:])/) || [])[1]).find(Boolean);
      add(br ? mb + ' ' + alignToAddress(br, lines) : mb, 5, '메뉴');
    }
    const kn = s => s.replace(/\s/g, '').toLowerCase();
    for (const c of C) {
      if (BAD_STORE.test(c.s)) c.sc -= 6;
      if (/www|\.com|https?:/i.test(c.s)) c.sc -= 6;   // 누리집 주소가 섞인 줄은 상호가 아님
      if (r.items.some(it => it.name && kn(it.name).length >= 2 && !head.some(l => kn(l).includes(kn(it.name))) && (kn(c.s).includes(kn(it.name)) || kn(it.name).includes(kn(c.s))))) c.sc -= 4;   // 품목 이름
      if (mb && kn(c.s).includes(kn(mb))) c.sc += 3;
      if (KCH && chainIn(c.s)) c.sc += 1;
      for (const d of C) if (d !== c && d.src !== c.src && sim(c.s, d.s) >= 0.6) c.sc += 1;   // 다른 길로도 같은 이름
    }
    C.sort((a, b) => b.sc - a.sc);
    const best = C[0];
    if (best && TRI && !/체인|메뉴/.test(best.src) && unknownTri(best.s) > 0 && !sureOf(best.s)) {   // 고른 이름에 세상에 없는 이음이 있으면 체인 이름으로 바로잡기 (손정보쌍 → 손정보쌈)
      const fc = fuzzyChain(best.s), h = best.s.replace(/[가-힣]{2,8}점(?=\s|$)/g, '').replace(/[^가-힣]/g, '');
      if (fc && fc[1] > 0 && fc[1] <= 1 && fc[2].length === knorm(fc[0]).length && fc[2].length >= 0.6 * h.length) {   // 글자 바꿈만, 고친 뒤 더 '있을 법한' 이름일 때만
        const i = best.s.indexOf(fc[2]), t = i >= 0 ? best.s.slice(0, i) + fc[0] + best.s.slice(i + fc[2].length) : '';
        if (t && known(t) >= known(best.s) + 2) best.s = t;
      }
    }
    if (best && best.sc >= 3 && best.s !== r.store) { r.store_rule = r.store; r.store = best.s; r.store_src = '종합:' + best.src; }
    else if (best && best.sc < 3 && r.store && BAD_STORE.test(r.store)) { r.store_rule = r.store; r.store = ''; r.store_src = ''; }
    return r;
  }
  function alignToAddress(branch, lines) {   // '절선하이원점' + 주소 '정선군' → '정선하이원점'
    const addr = lines.filter(l => ADDR_LINE.test(l) || /[가-힣]{2}(?:시|군|구|동|읍|면)/.test(l)).join(' ').replace(/[^가-힣]/g, '');
    for (const L of [3, 2]) {
      const stem = branch.slice(0, L);
      if (addr.includes(stem)) return branch;
      for (let i = 0; i + L <= addr.length; i++) {
        const w = addr.slice(i, i + L); let c = 0; for (let j = 0; j < L; j++) c += w[j] === stem[j] ? 0 : glyphCost(w[j], stem[j]);
        if (c > 0 && c <= 0.8) return w + branch.slice(L);
      }
    }
    return branch;
  }

  // ---------- 합계 종합 판단 (무료): 여러 방법이 낸 합계 후보를 계산으로 확인해서 고름
  // 후보: 합계 이름표 줄의 금액, 공급가+부가세, 품목 합-할인, 여러 번 찍힌 금액, 문맥 모델 답
  // 심판: 공급가+부가세=합계(부가세≈합계/11), 품목 합=합계, 같은 금액이 여러 줄에. 받은 돈·거스름돈·포인트·번호 줄은 후보에서 뺌
  const T_BAD = /포인트|잔여|적립|받은|거스름|잔돈|현금영수증|승인\s*번호|승인no|일련|가맹점?\s*(번호|no)|전화|tel|사업자|카드\s*번호|단가|수량|면세|봉사료|할인|에누리|쿠폰/i;
  function moneysOf(l) {   // '9.000원'·'38. 400' 처럼 점·띄어쓰기로 나뉜 천 단위도 금액으로
    const t = fixNumbers(l).replace(/(\d{1,3})\s?[.:]\s?(\d{3})(?=\s*원|\s*$|\s*[)\]])/g, '$1,$2');   // 34:000 (쉼표를 쌍점으로 읽음, 시각은 쌍점 뒤 두 자리라 해당 없음)
    return numbers(t).filter(n => priceTok(n) && n.value > 0 && (n.comma || n.len >= 3));
  }
  function orderTotal(r, texts) {
    const val = re => { const l = texts.find(x => re.test(strip(x))); if (!l) return null; const ms = numbers(fixNumbers(l)); return ms.length ? Math.abs(ms[ms.length - 1].value) : null; };
    const o = val(/^주문금액/); if (!o) return;
    const net = o + (val(/^배달(?:비|팁|료)/) || 0) - (val(/^할인금액/) || 0);
    if (net > 0 && net !== r.total && texts.some(x => /카드결제|결제금액/.test(strip(x)) && moneysOf(x).some(m => m.value === net))) { r.total_rule = r.total; r.total = net; r.total_src = '주문금액+배달비-할인'; r.totalSure = true; }
  }
  // 은행 창구 전표: '영수증총발행회수:1 국민 은행울산남 052-…' → KB국민은행 울산남, 외화 매입은 원화금액이 합계
  function bankSlip(r, texts) {
    const l = texts.find(x => /발행\s*회\s*수/.test(x) && /은행/.test(x)); if (!l) return;
    const m = l.match(/([가-힣]{2,4})['.,\s]*은행\s*([가-힣]{2,8}(?:\s*\(점\))?)/);
    if (m) { r.store = `${m[1] === '국민' ? 'KB국민' : m[1]}은행 ${m[2].replace(/[()\s]/g, '')}`; r.store_src = '은행전표'; }
    const f = texts.map(x => x.match(/외화금액\s*[A-Z]{3}\s*[\d.,]+\s+([\d,]{4,})\s*$/)).find(Boolean);
    if (f) r.total = +f[1].replace(/,/g, '');
  }
  function negativeTotal(r, texts) {
    if (!(r.total < 0)) return;
    const t = texts.map(strip);
    if (t.some(l => /취소|반품|환불/.test(l) && !/※|교환|영수증|결제카드|이내|지참|가능|불가|방문|고객센터|시에?는|경우|바랍니다|됩니다|합니다/.test(l))) return;   // 진짜 취소·환불 전표는 그대로 (안내 문구는 뺌)
    r.totalSure = false;
    const pay = new Set(), sum = new Set(), sup = [], vat = [];
    texts.forEach((l, i) => {
      const ms = moneysOf(l).map(m => m.value); if (!ms.length) return; const v = ms[ms.length - 1];
      if (/부가세|부가가치세|세액/.test(t[i])) vat.push(v); else if (/공급가|과세물품|과세금액/.test(t[i])) sup.push(v);
      if (/카드|신용|신한|국민|삼성|현대|롯데|하나|비씨|농협|우리|승인금액|결제금액/.test(t[i]) && !/번호|할인|포인트|적립/.test(t[i]) && /\d,\d{3}(?!\d)/.test(l)) pay.add(v);
    });
    for (const a of sup) for (const b of vat) if (Math.abs(b - (a + b) / 11) <= 2) sum.add(a + b);
    const both = [...pay].filter(v => [...sum].some(x => v >= x && v - x <= v * 0.2));
    const pick = both.length === 1 ? both[0] : pay.size === 1 && !sum.size ? [...pay][0] : !pay.size && sum.size === 1 ? [...sum][0] : null;
    if (pick > 0) { r.total_rule = r.total; r.total = pick; r.total_src = '음수 합계 → 카드 승인·세금 확인'; r.totalSure = both.length === 1; }
  }
  function wonTotal(r, texts) {
    const T0 = r.total;
    const won = texts.find(l => /합\s*계|총\s*액|결제금액/.test(l) && /^7\d{4,6}$/.test(l.replace(/\D/g, '')));   // 합계 줄의 숫자를 붙여 보면 7로 시작 ('7 7,800' → 77800)
    if (won && r.total > 0 && won.replace(/\D/g, '') === '7' + String(r.total) && /7\s+7?\s*\d/.test(won)) r.total = +won.replace(/\D/g, '');
    const T = r.total; if (!(T >= 7000) || String(T)[0] !== '7') { return; }
    let n = 0; const P = new Set();
    for (const l of texts) for (const m of moneysOf(l)) {
      if (m.value === T) n++;
      else if (/카드|신용|신한|국민|삼성|현대|롯데|하나|비씨|농협|우리|승인금액|결제금액/.test(strip(l)) && String(m.value).length === String(T).length && String(m.value).slice(1) === String(T).slice(1) && String(m.value)[0] === '1') P.add(m.value);
    }
    if (n > 1 || P.size !== 1) { if (T !== T0) r.total = T0; return; }
    const v = [...P][0]; if (r.supply > 0 && (v < r.supply || T < r.supply * 1.5)) { r.total = T0; return; }
    r.total_rule = T; r.total = v; r.total_src = '원 기호 겹침 → 카드 승인 금액'; r.totalSure = r.supply > 0;
  }
  // 할인 영수증: '총합계 10,960 / 할인 -2,792 / 원단위절사 -8 / 결제금액 8,160' 에서 이름표가 깨져(결제급액) 할인 전 금액을 고른 경우
  function discountTotal(r, texts) {
    const d = +r.discount || 0, T = r.total; if (!(d > 0 && T > d)) return;
    const P = new Map();
    for (const l of texts) { if (!/결제|신용|카드|승인/.test(strip(l)) || /할인|번호|포인트|적립/.test(strip(l))) continue;
      for (const m of moneysOf(l)) { const g = T - d - m.value; if (g >= 0 && g < 10) P.set(m.value, (P.get(m.value) || 0) + 1); } }
    const c = [...P].filter(([, n]) => n >= 2); if (c.length !== 1 || texts.some(l => moneysOf(l).some(m => m.value === T) && /결제|신용|카드|승인/.test(strip(l)) && !/할인/.test(strip(l)))) return;
    r.total_rule = T; r.total = c[0][0]; r.total_src = '합계-할인 = 카드 결제'; r.totalSure = true;
  }
  // 전액 할인된 주차 영수증 등: '영수금액:0' → 0원 (못 찾음이 아님)
  function zeroTotal(r, texts) {
    if (r.total != null) return;
    if (texts.some(l => /^(영수|결제|받을|청구|수납)\s*금\s*액\s*[:：]?\s*0\s*원?\s*$/.test(strip(l)))) { r.total = 0; r.total_src = '0원 영수증'; r.totalSure = true; }
  }
  function decideTotal(r, texts, lm) {
    const out = decideTotal0(r, texts, lm); try { orderTotal(r, texts); } catch (e) {} try { negativeTotal(r, texts); wonTotal(r, texts); } catch (e) {} try { discountTotal(r, texts); zeroTotal(r, texts); } catch (e) {} return out;
  }
  function decideTotal0(r, texts, lm) {
    const lines = texts, k = l => strip(l).toLowerCase(), C = new Map();
    const add = (v, sc, why) => { if (!(v > 0)) return; const c = C.get(v) || { v, sc: 0, why: [] }; c.sc += sc; c.why.push(why); C.set(v, c); };
    const seen = new Map(), sup = [], vat = [];
    lines.forEach(l => {
      const kl = k(l), ms = moneysOf(l); if (!ms.length) return;
      for (const m of ms) seen.set(m.value, (seen.get(m.value) || 0) + 1);
      const v = ms[ms.length - 1].value;
      if (/부가세|부가가치.?세|vat|세액/.test(kl)) { vat.push(v); return; }
      if (/공급가|과세물품|물품\s*[가간]액|과세금액|^금액|^금[액엑]:|^금액:/.test(kl) && !/합계|결제|총/.test(kl)) sup.push(v);
      if (T_BAD.test(kl) && !/결제금액|합계/.test(kl.replace(T_BAD, ''))) return;
      const key = TOTAL_KEYS.find(([w]) => kl.includes(w));
      if (key && !NOT_TOTAL.test(kl)) add(v, key[1] / 2, '이름표:' + key[0]);
    });
    // 이름표 없이 '금 액: 31,819원 부가세: 3,181원' 처럼 한 줄에 둘이 찍힌 카드 전표
    lines.forEach(l => { const m = fixNumbers(l).match(/금\s*[액엑]\s*[:：]?\s*([\d,.]+)\s*원?.*부\s*가\s*세\s*[:：]?\s*([\d,.]+)/); if (m) { const a = +m[1].replace(/\D/g, ''), b = +m[2].replace(/\D/g, ''); if (a && b) { sup.push(a); vat.push(b); } } });
    const free = lines.filter(l => /면세\s*(금액|물품|합계|가액)/.test(k(l))).map(l => { const ms = moneysOf(l); return ms.length ? ms[ms.length - 1].value : 0; }).filter(v => v > 0);
    for (const s of sup) for (const t of vat) {
      const v = s + t; if (!(t > 0 && Math.abs(t - v / 11) <= Math.max(2, v * 0.002))) continue;
      if (free.length) for (const f of free) add(v + f, 6, '공급가+부가세+면세');   // 과세·면세가 섞인 영수증
      else add(v, 6, '공급가+부가세');
    }
    if (!vat.length || ![...C.values()].some(c => c.why.some(w => /공급가/.test(w))))   // 부가세 줄이 깨졌으면: 공급가 × 1.1 과 맞는 금액 (30,910 → 34,000)
      for (const sv of sup) for (const [m] of seen) { const t = m - sv; if (m > sv && Math.abs(t - m / 11) <= Math.max(2, m * 0.002)) add(m, 5, '공급가×1.1'); }
    const net = r.items.reduce((a, it) => a + (+it.amount || 0), 0) - (+r.discount || 0);
    if (r.items.length >= 2 && net > 0 && C.has(net)) { C.get(net).sc += 4; C.get(net).why.push('품목합'); }   // 품목 합은 확인용 (혼자서는 후보가 아님)
    for (const c of C.values()) { const n = seen.get(c.v) || 0; if (n >= 2) { c.sc += Math.min(3, 1.5 * (n - 1)); c.why.push('여러번' + n); } }
    if (lm && lm.total > 0 && C.has(lm.total)) { C.get(lm.total).sc += 1; C.get(lm.total).why.push('문맥'); }
    if (r.total > 0 && C.has(r.total)) { C.get(r.total).sc += 2; C.get(r.total).why.push('규칙'); }
    const best = [...C.values()].sort((a, b) => b.sc - a.sc)[0];
    const cur = r.total > 0 ? (C.get(r.total) || { sc: 0 }).sc : -1;
    const curWhy = r.total > 0 && C.has(r.total) ? C.get(r.total).why : [];
    const checked = best && best.why.some(w => /공급가|품목합/.test(w)) && !curWhy.some(w => /공급가|품목합/.test(w));   // 새 답은 계산으로 확인되고, 지금 답은 확인이 안 될 때만 바꿈
    if (best && best.v !== r.total && checked && best.sc >= cur + 2) {
      r.total_rule = r.total; r.total = best.v; r.total_src = '종합:' + best.why.join('+'); r.totalSure = best.why.some(w => /공급가|품목합/.test(w));
    }
    return r;
  }

  return { bankSlip, glyphCost, decideTotal, decideStore, menuBrand, fuzzyChain, fixStore, fixName, placesOf, setNames, useContext, setChains, groupRows, bendOf, applyCorrections, parse, parseDate, validate, pickStore, headerBottom, storeScore, cleanStore, sim, bizValid, fmt, snapKnown };
})();
if (typeof module !== 'undefined') module.exports = RP;
