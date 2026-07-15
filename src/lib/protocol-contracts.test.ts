import { describe, expect, it } from "vitest";
import { AppKit, type ChainDefinition } from "@circle-fin/app-kit";
import {
  ARC_TESTNET_CHAIN_ID,
  ARC_TESTNET_CONTRACTS,
  ARC_TESTNET_CCTP_DOMAIN,
  getCctpDomain,
  getSourceProtocolContracts,
} from "./protocol-contracts";

function chainDefinition(
  overrides: Record<string, unknown>,
): ChainDefinition {
  return {
    type: "evm",
    chain: "Base_Sepolia",
    name: "Base Sepolia",
    title: "Base Sepolia",
    chainId: 84_532,
    isTestnet: true,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    explorerUrl: "https://sepolia.basescan.org/tx/{hash}",
    rpcEndpoints: ["https://example.test"],
    usdcAddress: "0x0000000000000000000000000000000000000001",
    ...overrides,
  } as unknown as ChainDefinition;
}

describe("protocol contract registry", () => {
  it("describes a split CCTP route and marks the App Kit bridge as the direct call", () => {
    const chain = chainDefinition({
      kitContracts: {
        bridge: "0x0000000000000000000000000000000000000002",
      },
      cctp: {
        domain: 6,
        contracts: {
          v2: {
            type: "split",
            tokenMessenger: "0x0000000000000000000000000000000000000003",
            messageTransmitter: "0x0000000000000000000000000000000000000004",
            confirmations: 1,
          },
        },
      },
    });

    expect(getCctpDomain(chain)).toBe(6);
    expect(getSourceProtocolContracts(chain)).toMatchObject([
      { id: "source-usdc", tag: "TOKEN" },
      { id: "source-app-kit-bridge", tag: "APP CALL" },
      { id: "source-token-messenger-v2", tag: "CCTP V2" },
      { id: "source-message-transmitter-v2", tag: "CCTP V2" },
    ]);
  });

  it("treats a merged CCTP deployment as the direct target without an App Kit bridge", () => {
    const chain = chainDefinition({
      kitContracts: undefined,
      cctp: {
        domain: 99,
        contracts: {
          v2: {
            type: "merged",
            contract: "0x0000000000000000000000000000000000000005",
            confirmations: 1,
          },
        },
      },
    });

    expect(getSourceProtocolContracts(chain)).toMatchObject([
      { id: "source-usdc", tag: "TOKEN" },
      { id: "source-cctp-v2", tag: "APP CALL" },
    ]);
  });

  it("keeps the official Arc Testnet destination registry explicit", () => {
    expect(ARC_TESTNET_CHAIN_ID).toBe(5_042_002);
    expect(ARC_TESTNET_CCTP_DOMAIN).toBe(26);
    expect(ARC_TESTNET_CONTRACTS).toMatchObject([
      {
        id: "arc-usdc",
        address: "0x3600000000000000000000000000000000000000",
      },
      {
        id: "arc-token-messenger-v2",
        address: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
      },
      {
        id: "arc-message-transmitter-v2",
        address: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
      },
      {
        id: "arc-token-minter-v2",
        address: "0xb43db544E2c27092c107639Ad201b3dEfAbcF192",
      },
    ]);
  });

  it("matches the installed App Kit definitions for Arc, Base, and Solana", () => {
    const chains = new AppKit().getSupportedChains("bridge");
    const arc = chains.find((chain) => chain.chain === "Arc_Testnet");
    const base = chains.find((chain) => chain.chain === "Base_Sepolia");
    const solana = chains.find((chain) => chain.chain === "Solana_Devnet");

    expect(arc).toBeDefined();
    expect(arc?.type).toBe("evm");
    if (arc?.type === "evm") {
      expect(arc.chainId).toBe(ARC_TESTNET_CHAIN_ID);
    }
    expect(arc?.cctp?.domain).toBe(ARC_TESTNET_CCTP_DOMAIN);
    expect(arc?.usdcAddress).toBe(ARC_TESTNET_CONTRACTS[0].address);

    const arcCctpV2 = arc?.cctp?.contracts.v2;
    expect(arcCctpV2?.type).toBe("split");
    if (arcCctpV2?.type === "split") {
      expect(arcCctpV2.tokenMessenger).toBe(ARC_TESTNET_CONTRACTS[1].address);
      expect(arcCctpV2.messageTransmitter).toBe(
        ARC_TESTNET_CONTRACTS[2].address,
      );
    }

    expect(getSourceProtocolContracts(base ?? null).slice(0, 2)).toMatchObject([
      {
        label: "USDC ERC-20",
        address: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
      },
      {
        label: "App Kit Bridge",
        address: "0xC5567a5E3370d4DBfB0540025078e283e36A363d",
      },
    ]);
    expect(getSourceProtocolContracts(solana ?? null)).toMatchObject([
      {
        label: "USDC mint",
        address: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
      },
      {
        label: "App Kit Bridge program",
        address: "DFaauJEjmiHkPs1JG89A4p95hDWi9m9SAEERY1LQJiC3",
      },
      {
        label: "TokenMessengerMinterV2 program",
        address: "CCTPV2vPZJS2u2BBsUoscuikbYjnpFmbFsvVuJdgUMQe",
      },
      {
        label: "MessageTransmitterV2 program",
        address: "CCTPV2Sm4AdWt5296sk4P66VBZ7bEhcARwFaaS9YPbeC",
      },
    ]);
  });

  it("returns an empty source registry while chains are loading", () => {
    expect(getCctpDomain(null)).toBeNull();
    expect(getSourceProtocolContracts(null)).toEqual([]);
  });
});
