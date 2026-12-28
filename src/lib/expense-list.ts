import type { ExpenseOrigin, ExpenseType, PayerType } from "@prisma/client";

import { expensePartAmount, type PersonSlot } from "@/lib/budget-calculations";
import { isTargetPaid, type PaymentStatus, type PaymentTarget } from "@/lib/expense-payments";

export type ExpenseRow = PaymentStatus & {
  id: string;
  name: string;
  amount: number;
  category: string;
  expenseType: ExpenseType;
  origin: ExpenseOrigin;
  payerType: PayerType;
  firstPersonSharePercent: number | null;
  dueDate: Date | null;
  updatedAt: Date;
  annualBudgetItem: { id: string; name: string } | null;
};

export type ExpenseFilters = {
  status: string;
  type: string;
  category: string;
  payers: PersonSlot[];
  search: string;
};

function searchKey(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
}

export function filterExpenses(expenses: ExpenseRow[], filters: ExpenseFilters) {
  const { status, type, category, payers, search } = filters;
  const terms = searchKey(search.trim()).split(/\s+/).filter(Boolean);

  return expenses.filter((expense) => {
    if (status === "paid" && !expense.isPaid) return false;
    if (status === "unpaid" && expense.isPaid) return false;
    if (type !== "all") {
      if (type === "RECURRING" || type === "ONE_TIME") {
        if (expense.origin !== "STANDARD" || expense.expenseType !== type) return false;
      } else if (expense.origin !== type) {
        return false;
      }
    }
    if (category !== "all" && expense.category !== category) return false;
    if (payers.length && expense.payerType !== "SHARED" && !payers.includes(expense.payerType)) {
      return false;
    }
    if (!terms.length) return true;
    const text = searchKey(expense.name + " " + expense.category);
    return terms.every((term) => text.includes(term));
  });
}

export type ReviewedExpense = Pick<ExpenseRow, "name" | "payerType" | "amount">;

export type SelectedPart = ReviewedExpense & {
  expenseId: string;
  target: PaymentTarget;
};

export function getExpensePart(expense: ExpenseRow, target: PaymentTarget): SelectedPart {
  return {
    expenseId: expense.id,
    name: expense.name,
    payerType: expense.payerType,
    target,
    amount: expensePartAmount(
      expense.amount,
      target === "FULL" ? undefined : target,
      expense.firstPersonSharePercent ?? 50,
    ),
  };
}

export function togglePart(parts: SelectedPart[], part: SelectedPart) {
  const remaining = parts.filter(
    (entry) => entry.expenseId !== part.expenseId || entry.target !== part.target,
  );
  return remaining.length < parts.length ? remaining : [...parts, part];
}

export function reviewSwishSelection(
  parts: SelectedPart[],
  expenses: ExpenseRow[],
  visible: ExpenseRow[],
) {
  const selected = new Map<string, PaymentTarget | "BOTH">();
  if (!parts.length) {
    return { items: [], selected, total: 0, hidden: 0, invalid: 0, canSettle: false };
  }
  const byId = new Map(expenses.map((expense) => [expense.id, expense]));
  const visibleIds = new Set(visible.map((expense) => expense.id));
  let total = 0;
  let hidden = 0;
  let invalid = 0;

  const items = parts.map((part) => {
    const { expenseId, target } = part;
    const expense = byId.get(expenseId);
    // A refresh may have changed a payer, amount or payment status while the
    // user was selecting. Require an explicit new choice before recording it.
    const changed = !expense || expense.payerType !== part.payerType ||
      expense.name !== part.name || isTargetPaid(expense, target) ||
      getExpensePart(expense, target).amount !== part.amount;

    if (changed) {
      invalid++;
    } else {
      if (!visibleIds.has(expenseId)) hidden++;
      total += part.amount;
      selected.set(expenseId, selected.has(expenseId) ? "BOTH" : target);
    }
    return { part, changed };
  });
  return { items, selected, total, hidden, invalid, canSettle: !hidden && !invalid };
}
