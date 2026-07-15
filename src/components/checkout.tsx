"use client";

import {
  AppKit,
  type BridgeParams,
  type BridgeResult,
  type BridgeStep,
  type ChainDefinition,
  type EstimateResult,
} from "@circle-fin/app-kit";
import { createSolanaKitAdapterFromProvider } from "@circle-fin/adapter-solana-kit";
import { createViemAdapterFromProvider } from "@circle-fin/adapter-viem-v2";
import { createSolanaRpc, devnet } from "@solana/kit";
import { Connection, PublicKey } from "@solana/web3.js";
import {
  ArrowRight,
  Check,
  ChevronDown,
  CircleDot,
  Clock3,
  Copy,
  ExternalLink,
  History,
  Info,
  LoaderCircle,
  LockKeyhole,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Trash2,
  TriangleAlert,
  Wallet,
  Zap,
} from "lucide-react";
import {
  createPublicClient,
  erc20Abi,
  fallback,
  formatUnits,
  http,
  parseUnits,
  type Address,
} from "viem";
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react";
import {
  ARC_SUPPORTED_NETWORKS_URL,
  ARC_SUPPORTED_SOURCE_NETWORKS,
  getArcSupportedNetworkLabel,
  isArcSupportedSourceNetwork,
} from "@/lib/arc-networks";
import {
  classifyBridgeRecovery,
  getBridgeSpender,
  getRequiredBridgeAllowance,
} from "@/lib/bridge-recovery";
import { getUserFacingErrorMessage } from "@/lib/errors";
import { applyRpcOverrides } from "@/lib/rpc-config";
import {
  isStoredBridgeResult,
  loadTransferHistory,
  saveTransferHistory,
  upsertTransferHistory,
  type TransferHistoryRecord,
} from "@/lib/transfer-history";
import { getAmountError, getRecipientError } from "@/lib/validation";
import { HowItWorks } from "@/components/how-it-works";

type EvmProvider = Parameters<typeof createViemAdapterFromProvider>[0]["provider"];
type SolanaProvider = Parameters<
  typeof createSolanaKitAdapterFromProvider
>[0]["provider"];
type ViemBrowserAdapter = Awaited<
  ReturnType<typeof createViemAdapterFromProvider>
>;
type SolanaBrowserAdapter = Awaited<
  ReturnType<typeof createSolanaKitAdapterFromProvider>
>;
type BrowserAdapter = ViemBrowserAdapter | SolanaBrowserAdapter;

type InjectedSolanaProvider = {
  connect: () => Promise<{ publicKey?: { toString(): string } }>;
  disconnect: () => Promise<void>;
  isConnected?: boolean;
  publicKey?: { toString(): string };
  isPhantom?: boolean;
  signAllTransactions?: (transactions: unknown[]) => Promise<unknown[]>;
  signMessage?: (message: Uint8Array) => Promise<{ signature: Uint8Array }>;
  signTransaction: (transaction: unknown) => Promise<unknown>;
};

declare global {
  interface Window {
    ethereum?: EvmProvider;
    solana?: InjectedSolanaProvider;
  }

  interface WindowEventMap {
    "eip6963:announceProvider": CustomEvent<Eip6963ProviderDetail>;
  }
}

type Eip6963ProviderDetail = {
  info: {
    uuid: string;
    name: string;
    icon: string;
    rdns: string;
  };
  provider: EvmProvider;
};

type WalletState = {
  address: string;
  kind: "evm" | "solana";
  name: string;
};

type BalanceState = {
  error: string | null;
  gas: string | null;
  gasRaw: string | null;
  loading: boolean;
  usdc: string | null;
  usdcRaw: string | null;
};

type Phase =
  | "idle"
  | "estimating"
  | "ready"
  | "bridging"
  | "success"
  | "error";

type ProgressKey = "approve" | "burn" | "attestation" | "mint";
type ProgressStatus = "waiting" | "active" | "success" | "error" | "skipped";
type ProgressState = Record<ProgressKey, ProgressStatus>;

const PROGRESS_ITEMS: Array<{
  key: ProgressKey;
  label: string;
  detail: string;
}> = [
  { key: "approve", label: "Approve USDC", detail: "Wallet permission" },
  { key: "burn", label: "Send from source", detail: "CCTP burn" },
  { key: "attestation", label: "Verify transfer", detail: "Circle attestation" },
  { key: "mint", label: "Deliver on Arc", detail: "Forward to recipient" },
];

const EMPTY_PROGRESS: ProgressState = {
  approve: "waiting",
  burn: "waiting",
  attestation: "waiting",
  mint: "waiting",
};

const EMPTY_BALANCE: BalanceState = {
  error: null,
  gas: null,
  gasRaw: null,
  loading: false,
  usdc: null,
  usdcRaw: null,
};

const RECOVERY_STORAGE_KEY = "arc-anychain:failed-bridge";
const BRIDGE_PROVIDER = "CCTPV2BridgingProvider";
const ARC_EXPLORER = "https://testnet.arcscan.app";
const ALLOWANCE_READ_DELAYS_MS = [0, 1_000, 2_000, 4_000, 8_000] as const;
const HISTORY_DATE_FORMAT = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeStyle: "short",
});

function shortAddress(value: string, head = 6, tail = 4) {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}…${value.slice(-tail)}`;
}

function walletMatchesBridgeResult(wallet: WalletState, result: BridgeResult) {
  const sourceAddress = result.source.address;
  return result.source.chain.type === "evm"
    ? wallet.address.toLowerCase() === sourceAddress.toLowerCase()
    : wallet.address === sourceAddress;
}

function compactNumber(value: string | null, maximumFractionDigits = 4) {
  if (value === null) return "—";
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return value;
  return new Intl.NumberFormat("en-US", {
    maximumFractionDigits,
    minimumFractionDigits: 0,
  }).format(numeric);
}

function chainLabel(chain: ChainDefinition | null) {
  if (!chain) return "Loading networks…";
  return getArcSupportedNetworkLabel(
    String(chain.chain),
    chain.title ?? chain.name,
  );
}

function chainGlyph(chain: ChainDefinition | null) {
  if (!chain) return "··";
  if (chain.chain === "Solana_Devnet") return "◎";
  const words = chainLabel(chain)
    .replace(/testnet|sepolia|devnet|fuji|amoy|atlantic/gi, "")
    .trim()
    .split(/\s+/);
  return words
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}

function isSupportedBrowserChain(chain: ChainDefinition) {
  return chain.type === "evm" || chain.type === "solana";
}

function getExplorerRoot(template: string) {
  return template
    .replace(/\/tx\/\{hash\}.*$/i, "")
    .replace(/\/transaction\/\{hash\}.*$/i, "")
    .replace(/\{hash\}.*$/i, "")
    .replace(/\/$/, "");
}

async function requestEvm<T>(
  provider: EvmProvider,
  method: string,
  params?: unknown[],
) {
  return provider.request({ method, params } as never) as Promise<T>;
}

async function discoverEvmProviders() {
  const providers = new Map<string, Eip6963ProviderDetail>();
  const onAnnounce = ((event: CustomEvent<Eip6963ProviderDetail>) => {
    providers.set(event.detail.info.uuid, event.detail);
  }) as EventListener;

  window.addEventListener("eip6963:announceProvider", onAnnounce);
  window.dispatchEvent(new Event("eip6963:requestProvider"));
  await new Promise((resolve) => window.setTimeout(resolve, 240));
  window.removeEventListener("eip6963:announceProvider", onAnnounce);

  const announced = [...providers.values()];
  if (announced.length > 0) return announced;
  if (window.ethereum) {
    return [
      {
        info: {
          icon: "",
          name: "Browser Wallet",
          rdns: "injected",
          uuid: "injected-default",
        },
        provider: window.ethereum,
      },
    ];
  }
  return [];
}

async function switchEvmChain(provider: EvmProvider, chain: ChainDefinition) {
  if (chain.type !== "evm") return;
  const chainId = `0x${chain.chainId.toString(16)}`;

  try {
    await requestEvm(provider, "wallet_switchEthereumChain", [{ chainId }]);
  } catch (error) {
    const code = (error as { code?: number }).code;
    if (code !== 4902) throw error;

    await requestEvm(provider, "wallet_addEthereumChain", [
      {
        blockExplorerUrls: [getExplorerRoot(chain.explorerUrl)],
        chainId,
        chainName: chainLabel(chain),
        nativeCurrency: chain.nativeCurrency,
        rpcUrls: [...chain.rpcEndpoints],
      },
    ]);
  }
}

function createEvmRpcTransport(chain: ChainDefinition) {
  const transports = chain.rpcEndpoints.map((endpoint) =>
    http(endpoint, { retryCount: 2, timeout: 15_000 }),
  );
  return transports.length > 1 ? fallback(transports) : transports[0];
}

function sumFeeType(estimate: EstimateResult | null, type: string) {
  if (!estimate) return 0n;
  return estimate.fees.reduce((total, fee) => {
    if (fee.type !== type || fee.amount === null) return total;
    try {
      return total + parseUnits(fee.amount, 6);
    } catch {
      return total;
    }
  }, 0n);
}

function getNetAmount(amount: string, estimate: EstimateResult | null) {
  if (!amount || !estimate) return null;
  try {
    const gross = parseUnits(amount, 6);
    const deductions =
      sumFeeType(estimate, "provider") + sumFeeType(estimate, "forwarder");
    return formatUnits(gross > deductions ? gross - deductions : 0n, 6);
  } catch {
    return null;
  }
}

function sourceGasRaw(
  estimate: EstimateResult | null,
  chain: ChainDefinition | null,
) {
  if (!estimate || !chain) return null;
  const rows = estimate.gasFees.filter(
    (entry) => String(entry.blockchain) === String(chain.chain),
  );
  if (rows.length === 0 || rows.some((row) => row.error || !row.fees)) {
    return null;
  }
  let total = 0n;
  try {
    for (const row of rows) {
      total += parseUnits(
        row.fees?.fee ?? "0",
        chain.nativeCurrency.decimals,
      );
    }
    return total;
  } catch {
    return null;
  }
}

function estimateIsComplete(estimate: EstimateResult | null) {
  if (!estimate) return false;
  if (
    estimate.fees.length === 0 ||
    estimate.gasFees.length === 0 ||
    estimate.fees.some(
      (fee) => fee.error || fee.amount === null || !fee.token,
    )
  ) {
    return false;
  }
  return !estimate.gasFees.some((gas) => gas.error || !gas.fees);
}

function progressKeyForStep(step: BridgeStep): ProgressKey | null {
  const name = step.name.toLowerCase().replace(/[^a-z]/g, "");
  if (name.includes("approve")) return "approve";
  if (name.includes("burn")) return "burn";
  if (name.includes("attestation")) return "attestation";
  if (name.includes("mint")) return "mint";
  return null;
}

function progressFromResult(result: BridgeResult): ProgressState {
  const next = { ...EMPTY_PROGRESS };
  for (const step of result.steps) {
    const key = progressKeyForStep(step);
    if (!key) continue;
    next[key] =
      step.state === "noop"
        ? "skipped"
        : step.state === "pending"
          ? "active"
          : step.state;
  }

  if (result.state === "success") {
    for (const item of PROGRESS_ITEMS) {
      if (next[item.key] === "waiting" || next[item.key] === "active") {
        next[item.key] = "success";
      }
    }
  }
  return next;
}

function createBridgeTraceId() {
  if (typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replaceAll("-", "");
  }
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (value) => value.toString(16).padStart(2, "0")).join(
    "",
  );
}

function appendBridgeStep(steps: BridgeStep[], nextStep: BridgeStep) {
  const previous = steps[steps.length - 1];
  if (
    previous?.name === nextStep.name &&
    previous.state === nextStep.state &&
    previous.txHash === nextStep.txHash &&
    previous.batchId === nextStep.batchId
  ) {
    return [...steps.slice(0, -1), nextStep];
  }
  return [...steps, nextStep];
}

function historyStatus(record: TransferHistoryRecord) {
  if (record.status === "completed") {
    return { label: "COMPLETE", tone: "complete", resumable: false } as const;
  }
  if (record.status === "pending") {
    return { label: "CHECK STATUS", tone: "pending", resumable: false } as const;
  }

  const recommendation = classifyBridgeRecovery(record.result).recommendation;
  const resumable =
    recommendation === "resume_existing_bridge" ||
    recommendation === "repair_allowance_and_resume";
  return resumable
    ? ({ label: "RESUMABLE", tone: "resume", resumable: true } as const)
    : ({ label: "REVIEW REQUIRED", tone: "review", resumable: false } as const);
}

function completedHistoryStepCount(result: BridgeResult) {
  return new Set(
    result.steps
      .filter((step) => step.state === "success" || step.state === "noop")
      .map(progressKeyForStep)
      .filter((key): key is ProgressKey => key !== null),
  ).size;
}

function rehydrateStoredBridgeResult(
  result: BridgeResult,
  sourceChains: ChainDefinition[],
  destinationChain: ChainDefinition | null,
) {
  const sourceChain = sourceChains.find(
    (chain) =>
      chain.chain === result.source.chain.chain &&
      chain.type === result.source.chain.type,
  );
  const recipient =
    result.destination.recipientAddress ?? result.destination.address;
  if (
    !isStoredBridgeResult(result) ||
    !sourceChain ||
    !destinationChain ||
    destinationChain.chain !== "Arc_Testnet" ||
    !destinationChain.cctp?.forwarderSupported?.destination ||
    result.destination.chain.chain !== "Arc_Testnet" ||
    result.destination.useForwarder !== true ||
    result.provider !== BRIDGE_PROVIDER ||
    result.config !== undefined ||
    getRecipientError(recipient)
  ) {
    return null;
  }

  return {
    ...result,
    source: { ...result.source, chain: sourceChain },
    destination: {
      ...result.destination,
      chain: destinationChain,
      recipientAddress: recipient,
      useForwarder: true,
    },
  } satisfies BridgeResult;
}

type NetworkSelectProps = {
  chains: ChainDefinition[];
  disabled: boolean;
  onChange: (value: string) => Promise<void> | void;
  value: string;
};

function NetworkSelect({ chains, disabled, onChange, value }: NetworkSelectProps) {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const optionRefs = useRef<Array<HTMLLIElement | null>>([]);
  const typeaheadRef = useRef("");
  const typeaheadTimerRef = useRef<number | null>(null);
  const listId = useId();
  const labelId = useId();
  const valueId = useId();
  const helperId = useId();
  const selectedIndex = Math.max(
    0,
    chains.findIndex((chain) => String(chain.chain) === value),
  );
  const selectedChain = chains[selectedIndex] ?? null;

  useEffect(() => {
    function handleOutsidePointer(event: PointerEvent) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }

    document.addEventListener("pointerdown", handleOutsidePointer);
    return () => {
      document.removeEventListener("pointerdown", handleOutsidePointer);
      if (typeaheadTimerRef.current !== null) {
        window.clearTimeout(typeaheadTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (open) {
      optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
    }
  }, [activeIndex, open]);

  function openList(index = selectedIndex) {
    if (disabled || chains.length === 0) return;
    setActiveIndex(index);
    setOpen(true);
  }

  function closeList(restoreFocus = false) {
    setOpen(false);
    setActiveIndex(selectedIndex);
    if (restoreFocus) triggerRef.current?.focus();
  }

  function commit(index: number) {
    const nextChain = chains[index];
    if (!nextChain) return;
    setOpen(false);
    setActiveIndex(index);
    if (String(nextChain.chain) !== value) {
      void onChange(String(nextChain.chain));
    }
    triggerRef.current?.focus();
  }

  function moveActive(offset: number) {
    setActiveIndex((current) => {
      if (chains.length === 0) return 0;
      return (current + offset + chains.length) % chains.length;
    });
  }

  function runTypeahead(key: string) {
    if (typeaheadTimerRef.current !== null) {
      window.clearTimeout(typeaheadTimerRef.current);
    }
    typeaheadRef.current += key.toLowerCase();
    typeaheadTimerRef.current = window.setTimeout(() => {
      typeaheadRef.current = "";
    }, 650);

    const query = typeaheadRef.current;
    const start = open ? activeIndex + 1 : selectedIndex + 1;
    for (let offset = 0; offset < chains.length; offset += 1) {
      const index = (start + offset) % chains.length;
      if (chainLabel(chains[index]).toLowerCase().startsWith(query)) {
        if (!open) openList(index);
        else setActiveIndex(index);
        return;
      }
    }
  }

  function handleTriggerKeyDown(event: ReactKeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (!open) openList(selectedIndex);
      else moveActive(1);
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) openList(selectedIndex);
      else moveActive(-1);
      return;
    }
    if (event.key === "Home" && open) {
      event.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (event.key === "End" && open) {
      event.preventDefault();
      setActiveIndex(chains.length - 1);
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      if (open) commit(activeIndex);
      else openList(selectedIndex);
      return;
    }
    if (event.key === "Escape" && open) {
      event.preventDefault();
      closeList(true);
      return;
    }
    if (event.key === "Tab" && open) {
      setOpen(false);
      return;
    }
    if (
      event.key.length === 1 &&
      !event.altKey &&
      !event.ctrlKey &&
      !event.metaKey
    ) {
      event.preventDefault();
      runTypeahead(event.key);
    }
  }

  return (
    <div className="network-selector" ref={rootRef}>
      <span className="field-label" id={labelId}>
        Source network
      </span>
      <button
        aria-activedescendant={
          open ? `${listId}-option-${activeIndex}` : undefined
        }
        aria-autocomplete="none"
        aria-controls={listId}
        aria-describedby={helperId}
        aria-expanded={open}
        aria-labelledby={`${labelId} ${valueId}`}
        className="network-trigger"
        disabled={disabled || chains.length === 0}
        onClick={() => (open ? closeList() : openList())}
        onKeyDown={handleTriggerKeyDown}
        ref={triggerRef}
        role="combobox"
        type="button"
      >
        <span className="mini-glyph">{chainGlyph(selectedChain)}</span>
        <span className="network-trigger-copy" id={valueId}>
          <strong>{chainLabel(selectedChain)}</strong>
          <small>
            {selectedChain?.type === "solana" ? "SOLANA" : "EVM"} · TESTNET
          </small>
        </span>
        <ChevronDown
          aria-hidden="true"
          className={open ? "network-chevron-open" : ""}
          size={18}
        />
      </button>

      {open ? (
        <div className="network-menu">
          <div className="network-menu-heading">
            <strong>Select a source network</strong>
            <span>{chains.length} available</span>
          </div>
          <ul aria-labelledby={labelId} className="network-list" id={listId} role="listbox">
            {chains.map((chain, index) => {
              const selected = String(chain.chain) === value;
              const active = index === activeIndex;
              return (
                <li
                  aria-selected={selected}
                  className="network-option"
                  data-active={active || undefined}
                  id={`${listId}-option-${index}`}
                  key={String(chain.chain)}
                  onMouseMove={() => setActiveIndex(index)}
                  onPointerDown={(event) => {
                    event.preventDefault();
                    commit(index);
                  }}
                  ref={(node) => {
                    optionRefs.current[index] = node;
                  }}
                  role="option"
                  tabIndex={-1}
                >
                  <span className="network-option-glyph">{chainGlyph(chain)}</span>
                  <span className="network-option-copy">
                    <strong>{chainLabel(chain)}</strong>
                    <small>{chain.type === "solana" ? "Solana wallet" : "EVM wallet"}</small>
                  </span>
                  <span className="network-option-meta">
                    TESTNET
                    {selected ? <Check aria-hidden="true" size={15} /> : null}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="network-menu-footer">
            Arrow keys to browse · Enter to select · Esc to close
          </div>
        </div>
      ) : null}

      <small className="network-selector-helper" id={helperId}>
        Limited to the 23 testnets in the current{" "}
        <a href={ARC_SUPPORTED_NETWORKS_URL} rel="noreferrer" target="_blank">
          Arc App Kit Bridge matrix
        </a>
        .
      </small>
    </div>
  );
}

export function Checkout() {
  const kitRef = useRef<AppKit | null>(null);
  const arcDestinationRef = useRef<ChainDefinition | null>(null);
  const adapterRef = useRef<BrowserAdapter | null>(null);
  const evmProviderRef = useRef<EvmProvider | null>(null);
  const solanaProviderRef = useRef<InjectedSolanaProvider | null>(null);
  const historyRef = useRef<TransferHistoryRecord[]>([]);
  const activeHistoryIdRef = useRef<string | null>(null);

  const [chains, setChains] = useState<ChainDefinition[]>([]);
  const [chainStateError, setChainStateError] = useState<string | null>(null);
  const [selectedChainId, setSelectedChainId] = useState<string>("");
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [balance, setBalance] = useState<BalanceState>(EMPTY_BALANCE);
  const [isConnecting, setIsConnecting] = useState(false);
  const [hasAdapter, setHasAdapter] = useState(false);
  const [amount, setAmount] = useState("");
  const [recipient, setRecipient] = useState("");
  const [estimate, setEstimate] = useState<EstimateResult | null>(null);
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState<ProgressState>(EMPTY_PROGRESS);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastResult, setLastResult] = useState<BridgeResult | null>(null);
  const [history, setHistory] = useState<TransferHistoryRecord[]>([]);
  const [copied, setCopied] = useState(false);

  const selectedChain = useMemo(
    () =>
      chains.find((chain) => String(chain.chain) === selectedChainId) ?? null,
    [chains, selectedChainId],
  );
  const recovery = useMemo(
    () => classifyBridgeRecovery(lastResult),
    [lastResult],
  );
  const requiresAllowanceRepair =
    recovery.recommendation === "repair_allowance_and_resume";
  const requiresPendingReview = lastResult?.state === "pending";
  const requiresManualReview = recovery.recommendation === "manual_review";
  const requiresManualBurnReview =
    requiresManualReview && recovery.hasBurnEvidence;
  const formLocked =
    phase === "bridging" || (phase === "error" && Boolean(lastResult));
  const hasBlockingPendingHistory = history.some(
    (record) =>
      record.status === "pending" &&
      record.result.destination.chain.chain === "Arc_Testnet" &&
      chains.some(
        (chain) => chain.chain === record.result.source.chain.chain,
      ),
  );

  const inputAmountError = getAmountError(amount);
  const inputRecipientError = getRecipientError(recipient);
  const recipientUsesConnectedWallet = Boolean(
    wallet?.kind === "evm" &&
      recipient &&
      wallet.address.toLowerCase() === recipient.toLowerCase(),
  );
  const usdcEnough = useMemo(() => {
    if (!amount || !balance.usdcRaw || inputAmountError) return null;
    try {
      return BigInt(balance.usdcRaw) >= parseUnits(amount, 6);
    } catch {
      return false;
    }
  }, [amount, balance.usdcRaw, inputAmountError]);

  const totalGasRaw = sourceGasRaw(estimate, selectedChain);
  const gasEnough = useMemo(() => {
    if (totalGasRaw === null || balance.gasRaw === null) return null;
    return BigInt(balance.gasRaw) >= totalGasRaw;
  }, [balance.gasRaw, totalGasRaw]);

  const protocolFee = formatUnits(sumFeeType(estimate, "provider"), 6);
  const forwarderFee = formatUnits(sumFeeType(estimate, "forwarder"), 6);
  const kitFee = formatUnits(sumFeeType(estimate, "kit"), 6);
  const netAmount = getNetAmount(amount, estimate);
  const gasDisplay =
    totalGasRaw !== null && selectedChain
      ? formatUnits(totalGasRaw, selectedChain.nativeCurrency.decimals)
      : null;
  const completeEstimate = estimateIsComplete(estimate);

  const canEstimate = Boolean(
    selectedChain &&
      wallet &&
      hasAdapter &&
      amount &&
      recipient &&
      !inputAmountError &&
      !inputRecipientError &&
      !balance.loading &&
      !balance.error &&
      usdcEnough &&
      balance.gasRaw &&
      BigInt(balance.gasRaw) > 0n,
  );

  const canBridge = Boolean(
    estimate &&
      completeEstimate &&
      usdcEnough &&
      totalGasRaw !== null &&
      gasEnough === true &&
      !hasBlockingPendingHistory &&
      phase !== "bridging" &&
      phase !== "estimating",
  );

  function getKit() {
    if (!kitRef.current) {
      kitRef.current = new AppKit();
    }
    return kitRef.current;
  }

  function replaceHistory(nextHistory: TransferHistoryRecord[]) {
    historyRef.current = nextHistory;
    setHistory(nextHistory);
    if (typeof window !== "undefined") {
      return saveTransferHistory(localStorage, nextHistory);
    }
    return true;
  }

  function persistHistoryResult(result: BridgeResult, id?: string) {
    const nextHistory = upsertTransferHistory(historyRef.current, result, {
      id,
    });
    const saved = replaceHistory(nextHistory);
    return {
      record: nextHistory.find((record) =>
        id ? record.id === id : record.result === result,
      ),
      saved,
    };
  }

  function createPendingHistoryResult(): BridgeResult {
    if (!selectedChain || !wallet || !arcDestinationRef.current) {
      throw new Error("The source wallet is not connected.");
    }
    return {
      amount,
      config: undefined,
      destination: {
        address: recipient,
        chain: arcDestinationRef.current,
        recipientAddress: recipient,
        useForwarder: true,
      },
      provider: BRIDGE_PROVIDER,
      source: {
        address: wallet.address,
        chain: selectedChain,
      },
      state: "pending",
      steps: [],
      token: "USDC",
    };
  }

  function resetQuote(clearRecovery = true) {
    setEstimate(null);
    setLastResult(null);
    setErrorMessage(null);
    setProgress(EMPTY_PROGRESS);
    setPhase("idle");
    if (clearRecovery && typeof window !== "undefined") {
      activeHistoryIdRef.current = null;
      localStorage.removeItem(RECOVERY_STORAGE_KEY);
    }
  }

  useEffect(() => {
    let availableSourceChains: ChainDefinition[] = [];
    try {
      const kit = getKit();
      const bridgeChains = applyRpcOverrides(kit.getSupportedChains("bridge"));
      const arcDestination = bridgeChains.find(
        (chain) => chain.chain === "Arc_Testnet",
      );

      if (!arcDestination?.cctp?.forwarderSupported?.destination) {
        throw new Error(
          "Forwarding Service support could not be verified for Arc Testnet.",
        );
      }
      arcDestinationRef.current = arcDestination;

      const sourceChains = bridgeChains
        .filter(
          (chain) =>
            chain.isTestnet &&
            chain.chain !== "Arc_Testnet" &&
            chain.usdcAddress &&
            isSupportedBrowserChain(chain) &&
            isArcSupportedSourceNetwork(String(chain.chain)),
        )
        .sort((a, b) => {
          const priority = (chain: ChainDefinition) => {
            if (chain.chain === "Base_Sepolia") return 0;
            if (chain.chain === "Solana_Devnet") return 1;
            return 2;
          };
          return priority(a) - priority(b) || chainLabel(a).localeCompare(chainLabel(b));
        });

      if (sourceChains.length === 0) {
        throw new Error("No Arc-supported source testnet is available.");
      }

      availableSourceChains = sourceChains;
      setChains(sourceChains);
      setSelectedChainId(String(sourceChains[0].chain));
    } catch (error) {
      setChainStateError(getUserFacingErrorMessage(error));
    }

    let savedHistory = loadTransferHistory(localStorage);
    try {
      const legacySaved = localStorage.getItem(RECOVERY_STORAGE_KEY);
      if (legacySaved) {
        const parsedLegacy: unknown = JSON.parse(legacySaved);
        if (isStoredBridgeResult(parsedLegacy)) {
          savedHistory = upsertTransferHistory(savedHistory, parsedLegacy);
        }
      }
    } catch {
      // Invalid legacy state is intentionally discarded below.
    }
    localStorage.removeItem(RECOVERY_STORAGE_KEY);
    const runtimeHistory = savedHistory.map((record) => {
      const restored = rehydrateStoredBridgeResult(
        record.result,
        availableSourceChains,
        arcDestinationRef.current,
      );
      return restored ? { ...record, result: restored } : record;
    });
    replaceHistory(runtimeHistory);

    const savedRecord = runtimeHistory.find(
      (record) =>
        record.status !== "completed" &&
        Boolean(
          rehydrateStoredBridgeResult(
            record.result,
            availableSourceChains,
            arcDestinationRef.current,
          ),
        ),
    );
    if (!savedRecord) return;

    const parsed = rehydrateStoredBridgeResult(
      savedRecord.result,
      availableSourceChains,
      arcDestinationRef.current,
    );
    if (!parsed) return;

    activeHistoryIdRef.current = savedRecord.id;
    setSelectedChainId(String(parsed.source.chain.chain));
    setAmount(parsed.amount);
    setRecipient(
      parsed.destination.recipientAddress ?? parsed.destination.address,
    );
    setLastResult(parsed);
    setProgress(progressFromResult(parsed));
    setErrorMessage(
      savedRecord.status === "pending"
        ? "An unfinished transfer may still be in flight. Check its source explorer evidence before taking any further action; a new burn is blocked."
        : historyStatus(savedRecord).resumable
        ? "A resumable transfer was restored from local history. Connect the same source wallet to continue."
        : "An unfinished transfer needs review. Its saved evidence is shown below and a duplicate burn remains blocked.",
    );
    setPhase("error");
  }, []);

  async function refreshBalances(chain = selectedChain, address = wallet?.address) {
    if (!chain || !address) return;
    setBalance((current) => ({ ...current, error: null, loading: true }));

    try {
      if (!chain.usdcAddress) {
        throw new Error("No USDC contract is configured for this network.");
      }

      if (chain.type === "evm") {
        const client = createPublicClient({
          transport: createEvmRpcTransport(chain),
        });
        const [gasRaw, usdcRaw] = await Promise.all([
          client.getBalance({ address: address as Address }),
          client.readContract({
            abi: erc20Abi,
            address: chain.usdcAddress as Address,
            args: [address as Address],
            functionName: "balanceOf",
          }),
        ]);
        setBalance({
          error: null,
          gas: formatUnits(gasRaw, chain.nativeCurrency.decimals),
          gasRaw: gasRaw.toString(),
          loading: false,
          usdc: formatUnits(usdcRaw, 6),
          usdcRaw: usdcRaw.toString(),
        });
        return;
      }

      if (chain.type === "solana") {
        const connection = new Connection(chain.rpcEndpoints[0], "confirmed");
        const owner = new PublicKey(address);
        const mint = new PublicKey(chain.usdcAddress);
        const [lamports, tokenAccounts] = await Promise.all([
          connection.getBalance(owner),
          connection.getParsedTokenAccountsByOwner(owner, { mint }),
        ]);
        const usdcRaw = tokenAccounts.value.reduce((total, account) => {
          const tokenAmount = account.account.data.parsed.info.tokenAmount.amount as string;
          return total + BigInt(tokenAmount);
        }, 0n);
        setBalance({
          error: null,
          gas: formatUnits(BigInt(lamports), chain.nativeCurrency.decimals),
          gasRaw: lamports.toString(),
          loading: false,
          usdc: formatUnits(usdcRaw, 6),
          usdcRaw: usdcRaw.toString(),
        });
        return;
      }

      throw new Error("This source network is not supported by a browser wallet.");
    } catch (error) {
      setBalance({
        ...EMPTY_BALANCE,
        error: getUserFacingErrorMessage(error),
        loading: false,
      });
    }
  }

  async function connectWallet() {
    if (!selectedChain) return;
    setIsConnecting(true);
    setErrorMessage(null);

    try {
      if (selectedChain.type === "evm") {
        const providers = await discoverEvmProviders();
        if (providers.length === 0) {
          throw new Error(
            "No EVM wallet was found. Install MetaMask, Rabby, or another compatible wallet.",
          );
        }
        const preferred =
          providers.find((item) => item.info.rdns === "io.metamask") ??
          providers.find((item) => item.info.rdns.includes("rabby")) ??
          providers[0];
        const accounts = await requestEvm<string[]>(
          preferred.provider,
          "eth_requestAccounts",
        );
        if (!accounts[0]) throw new Error("No account is available in this wallet.");

        await switchEvmChain(preferred.provider, selectedChain);
        const adapter = await createViemAdapterFromProvider({
          getPublicClient: ({ chain }) =>
            createPublicClient({
              chain,
              transport: createEvmRpcTransport(selectedChain),
            }),
          provider: preferred.provider,
        });
        evmProviderRef.current = preferred.provider;
        solanaProviderRef.current = null;
        adapterRef.current = adapter;
        setHasAdapter(true);
        const nextWallet: WalletState = {
          address: accounts[0],
          kind: "evm",
          name: preferred.info.name,
        };
        setWallet(nextWallet);
        setRecipient((current) => current || nextWallet.address);
        if (!lastResult) resetQuote();
        await refreshBalances(selectedChain, nextWallet.address);
        if (lastResult && !walletMatchesBridgeResult(nextWallet, lastResult)) {
          setErrorMessage(
            `This recovery belongs to ${shortAddress(lastResult.source.address)}. Reconnect that source wallet to continue.`,
          );
        }
      } else if (selectedChain.type === "solana") {
        const provider = window.solana;
        if (!provider) {
          throw new Error(
            "No Solana wallet was found. Install Phantom or another compatible wallet.",
          );
        }
        const connectionResult = await provider.connect();
        const publicKey = connectionResult?.publicKey ?? provider.publicKey;
        if (!publicKey) {
          throw new Error("The Solana wallet connection could not be completed.");
        }
        const circleProvider = {
          address: publicKey.toString(),
          connect: async () => {
            const connected = await provider.connect();
            const address = connected.publicKey ?? provider.publicKey;
            if (!address) throw new Error("No Solana account is available.");
            return { address: address.toString() };
          },
          disconnect: () => provider.disconnect(),
          isConnected: true,
          signTransaction: (transaction: unknown) =>
            provider.signTransaction(transaction),
          ...(provider.signAllTransactions
            ? {
                signAllTransactions: (transactions: unknown[]) =>
                  provider.signAllTransactions?.(transactions) ??
                  Promise.reject(new Error("Batch signing is not supported.")),
              }
            : {}),
          ...(provider.signMessage
            ? {
                signMessage: (message: Uint8Array) =>
                  provider.signMessage?.(message) ??
                  Promise.reject(new Error("Message signing is not supported.")),
              }
            : {}),
        } as SolanaProvider;
        const adapter = await createSolanaKitAdapterFromProvider({
          getRpc: () =>
            createSolanaRpc(devnet(selectedChain.rpcEndpoints[0])),
          provider: circleProvider,
        });
        solanaProviderRef.current = provider;
        evmProviderRef.current = null;
        adapterRef.current = adapter;
        setHasAdapter(true);
        const nextWallet: WalletState = {
          address: publicKey.toString(),
          kind: "solana",
          name: provider.isPhantom ? "Phantom" : "Solana Wallet",
        };
        setWallet(nextWallet);
        if (!lastResult) resetQuote();
        await refreshBalances(selectedChain, nextWallet.address);
        if (lastResult && !walletMatchesBridgeResult(nextWallet, lastResult)) {
          setErrorMessage(
            `This recovery belongs to ${shortAddress(lastResult.source.address)}. Reconnect that source wallet to continue.`,
          );
        }
      } else {
        throw new Error("No compatible browser adapter is available for this network.");
      }
    } catch (error) {
      setErrorMessage(getUserFacingErrorMessage(error));
    } finally {
      setIsConnecting(false);
    }
  }

  async function disconnectWallet() {
    try {
      await solanaProviderRef.current?.disconnect?.();
    } catch {
      // Extension disconnect support is optional.
    }
    adapterRef.current = null;
    setHasAdapter(false);
    evmProviderRef.current = null;
    solanaProviderRef.current = null;
    setWallet(null);
    setBalance(EMPTY_BALANCE);
    if (lastResult) {
      setPhase("error");
      setErrorMessage(
        "Reconnect the same source wallet to continue recovery.",
      );
    } else {
      resetQuote();
    }
  }

  async function changeSource(nextId: string) {
    if (lastResult && phase === "error") {
      setErrorMessage(
        "Finish or safely resolve the saved transfer before changing the source network.",
      );
      return;
    }
    const nextChain = chains.find((chain) => String(chain.chain) === nextId);
    if (!nextChain) return;
    setSelectedChainId(nextId);
    resetQuote();

    if (!wallet) return;
    const nextKind = nextChain.type === "solana" ? "solana" : "evm";
    if (wallet.kind !== nextKind) {
      await disconnectWallet();
      setSelectedChainId(nextId);
      return;
    }

    if (nextChain.type === "evm" && evmProviderRef.current) {
      try {
        await switchEvmChain(evmProviderRef.current, nextChain);
        await refreshBalances(nextChain, wallet.address);
      } catch (error) {
        setBalance({
          ...EMPTY_BALANCE,
          error: getUserFacingErrorMessage(error),
          loading: false,
        });
      }
      return;
    }
    await refreshBalances(nextChain, wallet.address);
  }

  function buildBridgeParams(traceId?: string): BridgeParams {
    if (!selectedChain || !adapterRef.current || !arcDestinationRef.current) {
      throw new Error("The source wallet is not connected.");
    }
    return {
      amount,
      from: {
        adapter: adapterRef.current,
        chain: selectedChain,
      },
      to: {
        chain: arcDestinationRef.current,
        recipientAddress: recipient,
        useForwarder: true,
      },
      token: "USDC",
      ...(traceId ? { invocationMeta: { traceId } } : {}),
    } as BridgeParams;
  }

  async function readBridgeAllowance(
    adapter: ViemBrowserAdapter,
    chain: ChainDefinition,
    owner: string,
    delegate: string,
  ) {
    const request = await adapter.prepareAction(
      "usdc.allowance",
      { delegate, walletAddress: owner },
      { chain },
    );
    return BigInt(await request.execute());
  }

  async function waitForBridgeAllowance(
    adapter: ViemBrowserAdapter,
    chain: ChainDefinition,
    owner: string,
    delegate: string,
    required: bigint,
  ) {
    for (const delayMs of ALLOWANCE_READ_DELAYS_MS) {
      if (delayMs > 0) {
        await new Promise<void>((resolve) => window.setTimeout(resolve, delayMs));
      }
      const current = await readBridgeAllowance(adapter, chain, owner, delegate);
      if (current >= required) return current;
    }
    return null;
  }

  async function estimateBridge() {
    if (!canEstimate) return;
    setPhase("estimating");
    setErrorMessage(null);
    setProgress(EMPTY_PROGRESS);
    try {
      const nextEstimate = await getKit().estimateBridge(buildBridgeParams());
      setEstimate(nextEstimate);
      setPhase("ready");
      if (!estimateIsComplete(nextEstimate)) {
        setErrorMessage(
          "Some fee items could not be verified. Refresh the quote before starting the transfer.",
        );
      }
    } catch (error) {
      setEstimate(null);
      setPhase("idle");
      setErrorMessage(getUserFacingErrorMessage(error));
    }
  }

  function onBridgeEvent(key: ProgressKey, step: BridgeStep) {
    const index = PROGRESS_ITEMS.findIndex((item) => item.key === key);
    setProgress((current) => {
      const next = { ...current };
      for (let cursor = 0; cursor < index; cursor += 1) {
        next[PROGRESS_ITEMS[cursor].key] = "success";
      }
      next[key] =
        step.state === "error"
          ? "error"
          : step.state === "noop"
            ? "skipped"
            : step.state === "pending"
              ? "active"
              : "success";
      if (step.state === "success" && index + 1 < PROGRESS_ITEMS.length) {
        next[PROGRESS_ITEMS[index + 1].key] = "active";
      }
      return next;
    });

    const activeId = activeHistoryIdRef.current;
    const activeRecord = historyRef.current.find(
      (record) => record.id === activeId,
    );
    if (!activeId || !activeRecord) return;

    const checkpoint = persistHistoryResult(
      {
        ...activeRecord.result,
        state: step.state === "error" ? "error" : "pending",
        steps: appendBridgeStep(activeRecord.result.steps, step),
      },
      activeId,
    );
    if (!checkpoint.saved) {
      setErrorMessage(
        "Recovery history could not be updated. Keep this tab open until the transfer reaches a final state.",
      );
    }
  }

  async function runBridge(mode: "new" | "retry" = "new") {
    if (!adapterRef.current || !selectedChain) return;
    if (mode === "new" && !canBridge) return;
    if (mode === "retry" && lastResult?.state !== "error") return;

    const kit = getKit();
    const traceId = mode === "new" ? createBridgeTraceId() : undefined;
    const previousHistory = historyRef.current;
    const previousActiveHistoryId = activeHistoryIdRef.current;
    let initialCheckpointSaved = false;
    if (mode === "new") {
      const checkpoint = persistHistoryResult(
        createPendingHistoryResult(),
        traceId,
      );
      initialCheckpointSaved = checkpoint.saved;
      activeHistoryIdRef.current = checkpoint.record?.id ?? null;
    } else if (lastResult) {
      const checkpoint = persistHistoryResult(
        { ...lastResult, state: "pending" },
        activeHistoryIdRef.current ?? undefined,
      );
      initialCheckpointSaved = checkpoint.saved;
      activeHistoryIdRef.current = checkpoint.record?.id ?? null;
    }

    if (!initialCheckpointSaved || !activeHistoryIdRef.current) {
      historyRef.current = previousHistory;
      setHistory(previousHistory);
      activeHistoryIdRef.current = previousActiveHistoryId;
      setPhase(mode === "retry" ? "error" : estimate ? "ready" : "idle");
      setErrorMessage(
        "The transfer was not started because a recovery checkpoint could not be saved in this browser. Enable site storage or free space, then try again.",
      );
      return;
    }

    const onApprove = (payload: { values: BridgeStep }) =>
      onBridgeEvent("approve", payload.values);
    const onBurn = (payload: { values: BridgeStep }) =>
      onBridgeEvent("burn", payload.values);
    const onAttestation = (payload: { values: BridgeStep }) =>
      onBridgeEvent("attestation", payload.values);
    const onReAttestation = (payload: { values: BridgeStep }) =>
      onBridgeEvent("attestation", payload.values);
    const onMint = (payload: { values: BridgeStep }) =>
      onBridgeEvent("mint", payload.values);
    kit.on("bridge.approve", onApprove);
    kit.on("bridge.burn", onBurn);
    kit.on("bridge.fetchAttestation", onAttestation);
    kit.on("bridge.reAttest", onReAttestation);
    kit.on("bridge.mint", onMint);

    setPhase("bridging");
    setErrorMessage(null);
    if (mode === "new") {
      setLastResult(null);
      localStorage.removeItem(RECOVERY_STORAGE_KEY);
    }
    setProgress((current) => ({
      ...EMPTY_PROGRESS,
      ...(mode === "retry" ? current : {}),
      approve:
        mode === "retry" && current.approve === "success"
          ? "success"
          : "active",
    }));

    try {
      const result =
        mode === "retry" && lastResult
          ? await kit.retryBridge(lastResult, {
              from: adapterRef.current,
            })
          : await kit.bridge(buildBridgeParams(traceId));
      const activeId = activeHistoryIdRef.current ?? undefined;
      const finalCheckpoint = persistHistoryResult(result, activeId);
      activeHistoryIdRef.current =
        finalCheckpoint.record?.id ?? activeId ?? null;
      setLastResult(result);
      setProgress(progressFromResult(result));

      if (result.state === "success") {
        setPhase("success");
        setErrorMessage(
          finalCheckpoint.saved
            ? null
            : "The transfer completed, but its final history update could not be saved. Keep this tab open while you copy the explorer details.",
        );
        localStorage.removeItem(RECOVERY_STORAGE_KEY);
        await refreshBalances();
      } else {
        const classification = classifyBridgeRecovery(result);
        const failedStep = classification.activeFailedStep;
        const failedError = failedStep?.errorMessage ?? failedStep?.error;
        setPhase("error");
        const recoveryMessage =
          classification.recommendation === "manual_review" &&
            classification.hasBurnEvidence
            ? "A source burn may already have been submitted. Verify it in the source explorer before taking further action; this checkout will not submit another burn automatically."
            : failedError
            ? getUserFacingErrorMessage(failedError)
            : "The transfer could not be completed. Finished steps were preserved so you can try again.";
        setErrorMessage(
          finalCheckpoint.saved
            ? recoveryMessage
            : `${recoveryMessage} The latest recovery update could not be saved, so keep this tab open.`,
        );
      }
    } catch (error) {
      setPhase("error");
      const activeId = activeHistoryIdRef.current;
      const activeRecord = historyRef.current.find(
        (record) => record.id === activeId,
      );
      if (activeId && activeRecord) {
        const failedResult = {
          ...activeRecord.result,
          state: "error" as const,
          steps: appendBridgeStep(activeRecord.result.steps, {
            errorMessage: getUserFacingErrorMessage(error),
            name: "burn",
            state: "error",
          }),
        };
        const failedCheckpoint = persistHistoryResult(failedResult, activeId);
        setLastResult(failedResult);
        setProgress(progressFromResult(failedResult));
        setErrorMessage(
          failedCheckpoint.saved
            ? "The wallet or RPC stopped responding before submission status was confirmed. Review the source account before retrying; another burn is blocked."
            : "Submission status and recovery storage are both uncertain. Keep this tab open and review the source account; another burn is blocked.",
        );
      } else {
        setErrorMessage(getUserFacingErrorMessage(error));
      }
    } finally {
      kit.off("bridge.approve", onApprove);
      kit.off("bridge.burn", onBurn);
      kit.off("bridge.fetchAttestation", onAttestation);
      kit.off("bridge.reAttest", onReAttestation);
      kit.off("bridge.mint", onMint);
    }
  }

  async function repairAllowanceAndResume(result: BridgeResult) {
    const classification = classifyBridgeRecovery(result);
    if (classification.recommendation !== "repair_allowance_and_resume") {
      return;
    }
    if (
      !selectedChain ||
      selectedChain.type !== "evm" ||
      !wallet ||
      wallet.kind !== "evm" ||
      !evmProviderRef.current ||
      !adapterRef.current
    ) {
      setErrorMessage(
        "Reconnect the same EVM source wallet to repair the approval and continue.",
      );
      return;
    }

    const delegate = getBridgeSpender(selectedChain);
    if (!delegate) {
      setErrorMessage(
        "The CCTP approval contract could not be resolved for this source network.",
      );
      return;
    }

    const adapter = adapterRef.current as ViemBrowserAdapter;
    const required = getRequiredBridgeAllowance(result);
    setPhase("bridging");
    setErrorMessage(null);
    setProgress((current) => ({ ...current, approve: "active" }));

    try {
      const current = await readBridgeAllowance(
        adapter,
        selectedChain,
        result.source.address,
        delegate,
      );

      if (current < required) {
        const approval = await adapter.prepareAction(
          "usdc.increaseAllowance",
          {
            amount: required - current,
            chain: selectedChain,
            delegate,
          },
          { chain: selectedChain },
        );
        const txHash = await approval.execute();
        const receipt = await adapter.waitForTransaction(
          txHash as `0x${string}`,
          { confirmations: 1, timeout: 60_000 },
          selectedChain,
        );
        if (receipt.status !== "success") {
          throw new Error("The USDC approval transaction reverted.");
        }
      }

      const visibleAllowance = await waitForBridgeAllowance(
        adapter,
        selectedChain,
        result.source.address,
        delegate,
        required,
      );
      if (visibleAllowance === null) {
        throw new Error(
          "The approval is confirmed but not visible yet. Wait a few seconds and resume the saved transfer.",
        );
      }

      setProgress((currentProgress) => ({
        ...currentProgress,
        approve: "success",
        burn: "active",
      }));
      await runBridge("retry");
    } catch (error) {
      setPhase("error");
      setErrorMessage(getUserFacingErrorMessage(error));
      persistHistoryResult(result, activeHistoryIdRef.current ?? undefined);
    }
  }

  async function retryBridge() {
    if (!lastResult) {
      setPhase(estimate ? "ready" : "idle");
      setErrorMessage(null);
      return;
    }
    if (lastResult.state !== "error") {
      setErrorMessage(
        "This transfer does not contain a complete failed App Kit result. Check its recorded source status; automatic resubmission remains blocked.",
      );
      return;
    }
    if (!wallet || !walletMatchesBridgeResult(wallet, lastResult)) {
      setErrorMessage(
        `Reconnect source wallet ${shortAddress(lastResult.source.address)} to continue this saved transfer.`,
      );
      return;
    }
    const classification = classifyBridgeRecovery(lastResult);
    if (classification.recommendation === "repair_allowance_and_resume") {
      await repairAllowanceAndResume(lastResult);
      return;
    }
    if (classification.recommendation === "manual_review") {
      if (classification.hasBurnEvidence) {
        setErrorMessage(
          "A source burn may already have been submitted. Review its source explorer status; automatic resubmission is blocked to prevent a duplicate burn.",
        );
        return;
      }
      activeHistoryIdRef.current = null;
      resetQuote(false);
      return;
    }
    await runBridge("retry");
  }

  function loadHistoryRecord(record: TransferHistoryRecord) {
    if (record.status === "completed") return;
    const restoredResult = rehydrateStoredBridgeResult(
      record.result,
      chains,
      arcDestinationRef.current,
    );
    if (!restoredResult) {
      setErrorMessage(
        "This saved route is no longer available in the current Arc support matrix.",
      );
      return;
    }

    activeHistoryIdRef.current = record.id;
    persistHistoryResult(restoredResult, record.id);
    setSelectedChainId(String(restoredResult.source.chain.chain));
    setAmount(restoredResult.amount);
    setRecipient(
      restoredResult.destination.recipientAddress ??
        restoredResult.destination.address,
    );
    setEstimate(null);
    setLastResult(restoredResult);
    setProgress(progressFromResult(restoredResult));
    setPhase("error");
    setErrorMessage(
      record.status === "pending"
        ? "This transfer may still be in flight. Review its source explorer evidence before taking further action; automatic resubmission is blocked."
        : historyStatus(record).resumable
        ? "Saved transfer loaded. Connect the original source wallet, then resume from the preserved App Kit result."
        : "Saved transfer loaded for review. Automatic resubmission is disabled because its current state is not safe to retry.",
    );
    document
      .getElementById("checkout-flow")
      ?.scrollIntoView({ block: "start" });
  }

  function clearCompletedHistory() {
    replaceHistory(
      historyRef.current.filter((record) => record.status !== "completed"),
    );
  }

  async function copyRecipient() {
    if (!recipient) return;
    await navigator.clipboard.writeText(recipient);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  }

  const sourceExplorerLinks = lastResult?.steps.filter(
    (step) => step.explorerUrl && progressKeyForStep(step) !== "mint",
  );
  const destinationStep = lastResult?.steps.findLast(
    (step) => progressKeyForStep(step) === "mint",
  );

  return (
    <main className={`arc-shell phase-${phase}`}>
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <div className="data-lines" aria-hidden="true" />
      <div className="orbit orbit-one" aria-hidden="true" />
      <div className="orbit orbit-two" aria-hidden="true" />

      <header className="topbar">
        <a className="brand" href="#top" aria-label="ARC AnyChain home">
          <span className="brand-word">ARC</span>
          <span className="brand-divider" />
          <span className="brand-product">ANYCHAIN</span>
        </a>
        <div className="topbar-meta">
          <span className="live-dot" aria-hidden="true" />
          <span>ARC TESTNET</span>
          <span className="topbar-separator">/</span>
          <span>USDC ONLY</span>
        </div>
      </header>

      <section className="hero" id="top">
        <div className="eyebrow">
          <span>{"{"}</span> APP KIT BRIDGE <span>{"}"}</span>
        </div>
        <h1>
          Pay on Arc from <span>any supported testnet.</span>
        </h1>
        <p>
          Choose where your testnet USDC lives, connect that wallet, and send
          directly to any Arc Testnet recipient. No destination wallet connection
          is required.
        </p>
        <ul className="hero-facts" aria-label="Transfer details">
          <li>
            <ShieldCheck size={15} /> {ARC_SUPPORTED_SOURCE_NETWORKS.length} documented sources
          </li>
          <li>
            <CircleDot size={15} /> USDC only
          </li>
          <li>
            <Zap size={15} /> Fast CCTP
          </li>
        </ul>
        <a className="hero-doc-link" href="#how-it-works">
          How it works & contracts <ArrowRight size={15} />
        </a>
      </section>

      <section
        className="checkout-frame"
        aria-label="AnyChain payment flow"
        id="checkout-flow"
      >
        <div className="route-strip">
          <div className="route-endpoint route-source">
            <span className="route-label">FROM</span>
            <span className="network-glyph network-glyph-source">
              {chainGlyph(selectedChain)}
            </span>
            <div>
              <strong>{chainLabel(selectedChain)}</strong>
              <small>{selectedChain?.type === "solana" ? "SOLANA" : "EVM"}</small>
            </div>
          </div>

          <div className="route-arc" aria-hidden="true">
            <span className="route-pulse" />
            <ArrowRight size={16} strokeWidth={1.6} />
          </div>

          <div className="route-endpoint route-destination">
            <span className="route-label">TO</span>
            <span className="network-glyph network-glyph-arc">A</span>
            <div>
              <strong>ARC Testnet</strong>
              <small>FIXED DESTINATION</small>
            </div>
          </div>

          <div className="route-proof">
            <ShieldCheck size={16} />
            <span>
              {chains.length > 0 ? `${chains.length} supported sources` : "Verifying…"}
            </span>
          </div>
        </div>

        {chainStateError ? (
          <div className="fatal-notice" role="alert">
            <TriangleAlert size={20} />
            <div>
              <strong>Could not load supported networks</strong>
              <span>{chainStateError}</span>
            </div>
          </div>
        ) : null}

        <div className="checkout-grid">
          <section className="payment-panel">
            <div className="section-heading">
              <div>
                <span className="section-index">01</span>
                <div>
                  <p className="section-kicker">PAY FROM</p>
                  <h2>Choose a source</h2>
                  <p className="section-description">
                    Select the network that currently holds your USDC, then connect
                    its wallet.
                  </p>
                </div>
              </div>
              <span className="verified-chip">
                <Check size={12} /> APP KIT
              </span>
            </div>

            <div className="source-controls">
              <NetworkSelect
                chains={chains}
                disabled={formLocked}
                onChange={changeSource}
                value={selectedChainId}
              />

              <div className="wallet-control">
                <span className="field-label">Source wallet</span>
                {wallet ? (
                  <div className="connected-wallet">
                    <span className="wallet-icon">
                      <Wallet size={17} />
                    </span>
                    <div>
                      <strong>{shortAddress(wallet.address)}</strong>
                      <small>{wallet.name}</small>
                    </div>
                    <button
                      className="text-button"
                      onClick={() => void disconnectWallet()}
                      type="button"
                    >
                      Disconnect
                    </button>
                  </div>
                ) : (
                  <button
                    className="connect-button"
                    disabled={!selectedChain || isConnecting}
                    onClick={() => void connectWallet()}
                    type="button"
                  >
                    {isConnecting ? (
                      <LoaderCircle className="spin" size={17} />
                    ) : (
                      <Wallet size={17} />
                    )}
                    {selectedChain?.type === "solana"
                      ? "Connect Phantom"
                      : "Connect EVM wallet"}
                  </button>
                )}
              </div>
            </div>

            <div className="balance-bar" aria-live="polite">
              <div>
                <span>AVAILABLE USDC</span>
                <strong>
                  {balance.loading ? (
                    <LoaderCircle className="spin" size={15} />
                  ) : (
                    compactNumber(balance.usdc)
                  )}{" "}
                  <small>USDC</small>
                </strong>
              </div>
              <span className="balance-divider" />
              <div>
                <span>GAS BALANCE</span>
                <strong>
                  {balance.loading ? (
                    <LoaderCircle className="spin" size={15} />
                  ) : (
                    compactNumber(balance.gas, 6)
                  )}{" "}
                  <small>{selectedChain?.nativeCurrency.symbol ?? "—"}</small>
                </strong>
              </div>
              <button
                aria-label="Refresh balances"
                className="icon-button"
                disabled={!wallet || balance.loading}
                onClick={() => void refreshBalances()}
                type="button"
              >
                <RefreshCw className={balance.loading ? "spin" : ""} size={15} />
              </button>
            </div>
            {balance.error ? (
              <p className="inline-error">
                <TriangleAlert size={14} /> {balance.error}
              </p>
            ) : null}

            <div className="panel-rule" />

            <div className="section-heading payment-heading">
              <div>
                <span className="section-index">02</span>
                <div>
                  <p className="section-kicker">PAYMENT DETAILS</p>
                  <h2>Amount and recipient</h2>
                  <p className="section-description">
                    Enter the amount to move and the address that should receive it on
                    Arc.
                  </p>
                </div>
              </div>
              <span className="asset-chip">USDC · TESTNET</span>
            </div>

            <label className={`amount-field ${inputAmountError ? "field-invalid" : ""}`}>
              <span className="field-label">Amount to send</span>
              <span className="amount-input-row">
                <input
                  autoComplete="off"
                  disabled={formLocked}
                  inputMode="decimal"
                  onChange={(event) => {
                    setAmount(event.target.value.replace(",", "."));
                    resetQuote();
                  }}
                  placeholder="0.00"
                  value={amount}
                />
                <span className="usdc-token">
                  <span>$</span> USDC
                </span>
              </span>
              <span className="field-meta">
                <small>Up to 6 decimals</small>
                {balance.usdc ? (
                  <button
                    disabled={formLocked}
                    onClick={() => {
                      setAmount(balance.usdc ?? "");
                      resetQuote();
                    }}
                    type="button"
                  >
                    MAX
                  </button>
                ) : null}
              </span>
            </label>
            {inputAmountError ? (
              <p className="inline-error">{inputAmountError}</p>
            ) : usdcEnough === false ? (
              <p className="inline-error">Insufficient testnet USDC balance.</p>
            ) : null}

            <label
              className={`field recipient-field ${inputRecipientError ? "field-invalid" : ""}`}
            >
              <span className="field-label recipient-label">
                Arc recipient address
                {recipientUsesConnectedWallet ? (
                  <span className="recipient-self-badge">CONNECTED WALLET</span>
                ) : null}
              </span>
              <span className="address-input-row">
                <span className="recipient-prefix">ARC</span>
                <input
                  autoComplete="off"
                  disabled={formLocked}
                  onChange={(event) => {
                    setRecipient(event.target.value.trim());
                    resetQuote();
                  }}
                  placeholder="0x…"
                  spellCheck={false}
                  value={recipient}
                />
                {recipient && !inputRecipientError ? (
                  <Check className="valid-icon" size={17} />
                ) : null}
              </span>
              <small>
                {wallet?.kind === "solana"
                  ? "A Solana address cannot receive on Arc. Enter your Arc EVM address."
                  : recipientUsesConnectedWallet
                    ? "Your connected EVM account is the default recipient. You can replace it with any Arc EVM address."
                    : "Connect an EVM wallet to fill its address automatically, or enter any Arc EVM address."}
              </small>
            </label>
            {inputRecipientError ? (
              <p className="inline-error">{inputRecipientError}</p>
            ) : null}

            {errorMessage ? (
              <div className="error-banner" role="alert">
                <TriangleAlert size={17} />
                <span>{errorMessage}</span>
              </div>
            ) : null}

            <button
              className="estimate-button"
              disabled={!canEstimate || phase === "estimating" || formLocked}
              onClick={() => void estimateBridge()}
              type="button"
            >
              {phase === "estimating" ? (
                <>
                  <LoaderCircle className="spin" size={18} /> Calculating fees…
                </>
              ) : (
                <>
                  Review fees <ArrowRight size={18} />
                </>
              )}
            </button>

            <div className="safety-note">
              <LockKeyhole size={15} />
              <span>
                Signatures are approved only in your browser wallet. This app never
                stores your private key.
              </span>
            </div>
          </section>

          <aside className="receipt-panel" aria-live="polite">
            <div className="receipt-topline">
              <div>
                <p className="section-kicker">03 · REVIEW & SEND</p>
                <h2>Transfer summary</h2>
              </div>
              <span className={`receipt-status status-${phase}`}>
                <span />
                {phase === "success"
                  ? "COMPLETE"
                  : phase === "bridging"
                    ? "IN PROGRESS"
                    : phase === "error"
                      ? "ACTION NEEDED"
                      : estimate
                        ? "QUOTE READY"
                        : "NOT QUOTED"}
              </span>
            </div>

            <div className="receipt-amount">
              <span>ESTIMATED TO ARRIVE ON ARC</span>
              <strong>
                {netAmount ? compactNumber(netAmount, 6) : "—"}
                <small>USDC</small>
              </strong>
              <p>
                {estimate
                  ? "Estimated amount after CCTP and forwarding fees."
                  : "Review the fees to see the estimated delivered amount."}
              </p>
            </div>

            <div className="receipt-lines">
              <div>
                <span>Amount sent</span>
                <strong>{amount ? `${compactNumber(amount, 6)} USDC` : "—"}</strong>
              </div>
              <div>
                <span>
                  CCTP fee
                  <span className="info-dot" title="Fast Transfer protocol fee">
                    <Info size={11} />
                  </span>
                </span>
                <strong>{estimate ? `${compactNumber(protocolFee, 6)} USDC` : "—"}</strong>
              </div>
              <div>
                <span>Forwarder fee</span>
                <strong>{estimate ? `${compactNumber(forwarderFee, 6)} USDC` : "—"}</strong>
              </div>
              {Number(kitFee) > 0 ? (
                <div>
                  <span>App fee</span>
                  <strong>{compactNumber(kitFee, 6)} USDC</strong>
                </div>
              ) : null}
              <div>
                <span>Estimated network fee</span>
                <strong>
                  {estimate && gasDisplay
                    ? `${compactNumber(gasDisplay, 7)} ${selectedChain?.nativeCurrency.symbol}`
                    : "—"}
                </strong>
              </div>
            </div>

            {estimate && !completeEstimate ? (
              <div className="receipt-warning">
                <TriangleAlert size={15} /> The fee quote is incomplete. Refresh it to
                continue.
              </div>
            ) : gasEnough === false ? (
              <div className="receipt-warning">
                <TriangleAlert size={15} /> Insufficient source gas balance.
              </div>
            ) : null}

            <div className="progress-block">
              <div className="progress-header">
                <span>TRANSFER PROGRESS</span>
                <span>4 STEPS</span>
              </div>
              <ol className="progress-list">
                {PROGRESS_ITEMS.map((item, index) => {
                  const status = progress[item.key];
                  return (
                    <li className={`progress-item progress-${status}`} key={item.key}>
                      <span className="progress-marker">
                        {status === "success" || status === "skipped" ? (
                          <Check size={13} />
                        ) : status === "error" ? (
                          <TriangleAlert size={12} />
                        ) : status === "active" ? (
                          <LoaderCircle className="spin" size={13} />
                        ) : (
                          <span>{index + 1}</span>
                        )}
                      </span>
                      <span className="progress-copy">
                        <strong>{item.label}</strong>
                        <small>
                          {status === "skipped" ? "Not required" : item.detail}
                        </small>
                      </span>
                      <span className="progress-state">
                        {status === "success"
                          ? "DONE"
                          : status === "active"
                            ? "ACTIVE"
                            : status === "error"
                              ? "ERROR"
                              : status === "skipped"
                                ? "SKIPPED"
                                : "WAITING"}
                      </span>
                    </li>
                  );
                })}
              </ol>
            </div>

            {phase === "success" && lastResult ? (
              <div className="success-card">
                <div className="success-seal">
                  <Check size={18} />
                </div>
                <div>
                  <span>DELIVERED TO ARC TESTNET</span>
                  <strong>{compactNumber(lastResult.amount, 6)} USDC</strong>
                </div>
              </div>
            ) : null}

            {lastResult ? (
              <div className="result-links">
                <div className="result-address">
                  <span>RECIPIENT</span>
                  <code>{shortAddress(recipient, 10, 8)}</code>
                  <button
                    aria-label="Copy recipient address"
                    onClick={() => void copyRecipient()}
                    type="button"
                  >
                    {copied ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                </div>
                {sourceExplorerLinks?.slice(0, 2).map((step) => (
                  <a
                    href={step.explorerUrl}
                    key={`${step.name}-${step.txHash}`}
                    rel="noreferrer"
                    target="_blank"
                  >
                    <span>{step.name}</span>
                    <code>{step.txHash ? shortAddress(step.txHash, 8, 6) : "Open"}</code>
                    <ExternalLink size={13} />
                  </a>
                ))}
                <a
                  href={
                    destinationStep?.explorerUrl ??
                    `${ARC_EXPLORER}/address/${recipient}`
                  }
                  rel="noreferrer"
                  target="_blank"
                >
                  <span>Arc recipient</span>
                  <code>ArcScan</code>
                  <ExternalLink size={13} />
                </a>
              </div>
            ) : null}

            {phase === "error" ? (
              <button
                className="retry-button"
                disabled={
                  requiresPendingReview ||
                  requiresManualBurnReview ||
                  (!requiresManualReview && (!wallet || !hasAdapter))
                }
                onClick={() => void retryBridge()}
                type="button"
              >
                <RotateCcw size={16} />
                {requiresPendingReview
                  ? "Status review required"
                  : requiresManualBurnReview
                  ? "Burn review required"
                  : requiresManualReview
                    ? "Return to form"
                  : requiresAllowanceRepair
                    ? "Repair approval and resume"
                    : lastResult
                      ? "Resume transfer"
                      : "Back to form"}
              </button>
            ) : (
              <button
                className="bridge-button"
                disabled={!canBridge || phase === "success"}
                onClick={() => void runBridge("new")}
                type="button"
              >
                {phase === "bridging" ? (
                  <>
                    <LoaderCircle className="spin" size={18} /> Transferring…
                  </>
                ) : phase === "success" ? (
                  <>
                    <Check size={18} /> Transfer complete
                  </>
                ) : (
                  <>
                    <Zap size={18} /> Start transfer
                  </>
                )}
              </button>
            )}

            <div className="receipt-footer">
              <CircleDot size={13} />
              <span>FAST CCTP · FORWARDING SERVICE</span>
              <span>TESTNET</span>
            </div>
          </aside>
        </div>
      </section>

      <section className="history-section" aria-labelledby="history-title">
        <div className="history-heading">
          <div className="history-heading-copy">
            <span className="history-icon" aria-hidden="true">
              <History size={18} />
            </span>
            <div>
              <p className="section-kicker">LOCAL RECOVERY LOG</p>
              <h2 id="history-title">Recent transfers</h2>
              <p>
                App Kit results and transaction checkpoints stay in this browser
                so a recoverable transfer can continue without starting over.
              </p>
            </div>
          </div>
          <div className="history-heading-actions">
            <span>{history.length} SAVED</span>
            {history.some((record) => record.status === "completed") ? (
              <button onClick={clearCompletedHistory} type="button">
                <Trash2 size={14} /> Clear completed
              </button>
            ) : null}
          </div>
        </div>

        {history.length === 0 ? (
          <div className="history-empty">
            <Clock3 size={19} />
            <div>
              <strong>No transfers yet</strong>
              <span>
                A history entry will be created before the first wallet
                transaction is requested.
              </span>
            </div>
          </div>
        ) : (
          <div className="history-list">
            {history.map((record) => {
              const result = record.result;
              const presentation = historyStatus(record);
              const recordRecipient =
                result.destination.recipientAddress ??
                result.destination.address;
              const explorerStep = result.steps.findLast(
                (step) => Boolean(step.explorerUrl),
              );
              const completedSteps = completedHistoryStepCount(result);
              return (
                <article className="history-record" key={record.id}>
                  <div className="history-record-main">
                    <div className="history-record-amount">
                      <strong>{compactNumber(result.amount, 6)}</strong>
                      <span>USDC</span>
                    </div>
                    <div className="history-record-route">
                      <strong>
                        {getArcSupportedNetworkLabel(
                          String(result.source.chain.chain),
                          result.source.chain.name,
                        )}
                        <ArrowRight size={13} /> Arc Testnet
                      </strong>
                      <span>
                        To {shortAddress(recordRecipient, 7, 5)} · {completedSteps}/4
                        steps confirmed
                      </span>
                    </div>
                  </div>

                  <div className="history-record-meta">
                    <span
                      className={`history-status history-status-${presentation.tone}`}
                    >
                      <span /> {presentation.label}
                    </span>
                    <time dateTime={new Date(record.updatedAt).toISOString()}>
                      {HISTORY_DATE_FORMAT.format(record.updatedAt)}
                    </time>
                  </div>

                  <div className="history-record-actions">
                    {explorerStep?.explorerUrl ? (
                      <a
                        href={explorerStep.explorerUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        Explorer <ExternalLink size={13} />
                      </a>
                    ) : (
                      <span className="history-no-checkpoint">
                        No on-chain checkpoint yet
                      </span>
                    )}
                    {record.status !== "completed" ? (
                      <button
                        className={presentation.resumable ? "history-resume" : ""}
                        onClick={() => loadHistoryRecord(record)}
                        type="button"
                      >
                        <RotateCcw size={14} />
                        {presentation.resumable ? "Resume" : "Review"}
                      </button>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <div className="history-privacy-note">
          <LockKeyhole size={14} />
          <span>
            Stored locally on this device. Private keys and wallet signatures are
            never saved.
          </span>
        </div>
      </section>

      <HowItWorks sourceChain={selectedChain} />

      <footer className="page-footer">
        <span>ARC ANYCHAIN / 2026</span>
        <div>
          <a
            href="https://docs.arc.io/app-kit/bridge"
            rel="noreferrer"
            target="_blank"
          >
            BRIDGE DOCS <ExternalLink size={11} />
          </a>
          <a
            href="https://docs.arc.io/app-kit/references/supported-blockchains"
            rel="noreferrer"
            target="_blank"
          >
            SUPPORTED CHAINS <ExternalLink size={11} />
          </a>
        </div>
      </footer>
    </main>
  );
}
