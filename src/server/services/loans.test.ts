import type { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { BudgetError } from "@/server/services/access";
import { deleteExpenseForUser } from "@/server/services/expenses";
import {
  activateFinancingCaseForUser,
  addLoanExtraPaymentForUser,
  adjustLoanInstallmentForUser,
  changeLoanRateForUser,
  deleteFinancingCaseForUser,
  rebuildLoanAfterExtraPayment,
  syncLoanStatusFromInstallments,
} from "@/server/services/loans";

const tx = vi.hoisted(() => ({
  financingCase: {
    findFirst: vi.fn(), updateManyAndReturn: vi.fn(), update: vi.fn(), deleteMany: vi.fn(),
  },
  loan: { create: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
  budgetMonth: { findFirst: vi.fn(), findUnique: vi.fn() },
  expense: { findFirst: vi.fn(), create: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() },
  loanInstallment: { createMany: vi.fn(), deleteMany: vi.fn(), updateMany: vi.fn() },
  loanExtraPayment: { create: vi.fn(), delete: vi.fn() },
  loanRatePeriod: { upsert: vi.fn() },
}));
vi.mock("@/lib/db", () => ({
  db: {
    financingCase: tx.financingCase,
    $transaction: (operation: (client: typeof tx) => unknown) => operation(tx),
  },
}));
vi.mock("@/server/services/loan-payment-sync", () => ({ syncLoanExpenses: vi.fn() }));
vi.mock("@/server/services/households", () => ({ getHouseholdForUser: vi.fn() }));

const month = { id: "month", householdId: "home", monthKey: "2026-03", isLocked: false };
const financingCase = {
  id: "case", householdId: "home", decision: "UNDECIDED", name: "Bil",
  purchasePrice: 40_000, downPayment: 10_000, setupFee: 200, monthlyFee: 0,
  annualInterestBps: 0, amortizationType: "STRAIGHT", termMonths: 3,
  startMonth: month.monthKey, payerType: "SHARED",
};
const loanInput = { actorUserId: "user", loanId: "loan" };
const extraInput = { ...loanInput, monthId: month.id, amount: 500 };
const changeRate = () => changeLoanRateForUser({
  ...loanInput, startMonth: month.monthKey, annualInterestBps: 600,
});
const adjust = () => adjustLoanInstallmentForUser({
  ...loanInput, installmentId: "row-1", monthId: month.id, totalAmount: 8_000,
});
const rebuild = () => rebuildLoanAfterExtraPayment({
  ...loanInput, monthKey: month.monthKey, tx: tx as unknown as Prisma.TransactionClient,
});

function plan() {
  return {
    ...financingCase, id: "loan", status: "ACTIVE",
    ratePeriods: [
      { startMonth: "2026-03", annualInterestBps: 0 },
      { startMonth: "2026-05", annualInterestBps: 1_200 },
    ],
    installments: [1, 2, 3].map((sequence) => ({
      id: `row-${sequence}`, sequence, monthKey: `2026-0${sequence + 2}`,
      openingPrincipal: (4 - sequence) * 10_000,
      principalAmount: 10_000, interestAmount: sequence === 3 ? 100 : 0,
      feeAmount: 0, totalAmount: sequence === 3 ? 10_100 : 10_000,
      expenseId: `expense-${sequence}`, updatedAt: new Date("2026-01-01"),
      expense: {
        isPaid: false, firstPersonPaidAt: null, secondPersonPaidAt: null,
        budgetMonth: { isLocked: false },
      },
    })),
    extraPayments: [
      { monthKey: "2026-03", amount: 500, expense: { isPaid: true } },
      { monthKey: "2026-04", amount: 1_000, expense: { isPaid: true } },
      { monthKey: "2026-04", amount: 2_500, expense: { isPaid: false } },
    ],
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  tx.budgetMonth.findFirst.mockResolvedValue(month);
  tx.budgetMonth.findUnique.mockResolvedValue(month);
  tx.loan.findFirst.mockResolvedValue(plan());
  tx.loan.findUnique.mockResolvedValue(plan());
  tx.loan.create.mockResolvedValue({ id: "loan" });
  tx.expense.create.mockResolvedValue({ id: "expense" });
  tx.expense.updateMany.mockResolvedValue({ count: 1 });
  tx.loanInstallment.updateMany.mockResolvedValue({ count: 1 });
  for (const table of [tx.expense, tx.loanInstallment]) {
    table.deleteMany.mockImplementation(({ where }) => ({ count: where.id.in.length }));
  }
});

describe("financing decisions", () => {
  const choice = { actorUserId: "user", caseId: "case", monthId: month.id };

  it.each(["CASH", "LOAN"] as const)("stops a losing %s claim before creating anything", async (decision) => {
    tx.financingCase.updateManyAndReturn.mockResolvedValue([]);
    await expect(activateFinancingCaseForUser({ ...choice, decision })).rejects.toThrow(BudgetError);
    expect(tx.financingCase.updateManyAndReturn).toHaveBeenCalledWith({
      where: {
        id: "case", decision: "UNDECIDED", isArchived: false, household: { members: { some: { userId: "user" } } },
      },
      data: { decision, updatedByUserId: "user" },
    });
    expect(tx.expense.create).not.toHaveBeenCalled();
    expect(tx.loan.create).not.toHaveBeenCalled();
  });

  it("links exactly one full-price expense for a cash decision", async () => {
    tx.financingCase.updateManyAndReturn.mockResolvedValue([financingCase]);
    await activateFinancingCaseForUser({ ...choice, decision: "CASH" });
    expect(tx.expense.create).toHaveBeenCalledExactlyOnceWith({
      data: expect.objectContaining({ budgetMonthId: "month", amount: 40_000, origin: "FINANCING_CASH" }),
    });
    expect(tx.financingCase.update).toHaveBeenCalledWith({
      where: { id: "case" }, data: { cashExpenseId: "expense" },
    });
    expect(tx.loan.create).not.toHaveBeenCalled();
  });

  it("charges down payment and setup once, amortizing only the financed portion", async () => {
    tx.financingCase.updateManyAndReturn.mockResolvedValue([financingCase]);
    await activateFinancingCaseForUser({ ...choice, decision: "LOAN" });
    expect(tx.expense.create).toHaveBeenCalledExactlyOnceWith({
      data: expect.objectContaining({ amount: 10_200, budgetMonthId: "month" }),
    });
    expect(tx.loan.create).toHaveBeenCalledExactlyOnceWith({
      data: expect.objectContaining({ financingCaseId: "case", initialPrincipal: 30_000 }),
    });
    const [{ data }] = tx.loanInstallment.createMany.mock.calls[0];
    expect(data).toHaveLength(3);
    expect(data[2]).toMatchObject({ monthKey: "2026-05", totalAmount: 10_000 });
  });

  it("rejects cash payments in a locked month", async () => {
    tx.financingCase.updateManyAndReturn.mockResolvedValue([financingCase]);
    tx.budgetMonth.findFirst.mockResolvedValue({ ...month, isLocked: true });
    await expect(activateFinancingCaseForUser({ ...choice, decision: "CASH" })).rejects.toThrow("låst");
    expect(tx.expense.create).not.toHaveBeenCalled();
  });

  it("does not delete a comparison activated after the initial read", async () => {
    tx.financingCase.findFirst.mockResolvedValue(financingCase);
    tx.financingCase.deleteMany.mockResolvedValue({ count: 0 });
    await expect(deleteFinancingCaseForUser(choice)).rejects.toThrow(BudgetError);
    expect(tx.financingCase.deleteMany).toHaveBeenCalledWith({
      where: { id: "case", decision: "UNDECIDED" },
    });
  });
});

describe("installment protection", () => {
  for (const [label, operation] of [
    ["rate change", changeRate], ["installment adjustment", adjust], ["extra payment", rebuild],
  ] as const) {
    it.each([
      ["paid", { isPaid: true }],
      ["first share", { firstPersonPaidAt: new Date() }],
      ["second share", { secondPersonPaidAt: new Date() }],
      ["locked month", { budgetMonth: { isLocked: true } }],
    ] as const)(`${label} preserves a protected future row (%s)`, async (_, payment) => {
      const loan = plan();
      Object.assign(loan.installments[1].expense, payment);
      tx.loan.findFirst.mockResolvedValue(loan);
      tx.loan.findUnique.mockResolvedValue(loan);
      await expect(operation()).rejects.toThrow(BudgetError);
      expect(tx.expense.deleteMany).not.toHaveBeenCalled();
      expect(tx.expense.updateMany).not.toHaveBeenCalled();
      expect(tx.loanInstallment.deleteMany).not.toHaveBeenCalled();
    });
  }

  it("rejects moving the next installment once a single share is paid", async () => {
    const loan = plan();
    Object.assign(loan.installments[0].expense, { secondPersonPaidAt: new Date() });
    tx.loan.findFirst.mockResolvedValue(loan);
    await expect(adjust()).rejects.toThrow("delbetald");
    expect(tx.expense.deleteMany).not.toHaveBeenCalled();
  });

  it("preserves a locked month even when sync has never created its expense", async () => {
    const loan = plan();
    Object.assign(loan.installments[1], { expense: null, expenseId: null });
    tx.loan.findFirst.mockResolvedValue(loan);
    tx.budgetMonth.findFirst.mockResolvedValue({ id: "locked" });
    await expect(changeRate()).rejects.toThrow("låst");
    expect(tx.budgetMonth.findFirst).toHaveBeenCalledWith({
      where: { householdId: "home", monthKey: { in: ["2026-04"] }, isLocked: true },
      select: { id: true },
    });
    expect(tx.expense.deleteMany).not.toHaveBeenCalled();
  });

  it.each(["firstPersonPaidAt", "secondPersonPaidAt"])(
    "keeps a partially paid extra expense with %s",
    async (share) => {
      tx.expense.findFirst.mockResolvedValue({
        isPaid: false, [share]: new Date(), loanExtraPayment: { id: "extra" },
      });
      await expect(deleteExpenseForUser({
        actorUserId: "user", monthId: month.id, expenseId: "extra-expense",
      })).rejects.toThrow("obetald");
      expect(tx.loanExtraPayment.delete).not.toHaveBeenCalled();
    },
  );

  it("aborts replacement if one of the expenses was paid after reading the schedule", async () => {
    tx.expense.deleteMany.mockResolvedValue({ count: 2 });
    await expect(changeRate()).rejects.toThrow("Ladda om");
    expect(tx.expense.deleteMany).toHaveBeenCalledWith({
      where: {
        id: { in: ["expense-1", "expense-2", "expense-3"] },
        isPaid: false, firstPersonPaidAt: null, secondPersonPaidAt: null,
        budgetMonth: { householdId: "home", isLocked: false },
      },
    });
    expect(tx.loanInstallment.deleteMany).not.toHaveBeenCalled();
    expect(tx.loanRatePeriod.upsert).not.toHaveBeenCalled();
  });

  it("aborts a move if the target has just been paid", async () => {
    tx.expense.updateMany.mockResolvedValue({ count: 0 });
    await expect(adjust()).rejects.toThrow("Ladda om");
    expect(tx.loanInstallment.updateMany).not.toHaveBeenCalled();
  });
});

describe("loan recalculation", () => {
  it.each([
    ["ACTIVE", true, "PAID_OFF"],
    ["PAID_OFF", false, "ACTIVE"],
  ] as const)("updates %s after the final shared installment changes", async (status, paid, next) => {
    tx.loan.findUnique.mockResolvedValue({
      id: "loan", status,
      installments: [{ expense: { isPaid: true } }, { expense: { isPaid: paid } }],
    });
    await syncLoanStatusFromInstallments({ ...loanInput, tx: tx as unknown as Prisma.TransactionClient });
    expect(tx.loan.update).toHaveBeenCalledWith({
      where: { id: "loan" }, data: { status: next, updatedByUserId: "user" },
    });
  });

  it.each([
    ["changed rate", changeRate, 8_500, 85],
    ["adjusted installment", adjust, 9_750, 98],
    ["extra payment", rebuild, 8_500, 85],
  ] as const)("keeps later interest rates and applies paid extras once after %s", async (_, operation, principal, interest) => {
    await operation();
    const [{ data }] = tx.loanInstallment.createMany.mock.calls[0];
    expect(data.at(-1)).toMatchObject({
      monthKey: "2026-05", openingPrincipal: principal, interestAmount: interest,
    });
  });

  it("only creates extra payments for an installment in the chosen household month", async () => {
    tx.loan.findFirst.mockResolvedValue({ ...plan(), installments: [] });
    await expect(addLoanExtraPaymentForUser(extraInput)).rejects.toThrow("betalplan");
    expect(tx.loan.findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: "loan", householdId: "home" },
      select: expect.objectContaining({
        installments: expect.objectContaining({ where: { monthKey: "2026-03" } }),
      }),
    }));
    expect(tx.expense.create).not.toHaveBeenCalled();
  });

  it("rejects a stale payment if an earlier payoff removed its installment", async () => {
    tx.loan.findUnique.mockResolvedValue({ ...plan(), installments: [] });
    await expect(rebuild()).rejects.toThrow("betalplan");
    expect(tx.loanInstallment.deleteMany).not.toHaveBeenCalled();
  });

  it("does not move the only installment for a paid extra to a later month", async () => {
    tx.budgetMonth.findFirst.mockResolvedValue({ ...month, monthKey: "2026-04" });
    await expect(adjust()).rejects.toThrow("utanför betalplanen");
    expect(tx.expense.deleteMany).not.toHaveBeenCalled();
  });

  it("does not shorten past a future extra that one household member has paid", async () => {
    const loan = plan();
    loan.extraPayments[0].amount = 20_000;
    Object.assign(loan.extraPayments[1].expense, { isPaid: false, firstPersonPaidAt: new Date() });
    tx.loan.findUnique.mockResolvedValue(loan);
    await expect(rebuild()).rejects.toThrow("utanför betalplanen");
    expect(tx.expense.deleteMany).not.toHaveBeenCalled();
  });

  it.each([[true, "PAID_OFF"], [false, "ACTIVE"]] as const)(
    "finishes the loan only after the remaining installment is paid (%s)",
    async (paid, status) => {
      const loan = plan();
      loan.extraPayments = [{ monthKey: month.monthKey, amount: 20_000, expense: { isPaid: true } }];
      loan.installments[0].expense.isPaid = paid;
      tx.loan.findUnique.mockResolvedValue(loan);
      await rebuild();
      expect(tx.loanInstallment.createMany).not.toHaveBeenCalled();
      expect(tx.loan.update).toHaveBeenCalledWith({
        where: { id: "loan" }, data: { status, updatedByUserId: "user" },
      });
    },
  );

  it("reopens the plan when an extra payoff is reversed", async () => {
    const loan = plan();
    loan.status = "PAID_OFF";
    loan.installments = [loan.installments[0]];
    loan.installments[0].expense.isPaid = true;
    loan.extraPayments = [{ monthKey: month.monthKey, amount: 20_000, expense: { isPaid: false } }];
    tx.loan.findUnique.mockResolvedValue(loan);
    await rebuild();
    expect(tx.loan.update).toHaveBeenCalledWith({
      where: { id: "loan" }, data: { status: "ACTIVE", updatedByUserId: "user" },
    });
    const [{ data }] = tx.loanInstallment.createMany.mock.calls[0];
    expect(data).toMatchObject([
      { sequence: 2, openingPrincipal: 20_000, monthKey: "2026-04" },
      { sequence: 3, openingPrincipal: 10_000, monthKey: "2026-05", interestAmount: 100 },
    ]);
  });

  it.each([
    ["STRAIGHT", 0], ["ANNUITY", 0], ["STRAIGHT", 5_000], ["ANNUITY", 5_000],
  ] as const)("restores normal %s payments after reversing a large extra with %i still paid", async (type, left) => {
    const loan = plan();
    loan.amortizationType = type;
    loan.ratePeriods = [loan.ratePeriods[0]];
    loan.installments = loan.installments.slice(0, 2);
    Object.assign(loan.installments[1], {
      openingPrincipal: 1_000, principalAmount: 1_000, totalAmount: 1_000,
    });
    loan.extraPayments = [
      { monthKey: month.monthKey, amount: 19_000 - left, expense: { isPaid: false } },
      ...(left ? [{ monthKey: month.monthKey, amount: left, expense: { isPaid: true } }] : []),
    ];
    tx.loan.findUnique.mockResolvedValue(loan);
    await rebuild();
    const [{ data }] = tx.loanInstallment.createMany.mock.calls[0];
    expect(data).toMatchObject([
      { sequence: 2, totalAmount: 10_000 },
      { sequence: 3, totalAmount: 10_000 - left },
    ]);
  });
});
