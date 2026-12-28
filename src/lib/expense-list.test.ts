import { describe, expect, it } from "vitest";

import {
  filterExpenses,
  getExpensePart,
  reviewSwishSelection,
  togglePart,
  type ExpenseFilters,
  type ExpenseRow,
} from "@/lib/expense-list";
import { buildSwishHistory } from "@/lib/swish-history";

const now = new Date("2026-03-10T10:00:00Z");
const base: ExpenseRow = {
  id: "shared",
  name: "Årsförsäkring",
  amount: 10_001,
  category: "Boende",
  expenseType: "RECURRING",
  origin: "STANDARD",
  payerType: "SHARED",
  firstPersonSharePercent: 35,
  dueDate: null,
  updatedAt: now,
  annualBudgetItem: null,
  isPaid: false,
  paidAt: null,
  firstPersonPaidAt: now,
  secondPersonPaidAt: null,
  swishId: null,
};
const rent: ExpenseRow = {
  ...base, id: "rent", name: "Hyra", payerType: "FIRST_PERSON", isPaid: true, paidAt: now,
};
const savings: ExpenseRow = {
  ...base, id: "savings", name: "Resa", category: "Semester", origin: "ANNUAL_SAVING",
  firstPersonPaidAt: null,
};
const rows = [base, rent, savings];
const all: ExpenseFilters = { status: "all", type: "all", category: "all", payers: [], search: "" };

describe("expense filters", () => {
  it("finds Swedish names and categories using multiple words regardless of order or accents", () => {
    expect(filterExpenses(rows, { ...all, search: " BOENDE  arsforsak " })).toEqual([base]);
    expect(filterExpenses(rows, { ...all, search: "försäkring" })).toEqual([base]);
    expect(filterExpenses(rows, { ...all, search: "  " })).toEqual(rows);
  });

  it("combines status, payer, category and type filters while retaining shared expenses", () => {
    expect(filterExpenses(rows, { ...all, status: "unpaid", category: "Boende" })).toEqual([base]);
    expect(filterExpenses(rows, { ...all, payers: ["SECOND_PERSON"] })).toEqual([base, savings]);
    expect(filterExpenses(rows, { ...all, type: "RECURRING" })).toEqual([base, rent]);
    expect(filterExpenses(rows, { ...all, type: "ANNUAL_SAVING" })).toEqual([savings]);
    expect(filterExpenses(rows, { ...all, status: "paid", search: "Resa" })).toEqual([]);
  });
});

describe("Swish selection", () => {
  it("uses the same custom split and odd öre as history", () => {
    const part = getExpensePart(base, "SECOND_PERSON");
    const review = reviewSwishSelection([part], rows, rows);
    const history = buildSwishHistory([{
      ...base, secondPersonSwishId: "REF", firstPersonSwishId: null, budgetMonth: { monthKey: "2026-03" },
    }]);
    expect(review.canSettle).toBe(true);
    expect(review.total).toBe(6_501);
    expect(review.total).toBe(history[0].totalAmount);
  });

  it("selects both shares independently without rounding twice", () => {
    const first = getExpensePart(savings, "FIRST_PERSON");
    const second = getExpensePart(savings, "SECOND_PERSON");
    const both = togglePart([first], second);
    const review = reviewSwishSelection(both, rows, rows);
    expect(review.selected.get(savings.id)).toBe("BOTH");
    expect(review.total).toBe(savings.amount);
    expect(togglePart(both, first)).toEqual([second]);
    expect(togglePart([first], first)).toEqual([]);
    expect(reviewSwishSelection([], rows, rows).canSettle).toBe(false);
  });

  it("never submits parts hidden by search or filters until they are revealed or removed", () => {
    const parts = [getExpensePart(base, "SECOND_PERSON"), getExpensePart(savings, "FIRST_PERSON")];
    expect(reviewSwishSelection(parts, rows, [base])).toMatchObject({
      canSettle: false, hidden: 1, invalid: 0,
    });
    expect(reviewSwishSelection(parts, rows, rows).canSettle).toBe(true);
    expect(reviewSwishSelection(togglePart(parts, parts[1]), rows, [base]).canSettle).toBe(true);
  });

  it("reviews a whole expense using the full amount regardless of any prior share", () => {
    const single: ExpenseRow = { ...base, payerType: "FIRST_PERSON", firstPersonPaidAt: null };
    const part = getExpensePart(single, "FULL");
    const review = reviewSwishSelection([part], [single], [single]);
    expect(review.canSettle).toBe(true);
    expect(review.total).toBe(single.amount);
    expect(review.selected.get(single.id)).toBe("FULL");
  });

  it.each([
    { reason: "deleted", changed: [] },
    { reason: "marked paid", changed: [{ ...base, isPaid: true }] },
    { reason: "share settled", changed: [{ ...base, secondPersonPaidAt: now }] },
    { reason: "percentage changed", changed: [{ ...base, firstPersonSharePercent: 70 }] },
    { reason: "amount changed", changed: [{ ...base, amount: 70_000 }] },
    { reason: "payer changed", changed: [{ ...base, payerType: "SECOND_PERSON" as const }] },
    { reason: "renamed", changed: [{ ...base, name: "Annan utgift" }] },
  ])("blocks a stale choice when the row is $reason", ({ changed }) => {
    const parts = [getExpensePart(base, "SECOND_PERSON")];
    const review = reviewSwishSelection(parts, changed, changed);
    expect(review).toMatchObject({ canSettle: false, invalid: 1, hidden: 0, total: 0 });
  });
});
