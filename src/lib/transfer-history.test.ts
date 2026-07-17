import {
  AppKit,
  type BridgeResult,
  type ChainDefinition,
} from "@circle-fin/app-kit";
import { describe, expect, it, vi } from "vitest";
import {
  TRANSFER_HISTORY_STORAGE_KEY,
  capTransferHistory,
  clearTransferHistory,
  createTransferHistoryId,
  getTransferFingerprint,
  isResumableTransfer,
  loadTransferHistory,
  markTransferCompleted,
  parseTransferHistory,
  saveTransferHistory,
  serializeTransferHistory,
  upsertTransferHistory,
  type TransferHistoryRecord,
} from "./transfer-history";

function chain(
  chainName: string,
  chainId: number,
): ChainDefinition {
  return {
    type: "evm",
    chain: chainName,
    chainId,
    name: chainName,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    isTestnet: true,
    explorerUrl: `https://${chainName}.example/tx/{hash}`,
    rpcEndpoints: [`https://${chainName}.example/rpc`],
    eurcAddress: null,
    usdcAddress: "0xusdc",
    usdtAddress: null,
    cctp: null,
  } as unknown as ChainDefinition;
}

function bridgeResult(
  state: BridgeResult["state"],
  overrides: Partial<BridgeResult> = {},
): BridgeResult {
  return {
    amount: "12.5",
    token: "USDC",
    state,
    provider: "CCTPV2BridgingProvider",
    source: {
      address: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
      chain: chain("Base_Sepolia", 84532),
    },
    destination: {
      address: "0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      recipientAddress: "0xcccccccccccccccccccccccccccccccccccccccc",
      chain: chain("Arc_Testnet", 5042002),
      useForwarder: true,
    },
    steps: [],
    ...overrides,
  };
}

function record(
  id: string,
  result: BridgeResult,
  updatedAt: number,
): TransferHistoryRecord {
  const status =
    result.state === "success"
      ? "completed"
      : result.state === "error"
        ? "interrupted"
        : "pending";
  return {
    id,
    status,
    createdAt: updatedAt,
    updatedAt,
    ...(status === "completed" ? { completedAt: updatedAt } : {}),
    result,
  };
}

describe("transfer history updates", () => {
  it("retains an interrupted BridgeResult for resume", () => {
    const interrupted = bridgeResult("error", {
      steps: [
        {
          name: "fetchAttestation",
          state: "error",
          errorMessage: "The attestation service timed out",
        },
      ],
    });

    const history = upsertTransferHistory([], interrupted, {
      id: "transfer-1",
      now: 1_000,
    });

    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      id: "transfer-1",
      status: "interrupted",
      createdAt: 1_000,
      updatedAt: 1_000,
      result: interrupted,
    });
    expect(isResumableTransfer(history[0])).toBe(true);
  });

  it("upserts a successful retry into the interrupted route record", () => {
    const interrupted = bridgeResult("error", {
      steps: [{ name: "mint", state: "error" }],
    });
    const success = bridgeResult("success", {
      steps: [
        { name: "burn", state: "success", txHash: "0xburn" },
        { name: "mint", state: "success", txHash: "0xmint" },
      ],
    });
    const initial = upsertTransferHistory([], interrupted, {
      id: "transfer-1",
      now: 1_000,
    });

    const updated = upsertTransferHistory(initial, success, { now: 2_000 });

    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({
      id: "transfer-1",
      status: "completed",
      createdAt: 1_000,
      updatedAt: 2_000,
      completedAt: 2_000,
      result: success,
    });
    expect(isResumableTransfer(updated[0])).toBe(false);
  });

  it("matches updates by transaction evidence and does not duplicate them", () => {
    const pending = bridgeResult("pending", {
      amount: "1",
      steps: [
        { name: "burn", state: "pending", batched: true, batchId: "batch-7" },
      ],
    });
    const interrupted = bridgeResult("error", {
      amount: "1.00",
      steps: [
        {
          name: "burn",
          state: "error",
          batched: true,
          batchId: "batch-7",
          errorMessage: "Wallet status unavailable",
        },
      ],
    });

    const initial = upsertTransferHistory([], pending, {
      id: "batch-transfer",
      now: 100,
    });
    const updated = upsertTransferHistory(initial, interrupted, { now: 200 });

    expect(updated).toHaveLength(1);
    expect(updated[0]).toMatchObject({
      id: "batch-transfer",
      status: "interrupted",
      result: interrupted,
    });
  });

  it("never regresses a completed record because of a stale error update", () => {
    const completed = bridgeResult("success", {
      steps: [{ name: "mint", state: "success", txHash: "0xmint" }],
    });
    const staleError = bridgeResult("error", {
      steps: [
        {
          name: "mint",
          state: "error",
          txHash: "0xmint",
          errorMessage: "Stale RPC response",
        },
      ],
    });
    const initial = upsertTransferHistory([], completed, {
      id: "complete",
      now: 100,
    });

    const updated = upsertTransferHistory(initial, staleError, { now: 200 });

    expect(updated).toEqual(initial);
  });

  it("marks a known record complete only with a successful result", () => {
    const initial = upsertTransferHistory([], bridgeResult("error"), {
      id: "resume-me",
      now: 100,
    });
    expect(
      markTransferCompleted(initial, "resume-me", bridgeResult("error"), {
        now: 200,
      }),
    ).toEqual(initial);

    const completed = markTransferCompleted(
      initial,
      "resume-me",
      bridgeResult("success"),
      { now: 300 },
    );
    expect(completed[0]).toMatchObject({
      id: "resume-me",
      status: "completed",
      completedAt: 300,
    });
  });

  it("caps history while retaining interrupted records ahead of completed ones", () => {
    const records = [
      record("completed-new", bridgeResult("success"), 300),
      record("interrupted-old", bridgeResult("error"), 100),
      record("completed-mid", bridgeResult("success"), 200),
    ];

    const capped = capTransferHistory(records, 2);

    expect(capped.map(({ id }) => id)).toEqual([
      "completed-new",
      "interrupted-old",
    ]);
  });
});

describe("transfer history persistence", () => {
  it("round-trips installed App Kit chain definitions", () => {
    const bridgeChains = new AppKit().getSupportedChains("bridge");
    const source = bridgeChains.find((item) => item.chain === "Base_Sepolia");
    const destination = bridgeChains.find(
      (item) => item.chain === "Arc_Testnet",
    );
    expect(source).toBeDefined();
    expect(destination).toBeDefined();

    const actualResult = bridgeResult("error", {
      source: {
        address: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        chain: source!,
      },
      destination: {
        address: "0xcccccccccccccccccccccccccccccccccccccccc",
        recipientAddress: "0xcccccccccccccccccccccccccccccccccccccccc",
        useForwarder: true,
        chain: destination!,
      },
      steps: [
        {
          name: "fetchAttestation",
          state: "error",
          errorMessage: "Network timeout",
        },
      ],
    });
    const serialized = serializeTransferHistory(
      upsertTransferHistory([], actualResult, { id: "actual", now: 100 }),
    );

    expect(parseTransferHistory(serialized)).toHaveLength(1);
  });

  it("validates storage and salvages only valid records", () => {
    const valid = record("valid", bridgeResult("error"), 100);
    const invalidStatus = {
      ...record("invalid", bridgeResult("error"), 200),
      status: "completed",
      completedAt: 200,
    };
    const malformedResult = {
      ...valid,
      id: "malformed",
      result: { state: "error", token: "USDC" },
    };

    expect(parseTransferHistory("not json")).toEqual([]);
    expect(parseTransferHistory(JSON.stringify({ version: 2, records: [valid] }))).toEqual(
      [],
    );
    expect(
      parseTransferHistory(
        JSON.stringify({
          version: 1,
          records: [invalidStatus, malformedResult, valid],
        }),
      ),
    ).toEqual([valid]);
  });

  it("rejects results that could alter this checkout's signed route", () => {
    const base = bridgeResult("error");
    const unsafeResults = [
      { ...base, amount: "0" },
      { ...base, amount: "1.0000001" },
      { ...base, provider: "another-provider" },
      { ...base, config: { customFee: { value: "5" } } },
      {
        ...base,
        destination: { ...base.destination, useForwarder: false },
      },
      { ...base, source: { ...base.source, address: "not-an-address" } },
    ];

    for (const unsafe of unsafeResults) {
      const invalid = record("unsafe", unsafe as BridgeResult, 100);
      expect(
        parseTransferHistory(
          JSON.stringify({ version: 1, records: [invalid] }),
        ),
      ).toEqual([]);
    }
  });

  it("de-duplicates stored IDs and keeps the newest valid version", () => {
    const older = record("same", bridgeResult("pending"), 100);
    const newer = record("same", bridgeResult("error"), 200);

    const parsed = parseTransferHistory(
      JSON.stringify({ version: 1, records: [older, newer] }),
    );

    expect(parsed).toHaveLength(1);
    expect(parsed[0]).toMatchObject({ updatedAt: 200, status: "interrupted" });
  });

  it("serializes bigint and Error step data without losing resumability", () => {
    const interrupted = bridgeResult("error", {
      steps: [
        {
          name: "mint",
          state: "error",
          data: { nonce: 7n },
          error: new Error("RPC unavailable"),
          errorMessage: "RPC unavailable",
        },
      ],
    });
    const history = upsertTransferHistory([], interrupted, {
      id: "serializable",
      now: 100,
    });

    const serialized = serializeTransferHistory(history);
    const parsed = parseTransferHistory(serialized);

    expect(serialized).toContain('"nonce":"7"');
    expect(serialized).toContain('"message":"RPC unavailable"');
    expect(parsed).toHaveLength(1);
    expect(isResumableTransfer(parsed[0])).toBe(true);
  });

  it("loads, saves, and clears through an injected localStorage-compatible API", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: vi.fn((key: string) => values.get(key) ?? null),
      setItem: vi.fn((key: string, value: string) => {
        values.set(key, value);
      }),
      removeItem: vi.fn((key: string) => {
        values.delete(key);
      }),
    };
    const history = upsertTransferHistory([], bridgeResult("error"), {
      id: "persisted",
      now: 100,
    });

    expect(saveTransferHistory(storage, history)).toBe(true);
    expect(storage.setItem).toHaveBeenCalledWith(
      TRANSFER_HISTORY_STORAGE_KEY,
      expect.any(String),
    );
    expect(loadTransferHistory(storage)).toEqual(history);
    expect(clearTransferHistory(storage)).toBe(true);
    expect(loadTransferHistory(storage)).toEqual([]);
  });

  it("loads the legacy product key when the AnyChain key is absent", () => {
    const history = upsertTransferHistory([], bridgeResult("error"), {
      id: "legacy-record",
      now: 100,
    });
    const legacyValue = serializeTransferHistory(history);
    const storage = {
      getItem: vi.fn((key: string) =>
        key === "arc-anychain.transfer-history.v1" ? legacyValue : null,
      ),
    };

    expect(loadTransferHistory(storage)).toEqual(history);
    expect(storage.getItem).toHaveBeenNthCalledWith(
      1,
      TRANSFER_HISTORY_STORAGE_KEY,
    );
    expect(storage.getItem).toHaveBeenNthCalledWith(
      2,
      "arc-anychain.transfer-history.v1",
    );
  });

  it("contains storage failures and returns safe fallback values", () => {
    const throwingStorage = {
      getItem: vi.fn(() => {
        throw new Error("blocked");
      }),
      setItem: vi.fn(() => {
        throw new Error("quota exceeded");
      }),
      removeItem: vi.fn(() => {
        throw new Error("blocked");
      }),
    };
    const history = upsertTransferHistory([], bridgeResult("error"), {
      now: 100,
    });

    expect(loadTransferHistory(throwingStorage)).toEqual([]);
    expect(saveTransferHistory(throwingStorage, history)).toBe(false);
    expect(clearTransferHistory(throwingStorage)).toBe(false);
  });
});

describe("transfer history identity", () => {
  it("normalizes EVM address casing but distinguishes recipient routes", () => {
    const first = bridgeResult("pending");
    const casingOnly = bridgeResult("pending", {
      source: {
        ...first.source,
        address: "0xAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
      },
    });
    const anotherRecipient = bridgeResult("pending", {
      destination: {
        ...first.destination,
        recipientAddress: "0xdddddddddddddddddddddddddddddddddddddddd",
      },
    });

    expect(getTransferFingerprint(casingOnly)).toBe(
      getTransferFingerprint(first),
    );
    expect(getTransferFingerprint(anotherRecipient)).not.toBe(
      getTransferFingerprint(first),
    );
    expect(createTransferHistoryId(first, 123)).toBe(
      createTransferHistoryId(casingOnly, 123),
    );
  });
});
