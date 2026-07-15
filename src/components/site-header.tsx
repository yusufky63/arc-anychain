import Link from "next/link";

type SiteHeaderProps = {
  homeHref: string;
};

export function SiteHeader({ homeHref }: SiteHeaderProps) {
  return (
    <header className="topbar">
      <Link className="brand" href={homeHref} aria-label="ARC AnyChain home">
        <span className="brand-word">ARC</span>
        <span className="brand-divider" />
        <span className="brand-product">ANYCHAIN</span>
      </Link>
      <div className="topbar-meta">
        <span className="live-dot" aria-hidden="true" />
        <span>ARC TESTNET</span>
        <span className="topbar-separator">/</span>
        <span>USDC ONLY</span>
      </div>
    </header>
  );
}
