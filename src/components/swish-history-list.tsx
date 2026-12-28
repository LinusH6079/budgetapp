"use client";

import { Search } from "lucide-react";
import { useState } from "react";

import { PendingLink } from "@/components/pending-link";
import { formatMonthLabel } from "@/lib/date";
import { formatCurrency } from "@/lib/money";
import type { SwishHistoryItem } from "@/lib/swish-history";

const pageSize = 8;
const paymentDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Stockholm" });

export function SwishHistoryList({
  items, selectedId,
}: {
  items: SwishHistoryItem[];
  selectedId?: string;
}) {
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(pageSize);
  if (!items.length) {
    return (
      <p className="ghost-panel mt-4 px-4 py-4 text-sm text-[var(--color-muted)]">
        Inga Swish-ID:n har sparats ännu. Välj flera utgifter i en månad för att registrera ett ID.
      </p>
    );
  }

  const term = query.trim().toLocaleUpperCase("sv-SE");
  const matches = term
    ? items.filter((item) => item.swishId.toLocaleUpperCase("sv-SE").includes(term))
    : items;

  return (
    <div className="mt-4 grid min-w-0 gap-2">
      <label className="relative">
        <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[var(--color-muted)]" />
        <input
          type="search"
          className="pl-10"
          placeholder="Sök på hela eller delar av ID:t"
          aria-label="Sök bland sparade Swish-ID:n"
          autoComplete="off"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setLimit(pageSize);
          }}
        />
      </label>
      <p role="status" className={term ? "mt-1 text-sm text-[var(--color-muted)]" : "sr-only"}>
        {matches.length ? `${matches.length} av ${items.length} sparade ID:n` : "Inget sparat ID matchar sökningen."}
      </p>
      <ul className="grid min-w-0 gap-1.5">
        {matches.slice(0, limit).map((item) => {
          const selected = selectedId === item.swishId;
          const months = item.monthKeys.length === 1
            ? formatMonthLabel(item.monthKeys[0], "short")
            : `${item.monthKeys.length} månader`;
          return (
            <li key={item.swishId} className="min-w-0">
              <PendingLink
                href={`/app/household?swishId=${encodeURIComponent(item.swishId)}#swish-resultat`}
                aria-current={selected ? "true" : undefined}
                className={`flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-[15px] border px-3.5 py-3 transition-colors ${
                  selected
                    ? "border-[var(--color-mint)] bg-[var(--color-elevated)]"
                    : "border-transparent bg-white/[0.025] hover:border-[var(--color-line)] hover:bg-white/5"
                }`}
              >
                <div className="min-w-0 flex-[1_1_10rem]">
                  <p className="text-sm font-semibold [overflow-wrap:anywhere]">{item.swishId}</p>
                  <p className="mt-1 text-xs text-[var(--color-muted)]">
                    {item.partCount} {item.partCount === 1 ? "del" : "delar"} · {months} · {paymentDate.format(item.latestAt)}
                  </p>
                </div>
                <span className="text-sm font-semibold">{formatCurrency(item.totalAmount)}</span>
              </PendingLink>
            </li>
          );
        })}
      </ul>
      {limit < matches.length && (
        <button type="button" className="action-button action-secondary" onClick={() => setLimit(limit + pageSize)}>
          Visa fler ({matches.length - limit} kvar)
        </button>
      )}
    </div>
  );
}
