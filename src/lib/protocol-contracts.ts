import type { ChainDefinition } from "@circle-fin/app-kit";

export const ARC_CONTRACT_ADDRESSES_URL =
  "https://docs.arc.io/arc/references/contract-addresses";
export const CIRCLE_CCTP_ADDRESSES_URL =
  "https://developers.circle.com/cctp/references/contract-addresses";
export const CIRCLE_SOLANA_PROGRAMS_URL =
  "https://developers.circle.com/cctp/references/solana-programs";

export const ARC_TESTNET_CHAIN_ID = 5_042_002;
export const ARC_TESTNET_CCTP_DOMAIN = 26;

export type ProtocolAddressTag =
  | "APP CALL"
  | "TOKEN"
  | "CCTP V2"
  | "INTERNAL";

export type ProtocolAddressEntry = {
  address: string;
  description: string;
  id: string;
  label: string;
  tag: ProtocolAddressTag;
};

export const ARC_TESTNET_CONTRACTS: readonly ProtocolAddressEntry[] = [
  {
    id: "arc-usdc",
    label: "USDC ERC-20",
    address: "0x3600000000000000000000000000000000000000",
    description: "The 6-decimal destination asset delivered to the recipient.",
    tag: "TOKEN",
  },
  {
    id: "arc-token-messenger-v2",
    label: "TokenMessengerV2",
    address: "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA",
    description: "Routes the attested CCTP message into the Arc mint flow.",
    tag: "CCTP V2",
  },
  {
    id: "arc-message-transmitter-v2",
    label: "MessageTransmitterV2",
    address: "0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275",
    description: "Receives and verifies the message submitted by the forwarder.",
    tag: "CCTP V2",
  },
  {
    id: "arc-token-minter-v2",
    label: "TokenMinterV2",
    address: "0xb43db544E2c27092c107639Ad201b3dEfAbcF192",
    description: "An internal CCTP dependency used by the Arc mint path.",
    tag: "INTERNAL",
  },
] as const;

export function getCctpDomain(chain: ChainDefinition | null) {
  return chain?.cctp?.domain ?? null;
}

export function getSourceProtocolContracts(
  chain: ChainDefinition | null,
): ProtocolAddressEntry[] {
  if (!chain) return [];

  const entries: ProtocolAddressEntry[] = [];
  const isSolana = chain.type === "solana";
  const appKitBridge = chain.kitContracts?.bridge;

  if (chain.usdcAddress) {
    entries.push({
      id: "source-usdc",
      label: isSolana ? "USDC mint" : "USDC ERC-20",
      address: chain.usdcAddress,
      description: isSolana
        ? "The source USDC mint read and transferred by the checkout."
        : "The source token read by the checkout and authorized for the required bridge debit.",
      tag: "TOKEN",
    });
  }

  if (appKitBridge) {
    entries.push({
      id: "source-app-kit-bridge",
      label: isSolana ? "App Kit Bridge program" : "App Kit Bridge",
      address: appKitBridge,
      description: isSolana
        ? "The source program invoked by App Kit for this bridge."
        : "The wallet's bridge call and required USDC allowance target.",
      tag: "APP CALL",
    });
  }

  const cctpV2 = chain.cctp?.contracts.v2;
  if (!cctpV2) return entries;

  if (cctpV2.type === "split") {
    entries.push(
      {
        id: "source-token-messenger-v2",
        label: isSolana ? "TokenMessengerMinterV2 program" : "TokenMessengerV2",
        address: cctpV2.tokenMessenger,
        description: appKitBridge
          ? "Underlying CCTP v2 burn infrastructure reached through App Kit."
          : "The direct CCTP v2 bridge target used when no App Kit Bridge is defined.",
        tag: appKitBridge ? "CCTP V2" : "APP CALL",
      },
      {
        id: "source-message-transmitter-v2",
        label: isSolana ? "MessageTransmitterV2 program" : "MessageTransmitterV2",
        address: cctpV2.messageTransmitter,
        description: "Emits and tracks the cross-chain message that Circle attests.",
        tag: "CCTP V2",
      },
    );
  } else {
    entries.push({
      id: "source-cctp-v2",
      label: "CCTP v2 contract",
      address: cctpV2.contract,
      description: appKitBridge
        ? "The chain's merged CCTP v2 infrastructure reached through App Kit."
        : "The direct bridge target on chains with a merged CCTP v2 deployment.",
      tag: appKitBridge ? "CCTP V2" : "APP CALL",
    });
  }

  return entries;
}
