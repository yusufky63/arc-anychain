import type { BridgeResult, BridgeStep, ChainDefinition } from "@circle-fin/app-kit";
import { isAddress } from "viem";

export const TRANSFER_HISTORY_STORAGE_KEY =
  "anychain.transfer-history.v1";
const LEGACY_TRANSFER_HISTORY_STORAGE_KEY =
  "arc-anychain.transfer-history.v1";
export const TRANSFER_HISTORY_VERSION = 1 as const;
export const DEFAULT_TRANSFER_HISTORY_LIMIT = 25;
export const MAX_TRANSFER_HISTORY_LIMIT = 100;

export type TransferHistoryStatus =
  | "pending"
  | "interrupted"
  | "completed";

export type TransferHistoryRecord = {
  id: string;
  status: TransferHistoryStatus;
  createdAt: number;
  updatedAt: number;
  completedAt?: number;
  /**
   * The complete App Kit result is retained so an interrupted transfer can be
   * passed back to `retryBridge` instead of starting a second bridge.
   */
  result: BridgeResult;
};

export type TransferHistoryDocument = {
  version: typeof TRANSFER_HISTORY_VERSION;
  records: TransferHistoryRecord[];
};

export type TransferHistoryStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

export type TransferHistoryOptions = {
  id?: string;
  limit?: number;
  now?: number;
};

const RESULT_STATES = new Set<BridgeResult["state"]>([
  "pending",
  "success",
  "error",
]);
const STEP_STATES = new Set<BridgeStep["state"]>([
  "pending",
  "success",
  "error",
  "noop",
]);
const CHAIN_TYPES = new Set([
  "evm",
  "algorand",
  "avalanche",
  "solana",
  "aptos",
  "near",
  "stellar",
  "sui",
  "hedera",
  "noble",
  "polkadot",
]);
const BRIDGE_PROVIDER = "CCTPV2BridgingProvider";
const USDC_AMOUNT_PATTERN = /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/;
const SOLANA_ADDRESS_PATTERN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isOptionalString(value: unknown) {
  return value === undefined || typeof value === "string";
}

function isPositiveUsdcAmount(value: unknown): value is string {
  return (
    typeof value === "string" &&
    USDC_AMOUNT_PATTERN.test(value) &&
    /[1-9]/.test(value)
  );
}

function isSupportedSourceAddress(address: string, chain: ChainDefinition) {
  if (chain.type === "evm") return isAddress(address);
  return chain.type === "solana" && SOLANA_ADDRESS_PATTERN.test(address);
}

function isTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isNullableString(value: unknown) {
  return value === null || typeof value === "string";
}

function isCurrency(value: unknown) {
  return (
    isRecord(value) &&
    isNonEmptyString(value.name) &&
    isNonEmptyString(value.symbol) &&
    typeof value.decimals === "number" &&
    Number.isInteger(value.decimals) &&
    value.decimals >= 0
  );
}

function isChainDefinition(value: unknown): value is ChainDefinition {
  if (!isRecord(value)) return false;

  const rpcEndpoints = value.rpcEndpoints;
  const hasValidBase =
    isNonEmptyString(value.chain) &&
    isNonEmptyString(value.name) &&
    typeof value.type === "string" &&
    CHAIN_TYPES.has(value.type) &&
    typeof value.isTestnet === "boolean" &&
    typeof value.explorerUrl === "string" &&
    Array.isArray(rpcEndpoints) &&
    rpcEndpoints.every(isNonEmptyString) &&
    isCurrency(value.nativeCurrency) &&
    isNullableString(value.eurcAddress) &&
    isNullableString(value.usdcAddress) &&
    isNullableString(value.usdtAddress) &&
    (value.cctp === null || isRecord(value.cctp));

  if (!hasValidBase) return false;
  return value.type !== "evm" || (Number.isInteger(value.chainId) && Number(value.chainId) > 0);
}

function isBridgeStep(value: unknown): value is BridgeStep {
  return (
    isRecord(value) &&
    isNonEmptyString(value.name) &&
    typeof value.state === "string" &&
    STEP_STATES.has(value.state as BridgeStep["state"]) &&
    isOptionalString(value.txHash) &&
    isOptionalString(value.explorerUrl) &&
    isOptionalString(value.batchId) &&
    isOptionalString(value.errorMessage) &&
    (value.forwarded === undefined || typeof value.forwarded === "boolean") &&
    (value.batched === undefined || typeof value.batched === "boolean")
  );
}

/** Runtime guard for App Kit results recovered from untrusted local storage. */
export function isStoredBridgeResult(value: unknown): value is BridgeResult {
  if (!isRecord(value)) return false;
  if (
    !isPositiveUsdcAmount(value.amount) ||
    value.token !== "USDC" ||
    typeof value.state !== "string" ||
    !RESULT_STATES.has(value.state as BridgeResult["state"]) ||
    value.provider !== BRIDGE_PROVIDER ||
    !Array.isArray(value.steps) ||
    !value.steps.every(isBridgeStep) ||
    !isRecord(value.source) ||
    !isNonEmptyString(value.source.address) ||
    !isChainDefinition(value.source.chain) ||
    !isRecord(value.destination) ||
    !isNonEmptyString(value.destination.address) ||
    !isChainDefinition(value.destination.chain) ||
    !isNonEmptyString(value.destination.recipientAddress) ||
    value.destination.useForwarder !== true ||
    value.config !== undefined
  ) {
    return false;
  }

  const sourceChain = value.source.chain;
  const destinationChain = value.destination.chain;
  return (
    isSupportedSourceAddress(value.source.address, sourceChain) &&
    destinationChain.type === "evm" &&
    isAddress(value.destination.address) &&
    isAddress(value.destination.recipientAddress)
  );
}

export function getTransferHistoryStatus(
  result: Pick<BridgeResult, "state">,
): TransferHistoryStatus {
  if (result.state === "success") return "completed";
  if (result.state === "error") return "interrupted";
  return "pending";
}

export function isResumableTransfer(record: TransferHistoryRecord) {
  return record.status === "interrupted" && record.result.state === "error";
}

function isTransferHistoryRecord(value: unknown): value is TransferHistoryRecord {
  if (!isRecord(value) || !isStoredBridgeResult(value.result)) return false;
  if (
    !isNonEmptyString(value.id) ||
    value.id.length > 256 ||
    !isTimestamp(value.createdAt) ||
    !isTimestamp(value.updatedAt) ||
    value.updatedAt < value.createdAt ||
    (value.status !== "pending" &&
      value.status !== "interrupted" &&
      value.status !== "completed") ||
    value.status !== getTransferHistoryStatus(value.result)
  ) {
    return false;
  }

  if (value.status === "completed") {
    return (
      isTimestamp(value.completedAt) &&
      value.completedAt >= value.createdAt &&
      value.completedAt <= value.updatedAt
    );
  }

  return value.completedAt === undefined;
}

function normalizeLimit(limit: number | undefined) {
  if (limit === undefined) return DEFAULT_TRANSFER_HISTORY_LIMIT;
  if (!Number.isFinite(limit) || limit < 1) return DEFAULT_TRANSFER_HISTORY_LIMIT;
  return Math.min(Math.floor(limit), MAX_TRANSFER_HISTORY_LIMIT);
}

function normalizeNow(now: number | undefined) {
  return isTimestamp(now) ? Math.floor(now) : Date.now();
}

function normalizeAddress(chain: ChainDefinition, address: string) {
  return chain.type === "evm" ? address.toLowerCase() : address;
}

/** Stable route identity used only to continue an unfinished matching record. */
export function getTransferFingerprint(result: BridgeResult) {
  const recipient =
    result.destination.recipientAddress ?? result.destination.address;
  return JSON.stringify([
    result.provider,
    result.token,
    result.amount,
    String(result.source.chain.chain),
    normalizeAddress(result.source.chain, result.source.address),
    String(result.destination.chain.chain),
    normalizeAddress(result.destination.chain, recipient),
  ]);
}

function hashFingerprint(value: string) {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function createTransferHistoryId(result: BridgeResult, now = Date.now()) {
  return `${normalizeNow(now).toString(36)}-${hashFingerprint(
    getTransferFingerprint(result),
  )}`;
}

function transactionReferences(result: BridgeResult) {
  const references = new Set<string>();
  for (const step of result.steps) {
    if (step.txHash) references.add(`tx:${step.txHash}`);
    if (step.batchId) references.add(`batch:${step.batchId}`);
  }
  return references;
}

function sharesTransactionReference(a: BridgeResult, b: BridgeResult) {
  const aReferences = transactionReferences(a);
  if (aReferences.size === 0) return false;
  return [...transactionReferences(b)].some((reference) =>
    aReferences.has(reference),
  );
}

/**
 * Keeps active/interrupted records ahead of completed records when applying
 * the cap, then returns the retained records in most-recently-updated order.
 */
export function capTransferHistory(
  records: readonly TransferHistoryRecord[],
  limit = DEFAULT_TRANSFER_HISTORY_LIMIT,
) {
  const normalizedLimit = normalizeLimit(limit);
  const newestById = new Map<string, TransferHistoryRecord>();

  for (const record of records) {
    if (!isTransferHistoryRecord(record)) continue;
    const existing = newestById.get(record.id);
    if (!existing || record.updatedAt > existing.updatedAt) {
      newestById.set(record.id, record);
    }
  }

  const newestFirst = [...newestById.values()].sort(
    (a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt,
  );
  const unfinished = newestFirst.filter(
    (record) => record.status !== "completed",
  );
  const completed = newestFirst.filter(
    (record) => record.status === "completed",
  );
  const retained = [
    ...unfinished.slice(0, normalizedLimit),
    ...completed.slice(0, Math.max(0, normalizedLimit - unfinished.length)),
  ];

  return retained.sort(
    (a, b) => b.updatedAt - a.updatedAt || b.createdAt - a.createdAt,
  );
}

function findExistingRecord(
  records: readonly TransferHistoryRecord[],
  result: BridgeResult,
  id?: string,
) {
  if (id) return records.find((record) => record.id === id);

  const transactionMatch = records.find((record) =>
    sharesTransactionReference(record.result, result),
  );
  if (transactionMatch) return transactionMatch;

  const fingerprint = getTransferFingerprint(result);
  return records.find(
    (record) =>
      record.status !== "completed" &&
      getTransferFingerprint(record.result) === fingerprint,
  );
}

/**
 * Inserts or updates a BridgeResult. Interrupted results remain in history and
 * can be resumed with their saved result. A completed record never regresses
 * when a stale pending/error update arrives later.
 */
export function upsertTransferHistory(
  records: readonly TransferHistoryRecord[],
  result: BridgeResult,
  options: TransferHistoryOptions = {},
) {
  const now = normalizeNow(options.now);
  const validRecords = capTransferHistory(records, MAX_TRANSFER_HISTORY_LIMIT);
  const existing = findExistingRecord(validRecords, result, options.id);
  const incomingStatus = getTransferHistoryStatus(result);

  if (existing?.status === "completed" && incomingStatus !== "completed") {
    return capTransferHistory(validRecords, options.limit);
  }

  const id = existing?.id ?? options.id ?? createTransferHistoryId(result, now);
  const createdAt = existing?.createdAt ?? now;
  const updatedAt = Math.max(now, createdAt, existing?.updatedAt ?? 0);
  const nextRecord: TransferHistoryRecord = {
    id,
    status: incomingStatus,
    createdAt,
    updatedAt,
    ...(incomingStatus === "completed" ? { completedAt: updatedAt } : {}),
    result,
  };
  const nextRecords = existing
    ? validRecords.map((record) =>
        record.id === existing.id ? nextRecord : record,
      )
    : [nextRecord, ...validRecords];

  return capTransferHistory(nextRecords, options.limit);
}

/** Marks an existing operation complete only when App Kit returned success. */
export function markTransferCompleted(
  records: readonly TransferHistoryRecord[],
  id: string,
  result: BridgeResult,
  options: Omit<TransferHistoryOptions, "id"> = {},
) {
  if (result.state !== "success") {
    return capTransferHistory(records, options.limit);
  }
  return upsertTransferHistory(records, result, { ...options, id });
}

/** Parses, validates, de-duplicates, and caps a persisted history document. */
export function parseTransferHistory(
  raw: string | null | undefined,
  limit = DEFAULT_TRANSFER_HISTORY_LIMIT,
) {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (
      !isRecord(parsed) ||
      parsed.version !== TRANSFER_HISTORY_VERSION ||
      !Array.isArray(parsed.records)
    ) {
      return [];
    }
    return capTransferHistory(
      parsed.records.filter(isTransferHistoryRecord),
      limit,
    );
  } catch {
    return [];
  }
}

function storageReplacer(this: unknown, _key: string, value: unknown) {
  if (typeof value === "bigint") return value.toString();
  if (value instanceof Error) {
    return { name: value.name, message: value.message };
  }
  return value;
}

export function serializeTransferHistory(
  records: readonly TransferHistoryRecord[],
  limit = DEFAULT_TRANSFER_HISTORY_LIMIT,
) {
  const document: TransferHistoryDocument = {
    version: TRANSFER_HISTORY_VERSION,
    records: capTransferHistory(records, limit),
  };
  try {
    return JSON.stringify(document, storageReplacer);
  } catch {
    return null;
  }
}

export function loadTransferHistory(
  storage: Pick<TransferHistoryStorage, "getItem">,
  options: { key?: string; limit?: number } = {},
) {
  try {
    const key = options.key ?? TRANSFER_HISTORY_STORAGE_KEY;
    const currentValue = storage.getItem(key);
    const legacyValue =
      currentValue === null && options.key === undefined
        ? storage.getItem(LEGACY_TRANSFER_HISTORY_STORAGE_KEY)
        : null;
    return parseTransferHistory(currentValue ?? legacyValue, options.limit);
  } catch {
    return [];
  }
}

export function saveTransferHistory(
  storage: Pick<TransferHistoryStorage, "setItem">,
  records: readonly TransferHistoryRecord[],
  options: { key?: string; limit?: number } = {},
) {
  const serialized = serializeTransferHistory(records, options.limit);
  if (serialized === null) return false;
  try {
    storage.setItem(
      options.key ?? TRANSFER_HISTORY_STORAGE_KEY,
      serialized,
    );
    return true;
  } catch {
    return false;
  }
}

export function clearTransferHistory(
  storage: Pick<TransferHistoryStorage, "removeItem">,
  key = TRANSFER_HISTORY_STORAGE_KEY,
) {
  try {
    storage.removeItem(key);
    if (key === TRANSFER_HISTORY_STORAGE_KEY) {
      storage.removeItem(LEGACY_TRANSFER_HISTORY_STORAGE_KEY);
    }
    return true;
  } catch {
    return false;
  }
}
