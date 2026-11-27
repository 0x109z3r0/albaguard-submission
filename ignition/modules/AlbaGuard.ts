import { buildModule } from "@nomicfoundation/hardhat-ignition/modules";

// 2026년 확정 최저시급 10,320원 (고용노동부 고시, 2026.1.1. 시행).
// 원 단위를 wei로 그대로 사용하는 데모용 값. 실제 배포 시에는 `--parameters` 옵션으로 override 가능.
const DEFAULT_MIN_WAGE = 10_320n;

export default buildModule("AlbaGuardModule", (m) => {
  const minWagePerHour = m.getParameter("minWagePerHour", DEFAULT_MIN_WAGE);

  const albaGuard = m.contract("AlbaGuard", [minWagePerHour]);

  return { albaGuard };
});
