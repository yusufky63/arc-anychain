import type {
  BridgeResult,
  BridgeStep,
  ChainDefinition,
} from "@circle-fin/app-kit";
import { parseUnits } from "viem";
import { isAllowanceError } from "./errors";

export type BridgeRecoveryResult = Pick<BridgeResult, "state" | "steps">;

export type BridgeRecoveryRecommendation =
  | "none"
  | "resume_existing_bridge"
  | "repair_allowance_and_resume"
  | "manual_review";

export type BridgeRecoveryReason =
  | "no_result"
  | "bridge_not_failed"
  | "burn_succeeded_resume_downstream"
  | "burn_evidence_present"
  | "allowance_failure_before_burn_submission"
  | "source_failure_before_burn_submission"
  | "no_active_failed_step"
  | "other_failure";

export type BridgeRecoveryClassification = {
  activeFailedStep: BridgeStep | null;
  canSafelyDiscardRecovery: boolean;
  hasBurnEvidence: boolean;
  hasSuccessfulBurn: boolean;
  hasUnresolvedBurn: boolean;
  isAllowanceFailure: boolean;
  reason: BridgeRecoveryReason;
  recommendation: BridgeRecoveryRecommendation;
};

export type BridgeAllowanceInput = Pick<BridgeResult, "amount" | "config">;

type CctpV2Config = NonNullable<
  NonNullable<ChainDefinition["cctp"]>["contracts"]["v2"]
>;

type SpenderCctpV2Config =
  | Pick<Extract<CctpV2Config, { type: "split" }>, "type" | "tokenMessenger">
  | Pick<Extract<CctpV2Config, { type: "merged" }>, "type" | "contract">;

/** The chain fields needed to resolve the CCTP v2 USDC spender. */
export type BridgeSpenderChain = {
  cctp?: {
    contracts: {
      v2?: SpenderCctpV2Config;
    };
  } | null;
  kitContracts?: {
    bridge?: string;
  };
};

function isBurnStep(step: BridgeStep) {
  return step.name.trim().toLowerCase() === "burn";
}

function isApproveStep(step: BridgeStep) {
  return step.name.trim().toLowerCase() === "approve";
}

function isDownstreamStep(step: BridgeStep) {
  const name = step.name.trim().toLowerCase();
  return name === "fetchattestation" || name === "reattest" || name === "mint";
}

/**
 * Returns the active failure only when the final recorded step is an error.
 * Historical failures are intentionally never searched or reused.
 */
export function getLatestActiveFailedStep(
  result: BridgeRecoveryResult | null | undefined,
): BridgeStep | null {
  if (!result || result.state !== "error") return null;

  const latestStep = result.steps[result.steps.length - 1];
  return latestStep?.state === "error" ? latestStep : null;
}

/**
 * Detects evidence that a burn succeeded or may have been submitted.
 * Any such evidence makes discarding recovery state unsafe.
 */
export function hasBurnEvidence(
  result: BridgeRecoveryResult | null | undefined,
) {
  return hasSuccessfulBurn(result) || hasUnresolvedBurn(result);
}

/** Whether a source burn is known to have completed successfully. */
export function hasSuccessfulBurn(
  result: BridgeRecoveryResult | null | undefined,
) {
  return Boolean(
    result?.steps.some((step) => isBurnStep(step) && step.state === "success"),
  );
}

/** Whether a burn may be pending or submitted without a confirmed outcome. */
export function hasUnresolvedBurn(
  result: BridgeRecoveryResult | null | undefined,
) {
  return Boolean(
    result?.steps.some(
      (step) =>
        isBurnStep(step) &&
        step.state !== "success" &&
        (step.state === "pending" ||
          Boolean(step.txHash) ||
          Boolean(step.batchId) ||
          Boolean(step.explorerUrl) ||
          (step.state === "error" &&
            !isAllowanceError(step.error) &&
            !isAllowanceError(step.errorMessage))),
    ),
  );
}

/**
 * Whether recovery state can be discarded without known duplicate-burn risk.
 * This does not by itself mean that starting a fresh bridge is appropriate.
 */
export function canSafelyDiscardRecovery(
  result: BridgeRecoveryResult | null | undefined,
) {
  return !hasBurnEvidence(result);
}

/**
 * Classifies bridge recovery without relying on mutable Error prototypes or
 * historical error entries preserved by Bridge Kit retries.
 */
export function classifyBridgeRecovery(
  result: BridgeRecoveryResult | null | undefined,
): BridgeRecoveryClassification {
  const activeFailedStep = getLatestActiveFailedStep(result);
  const successfulBurn = hasSuccessfulBurn(result);
  const unresolvedBurn = hasUnresolvedBurn(result);
  const burnEvidence = successfulBurn || unresolvedBurn;
  const safeToDiscard = !burnEvidence;
  const allowanceFailure = Boolean(
    activeFailedStep &&
      (isAllowanceError(activeFailedStep.error) ||
        isAllowanceError(activeFailedStep.errorMessage)),
  );

  const common = {
    activeFailedStep,
    canSafelyDiscardRecovery: safeToDiscard,
    hasBurnEvidence: burnEvidence,
    hasSuccessfulBurn: successfulBurn,
    hasUnresolvedBurn: unresolvedBurn,
    isAllowanceFailure: allowanceFailure,
  };

  if (!result) {
    return {
      ...common,
      reason: "no_result",
      recommendation: "none",
    };
  }

  if (result.state !== "error") {
    return {
      ...common,
      reason: "bridge_not_failed",
      recommendation: "none",
    };
  }

  if (
    successfulBurn &&
    activeFailedStep &&
    isDownstreamStep(activeFailedStep)
  ) {
    return {
      ...common,
      reason: "burn_succeeded_resume_downstream",
      recommendation: "resume_existing_bridge",
    };
  }

  if (burnEvidence) {
    return {
      ...common,
      reason: "burn_evidence_present",
      recommendation: "manual_review",
    };
  }

  if (!activeFailedStep) {
    return {
      ...common,
      reason: "no_active_failed_step",
      recommendation: "manual_review",
    };
  }

  if (isBurnStep(activeFailedStep) && allowanceFailure && safeToDiscard) {
    return {
      ...common,
      reason: "allowance_failure_before_burn_submission",
      recommendation: "repair_allowance_and_resume",
    };
  }

  if (
    safeToDiscard &&
    isApproveStep(activeFailedStep)
  ) {
    return {
      ...common,
      reason: "source_failure_before_burn_submission",
      recommendation: "resume_existing_bridge",
    };
  }

  return {
    ...common,
    reason: "other_failure",
    recommendation: "manual_review",
  };
}

/** Returns the bridge amount plus any integrator fee in USDC minor units. */
export function getRequiredBridgeAllowance(result: BridgeAllowanceInput) {
  return (
    parseUnits(result.amount, 6) +
    parseUnits(result.config?.customFee?.value ?? "0", 6)
  );
}

/** Mirrors App Kit's CCTP v2 approval-spender resolution. */
export function getBridgeSpender(chain: BridgeSpenderChain): string | null {
  const customBridge = chain.kitContracts?.bridge;
  if (customBridge) return customBridge;

  const cctpV2 = chain.cctp?.contracts.v2;
  if (!cctpV2) return null;

  return cctpV2.type === "split"
    ? cctpV2.tokenMessenger
    : cctpV2.contract;
}
