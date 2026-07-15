"use client";

import type { ChainDefinition } from "@circle-fin/app-kit";
import {
  Check,
  CircleDot,
  Copy,
  ExternalLink,
  FileCode2,
  LockKeyhole,
  Radio,
  Wallet,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getArcSupportedNetworkLabel } from "@/lib/arc-networks";
import {
  ARC_CONTRACT_ADDRESSES_URL,
  ARC_TESTNET_CHAIN_ID,
  ARC_TESTNET_CONTRACTS,
  ARC_TESTNET_CCTP_DOMAIN,
  CIRCLE_CCTP_ADDRESSES_URL,
  CIRCLE_SOLANA_PROGRAMS_URL,
  getCctpDomain,
  getSourceProtocolContracts,
  type ProtocolAddressEntry,
} from "@/lib/protocol-contracts";

type HowItWorksProps = {
  emptySourceMessage?: string;
  sourceChain: ChainDefinition | null;
};

const FLOW_STEPS = [
  {
    title: "Connect & quote",
    description:
      "Read source USDC and gas, validate the Arc recipient, then show every estimated fee before signing.",
    icon: Wallet,
  },
  {
    title: "Authorize this transfer",
    description:
      "EVM wallets increase USDC allowance by the required bridge debit—never an unlimited amount. Solana invokes its bridge program.",
    icon: LockKeyhole,
  },
  {
    title: "Burn & attest",
    description:
      "App Kit starts the CCTP v2 burn. Circle observes the source message and produces its attestation.",
    icon: Radio,
  },
  {
    title: "Mint & forward",
    description:
      "Circle's Forwarding Service submits the Arc message and delivers USDC without a destination-wallet signature.",
    icon: CircleDot,
  },
] as const;

function ContractGroup({
  copiedId,
  domain,
  emptyMessage,
  entries,
  label,
  onCopy,
  subtitle,
}: {
  copiedId: string | null;
  domain: number | null;
  emptyMessage: string;
  entries: readonly ProtocolAddressEntry[];
  label: string;
  onCopy: (entry: ProtocolAddressEntry, scope: string) => void;
  subtitle: string;
}) {
  return (
    <article className="contract-card">
      <div className="contract-card-heading">
        <div>
          <span>{subtitle}</span>
          <h4>{label}</h4>
        </div>
        <span className="domain-chip">
          CCTP DOMAIN <strong>{domain ?? "—"}</strong>
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="contract-loading">{emptyMessage}</div>
      ) : (
        <dl className="contract-list">
          {entries.map((entry) => (
            <div className="contract-row" key={entry.id}>
              <dt>
                <span>{entry.label}</span>
                <small>{entry.tag}</small>
              </dt>
              <dd>
                <div className="contract-address-line">
                  <code dir="ltr" title={entry.address}>
                    {entry.address}
                  </code>
                  <button
                    aria-label={`Copy ${label} ${entry.label} address`}
                    onClick={() => onCopy(entry, label)}
                    title={`Copy ${entry.label}`}
                    type="button"
                  >
                    {copiedId === entry.id ? <Check size={15} /> : <Copy size={15} />}
                  </button>
                </div>
                <p>{entry.description}</p>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </article>
  );
}

export function HowItWorks({
  emptySourceMessage = "Resolving App Kit source contract metadata…",
  sourceChain,
}: HowItWorksProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copyStatus, setCopyStatus] = useState("");
  const [routeStatus, setRouteStatus] = useState("");
  const copyResetTimer = useRef<number | null>(null);
  const previousSourceId = useRef<string | null>(null);
  const sourceContracts = getSourceProtocolContracts(sourceChain);
  const sourceName = sourceChain
    ? getArcSupportedNetworkLabel(
        String(sourceChain.chain),
        sourceChain.title ?? sourceChain.name,
      )
    : "Source network";

  useEffect(
    () => () => {
      if (copyResetTimer.current !== null) {
        window.clearTimeout(copyResetTimer.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!sourceChain) return;
    const sourceId = String(sourceChain.chain);
    if (
      previousSourceId.current !== null &&
      previousSourceId.current !== sourceId
    ) {
      setRouteStatus(`Contract details updated for ${sourceName}.`);
    }
    previousSourceId.current = sourceId;
  }, [sourceChain, sourceName]);

  async function copyAddress(entry: ProtocolAddressEntry, scope: string) {
    setRouteStatus("");
    try {
      await navigator.clipboard.writeText(entry.address);
      setCopiedId(entry.id);
      setCopyStatus(`${scope} ${entry.label} address copied.`);
      if (copyResetTimer.current !== null) {
        window.clearTimeout(copyResetTimer.current);
      }
      copyResetTimer.current = window.setTimeout(() => {
        setCopiedId(null);
        setCopyStatus("");
        copyResetTimer.current = null;
      }, 1_600);
    } catch {
      setCopiedId(null);
      setCopyStatus(`Could not copy the ${scope} ${entry.label} address.`);
    }
  }

  return (
    <section
      aria-labelledby="how-it-works-title"
      className="protocol-section"
      id="how-it-works"
    >
      <div className="protocol-heading">
        <span className="protocol-heading-icon" aria-hidden="true">
          <FileCode2 size={20} />
        </span>
        <div>
          <p className="section-kicker">PROTOCOL & CONTRACTS</p>
          <h2 id="how-it-works-title">How your USDC reaches Arc</h2>
          <p>
            ARC AnyChain orchestrates Circle CCTP v2 through Arc App Kit. Your
            wallet signs on the selected source; Circle completes the Arc side.
          </p>
        </div>
      </div>

      <ol className="protocol-steps" role="list">
        {FLOW_STEPS.map((step, index) => {
          const Icon = step.icon;
          return (
            <li key={step.title}>
              <div className="protocol-step-topline">
                <span className="protocol-step-icon" aria-hidden="true">
                  <Icon size={17} />
                </span>
                <span aria-hidden="true" className="protocol-step-index">
                  0{index + 1}
                </span>
              </div>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
            </li>
          );
        })}
      </ol>

      <div className="contract-registry">
        <div className="contract-registry-heading">
          <div>
            <p className="section-kicker">CURRENT ROUTE REGISTRY</p>
            <h3>Contracts for this route</h3>
            <p>
              {sourceName} <span>→</span> Arc Testnet · Runtime source metadata +
              official Arc registry
            </p>
          </div>
          <span className="no-custom-contract">
            <Check size={14} /> NO APP-OWNED CONTRACT
          </span>
        </div>

        <div className="contract-grid">
          <ContractGroup
            copiedId={copiedId}
            domain={getCctpDomain(sourceChain)}
            emptyMessage={emptySourceMessage}
            entries={sourceContracts}
            label={sourceName}
            onCopy={(entry, scope) => void copyAddress(entry, scope)}
            subtitle="SELECTED SOURCE"
          />
          <ContractGroup
            copiedId={copiedId}
            domain={ARC_TESTNET_CCTP_DOMAIN}
            emptyMessage="The Arc destination registry is unavailable."
            entries={ARC_TESTNET_CONTRACTS}
            label="Arc Testnet"
            onCopy={(entry, scope) => void copyAddress(entry, scope)}
            subtitle={`FIXED DESTINATION · CHAIN ${ARC_TESTNET_CHAIN_ID}`}
          />
        </div>

        <div className="forwarding-service-note">
          <CircleDot size={16} />
          <div>
            <strong>Circle Forwarding Service</strong>
            <span>
              Managed off-chain relayer · no project-configured contract address
            </span>
          </div>
        </div>

        <div className="contract-footnote">
          <p>
            ARC AnyChain deploys no custom smart contract. Source addresses are
            read from the selected App Kit chain definition; Arc destination
            addresses are sourced from the official Arc registry.
          </p>
          <div>
            <a href={ARC_CONTRACT_ADDRESSES_URL} rel="noreferrer" target="_blank">
              Arc contracts <ExternalLink aria-hidden="true" size={13} />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            <a href={CIRCLE_CCTP_ADDRESSES_URL} rel="noreferrer" target="_blank">
              Circle CCTP <ExternalLink aria-hidden="true" size={13} />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
            <a href={CIRCLE_SOLANA_PROGRAMS_URL} rel="noreferrer" target="_blank">
              Solana programs <ExternalLink aria-hidden="true" size={13} />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </div>
        </div>

        <p aria-live="polite" className="sr-only" role="status">
          {copyStatus || routeStatus}
        </p>
      </div>
    </section>
  );
}
