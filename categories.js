// 지출 카테고리 자동 분류 (PC categories.py 와 같은 규칙)
'use strict';
const CAT = (() => {
const CATEGORIES = ["식비", "카페·간식", "장보기", "생활용품", "교통·차량", "주거·통신", "의료·건강", "쇼핑", "문화·여가", "교육·도서", "경조사·선물", "우편·배송", "보험", "기타"];
const ACCOUNT_MAP = {"식비": "복리후생비", "카페·간식": "복리후생비", "장보기": "복리후생비", "생활용품": "소모품비", "교통·차량": "여비교통비", "주거·통신": "통신비", "의료·건강": "복리후생비", "쇼핑": "소모품비", "문화·여가": "복리후생비", "교육·도서": "교육훈련비", "경조사·선물": "기업업무추진비", "우편·배송": "운반비", "보험": "보험료", "기타": "잡비"};
const ITEM_RULES = [
  ["보험", new RegExp("보험료|자동차보험|실손보험|생명보험|화재보험|여행자보험", 'i')],
  ["경조사·선물", new RegExp("화환|축의|조의|근조|꽃다발|선물세트|상품권", 'i')],
  ["우편·배송", new RegExp("등기|택배|우편|소포|익일특급|퀵서비스|배송비", 'i')],
  ["교통·차량", new RegExp("휘발유|경유|LPG|주유|충전|주차|세차|통행료|하이패스|택시|요소수|엔진오일", 'i')],
  ["의료·건강", new RegExp("진료|처방|조제|약$|정$|캡슐|시럽|파스|밴드|마스크|소독|연고|비타민|영양제|타이레놀|판콜|게보린", 'i')],
  ["식비", new RegExp("해장국|곰탕|설렁탕|감자탕|어탕|쭈꾸미|주꾸미|불고기|곱창|막창|닭갈비|수육|전골|비빔밥|쌈밥|밀면|국수|아구찜|제육|버거|치킨|피자|도시락|김밥|라면|우동|국밥|찌개|(?:^|[^사설])탕$|백반|정식|덮밥|볶음밥|짜장|짬뽕|탕수육|돈까스|돈가스|초밥|회$|삼겹|갈비|불고기|족발|보쌈|떡볶이|순대|샌드위치|샐러드|파스타|스파게티|스테이크|냉면|칼국수|만두|세트|식사|정식|배달비|배달팁|공기밥|명태찜|해물찜|갈비찜|찜닭|코다리|부추전|파전|김치전|감자전|녹두전|모둠전", 'i')],
  ["카페·간식", new RegExp("커피|아메리카노|라떼|카푸치노|에스프레소|칸타타|티오피|TOP|바리스타|프라푸치노|스무디|에이드|주스|쥬스|음료|생수|아이시스|삼다수|제주|탄산|콜라|사이다|펩시|환타|밀크티|녹차|홍차|우유|요구르트|요거트|아이스크림|빙수|과자|스낵|초콜릿|초코|사탕|젤리|껌|빵|케이크|쿠키|도넛|마카롱|와플|붕어빵", 'i')],
  ["장보기", new RegExp("계란|달걀|쌀$|두부|콩나물|양파|대파|감자|고구마|당근|배추|김치|돼지|소고기|닭고기|정육|생선|고등어|과일|사과|바나나|딸기|귤|포도|채소|야채|햄$|소시지|참치|식용유|간장|고추장|된장|설탕|소금|밀가루", 'i')],
  ["생활용품", new RegExp("종이컵|컵$|휴지|화장지|키친타올|물티슈|세제|섬유유연제|락스|주방|수세미|랩$|호일|지퍼백|비닐|봉투|쓰레기|건전지|배터리|전구|형광등|칫솔|치약|샴푸|린스|바디|비누|면도|생리대|기저귀|공구|드라이버|스크류|나사|볼트|너트|와샤|못$|몰딩|테이프|가위|칼$|커터|접착|본드|실리콘|철물|페인트", 'i')],
  ["교육·도서", new RegExp("도서|책$|교재|문제집|노트|공책|볼펜|연필|샤프|지우개|파일|클립|포스트잇|A4|복사지|토너|잉크|수강", 'i')],
  ["주거·통신", new RegExp("관리비|전기요금|가스요금|수도요금|통신요금|휴대폰요금|인터넷요금|요금제", 'i')],
  ["문화·여가", new RegExp("입장|관람|영화|티켓|숙박|객실|노래방|볼링|당구|PC방|헬스|수영|골프", 'i')],
  ["쇼핑", new RegExp("티셔츠|셔츠|바지|청바지|자켓|코트|신발|운동화|양말|가방|지갑|모자|화장품|립|파운데이션|이어폰|충전기|케이블", 'i')]
];
const TYPE_RULES = [
  ["보험", new RegExp("손해보험|생명보험|화재보험|해상보험|손보$|생명$|보험료", 'i')],
  ["카페·간식", new RegExp("커피|카페|제과|베이커리|빵|디저트|아이스크림|음료|떡(?!볶)|도넛|와플|빙수|차\\s?전문", 'i')],
  ["식비", new RegExp("떡볶이|해장국|곰탕|설렁탕|감자탕|어탕|쭈꾸미|주꾸미|불고기|곱창|막창|닭갈비|칼국수|국수|밀면|밥집|음식|식당|한식|중식|일식|양식|분식|치킨|피자|햄버거|버거|패스트푸드|주점|호프|포차|고기|구이|국밥|면옥|반점|김밥|도시락|뷔페|횟집|초밥|족발|보쌈|찜|탕|레스토랑|키친|푸드", 'i')],
  ["의료·건강", new RegExp("약국|의원|병원|치과|한의원|의료|보건|검진|안과|피부과|정형외과|내과|이비인후과|소아과|요양", 'i')],
  ["교통·차량", new RegExp("주유|충전소|주차|세차|자동차|오토큐|블루핸즈|스피드메이트|카센터|정비|타이어|택시|렌터카|운송", 'i')],
  ["우편·배송", new RegExp("우체국|우편|택배|물류|퀵", 'i')],
  ["교육·도서", new RegExp("학원|교습|교육|서점|문고|도서|문구|독서실|스터디", 'i')],
  ["문화·여가", new RegExp("숙박|호텔|모텔|펜션|리조트|여행|영화|극장|노래|코인|PC방|피씨방|볼링|당구|스포츠|헬스|피트니스|수영|골프|요가|필라테스|공연|전시|놀이|키즈카페|오락", 'i')],
  ["장보기", new RegExp("슈퍼|마트|유통$|식료품|정육|축산|수산|청과|과일|채소|반찬|농협|하나로|식자재|시장", 'i')],
  ["생활용품", new RegExp("철물|공구|건축자재|건재|생활용품|잡화|다이소|인테리어|페인트|조명|세탁|청소", 'i')],
  ["쇼핑", new RegExp("의류|옷|신발|가방|패션|잡화점|전자|가전|휴대폰|화장품|코스메틱|안경|귀금속|시계|가구|백화점|아울렛", 'i')],
  ["주거·통신", new RegExp("도시가스|가스요금|한국전력|한전|수도사업|통신|부동산|관리사무소", 'i')],
  ["경조사·선물", new RegExp("꽃집|플라워|화원|선물", 'i')]
];
const BRAND_CATEGORY = {"보험": ["삼성화재", "현대해상", "메리츠화재", "한화손보", "교보생명", "라이나생명", "캐롯손해"], "식비": ["맘스터치", "맥도날드", "버거킹", "롯데리아", "KFC", "서브웨이", "교촌", "BBQ", "BHC", "굽네", "도미노", "피자헛", "배달의민족", "요기요", "쿠팡이츠", "김밥천국", "본죽", "한솥"], "카페·간식": ["스타벅스", "STARBUCKS", "투썸", "이디야", "메가커피", "메가MGC", "컴포즈", "빽다방", "파리바게뜨", "뚜레쥬르", "던킨", "배스킨", "할리스", "폴바셋", "커피빈", "공차"], "장보기": ["이마트", "홈플러스", "롯데마트", "코스트코", "노브랜드", "하나로마트", "트레이더스", "GS더프레시", "GS THE FRESH", "롯데슈퍼"], "생활용품": ["다이소", "홈씨씨", "Homecc", "케이씨씨", "이케아", "IKEA"], "교통·차량": ["SK에너지", "GS칼텍스", "S-OIL", "현대오일뱅크", "알뜰주유소", "카카오T", "코레일", "SRT", "티머니"], "의료·건강": ["올리브영"], "우편·배송": ["우체국", "CJ대한통운", "한진택배", "롯데택배", "로젠"], "교육·도서": ["교보문고", "영풍문고", "알라딘", "예스24", "모닝글로리", "알파문구"]};
const CONVENIENCE = ["GS25", "CU", "씨유", "세븐일레븐", "7-ELEVEN", "이마트24", "EMART24", "미니스톱", "cspace", "편의점"];

const norm = s => (s || '').replace(/[^가-힣A-Za-z0-9]/g, '');
const itemKey = n => norm((n || '').replace(/^\d+[.)]?\s*/, '').replace(/\(.*?\)/g, ''));
function byRules(text, rules) { const t = norm(text); if (!t) return ''; for (const [c, re] of rules) if (re.test(t)) return c; return ''; }
// 해외 상호 (영어·스페인어·일본어·중국어)
const EN_STORE_RULES = [
  ['의료·건강', /pharmacy|drug|drugstore|clinic|hospital|medical|dental|watsons|mercury|farmacia|cl[ií]nica|薬|ドラッグ|アインズ|マツモトキヨシ|药/i],
  ['카페·간식', /cafe|café|coffee|starbucks|bakery|dessert|tea\b|donut|ice cream|panader[ií]a|カフェ|珈琲|コーヒー|咖啡/i],
  ['식비', /restaurant|restaurante|grill|kitchen|bistro|diner|eatery|bbq|burger|pizza|jollibee|mcdonald|kfc|chowking|noodle|ramen|sushi|taquer[ií]a|comedor|curry|gastro|pizzeria|ラーメン|拉麺|拉麵|食堂|寿司|鮨|餐厅|饭店|料理|麺|饺子|餃子|カレー|喰処|食事処|焼肉|居酒屋|酒場|和牛|ピッツァ|蓬莱|勝牛|魚萬|くまげら|kumagera/i],
  ['쇼핑', /abc-?mart|tax\s*free|duty\s*free|免税|galleria|hilfiger|calvin\s*klein|samantha|dress for less|\bross\b|apparel|clothing|fashion|shoes|trading\s*post/i],   // 장보기(mart·market)보다 먼저
  ['장보기', /supermarket|grocery|food\s*products|mart\b|market|7-?eleven|family\s?mart|lawson|ministop|seven|walmart|costco|oxxo|soriana|chedraui|supermercado|\bco-?op\b|ドン\s*[・.]?\s*キホーテ|don\s*quijote|スーパー|超市/i],
  ['교통·차량', /rent\s*a\s*car|car\s*rental|hertz|avis\b|nexco|高速|宇佐美|air\s*(?:lines?|sales)|jinair|航空|taxi|grab|uber|airline|petron|shell|caltex|gas station|parking|toll|railway|pemex|gasolinera|eneos|レンタカー|駐車|加油站/i],
  ['문화·여가', /billett|ticket|游览|lift|リフト|hotel|resort|inn\b|hostel|museum|tour|cinema|theater|spa|massage|ホテル|酒店/i],
  ['쇼핑', /gift\s*shop|売店|sports|スポーツ|mall|department|outlet|uniqlo|h&m|zara|duty free|boutique|免税|百貨店|ショップ|商场/i],
];
function storeCategory(store, industry = '') {
  if (/[A-Za-zぁ-んァ-ン一-龥]/.test(store || '') && !/[가-힣]/.test(store || '')) {
    for (const [cat, re] of EN_STORE_RULES) if (re.test(store)) return [cat, '해외 상호'];
    return ['', ''];   // 해외 상호에 한국 브랜드 낱말(CU 등)을 끼워 맞추지 않음
  }
  const s = norm(store).toLowerCase();
  for (const [cat, brands] of Object.entries(BRAND_CATEGORY))
    for (const b of brands) { const k = norm(b).toLowerCase(); if (k && s.includes(k)) return [cat, '브랜드 ' + b]; }
  if (CONVENIENCE.some(b => s.includes(norm(b).toLowerCase()))) return ['장보기', '편의점'];
  if (industry && CATEGORIES.includes(industry)) return [industry, '업종 DB'];   // 주소로 찾은 가게의 상가정보 업종
  const c = byRules(store, TYPE_RULES); return c ? [c, '상호'] : ['', ''];
}
// 우리집에서 확인된 영수증의 가게별 카테고리 기억. rows: [{ store, biz, category }] (biz 는 검증된 사업자번호만)
// 같은 가게가 늘 같은 카테고리였을 때만 씀. 엇갈린 가게와 '기타'는 기억하지 않음
// 살 때마다 달라지는 가게(편의점·마트·잡화점·드러그스토어)는 세 번 넘게 똑같을 때만
const VARY_RE = /편의점|마트|슈퍼|cspace|^cu|gs25|이마트24|세븐일레븐|미니스톱|7-?eleven|lawson|ローソン|family\s?mart|ファミリーマート|セイコーマート|seicomart|ドン[・.]?キホーテ|donki|다이소|올리브영|co-?op|supermarket|drug|ドラッグ|アインズ/i;
const shopKey = s => String(s || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
function shopMemory(rows) {
  const m = {}, put = (k, c) => { (m[k] = m[k] || []).push(c); };
  for (const x of rows || []) {
    if (!CATEGORIES.includes(x.category) || x.category === '기타') continue;
    const b = String(x.biz || '').replace(/\D/g, ''), n = shopKey(x.store);
    if (b.length === 10) put('b:' + b, x.category);
    if (n.length >= 2) put('n:' + n, x.category);
  }
  return m;
}
function recall(r, mem) {
  const b = (r.bizNo || '').replace(/\D/g, '');
  for (const k of [b.length === 10 && r.bizOk ? 'b:' + b : '', 'n:' + shopKey(r.store)]) {
    const v = k && mem[k]; if (!v) continue;
    return new Set(v).size === 1 && v.length >= (VARY_RE.test(r.store || '') ? 3 : 1) ? v[0] : '';
  }
  return '';
}
const perTen = it => it.unit >= 50 && it.unit <= 500 && it.qty >= 50 && it.qty <= 3000 && Math.abs(it.unit * it.qty / 10 - it.amount) < 10;   // 10ml당 단가 × ml (parser.js 와 같음)
// learned: { 'store:사업자번호': 카테고리, 'item:품목키': 카테고리 }, mem: shopMemory() 결과
function classify(r, learned = {}, mem = {}) {
  const biz = (r.bizNo || '').replace(/\D/g, '');
  let [sCat, sWhy] = biz.length === 10 && learned['store:' + biz] ? [learned['store:' + biz], '배운 가게'] : storeCategory(r.store, r.industry_cat);
  if (!sCat && r.dine_in) [sCat, sWhy] = ['식비', '테이블·봉사료'];
  if (!sCat && (r.items || []).some(it => /공기밥|^밥$/.test((it.name || '').replace(/\s/g, '')))) [sCat, sWhy] = ['식비', '공기밥'];   // 공기밥을 판 집은 식당: 술·안주도 식비   // 상호로 모르는 해외 식당: 테이블 번호·봉사료가 찍힌 영수증
  if (!sCat && (r.items || []).filter(perTen).length >= 2) [sCat, sWhy] = ['식비', '따라 마시는 맥주'];
  const totals = {};
  for (const it of r.items || []) {
    let c = CATEGORIES.includes(it.category) ? it.category : (learned['item:' + itemKey(it.name)] || byRules(it.name, ITEM_RULES));
    if (!c || (c === '식비' && /배달비|배달팁/.test(it.name || ''))) c = sCat || c || '기타';
    if (sCat === '식비' && c === '장보기') c = '식비';   // 식당에서 먹은 반찬·술도 식비 (식당 영수증이 장보기로 가지 않게). 카페·간식만 산 경우는 그대로
    it.category = c; totals[c] = (totals[c] || 0) + (+it.amount || 0);
  }
  const best = Object.entries(totals).sort((a, b) => b[1] - a[1])[0];
  const known = CATEGORIES.includes(r.category) || (biz.length === 10 && learned['store:' + biz]) ? '' : recall(r, mem);   // 이 폰에서 직접 고른 값이 있으면 그쪽이 먼저
  if (CATEGORIES.includes(r.category)) r.category_src = r.category_src || '지정';
  else if (known) { r.category = known; r.category_src = '확인한 가게'; }
  else if (best && best[1] > 0) { r.category = best[0]; r.category_src = '품목' + (sWhy ? ` (${sWhy})` : ''); }
  else if (sCat) { r.category = sCat; r.category_src = sWhy; }
  else { r.category = '기타'; r.category_src = '모름'; }
  r.account = ACCOUNT_MAP[r.category] || '잡비';
  r.catTotals = Object.keys(totals).length ? totals : { [r.category]: +r.total || 0 };
  return r;
}

// ===== 카드: 카드사 + 앞 최대 6자리 + 끝 4자리만 다룬다 (가게마다 앞자리만, 끝자리만, 둘 다 찍힘) =====
const CARD_CO = '(KB국민|국민|신한|삼성|현대|롯데|하나|우리|BC|비씨|NH농협|농협|씨티|IBK|기업|카카오뱅크|카카오|토스|케이뱅크|수협|광주|전북|제주|경남|부산|대구|SC제일|우체국)';
const CARD_NAME_RE = new RegExp(CARD_CO + '\\s*(법인|기업|체크|개인|아멕스|AMEX)?\\s*카드');
const CARD_NO_RE = /(?<![\d*])([\d*]{4}[\s-]?[\d*]{2,4}[\d*\s-]{3,}[\d*])/;
function cardTail(no) {
  const d = (no || '').replace(/[^\d*]/g, '');
  if (d.length - d.replace(/\*+$/, '').length >= 2) return '';
  const t = d.length >= 4 ? d.slice(-4) : d;
  return /\d/.test(t) ? t : '';
}
function cardHead(no) {
  const m = (no || '').replace(/[^\d*]/g, '').match(/^\d{4,6}/);
  return m ? m[0] : '';
}
const coKey = c => ((c || '').replace(/\s/g, '').match(new RegExp('^' + CARD_CO)) || [])[1]?.replace(/^KB/, '').replace(/^비씨$/, 'BC').replace(/^NH/, '') || '';
// 같은 카드인가: 카드사가 둘 다 있으면 같아야 하고, 둘 다 보이는 자리(앞·끝)가 모두 같고 겹친 숫자가 4개 이상
function cardSame(a, b) {
  if (!a || !b) return false;
  const ca = coKey(a.co || a.name), cb = coKey(b.co || b.name);
  if (ca && cb && ca !== cb) return false;
  let n = 0;
  const ha = a.head || '', hb = b.head || '';
  for (let i = 0; i < Math.min(ha.length, hb.length); i++) { if (ha[i] !== hb[i]) return false; n++; }
  const ta = (a.tail || '').padStart(4, '*'), tb = (b.tail || '').padStart(4, '*');
  if (a.tail && b.tail) for (let i = 0; i < 4; i++) { if (ta[i] === '*' || tb[i] === '*') continue; if (ta[i] !== tb[i]) return false; n++; }
  return n >= 4;
}
// 저장 열쇠: '카드사|앞자리|끝자리'. 예전 '끝:1234' 도 읽음
function cardFromKey(k) {
  if (k.startsWith('끝:')) return { co: '', head: '', tail: k.slice(2) };
  const [co, head, tail] = k.split('|'); return { co: co || '', head: head || '', tail: tail || '' };
}
const cardKey = c => [coKey(c.co || c.name), c.head || '', c.tail || ''].join('|');
function cardMerge(a, b) { return { co: coKey(a.co || a.name) || coKey(b.co || b.name), head: (a.head || '').length >= (b.head || '').length ? a.head || '' : b.head, tail: a.tail || b.tail || '' }; }
function tailMatch(a, b) {
  if (!a || !b) return false;
  a = a.slice(-4).padStart(4, '*'); b = b.slice(-4).padStart(4, '*');
  let n = 0; for (let i = 0; i < 4; i++) { if (a[i] === '*' || b[i] === '*') continue; if (a[i] !== b[i]) return false; n++; }
  return n >= 3;
}
function parseCard(lines) {
  let name = '', no = '';
  const labeled = lines.filter(l => /카\s*드\s*(사\s*명|명|종\s*류)|발급사/.test(l));
  for (const l of [...labeled, ...lines]) {
    const m = l.replace(/\s/g, '').match(CARD_NAME_RE);
    if (m && !/매입/.test(l.slice(0, Math.max(0, l.indexOf(m[1]))))) { name = m[0]; break; }
    const m2 = l.replace(/\s/g, '').match(new RegExp('카드(?:사명|종류)[\\]:：]*' + CARD_CO));   // '카드사명 : 신한프리미엄' 처럼 '카드' 글자 없이 카드사만
    if (m2) { name = m2[1] + '카드'; break; }
  }
  for (let i = 0; i < lines.length && !no; i++) {
    if (!/카\s*드\s*번\s*호/.test(lines[i]) && !lines[i].includes('*')) continue;
    for (const c of [lines[i], lines[i + 1] || '', lines[i - 1] || '']) {
      const m = c.replace(/(?<![\d*-])0\d{1,2}-\d{3,4}-\d{4}(?![\d*-])/g, ' / ').replace(/\s20\d{2}[\/.-]\d{1,2}[\/.-]\d.*/, '').replace(/(\*\s*)\s\d{5,}.*/, '$1').match(CARD_NO_RE);   // '123456** 01234567' 뒤의 승인번호를 카드 끝자리로 읽지 않게
      if (m && m[1].includes('*') && (m[1].match(/\d/g) || []).length >= 4) { no = m[1].replace(/\s/g, ''); break; }
    }
  }
  const tail = cardTail(no), head = cardHead(no), co = (name.replace(/\s/g, '').match(new RegExp('^' + CARD_CO)) || [])[1] || name;
  return { name, co: coKey(name), head, tail, label: cardLabel({ co, head, tail }) };
}
function cardLabel(c) { return ((c.co || '') + (c.head ? ' ' + c.head.slice(0, 4) + '…' : '') + (c.tail ? (c.head ? '' : ' ') + '·' + c.tail : '')).trim(); }
// kinds: { '신한|510554|1234': '법인', '끝:0451': '개인' }
function cardKind(card, kinds = {}) {
  for (const [k, v] of Object.entries(kinds)) if (cardSame(card, cardFromKey(k))) return v;
  return /법인|기업/.test(card.name) ? '법인' : '미분류';
}
return { CATEGORIES, ACCOUNT_MAP, classify, shopMemory, itemKey, storeCategory, parseCard, cardKind, cardTail, cardHead, tailMatch, cardSame, cardKey, cardFromKey, cardMerge, cardLabel, coKey };
})();
