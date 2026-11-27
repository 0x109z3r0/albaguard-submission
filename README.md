# AlbaGuard

청소년 아르바이트 노동권익 보호를 위한 AI + 블록체인 프로젝트 (Web3.0 수업 프로젝트)

| 항목 | 내용 |
|---|---|
| 과목 | Web3.0 |
| 팀 / 팀원 | 망하지말죠 / 강우구, 김찬혁, 송준서 |
| 제출일 | 2026.11.27(금) |
| 데모 | `index.html`을 브라우저로 열면 즉시 실행 — 설치 불필요 |
| 배포 컨트랙트 | Sepolia [`0x33d335863b3ECB96A3440Afeb084FC525fF8a2b4`](https://sepolia.etherscan.io/address/0x33d335863b3ECB96A3440Afeb084FC525fF8a2b4) (소스 공개 검증 완료) |
| 테스트 | 컨트랙트 테스트 51개 · `npm test` (GitHub Actions 자동 실행) |

## 문제

근로계약서 미작성, 최저임금 미지급, 주휴수당 누락, 부당 해고 등은 청소년 아르바이트 현장에서 반복적으로 발생하는 부당노동행위입니다. 특히 사업주가 근무기록이나 급여 내역을 사후에 임의로 수정할 수 있다는 점이 문제 해결을 어렵게 만듭니다.

## 해결 방향

| 구분 | 역할 |
|---|---|
| **AI** | 근로계약서·급여명세서를 분석해 최저임금 위반, 주휴수당 누락, 독소조항을 자동으로 검출 |
| **블록체인** | 근무시간 기반 스마트 컨트랙트가 시급·주휴수당을 자동 계산하고, 위변조 불가능한 형태로 정산 내역을 기록 |
| **AI × 블록체인 연동** | AI가 판정한 불공정 확률이 임계값 이상이면, 그 판정을 온체인에 기록하고 스마트 컨트랙트의 정산 방식 자체를 자동으로 에스크로로 전환 — 화면 경고에서 끝나지 않고 실제 자금 흐름을 바꾸는 폐쇄 루프 |

전체 50개 후보 주제 중 이 주제를 선정한 근거는 [`주제선정_근거.md`](./주제선정_근거.md)에 정리되어 있습니다.

## 구성

```
albaguard-submission/
├── index.html                            # 프론트엔드 데모 (OCR 기반 AI 위반 탐지 + 실제 스마트 컨트랙트 연동)
├── contracts/
│   ├── AlbaGuard.sol                     # 임금 자동 정산 스마트 컨트랙트 (본 프로젝트의 핵심)
│   └── test/HostileWorker.sol            # 재진입 공격 저항성 테스트용 적대적 컨트랙트
├── test/
│   └── AlbaGuard.test.ts                 # 스마트 컨트랙트 테스트 51개 (Hardhat + Mocha + Chai)
├── web3/
│   ├── contract-config.js                # 프론트엔드가 사용하는 컨트랙트 주소 + ABI
│   └── clause-classifier-model.js         # 학습 완료된 나이브 베이즈 모델 (index.html이 그대로 로드)
├── scripts/
│   ├── train-clause-classifier.mjs       # 독소조항 탐지 분류기 학습 스크립트
│   ├── verify-frontend-flow.mjs          # 프론트엔드와 동일한 흐름을 로컬 체인에서 재현·검증
│   ├── verify-dispute-escrow-flow.mjs    # AI 판정 → 분쟁 신고 → 에스크로 → 해제 전체 흐름 검증
│   ├── verify-false-flag-recovery.mjs    # 허위·오신고 복구 흐름 검증
│   ├── verify-sepolia-deployment.mjs     # Sepolia 배포본을 외부 공용 RPC로 독립 재검증 (13개 항목)
│   └── sync-frontend-abi.mjs             # 컨트랙트 ↔ 프론트엔드 ABI 드리프트 점검·동기화
├── ignition/
│   ├── modules/AlbaGuard.ts              # 배포 스크립트 (Hardhat Ignition)
│   └── deployments/                      # Sepolia 테스트넷 실제 배포 기록 (배포 증빙)
├── react-app/                            # 동일 기능의 React(Vite) 포팅 + 비전공자용 easy mode
│   └── src/
├── 발표/
│   ├── AlbaGuard 10분 발표 (비전공자용).pdf   # 최종 발표 슬라이드
│   ├── AlbaGuard 10분 발표 (비전공자용).pptx
│   └── 캡처/                              # Sepolia 온체인 데모 성공 화면 + Etherscan 증빙
├── 주제선정_근거.md                        # 50개 후보 중 주제 선정 근거
├── hardhat.config.ts / package.json / tsconfig.json
└── .github/workflows/test.yml            # push·PR마다 컨트랙트 테스트 자동 실행 (CI)
```

## 프론트엔드 데모 실행

`index.html`을 브라우저로 열면 바로 동작합니다.

- **[AI] 위반 탐지**: 근로계약서/명세서 이미지를 업로드하면 `Tesseract.js`가 실제로 문자를 인식(OCR)하고, 인식된 텍스트에서 시급·근무시간·주휴수당 언급을 정규식으로 추출해 자동으로 입력값을 채웁니다. 직접 값을 입력해도 됩니다.
- **독소조항 탐지**: OCR로 인식된 문장들을 실제로 학습된 나이브 베이즈 분류기(`scripts/train-clause-classifier.mjs`)에 통과시켜, 불공정 조항으로 의심되는 문장을 확률과 함께 표시합니다.
- **[블록체인] 실제 스마트 컨트랙트 연동**: MetaMask 지갑을 연결하면 `ethers.js`로 실제 배포된 `AlbaGuard.sol`의 `settleWage()`를 호출합니다. 아래 "로컬에서 블록체인 데모 실행하기"를 먼저 실행해야 실제 트랜잭션이 동작합니다.
- **두 섹션 연동**: "AI 위반 탐지 실행"을 누르면, 확인된 근무시간과 (위반이 있었다면 최저임금 이상으로 보정된) 시급이 [블록체인 자동 정산] 섹션 입력값에 자동으로 채워집니다 — AI가 찾은 문제를 블록체인이 바로 이어받아 정산하는 흐름을 보여줍니다.

## 로컬에서 블록체인 데모 실행하기

```bash
npm install

# 1) 터미널 A: 로컬 블록체인 실행 (계속 켜둔 상태로 유지)
npx hardhat node

# 2) 터미널 B: 컨트랙트 배포
npx hardhat ignition deploy ignition/modules/AlbaGuard.ts --network localhost
```

배포 후 MetaMask에 아래 네트워크를 추가하고, `npx hardhat node` 실행 시 콘솔에 출력된 테스트 계정 하나를 개인키로 가져오면(10000 테스트 ETH 보유) `index.html`에서 지갑 연결 → 실제 정산 트랜잭션 실행이 가능합니다.

| 항목 | 값 |
|---|---|
| 네트워크 이름 | Hardhat Local |
| RPC URL | `http://127.0.0.1:8545` |
| 체인 ID | `31337` |

배포 시 나온 주소를 `web3/contract-config.js`의 `address` 값에 반영해야 합니다 (로컬 체인은 그동안 보낸 트랜잭션 수에 따라 배포 주소가 매번 달라질 수 있으므로, 항상 배포 로그의 주소를 그대로 복사할 것).

**고용주 등록**: 컨트랙트를 배포한 계정(admin)은 자동으로 고용주로 등록되어 바로 정산할 수 있습니다. 다른 계정으로 정산을 시도하려면, admin 계정에서 아래처럼 먼저 등록해야 합니다.

```js
// admin 지갑으로 실행
await contract.registerEmployer("0x정산에_쓸_계정_주소");
```

**Sepolia 등 실제 공개 테스트넷에 배포하려면** (지갑 개인키·RPC 키 필요):

```bash
npx hardhat keystore set SEPOLIA_RPC_URL
npx hardhat keystore set SEPOLIA_PRIVATE_KEY
npx hardhat ignition deploy ignition/modules/AlbaGuard.ts --network sepolia
```

배포 후 나온 주소를 `web3/contract-config.js`의 `address` 값으로 교체하고, `node scripts/sync-frontend-abi.mjs`로 ABI를 동기화하면 됩니다.

**실제 배포 사례**: 위 절차대로 Sepolia에 배포한 최신 컨트랙트가 아래 주소에 존재하며, 누구나 Etherscan에서 확인할 수 있습니다.

```
0x33d335863b3ECB96A3440Afeb084FC525fF8a2b4
https://sepolia.etherscan.io/address/0x33d335863b3ECB96A3440Afeb084FC525fF8a2b4
```

이 배포본은 에스크로, **타임락 무신뢰 폴백**, 신원 주장 기록, **허위·오신고 복구**를 모두 포함합니다.

**배포 독립 검증**: 배포 도구의 성공 메시지를 그대로 신뢰하지 않고, 무관한 공용 RPC로 13개 항목을 직접 재확인했습니다.

```bash
node scripts/verify-sepolia-deployment.mjs
```

바이트코드 존재(`eth_getCode`), 상태·상수(`admin`/`minWagePerHour`/`DISPUTE_THRESHOLD_BPS`/`ESCROW_TIMELOCK`), 비(非)view 신규 함수들이 기대한 `require` 메시지로 revert되는지(= 함수가 존재하고 실행됨), `onlyAdmin` 접근제어의 라이브 동작, 그리고 **구버전에는 없고 신버전에는 있는 상수를 대조**해 교체가 실제로 이뤄졌음까지 확인합니다.

과거 배포(폐기): `0xFfb7a81358edE46A77dc991e12f5B4097d52bd7A`(타임락·신원·복구 추가 이전), `0xA2Ec736f49aac6E27ec4FBBd5feF3b9c2373c5D8`(에스크로 추가 이전).

## AI 컴포넌트

| 기능 | 방식 |
|---|---|
| 문자 인식(OCR) | [Tesseract.js](https://github.com/naptha/tesseract.js) — 브라우저에서 실행되는 실제 OCR 엔진 |
| 시급/근무시간 추출 | 정규식 기반 패턴 매칭 |
| 독소조항 탐지 | **문자 유니그램+바이그램 기반 나이브 베이즈 분류기** — `scripts/train-clause-classifier.mjs`로 불공정/정상 조항 **118문장**(59+59)을 학습, 학습에 없는 **held-out 16문장 중 15개 정답(94%)** 확인 |

재학습하려면:

```bash
node scripts/train-clause-classifier.mjs
```

`web3/clause-classifier-model.js`와 `react-app/src/clauseModel.js`가 갱신되고, held-out 결과가 콘솔에 출력됩니다 (정확도 80% 미만이면 종료 코드 1).

> 이 분류기는 118문장으로 학습된 소규모 데모용 개념 증명(PoC)입니다. 실제 법률 자문 수준의 정확도를 보장하지 않으며, 프로덕션에 쓰려면 훨씬 큰 라벨링된 데이터셋이 필요합니다.
>
> **확률 보정에 관한 정직한 주의사항**: 출력 확률에 온도 스케일링(T=4)을 적용하지만, 이 값은 held-out
> 로그로스를 최소화해서 얻은 것이 **아닙니다**. 로그로스 최적값은 T=1(=보정 불필요)이며, held-out이
> 16문장뿐이라 그 값으로 하이퍼파라미터를 고르는 것 자체가 과적합이라고 판단해 **표본 크기를 근거로
> T=4를 사전에 고정**했습니다. 그 대가로 평균 로그로스는 0.125 → 0.284로 악화되며(무작위 기준선 0.693),
> 0.5 임계값 기준 분류 정확도는 T와 무관합니다. 즉 **확률 품질을 일부 희생해 과신을 억제한 의도적
> 트레이드오프**입니다. 학습 스크립트가 두 값을 모두 출력합니다.

## 스마트 컨트랙트

**스택**: [Hardhat 3](https://hardhat.org/) + `@nomicfoundation/hardhat-toolbox-mocha-ethers` (ethers v6, TypeScript, Mocha/Chai)

### 설치

```bash
npm install
```

### 컴파일

```bash
npm run compile
```

### 테스트 실행

```bash
npm test
```

`AlbaGuard.sol`의 핵심 동작(고용주 인증, 시급 하한 미달 정산 거부, 주휴수당 계산, 정산 금액 불일치 시 거부, 정산 기록의 영구 저장, AI 판정 기반 분쟁 에스크로 전환/해제, 타임락 무신뢰 폴백, 허위·오신고 복구 등)을 검증하는 **51개**의 테스트가 실행됩니다. 경계값 분석, 적대적 수신자/재진입 저항, 속성 기반 검증(무작위 100건 불변식)이 포함됩니다. `.github/workflows/test.yml`에 의해 push/PR마다 GitHub Actions에서 자동으로도 실행됩니다.

프런트엔드 ABI가 컨트랙트와 어긋나지 않는지(드리프트) 확인·동기화하려면:

```bash
npm run compile && node scripts/sync-frontend-abi.mjs
```

### `AlbaGuard.sol` 핵심 로직

> ⚠️ **금액 단위에 관한 중요한 한계**: 이 컨트랙트는 금액을 전부 **wei 단위**로 다루면서, 데모 편의상
> "최저시급 10,320원"을 `10320 wei`로 그대로 대입합니다. 즉 **온체인 금액은 원화와 1:1로 대응하지 않으며**
> (10,320 wei ≈ 1.03 × 10⁻¹⁴ ETH), `wagePerHour >= minWagePerHour` 검사는 **"원화 최저임금 준수"를
> 보장하지 않습니다** — 같은 단위계 안에서의 하한 검사일 뿐입니다.
> 실제 서비스가 되려면 ① **원화 스테이블코인(ERC-20)으로 정산**해 단위를 원화에 고정하거나,
> ② **ETH/KRW 가격 오라클**(Chainlink 등)로 매 정산 시 환산해야 합니다. 임금은 변동성에 노출되면 안 되므로
> ②는 "지급 시점에만" 최저임금을 보장해 불충분하고, **①이 더 적절**합니다. 현재 구현은 이 환산 계층이
> **없는** 상태에서 금액 강제·에스크로 분기·타임락이라는 **메커니즘을 검증한 PoC**입니다.

- `settleWage(worker, hoursWorked, wagePerHour)`
  - **등록된 고용주만** 호출 가능 — 지갑만 있으면 누구나 정산을 실행하는 것을 방지
  - 시급이 `minWagePerHour` 미만이면 트랜잭션이 **revert** (단위 한계는 위 주의사항 참고)
  - 보낸 금액(`msg.value`)이 계산된 정산 총액과 정확히 일치해야 하므로 과소 지급이 불가능
  - 정산 성공 시 내역이 온체인에 영구 기록되어 사후 수정·삭제가 불가능
- `calculateHolidayPay(hoursWorked, wagePerHour)`: 주 15시간 이상 근무 시 주휴수당을 비례 계산 (주 40시간 상한)
- `updateMinWage(newMinWage)`: admin만 최저임금 고시 금액을 갱신 가능
- `registerEmployer(employer)`: admin만 특정 주소를 고용주로 등록 가능 (배포자는 자동 등록됨)
- `flagDispute(employer, documentHash, unfairScoreBps)`: 근로자가 AI 판정 결과(불공정 확률 + 분석 문서 해시)를 온체인에 기록. 점수가 임계값(60%) 이상이면 해당 고용주와의 관계가 자동으로 분쟁 상태로 전환됨
- `releaseEscrow(employer, worker)`: admin(노동청 역할)만 호출 가능, 분쟁 상태에서 에스크로에 쌓인 정산액을 근로자에게 지급하고 분쟁 상태 해제
- `workerSelfRelease(employer)`: `ESCROW_TIMELOCK`(7일)이 지나도 admin이 처리하지 않으면 **근로자 본인이 직접 인출** — admin 방치로 자금이 갇히는 중앙화 리스크를 제거하는 무신뢰 폴백
- `dismissDispute(employer, worker)`: admin이 "근로자 주장 근거 없음"으로 판정해 **분쟁 플래그만** 해제
- `withdrawDispute(employer)`: **신고한 근로자 본인**이 자기 신고를 철회 (오신고 정정·당사자 합의)
- `setEmployerBusinessId(businessIdHash)`: 등록 고용주가 사업자 식별 정보의 해시를 기록 (자기신고 값이며 실제 증명은 오프체인 KYC 필요)

> **왜 '고용주 환불' 함수가 없는가**: 에스크로에 보관된 돈은 근로자가 **실제로 일한 대가**이므로,
> 계약서 조항에 대한 분쟁이 근거 없다고 판정되더라도 임금 자체는 환불 대상이 아닙니다. 그래서
> `dismissDispute`/`withdrawDispute`는 둘 다 `escrowBalance == 0`을 요구하며, 보관액이 있으면 먼저
> `releaseEscrow()`로 근로자에게 지급해야 합니다(그 함수가 분쟁도 함께 해제). 이 분리 덕분에
> "허위 신고는 되돌릴 수 있지만, 되돌리는 과정에서 임금이 환불·동결되지는 않는다"가 보장됩니다.

**신뢰 모델**: `unfairScoreBps`는 근로자가 제출하는 주장(assertion)이며, AI 추론 자체를 암호학적으로 증명하지는 않습니다(zk-ML이 아님). 대신 "누가·언제·어떤 문서에·어떤 점수를 주장했는지"가 위변조 불가능하게 기록되고, 그 기록이 스마트 컨트랙트의 실행 경로(직접 지급 → 에스크로 전환)를 자동으로 바꾼다는 점이 핵심입니다.

### 보안 검토

[Slither](https://github.com/crytic/slither)로 정적 분석을 실행했으며, 심각한 취약점(재진입 공격 등)은 발견되지 않았습니다. 남은 정보성 항목 2종은 의도적으로 유지했습니다 — ① low-level call(`settleWage`/`releaseEscrow`/`workerSelfRelease`)은 모두 `require(sent, ...)`로 결과를 검증하는 표준 ETH 전송 패턴이고, ② `workerSelfRelease`의 `block.timestamp` 비교는 **7일 타임락**이라 블록 타임스탬프의 미세한 조작 여지가 영향을 주지 않습니다.

재진입 안전성은 별도의 재진입 가드(`nonReentrant`)가 아니라 **Checks-Effects-Interactions 순서**에서 나옵니다. 외부 송금 **전에** 상태를 먼저 확정하며(잔액 0, 분쟁 해제), `settleWage`는 추가로 접근제어(등록 고용주 검사)가 거듭니다. 단, `workerSelfRelease`는 **접근제어가 없고**(누구나 호출 가능) CEI + `key`가 `msg.sender`에서 파생되는 구조만으로 안전합니다 — 자기 몫만 인출됩니다.

## 알려진 한계 (정직한 기록)

이 프로젝트는 수업 기간 내에 완성한 **개념 증명(PoC)**이며, 아래 한계를 숨기지 않고 명시합니다. 각 항목의 자세한 설명은 위 해당 절에 있습니다.

| 한계 | 내용 | 해결 방향 |
|---|---|---|
| 금액 단위 | 원화 최저임금을 `wei`로 그대로 대입하므로 온체인 금액이 원화와 1:1 대응하지 않음 | 원화 스테이블코인(ERC-20) 정산으로 단위 고정 |
| 분류기 규모 | 118문장 학습 / held-out 16문장(94%) — 법률 자문 수준 정확도 아님 | 대규모 라벨링 데이터셋 구축 |
| 신뢰 모델 | `unfairScoreBps`는 근로자의 **자기 주장**이며 AI 추론 자체를 암호학적으로 증명하지 않음(zk-ML 아님) | 판정 기록의 위변조 불가능성 + 실행 경로 자동 전환으로 대체 |
| 신원 확인 | 사업자 식별 해시는 자기신고 값 | 오프체인 KYC 연동 필요 |
| 확률 보정 | 온도 스케일링 T=4는 held-out 최적값이 아니라 표본 크기를 근거로 사전 고정한 값 | 데이터 확보 후 재보정 |

## 라이선스

[MIT](./LICENSE)
