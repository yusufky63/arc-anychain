import { describe, expect, it } from "vitest";
import { getUserFacingErrorMessage, isAllowanceError } from "./errors";

describe("wallet and bridge errors", () => {
  it("recognizes ERC-20 allowance reverts in strings and nested causes", () => {
    expect(isAllowanceError("ERC20: transfer amount exceeds allowance")).toBe(true);
    expect(
      isAllowanceError({ cause: { message: "execution reverted: insufficient allowance" } }),
    ).toBe(true);
    expect(isAllowanceError("Token approval failed and the allowance is insufficient")).toBe(
      true,
    );
  });

  it("turns allowance reverts into an actionable message", () => {
    expect(
      getUserFacingErrorMessage("ERC20: transfer amount exceeds allowance"),
    ).toMatch(/approve the requested amount/i);
  });

  it("normalizes wallet rejection errors", () => {
    expect(getUserFacingErrorMessage({ code: 4001, message: "Rejected" })).toMatch(
      /no funds were moved/i,
    );
  });
});
