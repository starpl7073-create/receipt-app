// 해외 영수증 해석 (PC foreign.py 와 같은 규칙)
//   FP.isForeign(lines)  한글이 거의 없고 해외 통화·영어 합계 낱말이 있으면 true
//   FP.parse(lines)      -> {store, date, time, items[{name, unit, qty, amount}], total, vat, currency, taxId} (원래 통화, 소수 가능)
//   FP.validate(r)       나라 공통 검사 (품목 합계 = 합계, 날짜) — 한국 사업자번호·부가세 검사는 하지 않음
'use strict';
const FP = (() => {
const CUR_MARKS = [
  ['CHF', /\bchf\b|\bsfr\b|\bche-?\s?\d{3}[.\s]\d{3}[.\s]\d{3}/i],   // 스위스(CHF·스위스 사업자번호 CHE-123.456.789): 유로(€) 환산 금액이 같이 찍혀도 프랑이 기본 (2026-12-08)
  ['TRY', /\btoplam\b|\bkdv\b|\bistanbul\b/i],
  ['PHP', /\bphp\b|₱|\bpeso/i], ['USD', /\busd\b|us\$/i], ['JPY', /\bjpy\b|円|¥|￥|合計|税込/i], ['EUR', /\beur\b|€/i],
  ['GBP', /\bgbp\b|£/i], ['THB', /\bthb\b|฿|\bbaht\b/i], ['VND', /\bvnd\b|₫|\bvnđ\b|\bđ\b|\bund(?=\s*\d{1,3}[,.]\d{3})/i], ['CNY', /\bcny\b|\brmb\b|元|合计/i],
  ['TWD', /\btwd\b|\bnt\$/i], ['HKD', /\bhkd\b|hk\$/i], ['SGD', /\bsgd\b|s\$/i], ['AUD', /\baud\b|a\$/i], ['MYR', /\bmyr\b|\brm\s?\d/i],
  ['IDR', /\bidr\b|\brp\.?\s?\d/i], ['MXN', /\bmxn\b|m\.?n\.?\b|méxico|mexico|\bcdmx\b|\brfc\b/i],
  ['CAD', /\bcad\b|\bgst\b[\s\S]{0,40}\bpst\b|c\$|canada|whistler|vancouver|toronto|montreal|calgary|banff|\bb\.?c\.?\s*$|\bbc\s+v\d/im],   // $ 보다 먼저
  ['USD', /\$/],
];
const COUNTRY_HINT = [['PHP', /\btin\b|cebu|manila|makati|quezon|philippines|\bbir\b/i], ['USD', /\bsales tax\b|\btip\b|gratuity/i],
  ['SGD', /singapore|\bgst reg/i], ['THB', /bangkok|thailand/i], ['VND', /vietnam|ha noi|ho chi minh|da nang/i]];
const TOTAL_EN = [[/total\s*amount\s*due|amount\s*due|balance\s*due|grand\s*total|total\s*due|total\s*sales|total\s*a\s*pagar|importe\s*total|zu\s*zahlen|gesamtbetrag|endbetrag|montant\s*total|net\s*[àa]\s*payer|totale\s*complessivo/i, 10], [/\bi?mporto\b/i, 8],
  [/(?<!zwischen)summe\b|\bgesamt\b|\btotale\b/i, 8],   // 독일어 Summe/Gesamt (Zwischensumme=소계 제외), 이탈리아어 Totale
  [/\btotal\b(?!\s*(items?|qty|quantity|savings?|discount|art[ií]culos))/i, 7], [/合\s*計|合计|お会計|total\s*php|tổng\s*cộng|\btoplam\b/i, 9],
  [/通行料金|駐車料金|運賃|付款|实收|应收|合计金额/, 8],
  [/pre-?\s*tip\s*am/i, 5], [/金\s*[額额]|\bamount\b(?!\s*due)|\bimporte\b/i, 6],
  [/zwischensumme|\bsub\s*-?\s*total\b|小\s*[計计]/i, 3]];   // 합계 낱말이 안 읽혔을 때만 (세금 포함 나라는 소계 = 합계인 경우가 많음)
// 합계 낱말이 있어도 합계가 아닌 줄: 받은 돈·거스름·세금 합계 (お預り合計 ¥5,000 을 합계로 잡던 문제)
const NOT_TOTAL = /預\s*り|釣|税\s*合\s*計|消費税|内税|外税|合\s*[計计]\s*点\s*数|\b[o0]\.\s*m[wu]st|ohne\s*mwst|\bexkl|\bexcl\b/i;   // 세금 뺀 금액 줄(SUMME o. MwSt.)도 제외
const TAX_HEAD = /mwst|netto|brutto|\btax\b|\bvat\b|%/i;   // 세금 표 머리줄 (GR MWST TOTAL MWST) — 금액이 같은 줄에 없으면 건너뜀
// 글자 인식이 자주 틀리는 합계 낱말 바로잡기: IOTAL→TOTAL, Tota1→Total, TotalCHF→Total CHF, 전각 숫자·쉼표
const fixOcr = l => l.replace(/[０-９Ａ-Ｚａ-ｚ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/[－‐−]/g, '-').replace(/，/g, ',').replace(/．/g, '.').replace(/￥/g, '¥')
  .replace(/(^|[^A-Za-z])[I1l|]OTAL(?![a-z])/g, '$1TOTAL').replace(/(^|[^A-Za-z])([Tt])ota[1Il](?![a-z])/g, '$1$2otal')
  .replace(/(total)(chf|eur|usd|jpy|gbp)\b/ig, '$1 $2')
  .replace(/(^|[^A-Za-z])([Tt])ota\s+[1Il](?![\w])/g, '$1$2otal').replace(/合\s*(?:[言信]\s*十|十)/g, '合計').replace(/^(\s*)小\s+(?=\d+\s*点)/, '$1小計 ').replace(/回\s*車\s*云/g, '回転').replace(/\b[UV]ND(?=\d)/g, 'VND ').replace(/(^|[^A-Za-z])I?MPORTO\s*(?=EUR)/gi, '$1IMPORTO ').replace(/(^|\s)P(?=\d{1,3}(?:,\d{3})*\.\d{2}(?!\d))/g, '$1₱ ').replace(/(\b\d{1,2}:\d{2})(\d{1,2}\.\d{1,2}\.20\d{2})(?!\d{3})/g, '$1 $2 ')   // 16:4118.3.201681 → 16:41 18.3.2016 81 (시각·날짜가 붙음)
    .replace(/(?<!\d)(20\d{2})\/(0[1-9]|1[0-2])7([0-2]\d|3[01])(?=\s+\d{1,2}:\d{2})/g, '$1/$2/$3')   // 2018/01727 10:45 → 2018/01/27 (빗금을 7로 읽음)
  .replace(/鱼(?=萬)/g, '魚')
  .replace(/(^|[^A-Za-z])([Tt])ota(?=\s+[$:]?\s*\d)/g, '$1$2otal').replace(/\b[UV]NDZ(?=,\d{3})/g, 'VND 2').replace(/回(?:車云|[転车])?寿司/g, '回転寿司')
  .replace(/(円)\s*[（(]税込[）)]\s*$/, '$1').replace(/^(\s*)R[LUI]{1,3}SUTSU\s*RESORT/i, '$1RUSUTSU RESORT')
  .replace(/^(\s*)(?:[盖蓋曾會]\s*十|計\s*十?)\s*(?=[¥\d])/, '$1合計 ');   // 合 이 빠지거나 틀린 합계 줄: 計十 ¥1,968 / 計 ¥539 / 盖十 ¥7,067   // Tota 1, 合 言十·合十 (計가 쪼개짐)
const NOT_ITEM = new RegExp('mwst|\\bust\\b|netto|brutto|\\bbar\\b|gegeben|r[üu]ckgeld|zur[üu]ck|kartenzahlung|ec-?karte|girocard|danke|\\bkasse\\b|beleg|steuer|summe|gesamt|zu zahlen|betrag|tva|espèces|rendu|merci|payment|deliver|sold to|points?\\b|reward|loyalty|signature|g-?cash|maya|paymaya|total|subtotal|sub-total|cash|change|tender|vat|tax|amount|balance|due|discount|tip|gratuity|service charge|\\bcwt\\b|' +
  'number of items|items?:|\\bitem\\s*\\(s\\)|qty|visa|master|card|debit|credit|approval|auth|ref|invoice|receipt|thank|cashier|' +
  'tel|phone|tin|date|time|pos|trans|exempt|zero rated|vatable|sales|or no|sn:|pn:|min:|efectivo|cambio|iva|propina|tarjeta|gracias|' +
  '合\\s*計|小\\s*計|税|お釣|お預|現金|現計|対象|点数|伝票|担当|登録|領収|釣銭|クレジット|預り|お\\s*釣|お\\s*預|現\\s*計|找零|现金|小计', 'i');
const NUM = '-?\\d{1,3}(?:[,\\s]\\d{3})*(?:\\.\\d{1,2})?|-?\\d+(?:\\.\\d{1,2})?';
const MONEY_END = new RegExp('(?<![A-Za-z\\d.,])(' + NUM + ')\\s*(?:[A-Za-z]{1,3}|[€£¥₱$円])?\\s*$');   // 3in1 145.25 의 1 을 금액에 붙이지 않음
const LETTER = /[A-Za-z가-힣ぁ-んァ-ン一-龥]/g, count = (s, re) => (s.match(re) || []).length;
const num = s => { const v = parseFloat(String(s).replace(/[\s,]/g, '')); return isNaN(v) ? null : v; };
const pad = n => String(n).padStart(2, '0');
const NODEC = ['JPY', 'VND', 'IDR', 'KRW', 'TWD', 'CLP'];

function currencyOf(text) {   // 가나가 있는 영수증은 일본 (합계 '合计'·$ 를 잘못 읽어 중국·미국으로 잡던 문제)
  const kana = count(text, /[ぁ-んァ-ヶ]/g) >= 3;
  if (!kana && count(text, /[结账找银计资产费览饺东园务单钱现优惠价]/g) >= 3) return 'CNY';   // 간체자 (중국 영수증의 ¥ 를 엔으로 잡던 문제)
  for (const [c, re] of CUR_MARKS) if (re.test(text)) return kana && (c === 'CNY' || c === 'USD') ? 'JPY' : c;
  if (kana) return 'JPY';
  for (const [c, re] of COUNTRY_HINT) if (re.test(text)) return c;
  return '';
}
function isForeign(lines) {
  const text = lines.join('\n'), han = count(text, /[가-힣]/g), lat = count(text, /[A-Za-z]/g);
  if (han >= 15 && han > lat * 0.15) return false;   // 한국 영수증 (영어 섞인 것 포함)
  const dec = count(text, /\d\.\d{2}\b/g);
  return !!currencyOf(text) || (lat > 40 && dec >= 2) || /[ぁ-んァ-ン一-龥]{4,}/.test(text);
}

const MON = 'janfebmaraprmayjunjulaugsepoctnovdec', MON_ES = { ene: 1, abr: 4, ago: 8, dic: 12 };
const monIdx = s => { s = s.slice(0, 3).toLowerCase(); return MON_ES[s] || (MON.indexOf(s) >= 0 ? MON.indexOf(s) / 3 + 1 : 0); };
// 날짜는 확실한 모양부터 영수증 전체에서 찾음 (2026-12-08):
//   1) 2017年11月21日·2017/11/21  2) 21.03.2016·11/18/2019 (4자리 연도, 시각이 붙어 있어도)
//   3) 2자리 연도 — '날짜' 라벨이 있는 줄 먼저, 주소·전화·번호 줄은 빼고 (오사카 주소 5-1-60 을 2060-01-05 로 읽던 문제)
const DATE_LABEL = /date|datum|data\b|fecha|tarih|日付|利用日|取扱日/i;
const NOT_DATE_LINE = /[区町市村丁番台]|tel|電話|no[.:#]|#|receipt|detail|mersis|ref/i;
const YMD_FIRST = ['JPY', 'CNY', 'TWD', 'KRW'];   // 17/11/22 = 2017년 11월 22일
function date(lines, cur) {
  lines = lines.filter(l => !/\bptu\b|issued|valid\s*unti|accredit|expir|유효기간/i.test(l));   // 필리핀 영수증의 허가증 발급일(PTU Issued:08-15-2024)·카드 유효기간은 거래일이 아님
  const labeled = lines.filter(l => DATE_LABEL.test(l)), rest = lines.filter(l => !DATE_LABEL.test(l) && !NOT_DATE_LINE.test(l));
  for (const [mode, ls] of [[1, lines], [2, lines], [3, labeled], [3, rest], [4, lines], [5, cur === 'JPY' ? lines : []], [6, labeled]]) {
    const r = date1(ls, cur, mode);
    if (r) return r;
  }
  return ['', ''];
}
function date1(lines, cur, mode) {
  for (const l of lines) {
    let y, mo, d, end, m;
    if (mode === 1) {
      m = /(?<!\d)(20\d{2})\s*[.\-/年]\s*(\d{1,2})\s*[.\-/月]\s*(\d{1,2})(?=\d{1,2}:\d{2}|(?!\d))/.exec(l);
      if (!m) continue;
      y = +m[1]; mo = +m[2]; d = +m[3]; end = m.index + m[0].length;
    } else if (mode === 2 || mode === 3) {
      m = mode === 2 ? /(?<!\d)(\d{1,2})[/\-.](\d{1,2})[/\-.](20\d{2})(?=\d{1,2}:\d{2}|(?!\d))/.exec(l)
        : /(?<!\d)(\d{1,2})\/(\d{1,2})\/(\d{2})(?=\d{1,2}:\d{2})/.exec(l) || /(?<!\d)(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2})(?!\d)/.exec(l);
      if (!m) continue;
      let a = +m[1], b = +m[2]; y = +m[3]; end = m.index + m[0].length;
      if (mode === 3 && YMD_FIRST.includes(cur) && b <= 12 && y <= 31) { const yy = a; mo = b; d = y; y = cur === 'JPY' && yy <= 12 ? 2018 + yy : yy; }   // 일본 '6.12.25' = 令和6年
      // 미국·필리핀은 월/일, 그 밖(유럽·중남미·동남아)은 대부분 일/월. 13 이상이면 확정
      else if (a > 12) { d = a; mo = b; } else if (b > 12) { mo = a; d = b; } else if (cur === 'USD' || cur === 'PHP') { mo = a; d = b; } else { d = a; mo = b; }
    } else if (mode === 6) {   // Departure Date 20250226
      m = /date\D{0,3}(20\d{2})([01]\d)([0-3]\d)(?!\d)/i.exec(l);
      if (!m) continue;
      y = +m[1]; mo = +m[2]; d = +m[3]; end = m.index + m[0].length;
    } else if (mode === 5) {   // 일본 두 자리 연도: '25年1月1日', 주차권 '6.12.25' (令和6年 = 2024)
      m = /(?<!\d)(\d{1,2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/.exec(l) || /^\s*(\d{1,2})\.(\d{1,2})\.(\d{1,2})\s*$/.exec(l);
      if (!m) continue;
      y = +m[1]; y = y <= 12 ? 2018 + y : 2000 + y; mo = +m[2]; d = +m[3]; end = m.index + m[0].length;
    } else {
      {
        const M = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|ene|abr|ago|dic)';
        let m2 = new RegExp('(\\d{1,2})[\\s\\-]*(?:de\\s*)?' + M + '[a-z]*\\.?[\\s\\-]*(?:de\\s*)?,?\\s*(20\\d{2}|\\d{2})', 'i').exec(l);
        if (m2) { d = +m2[1]; mo = monIdx(m2[2]); y = +m2[3]; }
        else {
          m2 = new RegExp(M + '[a-z]*\\.?\\s*(\\d{1,2}),?\\s*(20\\d{2}|\\d{2})(?!\\d)', 'i').exec(l);
          if (!m2) continue;
          mo = monIdx(m2[1]); d = +m2[2]; y = +m2[3];
        }
        end = m2.index + m2[0].length;
      }
    }
    if (y < 100) y += 2000;
    if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31 && y >= 2000 && y <= 2100)) continue;
    const TP = /(\d{1,2})\s*[:時]\s*(\d{2})(?:\s*[:分]\s*\d{0,2})?\s*(am|pm)?/i;
    let t = TP.exec(l.slice(end)) || TP.exec(l);
    if (!t) for (const l2 of lines) { t = /time\b[^\d\n]*(?:\d+\s+)?(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?/i.exec(l2) || /hora\b[^\d\n]*(\d{1,2}):(\d{2})/i.exec(l2); if (t) break; }
    let hm = '';
    if (t) { let h = +t[1] % 24; if (t[3] && t[3].toLowerCase() === 'pm' && h < 12) h += 12; hm = `${pad(h)}:${t[2]}`; }
    return [`${y}-${pad(mo)}-${pad(d)}`, hm];
  }
  return null;
}

const SHOP_WORDS = ['pharmacy', 'drugstore', 'drug', 'mart', 'market', 'store', 'shop', 'cafe', 'coffee', 'restaurant', 'grill', 'bakery',
  'hotel', 'foods', 'food', 'kitchen', 'mall', 'supermarket', 'express'];
function storeFromWeb(lines) {   // 상호가 잘려 안 보이면 영수증의 홈페이지 주소로 (www.rosepharmacy.com -> Rose Pharmacy)
  for (const l of lines) {
    const m = /(?:www\.\s*|https?:\/\/\s*)([a-z0-9\-]+)\.(?:com|ph|net|co|org|jp|sg|th|vn|mx)/i.exec(l);
    if (!m) continue;
    let w = m[1].toLowerCase().replace(/-/g, ' ');
    for (const sw of SHOP_WORDS) if (w.endsWith(sw) && w.length > sw.length) { w = w.slice(0, -sw.length) + ' ' + sw; break; }
    return w.split(/\s+/).filter(Boolean).map(x => x[0].toUpperCase() + x.slice(1)).join(' ');
  }
  return '';
}
const STORE_CONT = /^(?:AT|&|AND|OF|THE|CO\.?|INC\.?)?\s*[A-Z][A-Z&'. ]{1,24}$/;
const STORE_STOP_EN = /kasse|welcome|thank|receipt|invoice|official|sales|customer|copy|tax|vat|tin|tel|phone|store\s*#|cashier|order|table|server|guest/i;
// 이름이 로고로만 찍혀 글자로 안 나오는 체인: 영수증에 함께 찍히는 표어·본사 주소·가타카나 이름으로 알아봄 (일반 정보, 영수증에서 배운 것 아님)
const CHAINS = [[/lawson|ローソン|マチの健康ステーション/i, 'LAWSON'], [/ドン\s*[・.]?\s*キホーテ|驚安の殿堂|青葉台\s*2\s*-\s*19\s*-\s*10|目[黒黑]区青葉台|don\s*quijote/i, 'ドン・キホーテ'],
  [/[くく<]\s*ら\s*寿\s*司|kura\s*sushi/i, 'くら寿司'], [/^\s*ル[スツフリ]{1,3}[リソツ]{1,2}[ゾソー]?[ートンツー]{0,2}\s*$/m, 'ルスツリゾート'],
  [/seic[o0e]\s*mart|セイコーマート/i, 'Seicomart'], [/アインズ\s*[&＆]\s*トルペ|\bainz\W?tulpe|ainzotulpe/i, 'アインズ&トルペ'], [/宇佐美|\busam[iu]\b/i, '宇佐美'], [/apollo\s*station/i, 'apollostation'], [/551\s*(?:蓬|ホウライ)/, '551蓬莱'], [/\bnagomi\b/i, 'TAX FREE SHOP 和 NAGOMI'],
  [/\bt?ommy\s*[-.]?\s*[I1]?\s*h[il1]lf[il1]ger/i, 'TOMMY HILFIGER'], [/スシロー|sushiro/i, 'スシロー'], [/吉野家|yoshinoya/i, '吉野家'], [/すき家/, 'すき家'], [/一蘭|ichiran/i, '一蘭'], [/コメダ珈琲/, 'コメダ珈琲店'],
  [/family\s*mart|ファミリーマート/i, 'FamilyMart'], [/7\s*-?\s*eleven|セ[ブフプ]ン\s*[-ー]?\s*イ[レワ][ブフプワ]?ン/i, 'セブン-イレブン'], [/ministop|ミニストップ/i, 'MINISTOP'],
  [/ダ[イィ]コクドラッグ/, 'ダイコクドラッグ'], [/マツモトキヨシ|matsumoto\s*kiyoshi/i, 'マツモトキヨシ'], [/サンドラッグ/, 'サンドラッグ'], [/ココカラファイン/, 'ココカラファイン'],
  [/uniqlo|ユニクロ/i, 'UNIQLO'], [/ビックカメラ|bic\s*camera/i, 'ビックカメラ'], [/ヨドバシ|yodobashi/i, 'ヨドバシカメラ'], [/無印良品|\bmuji\b/i, '無印良品'],
  [/daiso|ダイソー/i, 'DAISO'], [/starbucks|スターバックス|星巴克/i, 'STARBUCKS'], [/für\s*mich\s*und\s*dich/i, 'coop'], [/\bmigros\b/i, 'Migros'], [/\bdenner\b/i, 'Denner'],
  [/autogrill/i, 'Autogrill']];
const SITE_CHAINS = [[/www\.shell\.com|\bshell\s*go\s*\+/i, 'Shell']];
function chain(lines) {
  const head = lines.slice(0, 12).join('\n');
  for (const [re, name] of CHAINS) if (re.test(head)) return name;
  const all = lines.join('\n');   // 맨 아래 누리집 주소로만 알 수 있는 체인 (주유소 운영 회사 이름이 머리에 찍힘)
  for (const [re, name] of SITE_CHAINS) if (re.test(all)) return name;
  return '';
}
const nrm = s => String(s || '').toLowerCase().replace(/[\s'’.\-・·]/g, '');
// 세계 체인·브랜드 사전 (OpenStreetMap name-suggestion-index, BSD-3-Clause, 약 12,500개 이름): 해외 영수증일 때만 불러옴
let BRANDS = null, HIT = '';   // HIT: 이번 영수증 상호를 사전에서 찾았으면 그 항목 (사전 항목별 쓰인 횟수 기록용)
async function loadBrands(url) { if (!BRANDS) try { BRANDS = await (await fetch(url)).json(); } catch (e) { BRANDS = {}; } }
const bnrm = s => String(s || '').replace(/[\s'’`.\-·・,&!()/]/g, '').toLowerCase();
const BRAND_SKIP = /tel|電話|fax|\d{2,4}-\d{2,4}-\d{3,4}|[都道府県市区町村]\S*\d|番地|丁目|stra(ss|ß)e|\bstr\.|\bvia\b|avenue|street|road|www\.|@/i;
function brand(lines) {   // 머리 10줄에서 사전에 있는 브랜드 이름 찾기 (로마자는 낱말 단위, 한중일·한글은 글자 묶음 안에서)
  if (!BRANDS) return null;
  for (let li = 0; li < Math.min(10, lines.length); li++) {
    const l = lines[li];
    if (BRAND_SKIP.test(l) || NOT_STORE.test(l) || /\b(alley|lane|drive|way)\b/i.test(l)) continue;
    const w = l.split(/[^A-Za-z0-9'’&.\-À-ÿ]+/).filter(Boolean);
    for (let n = Math.min(4, w.length); n >= 1; n--) for (let i = 0; i + n <= w.length; i++) {
      const k = bnrm(w.slice(i, i + n).join('')); if (k.length >= 4 && BRANDS[k]) return [BRANDS[k], li];
    }
    for (const run of l.match(/[぀-ヿ一-龥가-힣ー・]{2,}/g) || []) {
      const r = bnrm(run);
      for (let len = Math.min(r.length, 12); len >= 2; len--) for (let i = 0; i + len <= r.length; i++) {
        if (len === 2 && r.length !== 2) continue;
        const k = r.substr(i, len); if (BRANDS[k]) return [BRANDS[k], li];
      }
    }
  }
  return null;
}
const LATIN_NAME = /^[A-Za-z][A-Za-z&'.]+(?:\s+[A-Za-z&'.]+){0,3}$/;
const COMPANY = /(?:株式会社|有限会社|[(（]\s*[株有]\s*[)）]|[㈱㈲])/;
function special(lines) {   // 이름표가 확실한 상호는 브랜드 사전으로 덮지 않음
  for (const l of lines) { const m = STORE_LABEL.exec(l); if (m && count(m[1], LETTER) >= 3) return m[1].trim().replace(/\s{2,}/g, ' '); }
  // 루스츠 리조트(留寿都村) 매장: 큰 로고 → '北海道' → 매장 이름 → 주소 순서. 로고 글자는 못 읽으므로 주소 바로 윗줄을 매장 이름으로
  const a = lines.slice(0, 9).findIndex(l => /北海道.{0,3}田郡留/.test(l)), h = lines.slice(0, 4).findIndex(l => /^[^ぁ-んァ-ヶ一-龥A-Za-z]*[一—ー-]?\s*北海道[^ぁ-んァ-ヶ一-龥A-Za-z]*$/.test(l));
  if (h >= 0 && a > h + 1 && count(lines[a - 1], LETTER) >= 3) return 'ルスツリゾート ' + lines[a - 1].trim();
  const loc = lines.findIndex(l => /^\s*location\s*name\W*$/i.test(l));   // 렌터카 영수증: Location Name 다음 줄
  if (loc >= 0 && count(lines[loc + 1] || '', LETTER) >= 3) return lines[loc + 1].trim();
  return '';
}
function store(lines) {   // 대문자 상호가 두 줄이면 이어 붙임 (THE TRADING POST / AT WHISTLER)
  HIT = '';
  const sp = special(lines);
  if (sp) return sp;
  let s = store1(lines);
  { const o = lines.slice(0, 8).map(l => /operated\s*by\s*:?\s*(.+)$/i.exec(l)).find(Boolean), k = o && nrm(o[1]).replace(/,/g, '');   // 운영 회사 이름이 상호 줄에도 그대로 찍혀 있으면 그 줄이 상호 (위의 로고 조각 'REATIVE' 대신)
    const hit = k && k.length >= 5 && lines.slice(0, 6).find(l => !/operated\s*by/i.test(l) && nrm(l).replace(/,/g, '') === k);
    if (hit) s = hit.trim(); }
  const c = chain(lines);
  HIT = '';
  if (c && !(s && nrm(s).startsWith(nrm(c)))) { HIT = 'chain:' + c; return c; }
  const b = brand(lines);
  const si = s ? lines.findIndex(l => l.includes(s)) : 99;   // 사전 브랜드는 고른 상호 줄 바로 아래까지만 (아래 품목 줄의 'Bento' 등 무시)
  if (b && b[1] <= (si < 0 ? 99 : si + 1) && !(s && (bnrm(s).includes(bnrm(b[0])) || bnrm(b[0]).includes(bnrm(s))))) { HIT = 'brand:' + b[0]; return b[0]; }
  // 일본·중국 영수증: 첫 줄이 한자 잡티/로고이고 바로 아래 줄이 로마자 상호면 로마자 상호 (RUSUTSU RESORT, KiTa Curry)
  if (s && !/[A-Za-z]/.test(s) && count(s, /[一-龥ぁ-ヿ]/g) <= 4) {
    const i = lines.slice(0, 6).findIndex(l => l.includes(s));
    for (const l of lines.slice(i + 1, i + 3).map(x => x.trim())) if (LATIN_NAME.test(l) && count(l, /[A-Za-z]/g) >= 4 && !STORE_STOP_EN.test(l) && !/free|total|no\b/i.test(l)) return l;
  }
  if (s && /^[A-Z0-9&'. ]+$/.test(s)) {
    const i = lines.slice(0, 6).findIndex(l => l.includes(s)), nx = i >= 0 && lines[i + 1] ? lines[i + 1].trim() : '';
    if (nx && STORE_CONT.test(nx) && !STORE_STOP_EN.test(nx) && nx.split(/\s+/).length <= 3) s = `${s} ${nx}`;
  }
  return s;
}
const STORE_LABEL = /(?:加盟店名|merchant\s*name|t[eê]n\s*[dđ][oô]n\s*v[iị])\s*[:：]?\s*(.+)$/i;   // 카드 전표: '加盟店名 JINAIR SALES JAPAN'
const NOT_STORE = /様\s*$|領\s*[収收]\s*[証证書书]|card\s*net|[fi]?inanc?[a-z]*\s*ga|^\s*r\s*e\s*c\s*e\s*i\s*p\s*t|現・チ・ク|payment\s*has|received|^\s*amount\b|american\s*e?x?press|unionpa|mastercard|diners\s*club|\bjcb\b|^\s*merchant\s*$|定休日|営業時間|https?:|検索|車両番号|^\s*領\s*収|^\s*paid\s*$|\bgmo\b|financial\s*ga|^\s*welcome\b|结账单|guest\s*copy|merchant\s*no|お買い?上げ|ありがと|[輸輪]出確認|返品|お取替|できません|。\s*$|please|keep your|receipt|thank|welcome|売上票|お客様控|クレジット|ご利用|専門店\s*$|ステーション\s*$|^carta|acquisto|^scontrino/i;   // 업종 표어(牛カツ専門店), 이탈리아 카드 전표 제목(CARTA ... ACQUISTO)   // 머리에 찍힌 안내문·전표 제목
function store1(lines) {
  for (const l of lines) { const m = STORE_LABEL.exec(l); if (m && count(m[1], LETTER) >= 3) return m[1].trim().replace(/\s{2,}/g, ' '); }
  for (let l of lines.slice(0, 6)) {
    if (NOT_STORE.test(l)) continue;
    l = l.replace(/\s*(?:tel\s*[:.]?\s*)?\d{2,4}[-‐]\d{2,4}[-‐]\d{3,4}\s*$/i, '');   // 상호 뒤에 붙은 전화번호 (…のお店フラム023-665-0066)
    if (/\b(min|sn|tr#|tin|invoice|cashier|or no|pos|rfc)\b|^\W*[A-Z]{1,4}\s*[#:]/i.test(l) || count(l, /\d/g) > count(l, /[A-Za-z]/g)) continue;
    let s = l.replace(/operated\s*by:?.*?\b(inc|corp|corporation|ltd|co|llc)\b\.?,?/i, ' ').replace(/^[\s*\-=#,]+|[\s*\-=#,]+$/g, '');
    if (/operated by|branch|avenue|street|st\.|road|rd\.|blvd|\bcity\b|\btel\b|phone|\btin\b|\bvat\b|\breg\b|\d{3}-\d{3}|calle|col\.|c\.p\.|sucursal|北海道(?!\s*[一-龥]{1,4}\s*$)|東京都|大阪府|[都道府県市町村区]\S*\d|番地|丁目|〒|登録番号|納品書|領収|credit card|sales slip/i.test(s)) continue;
    if (count(s, LETTER) >= 3) {
      const nx = (lines[lines.findIndex(x => x.includes(s)) + 1] || '').trim();
      if (s === '回転寿司' && /^[ァ-ヶー]{3,10}$/.test(nx)) return s + nx;   // 업종 이름 다음 줄이 진짜 이름
      return s.replace(/\s{2,}/g, ' ');
    }
  }
  for (const l of lines) if (COMPANY.test(l)) {   // 머리에 이름이 없으면 (주)○○ 줄: 택시·주차장 영수증은 회사 이름이 맨 아래
    const s = l.replace(/(株式会社|有限会社).*$/, (m, c, i) => i > 1 ? '' : m).replace(COMPANY, '').replace(/本社.*$/, '').trim();
    if (count(s, LETTER) >= 3 && !/\d{3}/.test(s)) return s;
  }
  return storeFromWeb(lines);
}
// 소수점 없는 통화(엔 등)는 '17.280' 의 점이 천 단위 → 17,280 (점을 소수점으로 읽어 17.28 이 되던 문제)
const clean = (l, nodec) => (nodec ? l.replace(/(\d)\.(\d{3})(?!\d)/g, '$1,$2') : l)
  .replace(/(\d),(\d{2})(?![\d,])/g, '$1.$2').replace(/(\d),\s+(\d{3})(?!\d)/g, '$1,$2').replace(/(\d)\s*\.?-\s*$/, '$1');   // ￥2,350- / ¥66,500.-

// 합계를 못 찾았거나 앞뒤가 안 맞을 때 영수증 안의 다른 금액으로 되짚기 (2026-12-15, 실제 영수증 80장 검사에서 나온 원인)
const key = v => String(v).replace('.', '');
const lineNum = l => { const m = MONEY_END.exec(l.replace(/[)）]\s*$/, '')); return m ? num(m[1]) : null; };
const near = (a, b) => Math.abs(a - b) < 0.011;
function fixTotal(lines, total, cur) {
  const pick = re => { const l = lines.find(x => re.test(x) && lineNum(x) > 0); return l ? lineNum(l) : null; };
  const net = pick(/net\s*total|\bsub\s*-?\s*total\b/i), tip = pick(/^\W*t[i1]p\b/i);
  if (net && tip) {   // 소계 + 팁 = 합계: $ 를 9 로 읽은 9149.38, 잘려 읽힌 38
    const w = Math.round((net + tip) * 100) / 100;
    if (total == null || total < net || (!near(total, w) && key(total).endsWith(key(w)))) return w;
  }
  if (cur === 'JPY' && total) {
    const sub = pick(/小\s*[計计]/), tax = pick(/税\s*[額额]/);
    if (sub && tax && sub + tax > total && key(sub + tax).endsWith(key(total)) && near(tax, Math.floor(sub * 0.1))) return sub + tax;   // 1,760 의 앞자리가 빠져 760
    const all = new Set(lines.map(lineNum).filter(v => v > 0));   // 줄이 밀려 세금이 합계 줄에 온 경우: 1,637 + 163 = 1,800
    for (const b of all) if (b > total * 9 && all.has(b - total) && (Math.abs(total - b / 11) <= 1 || Math.abs(total - b * 8 / 108) <= 1)) return b;
  }
  if (total != null) return total;
  for (let i = 1; i < lines.length; i++) if (/(?:通行|駐車)料金|運賃/.test(lines[i]) && lineNum(lines[i]) == null && /^\s*[\d,]+\s*$/.test(lines[i - 1])) return num(lines[i - 1]);   // 금액이 이름표 윗줄로 읽힘
  // 통화 표시가 붙은 금액: 하나뿐이거나(표·카드 전표), 두 번 이상 찍힌 가장 큰 금액
  const seen = new Map(), re = new RegExp('(?:[¥$€]|' + cur + ')\\s*(' + NUM + ')(?![\\d.,]*\\d)|(?<![\\d.,])(' + NUM + ')\\s*円', 'ig');
  for (const l of lines) {
    if (/預\s*り|[釣药]|税|change|cash|change|zur[üu]ck/i.test(l)) continue;
    for (const m of l.matchAll(re)) { const v = num(m[1] || m[2]); if (v > 0) seen.set(v, (seen.get(v) || 0) + 1); }
  }
  if (seen.size === 1) return [...seen.keys()][0];
  const twice = [...seen].filter(([, n]) => n >= 2).map(([v]) => v), mx = Math.max(0, ...seen.keys());
  return twice.includes(mx) ? mx : null;
}

function parse(rawLines) {
  const fixed = rawLines.map(fixOcr), cur = currencyOf(fixed.join('\n')) || 'USD';
  const lines = fixed.map(l => clean(l, NODEC.includes(cur))), text = lines.join('\n');
  const r = { store: store(lines), items: [], total: null, vat: null, discount: 0, currency: cur, taxId: '', foreign: true };
  r.dict_hit = HIT;
  [r.date, r.time] = date(lines, cur);
  const tm = /\b(?:tin|rfc|vat\s*reg[^:]*|gst\s*reg[^:]*|abn)\s*[:#]?\s*([\dA-Z\-]{9,})/i.exec(text);
  if (tm) r.taxId = tm[1];
  let best = null;   // 합계: 가장 강한 합계 낱말 줄의 마지막 금액
  lines.forEach((l, i) => {
    if (NOT_TOTAL.test(l)) return;
    if (!MONEY_END.exec(l) && TAX_HEAD.test(l)) return;
    if (cur === 'CHF' && /\beuro?\b|€/i.test(l) && !/chf/i.test(l)) return;   // 스위스 영수증의 유로 환산 합계
    const noTax = /税\s*[抜技拔]/.test(l);
    for (const [re, wt] of TOTAL_EN) {
      const w0 = noTax ? 2 : wt;   // 세금 뺀 합계(税抜合計)는 다른 합계가 전혀 없을 때만
      if (!re.test(l)) continue;
      const same = MONEY_END.exec(l) || new RegExp('(?:合\\s*計|\\btotal\\b)\\s*[:：]?\\s*[¥$]?\\s*(' + NUM + ')(?=\\s+[^\\d\\s][^\\d]*$)', 'i').exec(l)
        || new RegExp('合\\s*計\\s*[:：]?\\s*¥\\s*(' + NUM + ')(?=\\s*[(（]?\\s*¥)').exec(l);   // 合計 ¥539 ¥39) : 뒤 ¥는 괄호 속 소비세   // 금액 뒤 잡티(合計 2,730 担)
      const nx = i + 1 < lines.length && !/預\s*り|釣/.test(lines[i + 1]) ? lines[i + 1] : '';   // 다음 줄이 받은 돈·거스름(お預り 5,000)이면 합계로 쓰지 않음
      const mm = same || (nx && (!/[A-Za-z]{3}/.test(nx) || /\d\s*円/.test(nx)) ? MONEY_END.exec(nx) : null);
      const w = same ? w0 : w0 - 0.5;   // 금액이 다음 줄에 있는 것보다 같은 줄에 있는 합계를 믿음 (세금 표 머리줄 TOTAL 아래 숫자 줄)
      let v = mm ? num(mm[1]) : null;
      if (same) {   // 같은 줄 금액들: 끝에 붙은 한 자리 잡티(3,552 7)는 버리고, 소계 줄은 가장 큰 금액(小計本体¥5,004/総額¥5,004 ¥87)
        const all = (l.match(new RegExp('(?<![A-Za-z\\d.,])(?:' + NUM + ')(?![\\d])', 'g')) || []).map(num).filter(x => x != null && x > 0);
        if (all.length >= 2 && v != null && v < 10 && Number.isInteger(v) && all[all.length - 2] >= 100) v = all[all.length - 2];
        if (w0 === 3 && all.length) v = Math.max(...all);
      }
      if (v && v > 0 && (!best || w > best[0] || (w === best[0] && i > best[2]))) best = [w, v, i];
    }
  });
  if (best) r.total = best[1];
  for (const l of lines) {   // 봉사료(SERVICE CHARGE 250.00): 품목 합계 + 봉사료 = 합계 검산에 씀, 식당 표시
    if (!/service\s*charge|s\.\s*charge|봉사료/i.test(l)) continue;
    const mm = MONEY_END.exec(l); if (mm && num(mm[1])) { r.service = num(mm[1]); break; }
  }
  if (r.service || lines.some(l => /\btable\s*\d|order\s*:\s*table|#\s*customer|\bpax\b|テーブル|桌/i.test(l))) r.dine_in = true;
  if (r.total != null) {   // 합계 금액이 몇 줄에 찍혔는지 (합계·결제·카드 줄에 같은 금액이 또 있으면 검산 대신 씀)
    const re = new RegExp('(?<![\\d.,])(?:' + NUM + ')(?![\\d])', 'g');
    r.total_seen = lines.filter(l => (fixOcr(l).match(re) || []).some(x => num(x) === r.total)).length;
  }
  // 합계 앞자리가 빠진 경우(1,630 → 630): 소계 금액이 합계 숫자로 끝나고 더 크면 소계를 씀
  if (best && best[0] > 3) for (const l of lines) {
    if (!/小\s*計|zwischensumme|\bsub\s*-?\s*total\b/i.test(l)) continue;
    const mm = MONEY_END.exec(l), s = mm ? num(mm[1]) : null;
    if (s && s > r.total && String(s).replace('.', '').endsWith(String(r.total).replace('.', ''))) { r.total = s; break; }
  }
  r.total = fixTotal(lines, r.total, cur);
  for (const l of lines) {   // 과세 금액 줄 (필리핀 VATable Sales): 품목이 없을 때 과세 금액 + 세금 = 합계로 검산
    if (!/vat\s*-?\s*able\s*sales?/i.test(l)) continue;
    const mm = MONEY_END.exec(l); if (mm && num(mm[1]) != null) { r.supply = num(mm[1]); break; }
  }
  for (const l of lines) {   // 세금 줄 (면세·과세대상·영세율 줄은 제외)
    if (/\b(vat|tax|gst|iva|mwst|ust|tva)\b/i.test(l) && !/exempt|vatable|zero[- ]?rated|\breg\b|\btin\b|incl/i.test(l) && !/\d\s*[×xX*]\s*\d/.test(l)) {
      const mm = MONEY_END.exec(l); if (mm && num(mm[1]) != null) { r.vat = num(mm[1]); break; }
    }
  }
  const nodec = NODEC.includes(cur);
  let prev = '', prevIsName = false;
  for (const l of lines) {
    // 일본식: '@단가 x 수량 금액'
    const jq = new RegExp('[@＠]\\s*¥?\\s*(' + NUM + ')\\s*[x×Xｘ]\\s*(\\d{1,4})\\s*[コ点個]?\\s*¥?\\s*(' + NUM + ')').exec(l) ||
               new RegExp('¥\\s*(' + NUM + ')\\s*[x×]\\s*(\\d{1,4})\\s+¥?\\s*(' + NUM + ')').exec(l);
    if (jq) {
      const unit = num(jq[1]), qty = num(jq[2]), amt = num(jq[3]);
      if (unit && qty && amt && Math.abs(unit * qty - amt) < 0.01 * amt + 1) {
        let nm = l.slice(0, jq.index).replace(/^[\s.:*]+|[\s.:*]+$/g, '');
        nm = count(nm, /[A-Za-zぁ-んァ-ン一-龥ｦ-ﾟ]/g) >= 2 ? nm : prev;
        if (nm) { r.items.push({ name: nm, unit, qty, amount: amt }); prev = ''; prevIsName = false; continue; }
      }
    }
    // 일본식: 이름 줄 다음에 '수량 금액' 만 있는 줄
    const jn = new RegExp('^\\s*(\\d{1,3})\\s+¥?\\s*(' + NUM + ')\\s*[^\\d\\s]?\\s*$').exec(l);
    if (jn && prev) {
      const qty = num(jn[1]), amt = num(jn[2]);
      if (qty && amt && amt >= qty) { r.items.push({ name: prev, unit: Math.round(amt / qty * 100) / 100, qty, amount: amt }); prev = ''; prevIsName = false; continue; }
    }
    // POS 표: 수량 단가 금액
    const q3 = new RegExp('(?<![\\d.,])(\\d{1,4})\\s+(' + NUM + ')\\s+(' + NUM + ')\\s*[A-Za-z]{0,2}\\s*$').exec(l);
    if (q3) {
      const qty = num(q3[1]), unit = num(q3[2]), amt = num(q3[3]);
      if (qty && unit && amt && q3[3].includes('.') && Math.abs(qty * unit - amt) < 0.01 * amt + 0.01) {
        let nm = l.slice(0, q3.index).replace(/^[\s.:*]+|[\s.:*]+$/g, '');
        nm = count(nm, /[A-Za-z]/g) >= 3 ? nm : prev;
        if (nm) { r.items.push({ name: nm, unit, qty, amount: amt }); prev = ''; continue; }
      }
    }
    // 이름 다음 줄 '수량 @ 단가 금액' (@를 0/O로 읽어도)
    const q = new RegExp('(\\d+(?:\\.\\d+)?)\\s*(?:[A-Za-z]{0,6})?\\s*(?:[@x×]|\\s[0Oo]\\s)\\s*(' + NUM + ')\\s+(' + NUM + ')').exec(l);
    if (q && prev) {
      const qty = num(q[1]), unit = num(q[2]), amt = num(q[3]);
      if (qty && unit && amt && Math.abs(qty * unit - amt) < 0.05 * amt + 0.01) { r.items.push({ name: prev, unit, qty, amount: amt }); prev = ''; continue; }
    }
    // '이름 ... 금액'
    let mm = MONEY_END.exec(l);
    const name = mm ? l.slice(0, mm.index).replace(/^[\s.:*]+|[\s.:*]+$/g, '') : '';
    if (mm && nodec) {
      const v = mm[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (!new RegExp('[¥￥₫]\\s*' + v + '|' + v + '\\s*[円内外]').test(l)) mm = null;   // 소수점 없는 통화는 ¥/円 표시가 붙은 금액만
    }
    if (mm && /20\d{2}\s*[年/\-.]|\d{1,2}:\d{2}/.test(l)) mm = null;
    if (mm && count(name, LETTER) >= (nodec ? 2 : 3) && !NOT_ITEM.test(l) && (mm[1].includes('.') || nodec)) {
      r.items.push({ name: name.replace(/^\d+\s+|[¥￥$€£₱฿₫]\s*$/g, '').trim(), unit: null, qty: 1, amount: num(mm[1]) });
      prev = ''; continue;
    }
    const letters = count(l, /[A-Za-zぁ-んァ-ン一-龥ｦ-ﾟ]/g), digits = count(l, /\d/g);
    if (!NOT_ITEM.test(l) && letters >= 2 && letters >= digits * 0.5 && !/item\s*no|description|descripci[oó]n/i.test(l)) {
      const nm = l.replace(/^[\s*]+|[\s*]+$/g, '');
      prev = prevIsName && prev.length < 40 ? prev + nm : nm;   // 이름이 두 줄로 나뉜 경우 이어 붙임
      prevIsName = true;
    } else prevIsName = false;
  }
  return r;
}

function validate(r) {
  const c = [], money = n => Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 });
  if (r.total == null) c.push(['bad', '합계 금액을 찾지 못함', 'noTotal']);
  else if (!r.items.length) {   // 품목이 없으면 합계를 검산할 수 없음: 과세 금액 + 세금 = 합계일 때만 확인된 것으로 봄 (Shell ₱92 잘못 통과)
    if (r.supply != null && r.vat != null && Math.abs(r.supply + r.vat - r.total) < 0.015) c.push(['ok', `과세 금액 ${money(r.supply)} + 세금 ${money(r.vat)} = 합계`, 'supplyOk']);
    else if ((r.total_seen || 0) >= 2) c.push(['ok', `합계 ${money(r.total)} 가 결제·합계 줄 ${r.total_seen}곳에서 같음`, 'totalTwice']);
    else c.push(['bad', '품목이 없어 합계를 검산하지 못함', 'noItems']);
  }
  else {
    const s = Math.round(r.items.reduce((a, it) => a + (+it.amount || 0), 0) * 100) / 100;
    // 세금이 따로 붙는 나라(미국 등)는 품목 + 세금 = 합계
    const sv = r.service || 0, ok = [0, sv].some(x => Math.abs(s + x - r.total) < 0.015 || (r.vat != null && Math.abs(s + x + r.vat - r.total) < 0.015));   // 봉사료 포함
    c.push(ok ? ['ok', `품목 합계 ${money(s)}${sv ? ` + 봉사료 ${money(sv)}` : ''} = 합계 ${money(r.total)}`, 'sumOk', [s, r.total]] : ['bad', `품목 합계 ${money(s)} ≠ 합계 ${money(r.total)}`, 'sumBad', [s, r.total]]);
  }
  if (!r.store) c.push(['bad', '가맹점 이름 없음', 'noStore']);   // 상호 없이 '통과'시키지 않음
  if (!r.date) c.push(['bad', '날짜 없음', 'noDate']);   // 날짜 없이 '통과'시키지 않음 (날짜를 못 읽은 영수증이 통과로 나감)
  else { const t = new Date(), td = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; if (r.date > td) c.push(['bad', `날짜 ${r.date} 가 미래`, 'future', [r.date]]); }
  return c;
}

return { isForeign, parse, validate, currencyOf, loadBrands };
})();
if (typeof module !== 'undefined') module.exports = FP;
