// 허위/오신고 복구 경로(dismissDispute / withdrawDispute)를 로컬 체인에서 재현 검증한다.
//
// 배경: 2026-11-02 발견된 버그 — escrowBalance가 0인 분쟁 플래그를 해제할 수 있는 함수가
// 아예 없어서, 정산 **이전에** 들어온 허위 신고가 영구 고착되고 그 (고용주,근로자) 쌍의
// 모든 향후 정산이 강제로 에스크로로 갔다. releaseEscrow는 `require(amount > 0)` 때문에
// revert되고, workerSelfRelease도 같은 이유로 막히고, 낮은 점수 재신고도 하향 분기가 없어
// 해제되지 않았다. 즉 **복구 불가능한 그리핑/DoS**였다.
//
// 이 스크립트는 단위 테스트(아티팩트 ABI)와 달리 **프런트엔드가 실제로 쓰는 config ABI**로
// 라이브 RPC를 통해 검증한다 — 브라우저 데모에서도 이 경로가 도는지 확인하는 것이 목적.
//
// 사용법:
//   1) npx hardhat node
//   2) npx hardhat ignition deploy ignition/modules/AlbaGuard.ts --network localhost --reset
//   3) web3/contract-config.js의 address를 배포 주소로 바꾸고
//   4) node scripts/verify-false-flag-recovery.mjs
import { ethers } from "ethers";
import { readFileSync } from "node:fs";

const configSrc = readFileSync(new URL("../web3/contract-config.js", import.meta.url), "utf8");
const jsonPart = configSrc.slice(
  configSrc.indexOf("window.ALBA_GUARD_CONFIG =") + "window.ALBA_GUARD_CONFIG =".length,
);
const config = new Function(`return ${jsonPart}`)();

const ADMIN_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // Hardhat #0
const WORKER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"; // Hardhat #1

const MIN_WAGE = 10_320n;

function assert(cond, msg) {
  if (!cond) throw new Error(`FAIL: ${msg}`);
}

/** 트랜잭션이 기대한 이유로 revert되는지 확인 */
async function expectRevert(promise, needle, label) {
  try {
    await promise;
  } catch (e) {
    const msg = e.shortMessage ?? e.message ?? "";
    assert(msg.includes(needle), `${label} — 다른 이유로 revert: ${msg}`);
    console.log(`   ✅ ${label} (기대대로 revert: "${needle}")`);
    return;
  }
  throw new Error(`FAIL: ${label} — revert되어야 하는데 성공함`);
}

async function main() {
  // cacheTimeout: -1 로 ethers v6의 내부 상태 캐시를 끈다.
  // (끄지 않으면 "latest" 기준 nonce/잔액을 짧게 캐싱해서, 연속 트랜잭션에서
  //  "Nonce too low"가 나거나 방금 채굴된 블록의 잔액 변화를 놓친다 —
  //  verify-frontend-flow.mjs에서 이미 겪었던 것과 같은 문제)
  const provider = new ethers.JsonRpcProvider("http://127.0.0.1:8545", undefined, {
    cacheTimeout: -1,
    staticNetwork: true,
  });
  const employer = new ethers.Wallet(ADMIN_KEY, provider);
  const worker = new ethers.Wallet(WORKER_KEY, provider);

  const asEmployer = new ethers.Contract(config.address, config.abi, employer);
  const asWorker = new ethers.Contract(config.address, config.abi, worker);

  console.log(`컨트랙트: ${config.address}`);
  console.log(`고용주/admin: ${employer.address}\n근로자: ${worker.address}\n`);

  const fairDoc = ethers.keccak256(
    ethers.toUtf8Bytes("근로계약서\n시급 : 11000원\n급여는 매월 25일에 지급한다"),
  );
  const { totalPay } = await asEmployer.calculateTotalPay(20, MIN_WAGE);

  // ── 시나리오 A: 허위 신고 → admin이 해제 → 정산이 다시 직접 송금 ──
  console.log("[A] 공정한 계약서에 대한 허위 신고(100%)를 admin이 해제하는 경로");

  let status = await asEmployer.getDisputeStatus(employer.address, worker.address);
  assert(!status.disputed, "시작 상태가 이미 분쟁 — 이전 실행 잔재 의심 (--reset 후 재시도)");

  console.log("1) 근로자가 공정한 계약서를 100%로 허위 신고");
  await (await asWorker.flagDispute(employer.address, fairDoc, 10000)).wait();
  status = await asEmployer.getDisputeStatus(employer.address, worker.address);
  assert(status.disputed, "임계값 이상인데 분쟁 전환 안 됨");
  assert(status.escrowed === 0n, "정산 전인데 에스크로가 0이 아님");
  console.log(`   disputed=${status.disputed}, escrowed=${status.escrowed}`);

  console.log("2) (버그 재현) 보관액이 0이라 기존 해제 경로는 전부 막힌다");
  await expectRevert(
    asEmployer.releaseEscrow.staticCall(employer.address, worker.address),
    "no escrow balance",
    "admin releaseEscrow",
  );
  await expectRevert(
    asWorker.workerSelfRelease.staticCall(employer.address),
    "no escrow balance",
    "근로자 workerSelfRelease",
  );

  console.log("3) (수정된 경로) admin이 dismissDispute로 근거 없는 분쟁을 해제");
  const dismissRc = await (await asEmployer.dismissDispute(employer.address, worker.address)).wait();
  console.log(`   tx: ${dismissRc.hash} block: ${dismissRc.blockNumber}`);
  status = await asEmployer.getDisputeStatus(employer.address, worker.address);
  assert(!status.disputed, "dismissDispute 후에도 분쟁 상태");
  console.log(`   disputed=${status.disputed}`);

  console.log("4) 핵심 회귀 검증: 이제 정산이 에스크로가 아니라 근로자에게 직접 송금되어야 함");
  const beforeA = await provider.getBalance(worker.address, await provider.getBlockNumber());
  const settleRc = await (
    await asEmployer.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay })
  ).wait();
  const afterA = await provider.getBalance(worker.address, settleRc.blockNumber);
  assert(
    afterA - beforeA === totalPay,
    `직접 송금 실패 — delta=${afterA - beforeA}, 기대=${totalPay}`,
  );
  console.log(`   ✅ 근로자 직접 수령 +${(afterA - beforeA).toString()} (에스크로로 가지 않음)\n`);

  // ── 시나리오 B: 근로자 본인이 신고를 철회 (admin 없이 복구) ──
  console.log("[B] 근로자 본인이 오신고를 직접 철회하는 경로 (admin 불필요)");
  await (await asWorker.flagDispute(employer.address, fairDoc, 9000)).wait();
  status = await asEmployer.getDisputeStatus(employer.address, worker.address);
  assert(status.disputed, "재신고가 분쟁으로 전환 안 됨");
  console.log(`1) 재신고 후 disputed=${status.disputed}`);

  const wdRc = await (await asWorker.withdrawDispute(employer.address)).wait();
  console.log(`2) 근로자 withdrawDispute — tx: ${wdRc.hash}`);
  status = await asEmployer.getDisputeStatus(employer.address, worker.address);
  assert(!status.disputed, "withdrawDispute 후에도 분쟁 상태");
  console.log(`   ✅ disputed=${status.disputed} (admin 개입 없이 복구됨)\n`);

  // ── 시나리오 C: 보관액이 있으면 해제 불가 (임금이 환불·동결되지 않음) ──
  console.log("[C] 보관액이 있는 동안에는 해제가 막힌다 — 일한 임금이 먼저 지급되어야 함");
  await (await asWorker.flagDispute(employer.address, fairDoc, 9500)).wait();
  await (await asEmployer.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay })).wait();
  status = await asEmployer.getDisputeStatus(employer.address, worker.address);
  assert(status.escrowed === totalPay, `에스크로 금액 불일치: ${status.escrowed}`);
  console.log(`1) 분쟁 상태 정산 → 에스크로 ${status.escrowed} 잠김`);

  await expectRevert(
    asEmployer.dismissDispute.staticCall(employer.address, worker.address),
    "release escrow to worker first",
    "admin dismissDispute",
  );
  await expectRevert(
    asWorker.withdrawDispute.staticCall(employer.address),
    "release escrow to worker first",
    "근로자 withdrawDispute",
  );

  console.log("2) 정상 경로: releaseEscrow가 근로자에게 지급하면서 분쟁도 함께 해제");
  const beforeC = await provider.getBalance(worker.address, await provider.getBlockNumber());
  const relRc = await (await asEmployer.releaseEscrow(employer.address, worker.address)).wait();
  const afterC = await provider.getBalance(worker.address, relRc.blockNumber);
  assert(afterC - beforeC === totalPay, `해제 금액 불일치: ${afterC - beforeC}`);
  status = await asEmployer.getDisputeStatus(employer.address, worker.address);
  assert(!status.disputed, "releaseEscrow 후에도 분쟁 상태");
  console.log(`   ✅ 근로자 +${(afterC - beforeC).toString()}, disputed=${status.disputed}`);

  console.log("\n🎉 전체 통과 — 허위/오신고 복구 경로가 프런트엔드 config ABI로도 정상 동작함");
}

main().catch((e) => {
  console.error(`\n❌ ${e.message}`);
  process.exit(1);
});
