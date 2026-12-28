"use client";

import { CircleAlert, CircleCheck, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

type FlashMessageProps = {
  notice?: string;
  error?: string;
};

function Message({ text, isError }: { text: string; isError: boolean }) {
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (isError || dismissed) return;
    const timeout = window.setTimeout(() => setDismissed(true), 5000);
    return () => window.clearTimeout(timeout);
  }, [isError, dismissed]);

  if (dismissed) return null;

  const Icon = isError ? CircleAlert : CircleCheck;
  return (
    <div
      role={isError ? "alert" : "status"}
      className={`sticky top-[calc(4.75rem+env(safe-area-inset-top))] z-30 flex items-center gap-3 rounded-2xl border py-1 pl-4 pr-1 text-sm font-medium shadow-lg lg:top-3 ${
        isError
          ? "border-[var(--color-danger)]/30 bg-[#301a1d] text-[var(--color-danger)]"
          : "border-[var(--color-mint)]/25 bg-[#162b25] text-[var(--color-mint)]"
      }`}
    >
      <Icon aria-hidden className="h-5 w-5 shrink-0" />
      <span className="min-w-0 flex-1 py-2">{text}</span>
      <button
        type="button"
        aria-label="Stäng meddelande"
        onClick={() => setDismissed(true)}
        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl hover:bg-white/10"
      >
        <X aria-hidden className="h-4 w-4" />
      </button>
    </div>
  );
}

export function FlashMessage({ notice, error }: FlashMessageProps) {
  const search = useSearchParams();
  const text = error || notice;
  const type = error ? "error" : "notice";
  if (!text || search.get(type) !== text) return null;
  return <Message key={`${type}-${text}-${search.get("flash")}`} text={text} isError={Boolean(error)} />;
}
