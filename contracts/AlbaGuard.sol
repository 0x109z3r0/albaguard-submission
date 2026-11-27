// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title AlbaGuard
/// @notice 청소년 아르바이트 임금을 최저임금 및 주휴수당 기준에 맞춰
///         자동으로 계산하고, 위변조 불가능한 형태로 정산 기록을 남기는 컨트랙트.
///         사업주는 계산된 금액과 다른 금액으로 정산을 시도할 수 없다.
/// @dev ⚠️ 금액 단위에 관한 중요한 한계 (데모 PoC):
///      이 컨트랙트는 `minWagePerHour`/`wagePerHour`/`msg.value`를 모두 **wei 단위**로 다루면서,
///      데모 편의상 "최저시급 10,320원"을 `10320 wei`로 그대로 대입한다. 즉 온체인 금액은
///      원화와 1:1로 대응하지 않으며(10,320 wei ≈ 1.03e-14 ETH), `wage >= minWagePerHour`
///      검사는 "원화 최저임금 준수"를 보장하지 않는다 — 어디까지나 같은 단위계 안에서의
///      하한 검사일 뿐이다.
///      실제 서비스가 되려면 둘 중 하나가 필요하다:
///        (a) 원화 스테이블코인(ERC-20)으로 정산해 금액 단위를 원화에 고정하거나,
///        (b) ETH/KRW 가격 오라클(예: Chainlink)로 매 정산 시 환율을 읽어 환산한다.
///      (b)는 환율 변동성 때문에 "지급 시점에만" 최저임금을 보장하므로, 임금 지급 용도로는
///      (a)가 더 적절하다. 현재 구현은 이 환산 계층이 **없는** 상태의 메커니즘 검증이다.
contract AlbaGuard {
    address public immutable admin;
    uint256 public minWagePerHour;
    mapping(address => bool) public isRegisteredEmployer;

    /// @notice 불공정 조항 판정 점수(만분율, bps)가 이 값 이상이면 정산이 자동으로 에스크로로 전환된다.
    ///         60% = 6000bps. 프론트엔드의 나이브 베이즈 분류기 임계값(0.6)과 동일하게 맞춤.
    uint256 public constant DISPUTE_THRESHOLD_BPS = 6000;

    /// @notice 분쟁 에스크로의 타임락. admin(노동청)이 이 기간 안에 처리하지 않으면 근로자가
    ///         workerSelfRelease()로 보관금을 직접 인출할 수 있다 — 순수 중앙화 의존을 줄이는
    ///         무신뢰(trustless) 폴백. "admin이 영원히 안 풀면 돈이 갇힌다"는 약점을 제거한다.
    uint256 public constant ESCROW_TIMELOCK = 7 days;

    struct Settlement {
        address worker;
        address employer;
        uint256 hoursWorked;
        uint256 wagePerHour;
        uint256 basePay;
        uint256 holidayPay;
        uint256 totalPay;
        uint256 timestamp;
        bool escrowed; // true면 근로자에게 직접 송금되지 않고 에스크로에 보관됨
    }

    Settlement[] private settlements;
    mapping(address => uint256[]) private workerSettlementIds;

    // employer-worker 쌍 단위 분쟁 상태. key = keccak256(abi.encodePacked(employer, worker))
    mapping(bytes32 => bool) public isDisputed;
    mapping(bytes32 => bytes32) public disputeDocumentHash;
    mapping(bytes32 => uint256) public disputeScoreBps;

    // 분쟁 상태에서 정산된 금액이 employer-worker 쌍 단위로 쌓이는 에스크로 잔액 (관리자 승인 전까지 보관)
    mapping(bytes32 => uint256) public escrowBalance;

    // 에스크로가 처음 쌓인 시각 (타임락 자동 해제의 기준점). 해제되면 0으로 초기화된다.
    mapping(bytes32 => uint256) public escrowSince;

    // 고용주가 제출한 사업자등록번호 등 식별 정보의 해시 (신원 '주장'의 감사 가능한 기록).
    // 주의: 이는 자기 신고 값이며, 실제 신원 증명은 오프체인 검증(KYC/사업자 조회)이 필요하다.
    mapping(address => bytes32) public employerBusinessId;

    event MinWageUpdated(uint256 oldWage, uint256 newWage);
    event EmployerRegistered(address indexed employer);
    event SettlementRecorded(
        uint256 indexed id,
        address indexed worker,
        address indexed employer,
        uint256 hoursWorked,
        uint256 wagePerHour,
        uint256 totalPay,
        uint256 timestamp
    );
    event DisputeFlagged(
        address indexed employer,
        address indexed worker,
        bytes32 documentHash,
        uint256 unfairScoreBps,
        uint256 timestamp
    );
    event PaymentEscrowed(
        address indexed worker,
        address indexed employer,
        uint256 indexed settlementId,
        uint256 amount
    );
    event EscrowReleased(
        address indexed worker,
        address indexed employer,
        uint256 amount
    );
    event EscrowSelfReleased(
        address indexed worker,
        address indexed employer,
        uint256 amount
    );
    event EmployerBusinessIdSet(
        address indexed employer,
        bytes32 businessIdHash
    );
    event DisputeDismissed(
        address indexed employer,
        address indexed worker,
        uint256 lastScoreBps,
        address dismissedBy
    );
    event DisputeWithdrawn(
        address indexed employer,
        address indexed worker
    );

    modifier onlyAdmin() {
        require(msg.sender == admin, "AlbaGuard: caller is not admin");
        _;
    }

    constructor(uint256 _minWagePerHour) {
        admin = msg.sender;
        minWagePerHour = _minWagePerHour;
        // 배포자(admin)는 데모/운영 편의를 위해 기본적으로 고용주로도 등록된다.
        isRegisteredEmployer[msg.sender] = true;
        emit EmployerRegistered(msg.sender);
    }

    /// @notice 최저임금 고시 금액을 갱신한다 (관리자 전용, 예: 고용노동부 연동 오라클 역할).
    function updateMinWage(uint256 newMinWage) external onlyAdmin {
        emit MinWageUpdated(minWagePerHour, newMinWage);
        minWagePerHour = newMinWage;
    }

    /// @notice 이 주소가 고용주로서 settleWage()를 호출할 수 있도록 등록한다 (관리자 전용).
    function registerEmployer(address employer) external onlyAdmin {
        isRegisteredEmployer[employer] = true;
        emit EmployerRegistered(employer);
    }

    /// @notice 주 15시간 이상 근무 시 발생하는 주휴수당을 계산한다.
    ///         (근로기준법상 주 40시간을 초과하는 시간은 주휴수당 산정에서 제외)
    function calculateHolidayPay(uint256 hoursWorked, uint256 wagePerHour)
        public
        pure
        returns (uint256)
    {
        if (hoursWorked < 15) {
            return 0;
        }
        uint256 cappedHours = hoursWorked > 40 ? 40 : hoursWorked;
        return (cappedHours * 8 * wagePerHour) / 40;
    }

    /// @notice 근무시간을 기준으로 정산 총액을 계산한다 (기본급 + 주휴수당).
    function calculateTotalPay(uint256 hoursWorked, uint256 wagePerHour)
        public
        pure
        returns (uint256 basePay, uint256 holidayPay, uint256 totalPay)
    {
        basePay = hoursWorked * wagePerHour;
        holidayPay = calculateHolidayPay(hoursWorked, wagePerHour);
        totalPay = basePay + holidayPay;
    }

    function _disputeKey(address employer, address worker)
        internal
        pure
        returns (bytes32)
    {
        return keccak256(abi.encodePacked(employer, worker));
    }

    /// @notice 근로자가 특정 고용주와의 근로계약서에 대해 AI(오프체인)가 판정한 불공정 확률을
    ///         온체인에 영구 기록하고, 임계값 이상이면 해당 고용주-근로자 관계를 "분쟁 상태"로 전환한다.
    ///         분쟁 상태가 되면 이후 settleWage()는 근로자에게 직접 송금하지 않고 에스크로로 전환된다.
    ///         documentHash는 분석 대상 계약서 원문의 해시로, "이 시점에 이 문서가 이렇게 판정되었다"는
    ///         부인 방지(non-repudiation) 증거 역할을 한다.
    /// @dev 신뢰 모델: unfairScoreBps는 근로자가 제출하는 주장(assertion)이며, AI 추론 자체의 정확성을
    ///      온체인에서 암호학적으로 증명하지는 않는다(즉 zk-ML 증명이 아니다). 대신 "누가, 언제, 어떤
    ///      문서에 대해, 어떤 점수를 주장했는지"를 위변조 불가능하게 남기는 것이 핵심이다.
    function flagDispute(
        address employer,
        bytes32 documentHash,
        uint256 unfairScoreBps
    ) external {
        require(
            isRegisteredEmployer[employer],
            "AlbaGuard: employer is not registered"
        );
        require(unfairScoreBps <= 10000, "AlbaGuard: score exceeds 100%");

        bytes32 key = _disputeKey(employer, msg.sender);
        disputeDocumentHash[key] = documentHash;
        disputeScoreBps[key] = unfairScoreBps;

        if (unfairScoreBps >= DISPUTE_THRESHOLD_BPS) {
            isDisputed[key] = true;
        }

        emit DisputeFlagged(
            employer,
            msg.sender,
            documentHash,
            unfairScoreBps,
            block.timestamp
        );
    }

    /// @notice 근로자에게 임금을 정산한다.
    ///         - 등록된 고용주만 호출할 수 있다.
    ///         - 시급이 최저임금 미만이면 트랜잭션 자체가 실패한다.
    ///         - 보낸 금액(msg.value)이 계산된 정산 총액과 정확히 일치해야 한다.
    ///         - 성공 시 정산 내역은 배열과 이벤트 로그에 영구 기록되어 이후 수정이 불가능하다.
    ///         - 이 고용주-근로자 관계가 분쟁 상태(isDisputed)라면, 근로자에게 직접 송금하지 않고
    ///           에스크로(escrowBalance)에 보관한다 — AI 판정이 스마트 컨트랙트의 실행 경로 자체를 바꾸는 지점.
    function settleWage(
        address worker,
        uint256 hoursWorked,
        uint256 wagePerHour
    ) external payable returns (uint256 settlementId) {
        require(
            isRegisteredEmployer[msg.sender],
            "AlbaGuard: caller is not a registered employer"
        );
        require(worker != address(0), "AlbaGuard: invalid worker address");
        require(
            wagePerHour >= minWagePerHour,
            "AlbaGuard: wage below minimum wage"
        );

        (uint256 basePay, uint256 holidayPay, uint256 totalPay) =
            calculateTotalPay(hoursWorked, wagePerHour);

        require(
            msg.value == totalPay,
            "AlbaGuard: payment does not match required settlement amount"
        );

        bool disputed = isDisputed[_disputeKey(msg.sender, worker)];

        settlementId = settlements.length;
        settlements.push(
            Settlement({
                worker: worker,
                employer: msg.sender,
                hoursWorked: hoursWorked,
                wagePerHour: wagePerHour,
                basePay: basePay,
                holidayPay: holidayPay,
                totalPay: totalPay,
                timestamp: block.timestamp,
                escrowed: disputed
            })
        );
        workerSettlementIds[worker].push(settlementId);

        emit SettlementRecorded(
            settlementId,
            worker,
            msg.sender,
            hoursWorked,
            wagePerHour,
            totalPay,
            block.timestamp
        );

        if (disputed) {
            bytes32 ekey = _disputeKey(msg.sender, worker);
            // 이 분쟁 사이클에서 처음 에스크로가 쌓이는 순간 타임락 시계를 시작한다.
            if (escrowBalance[ekey] == 0) {
                escrowSince[ekey] = block.timestamp;
            }
            escrowBalance[ekey] += totalPay;
            emit PaymentEscrowed(worker, msg.sender, settlementId, totalPay);
            return settlementId;
        }

        (bool sent, ) = payable(worker).call{value: totalPay}("");
        require(sent, "AlbaGuard: transfer to worker failed");
    }

    /// @notice 관리자(노동청 역할)가 분쟁을 검토한 뒤, 에스크로에 보관된 금액을 근로자에게 지급하고
    ///         해당 고용주-근로자 관계의 분쟁 상태를 해제한다.
    function releaseEscrow(address employer, address worker) external onlyAdmin {
        require(worker != address(0), "AlbaGuard: invalid worker address");
        bytes32 key = _disputeKey(employer, worker);
        uint256 amount = escrowBalance[key];
        require(amount > 0, "AlbaGuard: no escrow balance for worker");

        escrowBalance[key] = 0;
        isDisputed[key] = false;
        escrowSince[key] = 0;

        emit EscrowReleased(worker, employer, amount);

        (bool sent, ) = payable(worker).call{value: amount}("");
        require(sent, "AlbaGuard: escrow release transfer failed");
    }

    /// @notice 타임락(ESCROW_TIMELOCK)이 지나도 admin이 에스크로를 처리하지 않으면, 근로자 본인이
    ///         자신의 보관금을 직접 인출한다. 중앙 관리자(노동청)에만 의존하던 구조의 무신뢰 폴백.
    ///         msg.sender가 곧 근로자이므로 남의 보관금을 가로챌 수 없다.
    function workerSelfRelease(address employer) external {
        bytes32 key = _disputeKey(employer, msg.sender);
        uint256 amount = escrowBalance[key];
        require(amount > 0, "AlbaGuard: no escrow balance for worker");
        require(
            escrowSince[key] != 0 &&
                block.timestamp >= escrowSince[key] + ESCROW_TIMELOCK,
            "AlbaGuard: timelock not elapsed"
        );

        escrowBalance[key] = 0;
        isDisputed[key] = false;
        escrowSince[key] = 0;

        emit EscrowSelfReleased(msg.sender, employer, amount);

        (bool sent, ) = payable(msg.sender).call{value: amount}("");
        require(sent, "AlbaGuard: self-release transfer failed");
    }

    /// @notice admin(노동청 역할)이 분쟁을 검토한 결과 **근로자의 주장이 근거 없다**고 판정하면,
    ///         보류된 분쟁 상태만 해제해 이후 정산이 다시 즉시 직접 송금되도록 되돌린다.
    /// @dev 왜 '고용주 환불' 함수가 아닌가: 에스크로에 보관된 돈은 근로자가 **실제로 일한 대가**이므로,
    ///      계약서 조항에 대한 분쟁이 근거 없다고 판정되더라도 임금 자체는 환불 대상이 아니다.
    ///      따라서 보관액이 남아 있으면 먼저 releaseEscrow()로 근로자에게 지급해야 하며
    ///      (그 함수가 분쟁도 함께 해제한다), 이 함수는 **보관액이 0인 분쟁 플래그**만 정리한다.
    ///      이 분리가 없으면, 정산 이전에 들어온 허위 신고는 escrowBalance가 0이라
    ///      releaseEscrow()가 revert되어 **어떤 방법으로도 해제가 불가능**했다(영구 고착 버그).
    function dismissDispute(address employer, address worker) external onlyAdmin {
        bytes32 key = _disputeKey(employer, worker);
        require(isDisputed[key], "AlbaGuard: not in dispute");
        require(
            escrowBalance[key] == 0,
            "AlbaGuard: release escrow to worker first"
        );

        isDisputed[key] = false;
        escrowSince[key] = 0;

        emit DisputeDismissed(employer, worker, disputeScoreBps[key], msg.sender);
    }

    /// @notice 신고한 근로자 본인이 자신의 분쟁 신고를 철회한다 (오신고 정정, 당사자 합의 등).
    ///         msg.sender가 곧 근로자이므로 남의 신고는 철회할 수 없다.
    /// @dev admin을 거치지 않고 당사자가 되돌릴 수 있는 경로를 둬서, 중앙 관리자 의존을 더 줄인다.
    ///      보관액이 있으면 먼저 지급되어야 하므로 escrowBalance == 0을 요구한다(위와 동일한 이유).
    function withdrawDispute(address employer) external {
        bytes32 key = _disputeKey(employer, msg.sender);
        require(isDisputed[key], "AlbaGuard: not in dispute");
        require(
            escrowBalance[key] == 0,
            "AlbaGuard: release escrow to worker first"
        );

        isDisputed[key] = false;
        escrowSince[key] = 0;

        emit DisputeWithdrawn(employer, msg.sender);
    }

    /// @notice 등록된 고용주가 자신의 사업자 식별 정보(사업자등록번호 등)의 해시를 온체인에 남긴다.
    ///         "이 지갑이 어떤 사업자라고 주장했는지"를 위변조 불가능하게 기록해 감사 가능성을 높인다.
    /// @dev 자기 신고 값이므로 실제 신원 증명이 아니다. 진짜 검증은 오프체인 KYC/사업자 조회가 필요.
    function setEmployerBusinessId(bytes32 businessIdHash) external {
        require(
            isRegisteredEmployer[msg.sender],
            "AlbaGuard: caller is not a registered employer"
        );
        employerBusinessId[msg.sender] = businessIdHash;
        emit EmployerBusinessIdSet(msg.sender, businessIdHash);
    }

    function getSettlementCount() external view returns (uint256) {
        return settlements.length;
    }

    function getSettlement(uint256 id)
        external
        view
        returns (Settlement memory)
    {
        return settlements[id];
    }

    function getWorkerSettlementIds(address worker)
        external
        view
        returns (uint256[] memory)
    {
        return workerSettlementIds[worker];
    }

    /// @notice 특정 고용주-근로자 쌍의 분쟁 상태를 조회한다 (프론트엔드 편의용, 해시 계산 불필요).
    function getDisputeStatus(address employer, address worker)
        external
        view
        returns (bool disputed, bytes32 documentHash, uint256 unfairScoreBps, uint256 escrowed)
    {
        bytes32 key = _disputeKey(employer, worker);
        return (
            isDisputed[key],
            disputeDocumentHash[key],
            disputeScoreBps[key],
            escrowBalance[key]
        );
    }
}
