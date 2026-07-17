# How AnyChain works

AnyChain is a browser-only testnet checkout built on Arc Network™. It moves USDC
from an Arc App Kit-supported source testnet to an explicit recipient on the
fixed Arc Testnet destination. The source wallet signs on the source chain.
Circle's CCTP and Forwarding Service complete the cross-chain delivery without
requiring a destination-wallet connection.

> This project is testnet software. It does not move mainnet assets or real
> money.

## Participants

| Participant | Responsibility |
| --- | --- |
| User wallet | Holds source USDC and gas, approves every source signature |
| AnyChain | Validates input, creates adapters, estimates fees, persists local history, and displays progress |
| Arc App Kit | Executes and resumes the CCTP bridge operation |
| Circle CCTP | Burns source USDC, produces an attestation, and mints destination USDC |
| Forwarding Service | Completes delivery to the explicit Arc recipient without a destination signer |

The application has no database, custody service, private-key endpoint, or user
account system. Transaction history is local to the current browser profile.

## Contracts and programs used

AnyChain does not deploy or own a smart contract. The selected source
network's contract addresses and program IDs come from its installed Arc App
Kit `ChainDefinition`. The fixed Arc destination values are sourced from and
currently match the official Arc contract registry.

The contract panel in the application updates when the source network changes.
It reads these runtime fields:

| Runtime field | Purpose in this route |
| --- | --- |
| `chain.usdcAddress` | Source USDC ERC-20 address or Solana mint |
| `chain.kitContracts.bridge` | Preferred App Kit Bridge call target and EVM allowance spender |
| `chain.cctp.domain` | Source CCTP domain encoded in the cross-chain message |
| `chain.cctp.contracts.v2.tokenMessenger` | Split CCTP v2 burn/mint contract or program |
| `chain.cctp.contracts.v2.messageTransmitter` | Split CCTP v2 message contract or program |
| `chain.cctp.contracts.v2.contract` | Single address used by chains with a merged CCTP v2 deployment |

For a current EVM route, the wallet first calls the source USDC contract to
increase allowance by the required bridge debit for the App Kit Bridge at
`0xC5567a5E3370d4DBfB0540025078e283e36A363d`. The connected wallet then submits
the bridge call orchestrated by App Kit. That bridge reaches the source chain's
CCTP v2 infrastructure with Forwarding Service hook data. The identical address
currently appears in each supported EVM testnet definition, but those are
separate deployments on separate networks. They must still be resolved from
the selected chain.

If a future runtime definition does not provide `kitContracts.bridge`, the
checkout uses the chain's CCTP v2 TokenMessenger or merged contract as the
allowance target. Solana uses program IDs rather than EVM addresses; its current
App Kit Bridge program is
`DFaauJEjmiHkPs1JG89A4p95hDWi9m9SAEERY1LQJiC3`.

### Arc Testnet destination registry

| Component | Address or value | Role |
| --- | --- | --- |
| Chain ID | `5042002` | Fixed Arc Testnet destination |
| CCTP domain | `26` | Destination domain for Arc in the CCTP message |
| USDC ERC-20 | `0x3600000000000000000000000000000000000000` | Six-decimal token delivered to the recipient |
| TokenMessengerV2 | `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA` | Routes the verified CCTP message into the Arc mint path |
| MessageTransmitterV2 | `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275` | Receives the attested message submitted by the forwarder |
| TokenMinterV2 | `0xb43db544E2c27092c107639Ad201b3dEfAbcF192` | Internal CCTP mint dependency; the browser does not call it |

The native gas balance on Arc uses 18-decimal native precision. The USDC ERC-20
interface used for CCTP amounts uses 6 decimals. The checkout reads and displays
those values separately.

### No app-configured Forwarding Service address

`useForwarder: true` adds Forwarding Service hook data to the bridge request.
After Circle attests the CCTP message, its managed off-chain relayer submits the
destination message and completes delivery on Arc. There is no single
project-configured forwarder contract address and no destination wallet signs
this route.

The application does not use App Kit adapter, Gateway Wallet/Minter, Permit2,
Multicall, StableFX, or Paymaster contracts. EIP-5792 wallet batching also does
not imply an on-chain Multicall contract.

Addresses in this document match the current lockfile
(`@circle-fin/app-kit@1.9.0`) and may change after a package upgrade or testnet
redeployment. Runtime chain definitions remain authoritative.

## End-to-end flow

```text
Choose source testnet
        |
Connect the matching EVM or Solana wallet
        |
Read source USDC and native gas balances
        |
Enter amount and Arc EVM recipient
        |
Estimate CCTP, forwarding, and network fees
        |
Create a local history record and App Kit trace ID
        |
approve -> App Kit Bridge burn -> Circle attestation -> forwarder-confirmed Arc mint
        |
Persist the returned BridgeResult and explorer evidence
```

### 1. Resolve supported networks

The selector is a fail-closed intersection of:

1. the 23 source testnets explicitly copied from the Arc supported-blockchains
   documentation;
2. definitions returned by `getSupportedChains("bridge")` in the installed App
   Kit version; and
3. testnet EVM or Solana definitions that contain a USDC address and can be
   adapted to a browser wallet.

Arc Testnet is never presented as a source because it is the fixed destination.
The checkout also verifies that Arc Testnet advertises Forwarding Service
destination support before enabling the route.

### 2. Connect the source wallet

EVM wallets are discovered through EIP-6963, with the injected provider used as
a fallback. The app requests the selected chain and adds it to the wallet when
necessary. Solana sources use the injected Solana provider.

When an EVM account connects and the recipient field is empty, that account is
used as the default Arc recipient. The user can replace it with another Arc EVM
address. A Solana address is never copied into the Arc recipient field.

### 3. Validate funds and quote the transfer

Before estimation, the checkout requires:

- a positive USDC amount with no more than six decimal places;
- a non-zero Arc EVM recipient;
- enough source USDC;
- a positive native gas balance; and
- a compatible connected adapter.

`estimateBridge` must return complete fee and gas rows. An incomplete estimate
does not enable the transfer button.

### 4. Create recovery history before signing

Immediately before `bridge()` is called, the app creates a versioned local
history record. The record contains route details, amount, wallet address,
recipient, chain definitions, timestamps, and a pending result snapshot. The
same 32-character trace ID is passed through `BridgeParams.invocationMeta` so
the App Kit operation and local record can be correlated.

The initial storage write is an execution prerequisite. If local storage is
unavailable, denied, or full, the app does not call `bridge()` or `retryBridge`.
If a later checkpoint cannot be written, the initial pending record remains the
fail-closed reload boundary and the UI tells the user to keep the tab open.

App Kit step events update that record as approve, burn, attestation/reattest,
and mint checkpoints become available. Transaction hashes, explorer URLs, and
EIP-5792 batch identifiers are retained when the SDK supplies them. The final
returned `BridgeResult` replaces the pending snapshot.

History is capped at 25 records. Unfinished records are retained ahead of older
completed records. Completed entries can be cleared without deleting pending or
recoverable state.

## Resume and recovery rules

Arc recommends persisting bridge state, inspecting completed steps, and using
`retryBridge` for retryable failures. AnyChain applies a stricter rule:
recovery must never create a duplicate source burn.

| Saved state | Application behavior |
| --- | --- |
| Full failed `BridgeResult`, classified safe to retry | Reconnect the same source wallet and resume the preserved result |
| Allowance failure before burn evidence | Read live allowance, increase only the exact deficit, then call `retryBridge` |
| Successful burn followed by attestation or mint failure | Call `retryBridge`; never call a new `bridge()` |
| Pending burn, burn transaction hash, batch ID, timeout, or unknown burn error | Block automatic source resubmission and require explorer/status review |
| Unknown or incompatible stored payload | Fail closed and do not pass it to the SDK |
| Browser closed before App Kit returned a full result | Keep available checkpoints for review; do not claim guaranteed automatic resume |

The Resume action is enabled only when all of the following are true:

1. a structurally validated failed `BridgeResult` is stored and the recovery
   classifier marks it resumable;
2. the stored route is still a documented USDC-to-Arc route;
3. the original source chain is still available;
4. the connected wallet matches the stored source account; and
5. the recovery classifier can continue without an unresolved burn.

The app then calls:

```ts
await kit.retryBridge(savedResult, {
  from: sourceAdapter,
});
```

The destination adapter is intentionally omitted because this checkout uses a
forwarder-only Arc destination. App Kit relies on the forwarding/IRIS status for
destination confirmation.

### Allowance repair

An `ERC20: transfer amount exceeds allowance` error does not cause the app to
discard the saved bridge. If the failed burn has no transaction hash, no batch
identifier, and there is no earlier burn evidence, the app:

1. resolves the exact App Kit/CCTP bridge spender;
2. reads `usdc.allowance` from the source chain;
3. calculates `bridge amount + optional custom fee` in six-decimal USDC units;
4. submits `usdc.increaseAllowance` only for the missing amount;
5. waits for one confirmation and then polls until the new allowance is visible;
6. resumes the same `BridgeResult` with `retryBridge`.

It never requests unlimited approval.

### Arbitrary tab termination

App Kit documents recovery from a returned `BridgeResult`; it does not document
a built-in history database or guarantee that event payloads alone can recreate
every result accepted by `retryBridge`. Therefore AnyChain distinguishes:

- **resumable**: a full failed result was saved; and
- **check status**: only a pending snapshot or transaction checkpoint was saved
  before the page stopped.

The second case is restored into the checkout and keeps fresh execution locked
for the route. The app does not manufacture a retry payload, start a fresh
bridge, or promise automatic continuation. This prevents a duplicate burn when
a wallet request was submitted but the browser closed before the SDK could
return its final step.

## EIP-5792 batching

`batchTransactions` is intentionally omitted. According to the App Kit SDK
reference, the default behavior attempts an EIP-5792 `wallet_sendCalls` bundle
for approve and burn when the EVM wallet supports it. Other wallets use the
sequential approve-then-burn path.

A returned `batchId` is evidence of a possibly submitted source operation. It is
stored in history and treated as unresolved until its wallet status is known.

## RPC behavior

`NEXT_PUBLIC_ARC_RPC_URLS` optionally supplies per-chain public RPC overrides.
The configured endpoint is tried first and the installed App Kit endpoints stay
as ordered fallbacks. The full overridden chain definitions are used for wallet
setup, balance reads, estimates, execution, and restored history.

The variable is exposed in the browser bundle and must never contain private
credentials.

## Local storage and privacy

The versioned history document is stored under:

```text
anychain.transfer-history.v1
```

Stored data includes public wallet addresses, amounts, route metadata, step
states, transaction hashes, batch IDs, explorer URLs, and recovery results. It
does not include private keys, seed phrases, wallet signatures, or cookies.

Local storage is origin-, device-, and browser-profile-specific. Localhost,
preview deployments, and the production domain do not share history. Clearing
site data, using another device, or using private browsing can remove or isolate
the history. Production merchant reconciliation would require a separate
backend payment-intent and monitoring service.

## Source map

```text
src/components/checkout.tsx       Checkout UI, adapters, progress, history, resume
src/lib/arc-networks.ts           Documentation-backed source allowlist
src/lib/bridge-recovery.ts        Duplicate-burn-safe recovery classifier
src/lib/transfer-history.ts       Versioned local history validation and persistence
src/lib/rpc-config.ts             Public RPC override resolution
src/lib/validation.ts             Amount and recipient validation
docs/ARCHITECTURE.md              Runtime and security architecture
docs/SUPPORTED_NETWORKS.md        Supported source matrix
docs/TESTING.md                   Automated and wallet-based verification
```

## Official references

- [App Kit SDK reference](https://docs.arc.io/app-kit/references/sdk-reference)
- [Bridge error recovery](https://docs.arc.io/app-kit/references/bridge-error-recovery)
- [Supported blockchains and tokens](https://docs.arc.io/app-kit/references/supported-blockchains)
- [Forwarding Service](https://docs.arc.io/app-kit/tutorials/bridge/use-forwarding-service)
- [Bridge fees](https://docs.arc.io/app-kit/concepts/bridge-fees)
- [Arc Testnet contract addresses](https://docs.arc.io/arc/references/contract-addresses)
- [Circle CCTP contract addresses](https://developers.circle.com/cctp/references/contract-addresses)
- [Circle CCTP Solana programs](https://developers.circle.com/cctp/references/solana-programs)
