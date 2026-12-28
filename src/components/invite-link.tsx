"use client";

import { Check, Copy } from "lucide-react";
import { useState } from "react";

export function InviteLink({ href }: { href: string }) {
  const [result, setResult] = useState<"copied" | "failed" | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(new URL(href, window.location.origin).href);
      setResult("copied");
    } catch {
      setResult("failed");
    }
  }

  return (
    <div>
      <a href={href} className="block break-all text-sm underline underline-offset-4">{href}</a>
      <button type="button" className="action-button action-secondary mt-3 w-full" onClick={copy}>
        {result === "copied" ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
        Kopiera inbjudningslänk
      </button>
      <p role="status" className="muted mt-2">
        {result === "copied" ? "Länken är kopierad." : result === "failed" ? "Det gick inte att kopiera. Kopiera länken ovan eller dela koden." : null}
      </p>
    </div>
  );
}
