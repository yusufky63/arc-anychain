# Supported source networks

The source selector is based on the testnet rows marked **Bridge** in the
[Arc App Kit supported-blockchains matrix](https://docs.arc.io/app-kit/references/supported-blockchains).
Arc Testnet is the fixed destination and is therefore not a source option.

| Display name | App Kit identifier | Wallet type |
| --- | --- | --- |
| Arbitrum Sepolia | `Arbitrum_Sepolia` | EVM |
| Avalanche Fuji | `Avalanche_Fuji` | EVM |
| Base Sepolia | `Base_Sepolia` | EVM |
| Codex Testnet | `Codex_Testnet` | EVM |
| Cronos Testnet | `Cronos_Testnet` | EVM |
| EDGE Testnet | `Edge_Testnet` | EVM |
| Ethereum Sepolia | `Ethereum_Sepolia` | EVM |
| HyperEVM Testnet | `HyperEVM_Testnet` | EVM |
| Injective Testnet | `Injective_Testnet` | EVM |
| Ink Testnet | `Ink_Testnet` | EVM |
| Linea Sepolia | `Linea_Sepolia` | EVM |
| Monad Testnet | `Monad_Testnet` | EVM |
| Morph Testnet | `Morph_Testnet` | EVM |
| OP Sepolia | `Optimism_Sepolia` | EVM |
| Pharos Atlantic | `Pharos_Testnet` | EVM |
| Plume Testnet | `Plume_Testnet` | EVM |
| Polygon PoS Amoy | `Polygon_Amoy_Testnet` | EVM |
| Sei Testnet | `Sei_Testnet` | EVM |
| Solana Devnet | `Solana_Devnet` | Solana |
| Sonic Testnet | `Sonic_Testnet` | EVM |
| Unichain Sepolia | `Unichain_Sepolia` | EVM |
| World Chain Sepolia | `World_Chain_Sepolia` | EVM |
| XDC Apothem | `XDC_Apothem` | EVM |

## Custom RPC keys

The values in the **App Kit identifier** column are the recommended canonical
keys for the optional `NEXT_PUBLIC_ARC_RPC_URLS` JSON map. Documented chain
names are also accepted. If both forms target the same chain, a valid canonical
identifier takes precedence. For example:

```dotenv
NEXT_PUBLIC_ARC_RPC_URLS='{"Base_Sepolia":"https://base-sepolia.example","Solana_Devnet":"https://solana-devnet.example"}'
```

`Arc_Testnet` is also accepted for the fixed destination. These are App Kit
identifiers, not numeric EVM chain IDs. Unknown keys and invalid entries do not
replace the public RPC endpoints supplied by App Kit. Because this is a
`NEXT_PUBLIC_*` setting, its contents are visible to every browser user and
must not contain secrets.

## Why the list is explicit

The SDK's general blockchain enum includes networks that may not support the
Bridge capability. Conversely, Arc documentation and a locally installed SDK
can briefly differ during a release. The app therefore requires both explicit
documentation approval and a compatible runtime chain definition.

`estimateBridge` remains the final route and liveness check. Being present in a
capability matrix does not guarantee that a third-party RPC or testnet faucet is
available at every moment.

## Updating the list

1. Review the live Arc support matrix.
2. Update `ARC_SUPPORTED_SOURCE_NETWORKS` in `src/lib/arc-networks.ts`.
3. Update `ARC_RPC_CHAINS` in `src/lib/rpc-config.ts` so canonical identifiers
   and documented names resolve to the same custom RPC entry.
4. Keep the display label aligned with the matrix, including identifier
   exceptions such as `Edge_Testnet`, `Optimism_Sepolia`, and
   `Polygon_Amoy_Testnet`.
5. Update the table above.
6. Update the expected count and RPC resolution tests.
7. Run `npm run check`.
8. Test a funded estimate and a small bridge on every newly added route.

Last reviewed against the Arc documentation: July 15, 2026.
