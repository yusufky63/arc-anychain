import type { ChainDefinition } from "@circle-fin/app-kit";

/**
 * Public RPC variables are embedded into the browser bundle by Next.js.
 * Do not put secret provider credentials in these values.
 */
export const ARC_RPC_CHAINS = {
  Arbitrum_Sepolia: {
    names: ["Arbitrum Sepolia", "Arbitrum Sepolia Testnet"],
  },
  Arc_Testnet: {
    names: ["Arc Testnet", "ArcTestnet"],
  },
  Avalanche_Fuji: {
    names: ["Avalanche Fuji", "Avalanche Fuji Testnet"],
  },
  Base_Sepolia: {
    names: ["Base Sepolia", "Base Sepolia Testnet"],
  },
  Codex_Testnet: {
    names: ["Codex Testnet"],
  },
  Cronos_Testnet: {
    names: ["Cronos Testnet"],
  },
  Edge_Testnet: {
    names: ["EDGE Testnet", "Edge Testnet"],
  },
  Ethereum_Sepolia: {
    names: ["Ethereum Sepolia", "Ethereum Sepolia Testnet"],
  },
  HyperEVM_Testnet: {
    names: ["HyperEVM Testnet", "HyperEVM Test Network"],
  },
  Injective_Testnet: {
    names: ["Injective Testnet"],
  },
  Ink_Testnet: {
    names: ["Ink Testnet", "Ink Sepolia", "Ink Sepolia Testnet"],
  },
  Linea_Sepolia: {
    names: ["Linea Sepolia", "Linea Sepolia Testnet"],
  },
  Monad_Testnet: {
    names: ["Monad Testnet"],
  },
  Morph_Testnet: {
    names: ["Morph Testnet", "Morph Hoodi", "Morph Hoodi Testnet"],
  },
  Optimism_Sepolia: {
    names: ["OP Sepolia", "Optimism Sepolia", "Optimism Sepolia Testnet"],
  },
  Pharos_Testnet: {
    names: ["Pharos Atlantic", "Pharos Atlantic Testnet"],
  },
  Plume_Testnet: {
    names: ["Plume Testnet", "Plume Test Network"],
  },
  Polygon_Amoy_Testnet: {
    names: ["Polygon PoS Amoy", "Polygon Amoy", "Polygon Amoy Testnet"],
  },
  Sei_Testnet: {
    names: ["Sei Testnet", "Sei Test Network"],
  },
  Solana_Devnet: {
    names: ["Solana Devnet", "Solana Development Network"],
  },
  Sonic_Testnet: {
    names: ["Sonic Testnet"],
  },
  Unichain_Sepolia: {
    names: ["Unichain Sepolia", "Unichain Sepolia Testnet"],
  },
  World_Chain_Sepolia: {
    names: ["World Chain Sepolia"],
  },
  XDC_Apothem: {
    names: ["XDC Apothem", "Apothem Network"],
  },
} as const;

export const ARC_RPC_ENV_NAME = "NEXT_PUBLIC_ARC_RPC_URLS" as const;
export type ArcRpcChainId = keyof typeof ARC_RPC_CHAINS;
export type RpcEnvironmentValues = Readonly<Record<string, unknown>>;
export type RpcOverrideMap = Partial<Record<ArcRpcChainId, string>>;
export type RpcChainReference =
  | string
  | Pick<ChainDefinition, "chain" | "name" | "title">;

export const ARC_RPC_CHAIN_IDS = Object.freeze(
  Object.keys(ARC_RPC_CHAINS) as ArcRpcChainId[],
);

function normalizeChainReference(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function getValidRpcUrl(value: unknown) {
  if (typeof value !== "string") return undefined;
  const candidate = value.trim();
  if (!candidate) return undefined;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return undefined;
    }
    return candidate;
  } catch {
    return undefined;
  }
}

const chainIdByAlias = new Map<string, ArcRpcChainId>();
for (const chainId of ARC_RPC_CHAIN_IDS) {
  chainIdByAlias.set(normalizeChainReference(chainId), chainId);
  for (const name of ARC_RPC_CHAINS[chainId].names) {
    chainIdByAlias.set(normalizeChainReference(name), chainId);
  }
}

export function buildRpcOverrideMap(values: RpcEnvironmentValues) {
  const overrides: RpcOverrideMap = {};

  // Accept human-readable documented names, then let canonical App Kit IDs
  // take precedence when both forms configure the same chain.
  for (const [reference, value] of Object.entries(values)) {
    if (reference in ARC_RPC_CHAINS) continue;

    const chainId = resolveArcRpcChainId(reference);
    const rpcUrl = getValidRpcUrl(value);
    if (chainId && rpcUrl) overrides[chainId] = rpcUrl;
  }

  for (const chainId of ARC_RPC_CHAIN_IDS) {
    const rpcUrl = getValidRpcUrl(values[chainId]);
    if (rpcUrl) overrides[chainId] = rpcUrl;
  }

  return overrides;
}

export function parseRpcOverrideJson(value: string | null | undefined) {
  if (!value?.trim()) return {};

  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return {};
    }

    return buildRpcOverrideMap(parsed as RpcEnvironmentValues);
  } catch {
    return {};
  }
}

// Keep this as a direct property reference so Next.js can inline it into
// client bundles. Dynamic process.env[variableName] access is not supported.
export const PUBLIC_RPC_OVERRIDES = parseRpcOverrideJson(
  process.env.NEXT_PUBLIC_ARC_RPC_URLS,
);

export function resolveArcRpcChainId(reference: RpcChainReference) {
  const candidates =
    typeof reference === "string"
      ? [reference]
      : [String(reference.chain), reference.name, reference.title];

  for (const candidate of candidates) {
    if (!candidate) continue;
    const chainId = chainIdByAlias.get(normalizeChainReference(candidate));
    if (chainId) return chainId;
  }

  return undefined;
}

export function getConfiguredRpcUrl(
  reference: RpcChainReference,
  overrides: RpcOverrideMap = PUBLIC_RPC_OVERRIDES,
) {
  const chainId = resolveArcRpcChainId(reference);
  return chainId ? overrides[chainId] : undefined;
}

/**
 * Makes a configured endpoint primary while retaining App Kit's endpoints as
 * fallbacks. Unconfigured or invalid entries leave the SDK object untouched.
 */
export function applyRpcOverrides<TChain extends ChainDefinition>(
  chains: readonly TChain[],
  overrides: RpcOverrideMap = PUBLIC_RPC_OVERRIDES,
) {
  return chains.map((chain) => {
    const rpcUrl = getConfiguredRpcUrl(chain, overrides);
    if (!rpcUrl || chain.rpcEndpoints[0] === rpcUrl) return chain;

    return {
      ...chain,
      rpcEndpoints: [
        rpcUrl,
        ...chain.rpcEndpoints.filter((endpoint) => endpoint !== rpcUrl),
      ],
    } as TChain;
  });
}
