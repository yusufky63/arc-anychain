import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, CircleDot, ShieldCheck } from "lucide-react";
import { ProtocolGuide } from "@/components/protocol-guide";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";

export const metadata: Metadata = {
  title: "How It Works & Contracts — AnyChain",
  description:
    "See how AnyChain, built on Arc Network™, uses Arc App Kit, Circle CCTP v2, and the Arc Testnet contract registry to deliver testnet USDC.",
};

export default function HowItWorksPage() {
  return (
    <main className="arc-shell guide-shell">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <div className="data-lines" aria-hidden="true" />
      <div className="orbit orbit-one" aria-hidden="true" />
      <div className="orbit orbit-two" aria-hidden="true" />

      <SiteHeader homeHref="/" />

      <section className="guide-intro" id="top">
        <div className="guide-intro-copy">
          <Link className="guide-back-link" href="/">
            <ArrowLeft aria-hidden="true" size={15} /> Back to checkout
          </Link>
          <p className="eyebrow">
            <span>{"{"}</span> PROTOCOL GUIDE <span>{"}"}</span>
          </p>
          <h1>How AnyChain moves USDC</h1>
          <p>
            One source-wallet signature starts a CCTP v2 transfer. Arc App Kit
            coordinates the burn, Circle attests the message, and the Forwarding
            Service completes delivery on Arc Testnet.
          </p>
          <Link className="guide-primary-link" href="/#checkout-flow">
            Start a testnet transfer <ArrowRight aria-hidden="true" size={15} />
          </Link>
        </div>

        <aside className="guide-route-card" aria-label="Protocol route summary">
          <span>FIXED ROUTE</span>
          <strong>Supported testnet → Arc Testnet</strong>
          <div>
            <span>
              <CircleDot aria-hidden="true" size={15} /> USDC via CCTP v2
            </span>
            <span>
              <ShieldCheck aria-hidden="true" size={15} /> No custom contract
            </span>
          </div>
          <p>
            The source registry follows the network selected in checkout. Direct
            visits use Base Sepolia as the documented example.
          </p>
        </aside>
      </section>

      <ProtocolGuide />
      <SiteFooter currentPage="guide" />
    </main>
  );
}
