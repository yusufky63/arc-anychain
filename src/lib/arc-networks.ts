export const ARC_SUPPORTED_NETWORKS_URL =
  "https://docs.arc.io/app-kit/references/supported-blockchains";

/**
 * Testnet sources marked as Bridge-supported in Arc's App Kit support matrix.
 * Arc Testnet is intentionally omitted because it is the fixed destination.
 *
 * The UI intersects this allowlist with getSupportedChains("bridge") so a
 * documented network is only exposed when the installed SDK can supply its
 * runtime chain definition.
 */
export const ARC_SUPPORTED_SOURCE_NETWORKS = [
  { id: "Arbitrum_Sepolia", label: "Arbitrum Sepolia" },
  { id: "Avalanche_Fuji", label: "Avalanche Fuji" },
  { id: "Base_Sepolia", label: "Base Sepolia" },
  { id: "Codex_Testnet", label: "Codex Testnet" },
  { id: "Cronos_Testnet", label: "Cronos Testnet" },
  { id: "Edge_Testnet", label: "EDGE Testnet" },
  { id: "Ethereum_Sepolia", label: "Ethereum Sepolia" },
  { id: "HyperEVM_Testnet", label: "HyperEVM Testnet" },
  { id: "Injective_Testnet", label: "Injective Testnet" },
  { id: "Ink_Testnet", label: "Ink Testnet" },
  { id: "Linea_Sepolia", label: "Linea Sepolia" },
  { id: "Monad_Testnet", label: "Monad Testnet" },
  { id: "Morph_Testnet", label: "Morph Testnet" },
  { id: "Optimism_Sepolia", label: "OP Sepolia" },
  { id: "Pharos_Testnet", label: "Pharos Atlantic" },
  { id: "Plume_Testnet", label: "Plume Testnet" },
  { id: "Polygon_Amoy_Testnet", label: "Polygon PoS Amoy" },
  { id: "Sei_Testnet", label: "Sei Testnet" },
  { id: "Solana_Devnet", label: "Solana Devnet" },
  { id: "Sonic_Testnet", label: "Sonic Testnet" },
  { id: "Unichain_Sepolia", label: "Unichain Sepolia" },
  { id: "World_Chain_Sepolia", label: "World Chain Sepolia" },
  { id: "XDC_Apothem", label: "XDC Apothem" },
] as const;

export type ArcSupportedSourceNetworkId =
  (typeof ARC_SUPPORTED_SOURCE_NETWORKS)[number]["id"];

const supportedIds = new Set<string>(
  ARC_SUPPORTED_SOURCE_NETWORKS.map((network) => network.id),
);

const supportedLabels = new Map<string, string>(
  ARC_SUPPORTED_SOURCE_NETWORKS.map((network) => [network.id, network.label]),
);

export function isArcSupportedSourceNetwork(id: string) {
  return supportedIds.has(id);
}
export function getArcSupportedNetworkLabel(
  id: string,
  fallback = "Unknown network",
) {
  return supportedLabels.get(id) ?? fallback;
}
