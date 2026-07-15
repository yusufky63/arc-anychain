import { describe, expect, it } from "vitest";
import {
  ARC_SUPPORTED_SOURCE_NETWORKS,
  getArcSupportedNetworkLabel,
  isArcSupportedSourceNetwork,
} from "./arc-networks";

describe("Arc-supported source networks", () => {
  it("contains the 23 documented source testnets exactly once", () => {
    const ids = ARC_SUPPORTED_SOURCE_NETWORKS.map((network) => network.id);

    expect(ids).toHaveLength(23);
    expect(new Set(ids).size).toBe(23);
    expect(ids).toContain("Cronos_Testnet");
    expect(ids).toContain("Solana_Devnet");
    expect(ids).not.toContain("Arc_Testnet");
  });

  it("rejects chains that are not in the Arc documentation allowlist", () => {
    expect(isArcSupportedSourceNetwork("Base_Sepolia")).toBe(true);
    expect(isArcSupportedSourceNetwork("Arc_Testnet")).toBe(false);
    expect(isArcSupportedSourceNetwork("Future_Testnet")).toBe(false);
  });

  it("uses the official support-matrix display names", () => {
    expect(getArcSupportedNetworkLabel("Optimism_Sepolia")).toBe("OP Sepolia");
    expect(getArcSupportedNetworkLabel("XDC_Apothem")).toBe("XDC Apothem");
  });
});
