import { anyUint } from "@nomicfoundation/hardhat-ethers-chai-matchers/withArgs";
import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.create();

const MIN_WAGE = 10_320n; // 2026년 확정 최저시급 (고용노동부 고시, wei 단위로 취급, 데모 목적)

async function deployAlbaGuard() {
  return ethers.deployContract("AlbaGuard", [MIN_WAGE]);
}

describe("AlbaGuard", function () {
  describe("최저임금 설정", function () {
    it("배포 시 지정한 최저임금으로 초기화된다", async function () {
      const albaGuard = await deployAlbaGuard();
      expect(await albaGuard.minWagePerHour()).to.equal(MIN_WAGE);
    });

    it("admin은 최저임금을 갱신할 수 있다", async function () {
      const albaGuard = await deployAlbaGuard();
      await expect(albaGuard.updateMinWage(12_000n))
        .to.emit(albaGuard, "MinWageUpdated")
        .withArgs(MIN_WAGE, 12_000n);
      expect(await albaGuard.minWagePerHour()).to.equal(12_000n);
    });

    it("admin이 아니면 최저임금을 갱신할 수 없다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, other] = await ethers.getSigners();
      await expect(
        albaGuard.connect(other).updateMinWage(12_000n),
      ).to.be.revertedWith("AlbaGuard: caller is not admin");
    });
  });

  describe("고용주 인증", function () {
    it("배포자(admin)는 자동으로 고용주로 등록된다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer] = await ethers.getSigners();
      expect(await albaGuard.isRegisteredEmployer(deployer.address)).to.equal(
        true,
      );
    });

    it("등록되지 않은 계정은 고용주로서 정산을 시도할 수 없다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, worker, unregisteredEmployer] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await expect(
        albaGuard
          .connect(unregisteredEmployer)
          .settleWage(worker.address, 20, MIN_WAGE, { value: totalPay }),
      ).to.be.revertedWith("AlbaGuard: caller is not a registered employer");
    });

    it("admin이 등록한 계정은 고용주로서 정산할 수 있다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, worker, newEmployer] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await expect(albaGuard.registerEmployer(newEmployer.address))
        .to.emit(albaGuard, "EmployerRegistered")
        .withArgs(newEmployer.address);

      await expect(
        albaGuard
          .connect(newEmployer)
          .settleWage(worker.address, 20, MIN_WAGE, { value: totalPay }),
      ).to.not.revert(ethers);
    });

    it("admin이 아니면 고용주를 등록할 수 없다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, other, newEmployer] = await ethers.getSigners();

      await expect(
        albaGuard.connect(other).registerEmployer(newEmployer.address),
      ).to.be.revertedWith("AlbaGuard: caller is not admin");
    });
  });

  describe("AI 판정 기반 분쟁 에스크로 (flagDispute / settleWage / releaseEscrow)", function () {
    const DOC_HASH = ethers.keccak256(ethers.toUtf8Bytes("샘플 근로계약서 원문"));

    it("등록된 고용주가 아니면 분쟁 신고를 할 수 없다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, worker, unregisteredEmployer] = await ethers.getSigners();
      await expect(
        albaGuard
          .connect(worker)
          .flagDispute(unregisteredEmployer.address, DOC_HASH, 7000),
      ).to.be.revertedWith("AlbaGuard: employer is not registered");
    });

    it("점수가 10000(100%)을 초과하면 신고할 수 없다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      await expect(
        albaGuard.connect(worker).flagDispute(deployer.address, DOC_HASH, 10001),
      ).to.be.revertedWith("AlbaGuard: score exceeds 100%");
    });

    it("임계값(60%) 미만 점수는 기록만 되고 분쟁 상태로 전환되지 않는다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();

      await albaGuard.connect(worker).flagDispute(deployer.address, DOC_HASH, 5999);

      const status = await albaGuard.getDisputeStatus(deployer.address, worker.address);
      expect(status.disputed).to.equal(false);
      expect(status.unfairScoreBps).to.equal(5999n);
      expect(status.documentHash).to.equal(DOC_HASH);
    });

    it("임계값(60%) 이상 점수를 신고하면 분쟁 상태로 전환되고 이벤트가 발생한다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();

      await expect(
        albaGuard.connect(worker).flagDispute(deployer.address, DOC_HASH, 8500),
      )
        .to.emit(albaGuard, "DisputeFlagged")
        .withArgs(deployer.address, worker.address, DOC_HASH, 8500n, anyUint);

      const status = await albaGuard.getDisputeStatus(deployer.address, worker.address);
      expect(status.disputed).to.equal(true);
    });

    it("분쟁 상태에서 정산하면 근로자에게 직접 송금되지 않고 에스크로에 쌓인다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await albaGuard.connect(worker).flagDispute(deployer.address, DOC_HASH, 9000);

      const balanceBefore = await ethers.provider.getBalance(worker.address);

      await expect(
        albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay }),
      )
        .to.emit(albaGuard, "PaymentEscrowed")
        .withArgs(worker.address, deployer.address, 0n, totalPay);

      // 근로자 잔액은 (가스비를 안 낸 입장이므로) 전혀 변하지 않아야 한다 — 직접 송금이 안 됐다는 증거
      const balanceAfter = await ethers.provider.getBalance(worker.address);
      expect(balanceAfter).to.equal(balanceBefore);

      const status = await albaGuard.getDisputeStatus(deployer.address, worker.address);
      expect(status.escrowed).to.equal(totalPay);

      const record = await albaGuard.getSettlement(0n);
      expect(record.escrowed).to.equal(true);
    });

    it("분쟁이 아닌 상태의 정산은 기존처럼 즉시 직접 송금된다 (회귀 확인)", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, worker] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      const balanceBefore = await ethers.provider.getBalance(worker.address);
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });
      const balanceAfter = await ethers.provider.getBalance(worker.address);

      expect(balanceAfter - balanceBefore).to.equal(totalPay);
    });

    it("admin만 에스크로를 해제할 수 있다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker, other] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await albaGuard.connect(worker).flagDispute(deployer.address, DOC_HASH, 9000);
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });

      await expect(
        albaGuard.connect(other).releaseEscrow(deployer.address, worker.address),
      ).to.be.revertedWith("AlbaGuard: caller is not admin");
    });

    it("에스크로 해제 시 근로자에게 자금이 지급되고 분쟁 상태가 풀린다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await albaGuard.connect(worker).flagDispute(deployer.address, DOC_HASH, 9000);
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });

      const balanceBefore = await ethers.provider.getBalance(worker.address);

      await expect(albaGuard.releaseEscrow(deployer.address, worker.address))
        .to.emit(albaGuard, "EscrowReleased")
        .withArgs(worker.address, deployer.address, totalPay);

      const balanceAfter = await ethers.provider.getBalance(worker.address);
      expect(balanceAfter - balanceBefore).to.equal(totalPay);

      const status = await albaGuard.getDisputeStatus(deployer.address, worker.address);
      expect(status.disputed).to.equal(false);
      expect(status.escrowed).to.equal(0n);
    });

    it("에스크로 잔액이 없으면 해제할 수 없다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();

      await expect(
        albaGuard.releaseEscrow(deployer.address, worker.address),
      ).to.be.revertedWith("AlbaGuard: no escrow balance for worker");
    });

    it("에스크로 해제 후에는 정산이 다시 즉시 직접 송금으로 돌아간다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await albaGuard.connect(worker).flagDispute(deployer.address, DOC_HASH, 9000);
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });
      await albaGuard.releaseEscrow(deployer.address, worker.address);

      const balanceBefore = await ethers.provider.getBalance(worker.address);
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });
      const balanceAfter = await ethers.provider.getBalance(worker.address);

      expect(balanceAfter - balanceBefore).to.equal(totalPay);
    });
  });

  describe("주휴수당 계산", function () {
    it("주 15시간 미만 근무 시 주휴수당은 0이다", async function () {
      const albaGuard = await deployAlbaGuard();
      expect(await albaGuard.calculateHolidayPay(14, MIN_WAGE)).to.equal(0n);
    });

    it("주 15시간 이상 근무 시 비례하여 주휴수당이 발생한다", async function () {
      const albaGuard = await deployAlbaGuard();
      // 20시간 근무: (20 * 8 * 10320) / 40 = 41280
      expect(await albaGuard.calculateHolidayPay(20, MIN_WAGE)).to.equal(
        41_280n,
      );
    });

    it("주 40시간을 초과해도 40시간을 상한으로 계산한다", async function () {
      const albaGuard = await deployAlbaGuard();
      const at40 = await albaGuard.calculateHolidayPay(40, MIN_WAGE);
      const at50 = await albaGuard.calculateHolidayPay(50, MIN_WAGE);
      expect(at40).to.equal(at50);
    });
  });

  describe("임금 정산 (settleWage)", function () {
    it("최저임금 미만으로 정산을 시도하면 실패한다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, worker] = await ethers.getSigners();
      const belowMinWage = MIN_WAGE - 1n;
      const { totalPay } = await albaGuard.calculateTotalPay(
        20,
        belowMinWage,
      );

      await expect(
        albaGuard.settleWage(worker.address, 20, belowMinWage, {
          value: totalPay,
        }),
      ).to.be.revertedWith("AlbaGuard: wage below minimum wage");
    });

    it("보낸 금액이 계산된 정산 총액과 다르면 실패한다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, worker] = await ethers.getSigners();

      await expect(
        albaGuard.settleWage(worker.address, 20, MIN_WAGE, {
          value: 1n, // 일부러 틀린 금액
        }),
      ).to.be.revertedWith(
        "AlbaGuard: payment does not match required settlement amount",
      );
    });

    it("정확한 금액으로 정산하면 근로자에게 자금이 이체되고 기록이 저장된다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, worker] = await ethers.getSigners();
      const { totalPay, basePay, holidayPay } =
        await albaGuard.calculateTotalPay(20, MIN_WAGE);

      const balanceBefore = await ethers.provider.getBalance(worker.address);

      await expect(
        albaGuard.settleWage(worker.address, 20, MIN_WAGE, {
          value: totalPay,
        }),
      )
        .to.emit(albaGuard, "SettlementRecorded")
        .withArgs(
          0n,
          worker.address,
          (await ethers.getSigners())[0].address,
          20n,
          MIN_WAGE,
          totalPay,
          anyUint,
        );

      const balanceAfter = await ethers.provider.getBalance(worker.address);
      expect(balanceAfter - balanceBefore).to.equal(totalPay);

      expect(await albaGuard.getSettlementCount()).to.equal(1n);

      const ids = await albaGuard.getWorkerSettlementIds(worker.address);
      expect(ids.length).to.equal(1);

      const record = await albaGuard.getSettlement(0n);
      expect(record.basePay).to.equal(basePay);
      expect(record.holidayPay).to.equal(holidayPay);
      expect(record.totalPay).to.equal(totalPay);
    });

    it("여러 번 정산하면 근로자별 기록이 누적된다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, worker] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, {
        value: totalPay,
      });
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, {
        value: totalPay,
      });

      const ids = await albaGuard.getWorkerSettlementIds(worker.address);
      expect(ids.length).to.equal(2);
      expect(await albaGuard.getSettlementCount()).to.equal(2n);
    });
  });

  // ────────────────────────────────────────────────────────────────
  // 하네스 강화 패스 (2026-09-26): 경계값, 입력 검증, 분쟁 상태기계,
  // 적대적 수신자(재진입), 속성 기반 검증까지 커버리지를 확장함.
  // 위쪽 블록들은 "정상 경로가 동작한다"를, 아래 블록들은 "경계와 악조건에서도
  // 안전하다"를 증명하는 것이 목적.
  // ────────────────────────────────────────────────────────────────

  describe("경계값 분석 (boundary)", function () {
    const DOC_HASH = ethers.keccak256(ethers.toUtf8Bytes("경계값 테스트 문서"));

    it("주휴수당: 정확히 15시간이면 0이 아니라 비례 지급된다 (< 15 경계)", async function () {
      const albaGuard = await deployAlbaGuard();
      // (15 * 8 * 10320) / 40 = 30960
      expect(await albaGuard.calculateHolidayPay(15, MIN_WAGE)).to.equal(30_960n);
    });

    it("주휴수당: 40시간과 41시간은 동일하고, 39시간은 그보다 적다 (상한 경계)", async function () {
      const albaGuard = await deployAlbaGuard();
      const at39 = await albaGuard.calculateHolidayPay(39, MIN_WAGE);
      const at40 = await albaGuard.calculateHolidayPay(40, MIN_WAGE);
      const at41 = await albaGuard.calculateHolidayPay(41, MIN_WAGE);
      expect(at41).to.equal(at40); // 40시간 상한이 정확히 적용됨
      expect(at39 < at40).to.equal(true); // 39시간은 아직 상한에 안 걸림
    });

    it("분쟁 임계값: 점수가 정확히 6000bps(60%)면 분쟁 상태로 전환된다 (>= 경계)", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      await albaGuard.connect(worker).flagDispute(deployer.address, DOC_HASH, 6000);
      const status = await albaGuard.getDisputeStatus(deployer.address, worker.address);
      expect(status.disputed).to.equal(true);
    });

    it("분쟁 신고: 점수가 정확히 10000(100%)이면 허용된다 (<= 경계)", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      await expect(
        albaGuard.connect(worker).flagDispute(deployer.address, DOC_HASH, 10000),
      ).to.emit(albaGuard, "DisputeFlagged");
      const status = await albaGuard.getDisputeStatus(deployer.address, worker.address);
      expect(status.unfairScoreBps).to.equal(10000n);
      expect(status.disputed).to.equal(true);
    });

    it("시급이 최저임금과 정확히 같으면 정산이 허용된다 (>= 경계)", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, worker] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);
      await expect(
        albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay }),
      ).to.not.revert(ethers);
    });
  });

  describe("입력 검증 (address(0))", function () {
    it("settleWage: 근로자 주소가 0이면 실패한다", async function () {
      const albaGuard = await deployAlbaGuard();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);
      await expect(
        albaGuard.settleWage(ethers.ZeroAddress, 20, MIN_WAGE, { value: totalPay }),
      ).to.be.revertedWith("AlbaGuard: invalid worker address");
    });

    it("releaseEscrow: 근로자 주소가 0이면 실패한다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer] = await ethers.getSigners();
      await expect(
        albaGuard.releaseEscrow(deployer.address, ethers.ZeroAddress),
      ).to.be.revertedWith("AlbaGuard: invalid worker address");
    });
  });

  describe("분쟁 상태 기계 (dispute state machine)", function () {
    const DOC1 = ethers.keccak256(ethers.toUtf8Bytes("계약서 v1"));
    const DOC2 = ethers.keccak256(ethers.toUtf8Bytes("계약서 v2 (재신고)"));

    it("재신고하면 점수와 문서 해시가 최신 값으로 덮어써진다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      await albaGuard.connect(worker).flagDispute(deployer.address, DOC1, 7000);
      await albaGuard.connect(worker).flagDispute(deployer.address, DOC2, 9500);
      const status = await albaGuard.getDisputeStatus(deployer.address, worker.address);
      expect(status.unfairScoreBps).to.equal(9500n);
      expect(status.documentHash).to.equal(DOC2);
    });

    it("일단 분쟁 상태가 되면 이후 낮은 점수 재신고로는 해제되지 않는다 (현재 동작 고정)", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      await albaGuard.connect(worker).flagDispute(deployer.address, DOC1, 9000); // 분쟁 전환
      await albaGuard.connect(worker).flagDispute(deployer.address, DOC2, 100); // 낮은 점수 재신고
      const status = await albaGuard.getDisputeStatus(deployer.address, worker.address);
      // 컨트랙트에 하향 해제(else) 분기가 없으므로 여전히 분쟁 상태여야 한다.
      // (해제는 오직 admin의 releaseEscrow로만 가능하다는 설계를 테스트로 못박음)
      expect(status.disputed).to.equal(true);
      expect(status.unfairScoreBps).to.equal(100n); // 점수 값 자체는 갱신됨
    });

    it("분쟁 상태에서 여러 번 정산하면 에스크로가 누적되고, 해제 시 전액 지급된다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await albaGuard.connect(worker).flagDispute(deployer.address, DOC1, 9000);
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });

      const status = await albaGuard.getDisputeStatus(deployer.address, worker.address);
      expect(status.escrowed).to.equal(totalPay * 2n);

      const before = await ethers.provider.getBalance(worker.address);
      await albaGuard.releaseEscrow(deployer.address, worker.address);
      const after = await ethers.provider.getBalance(worker.address);
      expect(after - before).to.equal(totalPay * 2n);
    });

    it("분쟁은 (고용주, 근로자) 쌍 단위로 격리된다 — 다른 고용주의 정산에는 영향이 없다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker, employerB] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await albaGuard.registerEmployer(employerB.address);
      // worker가 deployer(고용주 A)에 대해서만 분쟁 신고
      await albaGuard.connect(worker).flagDispute(deployer.address, DOC1, 9000);

      // 고용주 B가 같은 worker에게 정산 → 분쟁 대상이 아니므로 즉시 직접 송금돼야 한다
      const before = await ethers.provider.getBalance(worker.address);
      await albaGuard
        .connect(employerB)
        .settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });
      const after = await ethers.provider.getBalance(worker.address);
      expect(after - before).to.equal(totalPay);

      // (고용주 B, worker) 쌍에는 분쟁도 에스크로도 없어야 한다
      const statusB = await albaGuard.getDisputeStatus(employerB.address, worker.address);
      expect(statusB.disputed).to.equal(false);
      expect(statusB.escrowed).to.equal(0n);
    });
  });

  describe("적대적 수신자 / 재진입 저항 (hostile receiver)", function () {
    it("ETH 수신을 거부하는 컨트랙트에 정산하면 트랜잭션이 통째로 revert된다 (자금이 갇히지 않음)", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer] = await ethers.getSigners();
      const hostile = await ethers.deployContract("HostileWorker", [
        await albaGuard.getAddress(),
      ]);
      await hostile.configure(deployer.address, 0); // mode 0 = 수신 거부
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await expect(
        albaGuard.settleWage(await hostile.getAddress(), 20, MIN_WAGE, {
          value: totalPay,
        }),
      ).to.be.revertedWith("AlbaGuard: transfer to worker failed");

      // revert로 전부 원복 → 컨트랙트에 자금이 남지 않아야 한다
      expect(
        await ethers.provider.getBalance(await albaGuard.getAddress()),
      ).to.equal(0n);
      expect(await albaGuard.getSettlementCount()).to.equal(0n);
    });

    it("정산 수신 중 재진입을 시도하는 컨트랙트도 이중 정산이나 자금 탈취를 하지 못한다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer] = await ethers.getSigners();
      const hostile = await ethers.deployContract("HostileWorker", [
        await albaGuard.getAddress(),
      ]);
      await hostile.configure(deployer.address, 1); // mode 1 = 재진입 시도
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await albaGuard.settleWage(await hostile.getAddress(), 20, MIN_WAGE, {
        value: totalPay,
      });

      // 재진입은 "등록된 고용주가 아님"으로 막혀야 하고, 정산 기록은 정확히 1건뿐
      expect(await albaGuard.getSettlementCount()).to.equal(1n);
      // 컨트랙트는 정확히 totalPay만 수신 (이중 지급 없음)
      expect(
        await ethers.provider.getBalance(await hostile.getAddress()),
      ).to.equal(totalPay);
      // AlbaGuard에는 받은 만큼 정확히 나가서 잔액이 0이어야 한다
      expect(
        await ethers.provider.getBalance(await albaGuard.getAddress()),
      ).to.equal(0n);
      // 재진입 시도가 실제로 한 번 발생했음을 확인
      expect(await hostile.reentryAttempts()).to.equal(1n);
    });
  });

  describe("속성 기반 검증 (property / 무작위 입력)", function () {
    it("무작위 입력 100건에 대해 정산 계산식의 불변식이 항상 유지된다", async function () {
      const albaGuard = await deployAlbaGuard();

      // 재현 가능한 의사난수(64비트 LCG) — 시드를 고정해 실패 시 동일 재현 가능
      let seed = 20260926n;
      const MASK = (1n << 64n) - 1n;
      const rand = (n: bigint): bigint => {
        seed = (seed * 6364136223846793005n + 1442695040888963407n) & MASK;
        return seed % n;
      };

      for (let i = 0; i < 100; i++) {
        const hours = rand(81n); // 0..80 시간
        const wage = MIN_WAGE + rand(50_000n); // 항상 최저임금 이상
        const [basePay, holidayPay, totalPay] =
          await albaGuard.calculateTotalPay(hours, wage);

        // 불변식 1: 총액 = 기본급 + 주휴수당
        expect(totalPay).to.equal(basePay + holidayPay);
        // 불변식 2: 기본급 = 근무시간 * 시급
        expect(basePay).to.equal(hours * wage);
        // 불변식 3: 주휴수당은 15시간 미만이면 0, 이상이면 40시간 상한 공식과 일치
        const cappedHours = hours > 40n ? 40n : hours;
        const expectedHoliday = hours < 15n ? 0n : (cappedHours * 8n * wage) / 40n;
        expect(holidayPay).to.equal(expectedHoliday);
      }
    });
  });

  // ────────────────────────────────────────────────────────────────
  // 냉정한 약점 해결 (2026-10-01): 무신뢰 폴백(타임락 자동해제)과 고용주 신원 주장 기록.
  // "에스크로가 admin에게만 의존한다"·"고용주 신원 미검증" 약점에 대한 컨트랙트 레벨 대응.
  // ────────────────────────────────────────────────────────────────
  describe("무신뢰 폴백 · 신원 (workerSelfRelease / setEmployerBusinessId)", function () {
    const DOC = ethers.keccak256(ethers.toUtf8Bytes("타임락 테스트 문서"));
    const BIZ = ethers.keccak256(ethers.toUtf8Bytes("사업자등록번호-123-45-67890"));
    const SEVEN_DAYS = 7 * 24 * 60 * 60;

    async function setupEscrow() {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);
      await albaGuard.connect(worker).flagDispute(deployer.address, DOC, 9000);
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });
      return { albaGuard, deployer, worker, totalPay };
    }

    it("타임락이 지나기 전에는 근로자가 직접 인출할 수 없다", async function () {
      const { albaGuard, deployer, worker } = await setupEscrow();
      await expect(
        albaGuard.connect(worker).workerSelfRelease(deployer.address),
      ).to.be.revertedWith("AlbaGuard: timelock not elapsed");
    });

    it("타임락(7일) 경과 후에는 근로자가 보관금을 직접 인출하고 분쟁이 해제된다", async function () {
      const { albaGuard, deployer, worker, totalPay } = await setupEscrow();
      await ethers.provider.send("evm_increaseTime", [SEVEN_DAYS + 1]);
      await ethers.provider.send("evm_mine", []);

      const cAddr = await albaGuard.getAddress();
      const cBefore = await ethers.provider.getBalance(cAddr);

      await expect(albaGuard.connect(worker).workerSelfRelease(deployer.address))
        .to.emit(albaGuard, "EscrowSelfReleased")
        .withArgs(worker.address, deployer.address, totalPay);

      const cAfter = await ethers.provider.getBalance(cAddr);
      expect(cBefore - cAfter).to.equal(totalPay); // 컨트랙트에서 정확히 totalPay 지급됨

      const status = await albaGuard.getDisputeStatus(deployer.address, worker.address);
      expect(status.disputed).to.equal(false);
      expect(status.escrowed).to.equal(0n);
    });

    it("보관금이 없으면 직접 인출할 수 없다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      await expect(
        albaGuard.connect(worker).workerSelfRelease(deployer.address),
      ).to.be.revertedWith("AlbaGuard: no escrow balance for worker");
    });

    it("남의 보관금은 직접 인출할 수 없다 (msg.sender가 곧 근로자라 키가 달라짐)", async function () {
      const { albaGuard, deployer } = await setupEscrow();
      const [, , other] = await ethers.getSigners();
      await ethers.provider.send("evm_increaseTime", [SEVEN_DAYS + 1]);
      await ethers.provider.send("evm_mine", []);
      await expect(
        albaGuard.connect(other).workerSelfRelease(deployer.address),
      ).to.be.revertedWith("AlbaGuard: no escrow balance for worker");
    });

    it("등록된 고용주는 사업자 식별 해시를 기록할 수 있고 이벤트가 발생한다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer] = await ethers.getSigners();
      await expect(albaGuard.setEmployerBusinessId(BIZ))
        .to.emit(albaGuard, "EmployerBusinessIdSet")
        .withArgs(deployer.address, BIZ);
      expect(await albaGuard.employerBusinessId(deployer.address)).to.equal(BIZ);
    });

    it("등록되지 않은 계정은 사업자 식별 해시를 기록할 수 없다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [, other] = await ethers.getSigners();
      await expect(
        albaGuard.connect(other).setEmployerBusinessId(BIZ),
      ).to.be.revertedWith("AlbaGuard: caller is not a registered employer");
    });
  });

  // ────────────────────────────────────────────────────────────────
  // 허위/오신고 복구 (2026-11-02). 이전에는 escrowBalance가 0인 분쟁 플래그를
  // 해제할 수 있는 함수가 **아예 없어서**, 정산 이전에 들어온 허위 신고가
  // 영구히 고착되고 그 쌍의 모든 향후 정산이 강제로 에스크로로 갔다(그리핑/DoS).
  // dismissDispute(admin) / withdrawDispute(근로자 본인)로 복구 경로를 추가함.
  // ────────────────────────────────────────────────────────────────
  describe("허위/오신고 복구 (dismissDispute / withdrawDispute)", function () {
    const FAIR_DOC = ethers.keccak256(ethers.toUtf8Bytes("완전히 공정한 계약서"));

    it("정산 이전의 허위 신고를 admin이 해제하면 이후 정산이 다시 직접 송금된다 (회귀 방지)", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      // 공정한 계약서인데 근로자가 100%로 허위 신고 → 분쟁 고착
      await albaGuard.connect(worker).flagDispute(deployer.address, FAIR_DOC, 10000);
      expect(
        (await albaGuard.getDisputeStatus(deployer.address, worker.address)).disputed,
      ).to.equal(true);

      // admin이 근거 없음으로 판정해 해제
      await expect(albaGuard.dismissDispute(deployer.address, worker.address))
        .to.emit(albaGuard, "DisputeDismissed")
        .withArgs(deployer.address, worker.address, 10000n, deployer.address);

      const status = await albaGuard.getDisputeStatus(deployer.address, worker.address);
      expect(status.disputed).to.equal(false);
      expect(status.escrowed).to.equal(0n);

      // 핵심: 정산이 에스크로가 아니라 근로자에게 직접 송금되어야 한다
      const before = await ethers.provider.getBalance(worker.address);
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });
      const after = await ethers.provider.getBalance(worker.address);
      expect(after - before).to.equal(totalPay);
    });

    it("신고한 근로자 본인이 신고를 철회할 수 있다 (admin 없이 복구)", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();

      await albaGuard.connect(worker).flagDispute(deployer.address, FAIR_DOC, 9000);
      await expect(albaGuard.connect(worker).withdrawDispute(deployer.address))
        .to.emit(albaGuard, "DisputeWithdrawn")
        .withArgs(deployer.address, worker.address);

      expect(
        (await albaGuard.getDisputeStatus(deployer.address, worker.address)).disputed,
      ).to.equal(false);
    });

    it("남의 신고는 철회할 수 없다 (msg.sender가 곧 근로자라 키가 달라짐)", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker, other] = await ethers.getSigners();

      await albaGuard.connect(worker).flagDispute(deployer.address, FAIR_DOC, 9000);
      await expect(
        albaGuard.connect(other).withdrawDispute(deployer.address),
      ).to.be.revertedWith("AlbaGuard: not in dispute");

      // 원래 신고는 그대로 유지되어야 한다
      expect(
        (await albaGuard.getDisputeStatus(deployer.address, worker.address)).disputed,
      ).to.equal(true);
    });

    it("admin이 아니면 분쟁을 해제할 수 없다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker, other] = await ethers.getSigners();
      await albaGuard.connect(worker).flagDispute(deployer.address, FAIR_DOC, 9000);
      await expect(
        albaGuard.connect(other).dismissDispute(deployer.address, worker.address),
      ).to.be.revertedWith("AlbaGuard: caller is not admin");
    });

    it("분쟁 상태가 아니면 해제/철회가 실패한다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      await expect(
        albaGuard.dismissDispute(deployer.address, worker.address),
      ).to.be.revertedWith("AlbaGuard: not in dispute");
      await expect(
        albaGuard.connect(worker).withdrawDispute(deployer.address),
      ).to.be.revertedWith("AlbaGuard: not in dispute");
    });

    it("보관액이 남아 있으면 해제할 수 없다 — 일한 임금을 먼저 근로자에게 지급해야 한다", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);

      await albaGuard.connect(worker).flagDispute(deployer.address, FAIR_DOC, 9000);
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });

      // 보관액이 있는 동안에는 둘 다 막힌다 (임금이 환불되거나 갇히지 않도록)
      await expect(
        albaGuard.dismissDispute(deployer.address, worker.address),
      ).to.be.revertedWith("AlbaGuard: release escrow to worker first");
      await expect(
        albaGuard.connect(worker).withdrawDispute(deployer.address),
      ).to.be.revertedWith("AlbaGuard: release escrow to worker first");

      // 정상 경로: releaseEscrow가 근로자에게 지급하면서 분쟁도 함께 해제한다
      const before = await ethers.provider.getBalance(worker.address);
      await albaGuard.releaseEscrow(deployer.address, worker.address);
      const after = await ethers.provider.getBalance(worker.address);
      expect(after - before).to.equal(totalPay);
      expect(
        (await albaGuard.getDisputeStatus(deployer.address, worker.address)).disputed,
      ).to.equal(false);
    });

    it("해제 후 다시 신고하면 타임락 시계가 새로 시작된다 (escrowSince 초기화 확인)", async function () {
      const albaGuard = await deployAlbaGuard();
      const [deployer, worker] = await ethers.getSigners();
      const { totalPay } = await albaGuard.calculateTotalPay(20, MIN_WAGE);
      const key = ethers.solidityPackedKeccak256(
        ["address", "address"],
        [deployer.address, worker.address],
      );

      await albaGuard.connect(worker).flagDispute(deployer.address, FAIR_DOC, 9000);
      await albaGuard.dismissDispute(deployer.address, worker.address);
      expect(await albaGuard.escrowSince(key)).to.equal(0n);

      // 재신고 후 정산하면 그 시점으로 시계가 시작되어야 한다
      await albaGuard.connect(worker).flagDispute(deployer.address, FAIR_DOC, 9000);
      await albaGuard.settleWage(worker.address, 20, MIN_WAGE, { value: totalPay });
      const since = await albaGuard.escrowSince(key);
      expect(since).to.be.greaterThan(0n);
    });
  });
});
