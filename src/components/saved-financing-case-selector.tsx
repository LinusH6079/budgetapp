"use client";

import { usePathname, useSearchParams } from "next/navigation";

import {
  FinancingComparisonCard,
  type FinancingComparisonItem,
} from "@/components/financing-comparison-card";
import { formatCurrency } from "@/lib/money";

type SavedFinancingCaseSelectorProps = {
  cases: FinancingComparisonItem[];
  initialCaseId: string;
  months: Array<{ id: string; monthKey: string }>;
};

export function SavedFinancingCaseSelector({
  cases,
  initialCaseId,
  months,
}: SavedFinancingCaseSelectorProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const selectedCaseId = searchParams.get("caseId") ?? initialCaseId;
  const selectedCase = cases.find((item) => item.id === selectedCaseId) ?? cases[0];

  function selectCase(caseId: string) {
    if (caseId === selectedCaseId) return;

    const query = new URLSearchParams(searchParams.toString());
    query.set("tab", "compare");
    query.set("caseId", caseId);
    query.delete("notice");
    query.delete("error");
    query.delete("flash");

    // All comparison totals are already in the current response.
    window.history.replaceState(null, "", `${pathname}?${query.toString()}`);
  }

  return (
    <>
      {cases.length > 1 && (
        <label className="flex min-w-0 items-center gap-3">
          <span className="shrink-0 text-sm font-medium text-[var(--color-muted)]">
            Jämförelse
          </span>
          <select
            value={selectedCase.id}
            onChange={(event) => selectCase(event.target.value)}
            className="min-w-0 flex-1 truncate"
          >
            {cases.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name} · {formatCurrency(item.purchasePrice)}
              </option>
            ))}
          </select>
        </label>
      )}
      <FinancingComparisonCard key={selectedCase.id} item={selectedCase} months={months} />
    </>
  );
}
