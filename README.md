# ARC AnyChain

ARC AnyChain is a browser-only Next.js checkout for moving testnet USDC from an
Arc App Kit-supported source network to an explicit recipient on the fixed Arc
Testnet destination.

> Testnet only. This project does not move mainnet assets or real money.

**Live application:** [arc-anychain.vercel.app](https://arc-anychain.vercel.app/)

## What it includes

- A fail-closed allowlist of the 23 source testnets documented by Arc App Kit
- A custom, keyboard-accessible source-network selector
- EIP-6963 support for MetaMask, Rabby, and compatible EVM wallets
- Phantom and compatible Solana browser-wallet support
- Source USDC and native gas balance checks
- USDC amount validation with 6-decimal precision
- Arc EVM recipient validation, including zero-address rejection
- The connected EVM account as the default Arc recipient, without locking the field
- CCTP, Forwarding Service, and source gas estimates before transfer
- Live `approve → burn → fetchAttestation → mint` progress
- Forwarder delivery without connecting a destination wallet
- A mandatory versioned browser-local checkpoint before wallet execution
- Cross-session recovery for eligible stored App Kit failures with `retryBridge`
- Step checkpoint persistence for transaction hashes, explorer URLs, and batch IDs
- Safe allowance recovery that preserves the original `BridgeResult` and checks
  live on-chain allowance, topping up only an exact deficit before resuming
- EIP-5792 approve-and-burn batching when the connected EVM wallet supports it,
  with App Kit's sequential fallback for other wallets
- Source and destination explorer links
- Responsive English UI with readable type and reduced-motion support

Unified Balance, swaps, backend services, databases, user accounts, webhooks,
and notifications are intentionally outside this project's scope.

## Quick start

Requirements: Node.js 22+ and npm.

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). Private keys are never
required. Every signature is approved in the user's browser wallet. Custom RPC
configuration is optional, but recommended for reliable testnet use.

## Optional custom RPCs

Set `NEXT_PUBLIC_ARC_RPC_URLS` in `.env.local` to provide a custom endpoint for
one or more App Kit chains:

```dotenv
NEXT_PUBLIC_ARC_RPC_URLS='{"Base_Sepolia":"https://base-sepolia.example","Solana_Devnet":"https://solana-devnet.example"}'
```

The value must be a JSON object. Each key may be an App Kit chain identifier
shown in the source-network table, `Arc_Testnet`, or a documented chain name;
canonical App Kit identifiers are recommended, and numeric EVM chain IDs are
not used. Each value is a non-empty `http://` or `https://` RPC URL. If both an
identifier and a name target the same chain, the valid App Kit identifier wins.
A configured URL is preferred for that chain, while App Kit's public endpoints
remain available as ordered fallbacks. Blank or malformed values, non-object
JSON, unknown keys, and invalid URL entries are ignored without removing the
public fallbacks.

`NEXT_PUBLIC_*` values are included in the browser bundle at build time. Never
put private keys, unrestricted secrets, or server-only credentials in this
variable. Restart the development server after changing `.env.local`; deployed
builds must be rebuilt with the new value.

## Quality checks

```bash
npm run lint
npm run test
npm run build
```

Run all three in sequence:

```bash
npm run check
```

## Supported-network policy

The source selector does not expose every chain known to the SDK. It intersects:

1. The explicit source IDs in `src/lib/arc-networks.ts`, copied from the current
   [Arc App Kit supported-blockchains matrix](https://docs.arc.io/app-kit/references/supported-blockchains).
2. Runtime definitions returned by `getSupportedChains("bridge")` from the
   installed App Kit version.
3. Browser-wallet-compatible EVM or Solana definitions with a USDC address.

Arc Testnet is excluded from the source list because it is the fixed destination.
See [Supported networks](docs/SUPPORTED_NETWORKS.md) for the complete list and
maintenance procedure.

## Transfer flow

1. Select a documented source testnet.
2. Connect the matching EVM or Solana browser wallet.
3. Read the wallet's USDC and native gas balances.
4. Enter a USDC amount and Arc recipient address.
5. Request an App Kit fee estimate.
6. Start the bridge after every fee row and balance check succeeds.
7. Follow approval, burn, attestation, and Arc mint progress in place.
8. Save every returned result and public transaction checkpoint in local history.
9. Resume a recoverable failed transfer from its saved `BridgeResult` with the
   same source wallet.

Forwarding Service signs the destination operation, so a mint transaction hash
may not always be returned. In that case, the UI links to the recipient on
ArcScan.

## Safe bridge recovery

The checkout requires a successful local history write before requesting a
wallet transaction. If browser storage is unavailable or full, execution is
blocked. App Kit step events add public checkpoints to that record, and a
returned `BridgeResult` becomes the source of truth for recovery. If a later
history update fails, the UI warns the user to keep the tab open. The app never
clears a saved result merely because an ERC-20 allowance error was reported.

- An allowance error after approval can be caused by delayed RPC state
  propagation. The app reads the live source-chain allowance before offering a
  retry.
- When an allowance preflight fails before any burn was submitted, the app tops
  up only the difference between the live allowance and the required source
  debit. It waits for the approval receipt and for the updated allowance to
  become visible, then calls `retryBridge` with the preserved result rather
  than creating a second bridge.
- A successful or unresolved burn is never followed by a new `bridge()` call.
  Recovery continues from attestation or mint after the source transaction is
  confirmed.
- A pending burn, or a failed burn carrying a transaction or batch identifier,
  is treated as unresolved and must be checked on the source explorer before
  another source action is taken.
- A burn timeout or unknown burn error is also treated as possibly submitted,
  even when the wallet or RPC did not return a transaction hash.

App Kit supports `retryBridge` for eligible returned failures; it does not
guarantee recovery from an arbitrary browser termination before `bridge()`
settles. A record with only partial checkpoints is restored as **Check status**,
locks fresh execution for that route, and is never converted into a new bridge
automatically. See [How it works](docs/HOW_IT_WORKS.md) for the complete state
table.

History belongs to the current web origin. Local development, Vercel preview
deployments, and the production domain each have separate browser storage.

The required allowance is the bridge amount plus any custom fee. CCTP Fast
Transfer and Forwarding Service fees are deducted from the transfer or
destination mint and are not added to the source allowance. This checkout does
not configure a custom fee and does not request unlimited token approval.

## Project map

```text
src/app/layout.tsx             Metadata, fonts, and root language
src/app/page.tsx               App Router page
src/app/globals.css            Visual system and responsive layout
src/components/checkout.tsx    Wallet, estimate, bridge, recovery, and UI state
src/lib/arc-networks.ts        Documented source-network allowlist
src/lib/bridge-recovery.ts     Pure recovery-safety classifier
src/lib/transfer-history.ts    Versioned local history and validation
src/lib/rpc-config.ts          Optional public RPC override parsing
src/lib/validation.ts          Pure amount and recipient validation
src/lib/*.test.ts              Vitest unit tests
docs/ARCHITECTURE.md           Runtime and state design
docs/HOW_IT_WORKS.md           End-to-end flow, history, and resume behavior
docs/SUPPORTED_NETWORKS.md     Network source of truth and update process
docs/TESTING.md                Automated and wallet-based test procedures
```

## Documentation

- [How it works](docs/HOW_IT_WORKS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Supported networks](docs/SUPPORTED_NETWORKS.md)
- [Testing guide](docs/TESTING.md)
- [Arc App Kit Bridge](https://docs.arc.io/app-kit/bridge)
- [Arc supported blockchains and tokens](https://docs.arc.io/app-kit/references/supported-blockchains)
- [Forwarding Service](https://docs.arc.io/app-kit/tutorials/bridge/use-forwarding-service)
- [Bridge fees](https://docs.arc.io/app-kit/concepts/bridge-fees)
- [App Kit SDK reference](https://docs.arc.io/app-kit/references/sdk-reference)
- [Bridge error recovery](https://docs.arc.io/app-kit/references/bridge-error-recovery)
- [Connect to Arc Testnet](https://docs.arc.io/arc/references/connect-to-arc)

## Deployment

The production project is deployed on Vercel from this repository. The default
configuration requires no server-side secret. Optional public RPC overrides can
be configured with `NEXT_PUBLIC_ARC_RPC_URLS` in the Vercel project settings and
require a new build.

```bash
npm run check
npx vercel@latest --prod
```

The CLI command requires an authenticated Vercel account with access to the
project. Git-based Vercel deployments can use the same repository without this
local command.
