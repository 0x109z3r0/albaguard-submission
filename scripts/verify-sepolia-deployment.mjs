// 배포된 Sepolia 컨트랙트를 **Hardhat/Ignition과 무관한 공용 RPC**로 독립 검증한다.
//
// 왜: Ignition의 "successfully deployed 🚀" 메시지를 그대로 믿지 않는다. 별도 경로로
// ① 바이트코드가 실제로 존재하는지, ② 상수/상태가 기대값인지, ③ **이번 재배포의 핵심인
// 신규 함수들(타임락·신원·허위신고 복구)이 실제로 올라갔는지**를 직접 확인한다.
//
// 신규 함수는 대부분 비(非)view라서 값을 못 읽는다. 대신 `eth_call`로 호출해 보고
// **기대한 require 메시지로 revert되는지**를 본다 — 함수가 존재하고 실행됐다는 증거다.
// (함수가 없으면 selector 불일치로 다른 방식으로 실패한다)
//
// 사용법: node scripts/verify-sepolia-deployment.mjs [주소]
import { ethers } from "ethers";
import { readFileSync } from "node:fs";

const RPC = "https://ethereum-sepolia-rpc.publicnode.com";

const configSrc = readFileSync(new URL("../web3/contract-config.js", import.meta.url), "utf8");
const config = new Function(
  `return ${configSrc.slice(configSrc.indexOf("window.ALBA_GUARD_CONFIG =") + "window.ALBA_GUARD_CONFIG =".length)}`,
)();

const ADDRESS = process.argv[2] ?? config.address;
const EXPECTED_ADMIN = "0xdC8794a0E1a7497a59A2CE9916BB9081E5077A65";

let pass = 0;
let fail = 0;
function check(label, ok, detail) {
  if (ok) {
    pass += 1;
    console.log(`  ✅ ${label}${detail ? ` — ${detail}` : ""}`);
  } else {
    fail += 1;
    console.log(`  ❌ ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC, undefined, {
    cacheTimeout: -1,
    staticNetwork: true,
  });
  const net = await provider.getNetwork();
  console.log(`RPC: ${RPC}`);
  console.log(`chainId: ${net.chainId} (Sepolia=11155111)`);
  console.log(`대상 주소: ${ADDRESS}\n`);

  // ── 1. 바이트코드 존재 ──
  console.log("[1] 바이트코드 존재 확인 (eth_getCode)");
  const code = await provider.getCode(ADDRESS);
  check("배포된 코드 있음", code !== "0x" && code.length > 2, `${(code.length - 2) / 2} bytes`);

  const c = new ethers.Contract(ADDRESS, config.abi, provider);

  // ── 2. 상태·상수 ──
  console.log("\n[2] 상태 변수 / 상수 (기존 기능 회귀 확인)");
  const admin = await c.admin();
  check(
    "admin = 배포자",
    admin.toLowerCase() === EXPECTED_ADMIN.toLowerCase(),
    admin,
  );
  const minWage = await c.minWagePerHour();
  check("minWagePerHour = 10320", minWage === 10320n, minWage.toString());
  const threshold = await c.DISPUTE_THRESHOLD_BPS();
  check("DISPUTE_THRESHOLD_BPS = 6000", threshold === 6000n, threshold.toString());
  const registered = await c.isRegisteredEmployer(EXPECTED_ADMIN);
  check("배포자가 고용주로 자동 등록됨", registered === true, String(registered));

  // ── 3. 신규 기능이 실제로 올라갔는가 (이번 재배포의 핵심) ──
  console.log("\n[3] 신규 기능 존재 확인 — 이번 재배포의 목적");

  // 3-1. 타임락: view 상수라 값으로 직접 확인
  const timelock = await c.ESCROW_TIMELOCK();
  check(
    "ESCROW_TIMELOCK = 7일(604800초)  ← 무신뢰 폴백",
    timelock === 604800n,
    `${timelock} (${Number(timelock) / 86400}일)`,
  );

  // 3-2. employerBusinessId: view 매핑이라 조회 가능 (미설정이면 0x00..00)
  const bizId = await c.employerBusinessId(EXPECTED_ADMIN);
  check(
    "employerBusinessId 조회 가능  ← 신원 주장 기록",
    typeof bizId === "string" && bizId.length === 66,
    `${bizId.slice(0, 10)}… (미설정이므로 0 정상)`,
  );

  // 3-3. 비(非)view 신규 함수들: eth_call로 기대 revert 메시지 확인
  //
  // ⚠️ `from`을 반드시 지정해야 한다. eth_call의 기본 호출자는 zero address라서
  // onlyAdmin 함수는 본래 검사(not in dispute 등)에 닿기도 전에 "caller is not admin"으로
  // 걸린다. admin 주소로 호출해야 의도한 분기까지 실제로 들어간다.
  const zero = ethers.ZeroAddress;
  const asAdmin = { from: EXPECTED_ADMIN };
  const probes = [
    {
      label: "dismissDispute 존재  ← 허위신고 해제(admin)",
      call: () => c.dismissDispute.staticCall(EXPECTED_ADMIN, EXPECTED_ADMIN, asAdmin),
      needle: "not in dispute",
    },
    {
      label: "withdrawDispute 존재  ← 근로자 본인 철회",
      call: () => c.withdrawDispute.staticCall(EXPECTED_ADMIN, asAdmin),
      needle: "not in dispute",
    },
    {
      label: "workerSelfRelease 존재  ← 타임락 자체 인출",
      call: () => c.workerSelfRelease.staticCall(EXPECTED_ADMIN, asAdmin),
      needle: "no escrow balance",
    },
    {
      label: "releaseEscrow 존재 (기존)",
      call: () => c.releaseEscrow.staticCall(EXPECTED_ADMIN, zero, asAdmin),
      needle: "invalid worker address",
    },
    {
      label: "dismissDispute의 onlyAdmin 접근제어가 라이브에서 작동",
      call: () => c.dismissDispute.staticCall(EXPECTED_ADMIN, EXPECTED_ADMIN, { from: zero }),
      needle: "caller is not admin",
    },
  ];

  for (const { label, call, needle } of probes) {
    try {
      await call();
      check(label, false, "revert되어야 하는데 성공함 (예상과 다름)");
    } catch (e) {
      const msg = e.reason ?? e.shortMessage ?? e.message ?? "";
      check(label, msg.includes(needle), `revert "${msg.slice(0, 60)}"`);
    }
  }

  // ── 4. 구버전과 구별되는지 ──
  console.log("\n[4] 구버전 배포본과의 구별");
  const OLD = "0xFfb7a81358edE46A77dc991e12f5B4097d52bd7A";
  const oldC = new ethers.Contract(OLD, config.abi, provider);
  let oldHasTimelock = true;
  try {
    await oldC.ESCROW_TIMELOCK();
  } catch {
    oldHasTimelock = false;
  }
  check(
    `구버전 ${OLD.slice(0, 10)}…에는 ESCROW_TIMELOCK이 없음 (교체가 필요했던 이유)`,
    oldHasTimelock === false,
    oldHasTimelock ? "구버전에도 있음?!" : "확인됨",
  );

  console.log(`\n${"─".repeat(60)}`);
  console.log(`통과 ${pass} / 실패 ${fail}`);
  console.log(`Etherscan: https://sepolia.etherscan.io/address/${ADDRESS}`);
  if (fail > 0) process.exit(1);
  console.log("\n🎉 독립 검증 통과 — 신규 기능이 모두 라이브에 올라갔음");
}

main().catch((e) => {
  console.error(`\n❌ ${e.message}`);
  process.exit(1);
});
