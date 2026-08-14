import Link from "next/link";

type SiteHeaderProps = {
  homeHref: string;
};

export function SiteHeader({ homeHref }: SiteHeaderProps) {
  return (
    <header className="topbar">
      <Link className="brand" href={homeHref} aria-label="AnyChain home">
        <span className="brand-word">ANYCHAIN</span>
      </Link>
      <div className="topbar-meta">
        <span className="live-dot" aria-hidden="true" />
        <span>Built on Arc Network™</span>
        <span className="topbar-separator">/</span>
        <span>TESTNET USDC</span>
      </div>
    </header>
  );
}
