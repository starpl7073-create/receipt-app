# 영수증 (폰 웹 앱)

폰에서 영수증을 찍으면 브라우저 안에서 PaddleOCR(PP-OCRv5, 한국어)로 인식하고 원드라이브 수신함으로 자동 업로드합니다.

- 인식 모델: PaddleOCR PP-OCRv5 (Apache-2.0), ONNX 변환본 snowfluke/ppu-paddle-ocr-models
- 실행: onnxruntime-web (WASM)
