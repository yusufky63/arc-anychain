import { describe, expect, it } from "vitest";
import {
  ARC_SUPPORTED_SOURCE_NETWORKS,
  getArcSupportedSourceChains,
  getArcSupportedNetworkLabel,
  getPreferredArcSourceChain,
  isArcSupportedSourceNetwork,
} from "./arc-networks";
import type { ChainDefinition } from "@circle-fin/app-kit";

function chain(
  id: string,
  overrides: Partial<ChainDefinition> = {},
): ChainDefinition {
  return {
    chain: id,
    isTestnet: true,
    name: id,
    title: id,
    type: "evm",
    usdcAddress: "0x0000000000000000000000000000000000000001",
    ...overrides,
  } as ChainDefinition;
}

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

  it("filters App Kit runtime chains through the documented source policy", () => {
    const result = getArcSupportedSourceChains([
      chain("Solana_Devnet", { type: "solana" }),
      chain("Arc_Testnet"),
      chain("Future_Testnet"),
      chain("Base_Sepolia"),
      chain("Ethereum_Sepolia", { usdcAddress: null }),
    ]);

    expect(result.map((item) => item.chain)).toEqual([
      "Base_Sepolia",
      "Solana_Devnet",
    ]);
  });

  it("uses the requested documented source and falls back to Base Sepolia", () => {
    const chains = [chain("Base_Sepolia"), chain("Optimism_Sepolia")];

    expect(getPreferredArcSourceChain(chains, "Optimism_Sepolia")?.chain).toBe(
      "Optimism_Sepolia",
    );
    expect(getPreferredArcSourceChain(chains, "Unknown_Testnet")?.chain).toBe(
      "Base_Sepolia",
    );
  });
});
