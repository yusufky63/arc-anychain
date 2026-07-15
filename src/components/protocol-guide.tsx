"use client";

import { AppKit, type ChainDefinition } from "@circle-fin/app-kit";
import { useEffect, useState } from "react";
import { HowItWorks } from "@/components/how-it-works";
import {
  getArcSupportedSourceChains,
  getPreferredArcSourceChain,
} from "@/lib/arc-networks";
import { applyRpcOverrides } from "@/lib/rpc-config";

const LOADING_MESSAGE = "Loading source contracts from Arc App Kit…";

export function ProtocolGuide() {
  const [sourceChain, setSourceChain] = useState<ChainDefinition | null>(null);
  const [sourceMessage, setSourceMessage] = useState(LOADING_MESSAGE);

  useEffect(() => {
    const initializationTimer = window.setTimeout(() => {
      try {
        const kit = new AppKit();
        const bridgeChains = applyRpcOverrides(kit.getSupportedChains("bridge"));
        const sourceChains = getArcSupportedSourceChains(bridgeChains);
        const requestedSourceId = new URLSearchParams(
          window.location.search,
        ).get("source");
        const preferredSource = getPreferredArcSourceChain(
          sourceChains,
          requestedSourceId,
        );

        if (!preferredSource) {
          throw new Error("No documented Arc App Kit source is available.");
        }

        setSourceChain(preferredSource);
        setSourceMessage("");
      } catch {
        setSourceMessage(
          "Source contract metadata is temporarily unavailable. The fixed Arc destination registry remains available below.",
        );
      }
    }, 0);

    return () => window.clearTimeout(initializationTimer);
  }, []);

  return (
    <HowItWorks
      emptySourceMessage={sourceMessage}
      sourceChain={sourceChain}
    />
  );
}
