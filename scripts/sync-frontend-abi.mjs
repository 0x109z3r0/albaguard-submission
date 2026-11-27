// 컴파일 산출물(artifacts)의 ABI를 두 프런트엔드 설정 파일에 그대로 복사한다.
//   - web3/contract-config.js        (순수 HTML 버전, window 전역)
//   - react-app/src/contractConfig.js (React 버전, ESM export)
//
// 왜 필요한가: 두 config의 ABI를 손으로 유지하면 컨트랙트에 함수를 추가할 때마다
// "ABI 드리프트"(프런트엔드가 선언한 시그니처 ≠ 실제 컨트랙트)가 생긴다. 드리프트가 있으면
// 브라우저에서 없는 함수를 호출해 revert되거나, 디코딩이 깨진다.
//
// 사용법: npx hardhat compile && node scripts/sync-frontend-abi.mjs
//   (주소는 각 파일에 설정된 기존 값을 그대로 보존한다 — ABI만 갱신)

import { readFileSync, writeFileSync } from "node:fs";

const ARTIFACT = "artifacts/contracts/AlbaGuard.sol/AlbaGuard.json";
const PLAIN = "web3/contract-config.js";
const REACT = "react-app/src/contractConfig.js";

const { abi } = JSON.parse(readFileSync(ARTIFACT, "utf8"));
const abiJson = JSON.stringify(abi, null, 2);

/** 기존 파일에서 현재 설정된 컨트랙트 주소를 뽑아낸다 (주소는 수동 관리 값이라 보존). */
function currentAddress(path) {
  const src = readFileSync(path, "utf8");
  const m = src.match(/"address"\s*:\s*"(0x[0-9a-fA-F]{40})"|address:\s*"(0x[0-9a-fA-F]{40})"/);
  if (!m) throw new Error(`주소를 찾을 수 없음: ${path}`);
  return m[1] ?? m[2];
}

/** 파일 상단의 주석 블록(사용 설명)을 보존하기 위해 첫 코드 줄 이전까지를 잘라낸다. */
function leadingComments(path, firstCodeMarker) {
  const src = readFileSync(path, "utf8");
  const idx = src.indexOf(firstCodeMarker);
  if (idx === -1) throw new Error(`시작 지점을 찾을 수 없음: ${path}`);
  return src.slice(0, idx);
}

// ── 1. 순수 HTML 버전 ──────────────────────────────────────────
{
  const address = currentAddress(PLAIN);
  const header = leadingComments(PLAIN, "window.ALBA_GUARD_CONFIG");
  const out = `${header}window.ALBA_GUARD_CONFIG = {
  address: "${address}",
  abi: ${abiJson.split("\n").join("\n  ")}
};
`;
  writeFileSync(PLAIN, out);
  console.log(`✅ ${PLAIN} — ABI ${abi.length}항목, address ${address}`);
}

// ── 2. React 버전 ─────────────────────────────────────────────
{
  const address = currentAddress(REACT);
  const out = `// web3/contract-config.js와 동일 (ABI + 주소). 자동 생성: node scripts/sync-frontend-abi.mjs
export const ALBA_GUARD_CONFIG = ${JSON.stringify({ address, abi }, null, 2)};
`;
  writeFileSync(REACT, out);
  console.log(`✅ ${REACT} — ABI ${abi.length}항목, address ${address}`);
}

// ── 3. 드리프트 재검증 (쓰고 나서 다시 읽어 시그니처 단위로 대조) ──
const sigs = (list) =>
  new Set(
    list
      .filter((e) => e.type === "function")
      .map((e) => `${e.name}(${(e.inputs ?? []).map((i) => i.type).join(",")})`),
  );

const expected = sigs(abi);
for (const [label, path, pattern] of [
  ["plain", PLAIN, /window\.ALBA_GUARD_CONFIG\s*=\s*([\s\S]*);\s*$/],
  ["react", REACT, /export const ALBA_GUARD_CONFIG\s*=\s*([\s\S]*);\s*$/],
]) {
  const src = readFileSync(path, "utf8");
  const body = src.match(pattern)?.[1];
  // JSON이 아닌 JS 객체 리터럴이므로 Function으로 안전하게 평가 (로컬 빌드 스크립트 전용)
  const parsed = new Function(`return (${body})`)();
  const got = sigs(parsed.abi);
  const missing = [...expected].filter((s) => !got.has(s));
  const extra = [...got].filter((s) => !expected.has(s));
  if (missing.length || extra.length) {
    console.error(`❌ ${label} 드리프트 — 누락 ${missing}, 초과 ${extra}`);
    process.exit(1);
  }
  console.log(`✅ ${label} 드리프트 없음 (${got.size}/${expected.size} 함수 시그니처 일치)`);
}
