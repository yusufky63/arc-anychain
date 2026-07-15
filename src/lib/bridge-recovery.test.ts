import type { BridgeStep } from "@circle-fin/app-kit";
import { describe, expect, it } from "vitest";
import {
  canSafelyDiscardRecovery,
  classifyBridgeRecovery,
  getBridgeSpender,
  getLatestActiveFailedStep,
  getRequiredBridgeAllowance,
  hasBurnEvidence,
  hasSuccessfulBurn,
  hasUnresolvedBurn,
  type BridgeRecoveryResult,
} from "./bridge-recovery";

function step(
  name: string,
  state: BridgeStep["state"],
  details: Partial<BridgeStep> = {},
): BridgeStep {
  return { name, state, ...details };
}

function result(
  state: BridgeRecoveryResult["state"],
  steps: BridgeStep[],
): BridgeRecoveryResult {
  return { state, steps };
}

describe("bridge recovery classification", () => {
  it("ignores a historical allowance error after burn later succeeds", () => {
    const bridgeResult = result("error", [
      step("approve", "success"),
      step("burn", "error", {
        errorMessage: "ERC20: transfer amount exceeds allowance",
      }),
      step("burn", "success", { txHash: "0xburn" }),
      step("fetchAttestation", "error", {
        errorMessage: "Attestation service timed out",
      }),
    ]);

    const classification = classifyBridgeRecovery(bridgeResult);

    expect(classification.activeFailedStep?.name).toBe("fetchAttestation");
    expect(classification.isAllowanceFailure).toBe(false);
    expect(classification.hasBurnEvidence).toBe(true);
    expect(classification.hasSuccessfulBurn).toBe(true);
    expect(classification.hasUnresolvedBurn).toBe(false);
    expect(classification.recommendation).toBe("resume_existing_bridge");
  });

  it("recommends allowance repair for the latest failure before burn submission", () => {
    const bridgeResult = result("error", [
      step("approve", "success", { txHash: "0xapprove" }),
      step("burn", "error", {
        errorMessage: "ERC20: transfer amount exceeds allowance",
      }),
    ]);

    const classification = classifyBridgeRecovery(bridgeResult);

    expect(classification.activeFailedStep).toBe(
      bridgeResult.steps[bridgeResult.steps.length - 1],
    );
    expect(classification.isAllowanceFailure).toBe(true);
    expect(classification.canSafelyDiscardRecovery).toBe(true);
    expect(classification.recommendation).toBe(
      "repair_allowance_and_resume",
    );
  });

  it("never recommends a fresh bridge after a successful burn", () => {
    const bridgeResult = result("error", [
      step("burn", "success", { txHash: "0xconfirmed-burn" }),
      step("burn", "error", {
        errorMessage: "insufficient allowance",
      }),
    ]);

    expect(classifyBridgeRecovery(bridgeResult)).toMatchObject({
      canSafelyDiscardRecovery: false,
      hasBurnEvidence: true,
      hasSuccessfulBurn: true,
      recommendation: "manual_review",
    });
  });

  it("treats pending burns and submitted burn errors as unsafe to discard", () => {
    const pendingBurn = result("error", [step("burn", "pending")]);
    const failedSubmittedBurn = result("error", [
      step("burn", "error", {
        errorMessage: "insufficient allowance",
        txHash: "0xpossibly-submitted",
      }),
    ]);
    const failedBatch = result("error", [
      step("burn", "error", {
        batchId: "0xbatch",
        errorMessage: "insufficient allowance",
      }),
    ]);

    for (const bridgeResult of [pendingBurn, failedSubmittedBurn, failedBatch]) {
      expect(hasBurnEvidence(bridgeResult)).toBe(true);
      expect(hasUnresolvedBurn(bridgeResult)).toBe(true);
      expect(hasSuccessfulBurn(bridgeResult)).toBe(false);
      expect(canSafelyDiscardRecovery(bridgeResult)).toBe(false);
      expect(classifyBridgeRecovery(bridgeResult).recommendation).toBe(
        "manual_review",
      );
    }
  });

  it("treats a hashless burn timeout as ambiguous submission evidence", () => {
    const bridgeResult = result("error", [
      step("burn", "error", { errorMessage: "RPC endpoint timed out" }),
    ]);

    expect(classifyBridgeRecovery(bridgeResult)).toMatchObject({
      isAllowanceFailure: false,
      hasBurnEvidence: true,
      reason: "burn_evidence_present",
      recommendation: "manual_review",
    });
  });

  it("resumes a failed approval only through the preserved result", () => {
    const bridgeResult = result("error", [
      step("approve", "error", { errorMessage: "RPC endpoint timed out" }),
    ]);

    expect(classifyBridgeRecovery(bridgeResult)).toMatchObject({
      hasBurnEvidence: false,
      reason: "source_failure_before_burn_submission",
      recommendation: "resume_existing_bridge",
    });
  });

  it("treats an explorer-only burn error as submitted evidence", () => {
    const bridgeResult = result("error", [
      step("burn", "error", {
        errorMessage: "Receipt unavailable",
        explorerUrl: "https://example.test/tx/unknown",
      }),
    ]);

    expect(classifyBridgeRecovery(bridgeResult)).toMatchObject({
      hasUnresolvedBurn: true,
      recommendation: "manual_review",
    });
  });

  it("keeps unknown failures in manual review", () => {
    const bridgeResult = result("error", [
      step("bridge", "error", { errorMessage: "Configuration failed" }),
    ]);

    expect(classifyBridgeRecovery(bridgeResult)).toMatchObject({
      reason: "other_failure",
      recommendation: "manual_review",
    });
  });

  it("returns no active failure for null, successful, and inconsistent results", () => {
    const successful = result("success", [
      step("burn", "success", { txHash: "0xburn" }),
      step("mint", "success", { txHash: "0xmint" }),
    ]);
    const inconsistent = result("error", [step("approve", "success")]);

    expect(classifyBridgeRecovery(null).recommendation).toBe("none");
    expect(classifyBridgeRecovery(successful).recommendation).toBe("none");
    expect(getLatestActiveFailedStep(successful)).toBeNull();
    expect(getLatestActiveFailedStep(inconsistent)).toBeNull();
    expect(classifyBridgeRecovery(inconsistent).recommendation).toBe(
      "manual_review",
    );
  });
});

describe("bridge allowance helpers", () => {
  it("adds an optional custom fee using six-decimal USDC units", () => {
    expect(
      getRequiredBridgeAllowance({
        amount: "1.5",
        config: { customFee: { recipientAddress: "0xfee", value: "0.25" } },
      }),
    ).toBe(1_750_000n);
    expect(
      getRequiredBridgeAllowance({ amount: "0.000001", config: undefined }),
    ).toBe(1n);
  });

  it("prefers a kit bridge contract over the standard CCTP v2 spender", () => {
    expect(
      getBridgeSpender({
        cctp: {
          contracts: {
            v2: { type: "split", tokenMessenger: "0xmessenger" },
          },
        },
        kitContracts: { bridge: "0xbridge" },
      }),
    ).toBe("0xbridge");
  });

  it("resolves split and merged CCTP v2 contracts and handles no support", () => {
    expect(
      getBridgeSpender({
        cctp: {
          contracts: {
            v2: { type: "split", tokenMessenger: "0xmessenger" },
          },
        },
      }),
    ).toBe("0xmessenger");
    expect(
      getBridgeSpender({
        cctp: {
          contracts: { v2: { type: "merged", contract: "0xmerged" } },
        },
      }),
    ).toBe("0xmerged");
    expect(getBridgeSpender({ cctp: null })).toBeNull();
  });
});
