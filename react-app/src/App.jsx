import { useEffect, useRef, useState } from "react";
import { ethers } from "ethers";
import { ALBA_GUARD_CONFIG } from "./contractConfig.js";
import { classifyClause } from "./classifier.js";

const MIN_WAGE_2026 = 10320; // 2026년 확정 최저시급 (고용노동부 고시)

// Sepolia 테스트넷 정의 (지갑 자동 전환/추가용)
const SEPOLIA = {
  chainIdHex: "0xaa36a7", // 11155111
  chainIdNum: 11155111,
  params: {
    chainId: "0xaa36a7",
    chainName: "Sepolia 테스트넷",
    nativeCurrency: { name: "Sepolia ETH", symbol: "ETH", decimals: 18 },
    rpcUrls: ["https://ethereum-sepolia-rpc.publicnode.com"],
    blockExplorerUrls: ["https://sepolia.etherscan.io"],
  },
};

// 기술적인 에러 메시지를 비전공자용 안내로 번역한다.
function friendlyError(err) {
  const raw = (err && (err.reason || err.shortMessage || err.message)) || String(err);
  const low = String(raw).toLowerCase();
  if (err?.code === "ACTION_REJECTED" || low.includes("user rejected") || low.includes("user denied"))
    return "지갑에서 '승인'을 취소하셨어요. 다시 하려면 버튼을 한 번 더 눌러 주세요.";
  if (low.includes("transfer to worker failed"))
    return "받는 지갑이 돈을 받을 수 없는 주소예요. '받는 사람' 칸에 본인이 쓰는 일반 지갑 주소(0x…)를 넣었는지 확인하세요.";
  if (low.includes("caller is not a registered employer") || low.includes("employer is not registered"))
    return "이 지갑은 '사장님(고용주)'으로 등록돼 있지 않아요. 등록된 사장님 지갑으로 연결해 주세요.";
  if (low.includes("missing revert data") || low.includes("could not decode"))
    return "지갑이 다른 네트워크에 있는 것 같아요. 위에서 'Sepolia로 전환' 버튼을 눌러 주세요.";
  if (low.includes("insufficient funds"))
    return "수수료로 쓸 테스트용 코인(ETH)이 부족해요. Sepolia 무료 수도꼭지에서 받아 주세요.";
  if (low.includes("no escrow balance"))
    return "풀어줄 보관금이 없어요. 먼저 정산이 '안전 보관'으로 들어갔는지 확인하세요.";
  return raw; // 그 외엔 원문 그대로
}

function shorten(addr) {
  return addr ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : "";
}

export default function App() {
  // 지갑
  const [signer, setSigner] = useState(null);
  const [contract, setContract] = useState(null);
  const [account, setAccount] = useState("");
  const [chainId, setChainId] = useState(null);
  const [walletMsg, setWalletMsg] = useState(null); // {text, bad}

  // AI
  const fileRef = useRef(null);
  const [fileName, setFileName] = useState("");
  const [ocrStatus, setOcrStatus] = useState(null);
  const [ocrText, setOcrText] = useState(null);
  const [showOcrText, setShowOcrText] = useState(false);
  const [paidWage, setPaidWage] = useState("9500");
  const [weeklyHours, setWeeklyHours] = useState("20");
  const [contractWritten, setContractWritten] = useState(false);
  const [holidayPayGiven, setHolidayPayGiven] = useState(false);
  const [aiResult, setAiResult] = useState(null);
  const [clauseResult, setClauseResult] = useState(null);
  const [dispute, setDispute] = useState(null); // { scoreBps, documentHash, maxProb }

  // 정산 / 분쟁
  // 데모용 근로자 계정 (MetaMask Account 1). 고용주=admin(0xdC8794…)과 반드시 달라야
  // (고용주, 근로자) 쌍이 성립한다. 이 계정에도 Sepolia 가스가 있어야 flagDispute를 보낼 수 있다.
  const [workerAddress, setWorkerAddress] = useState(
    "0x2705Ea26735bDD04B44789D8C7d41cFE0336632E",
  );
  const [chainWage, setChainWage] = useState("10320");
  const [chainHours, setChainHours] = useState("20");
  const [chainResult, setChainResult] = useState(null);
  const [disputeEmployerAddress, setDisputeEmployerAddress] = useState(
    "0xdC8794a0E1a7497a59A2CE9916BB9081E5077A65",
  );
  const [disputeResult, setDisputeResult] = useState(null);
  const [disputeStatusBox, setDisputeStatusBox] = useState(null);
  const [releaseWorkerAddress, setReleaseWorkerAddress] = useState(
    "0x2705Ea26735bDD04B44789D8C7d41cFE0336632E",
  );
  const [releaseResult, setReleaseResult] = useState(null);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // 지갑/네트워크가 바뀌면 상태 꼬임 방지를 위해 새로고침
  useEffect(() => {
    if (!window.ethereum?.on) return;
    const reload = () => window.location.reload();
    window.ethereum.on("chainChanged", reload);
    window.ethereum.on("accountsChanged", reload);
    return () => {
      window.ethereum.removeListener?.("chainChanged", reload);
      window.ethereum.removeListener?.("accountsChanged", reload);
    };
  }, []);

  const onSepolia = !!contract && chainId === SEPOLIA.chainIdNum;
  const aiDone = !!aiResult;
  const currentStep = !onSepolia ? 1 : !aiDone ? 2 : 3;

  // ───────────────── 지갑 연결 (+ Sepolia 자동 전환) ─────────────────
  async function ensureSepolia() {
    try {
      await window.ethereum.request({
        method: "wallet_switchEthereumChain",
        params: [{ chainId: SEPOLIA.chainIdHex }],
      });
    } catch (e) {
      // 4902 = 지갑에 네트워크가 없음 → 추가. 그 외엔 추가를 한 번 시도.
      if (e.code === 4001) throw e; // 사용자가 취소
      await window.ethereum.request({
        method: "wallet_addEthereumChain",
        params: [SEPOLIA.params],
      });
    }
  }

  async function connectWallet() {
    if (typeof window.ethereum === "undefined") {
      setWalletMsg({ text: "MetaMask가 설치돼 있지 않아요. 크롬 확장 프로그램에서 설치 후 다시 눌러 주세요.", bad: true });
      return;
    }
    setWalletMsg({ text: "지갑을 여는 중… MetaMask 창에서 승인해 주세요.", bad: false });
    try {
      await window.ethereum.request({ method: "eth_requestAccounts" });
      await ensureSepolia();
      const prov = new ethers.BrowserProvider(window.ethereum);
      const sgn = await prov.getSigner();
      const net = await prov.getNetwork();
      const addr = await sgn.getAddress();
      const c = new ethers.Contract(ALBA_GUARD_CONFIG.address, ALBA_GUARD_CONFIG.abi, sgn);
      setSigner(sgn);
      setContract(c);
      setAccount(addr);
      setChainId(Number(net.chainId));
      setWalletMsg(null);
    } catch (err) {
      setWalletMsg({ text: friendlyError(err), bad: true });
    }
  }

  async function switchToSepolia() {
    try {
      await ensureSepolia();
      window.location.reload();
    } catch (err) {
      setWalletMsg({ text: friendlyError(err), bad: true });
    }
  }

  // ───────────────── OCR ─────────────────
  async function runOcr() {
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setOcrStatus({ text: "먼저 사진을 선택해 주세요.", color: "var(--danger)" });
      return;
    }
    if (typeof window.Tesseract === "undefined") {
      setOcrStatus({ text: "글자 인식 기능을 불러오지 못했어요. 인터넷 연결을 확인해 주세요.", color: "var(--danger)" });
      return;
    }
    setOcrStatus({ text: "사진에서 글자를 읽는 중… (몇 초 걸려요)", color: "var(--text-dim)" });
    try {
      const { data } = await window.Tesseract.recognize(file, "kor+eng", {
        logger: (m) => {
          if (m.status && typeof m.progress === "number") {
            setOcrStatus({ text: `글자 읽는 중… ${Math.round(m.progress * 100)}%`, color: "var(--text-dim)" });
          }
        },
      });
      const text = data.text || "";
      setOcrText(text.trim() || "(읽어낸 글자가 없어요)");

      setPaidWage("");
      setWeeklyHours("");
      setContractWritten(false);
      setHolidayPayGiven(false);

      const wageMatch = text.match(/시\s*급\s*[:：]?\s*([0-9,]{4,7})\s*원?/);
      const hoursMatch = text.match(/주\s*([0-9]{1,3})\s*시간/);
      if (wageMatch) setPaidWage(wageMatch[1].replace(/,/g, ""));
      if (hoursMatch) setWeeklyHours(hoursMatch[1]);
      if (/주휴수당/.test(text)) setHolidayPayGiven(true);
      setContractWritten(true);
      // AI 분류용 원문은 dispute 계산 때 다시 쓰도록 ocrText 상태에 보관 (아래 runAiCheck가 참조)
      setLastOcr(text);

      if (wageMatch || hoursMatch) {
        setOcrStatus({ text: "다 읽었어요! 아래에 시급·근무시간을 자동으로 채웠어요. 맞는지 확인해 주세요.", color: "var(--ok)" });
      } else {
        setOcrStatus({ text: "글자는 읽었지만 시급·근무시간을 못 찾았어요. 아래에 직접 적어 주세요.", color: "var(--danger)" });
      }
    } catch (err) {
      setOcrStatus({ text: `사진을 읽는 중 문제가 생겼어요: ${err.message || err}`, color: "var(--danger)" });
    }
  }

  const [lastOcr, setLastOcr] = useState("");

  // ───────────────── AI 검사 ─────────────────
  function runAiCheck() {
    const pw = Number(paidWage) || 0;
    const wh = Number(weeklyHours) || 0;
    const issues = [];

    if (!contractWritten)
      issues.push({ kind: "violation", title: "근로계약서 미작성", desc: "서면 근로계약서가 없으면 법 위반이에요. 사장님께 요청하세요." });

    if (pw < MIN_WAGE_2026) {
      const gap = MIN_WAGE_2026 - pw;
      issues.push({ kind: "violation", title: "최저임금보다 적게 받고 있어요", desc: `2026년 최저시급(10,320원)보다 시간당 ${gap.toLocaleString()}원 적어요.` });
    } else {
      issues.push({ kind: "ok", title: "최저임금은 잘 지키고 있어요", desc: "시급이 최저임금 이상이에요." });
    }

    const eligible = wh >= 15;
    if (eligible && !holidayPayGiven) {
      const hp = Math.round((Math.min(wh, 40) / 40) * 8 * pw);
      issues.push({ kind: "violation", title: "주휴수당을 못 받고 있을 수 있어요", desc: `주 15시간 이상 일하면 주휴수당 대상이에요. 예상 금액: 약 ${hp.toLocaleString()}원` });
    } else if (eligible) {
      issues.push({ kind: "ok", title: "주휴수당 조건을 충족해요", desc: "주휴수당을 받고 있는 것으로 확인돼요." });
    }
    setAiResult(issues);

    // 독소조항 탐지
    if (lastOcr.trim()) {
      const lines = lastOcr.split("\n").map((l) => l.trim()).filter((l) => l.length >= 6);
      const scored = lines.map((line) => ({ line, prob: classifyClause(line) }));
      const flagged = scored.filter((r) => r.prob >= 0.6).sort((a, b) => b.prob - a.prob);
      const maxProb = scored.length > 0 ? Math.max(...scored.map((r) => r.prob)) : 0;
      const documentHash = ethers.keccak256(ethers.toUtf8Bytes(lastOcr));
      setDispute({ scoreBps: Math.round(maxProb * 10000), documentHash, maxProb });
      setClauseResult(
        flagged.length > 0
          ? { kind: "violation", title: `불공정해 보이는 문장 ${flagged.length}개를 찾았어요`, lines: flagged.map((f) => `"${f.line}" — 불공정 가능성 ${Math.min(95, Math.round(f.prob * 100))}%${f.prob >= 0.95 ? "+" : ""} (추정)`) }
          : { kind: "ok", title: "불공정 조항은 안 보여요", lines: ["계약서에서 의심되는 문장을 찾지 못했어요."] },
      );
    } else {
      setClauseResult(null);
      setDispute(null);
    }

    const corrected = Math.max(pw, MIN_WAGE_2026);
    setChainWage(String(corrected));
    setChainHours(String(wh));
  }

  // ───────────────── 블록체인: 분쟁 신고 / 정산 / 상태 / 해제 ─────────────────
  function requireWallet(setter) {
    if (!contract) {
      setter({ kind: "violation", title: "먼저 지갑을 연결하세요", desc: "맨 위 1단계에서 '지갑 연결'을 눌러 주세요." });
      return false;
    }
    return true;
  }

  async function runFlagDispute() {
    if (!requireWallet(setDisputeResult)) return;
    if (!dispute || !dispute.documentHash) {
      setDisputeResult({ kind: "violation", title: "먼저 2단계 '계약서 검사'를 해주세요", desc: "검사를 해야 블록체인에 남길 '증거'가 만들어져요." });
      return;
    }
    const employer = disputeEmployerAddress.trim();
    setDisputeResult({ kind: "ok", title: "블록체인에 기록하는 중…", desc: "MetaMask 창에서 승인해 주세요." });
    try {
      const tx = await contract.flagDispute(employer, dispute.documentHash, dispute.scoreBps);
      const receipt = await tx.wait();
      const became = dispute.scoreBps >= 6000;
      setDisputeResult({
        kind: became ? "violation" : "ok",
        title: became ? "신고 완료! 이제 이 사장님의 급여는 '안전 보관'으로 바뀝니다" : "기록 완료 (불공정 정도가 낮아 보관 전환은 안 됐어요)",
        desc: `블록 #${receipt.blockNumber}에 영구 기록됨 · 아무도 못 바꿔요`,
      });
      await checkDisputeStatus();
    } catch (err) {
      setDisputeResult({ kind: "violation", title: "기록 실패", desc: friendlyError(err) });
    }
  }

  async function runChainSettle() {
    if (!requireWallet(setChainResult)) return;
    const worker = workerAddress.trim();
    if (!worker) {
      setChainResult({ kind: "violation", title: "받는 사람 주소를 넣어 주세요", desc: "급여를 받을 본인의 일반 지갑 주소(0x…)를 적어 주세요." });
      return;
    }
    const wage = BigInt(chainWage || 0);
    const hours = BigInt(chainHours || 0);
    setChainResult({ kind: "ok", title: "정산하는 중…", desc: "MetaMask 창에서 승인해 주세요." });
    try {
      const [basePay, holidayPay, totalPay] = await contract.calculateTotalPay(hours, wage);
      const tx = await contract.settleWage(worker, hours, wage, { value: totalPay });
      const receipt = await tx.wait();
      const employerAddress = await signer.getAddress();
      const status = await contract.getDisputeStatus(employerAddress, worker);
      if (status.disputed) {
        setChainResult({ kind: "violation", title: `🔒 안전 보관됨: ${Number(totalPay).toLocaleString()}원`, desc: `문제가 신고된 관계라, 돈이 바로 안 가고 컨트랙트에 안전 보관돼요. 관리자(노동청) 승인 전까지 잠깁니다. 블록 #${receipt.blockNumber}` });
      } else {
        setChainResult({ kind: "ok", title: `✅ 정산 완료: ${Number(totalPay).toLocaleString()}원`, desc: `기본급 ${Number(basePay).toLocaleString()}원 + 주휴수당 ${Number(holidayPay).toLocaleString()}원 · 블록 #${receipt.blockNumber}` });
      }
    } catch (err) {
      setChainResult({ kind: "violation", title: "정산 실패", desc: friendlyError(err) });
    }
  }

  async function checkDisputeStatus() {
    if (!contract) {
      setDisputeStatusBox({ msg: "먼저 지갑을 연결하세요." });
      return;
    }
    try {
      const employer = disputeEmployerAddress.trim();
      const worker = (releaseWorkerAddress || workerAddress).trim();
      const status = await contract.getDisputeStatus(employer, worker);
      setDisputeStatusBox({ disputed: status.disputed, employer, worker, escrowed: status.escrowed });
    } catch (err) {
      setDisputeStatusBox({ error: friendlyError(err) });
    }
  }

  async function runReleaseEscrow() {
    if (!requireWallet(setReleaseResult)) return;
    const employer = disputeEmployerAddress.trim();
    const worker = (releaseWorkerAddress || workerAddress).trim();
    setReleaseResult({ kind: "ok", title: "보관금 푸는 중…", desc: "관리자(노동청) 지갑으로 승인해 주세요." });
    try {
      const tx = await contract.releaseEscrow(employer, worker);
      const receipt = await tx.wait();
      setReleaseResult({ kind: "ok", title: "✅ 보관금 지급 완료 — 근로자에게 전달됐어요", desc: `블록 #${receipt.blockNumber}` });
      await checkDisputeStatus();
    } catch (err) {
      setReleaseResult({ kind: "violation", title: "해제 실패", desc: friendlyError(err) });
    }
  }

  // ───────────────── 작은 렌더 헬퍼 ─────────────────
  const Result = ({ r }) =>
    r ? (
      <div className={`result-item ${r.kind}`} style={{ marginTop: 14 }}>
        <span className="icon">{r.kind === "ok" ? "✓" : "⚠"}</span>
        <div>
          <div className="title">{r.title}</div>
          {r.desc ? <div className="desc">{r.desc}</div> : null}
        </div>
      </div>
    ) : null;

  const severity = dispute
    ? dispute.maxProb >= 0.6
      ? { cls: "high", label: "높음" }
      : dispute.maxProb >= 0.3
        ? { cls: "mid", label: "보통" }
        : { cls: "low", label: "낮음" }
    : null;

  const violationCount = aiResult ? aiResult.filter((i) => i.kind === "violation").length : 0;

  return (
    <>
      <header>
        <div className="logo">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
            <path d="M12 2 L21 7 V17 L12 22 L3 17 V7 Z" stroke="#39e6c0" strokeWidth="1.6" strokeLinejoin="round" />
          </svg>
          AlbaGuard
        </div>
        {account ? (
          <span className={`net-badge ${onSepolia ? "ok" : "bad"}`}>
            {onSepolia ? "✅" : "⚠"} {onSepolia ? "Sepolia 연결됨" : "네트워크 확인 필요"} · {shorten(account)}
          </span>
        ) : (
          <span className="net-badge off">지갑 미연결</span>
        )}
      </header>

      <div className="easy-hero">
        <span className="tag">🛡️ 알바 권리 지킴이</span>
        <h1>내 알바, 혹시 손해 보고 있진 않나요?</h1>
        <p className="easy-sub">
          사진 한 장만 올리면 계약서의 문제를 찾아드리고, 그 증거를 아무도 못 바꾸는 블록체인에 남겨 드려요.
          어려운 용어는 몰라도 됩니다 — 아래 1·2·3단계만 따라오세요.
        </p>
      </div>

      <div className="stepper">
        {[
          { n: 1, label: "지갑 연결" },
          { n: 2, label: "계약서 검사" },
          { n: 3, label: "기록 · 정산" },
        ].map((s) => (
          <div key={s.n} className={`step ${currentStep === s.n ? "active" : ""} ${currentStep > s.n ? "done" : ""}`}>
            <div className="circle">{currentStep > s.n ? "✓" : s.n}</div>
            <div className="slabel">{s.label}</div>
          </div>
        ))}
      </div>

      <div className="easy-wrap">
        {/* ── 1단계: 지갑 연결 ── */}
        <div className={`easy-card ${currentStep === 1 ? "current" : ""} ${onSepolia ? "done-badge" : ""}`}>
          <div className="ehead">
            <div className="enum">{onSepolia ? "✓" : "1"}</div>
            <h3>지갑 연결하기</h3>
          </div>
          <p className="ehint">블록체인에 기록하려면 MetaMask 지갑이 필요해요. 버튼을 누르면 올바른 네트워크(Sepolia)로 자동으로 맞춰 드려요.</p>

          {!onSepolia ? (
            <button className="btn big-btn" onClick={connectWallet}>
              🦊 지갑 연결하고 자동 설정하기
            </button>
          ) : (
            <div className="net-badge ok" style={{ fontSize: 14 }}>
              ✅ 준비 완료! {shorten(account)} · Sepolia 테스트넷
            </div>
          )}

          {account && !onSepolia ? (
            <button className="btn secondary big-btn" onClick={switchToSepolia} style={{ marginTop: 10 }}>
              Sepolia 네트워크로 전환
            </button>
          ) : null}

          {walletMsg ? <p className="help" style={{ color: walletMsg.bad ? "var(--danger)" : "var(--text-dim)" }}>{walletMsg.text}</p> : null}
          <p className="help">MetaMask가 없나요? 크롬 웹스토어에서 'MetaMask'를 설치한 뒤 다시 눌러 주세요. (무료)</p>
        </div>

        {/* ── 2단계: 계약서 검사 ── */}
        <div className={`easy-card ${!onSepolia ? "locked" : ""} ${currentStep === 2 ? "current" : ""} ${aiDone ? "done-badge" : ""}`}>
          <div className="ehead">
            <div className="enum">{aiDone ? "✓" : "2"}</div>
            <h3>계약서 사진으로 문제 찾기</h3>
          </div>
          <p className="ehint">근로계약서나 급여명세서 사진을 올리면, 글자를 읽어 최저임금·주휴수당·불공정 조항을 자동으로 확인해요.</p>

          <label className="ff-label">① 계약서 사진 올리기</label>
          <input
            type="file"
            accept="image/*"
            ref={fileRef}
            onChange={(e) => setFileName(e.target.files?.[0]?.name || "")}
            style={{ width: "100%", fontSize: 13, color: "var(--text-dim)" }}
          />
          <button className="btn big-btn" style={{ marginTop: 10 }} onClick={runOcr}>
            📷 사진에서 글자 읽기
          </button>
          {ocrStatus ? <p className="help" style={{ color: ocrStatus.color }}>{ocrStatus.text}</p> : null}
          {ocrText ? (
            <>
              <button className="detail-toggle" onClick={() => setShowOcrText((v) => !v)}>
                {showOcrText ? "읽어낸 글자 숨기기 ▲" : "읽어낸 글자 보기 ▼"}
              </button>
              {showOcrText ? <pre className="ocr-text">{ocrText}</pre> : null}
            </>
          ) : null}

          <hr style={{ border: "none", borderTop: "1px solid var(--border)", margin: "20px 0" }} />

          <label className="ff-label">② 확인 — 실제로 받는 시급 (원)</label>
          <input type="number" value={paidWage} onChange={(e) => setPaidWage(e.target.value)} />
          <label className="ff-label" style={{ marginTop: 14 }}>주간 근무시간 (시간)</label>
          <input type="number" value={weeklyHours} onChange={(e) => setWeeklyHours(e.target.value)} />
          <div className="checkbox-row" style={{ marginTop: 14 }}>
            <input type="checkbox" id="cw" checked={contractWritten} onChange={(e) => setContractWritten(e.target.checked)} />
            <label htmlFor="cw">근로계약서를 서면으로 받았어요</label>
          </div>
          <div className="checkbox-row">
            <input type="checkbox" id="hp" checked={holidayPayGiven} onChange={(e) => setHolidayPayGiven(e.target.checked)} />
            <label htmlFor="hp">주휴수당을 따로 받고 있어요</label>
          </div>
          <button className="btn big-btn" onClick={runAiCheck}>🔍 문제 있는지 검사하기</button>

          {aiResult ? (
            <>
              <div className={`summary-banner ${violationCount > 0 ? "bad" : "good"}`}>
                {violationCount > 0 ? `⚠ 문제 ${violationCount}가지를 찾았어요` : "✅ 특별한 문제가 없어요"}
              </div>
              {aiResult.map((it, i) => (
                <div key={i} className={`result-item ${it.kind}`}>
                  <span className="icon">{it.kind === "ok" ? "✓" : "⚠"}</span>
                  <div>
                    <div className="title">{it.title}</div>
                    <div className="desc">{it.desc}</div>
                  </div>
                </div>
              ))}
              {clauseResult ? (
                <div className={`result-item ${clauseResult.kind}`} style={{ marginTop: 10 }}>
                  <span className="icon">{clauseResult.kind === "ok" ? "✓" : "⚠"}</span>
                  <div>
                    <div className="title">
                      {clauseResult.title}
                      {severity ? <span className={`severity ${severity.cls}`}>불공정 정도 {severity.label}</span> : null}
                    </div>
                    <div className="desc">
                      {clauseResult.lines.map((l, i) => (
                        <span key={i}>{l}{i < clauseResult.lines.length - 1 ? <br /> : null}</span>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}
        </div>

        {/* ── 3단계: 블록체인 기록 · 정산 ── */}
        <div className={`easy-card ${!onSepolia ? "locked" : ""} ${currentStep === 3 ? "current" : ""}`}>
          <div className="ehead">
            <div className="enum">3</div>
            <h3>블록체인에 증거 남기고 정산하기</h3>
          </div>
          <p className="ehint">문제를 블록체인에 영구 기록하면 아무도 못 지워요. 불공정이 심하면 급여가 자동으로 '안전 보관'으로 잠겨, 사장님이 마음대로 못 가져갑니다.</p>

          <div className="callout">
            <span className="k">🙋</span>
            <div><b>이 신고는 '알바생 본인' 지갑으로 하세요.</b> 아래 칸에는 <b>사장님(회사) 지갑 주소</b>를 넣습니다.</div>
          </div>

          <label className="ff-label">신고 대상 — 사장님(고용주) 지갑 주소</label>
          <input type="text" placeholder="0x..." value={disputeEmployerAddress} onChange={(e) => setDisputeEmployerAddress(e.target.value)} />
          <button className="btn big-btn" style={{ marginTop: 12 }} onClick={runFlagDispute} disabled={!onSepolia}>
            🔗 블록체인에 문제 신고하기
          </button>
          {!dispute ? <p className="help">먼저 2단계 '검사하기'를 하면 신고할 증거가 만들어져요.</p> : null}
          <Result r={disputeResult} />

          <hr style={{ border: "none", borderTop: "1px solid var(--border)", margin: "22px 0" }} />

          <div className="callout">
            <span className="k">🏢</span>
            <div><b>이 정산은 '사장님' 지갑으로 하세요.</b> 받는 사람 칸에는 <b>급여를 받을 알바생의 일반 지갑 주소</b>를 넣습니다. (돈 받는 주소라 일반 지갑이어야 해요)</div>
          </div>

          <label className="ff-label">받는 사람 — 알바생 지갑 주소</label>
          <input type="text" placeholder="정산받을 본인 지갑 주소 (0x...)" value={workerAddress} onChange={(e) => setWorkerAddress(e.target.value)} />
          <div style={{ display: "flex", gap: 12, marginTop: 14 }}>
            <div style={{ flex: 1 }}>
              <label className="ff-label">시급 (원)</label>
              <input type="number" value={chainWage} onChange={(e) => setChainWage(e.target.value)} />
            </div>
            <div style={{ flex: 1 }}>
              <label className="ff-label">근무시간</label>
              <input type="number" value={chainHours} onChange={(e) => setChainHours(e.target.value)} />
            </div>
          </div>
          <button className="btn secondary big-btn" style={{ marginTop: 14 }} onClick={runChainSettle} disabled={!onSepolia}>
            💸 급여 정산하기
          </button>
          <Result r={chainResult} />

          <button className="detail-toggle" style={{ marginTop: 16 }} onClick={() => { setShowAdvanced((v) => !v); if (!showAdvanced) checkDisputeStatus(); }}>
            {showAdvanced ? "고급(상태 조회 · 관리자 기능) 숨기기 ▲" : "고급: 상태 조회 · 관리자(노동청) 기능 ▼"}
          </button>
          {showAdvanced ? (
            <div style={{ marginTop: 12 }}>
              <button className="btn ghost" onClick={checkDisputeStatus}>현재 상태 새로고침</button>
              {disputeStatusBox ? (
                disputeStatusBox.msg ? (
                  <p className="help">{disputeStatusBox.msg}</p>
                ) : disputeStatusBox.error ? (
                  <p className="help" style={{ color: "var(--danger)" }}>{String(disputeStatusBox.error)}</p>
                ) : (
                  <div className={`result-item ${disputeStatusBox.disputed ? "violation" : "ok"}`} style={{ marginTop: 12 }}>
                    <span className="icon">{disputeStatusBox.disputed ? "🔒" : "✓"}</span>
                    <div>
                      <div className="title">{disputeStatusBox.disputed ? "지금 '안전 보관' 상태예요 (급여 잠김)" : "문제 없음 — 정상 정산 가능"}</div>
                      <div className="desc">안전 보관된 금액: {Number(disputeStatusBox.escrowed).toLocaleString()}원</div>
                    </div>
                  </div>
                )
              ) : null}

              <div className="callout" style={{ marginTop: 16 }}>
                <span className="k">⚖️</span>
                <div><b>관리자(노동청) 전용.</b> 분쟁을 검토한 뒤 안전 보관금을 근로자에게 지급합니다. 관리자 지갑으로만 성공해요.</div>
              </div>
              <label className="ff-label">근로자(알바생) 지갑 주소</label>
              <input type="text" placeholder="0x... (비우면 위 '받는 사람' 주소 사용)" value={releaseWorkerAddress} onChange={(e) => setReleaseWorkerAddress(e.target.value)} />
              <button className="btn secondary big-btn" style={{ marginTop: 12 }} onClick={runReleaseEscrow}>🔓 안전 보관금 지급(해제)</button>
              <Result r={releaseResult} />
            </div>
          ) : null}
        </div>

        <p className="help" style={{ textAlign: "center", marginTop: 24 }}>
          * 교육용 데모입니다. 불공정 판정은 간단한 AI(개념 증명)의 추정이며 법률 자문이 아니에요.
          실제 상담은 고용노동부(☎1350) 등 공식 기관을 이용하세요.
        </p>
      </div>

      <footer>© 2026 AlbaGuard — Web3.0 Class Project · 쉬운 모드</footer>
    </>
  );
}
