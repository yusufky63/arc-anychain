import { describe, expect, it } from "vitest";
import { getAmountError, getRecipientError } from "./validation";

describe("checkout validation", () => {
  it("accepts positive USDC amounts with at most six decimals", () => {
    expect(getAmountError("0.000001")).toBeNull();
    expect(getAmountError("125.5")).toBeNull();
  });

  it("rejects invalid USDC amounts", () => {
    expect(getAmountError("0")).toMatch(/greater than zero/i);
    expect(getAmountError("1.0000001")).toMatch(/6 decimal/i);
    expect(getAmountError("1,25")).toMatch(/6 decimal/i);
  });

  it("accepts a valid Arc recipient and rejects unsafe addresses", () => {
    expect(
      getRecipientError("0x1111111111111111111111111111111111111111"),
    ).toBeNull();
    expect(getRecipientError("0x1234")).toMatch(/valid Arc EVM address/i);
    expect(
      getRecipientError("0x0000000000000000000000000000000000000000"),
    ).toMatch(/zero address/i);
  });
});
