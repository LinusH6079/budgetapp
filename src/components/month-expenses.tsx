"use client";

import { createContext, type ReactNode, useContext, useMemo } from "react";

import { usePaymentFeedback } from "@/components/payment-feedback";
import type { BudgetExpenseLike } from "@/lib/budget-calculations";
import type { ExpenseRow } from "@/lib/expense-list";
import { applyPaymentOverride } from "@/lib/expense-payments";

type MonthExpense = ExpenseRow & BudgetExpenseLike;

const ExpenseContext = createContext<{
  rows: MonthExpense[];
  originals: Map<string, MonthExpense>;
} | null>(null);

// The tabs stay mounted. Totals and filters must see the same payment state,
// including when a user changes tabs before a save has finished.
export function MonthExpenses({ expenses, children }: { expenses: MonthExpense[]; children: ReactNode }) {
  const { updates } = usePaymentFeedback();
  const originals = useMemo(() => new Map(expenses.map((row) => [row.id, row])), [expenses]);
  const rows = useMemo(() => updates.size
    ? expenses.map((expense) => applyPaymentOverride(expense, updates.get(expense.id)))
    : expenses, [expenses, updates]);

  return (
    <ExpenseContext.Provider value={{ rows, originals }}>
      {children}
    </ExpenseContext.Provider>
  );
}

export function useMonthExpenses() {
  const context = useContext(ExpenseContext);
  if (!context) throw new Error("Missing MonthExpenses provider");
  return context;
}
