"use client";

import { useRouter } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef } from "react";

import { usePaymentFeedback } from "@/components/payment-feedback";
import type { BudgetExpenseLike } from "@/lib/budget-calculations";
import type { ExpenseRow } from "@/lib/expense-list";
import { applyPaymentOverride } from "@/lib/expense-payments";

type MonthExpense = ExpenseRow & BudgetExpenseLike;

const ExpenseContext = createContext<{
  rows: MonthExpense[];
  originals: Map<string, MonthExpense>;
  stale: Set<string>;
} | null>(null);

// The tabs stay mounted. Totals and filters must see the same payment state,
// including when a user changes tabs before a save has finished.
export function MonthExpenses({ expenses, children }: { expenses: MonthExpense[]; children: ReactNode }) {
  const router = useRouter();
  const { updates } = usePaymentFeedback();
  const originals = useMemo(() => new Map(expenses.map((row) => [row.id, row])), [expenses]);
  // The grouping and server order don't change when a payment is toggled.
  const grouped = useMemo(() => [...expenses].sort(
    (a, b) => Number(b.origin === "ANNUAL_SAVING") - Number(a.origin === "ANNUAL_SAVING"),
  ), [expenses]);
  // A restored page can be older than the snapshot reviewed before paying.
  // In that case don't lend its stale fields the receipt's new edit version.
  const stale = useMemo(() => new Set(grouped.filter((row) =>
    row.updatedAt.getTime() < (updates.get(row.id)?.sourceUpdatedAt ?? 0),
  ).map((row) => row.id)), [grouped, updates]);
  const requested = useRef(false);
  useEffect(() => {
    if (stale.size && !requested.current) router.refresh();
    requested.current = stale.size > 0;
  }, [stale, router]);
  const rows = useMemo(() => updates.size
    ? grouped.map((row) => stale.has(row.id) ? row : applyPaymentOverride(row, updates.get(row.id)))
    : grouped, [grouped, updates, stale]);

  return (
    <ExpenseContext.Provider value={{ rows, originals, stale }}>
      {children}
    </ExpenseContext.Provider>
  );
}

export function useMonthExpenses() {
  const context = useContext(ExpenseContext);
  if (!context) throw new Error("Missing MonthExpenses provider");
  return context;
}
