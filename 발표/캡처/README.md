# 온체인 데모 증빙 캡처

2026-11-02에 Sepolia 테스트넷에서 실제로 실행한 데모의 화면 기록입니다.
"AI 판정이 스마트 컨트랙트의 실행 경로를 바꾼다"는 이 프로젝트의 핵심 주장이
체인에 남은 트랜잭션으로 확인된다는 것을 보여줍니다.

## 1. 앱 화면 — AI 판정부터 에스크로 해제까지

| 파일 | 보여주는 것 |
|---|---|
| `1_AI판정.png` | OCR 결과 + 독소조항 확률 + 자동으로 채워진 시급·근무시간 |
| `2_분쟁신고.png` | AI 판정 결과를 온체인에 기록(분쟁 신고) 완료 + 블록 번호 |
| `3_에스크로잠김.png` | **정산이 직접 지급이 아니라 에스크로로 자동 전환된 화면** — 핵심 장면 |
| `4_해제완료.png` | 에스크로 해제 → 근로자 지급 완료 + 분쟁 상태 해제 |

## 2. Etherscan — 체인에 남은 트랜잭션

`Overview`는 트랜잭션의 성공·블록·당사자를, `Logs`는 **AI 점수 9854bps(약 99%)와
분석 문서 해시가 실제로 온체인에 기록된 것**을 직접 보여줍니다.

| 파일 | 단계 | 블록 | 트랜잭션 |
|---|---|---|---|
| `E1_신고_Overview.png` / `E1_신고_Logs.png` | 분쟁 신고 (`flagDispute`) | 12046571 | [0x05ee62dc…8539b](https://sepolia.etherscan.io/tx/0x05ee62dc1730f39fd404b5ac167943840de0447e7573532028f18104b318539b) |
| `E2_정산_Overview.png` / `E2_정산_Logs.png` | 정산 → 에스크로 전환 (`settleWage`) | 12046584 | [0x3f2377e7…8afca6](https://sepolia.etherscan.io/tx/0x3f2377e72e0d55f4626b4db4da040411cb0ff17f78f95ff9bddbf9e4438afca6) |
| `E3_해제_Overview.png` / `E3_해제_Logs.png` | 에스크로 해제 (`releaseEscrow`) | 12046594 | [0x6f4e1cc2…f2122b](https://sepolia.etherscan.io/tx/0x6f4e1cc23a43919ba22cf062a39c63a08fe2e4b3ed3be38707046c970af2122b) |

컨트랙트 주소: [`0x33d335863b3ECB96A3440Afeb084FC525fF8a2b4`](https://sepolia.etherscan.io/address/0x33d335863b3ECB96A3440Afeb084FC525fF8a2b4)
(소스코드가 Etherscan에 공개·검증되어 있어 누구나 대조할 수 있습니다.)
