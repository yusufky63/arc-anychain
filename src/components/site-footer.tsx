import { ExternalLink } from "lucide-react";
import Link from "next/link";

type SiteFooterProps = {
  currentPage: "checkout" | "guide";
};

export function SiteFooter({ currentPage }: SiteFooterProps) {
  const internalHref = currentPage === "checkout" ? "/how-it-works" : "/";
  const internalLabel = currentPage === "checkout" ? "HOW IT WORKS" : "CHECKOUT";

  return (
    <footer className="page-footer">
      <div className="footer-brand">
        <span>ANYCHAIN / 2026</span>
        <small>
          Arc is a trademark of Circle Internet Group, Inc. and/or its
          affiliates.
        </small>
      </div>
      <nav aria-label="Footer navigation">
        <Link href={internalHref}>{internalLabel}</Link>
        <a
          href="https://github.com/yusufky63/arc-anychain"
          rel="noopener noreferrer"
          target="_blank"
        >
          GITHUB <ExternalLink aria-hidden="true" size={11} />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        <a
          href="https://docs.arc.io/app-kit/bridge"
          rel="noopener noreferrer"
          target="_blank"
        >
          BRIDGE DOCS <ExternalLink aria-hidden="true" size={11} />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
        <a
          href="https://docs.arc.io/app-kit/references/supported-blockchains"
          rel="noopener noreferrer"
          target="_blank"
        >
          SUPPORTED CHAINS <ExternalLink aria-hidden="true" size={11} />
          <span className="sr-only"> (opens in a new tab)</span>
        </a>
      </nav>
    </footer>
  );
}
