import { beforeEach, describe, expect, it, vi } from "vitest";

import { AccessError } from "@/server/services/access";
import { syncAutomaticAnnualSavingExpenses } from "@/server/services/annual-saving-expenses";
import { exportHouseholdDataForUser, importHouseholdDataForUser } from "@/server/services/import-export";

const mocks = vi.hoisted(() => ({ transaction: vi.fn(), household: vi.fn() }));
vi.mock("@/lib/db", () => ({ db: { $transaction: mocks.transaction } }));
vi.mock("@/server/services/households", () => ({
  getHouseholdForUser: mocks.household,
  mapMembersToSlots: () => [
    { slot: "FIRST_PERSON", userId: "owner" },
    { slot: "SECOND_PERSON", userId: "partner" },
  ],
}));
vi.mock("@/server/services/annual-saving-expenses", () => ({ syncAutomaticAnnualSavingExpenses: vi.fn() }));
vi.mock("@/server/services/loan-payment-sync", () => ({ syncLoanExpenses: vi.fn() }));

const tx = {
  household: { update: vi.fn() },
  budgetMonth: { upsert: vi.fn(), findFirst: vi.fn() },
  monthlyPersonSnapshot: { upsert: vi.fn() },
  expense: { create: vi.fn(), createMany: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn(), update: vi.fn() },
  annualBudgetItem: { create: vi.fn(), deleteMany: vi.fn() },
  annualSavingEntry: { createMany: vi.fn() },
  annualSavingSchedule: { createMany: vi.fn() },
  annualSavingOverride: { createMany: vi.fn() },
  loan: { create: vi.fn(), deleteMany: vi.fn() },
  financingCase: { create: vi.fn(), deleteMany: vi.fn() },
  budgetScenario: { create: vi.fn(), deleteMany: vi.fn() },
};

const date = "2024-01-21T14:00:00.000Z";
const month = {
  monthKey: "2024-01", isLocked: true, note: null, snapshots: [], expenses: [],
  createdAt: date, updatedAt: date,
};
const backup = {
  version: 1, householdName: "Test", exportedAt: date,
  members: [{ name: "Test", email: "test@example.test", slot: "FIRST_PERSON", role: "OWNER", joinedAt: date }],
  months: [month],
};
const goal = {
  backupKey: "goal-key", name: "Testmål", targetAmount: 20_000, dueMonth: "2024-02",
  isArchived: false, category: null, entries: [],
};
const expense = {
  amount: 10_003, name: "Testmål", category: "Årssparande", expenseType: "ONE_TIME",
  origin: "ANNUAL_SAVING", planningType: "PLANNED", payerType: "SHARED", firstPersonSharePercent: 70,
  dueDate: null, note: null, annualBudgetItemBackupKey: "goal-key", createdAt: date, updatedAt: date,
};
const comparison = {
  backupKey: "case", name: "Cykel", purchasePrice: expense.amount,
  downPayment: 0, annualInterestBps: 0, termMonths: 2, setupFee: 0, monthlyFee: 0,
  amortizationType: "STRAIGHT", startMonth: month.monthKey, payerType: "SHARED",
  decision: "CASH", isArchived: false,
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.household.mockResolvedValue({ id: "own-household" });
  mocks.transaction.mockImplementation((work) => work(tx));
  tx.budgetMonth.upsert.mockResolvedValue({ id: "local-month" });
  tx.budgetMonth.findFirst.mockResolvedValue(null);
  tx.annualBudgetItem.create.mockResolvedValue({ id: "local-goal" });
  tx.expense.create.mockResolvedValue({ id: "local-expense" });
  tx.expense.findMany.mockResolvedValue([]);
  tx.financingCase.create.mockResolvedValue({ id: "local-case" });
});

describe("import av backup", () => {
  it("kräver medlemskap före läsning och skrivning", async () => {
    mocks.household.mockResolvedValue(null);
    await expect(importHouseholdDataForUser("other", "own-household", "{}")).rejects.toThrow(AccessError);
    await expect(exportHouseholdDataForUser("other")).rejects.toThrow(AccessError);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("stoppar importen om en annan flik har bytt till ett annat hushåll", async () => {
    mocks.household.mockResolvedValue({ id: "another-household" });
    await expect(importHouseholdDataForUser("new-user", "own-household", JSON.stringify(backup)))
      .rejects.toThrow("annat hushåll");
    expect(mocks.household).toHaveBeenCalledWith("new-user");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it.each([
    { ...backup, version: 2 },
    { ...backup, members: [] },
    { ...backup, months: [{ ...month, snapshots: [{
      slot: "SECOND_PERSON", incomeAmount: 100, carryOverAmount: 0, createdAt: date, updatedAt: date,
    }] }] },
    { ...backup, months: [month, month] },
    { ...backup, months: [{ ...month, createdAt: "inte ett datum" }] },
    { ...backup, annualBudget: [goal, goal] },
    { ...backup, financingCases: [{ ...comparison, downPayment: comparison.purchasePrice }] },
    { ...backup, financingCases: [{ ...comparison, decision: "LOAN", cashExpenseBackupKey: "unexpected" }] },
  ])("avvisar ogiltiga filer innan något skrivs", async (invalid) => {
    await expect(importHouseholdDataForUser("owner", "own-household", JSON.stringify(invalid))).rejects.toThrow();
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("stoppar en delvis återställning innan skyddade poster i andra månader kan skrivas över", async () => {
    tx.budgetMonth.findFirst.mockResolvedValue({ monthKey: "2024-02" });
    await expect(importHouseholdDataForUser("owner", "own-household", JSON.stringify({
      ...backup, annualBudget: [], loans: [], financingCases: [],
    }))).rejects.toThrow("2024-02");
    const { where } = tx.budgetMonth.findFirst.mock.calls[0][0];
    expect(where.householdId).toBe("own-household");
    expect(where.monthKey).toEqual({ notIn: [month.monthKey] });
    expect(tx.household.update).not.toHaveBeenCalled();
    expect(tx.expense.deleteMany).not.toHaveBeenCalled();
    expect(tx.loan.deleteMany).not.toHaveBeenCalled();
    expect(tx.annualBudgetItem.deleteMany).not.toHaveBeenCalled();
  });

  it.each([
    ["annualBudget", "ANNUAL_SAVING"],
    ["loans", "LOAN_PAYMENT"],
  ])("skyddar äldre öppna månader vid byte av %s från och med svensk månadsväxling", async (section, origin) => {
    vi.useFakeTimers();
    try {
      const midnight = new Date("2024-06-30T22:00:00Z");
      vi.setSystemTime(midnight);
      await importHouseholdDataForUser("owner", "own-household", JSON.stringify({ ...backup, [section]: [] }));
      const { where } = tx.budgetMonth.findFirst.mock.calls[0][0];
      expect(where.OR[0].expenses.some.OR).toContainEqual(expect.objectContaining({
        origin: { in: [origin] },
        OR: expect.arrayContaining([
          { budgetMonth: { monthKey: { lt: "2024-07" } } },
          { budgetMonth: { isLocked: true } },
          { firstPersonPaidAt: { not: null } },
          { secondPersonPaidAt: { not: null } },
        ]),
      }));
      expect(syncAutomaticAnnualSavingExpenses).toHaveBeenCalledWith(expect.objectContaining({ now: midnight }));
    } finally {
      vi.useRealTimers();
    }
  });

  it("avvisar en betalning som länkas till fel sparmål", async () => {
    const entry = { sourceExpenseBackupKey: "saved", amount: expense.amount, createdAt: date, entryType: "CONTRIBUTION" };
    await expect(importHouseholdDataForUser("owner", "own-household", JSON.stringify({
      ...backup,
      months: [{ ...month, expenses: [{ ...expense, backupKey: "saved", isPaid: true, paidAt: date }] }],
      annualBudget: [goal, { ...goal, backupKey: "another-goal", linkedEntries: [entry] }],
    }))).rejects.toThrow("annat sparmål");
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("kopplar bara om en senare kopia när originalet tillhör samma hushåll och månad", async () => {
    const updatedAt = new Date(date);
    const current = [
      { id: "original", budgetMonth: { monthKey: month.monthKey }, updatedAt },
      { id: "copy", recurringSourceExpenseId: "original", budgetMonth: { monthKey: "2024-02" }, updatedAt },
      { id: "other", recurringSourceExpenseId: "unknown", budgetMonth: { monthKey: "2024-02" }, updatedAt },
    ];
    tx.expense.findMany.mockResolvedValue(current);
    const original = {
      ...expense, backupKey: "original", name: "Hyra", origin: "STANDARD", expenseType: "RECURRING",
      annualBudgetItemBackupKey: null, isPaid: false, paidAt: null,
    };
    await importHouseholdDataForUser("owner", "own-household", JSON.stringify({
      ...backup, months: [{ ...month, expenses: [original] }],
    }));
    expect(tx.expense.findMany.mock.calls[0][0].where.budgetMonth).toEqual({ householdId: "own-household" });
    expect(tx.expense.update).toHaveBeenCalledOnce();
    expect(tx.expense.update).toHaveBeenCalledWith({
      where: { id: "copy" }, data: { recurringSourceExpenseId: "local-expense", updatedAt },
    });
    const otherOrigin = { ...original, backupKey: "unrelated" };
    await expect(importHouseholdDataForUser("owner", "own-household", JSON.stringify({
      ...backup, months: [{ ...month, expenses: [otherOrigin] }],
    }))).rejects.toThrow("2024-02");
    expect(tx.expense.deleteMany).toHaveBeenCalledOnce();
  });

  it("bevarar uppgifterna för en person vars inkomst saknas i en äldre backup", async () => {
    const snapshot = { slot: "FIRST_PERSON", incomeAmount: 123, carryOverAmount: 45 };
    await importHouseholdDataForUser("owner", "own-household", JSON.stringify({
      ...backup,
      months: [{ ...month, snapshots: [{ ...snapshot, createdAt: date, updatedAt: date }] }],
      playground: [{
        name: "Test", referenceMonthKey: month.monthKey, sourceMonthKey: null, note: null,
        snapshots: [snapshot], expenses: [],
      }],
    }));
    expect(tx.monthlyPersonSnapshot.upsert).toHaveBeenCalledWith({
      where: { budgetMonthId_userId: { budgetMonthId: "local-month", userId: "partner" } },
      create: { budgetMonthId: "local-month", userId: "partner" },
      update: {},
    });
    const scenario = tx.budgetScenario.create.mock.calls[0][0].data;
    expect(scenario.personSnapshots.create).toMatchObject([
      { userId: "owner", incomeAmount: 123, carryOverAmount: 45 },
      { userId: "partner", incomeAmount: 0, carryOverAmount: 0 },
    ]);
  });

  it.each([
    [{ isPaid: false, paidAt: null, firstPersonPaidAt: date }, 7_002],
    [{ isPaid: false, paidAt: null, secondPersonPaidAt: date }, 3_001],
    [{ isPaid: true, paidAt: date }, 10_003],
  ] as const)("återskapar betalda andelar och justerade mål från äldre v1-filer", async (state, amount) => {
    const legacy = {
      ...backup,
      annualBudget: [goal],
      months: [{ ...month, expenses: [{ ...expense, ...state }], annualSavingOverrideBackupKeys: ["goal-key"] }],
    };
    await importHouseholdDataForUser("owner", "own-household", JSON.stringify(legacy));
    expect(tx.annualSavingEntry.createMany).toHaveBeenCalledWith({
      data: [{
        sourceExpenseId: "local-expense", annualBudgetItemId: "local-goal", updatedByUserId: "owner",
        amount, entryType: "CONTRIBUTION", createdAt: new Date(date),
      }],
    });
    expect(tx.annualSavingOverride.createMany).toHaveBeenCalledWith({
      data: [{
        budgetMonthId: "local-month", annualBudgetItemId: "local-goal",
        amount: 10_003, createdByUserId: "owner",
      }],
    });
  });

  it("respekterar hoppade sparmånader och ändrar inte lån om de saknas i filen", async () => {
    await importHouseholdDataForUser("owner", "own-household", JSON.stringify({
      ...backup,
      annualBudget: [goal],
      months: [{ ...month, annualSavingOverrideBackupKeys: ["goal-key"] }],
    }));
    expect(tx.annualSavingOverride.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ annualBudgetItemId: "local-goal", amount: 0 })],
    });
    expect(tx.loan.deleteMany).not.toHaveBeenCalled();
    expect(tx.expense.deleteMany).toHaveBeenCalledWith({
      where: {
        budgetMonthId: "local-month",
        origin: { notIn: ["LOAN_PAYMENT", "LOAN_EXTRA_PAYMENT", "FINANCING_CASH"] },
        financingCashCase: null,
      },
    });
  });

  it("återställer en delbetald lånepost även i en låst månad utan att skapa framtida utgifter", async () => {
    const installment = {
      sequence: 1, monthKey: month.monthKey, openingPrincipal: 2_000, principalAmount: 1_000,
      interestAmount: 0, feeAmount: 0, totalAmount: 1_000, isPaid: false, paidAt: null,
      firstPersonPaidAt: date, secondPersonPaidAt: null,
    };
    await importHouseholdDataForUser("owner", "own-household", JSON.stringify({
      ...backup,
      loans: [{
        backupKey: "loan", financingCaseBackupKey: null, name: "Cykel", initialPrincipal: 2_000,
        termMonths: 2, setupFee: 0, monthlyFee: 0, amortizationType: "STRAIGHT", startMonth: month.monthKey,
        payerType: "SHARED", status: "ACTIVE", ratePeriods: [], extraPayments: [],
        installments: [installment, { ...installment, sequence: 2, monthKey: "2024-02", firstPersonPaidAt: null }],
      }],
    }));
    expect(tx.expense.create).toHaveBeenCalledOnce();
    expect(tx.expense.create.mock.calls[0][0].data).toMatchObject({
      origin: "LOAN_PAYMENT", budgetMonthId: "local-month", firstPersonPaidAt: new Date(date), isPaid: false,
    });
    expect(tx.loan.create.mock.calls[0][0].data.installments.createMany.data).toMatchObject([
      { sequence: 1, expenseId: "local-expense" },
      { sequence: 2, expenseId: null },
    ]);
    const missingMonth = {
      ...backup, months: [],
      loans: [{
        backupKey: "loan", financingCaseBackupKey: null, name: "Cykel", initialPrincipal: 2_000,
        termMonths: 2, setupFee: 0, monthlyFee: 0, amortizationType: "STRAIGHT", startMonth: month.monthKey,
        payerType: "SHARED", status: "ACTIVE", ratePeriods: [], extraPayments: [], installments: [installment],
      }],
    };
    await expect(importHouseholdDataForUser("owner", "own-household", JSON.stringify(missingMonth))).rejects.toThrow("budgetmånad");
    expect(tx.expense.create).toHaveBeenCalledOnce();
  });

  it("kopplar direktköp och Playground till den nya utgiften utan att lita på gamla databas-ID:n", async () => {
    const cash = {
      ...expense, origin: "FINANCING_CASH", annualBudgetItemBackupKey: null,
      isPaid: false, paidAt: null, backupKey: "old-expense",
    };
    await importHouseholdDataForUser("owner", "own-household", JSON.stringify({
      ...backup,
      months: [{ ...month, expenses: [cash] }],
      financingCases: [{ ...comparison, cashExpenseBackupKey: cash.backupKey }],
      playground: [{
        name: "Test", referenceMonthKey: month.monthKey, sourceMonthKey: month.monthKey, note: null, snapshots: [],
        expenses: [{ ...cash, sourceExpenseBackupKey: cash.backupKey, sourceOrigin: cash.origin, isSystemGenerated: false }],
      }],
    }));
    expect(tx.financingCase.create.mock.calls[0][0].data.cashExpenseId).toBe("local-expense");
    const scenario = tx.budgetScenario.create.mock.calls[0][0].data;
    expect(scenario.expenses.create[0].sourceExpenseId).toBe("local-expense");
  });
});
