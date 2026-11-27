// index.html의 connectWallet()/runChainSettle()이 실제로 컨트랙트와
// 어떻게 상호작용하는지 브라우저 없이 재현해서 검증하는 스크립트.
import { ethers } from "ethers";
import { readFileSync } from "node:fs";

const configSrc = readFileSync(new URL("../web3/contract-config.js", import.meta.url), "utf8");
const jsonPart = configSrc.slice(
  configSrc.indexOf("window.ALBA_GUARD_CONFIG =") + "window.ALBA_GUARD_CONFIG =".length,
);
const config = new Function(`return ${jsonPart}`)();

const EMPLOYER_PRIVATE_KEY =
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"; // Hardhat 로컬 테스트 계정 #0
const WORKER_ADDRESS = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8"; // 테스트 계정 #1

async function main() {
  const provider = new ethers.JsonRpcProvider("http://127.0.0.1:8545");
  const employer = new ethers.Wallet(EMPLOYER_PRIVATE_KEY, provider);

  const contract = new ethers.Contract(config.address, config.abi, employer);

  const wage = 10_320n; // 2026년 확정 최저시급 (고용노동부 고시)
  const hours = 20n;

  const [basePay, holidayPay, totalPay] = await contract.calculateTotalPay(hours, wage);
  console.log("calculateTotalPay ->", { basePay, holidayPay, totalPay });

  const blockBefore = await provider.getBlockNumber();
  const balanceBefore = await provider.getBalance(WORKER_ADDRESS, blockBefore);

  const tx = await contract.settleWage(WORKER_ADDRESS, hours, wage, { value: totalPay });
  const receipt = await tx.wait();
  console.log("settleWage tx hash ->", receipt.hash, "block ->", receipt.blockNumber);

  // 특정 블록 번호를 명시해서 조회해야 한다. 인자 없이 getBalance()를 연달아 호출하면
  // ethers v6 provider가 "latest" 태그를 짧은 시간 캐싱해서, 방금 채굴된 블록이 있어도
  // 이전 블록 기준 값을 그대로 돌려주는 경우가 있다 (실제로 이 스크립트를 만들면서 겪은 문제).
  const balanceAfter = await provider.getBalance(WORKER_ADDRESS, receipt.blockNumber);
  console.log("worker balance delta ->", balanceAfter - balanceBefore);

  const count = await contract.getSettlementCount();
  console.log("total settlements recorded on-chain ->", count.toString());

  if (balanceAfter - balanceBefore !== totalPay) {
    throw new Error("FAIL: worker did not receive the exact settlement amount");
  }
  console.log("\n✅ 프론트엔드가 사용할 것과 동일한 흐름(calculateTotalPay -> settleWage)이 실제 로컬 체인에서 정상 동작함");
}

main().catch((err) => {
  console.error("❌ 검증 실패:", err);
  process.exit(1);
});
