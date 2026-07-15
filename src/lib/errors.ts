const DEFAULT_ERROR = "Something went wrong. Please try again.";

type ErrorCandidate = {
  cause?: unknown;
  code?: number | string;
  details?: string;
  message?: string;
  shortMessage?: string;
};

function extractError(error: unknown): { code?: number | string; message: string } {
  if (typeof error === "string") return { message: error };
  if (!error || typeof error !== "object") return { message: DEFAULT_ERROR };

  const candidate = error as ErrorCandidate;
  const cause =
    candidate.cause && typeof candidate.cause === "object"
      ? (candidate.cause as ErrorCandidate)
      : null;
  const parts = [
    candidate.shortMessage,
    candidate.message,
    candidate.details,
    cause?.shortMessage,
    cause?.message,
    cause?.details,
  ].filter((part): part is string => Boolean(part));

  return {
    code: candidate.code,
    message: parts.join(" · ") || DEFAULT_ERROR,
  };
}

export function isAllowanceError(error: unknown) {
  const normalized = extractError(error).message.toLowerCase();
  return (
    normalized.includes("transfer amount exceeds allowance") ||
    normalized.includes("insufficient allowance") ||
    normalized.includes("allowance exceeded") ||
    (normalized.includes("allowance") &&
      (normalized.includes("insufficient") || normalized.includes("exceed")))
  );
}

export function getUserFacingErrorMessage(error: unknown) {
  const { code, message } = extractError(error);
  const normalized = message.toLowerCase();

  if (isAllowanceError(error)) {
    return "Your USDC approval is lower than this transfer amount. Approve the requested amount in your wallet, then try again.";
  }
  if (code === 4001 || normalized.includes("user rejected")) {
    return "The transaction was rejected in your wallet. No funds were moved.";
  }
  if (normalized.includes("insufficient") && normalized.includes("fund")) {
    return "You do not have enough gas token on the source network.";
  }
  if (normalized.includes("insufficient") && normalized.includes("balance")) {
    return "You do not have enough testnet USDC for this transfer.";
  }
  if (normalized.includes("network") || normalized.includes("rpc")) {
    return "Could not connect to the network. Check the RPC connection and try again.";
  }
  return message;
}
