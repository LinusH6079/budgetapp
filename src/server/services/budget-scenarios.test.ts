import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createBudgetScenarioForUser,
  deleteBudgetScenarioForUser,
  deleteScenarioExpenseForUser,
  duplicateBudgetScenarioForUser,
  getBudgetScenarioForUser,
  getBudgetScenariosForUser,
  promoteBudgetScenarioForUser,
  renameBudgetScenarioForUser,
  updateBudgetScenarioNoteForUser,
  updateScenarioSnapshotForUser,
  upsertScenarioExpenseForUser,
} from "@/server/services/budget-scenarios";

const db = vi.hoisted(() => ({
  householdMember: { findUnique: vi.fn() },
  budgetScenario: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), updateManyAndReturn: vi.fn(), deleteMany: vi.fn() },
  scenarioExpense: { findFirst: vi.fn(), update: vi.fn(), create: vi.fn(), groupBy: vi.fn(), deleteMany: vi.fn() },
  scenarioPersonSnapshot: { updateManyAndReturn: vi.fn(), createManyAndReturn: vi.fn() },
  budgetMonth: { findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn() },
  $transaction: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ db }));
vi.mock("@/server/services/annual-saving-expenses", () => ({ syncAutomaticAnnualSavingExpenses: vi.fn() }));
vi.mock("@/server/services/loan-payment-sync", () => ({ syncLoanExpenses: vi.fn() }));

const actor = { actorUserId: "alex", scenarioId: "scenario" };
const updatedAt = new Date("2026-10-12T08:13:46.193Z");
const reviewed = { ...actor, expectedUpdatedAt: updatedAt.toISOString() };
const promotion = { ...reviewed, targetMonthKey: "2027-02" };
const expense = {
  id: "shared",
  updatedAt,
  name: "Semester",
  amount: 10_001,
  category: "Resor",
  expenseType: "ONE_TIME",
  planningType: "PLANNED",
  payerType: "SHARED",
  firstPersonSharePercent: 70,
  isSystemGenerated: false,
  sourceOrigin: "STANDARD",
  dueDate: null,
} as const;
const members = [
  { userId: "alex", user: { name: "Alex" } },
  { userId: "kim", user: { name: "Kim" } },
];
const snapshot = { userId: "alex", incomeAmount: 15_000, carryOverAmount: 2_500 };
const scenario = {
  id: actor.scenarioId,
  updatedAt,
  referenceMonthKey: "2027-01",
  name: "Sommar",
  personSnapshots: [snapshot],
  expenses: [expense],
};

function setMembers(count: number) {
  db.householdMember.findUnique.mockResolvedValue({
    household: { id: "home", members: members.slice(0, count) },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  setMembers(2);
  db.budgetScenario.findFirst.mockResolvedValue(scenario);
  db.scenarioExpense.findFirst.mockResolvedValue(expense);
  db.$transaction.mockImplementation((operation) => operation(db));
  db.budgetMonth.create.mockResolvedValue({ id: "new-month" });
});

describe("Playground-listan", () => {
  it("räknar inkomster, saldon och samtliga utgifter utan att hämta utgiftsrader eller namn på medlemmar", async () => {
    db.budgetScenario.findMany.mockResolvedValue([
      {
        id: "full", name: "Januari", referenceMonthKey: "2027-01",
        personSnapshots: [snapshot, { incomeAmount: 5_000, carryOverAmount: 200 }],
      },
      { id: "empty", name: "Februari", referenceMonthKey: "2027-02", personSnapshots: [snapshot] },
    ]);
    db.scenarioExpense.groupBy.mockResolvedValue([{ budgetScenarioId: "full", _sum: { amount: 22_701 } }]);

    const result = await getBudgetScenariosForUser(actor.actorUserId);
    expect(result?.scenarios.map((row) => row.summary)).toEqual([
      { totalExpenses: 22_701, remainingPlanned: -1 },
      { totalExpenses: 0, remainingPlanned: 17_500 },
    ]);
    expect(db.budgetScenario.findMany.mock.calls[0][0]).toMatchObject({
      where: { householdId: "home" },
      select: { personSnapshots: { select: { incomeAmount: true, carryOverAmount: true } } },
    });
    expect(db.budgetScenario.findMany.mock.calls[0][0].select).not.toHaveProperty("expenses");
    expect(db.scenarioExpense.groupBy.mock.calls[0][0].where).toEqual({ budgetScenario: { householdId: "home" } });
    expect(result?.scenarios[0]).not.toHaveProperty("personSnapshots");
  });

  it("hämtar inga belopp utan hushåll", async () => {
    db.householdMember.findUnique.mockResolvedValue(null);
    await expect(getBudgetScenariosForUser(actor.actorUserId)).resolves.toBeNull();
    expect(db.budgetScenario.findMany).not.toHaveBeenCalled();
    expect(db.scenarioExpense.groupBy).not.toHaveBeenCalled();
  });
});

describe("betalare i testbudgeten", () => {
  it.each(["SHARED", "SECOND_PERSON"] as const)("nekar %s i ett ensamhushåll", async (payerType) => {
    setMembers(1);
    await expect(upsertScenarioExpenseForUser({ ...actor, ...expense, payerType })).rejects.toThrow("betalare");
    await expect(upsertScenarioExpenseForUser({ ...reviewed, ...expense, expenseId: expense.id, payerType })).rejects.toThrow("betalare");
    expect(db.scenarioExpense.create).not.toHaveBeenCalled();
    expect(db.scenarioExpense.update).not.toHaveBeenCalled();
  });

  it("räknar hela beloppet för en ensam medlem i en äldre delad plan och stoppar publicering tills betalaren är vald", async () => {
    setMembers(1);
    const { summary, scenario: saved } = await getBudgetScenarioForUser(actor.actorUserId, actor.scenarioId);
    expect(summary.perPerson[0].remainingPlanned).toBe(7_499);
    expect(summary.remainingPlanned).toBe(7_499);
    expect(saved.expenses[0].payerType).toBe("SHARED");

    await expect(promoteBudgetScenarioForUser(promotion)).rejects.toThrow("betalare");
    expect(db.budgetMonth.create).not.toHaveBeenCalled();
  });

  it("behåller en ojämn fördelning och låter den andra personen få det sista öret", async () => {
    const { summary } = await getBudgetScenarioForUser(actor.actorUserId, actor.scenarioId);
    expect(summary.perPerson.map((person) => person.totalExpenses)).toEqual([7_000, 3_001]);
    await upsertScenarioExpenseForUser({ ...reviewed, ...expense, expenseId: expense.id, name: "Resa" });
    expect(db.scenarioExpense.update.mock.calls[0][0].data.firstPersonSharePercent).toBeUndefined();
    expect(db.scenarioExpense.update.mock.calls[0][0].where).toEqual({ id: "shared", budgetScenarioId: "scenario", updatedAt });
    expect(db.budgetScenario.update).toHaveBeenCalledWith({ where: { id: actor.scenarioId }, data: { updatedByUserId: "alex" } });
  });

  it("släpper den gamla fördelningen när en annan betalare väljs", async () => {
    await upsertScenarioExpenseForUser({ ...reviewed, ...expense, expenseId: expense.id, payerType: "FIRST_PERSON" });
    expect(db.scenarioExpense.update.mock.calls[0][0].data.firstPersonSharePercent).toBeNull();

    db.scenarioExpense.findFirst.mockResolvedValue({ ...expense, payerType: "FIRST_PERSON", firstPersonSharePercent: 100 });
    await upsertScenarioExpenseForUser({ ...reviewed, ...expense, expenseId: expense.id });
    expect(db.scenarioExpense.update.mock.calls[1][0].data.firstPersonSharePercent).toBeNull();
  });

  it("fördelar en manuell utgift likadant i den nya månaden och utelämnar automatiska kopior", async () => {
    db.budgetScenario.findFirst.mockResolvedValue({
      ...scenario,
      expenses: [expense, { ...expense, id: "automatic", isSystemGenerated: true }],
    });
    await promoteBudgetScenarioForUser(promotion);
    const created = db.budgetMonth.create.mock.calls[0][0].data.expenses.create;
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ amount: 10_001, payerType: "SHARED", firstPersonSharePercent: 70 });
  });

  it("stoppar ändringar i en testbudget som inte tillhör hushållet", async () => {
    db.budgetScenario.findFirst.mockResolvedValue(null);
    await expect(upsertScenarioExpenseForUser({ ...actor, ...expense })).rejects.toThrow("hittades inte");
    expect(db.budgetScenario.findFirst.mock.calls[0][0].where).toEqual({ id: "scenario", householdId: "home" });
    expect(db.scenarioExpense.create).not.toHaveBeenCalled();
  });
});

describe("samtidiga ändringar", () => {
  it("motsätter sig att en äldre version ersätter eller tar bort en testutgift", async () => {
    const row = { ...reviewed, expenseId: expense.id };
    db.scenarioExpense.findFirst.mockResolvedValue({ ...expense, updatedAt: new Date(updatedAt.getTime() + 1) });
    await expect(upsertScenarioExpenseForUser({ ...row, ...expense })).rejects.toThrow("ändrats");
    db.scenarioExpense.deleteMany.mockResolvedValue({ count: 0 });
    await expect(deleteScenarioExpenseForUser(row)).rejects.toThrow("ändrats");
    expect(db.scenarioExpense.deleteMany).toHaveBeenCalledWith({
      where: { id: expense.id, budgetScenarioId: actor.scenarioId, updatedAt },
    });
    expect(db.scenarioExpense.update).not.toHaveBeenCalled();
    expect(db.budgetScenario.update).not.toHaveBeenCalled();
  });

  it("stoppar gamla formulär för namn, anteckning, borttagning och riktig månad", async () => {
    db.budgetScenario.updateManyAndReturn.mockResolvedValue([]);
    db.budgetScenario.deleteMany.mockResolvedValue({ count: 0 });
    db.budgetScenario.findFirst.mockResolvedValue({ ...scenario, updatedAt: new Date(updatedAt.getTime() + 1) });
    await expect(renameBudgetScenarioForUser({ ...reviewed, name: "Vinter" })).rejects.toThrow("ändrats");
    await expect(updateBudgetScenarioNoteForUser({ ...reviewed, note: "Äldre version" })).rejects.toThrow("ändrats");
    await expect(deleteBudgetScenarioForUser(reviewed)).rejects.toThrow("ändrats");
    await expect(promoteBudgetScenarioForUser(promotion)).rejects.toThrow("ändrats");
    const where = {
      id: actor.scenarioId, updatedAt, household: { members: { some: { userId: actor.actorUserId } } },
    };
    expect(db.budgetScenario.deleteMany).toHaveBeenCalledWith({ where });
    expect(db.budgetScenario.updateManyAndReturn.mock.calls.map(([query]) => query.where)).toEqual([where, where]);
    expect(db.budgetMonth.create).not.toHaveBeenCalled();
  });

  it("läser om medlemmar och budget efter en transaktionskonflikt vid publicering", async () => {
    const conflict = Object.assign(new Error("conflict"), { code: "P2034" });
    db.budgetMonth.create.mockRejectedValueOnce(conflict);
    db.householdMember.findUnique.mockResolvedValueOnce({ household: { id: "home", members: members.slice(0, 1) } });
    db.budgetScenario.findFirst.mockResolvedValue({ ...scenario, expenses: [] });
    await promoteBudgetScenarioForUser(promotion);
    expect(db.$transaction).toHaveBeenCalledTimes(2);
    expect(db.$transaction.mock.calls[0][1].isolationLevel).toBe("Serializable");
    expect(db.budgetScenario.findFirst).toHaveBeenCalledTimes(2);
    expect(db.householdMember.findUnique).toHaveBeenCalledTimes(2);
    expect(db.budgetMonth.create.mock.calls[0][0].data.personSnapshots.create).toHaveLength(1);
    expect(db.budgetMonth.create.mock.calls[1][0].data.personSnapshots.create).toEqual([
      { ...snapshot, updatedByUserId: "alex" },
      { userId: "kim", incomeAmount: 0, carryOverAmount: 0, updatedByUserId: "alex" },
    ]);
  });

  it("visar noll för den som saknas i en äldre budget och skriver inte över ett nyare saldo", async () => {
    const { scenario: current } = await getBudgetScenarioForUser(actor.actorUserId, actor.scenarioId);
    expect(current.personSnapshots[1]).toEqual({
      userId: "kim", user: { name: "Kim" }, incomeAmount: 0, carryOverAmount: 0, updatedAt: null,
    });
    const income = { ...reviewed, targetUserId: "kim", incomeAmount: 13_450, carryOverAmount: 500 };
    db.scenarioPersonSnapshot.createManyAndReturn.mockResolvedValue([]);
    db.scenarioPersonSnapshot.updateManyAndReturn.mockResolvedValue([]);
    await expect(updateScenarioSnapshotForUser({ ...income, expectedUpdatedAt: null })).rejects.toThrow("ändrats");
    await expect(updateScenarioSnapshotForUser(income)).rejects.toThrow("ändrats");
    expect(db.scenarioPersonSnapshot.createManyAndReturn.mock.calls[0][0].skipDuplicates).toBe(true);
    expect(db.scenarioPersonSnapshot.updateManyAndReturn.mock.calls[0][0].where)
      .toEqual({ userId: "kim", budgetScenarioId: actor.scenarioId, updatedAt });
    expect(db.budgetScenario.update).not.toHaveBeenCalled();
  });

  it("avvisar en person från ett annat hushåll innan något belopp sparas", async () => {
    await expect(updateScenarioSnapshotForUser({
      ...reviewed, targetUserId: "utomstående", incomeAmount: 1, carryOverAmount: 0,
    })).rejects.toThrow("tillhör inte hushållet");
    expect(db.scenarioPersonSnapshot.updateManyAndReturn).not.toHaveBeenCalled();
    expect(db.budgetScenario.update).not.toHaveBeenCalled();
  });
});

describe("kopior", () => {
  it("kopierar andelar men inte betalstatus eller Swish-ID från en riktig månad", async () => {
    db.budgetMonth.findFirst.mockResolvedValue({
      monthKey: "2027-01", note: null, personSnapshots: [],
      expenses: [{ ...expense, origin: "STANDARD", isPaid: true, swishId: "SYNTHETIC" }],
    });
    await createBudgetScenarioForUser({ actorUserId: actor.actorUserId, name: "Test", referenceMonthKey: "2026-12", sourceMonthId: "month" });
    const data = db.budgetScenario.create.mock.calls[0][0].data;
    expect(data.referenceMonthKey).toBe("2027-01");
    expect(data.expenses.create[0]).toMatchObject({ firstPersonSharePercent: 70, payerType: "SHARED" });
    expect(data.expenses.create[0]).not.toHaveProperty("isPaid");
    expect(data.expenses.create[0]).not.toHaveProperty("swishId");
  });

  it.each([
    ["Sommar", "Sommar – kopia"],
    ["Å".repeat(120), "Å".repeat(112) + " – kopia"],
    ["S".repeat(111) + "🌿resa", "S".repeat(111) + " – kopia"],
  ])("håller kopian inom namnbegränsningen utan att dela en emoji", async (name, expected) => {
    db.budgetScenario.findFirst.mockResolvedValue({ ...scenario, name });
    await duplicateBudgetScenarioForUser(actor);
    const copy = db.budgetScenario.create.mock.calls[0][0].data;
    expect(copy.name).toBe(expected);
    expect(copy.name.length).toBeLessThanOrEqual(120);
    expect(copy.expenses.create[0].firstPersonSharePercent).toBe(70);
    expect(copy.personSnapshots.create[1]).toEqual({ userId: "kim", incomeAmount: 0, carryOverAmount: 0, updatedByUserId: "alex" });
  });
});
