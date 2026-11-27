// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title HostileWorker
/// @notice 테스트 전용(TEST-ONLY) 컨트랙트 — 실제 서비스에 배포하지 않는다.
///         "근로자"(정산 수신자) 자리에 EOA가 아니라 적대적인 스마트 컨트랙트가
///         오는 경우를 시뮬레이션해서, AlbaGuard가 그 상황에서도 자금 안전성을
///         유지하는지 하네스에서 검증하기 위한 용도다.
///
///         mode 0: ETH를 받으면 무조건 revert (수신 거부) — settleWage가 통째로
///                 안전하게 revert되고 자금이 컨트랙트에 갇히지 않는지 확인용.
///         mode 1: ETH를 받는 순간 AlbaGuard.settleWage()에 재진입을 시도 —
///                 재진입이 접근제어(등록 고용주 검사)에 막혀 이중 정산이
///                 일어나지 않는지 확인용. 재진입 실패는 삼켜서 바깥 트랜잭션은
///                 정상 완료되게 한다(그럼에도 이중 지급이 없어야 함이 핵심).
contract HostileWorker {
    address public immutable target;
    address public employer;
    uint8 public mode;
    uint256 public reentryAttempts;

    constructor(address _target) {
        target = _target;
    }

    function configure(address _employer, uint8 _mode) external {
        employer = _employer;
        mode = _mode;
    }

    receive() external payable {
        if (mode == 0) {
            revert("HostileWorker: rejecting ETH");
        }
        if (mode == 1 && reentryAttempts < 3) {
            reentryAttempts++;
            // 등록되지 않은 호출자의 재진입이므로 settleWage 첫 require에서 revert돼야 한다.
            // 실패를 삼켜(swallow) 바깥 트랜잭션이 계속되게 하되, 그래도 이중 지급이
            // 발생하지 않아야 한다는 것이 이 테스트의 요지다.
            (bool ok, ) = target.call(
                abi.encodeWithSignature(
                    "settleWage(address,uint256,uint256)",
                    address(this),
                    uint256(0),
                    uint256(0)
                )
            );
            ok; // 반환값 의도적으로 무시
        }
    }
}
