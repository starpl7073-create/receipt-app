# 영수증 (폰 웹 앱)

폰에서 영수증을 찍으면 브라우저 안에서 PaddleOCR(PP-OCRv5, 한국어)로 인식하고 원드라이브 수신함으로 자동 업로드합니다.

- 인식 모델: PaddleOCR PP-OCRv5 (Apache-2.0), ONNX 변환본 snowfluke/ppu-paddle-ocr-models
- 실행: onnxruntime-web (WASM)
- 세계 체인·브랜드 사전 `brands.json`: name-suggestion-index 에서 상점·식당·호텔 브랜드 이름만 뽑음 (BSD 3-Clause, Copyright 2026, name-suggestion-index contributors). 해외 영수증 상호 찾기에 씀.

## 언어·통화

- 처음 열 때 언어(한국어, English, 日本語, 中文, Español)와 내 통화를 고릅니다. 통화는 폰 지역으로 미리 골라 둡니다.
- 영수증 금액은 영수증 통화로, 합계·통계는 내 통화로 환산해 보여 줍니다 (환율: open.er-api.com, 하루 한 번).
- 문구는 `i18n.js` 에 있습니다. 언어를 더하려면 `S`, `CAT_NAMES`, `KIND_NAMES` 에 한 벌씩 추가합니다.
- 국내 체인 이름 사전 `kchains.json`: 소상공인시장진흥공단 상가(상권)정보에서 전국 5곳·3개 시군구 이상 있는 상호 약 45,000개 (공공데이터).
