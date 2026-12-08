"use client";

import { useState } from "react";
import { Check, Copy } from "lucide-react";

/** Copies a diagnosis report to the clipboard for pasting into an AI. */
export function CopyReportButton({ report }: { report: string }) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(report);
      setCopied(true);
      setFailed(false);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Clipboard access needs a secure context and a user gesture; the
      // report is still in the panel below to select by hand.
      setFailed(true);
    }
  }

  return (
    <button className="gaps-pin-save diagnose-copy" onClick={() => void copy()} type="button">
      {copied ? <Check size={14} /> : <Copy size={14} />}
      {copied ? "Copied" : failed ? "Copy failed, select the report below" : "Copy report for AI"}
    </button>
  );
}
