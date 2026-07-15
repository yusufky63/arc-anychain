import { isAddress, parseUnits, zeroAddress } from "viem";

export function getAmountError(value: string) {
  if (!value) return null;
  if (!/^\d+(?:\.\d{0,6})?$/.test(value)) {
    return "USDC supports up to 6 decimal places.";
  }
  try {
    if (parseUnits(value, 6) <= 0n) return "Amount must be greater than zero.";
  } catch {
    return "Enter a valid USDC amount.";
  }
  return null;
}
export function getRecipientError(value: string) {
  if (!value) return null;
  if (!isAddress(value)) return "Enter a valid Arc EVM address.";
  if (value.toLowerCase() === zeroAddress) {
    return "The zero address cannot receive this transfer.";
  }
  return null;
}
