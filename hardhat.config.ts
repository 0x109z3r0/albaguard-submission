import hardhatToolboxMochaEthersPlugin from "@nomicfoundation/hardhat-toolbox-mocha-ethers";
import { configVariable, defineConfig } from "hardhat/config";

export default defineConfig({
  plugins: [hardhatToolboxMochaEthersPlugin],
  solidity: {
    profiles: {
      default: {
        version: "0.8.28",
      },
      production: {
        version: "0.8.28",
        settings: {
          optimizer: {
            enabled: true,
            runs: 200,
          },
        },
      },
    },
  },
  networks: {
    hardhatMainnet: {
      type: "edr-simulated",
      chainType: "l1",
    },
    // 로컬 데모용: `npx hardhat node`로 띄운 노드에 배포/연결할 때 사용
    localhost: {
      type: "http",
      chainType: "l1",
      url: "http://127.0.0.1:8545",
    },
    // 실제 테스트넷 배포용. RPC URL과 개인키는 코드에 적지 않고
    // `npx hardhat keystore set SEPOLIA_RPC_URL` / `SEPOLIA_PRIVATE_KEY`로
    // 안전하게 등록한 값을 런타임에 불러온다.
    sepolia: {
      type: "http",
      chainType: "l1",
      url: configVariable("SEPOLIA_RPC_URL"),
      accounts: [configVariable("SEPOLIA_PRIVATE_KEY")],
    },
  },
  // Etherscan 소스코드 공개(verify)용. 공개하면 Etherscan이 이벤트 로그를
  // 이름과 함께 디코딩해서 보여준다 — verify 전에는 16진수로만 나오고,
  // 같은 시그니처를 쓰는 남의 컨트랙트 파라미터 이름이 잘못 붙기도 한다.
  // API 키는 코드에 적지 않고 환경변수 또는 keystore로 주입한다.
  verify: {
    etherscan: {
      apiKey: configVariable("ETHERSCAN_API_KEY"),
    },
  },
});
