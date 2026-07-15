import type { ChainDefinition } from "@circle-fin/app-kit";
import { describe, expect, it } from "vitest";
import {
  applyRpcOverrides,
  buildRpcOverrideMap,
  getConfiguredRpcUrl,
  parseRpcOverrideJson,
  resolveArcRpcChainId,
} from "./rpc-config";

function baseSepoliaChain() {
  return {
    type: "evm",
    chain: "Base_Sepolia",
    chainId: 84532,
    name: "Base Sepolia",
    title: "Base Sepolia Testnet",
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    isTestnet: true,
    explorerUrl: "https://sepolia.basescan.org/tx/{hash}",
    rpcEndpoints: ["https://sepolia.base.org"],
    eurcAddress: null,
    usdcAddress: "0x0000000000000000000000000000000000000001",
    usdtAddress: null,
    cctp: null,
  } as ChainDefinition;
}

describe("public RPC configuration", () => {
  it("uses a configured HTTP endpoint as the primary RPC", () => {
    const chain = baseSepoliaChain();
    const overrides = parseRpcOverrideJson(
      JSON.stringify({ Base_Sepolia: "  https://base.example/rpc  " }),
    );

    expect(overrides).toEqual({
      Base_Sepolia: "https://base.example/rpc",
    });
    expect(applyRpcOverrides([chain], overrides)[0]).toMatchObject({
      rpcEndpoints: ["https://base.example/rpc", "https://sepolia.base.org"],
    });
  });

  it("omits unset entries and leaves their chain definitions untouched", () => {
    const chain = baseSepoliaChain();
    const overrides = parseRpcOverrideJson(undefined);
    const [result] = applyRpcOverrides([chain], overrides);

    expect(overrides).toEqual({});
    expect(parseRpcOverrideJson("")).toEqual({});
    expect(result).toBe(chain);
  });

  it("omits malformed JSON and non-HTTP URLs without throwing", () => {
    const chain = baseSepoliaChain();
    const overrides = parseRpcOverrideJson(
      JSON.stringify({
        Base_Sepolia: "not a URL",
        Solana_Devnet: "wss://solana.example/socket",
      }),
    );

    expect(overrides).toEqual({});
    expect(parseRpcOverrideJson("{invalid json")).toEqual({});
    expect(parseRpcOverrideJson("[]")).toEqual({});
    expect(() => applyRpcOverrides([chain], overrides)).not.toThrow();
    expect(applyRpcOverrides([chain], overrides)[0]).toBe(chain);
  });

  it("resolves documented names and installed App Kit aliases", () => {
    const overrides = buildRpcOverrideMap({
      "OP Sepolia": "https://optimism.example/rpc",
      XDC_Apothem: "https://apothem.example/rpc",
    });

    expect(resolveArcRpcChainId("OP Sepolia")).toBe("Optimism_Sepolia");
    expect(resolveArcRpcChainId("Apothem Network")).toBe("XDC_Apothem");
    expect(getConfiguredRpcUrl("Optimism Sepolia Testnet", overrides)).toBe(
      "https://optimism.example/rpc",
    );
  });

  it("prefers canonical App Kit IDs over documented-name aliases", () => {
    const overrides = buildRpcOverrideMap({
      Base_Sepolia: "https://canonical.example/rpc",
      "Base Sepolia": "https://alias.example/rpc",
    });

    expect(overrides.Base_Sepolia).toBe("https://canonical.example/rpc");
  });
});
