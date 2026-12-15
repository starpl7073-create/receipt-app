// 화면 언어 + 표시 통화
// - 언어와 통화는 따로 정함 (영어를 써도 필리핀이면 페소, 미국이면 달러)
// - 처음 열 때 언어를 고르고, 통화는 폰 지역으로 미리 골라 둠 (바꿀 수 있음)
// - 영수증 금액은 영수증 통화 그대로 보여 주고, 내 통화와 다르면 환산 금액을 옆에 같이 보여 줌
// - 카테고리·카드 종류 같은 데이터 값은 한국어 그대로 저장 (PC 프로그램과 맞추려고), 화면에서만 번역
'use strict';
const I18N = (() => {
const LANGS = { ko: '한국어', en: 'English', ja: '日本語', zh: '中文(简体)', es: 'Español' };

// 자주 쓰는 통화 (그 밖의 통화도 환율표에 있으면 됨)
const CURRENCIES = ['KRW', 'USD', 'PHP', 'MXN', 'JPY', 'CNY', 'EUR', 'GBP', 'CAD', 'AUD', 'TWD', 'HKD', 'SGD', 'THB', 'VND',
  'IDR', 'MYR', 'INR', 'BRL', 'ARS', 'CLP', 'COP', 'PEN', 'NZD', 'CHF'];
// 지역 -> 통화 (폰 언어 설정 끝의 지역 코드로 추정)
const REGION_CUR = { KR: 'KRW', US: 'USD', PH: 'PHP', MX: 'MXN', JP: 'JPY', CN: 'CNY', TW: 'TWD', HK: 'HKD', SG: 'SGD', TH: 'THB',
  VN: 'VND', ID: 'IDR', MY: 'MYR', IN: 'INR', GB: 'GBP', CA: 'CAD', AU: 'AUD', NZ: 'NZD', CH: 'CHF', BR: 'BRL', AR: 'ARS',
  CL: 'CLP', CO: 'COP', PE: 'PEN', ES: 'EUR', FR: 'EUR', DE: 'EUR', IT: 'EUR', NL: 'EUR', PT: 'EUR', IE: 'EUR', AT: 'EUR', BE: 'EUR', FI: 'EUR', GR: 'EUR' };
const LANG_CUR = { ko: 'KRW', ja: 'JPY', zh: 'CNY', es: 'MXN', en: 'USD' };

const CAT_NAMES = {
  en: { '식비': 'Meals', '카페·간식': 'Cafe & snacks', '장보기': 'Groceries', '생활용품': 'Household', '교통·차량': 'Transport & car',
    '주거·통신': 'Housing & phone', '의료·건강': 'Health', '쇼핑': 'Shopping', '문화·여가': 'Leisure', '교육·도서': 'Education & books',
    '경조사·선물': 'Gifts & occasions', '우편·배송': 'Postage & delivery', '보험': 'Insurance', '기타': 'Other' },
  ja: { '식비': '食費', '카페·간식': 'カフェ・おやつ', '장보기': '食料品', '생활용품': '日用品', '교통·차량': '交通・車', '주거·통신': '住居・通信',
    '의료·건강': '医療・健康', '쇼핑': 'ショッピング', '문화·여가': '娯楽', '교육·도서': '教育・書籍', '경조사·선물': '冠婚葬祭・贈答', '우편·배송': '郵便・配送', '보험': '保険', '기타': 'その他' },
  zh: { '식비': '餐饮', '카페·간식': '咖啡・零食', '장보기': '买菜', '생활용품': '日用品', '교통·차량': '交通・汽车', '주거·통신': '住房・通讯',
    '의료·건강': '医疗・健康', '쇼핑': '购物', '문화·여가': '休闲娱乐', '교육·도서': '教育・图书', '경조사·선물': '礼金・礼物', '우편·배송': '邮寄・快递', '보험': '保险', '기타': '其他' },
  es: { '식비': 'Comidas', '카페·간식': 'Café y snacks', '장보기': 'Supermercado', '생활용품': 'Hogar', '교통·차량': 'Transporte y auto',
    '주거·통신': 'Vivienda y teléfono', '의료·건강': 'Salud', '쇼핑': 'Compras', '문화·여가': 'Ocio', '교육·도서': 'Educación y libros',
    '경조사·선물': 'Regalos y eventos', '우편·배송': 'Envíos', '보험': 'Seguros', '기타': 'Otros' },
};
const KIND_NAMES = {
  en: { '전체': 'All', '법인': 'Business', '개인': 'Personal', '미분류': 'Unsorted' },
  ja: { '전체': 'すべて', '법인': '法人', '개인': '個人', '미분류': '未分類' },
  zh: { '전체': '全部', '법인': '公司', '개인': '个人', '미분류': '未分类' },
  es: { '전체': 'Todo', '법인': 'Empresa', '개인': 'Personal', '미분류': 'Sin clasificar' },
};

// 문구: 문자열 또는 (값...) => 문자열
const S = {
  ko: {
    app: '씀씀이', retry: '다른 언어 모델로 다시 읽는 중…', badPhoto: '사진을 열 수 없어요', tagline: '찍으면 바로 저장', setup: '설정', shoot: '촬영', shootSub: '자동으로 반듯하게', lib: '사진첩', box: '보관함',
    dictBtn: 'PC 사전 불러오기 (원드라이브 → 영수증_수신함 → _사전.json)', firstModel: '처음 한 번은 인식 모델(약 20MB)을 내려받아요.',
    statsTitle: '카테고리별 지출', statsSub: '이 폰에서 찍은 영수증', prev: '이전 달', next: '다음 달',
    recent: '최근 영수증', empty: '아직 찍은 영수증이 없어요.', monthEmpty: '이 달에 찍은 영수증이 없어요.',
    queue: n => `업로드 대기 ${n}장`, count: n => `${n}건`,
    noStore: '가맹점?', storeOk: '맞아요', noDate: '날짜?', noCat: '분류 전', pass: '✓ 통과', needCheck: '⚠ 검증필요',
    send: '원드라이브로 보내기', sendNow: '지금 보내기', alreadySent: '이미 보냈어요', uploaded: '업로드됨', sent: '보냄', waiting: '대기 중',
    upSent: '✓ 공유로 보냈어요. 원드라이브 → 영수증_수신함을 골랐다면 PC가 켜질 때 저장돼요.',
    upUploaded: '✓ 원드라이브 수신함에 올렸어요. PC가 켜지면 저장·학습돼요.',
    upWait: e => `자동 업로드 대기 중 (${e || '연결 확인'}) · 아래 버튼으로 바로 보낼 수도 있어요`,
    upAuto: '원드라이브 수신함으로 자동으로 올리는 중…', upShare: '위 버튼 → 원드라이브 → 영수증_수신함을 고르면 보내져요',
    engine: '인식 엔진 준비 중…', finding: '글자 찾는 중…', reading: (i, n) => `글자 읽는 중 ${i}/${n}`, findStore: '가게 이름 찾는 중…',
    batchDone: '장 완료', batchReading: '동시에 읽는 중…', batchAll: (a, n) => `${n}장 중 ${a}장 읽기 끝 · 올리는 중이에요`, done: s => `완료 · ${s}초`, fail: m => `실패: ${m}`, ready: '준비됐어요. 영수증을 찍어 주세요.', modelFail: m => `모델 준비 실패: ${m}`,
    shareFail: m => `보내기 실패: ${m}`, dictLoaded: (a, b) => `사전을 불러왔어요 · 가게 ${a}곳, 교정 ${b}개`, dictFail: m => `사전 파일을 읽지 못했어요: ${m}`,
    detModel: '검출 모델', recModel: '인식 모델', modelPrep: '모델 준비 중…',
    badgeOk: '✓ 통과', badgeBad: '⚠ 검증필요 · PC에서 다시 확인해요', storePh: '가맹점 이름 (눌러서 고치기)',
    fixNote: '이름이 틀리면 눌러서 고치세요. 다음부터 자동으로 맞춰요.', fixDone: '✓ 기억했어요. 다음부터 이 가게는 자동으로 맞춰요.',
    category: '카테고리', account: a => `회사 경비: ${a}`, remembered: '✓ 기억했어요', card: c => `카드 ${c}`, unknown: '모름',
    noTail: '끝자리가 안 보여요 · 결제 문자와 합쳐지면 채워져요', noItems: '품목을 못 찾았어요', discount: '할인', total: '합계',
    raw: '읽은 글자 원문 보기', approx: '≈', fxNote: d => `${d} 환율 기준`,
    pickLang: '언어를 골라 주세요', curLabel: '내 통화', curHint: '다른 나라 영수증은 이 통화로 환산해서 합계를 보여 줘요.',
    start: '시작하기', save: '저장', close: '닫기', langBtn: '언어·통화',
    setupDesc: '원드라이브 수신함에 자동으로 올리려면 한 번만 설정하면 돼요. 이 정보는 이 폰에만 저장돼요.',
    shareUrl: '수신함 공유 링크', login: '마이크로소프트 로그인', saveLink: '링크 저장·확인', checking: '확인 중…', connected: n => `연결됨: ${n}`,
    needLogin: '로그인 필요', inboxOn: ' · 수신함 연결됨', inboxOff: ' · 수신함 미설정',
    chk: {
      noTotal: '합계 금액을 찾지 못함', noItems: '품목을 찾지 못함', sumOk: (a, b) => `품목 합계 ${a} = 합계 ${b}`, sumBad: (a, b) => `품목 합계 ${a} ≠ 합계 ${b}`,
      unitBad: n => `'${n}' 단가×수량 ≠ 금액`, supplyOk: '공급가액 + 부가세 = 합계', supplyBad: '공급가액 + 부가세 ≠ 합계',
      vatOk: '부가세 = 합계의 1/11', vatBad: (a, b) => `부가세 ${a}, 예상 ${b}`, bizOk: n => `사업자번호 ${n} 정상`, bizBad: n => `사업자번호 ${n} 체크섬 불일치`,
      noBiz: '사업자번호 없음', lmTotal: (a, b) => `합계 판단이 엇갈림: 규칙 ${a} / 문맥 모델 ${b}`, lmStore: (a, b) => `상호 판단이 엇갈림: 규칙 '${a}' / 문맥 모델 '${b}'`, lmDate: (a, b) => `날짜 판단이 엇갈림: 규칙 ${a} / 문맥 모델 ${b}`, noStore: '가맹점 이름 없음', storeNew: '처음 보는 가게 — 상호를 한 번 확인해 주세요', noDate: '날짜 없음', future: d => `날짜 ${d} 가 미래`,
    },
  },
  en: {
    app: 'Receipts', retry: 'Reading again with another language model…', badPhoto: 'Could not open the photo', tagline: 'Snap → send to OneDrive', setup: 'Settings', shoot: 'Scan receipt', shootSub: 'Auto-captures straight', lib: 'Photos', box: 'Receipts',
    dictBtn: 'Load PC dictionary (OneDrive → receipt inbox → _사전.json)', firstModel: 'The first time, the recognition model (about 20 MB) is downloaded.',
    statsTitle: 'Spending by category', statsSub: 'Receipts scanned on this phone', prev: 'Previous month', next: 'Next month',
    recent: 'Recent receipts', empty: 'No receipts yet.', monthEmpty: 'No receipts this month.',
    queue: n => `${n} waiting to upload`, count: n => `${n} receipt${n === 1 ? '' : 's'}`,
    noStore: 'Store?', storeOk: 'Correct', noDate: 'Date?', noCat: 'Not sorted', pass: '✓ Checked', needCheck: '⚠ Needs review',
    send: 'Send to OneDrive', sendNow: 'Send now', alreadySent: 'Already sent', uploaded: 'Uploaded', sent: 'Sent', waiting: 'Waiting',
    upSent: '✓ Shared. If you picked OneDrive → receipt inbox, it is saved when the PC turns on.',
    upUploaded: '✓ Uploaded to your OneDrive inbox. It is saved and learned when the PC turns on.',
    upWait: e => `Waiting to upload (${e || 'check connection'}) · You can also send it with the button below`,
    upAuto: 'Uploading to your OneDrive inbox…', upShare: 'Tap the button above → OneDrive → receipt inbox to send',
    engine: 'Starting the recognition engine…', finding: 'Finding text…', reading: (i, n) => `Reading text ${i}/${n}`, findStore: 'Finding the store name…',
    batchDone: 'done', batchReading: 'Reading several at once…', batchAll: (a, n) => `Read ${a} of ${n} · uploading`, done: s => `Done · ${s}s`, fail: m => `Failed: ${m}`, ready: 'Ready. Scan a receipt.', modelFail: m => `Could not load the model: ${m}`,
    shareFail: m => `Could not send: ${m}`, dictLoaded: (a, b) => `Dictionary loaded · ${a} stores, ${b} fixes`, dictFail: m => `Could not read the dictionary: ${m}`,
    detModel: 'Detection model', recModel: 'Recognition model', modelPrep: 'Preparing the model…',
    badgeOk: '✓ Checked', badgeBad: '⚠ Needs review · checked again on the PC', storePh: 'Store name (tap to fix)',
    fixNote: 'If the name is wrong, tap to fix it. It will be right next time.', fixDone: '✓ Saved. This store will be named correctly from now on.',
    category: 'Category', account: a => `Company expense: ${a}`, remembered: '✓ Saved', card: c => `Card ${c}`, unknown: 'unknown',
    noTail: 'Last digits not visible · filled in when matched with the payment text', noItems: 'No items found', discount: 'Discount', total: 'Total',
    raw: 'Show recognized text', approx: '≈', fxNote: d => `rate of ${d}`,
    pickLang: 'Choose your language', curLabel: 'My currency', curHint: 'Receipts in other currencies are converted to this one for totals.',
    start: 'Start', save: 'Save', close: 'Close', langBtn: 'Language & currency',
    setupDesc: 'Set this up once to upload to your OneDrive inbox automatically. It is stored only on this phone.',
    shareUrl: 'Inbox share link', login: 'Sign in with Microsoft', saveLink: 'Save & check link', checking: 'Checking…', connected: n => `Connected: ${n}`,
    needLogin: 'Sign-in needed', inboxOn: ' · inbox connected', inboxOff: ' · inbox not set',
    chk: {
      noTotal: 'Total not found', noItems: 'No items found', sumOk: (a, b) => `Items ${a} = total ${b}`, sumBad: (a, b) => `Items ${a} ≠ total ${b}`,
      unitBad: n => `'${n}' price × qty ≠ amount`, supplyOk: 'Net + tax = total', supplyBad: 'Net + tax ≠ total',
      vatOk: 'Tax = 1/11 of total', vatBad: (a, b) => `Tax ${a}, expected ${b}`, bizOk: n => `Business no. ${n} valid`, bizBad: n => `Business no. ${n} invalid`,
      noBiz: 'No business number', lmTotal: (a, b) => `Total unclear: rules ${a} / context model ${b}`, lmStore: (a, b) => `Store unclear: rules '${a}' / context model '${b}'`, lmDate: (a, b) => `Date unclear: rules ${a} / context model ${b}`, noStore: 'No store name', storeNew: 'New store — please confirm the name once', noDate: 'No date', future: d => `Date ${d} is in the future`,
    },
  },
  ja: {
    app: 'レシート', retry: '別の言語モデルで読み直しています…', badPhoto: '写真を開けません', tagline: '撮って → OneDriveへ送る', setup: '設定', shoot: 'レシートを撮る', lib: '写真', box: '保管箱',
    dictBtn: 'PCの辞書を読み込む (OneDrive → 受信フォルダ → _사전.json)', firstModel: '初回のみ認識モデル(約20MB)をダウンロードします。',
    statsTitle: 'カテゴリ別の支出', statsSub: 'このスマホで撮ったレシート', prev: '前の月', next: '次の月',
    recent: '最近のレシート', empty: 'まだレシートがありません。', monthEmpty: 'この月のレシートはありません。',
    queue: n => `アップロード待ち ${n}枚`, count: n => `${n}件`,
    noStore: '店名?', storeOk: '合っています', noDate: '日付?', noCat: '未分類', pass: '✓ OK', needCheck: '⚠ 要確認',
    send: 'OneDriveへ送る', sendNow: '今すぐ送る', alreadySent: '送信済み', uploaded: 'アップロード済み', sent: '送信済み', waiting: '待機中',
    upSent: '✓ 共有しました。OneDrive → 受信フォルダを選んだ場合、PCの起動時に保存されます。',
    upUploaded: '✓ OneDriveの受信フォルダに送りました。PCの起動時に保存・学習されます。',
    upWait: e => `アップロード待ち (${e || '接続を確認'}) · 下のボタンからすぐ送ることもできます`,
    upAuto: 'OneDriveの受信フォルダへ自動で送信中…', upShare: '上のボタン → OneDrive → 受信フォルダを選ぶと送れます',
    engine: '認識エンジンを準備中…', finding: '文字を探しています…', reading: (i, n) => `文字を読んでいます ${i}/${n}`, findStore: '店名を探しています…',
    batchDone: '枚完了', batchReading: '同時に読み取り中…', batchAll: (a, n) => `${n}枚中${a}枚読み取り完了 · 送信中`, done: s => `完了 · ${s}秒`, fail: m => `失敗: ${m}`, ready: '準備できました。レシートを撮ってください。', modelFail: m => `モデルの準備に失敗: ${m}`,
    shareFail: m => `送信に失敗: ${m}`, dictLoaded: (a, b) => `辞書を読み込みました · 店 ${a}件、修正 ${b}件`, dictFail: m => `辞書を読めませんでした: ${m}`,
    detModel: '検出モデル', recModel: '認識モデル', modelPrep: 'モデルを準備中…',
    badgeOk: '✓ OK', badgeBad: '⚠ 要確認 · PCで再確認します', storePh: '店名 (タップして修正)',
    fixNote: '店名が違う場合はタップして直してください。次から自動で直ります。', fixDone: '✓ 覚えました。次からこの店は自動で直ります。',
    category: 'カテゴリ', account: a => `会社経費: ${a}`, remembered: '✓ 覚えました', card: c => `カード ${c}`, unknown: '不明',
    noTail: '下4桁が見えません · 決済通知と照合すると入ります', noItems: '品目が見つかりません', discount: '割引', total: '合計',
    raw: '読み取った文字を見る', approx: '≈', fxNote: d => `${d}のレート`,
    pickLang: '言語を選んでください', curLabel: '表示する通貨', curHint: '他の国のレシートはこの通貨に換算して合計を表示します。',
    start: 'はじめる', save: '保存', close: '閉じる', langBtn: '言語・通貨',
    setupDesc: 'OneDriveの受信フォルダへ自動で送るには一度だけ設定します。この情報はこのスマホにだけ保存されます。',
    shareUrl: '受信フォルダの共有リンク', login: 'Microsoftでサインイン', saveLink: 'リンクを保存・確認', checking: '確認中…', connected: n => `接続済み: ${n}`,
    needLogin: 'サインインが必要', inboxOn: ' · 受信フォルダ接続済み', inboxOff: ' · 受信フォルダ未設定',
    chk: {
      noTotal: '合計金額が見つかりません', noItems: '品目が見つかりません', sumOk: (a, b) => `品目合計 ${a} = 合計 ${b}`, sumBad: (a, b) => `品目合計 ${a} ≠ 合計 ${b}`,
      unitBad: n => `「${n}」単価×数量 ≠ 金額`, supplyOk: '税抜 + 税 = 合計', supplyBad: '税抜 + 税 ≠ 合計',
      vatOk: '税 = 合計の1/11', vatBad: (a, b) => `税 ${a}、予想 ${b}`, bizOk: n => `事業者番号 ${n} 正常`, bizBad: n => `事業者番号 ${n} 不一致`,
      noBiz: '事業者番号なし', lmTotal: (a, b) => `合計の判断が分かれました: ルール ${a} / 文脈モデル ${b}`, lmStore: (a, b) => `店名の判断が分かれました: ルール「${a}」/ 文脈モデル「${b}」`, lmDate: (a, b) => `日付の判断が分かれました: ルール ${a} / 文脈モデル ${b}`, noStore: '店名なし', storeNew: '初めての店 — 店名を一度確認してください', noDate: '日付なし', future: d => `日付 ${d} が未来です`,
    },
  },
  zh: {
    app: '收据', retry: '正在用其他语言模型重新识别…', badPhoto: '无法打开照片', tagline: '拍照 → 发送到 OneDrive', setup: '设置', shoot: '拍收据', lib: '相册', box: '收据夹',
    dictBtn: '导入电脑词典 (OneDrive → 收件文件夹 → _사전.json)', firstModel: '首次使用会下载识别模型(约20MB)。',
    statsTitle: '分类支出', statsSub: '本机拍摄的收据', prev: '上个月', next: '下个月',
    recent: '最近的收据', empty: '还没有收据。', monthEmpty: '本月没有收据。',
    queue: n => `等待上传 ${n}张`, count: n => `${n}笔`,
    noStore: '商家?', storeOk: '正确', noDate: '日期?', noCat: '未分类', pass: '✓ 通过', needCheck: '⚠ 需核对',
    send: '发送到 OneDrive', sendNow: '立即发送', alreadySent: '已发送', uploaded: '已上传', sent: '已发送', waiting: '等待中',
    upSent: '✓ 已分享。如果选择了 OneDrive → 收件文件夹，电脑开机时会保存。',
    upUploaded: '✓ 已上传到 OneDrive 收件文件夹。电脑开机时会保存并学习。',
    upWait: e => `等待自动上传 (${e || '请检查网络'}) · 也可以用下面的按钮立即发送`,
    upAuto: '正在自动上传到 OneDrive 收件文件夹…', upShare: '点上面的按钮 → OneDrive → 收件文件夹即可发送',
    engine: '正在准备识别引擎…', finding: '正在查找文字…', reading: (i, n) => `正在识别文字 ${i}/${n}`, findStore: '正在查找商家名称…',
    batchDone: '张完成', batchReading: '正在同时识别…', batchAll: (a, n) => `${n}张中已识别${a}张 · 正在上传`, done: s => `完成 · ${s}秒`, fail: m => `失败: ${m}`, ready: '准备好了，请拍收据。', modelFail: m => `模型准备失败: ${m}`,
    shareFail: m => `发送失败: ${m}`, dictLoaded: (a, b) => `词典已导入 · 商家 ${a}个，更正 ${b}条`, dictFail: m => `无法读取词典: ${m}`,
    detModel: '检测模型', recModel: '识别模型', modelPrep: '正在准备模型…',
    badgeOk: '✓ 通过', badgeBad: '⚠ 需核对 · 会在电脑上再次确认', storePh: '商家名称 (点击修改)',
    fixNote: '名称不对请点击修改，下次会自动更正。', fixDone: '✓ 已记住，下次这家店会自动更正。',
    category: '分类', account: a => `公司费用: ${a}`, remembered: '✓ 已记住', card: c => `卡 ${c}`, unknown: '未知',
    noTail: '看不到卡号后四位 · 与付款短信匹配后会补上', noItems: '没有找到商品', discount: '折扣', total: '合计',
    raw: '查看识别的原文', approx: '≈', fxNote: d => `${d} 汇率`,
    pickLang: '请选择语言', curLabel: '我的货币', curHint: '其他国家的收据会换算成这个货币来显示合计。',
    start: '开始', save: '保存', close: '关闭', langBtn: '语言・货币',
    setupDesc: '设置一次即可自动上传到 OneDrive 收件文件夹。这些信息只保存在本机。',
    shareUrl: '收件文件夹分享链接', login: '用 Microsoft 登录', saveLink: '保存并检查链接', checking: '检查中…', connected: n => `已连接: ${n}`,
    needLogin: '需要登录', inboxOn: ' · 收件文件夹已连接', inboxOff: ' · 未设置收件文件夹',
    chk: {
      noTotal: '没有找到合计金额', noItems: '没有找到商品', sumOk: (a, b) => `商品合计 ${a} = 合计 ${b}`, sumBad: (a, b) => `商品合计 ${a} ≠ 合计 ${b}`,
      unitBad: n => `“${n}” 单价×数量 ≠ 金额`, supplyOk: '不含税金额 + 税 = 合计', supplyBad: '不含税金额 + 税 ≠ 合计',
      vatOk: '税 = 合计的1/11', vatBad: (a, b) => `税 ${a}，预计 ${b}`, bizOk: n => `营业执照号 ${n} 正常`, bizBad: n => `营业执照号 ${n} 校验不符`,
      noBiz: '没有营业执照号', lmTotal: (a, b) => `合计判断不一致: 规则 ${a} / 上下文模型 ${b}`, lmStore: (a, b) => `商家判断不一致: 规则“${a}” / 上下文模型“${b}”`, lmDate: (a, b) => `日期判断不一致: 规则 ${a} / 上下文模型 ${b}`, noStore: '没有商家名称', storeNew: '新商家 — 请确认一次商家名称', noDate: '没有日期', future: d => `日期 ${d} 在未来`,
    },
  },
  es: {
    app: 'Recibos', retry: 'Leyendo de nuevo con otro modelo de idioma…', badPhoto: 'No se pudo abrir la foto', tagline: 'Toma la foto → envía a OneDrive', setup: 'Ajustes', shoot: 'Escanear recibo', lib: 'Fotos', box: 'Archivo',
    dictBtn: 'Cargar diccionario del PC (OneDrive → buzón de recibos → _사전.json)', firstModel: 'La primera vez se descarga el modelo de reconocimiento (unos 20 MB).',
    statsTitle: 'Gastos por categoría', statsSub: 'Recibos escaneados en este teléfono', prev: 'Mes anterior', next: 'Mes siguiente',
    recent: 'Recibos recientes', empty: 'Aún no hay recibos.', monthEmpty: 'No hay recibos este mes.',
    queue: n => `${n} por subir`, count: n => `${n} recibo${n === 1 ? '' : 's'}`,
    noStore: '¿Tienda?', storeOk: 'Correcto', noDate: '¿Fecha?', noCat: 'Sin categoría', pass: '✓ Verificado', needCheck: '⚠ Revisar',
    send: 'Enviar a OneDrive', sendNow: 'Enviar ahora', alreadySent: 'Ya enviado', uploaded: 'Subido', sent: 'Enviado', waiting: 'En espera',
    upSent: '✓ Compartido. Si elegiste OneDrive → buzón de recibos, se guardará cuando el PC se encienda.',
    upUploaded: '✓ Subido a tu buzón de OneDrive. Se guardará y aprenderá cuando el PC se encienda.',
    upWait: e => `En espera de subir (${e || 'revisa la conexión'}) · También puedes enviarlo con el botón de abajo`,
    upAuto: 'Subiendo a tu buzón de OneDrive…', upShare: 'Toca el botón de arriba → OneDrive → buzón de recibos para enviar',
    engine: 'Preparando el motor de reconocimiento…', finding: 'Buscando texto…', reading: (i, n) => `Leyendo texto ${i}/${n}`, findStore: 'Buscando el nombre de la tienda…',
    batchDone: 'listos', batchReading: 'Leyendo varios a la vez…', batchAll: (a, n) => `${a} de ${n} leídos · subiendo`, done: s => `Listo · ${s} s`, fail: m => `Error: ${m}`, ready: 'Listo. Escanea un recibo.', modelFail: m => `No se pudo cargar el modelo: ${m}`,
    shareFail: m => `No se pudo enviar: ${m}`, dictLoaded: (a, b) => `Diccionario cargado · ${a} tiendas, ${b} correcciones`, dictFail: m => `No se pudo leer el diccionario: ${m}`,
    detModel: 'Modelo de detección', recModel: 'Modelo de reconocimiento', modelPrep: 'Preparando el modelo…',
    badgeOk: '✓ Verificado', badgeBad: '⚠ Revisar · se vuelve a comprobar en el PC', storePh: 'Nombre de la tienda (toca para corregir)',
    fixNote: 'Si el nombre está mal, tócalo para corregirlo. La próxima vez saldrá bien.', fixDone: '✓ Guardado. Esta tienda se nombrará bien desde ahora.',
    category: 'Categoría', account: a => `Gasto de empresa: ${a}`, remembered: '✓ Guardado', card: c => `Tarjeta ${c}`, unknown: 'desconocida',
    noTail: 'No se ven los últimos dígitos · se completan al cruzar con el aviso de pago', noItems: 'No se encontraron artículos', discount: 'Descuento', total: 'Total',
    raw: 'Ver texto reconocido', approx: '≈', fxNote: d => `tipo de cambio del ${d}`,
    pickLang: 'Elige tu idioma', curLabel: 'Mi moneda', curHint: 'Los recibos en otras monedas se convierten a esta para los totales.',
    start: 'Empezar', save: 'Guardar', close: 'Cerrar', langBtn: 'Idioma y moneda',
    setupDesc: 'Configúralo una vez para subir automáticamente a tu buzón de OneDrive. Solo se guarda en este teléfono.',
    shareUrl: 'Enlace compartido del buzón', login: 'Iniciar sesión con Microsoft', saveLink: 'Guardar y comprobar enlace', checking: 'Comprobando…', connected: n => `Conectado: ${n}`,
    needLogin: 'Hay que iniciar sesión', inboxOn: ' · buzón conectado', inboxOff: ' · buzón sin configurar',
    chk: {
      noTotal: 'No se encontró el total', noItems: 'No se encontraron artículos', sumOk: (a, b) => `Artículos ${a} = total ${b}`, sumBad: (a, b) => `Artículos ${a} ≠ total ${b}`,
      unitBad: n => `'${n}' precio × cantidad ≠ importe`, supplyOk: 'Base + impuesto = total', supplyBad: 'Base + impuesto ≠ total',
      vatOk: 'Impuesto = 1/11 del total', vatBad: (a, b) => `Impuesto ${a}, esperado ${b}`, bizOk: n => `N.º fiscal ${n} válido`, bizBad: n => `N.º fiscal ${n} no válido`,
      noBiz: 'Sin número fiscal', lmTotal: (a, b) => `Total dudoso: reglas ${a} / modelo de contexto ${b}`, lmStore: (a, b) => `Tienda dudosa: reglas '${a}' / modelo de contexto '${b}'`, lmDate: (a, b) => `Fecha dudosa: reglas ${a} / modelo de contexto ${b}`, noStore: 'Sin nombre de tienda', storeNew: 'Tienda nueva — confirme el nombre una vez', noDate: 'Sin fecha', future: d => `La fecha ${d} es futura`,
    },
  },
};

// 언어별 기본 글자 인식 모델 (안 맞으면 다른 모델로 다시 읽음)
const LANG_MODEL = { ko: 'korean', ja: 'multi', zh: 'multi', en: 'latin', es: 'latin' };
const LOCALE = { ko: 'ko-KR', en: 'en-US', ja: 'ja-JP', zh: 'zh-CN', es: 'es-MX' };
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};

function deviceRegion() {
  for (const l of [...(navigator.languages || []), navigator.language, Intl.DateTimeFormat().resolvedOptions().locale]) {
    const m = /[-_]([A-Z]{2})\b/.exec(l || ''); if (m) return m[1];
  }
  return '';
}
function guessLang() {
  for (const l of [...(navigator.languages || []), navigator.language]) { const k = (l || '').slice(0, 2).toLowerCase(); if (S[k]) return k; }
  return 'en';
}
function guessCur(lang) { return REGION_CUR[deviceRegion()] || LANG_CUR[lang] || 'USD'; }

let lang = store.get('lang', null), cur = store.get('cur', null);
const isSet = () => !!(store.get('lang', null) && store.get('cur', null));
function setPrefs(l, c) { lang = S[l] ? l : 'en'; cur = c || guessCur(lang); store.set('lang', lang); store.set('cur', cur); apply(); }
function L() { return lang || guessLang(); }
function t(key, ...a) {
  const v = (S[L()] && S[L()][key]) ?? S.ko[key];
  return typeof v === 'function' ? v(...a) : (v ?? key);
}
function chk(code, args, fallback) {
  const v = (S[L()].chk || {})[code] ?? S.ko.chk[code];
  return v == null ? fallback : (typeof v === 'function' ? v(...(args || [])) : v);
}
const catName = c => (CAT_NAMES[L()] || {})[c] || c;
const kindName = k => (KIND_NAMES[L()] || {})[k] || k;
const locale = () => LOCALE[L()] || 'en-US';

// 금액 표시: 통화 기호와 소수 자릿수는 통화마다 (원·엔은 소수 없음, 달러·페소는 2자리)
function money(n, c) {
  if (n == null || isNaN(n)) return '–';
  if (L() === 'ko' && (c || 'KRW') === 'KRW') return Math.round(n).toLocaleString('ko-KR') + '원';
  try { return new Intl.NumberFormat(locale(), { style: 'currency', currency: c || 'KRW', currencyDisplay: 'narrowSymbol' }).format(n); }
  catch (e) { return Number(n).toLocaleString(locale()) + ' ' + (c || ''); }
}
const num = n => n == null || isNaN(n) ? '–' : Number(n).toLocaleString(locale());
function monthLabel(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Intl.DateTimeFormat(locale(), { year: 'numeric', month: 'long' }).format(new Date(y, m - 1, 15));
}

// 환율: 하루 한 번 받아 폰에 저장 (USD 기준). 못 받으면 마지막 저장값, 그것도 없으면 환산 안 함
const FX_URL = 'https://open.er-api.com/v6/latest/USD';
let fx = store.get('fx', null);
async function loadFx() {
  const today = new Date().toISOString().slice(0, 10);
  if (fx && fx.day === today) return fx;
  try {
    const j = await (await fetch(FX_URL)).json();
    if (j && j.rates) { fx = { day: today, rates: j.rates }; store.set('fx', fx); }
  } catch (e) {}
  return fx;
}
function convert(n, from, to) {
  to = to || cur; from = from || 'KRW';
  if (n == null || from === to) return n;
  if (!fx || !fx.rates[from] || !fx.rates[to]) return null;
  return n / fx.rates[from] * fx.rates[to];
}
const fxDay = () => fx && fx.day;

// 화면 고정 문구: data-i18n="키", data-i18n-ph="키"(placeholder), data-i18n-aria="키"
function apply() {
  document.documentElement.lang = L();
  document.querySelectorAll('[data-i18n]').forEach(e => { e.firstChild && e.firstChild.nodeType === 3 ? e.firstChild.nodeValue = t(e.dataset.i18n) : e.prepend(t(e.dataset.i18n)); });
  document.querySelectorAll('[data-i18n-ph]').forEach(e => e.placeholder = t(e.dataset.i18nPh));
  document.querySelectorAll('[data-i18n-aria]').forEach(e => e.setAttribute('aria-label', t(e.dataset.i18nAria)));
  document.title = t('app');
  document.dispatchEvent(new Event('i18n'));
}

return { LANGS, CURRENCIES, model: () => LANG_MODEL[L()] || 'latin', t, chk, catName, kindName, money, num, monthLabel, loadFx, convert, fxDay, apply, setPrefs, isSet, guessLang, guessCur,
  get lang() { return L(); }, get cur() { return cur || guessCur(L()); } };
})();
