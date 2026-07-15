# Testing guide

## Automated checks

Run the complete local quality gate:

```bash
npm run check
```

This runs:

1. `npm run lint` — ESLint and Next.js rules.
2. `npm run test` — Vitest unit tests for the network allowlist, form
   validation, error normalization, bridge recovery decisions, and persistent
   transfer history.
3. `npm run build` — production compilation, type checking, and static rendering.

Run tests in watch mode while developing:

```bash
npx vitest
```

## Browser smoke test

Test at desktop and mobile widths:

- The hero remains compact and the checkout is visible without excessive
  scrolling.
- Every visible sentence is English.
- The selector contains exactly the runtime intersection of the 23 documented
  sources.
- The selector opens by click, Enter, Space, ArrowDown, and ArrowUp.
- Arrow keys, Home, End, and type-ahead move the highlight without changing the
  committed network.
- Enter or Space commits once; Escape cancels; Tab closes the popup.
- The mobile selector opens as a bottom sheet and remains scrollable.
- Focus rings remain visible.
- No text essential to the transfer is rendered below 12px.
- The page has no console errors or horizontal overflow.
- Connecting an EVM wallet fills an empty recipient field with that account and
  still allows the address to be edited.
- Connecting a Solana wallet never copies its base58 address into the Arc EVM
  recipient field.
- The history section renders a clear empty state before the first transfer and
  remains readable at desktop and mobile widths.
- Completed transfers can be cleared without removing unfinished records.

## History and resume tests

The automated history helper suite verifies that:

- a valid pending recovery checkpoint can be serialized and restored;
- Arc step updates and final `BridgeResult` values replace the matching record
  instead of creating duplicates;
- `bigint` values and serializable error details survive a storage round trip;
- corrupt, stale, or structurally incompatible local data is ignored safely;
- only interrupted records with a validated failed result are offered for
  `retryBridge` recovery;
- completed records cannot be resumed;
- unfinished records are retained when the 25-record display cap is applied;
  and
- the installed App Kit Arc and source chain definitions survive validation and
  rehydration.

Browser and funded-wallet testing must also confirm that the checkpoint write
occurs before the first wallet request, a failed storage write blocks both new
and resumed execution, and Resume reconnects the same source wallet and
continues the stored result. A page that closes before App Kit returns enough
recovery data may leave only a pending checkpoint. Reload must restore that
record for status review, lock fresh execution for the route, and never start a
second bridge from it automatically.

## Custom RPC configuration tests

Exercise `NEXT_PUBLIC_ARC_RPC_URLS` with a clean development-server restart
between build-time configuration changes:

- leave the variable unset and verify App Kit public endpoints are used;
- set a valid map such as
  `{"Base_Sepolia":"https://base-sepolia.example"}` and verify that endpoint is
  preferred while the App Kit endpoints remain fallbacks;
- use a documented chain name as a key and verify it resolves to the same chain;
- provide both a chain identifier and name alias for one chain and verify the
  valid identifier value wins;
- provide malformed or non-object JSON and verify the app still loads and uses
  public fallbacks;
- provide a non-string value, non-HTTP URL, empty value, or unknown chain key
  and verify it does not remove any valid fallback;
- configure both an EVM and Solana identifier and verify each source uses only
  its own mapped endpoint; and
- verify estimation and execution receive the full overridden chain definition,
  not only its string identifier.

Do not use a credential in this test that cannot be exposed publicly.
`NEXT_PUBLIC_*` values are visible in the browser bundle.

## Wallet-based testnet test

For a meaningful end-to-end test, use a funded testnet wallet. For each route:

1. Select the source network.
2. Connect the matching wallet and approve a network switch if required.
3. Confirm USDC and gas balances load.
4. Enter a small amount and a valid Arc Testnet EVM recipient.
5. Review fees and confirm the expected Arc amount.
6. Start the transfer and approve the required wallet requests.
7. Verify progress reaches Arc delivery.
8. Open the source and Arc explorer links.

Also test rejection and recovery:

- reject the wallet request before burn and confirm no funds moved;
- interrupt after a completed source step when practical;
- reload and verify only a matching allowlisted USDC-to-Arc transfer is offered
  for recovery;
- reconnect the same source wallet and resume the saved result with
  `retryBridge`;
- simulate `ERC20: transfer amount exceeds allowance` after a successful
  approval and verify the saved `BridgeResult` is preserved;
- for a burn preflight with no transaction hash, batch identifier, or earlier
  burn evidence, verify the app reads the live allowance and requests only the
  exact deficit;
- verify no additional approval is requested when live allowance already covers
  the required source debit;
- verify retry waits for the approval receipt and updated allowance visibility;
- verify retry resumes the saved result only after live allowance is sufficient;
- verify an allowance error never causes the UI to clear recovery state and
  silently call `bridge()` again;
- record an allowance error followed by a successful burn and downstream error,
  then verify the historical allowance failure is ignored;
- verify a successful burn resumes only its downstream steps;
- attach a transaction hash or batch identifier to a failed burn and verify it
  is treated as unresolved rather than repairable;
- simulate a hashless burn timeout or unknown nonce/RPC error and verify it is
  treated as possibly submitted rather than automatically retried; and
- verify a pending or unresolved source transaction directs the tester to its
  explorer record before reapproval, retry, or any new bridge.

## EIP-5792 batching tests

Use one EVM wallet that supports `wallet_sendCalls` and one that does not:

- with a capable wallet, verify approve and burn can be submitted as an
  EIP-5792 batch and that the returned steps record their batch state;
- with an unsupported wallet, verify App Kit uses the sequential
  approve-then-burn flow;
- reject a batch and confirm no new bridge is created automatically;
- exercise a pending or partial batch result and confirm recovery waits for its
  recorded source outcome; and
- after any successful burn, verify recovery resumes attestation or mint only.

Testnet RPCs and faucets are external dependencies. A successful build and unit
suite do not prove live route availability.
