// AlbaGuard 스마트 컨트랙트 연결 설정
//
// 로컬 데모 방법:
//   1) 터미널에서 `npx hardhat node` 실행 (로컬 블록체인 시작)
//   2) 다른 터미널에서 `npx hardhat ignition deploy ignition/modules/AlbaGuard.ts --network localhost` 실행
//      (컨트랙트를 수정해서 다시 배포할 때는 `--reset` 옵션 추가)
//   3) 배포 결과로 나온 주소를 아래 CONTRACT_ADDRESS에 반영
//      (로컬 체인은 이전에 보낸 트랜잭션 수에 따라 주소가 배포마다 달라질 수 있음 — 항상 배포 로그의 주소를 그대로 복사)
//   4) MetaMask에 "로컬 Hardhat" 네트워크 추가: RPC URL http://127.0.0.1:8545 , 체인 ID 31337
//   5) `npx hardhat node` 실행 시 콘솔에 출력되는 테스트 계정의 개인키를 MetaMask로 가져오면
//      10000 ETH(테스트용)가 있는 계정으로 바로 트랜잭션을 보낼 수 있음
//   6) 배포자(admin) 계정은 자동으로 고용주로 등록되어 바로 정산 가능. 다른 계정으로 정산하려면
//      admin 계정에서 `registerEmployer(그_계정_주소)`를 먼저 호출해야 함
//
// 현재 설정: Sepolia 공개 테스트넷 (에스크로 버전, 영구) — 발표/시연용.
//   https://sepolia.etherscan.io/address/0x33d335863b3ECB96A3440Afeb084FC525fF8a2b4
// (구 주소 0xA2Ec736f49aac6E27ec4FBBd5feF3b9c2373c5D8 = 에스크로 이전 버전, 폐기)
// 로컬 데모로 되돌리려면: npx hardhat node로 배포한 로컬 주소(예: 0x5FbDB2…)로 아래 address를 교체.
window.ALBA_GUARD_CONFIG = {
  address: "0x33d335863b3ECB96A3440Afeb084FC525fF8a2b4",
  abi: [
    {
      "inputs": [
        {
          "internalType": "uint256",
          "name": "_minWagePerHour",
          "type": "uint256"
        }
      ],
      "stateMutability": "nonpayable",
      "type": "constructor"
    },
    {
      "anonymous": false,
      "inputs": [
        {
          "indexed": true,
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "indexed": true,
          "internalType": "address",
          "name": "worker",
          "type": "address"
        },
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "lastScoreBps",
          "type": "uint256"
        },
        {
          "indexed": false,
          "internalType": "address",
          "name": "dismissedBy",
          "type": "address"
        }
      ],
      "name": "DisputeDismissed",
      "type": "event"
    },
    {
      "anonymous": false,
      "inputs": [
        {
          "indexed": true,
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "indexed": true,
          "internalType": "address",
          "name": "worker",
          "type": "address"
        },
        {
          "indexed": false,
          "internalType": "bytes32",
          "name": "documentHash",
          "type": "bytes32"
        },
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "unfairScoreBps",
          "type": "uint256"
        },
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "timestamp",
          "type": "uint256"
        }
      ],
      "name": "DisputeFlagged",
      "type": "event"
    },
    {
      "anonymous": false,
      "inputs": [
        {
          "indexed": true,
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "indexed": true,
          "internalType": "address",
          "name": "worker",
          "type": "address"
        }
      ],
      "name": "DisputeWithdrawn",
      "type": "event"
    },
    {
      "anonymous": false,
      "inputs": [
        {
          "indexed": true,
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "indexed": false,
          "internalType": "bytes32",
          "name": "businessIdHash",
          "type": "bytes32"
        }
      ],
      "name": "EmployerBusinessIdSet",
      "type": "event"
    },
    {
      "anonymous": false,
      "inputs": [
        {
          "indexed": true,
          "internalType": "address",
          "name": "employer",
          "type": "address"
        }
      ],
      "name": "EmployerRegistered",
      "type": "event"
    },
    {
      "anonymous": false,
      "inputs": [
        {
          "indexed": true,
          "internalType": "address",
          "name": "worker",
          "type": "address"
        },
        {
          "indexed": true,
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "amount",
          "type": "uint256"
        }
      ],
      "name": "EscrowReleased",
      "type": "event"
    },
    {
      "anonymous": false,
      "inputs": [
        {
          "indexed": true,
          "internalType": "address",
          "name": "worker",
          "type": "address"
        },
        {
          "indexed": true,
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "amount",
          "type": "uint256"
        }
      ],
      "name": "EscrowSelfReleased",
      "type": "event"
    },
    {
      "anonymous": false,
      "inputs": [
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "oldWage",
          "type": "uint256"
        },
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "newWage",
          "type": "uint256"
        }
      ],
      "name": "MinWageUpdated",
      "type": "event"
    },
    {
      "anonymous": false,
      "inputs": [
        {
          "indexed": true,
          "internalType": "address",
          "name": "worker",
          "type": "address"
        },
        {
          "indexed": true,
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "indexed": true,
          "internalType": "uint256",
          "name": "settlementId",
          "type": "uint256"
        },
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "amount",
          "type": "uint256"
        }
      ],
      "name": "PaymentEscrowed",
      "type": "event"
    },
    {
      "anonymous": false,
      "inputs": [
        {
          "indexed": true,
          "internalType": "uint256",
          "name": "id",
          "type": "uint256"
        },
        {
          "indexed": true,
          "internalType": "address",
          "name": "worker",
          "type": "address"
        },
        {
          "indexed": true,
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "hoursWorked",
          "type": "uint256"
        },
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "wagePerHour",
          "type": "uint256"
        },
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "totalPay",
          "type": "uint256"
        },
        {
          "indexed": false,
          "internalType": "uint256",
          "name": "timestamp",
          "type": "uint256"
        }
      ],
      "name": "SettlementRecorded",
      "type": "event"
    },
    {
      "inputs": [],
      "name": "DISPUTE_THRESHOLD_BPS",
      "outputs": [
        {
          "internalType": "uint256",
          "name": "",
          "type": "uint256"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [],
      "name": "ESCROW_TIMELOCK",
      "outputs": [
        {
          "internalType": "uint256",
          "name": "",
          "type": "uint256"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [],
      "name": "admin",
      "outputs": [
        {
          "internalType": "address",
          "name": "",
          "type": "address"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "uint256",
          "name": "hoursWorked",
          "type": "uint256"
        },
        {
          "internalType": "uint256",
          "name": "wagePerHour",
          "type": "uint256"
        }
      ],
      "name": "calculateHolidayPay",
      "outputs": [
        {
          "internalType": "uint256",
          "name": "",
          "type": "uint256"
        }
      ],
      "stateMutability": "pure",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "uint256",
          "name": "hoursWorked",
          "type": "uint256"
        },
        {
          "internalType": "uint256",
          "name": "wagePerHour",
          "type": "uint256"
        }
      ],
      "name": "calculateTotalPay",
      "outputs": [
        {
          "internalType": "uint256",
          "name": "basePay",
          "type": "uint256"
        },
        {
          "internalType": "uint256",
          "name": "holidayPay",
          "type": "uint256"
        },
        {
          "internalType": "uint256",
          "name": "totalPay",
          "type": "uint256"
        }
      ],
      "stateMutability": "pure",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "internalType": "address",
          "name": "worker",
          "type": "address"
        }
      ],
      "name": "dismissDispute",
      "outputs": [],
      "stateMutability": "nonpayable",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "bytes32",
          "name": "",
          "type": "bytes32"
        }
      ],
      "name": "disputeDocumentHash",
      "outputs": [
        {
          "internalType": "bytes32",
          "name": "",
          "type": "bytes32"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "bytes32",
          "name": "",
          "type": "bytes32"
        }
      ],
      "name": "disputeScoreBps",
      "outputs": [
        {
          "internalType": "uint256",
          "name": "",
          "type": "uint256"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "address",
          "name": "",
          "type": "address"
        }
      ],
      "name": "employerBusinessId",
      "outputs": [
        {
          "internalType": "bytes32",
          "name": "",
          "type": "bytes32"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "bytes32",
          "name": "",
          "type": "bytes32"
        }
      ],
      "name": "escrowBalance",
      "outputs": [
        {
          "internalType": "uint256",
          "name": "",
          "type": "uint256"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "bytes32",
          "name": "",
          "type": "bytes32"
        }
      ],
      "name": "escrowSince",
      "outputs": [
        {
          "internalType": "uint256",
          "name": "",
          "type": "uint256"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "internalType": "bytes32",
          "name": "documentHash",
          "type": "bytes32"
        },
        {
          "internalType": "uint256",
          "name": "unfairScoreBps",
          "type": "uint256"
        }
      ],
      "name": "flagDispute",
      "outputs": [],
      "stateMutability": "nonpayable",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "internalType": "address",
          "name": "worker",
          "type": "address"
        }
      ],
      "name": "getDisputeStatus",
      "outputs": [
        {
          "internalType": "bool",
          "name": "disputed",
          "type": "bool"
        },
        {
          "internalType": "bytes32",
          "name": "documentHash",
          "type": "bytes32"
        },
        {
          "internalType": "uint256",
          "name": "unfairScoreBps",
          "type": "uint256"
        },
        {
          "internalType": "uint256",
          "name": "escrowed",
          "type": "uint256"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "uint256",
          "name": "id",
          "type": "uint256"
        }
      ],
      "name": "getSettlement",
      "outputs": [
        {
          "components": [
            {
              "internalType": "address",
              "name": "worker",
              "type": "address"
            },
            {
              "internalType": "address",
              "name": "employer",
              "type": "address"
            },
            {
              "internalType": "uint256",
              "name": "hoursWorked",
              "type": "uint256"
            },
            {
              "internalType": "uint256",
              "name": "wagePerHour",
              "type": "uint256"
            },
            {
              "internalType": "uint256",
              "name": "basePay",
              "type": "uint256"
            },
            {
              "internalType": "uint256",
              "name": "holidayPay",
              "type": "uint256"
            },
            {
              "internalType": "uint256",
              "name": "totalPay",
              "type": "uint256"
            },
            {
              "internalType": "uint256",
              "name": "timestamp",
              "type": "uint256"
            },
            {
              "internalType": "bool",
              "name": "escrowed",
              "type": "bool"
            }
          ],
          "internalType": "struct AlbaGuard.Settlement",
          "name": "",
          "type": "tuple"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [],
      "name": "getSettlementCount",
      "outputs": [
        {
          "internalType": "uint256",
          "name": "",
          "type": "uint256"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "address",
          "name": "worker",
          "type": "address"
        }
      ],
      "name": "getWorkerSettlementIds",
      "outputs": [
        {
          "internalType": "uint256[]",
          "name": "",
          "type": "uint256[]"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "bytes32",
          "name": "",
          "type": "bytes32"
        }
      ],
      "name": "isDisputed",
      "outputs": [
        {
          "internalType": "bool",
          "name": "",
          "type": "bool"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "address",
          "name": "",
          "type": "address"
        }
      ],
      "name": "isRegisteredEmployer",
      "outputs": [
        {
          "internalType": "bool",
          "name": "",
          "type": "bool"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [],
      "name": "minWagePerHour",
      "outputs": [
        {
          "internalType": "uint256",
          "name": "",
          "type": "uint256"
        }
      ],
      "stateMutability": "view",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "address",
          "name": "employer",
          "type": "address"
        }
      ],
      "name": "registerEmployer",
      "outputs": [],
      "stateMutability": "nonpayable",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "address",
          "name": "employer",
          "type": "address"
        },
        {
          "internalType": "address",
          "name": "worker",
          "type": "address"
        }
      ],
      "name": "releaseEscrow",
      "outputs": [],
      "stateMutability": "nonpayable",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "bytes32",
          "name": "businessIdHash",
          "type": "bytes32"
        }
      ],
      "name": "setEmployerBusinessId",
      "outputs": [],
      "stateMutability": "nonpayable",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "address",
          "name": "worker",
          "type": "address"
        },
        {
          "internalType": "uint256",
          "name": "hoursWorked",
          "type": "uint256"
        },
        {
          "internalType": "uint256",
          "name": "wagePerHour",
          "type": "uint256"
        }
      ],
      "name": "settleWage",
      "outputs": [
        {
          "internalType": "uint256",
          "name": "settlementId",
          "type": "uint256"
        }
      ],
      "stateMutability": "payable",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "uint256",
          "name": "newMinWage",
          "type": "uint256"
        }
      ],
      "name": "updateMinWage",
      "outputs": [],
      "stateMutability": "nonpayable",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "address",
          "name": "employer",
          "type": "address"
        }
      ],
      "name": "withdrawDispute",
      "outputs": [],
      "stateMutability": "nonpayable",
      "type": "function"
    },
    {
      "inputs": [
        {
          "internalType": "address",
          "name": "employer",
          "type": "address"
        }
      ],
      "name": "workerSelfRelease",
      "outputs": [],
      "stateMutability": "nonpayable",
      "type": "function"
    }
  ]
};
