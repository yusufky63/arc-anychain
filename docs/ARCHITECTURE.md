# Architecture

## Overview

AnyChain is a client-side App Router application built on Arc Network™. It does
not have an API, database, private-key service, or destination-wallet session.
The connected source wallet signs all source-chain operations, while Circle's
Forwarding Service delivers USDC to the supplied Arc Testnet recipient.

## Runtime boundaries

- `src/app/page.tsx` renders the checkout client component.
- `src/components/checkout.tsx` owns wallet discovery, balances, estimates,
  bridge progress, retry state, and the custom network selector.
- `src/components/how-it-works.tsx` renders the source-aware protocol and
  contract registry shown on the application page.
- `src/lib/arc-networks.ts` defines the documentation-backed product allowlist.
- `src/lib/bridge-recovery.ts` makes pure, step-aware recovery decisions.
- `src/lib/protocol-contracts.ts` maps App Kit runtime definitions and the
  official Arc Testnet registry into user-facing contract roles.
- `src/lib/transfer-history.ts` validates, caps, and persists versioned local
  transfer records and full retry payloads.
- `src/lib/rpc-config.ts` validates optional public RPC overrides and preserves
  App Kit endpoint fallbacks.
- `src/lib/validation.ts` contains deterministic form validation.
- App Kit and the wallet adapters are initialized lazily in the browser.

## Network resolution

The UI uses a three-part guard:

```text
Arc documentation allowlist
          ∩
getSupportedChains("bridge") from the installed SDK
          ∩
EVM/Solana + testnet + USDC runtime requirements
```

This prevents a newly added SDK enum or chain definition from becoming a
checkout option without an explicit documentation review. It also prevents a
documented chain from appearing when the installed SDK cannot provide its
runtime contracts, RPC endpoints, or token address.

Arc Testnet must advertise Forwarding Service destination support before the
checkout becomes usable.

## Contract resolution

The project deploys no custom contract. Source USDC, the preferred App Kit
Bridge target, CCTP domain, and split or merged CCTP v2 contracts are read from
the selected runtime `ChainDefinition`. The contract panel therefore changes
with the source selector and remains compatible with Solana program IDs.

For current EVM definitions, `kitContracts.bridge` is both the direct bridge
call target and exact USDC allowance spender. The underlying TokenMessengerV2
and MessageTransmitterV2 entries are protocol infrastructure rather than
additional direct wallet calls. The Forwarding Service is a managed off-chain
relayer and has no project-configured contract address.

Arc Testnet's destination registry is explicit and documentation-backed:
USDC `0x3600000000000000000000000000000000000000`, CCTP domain `26`,
TokenMessengerV2 `0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA`, and
MessageTransmitterV2 `0xE737e5cEBEEBa77EFE34D4aa090756590b1CE275`.
The current addresses and runtime package version are recorded in
`docs/HOW_IT_WORKS.md`.

## RPC resolution

Custom RPC configuration is optional and browser-side. At build time the app
reads `NEXT_PUBLIC_ARC_RPC_URLS` as a JSON object. Keys may be canonical App Kit
chain identifiers (recommended) or documented chain names, and values must be
non-empty `http://` or `https://` endpoints. For example:

```dotenv
NEXT_PUBLIC_ARC_RPC_URLS='{"Base_Sepolia":"https://base-sepolia.example","Solana_Devnet":"https://solana-devnet.example"}'
```

Endpoint precedence for each chain is:

1. a valid custom URL for that chain, with the canonical App Kit identifier
   winning if both it and a name alias are present;
2. the public endpoints in the installed App Kit chain definition.

Unset, blank, malformed, or non-object JSON is ignored. Unknown keys,
non-string values, and invalid or non-HTTP(S) URLs are ignored entry by entry.
The App Kit endpoints remain available, so a configuration error must never
leave a supported chain without its documented fallback endpoints.

RPC overrides are applied to the full chain definitions returned by
`getSupportedChains("bridge")`. Those overridden objects are reused for wallet
network setup, public reads, and the `from` and `to` bridge contexts. Passing
only a chain identifier to App Kit would make the SDK resolve its original
definition again and lose the custom endpoint.

Next.js exposes every `NEXT_PUBLIC_*` value to the browser and inlines it during
the build. The map must therefore contain no private keys or server-only
secrets, and any change requires a development-server restart or a new deployed
build.

## Wallet adapters

### EVM

The app discovers EIP-6963 providers, prefers MetaMask and Rabby when present,
requests an account, switches or adds the selected testnet, and creates a Viem
App Kit adapter from the provider.

### Solana

The app adapts the injected Solana provider to the interface expected by
`@circle-fin/adapter-solana-kit`. The source cluster comes from the selected
App Kit chain definition.

Changing between EVM and Solana sources disconnects the incompatible adapter.
Changing between EVM sources keeps the wallet and requests a chain switch.

When an EVM wallet connects and the recipient field is still empty, its account
address becomes the default Arc recipient. The field remains editable. Solana
addresses are never copied into the recipient field because Arc requires an EVM
address.

## Quote and transfer state

The checkout uses six phases:

```text
idle → estimating → ready → bridging → success
  └───────────────────────────────→ error
```

A transfer is enabled only when:

- the source chain and adapter exist;
- amount and recipient validation pass;
- source balances loaded without error;
- the wallet holds enough USDC;
- every fee estimate is complete; and
- the estimated source gas requirement is available.

The expected Arc amount subtracts provider and forwarder fees from the bridge
amount. App Kit fees are not subtracted because they are added to the source
debit rather than deducted from the destination amount.

## Progress, history, and recovery

App Kit events update four visible steps: approve, burn, attestation, and mint.
Before a new bridge starts, the app creates a pending local history record and
passes its 32-character ID through `BridgeParams.invocationMeta.traceId`.
Approve, burn, attestation, and mint events add step snapshots to the active
record. Returned `BridgeResult` data replaces the pending snapshot and is
serialized with bigint- and Error-safe handling.

The versioned history parser treats local storage as untrusted input. It checks
record timestamps, chain definitions, route addresses, App Kit result and step
states, the expected CCTPv2 provider, the forwarder-only destination, the
absence of unsupported custom bridge configuration, and optional transaction
fields. Invalid records are dropped rather than passed to App Kit. The list is
capped at 25 entries and prioritizes unfinished records over older completed
entries.

Recovery data is accepted only when its source remains allowlisted, its token
is USDC, and its destination is Arc Testnet. Stored chain definitions are
rehydrated from the current runtime definitions so custom RPC overrides and the
installed SDK metadata remain current. A retry requires the same source wallet
adapter.

The saved result remains the recovery source of truth for every failure,
including `ERC20: transfer amount exceeds allowance`. The app does not delete
the result and does not call `bridge()` again simply to obtain another approval.
An allowance revert immediately after a confirmed approval can be an RPC state
propagation delay rather than a genuinely undersized approval.

Only the final recorded error step is treated as the active failure. A
historical allowance error is ignored when a later burn or downstream step has
already replaced it.

Allowance recovery follows these invariants:

1. Inspect the saved steps and preserve all successful transaction hashes.
2. Classify an allowance preflight as repairable only when the latest burn step
   has no transaction hash or batch identifier and no earlier burn evidence
   exists.
3. For that repairable case, read the allowance for the same owner and bridge
   spender, calculate the required source debit, and top up only the exact
   deficit. Wait for the approval receipt and for the updated allowance to
   become visible, then resume the preserved result with `retryBridge`.
4. Treat a pending burn, or a burn error with a transaction hash or batch
   identifier, as unresolved. Verify it on the source explorer and do not
   reapprove or submit another source operation while its outcome is unknown.
5. If the burn succeeded, never start a new bridge. Continue only with
   attestation or mint recovery from the saved result.

Only a full failed `BridgeResult` accepted by the recovery classifier is
resumable. A pending record captured before an arbitrary tab termination is not
automatically promoted to a retry payload. App Kit does not document event
snapshots as a complete replacement for a returned result, and the browser may
have stopped after wallet submission but before the final event was persisted.
Such entries are restored as status evidence and lock fresh execution for the
route, while automatic source resubmission stays blocked.

The first history write is mandatory. A new bridge or retry does not reach the
wallet unless that checkpoint is saved successfully. Later storage failures are
reported while the initial pending record continues to provide a fail-closed
reload state.

The required allowance is the bridge amount plus an App Kit custom fee, when
one is configured. CCTP Fast Transfer fees are deducted from the bridge amount,
and Forwarding Service fees are deducted from the destination mint. They do not
increase the source approval requirement. AnyChain does not configure a
custom fee and does not use unlimited approvals.

## Approve and burn batching

For EVM sources, App Kit attempts to batch approve and burn through EIP-5792
`wallet_sendCalls` when batching is enabled and the wallet supports it. A wallet
without that capability follows App Kit's sequential approve-then-burn path.
AnyChain leaves `batchTransactions` unset so the SDK's documented default
can make that capability decision; it does not force sequential execution.

Batch status is still interpreted through the returned `BridgeResult`; the UI
does not assume that both calls succeeded merely because the wallet accepted a
batch request. A partial, pending, or ambiguous batch must be resolved from its
recorded steps before recovery. The same no-duplicate-burn rule applies to both
batched and sequential execution.

## Selector accessibility

The network selector follows the select-only combobox pattern:

- the trigger exposes `role="combobox"`, `aria-expanded`, `aria-controls`, and
  `aria-activedescendant`;
- the popup exposes `role="listbox"` and `role="option"` rows;
- arrow keys, Home, End, Enter, Space, Escape, Tab, pointer selection, outside
  click, and type-ahead navigation are handled;
- highlighted and committed selections remain separate until confirmation; and
- focus stays on and returns to the trigger.

## Security model

- No private key is accepted, stored, or transmitted by the app.
- No backend custody exists.
- Recipient and amount validation happens before estimation.
- The zero address is rejected.
- Incomplete estimates keep the transfer action disabled.
- Failed bridge state is preserved until its source transactions are resolved.
- The app never requests an unlimited USDC allowance.
- This is testnet software and has not been audited for mainnet use.

## References

- [App Kit SDK reference](https://docs.arc.io/app-kit/references/sdk-reference)
- [Bridge error recovery](https://docs.arc.io/app-kit/references/bridge-error-recovery)
- [Bridge fee behavior](https://docs.arc.io/app-kit/concepts/bridge-fees)
- [Arc Testnet contract addresses](https://docs.arc.io/arc/references/contract-addresses)
- [Circle CCTP contract addresses](https://developers.circle.com/cctp/references/contract-addresses)
