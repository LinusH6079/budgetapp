import type { Prisma } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { syncLoanExpenses } from "@/server/services/loan-payment-sync";

const expectedExpense = {
  budgetMonthId: "month",
  name: "Lån: Bil",
  amount: 25_000,
  category: "Lån",
  expenseType: "ONE_TIME",
  origin: "LOAN_PAYMENT",
  planningType: "PLANNED",
  payerType: "SHARED",
  dueDate: null,
  note: null,
};
const expense = {
  ...expectedExpense,
  id: "expense",
  isPaid: false,
  firstPersonPaidAt: null,
  secondPersonPaidAt: null,
};

async function sync(current: object | null, { locked = false, linked = true } = {}) {
  const tx = {
    loan: { findMany: vi.fn().mockResolvedValue([{
      name: "Bil",
      payerType: "SHARED",
      installments: [{
        id: "installment", monthKey: "2026-03", totalAmount: 25_000, expense: current,
      }],
    }]) },
    budgetMonth: { findMany: vi.fn().mockResolvedValue([{
      id: "month", monthKey: "2026-03", isLocked: locked,
    }]) },
    expense: {
      create: vi.fn().mockResolvedValue({ id: "new-expense" }),
      updateMany: vi.fn(),
      delete: vi.fn(),
    },
    loanInstallment: { updateMany: vi.fn().mockResolvedValue({ count: linked ? 1 : 0 }) },
  };
  await syncLoanExpenses({
    tx: tx as unknown as Prisma.TransactionClient,
    householdId: "household",
    actorUserId: "user",
  });
  return tx;
}

describe("loan expense synchronization", () => {
  it.each([
    ["unchanged", expense, false],
    ["paid", { ...expense, amount: 1, isPaid: true }, false],
    ["first share paid", { ...expense, amount: 1, firstPersonPaidAt: new Date() }, false],
    ["second share paid", { ...expense, amount: 1, secondPersonPaidAt: new Date() }, false],
    ["locked", { ...expense, amount: 1 }, true],
    ["locked with no expense", null, true],
  ] as const)("keeps %s rows untouched on a dashboard visit", async (_, current, locked) => {
    const tx = await sync(current, { locked });
    expect(tx.expense.updateMany).not.toHaveBeenCalled();
    expect(tx.expense.create).not.toHaveBeenCalled();
    expect(tx.expense.delete).not.toHaveBeenCalled();
    expect(tx.loanInstallment.updateMany).not.toHaveBeenCalled();
  });

  it("repairs a stale amount only while both shares remain unpaid and unlocked", async () => {
    const tx = await sync({ ...expense, amount: 1 });
    expect(tx.expense.updateMany).toHaveBeenCalledWith({
      where: {
        id: "expense",
        isPaid: false,
        firstPersonPaidAt: null,
        secondPersonPaidAt: null,
        budgetMonth: { householdId: "household", isLocked: false },
        loanInstallment: { id: "installment", monthKey: "2026-03", totalAmount: 25_000 },
      },
      data: { ...expectedExpense, updatedByUserId: "user" },
    });
    expect(tx.expense.create).not.toHaveBeenCalled();
  });

  it("links a missing expense without replacing an existing link", async () => {
    const tx = await sync(null);
    expect(tx.expense.create).toHaveBeenCalledWith(expect.objectContaining({
      data: { ...expectedExpense, updatedByUserId: "user" },
    }));
    expect(tx.loanInstallment.updateMany).toHaveBeenCalledWith({
      where: { id: "installment", monthKey: "2026-03", totalAmount: 25_000, expenseId: null },
      data: { expenseId: "new-expense" },
    });
    expect(tx.expense.delete).not.toHaveBeenCalled();
  });

  it("removes its own duplicate if another reader linked the installment first", async () => {
    const tx = await sync(null, { linked: false });
    expect(tx.expense.delete).toHaveBeenCalledExactlyOnceWith({ where: { id: "new-expense" } });
  });
});
