// index.html이 사용할 것과 동일한 흐름(독소조항 탐지 -> 온체인 분쟁 신고 -> 정산 시 자동 에스크로
// -> 관리자 승인 후 해제)을 브라우저 없이 로컬 체인에서 재현해서 검증한다.
import { ethers } from "ethers";
import { readFileSync } from "node:fs";

const configSrc = readFileSync(new URL("../web3/contract-config.js", import.meta.url), "utf8");
const jsonPart = configSrc.slice(configSrc.indexOf("window.ALBA_GUARD_CONFIG =") + "window.ALBA_GUARD_CONFIG =".length);
const config = new Function(`return ${jsonPart}`)();

const ADMIN_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // Hardhat 계정 #0 (admin/employer)
const WORKER_KEY = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d"; // Hardhat 계정 #1 (worker)

async function main() {
  const provider = new ethers.JsonRpcProvider("http://127.0.0.1:8545");
  const employer = new ethers.Wallet(ADMIN_KEY, provider);
  const worker = new ethers.Wallet(WORKER_KEY, provider);

  const asEmployer = new ethers.Contract(config.address, config.abi, employer);
  const asWorker = new ethers.Contract(config.address, config.abi, worker);

  const documentText = "근로계약서\n시급 : 9500원\n퇴사 시 급여를 지급하지 않는다";
  const documentHash = ethers.keccak256(ethers.toUtf8Bytes(documentText));
  const unfairScoreBps = 9200; // 92% — 실제 프론트엔드 분류기가 낼 법한 고신뢰 불공정 점수 예시

  console.log("1) 분쟁 신고 전 상태 확인");
  let status = await asEmployer.getDisputeStatus(employer.address, worker.address);
  console.log("   disputed:", status.disputed, "escrowed:", status.escrowed.toString());
  if (status.disputed) throw new Error("FAIL: 이미 분쟁 상태 (이전 테스트 잔재 의심)");

  console.log("2) 근로자가 온체인에 분쟁 신고 (flagDispute)");
  const flagTx = await asWorker.flagDispute(employer.address, documentHash, unfairScoreBps);
  const flagReceipt = await flagTx.wait();
  console.log("   tx:", flagReceipt.hash, "block:", flagReceipt.blockNumber);

  status = await asEmployer.getDisputeStatus(employer.address, worker.address);
  console.log("   신고 후 disputed:", status.disputed, "documentHash 일치:", status.documentHash === documentHash);
  if (!status.disputed) throw new Error("FAIL: 임계값 이상 점수인데 분쟁 상태로 전환 안 됨");

  console.log("3) 분쟁 상태에서 정산 시도 -> 근로자에게 직접 송금되면 안 되고 에스크로로 가야 함");
  const { totalPay } = await asEmployer.calculateTotalPay(20, 10320n);
  const workerBalanceBefore = await provider.getBalance(worker.address);
  const settleTx = await asEmployer.settleWage(worker.address, 20, 10320n, { value: totalPay });
  const settleReceipt = await settleTx.wait();
  const workerBalanceAtSettleBlock = await provider.getBalance(worker.address, settleReceipt.blockNumber);
  const delta = workerBalanceAtSettleBlock - workerBalanceBefore;
  console.log("   정산 tx:", settleReceipt.hash, "근로자 잔액 변화:", delta.toString(), "(0이어야 정상 — 직접 송금 안 됨)");
  if (delta !== 0n) throw new Error("FAIL: 분쟁 상태인데 근로자에게 직접 송금됨");

  status = await asEmployer.getDisputeStatus(employer.address, worker.address);
  console.log("   에스크로 잔액:", status.escrowed.toString(), "(정산액과 일치해야 함:", totalPay.toString(), ")");
  if (status.escrowed !== totalPay) throw new Error("FAIL: 에스크로 잔액이 정산액과 다름");

  console.log("4) 관리자가 에스크로 해제 -> 이제 근로자에게 실제로 지급되어야 함");
  const workerBalanceBeforeRelease = await provider.getBalance(worker.address);
  // 같은 지갑으로 연속 트랜잭션을 보낼 때 캐시된 nonce가 어긋나는 경우가 있어, 명시적으로 최신 nonce를 다시 조회한다.
  const freshNonce = await provider.getTransactionCount(employer.address, "latest");
  const releaseTx = await asEmployer.releaseEscrow(employer.address, worker.address, {
    nonce: freshNonce,
  });
  const releaseReceipt = await releaseTx.wait();
  const workerBalanceAfterRelease = await provider.getBalance(worker.address, releaseReceipt.blockNumber);
  const releaseDelta = workerBalanceAfterRelease - workerBalanceBeforeRelease;
  console.log("   해제 tx:", releaseReceipt.hash, "근로자 잔액 변화:", releaseDelta.toString());
  if (releaseDelta !== totalPay) throw new Error("FAIL: 해제 금액이 정산액과 다름");

  status = await asEmployer.getDisputeStatus(employer.address, worker.address);
  console.log("   해제 후 disputed:", status.disputed, "escrowed:", status.escrowed.toString());
  if (status.disputed || status.escrowed !== 0n) throw new Error("FAIL: 해제 후에도 분쟁/에스크로 상태가 안 풀림");

  console.log("\n✅ AI 판정 -> 온체인 분쟁 신고 -> 자동 에스크로 -> 관리자 해제, 전체 흐름이 실제 로컬 체인에서 정상 동작함");
}

main().catch((err) => {
  console.error("❌ 검증 실패:", err.message || err);
  process.exit(1);
});
