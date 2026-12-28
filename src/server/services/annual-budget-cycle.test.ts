import { beforeEach, describe, expect, it, vi } from "vitest";

import { annualBudgetItemSchema } from "@/lib/validations";
import {
  getAnnualBudgetForUser,
  undoLatestAnnualContributionForUser,
  upsertAnnualBudgetItemForUser,
} from "@/server/services/annual-budget";
import { syncAutomaticAnnualSavingExpenses } from "@/server/services/annual-saving-expenses";

const tx = vi.hoisted(() => ({
  annualBudgetItem: {
    findFirst: vi.fn(), findMany: vi.fn(), updateMany: vi.fn(), updateManyAndReturn: vi.fn(),
  },
  annualSavingEntry: { findFirst: vi.fn(), delete: vi.fn() },
}));
vi.mock("@/lib/db", () => ({
  db: {
    annualBudgetItem: tx.annualBudgetItem,
    $transaction: (operation: (client: typeof tx) => unknown) => operation(tx),
  },
}));
vi.mock("@/server/services/households", () => ({ getHouseholdForUser: async () => ({ id: "home" }) }));
vi.mock("@/server/services/annual-saving-expenses", () => ({ syncAutomaticAnnualSavingExpenses: vi.fn() }));

const now = new Date("2027-01-03T12:00:00Z");
const input = {
  actorUserId: "user", itemId: "c123456789012345678901234", name: "Försäkring",
  targetAmount: 10_000, category: "Bil", recurrence: "YEARLY", savingMode: "TARGET_BY_DATE",
  savingStartMonth: "2027-01", dueMonth: "2027-12", singleMonthOnly: false,
  firstPersonSharePercent: 50, expectedUpdatedAt: now.toISOString(),
} as const;
const goal = { ...input, id: input.itemId, householdId: "home", savingOverrides: [], savingRates: [] };
const old = {
  id: "old", entryType: "CONTRIBUTION", amount: 10_000, sourceExpenseId: null,
  createdAt: new Date("2026-12-01T10:00:00Z"),
};
const withdrawal = {
  ...old, id: "settled", entryType: "WITHDRAWAL", createdAt: new Date("2026-12-15T10:00:00Z"),
};
const current = { ...old, id: "current", amount: 1_000, createdAt: now };
const automatic = { ...current, id: "scheduled", sourceExpenseId: "expense", amount: 500 };

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(syncAutomaticAnnualSavingExpenses).mockResolvedValue(new Map());
  tx.annualBudgetItem.findFirst.mockResolvedValue(goal);
  tx.annualBudgetItem.updateManyAndReturn.mockResolvedValue([goal]);
});

describe("ångra en insättning på ett årligt mål", () => {
  it("räknar inte redan inbetalda pengar en andra gång när ett annat mål återstår", async () => {
    const second = { ...goal, id: "another", entries: [] };
    tx.annualBudgetItem.findMany.mockResolvedValue([{ ...goal, entries: [current] }, second]);
    vi.mocked(syncAutomaticAnnualSavingExpenses).mockResolvedValue(new Map([[goal.id, 0], [second.id, 500]]));
    const budget = await getAnnualBudgetForUser(input.actorUserId, now);
    expect(budget?.remainingRecommendedThisMonth).toBe(500);
    expect(budget?.contributedThisMonth).toBe(1_000);
    expect(budget?.items.map((item) => item.recommendedMonthlyAmount)).toEqual([0, 500]);
    expect(tx.annualBudgetItem.findMany).toHaveBeenCalledOnce();
  });

  it("döljer en redan använd insättning även när senare sparande kommer från en utgift", async () => {
    tx.annualBudgetItem.findMany.mockResolvedValue([{ ...goal, entries: [old, withdrawal, automatic] }]);
    const budget = await getAnnualBudgetForUser(input.actorUserId, now);
    expect(budget?.items[0]).toMatchObject({ latestContribution: null, reservedAmount: 500 });
  });

  it.each([old.id, withdrawal.id])("avvisar en gammal insättning eller själva uttaget (%s)", async (entryId) => {
    tx.annualSavingEntry.findFirst.mockResolvedValue(withdrawal);
    await expect(undoLatestAnnualContributionForUser({ ...input, entryId })).rejects.toThrow("ändrats");
    expect(tx.annualSavingEntry.findFirst).toHaveBeenCalledWith({
      where: { annualBudgetItemId: goal.id, sourceExpenseId: null },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, entryType: true },
    });
    expect(tx.annualSavingEntry.delete).not.toHaveBeenCalled();
    expect(syncAutomaticAnnualSavingExpenses).not.toHaveBeenCalled();
  });

  it("visar och ångrar den senaste manuella insättningen i nästa period", async () => {
    tx.annualBudgetItem.findMany.mockResolvedValue([{ ...goal, entries: [old, withdrawal, current, automatic] }]);
    const budget = await getAnnualBudgetForUser(input.actorUserId, now);
    expect(budget?.items[0]).toMatchObject({
      latestContribution: { id: current.id, amount: current.amount }, reservedAmount: 1_500,
    });
    tx.annualSavingEntry.findFirst.mockResolvedValue(current);
    await undoLatestAnnualContributionForUser({ ...input, entryId: current.id });
    expect(tx.annualSavingEntry.delete).toHaveBeenCalledWith({ where: { id: current.id } });
  });
});

describe("redigering av ett årligt mål", () => {
  it("kräver en giltig tidsstämpel bara vid redigering", async () => {
    const form = { ...input, singleMonthOnly: "false", targetAmount: "100" };
    expect(annualBudgetItemSchema.safeParse(form).success).toBe(true);
    expect(annualBudgetItemSchema.safeParse({ ...form, expectedUpdatedAt: "ogiltig" }).success).toBe(false);
    const unversioned = { ...form, expectedUpdatedAt: undefined };
    expect(annualBudgetItemSchema.safeParse(unversioned).success).toBe(false);
    expect(annualBudgetItemSchema.safeParse({ ...unversioned, itemId: "" }).success).toBe(true);
    await expect(upsertAnnualBudgetItemForUser({ ...input, expectedUpdatedAt: undefined })).rejects.toThrow("igen");
    expect(tx.annualBudgetItem.updateManyAndReturn).not.toHaveBeenCalled();
  });

  it("kan inte skriva tillbaka ett gammalt slutdatum efter betalning", async () => {
    tx.annualBudgetItem.updateManyAndReturn.mockResolvedValue([]);
    await expect(upsertAnnualBudgetItemForUser(input)).rejects.toThrow("ändrats");
    expect(tx.annualBudgetItem.updateManyAndReturn).toHaveBeenCalledWith({
      where: { id: goal.id, householdId: "home", isArchived: false, updatedAt: now },
      data: expect.objectContaining({ dueMonth: input.dueMonth }),
    });
    expect(syncAutomaticAnnualSavingExpenses).not.toHaveBeenCalled();
  });

  it("låter hushållet ändra slutdatumet på en aktuell plan", async () => {
    const dueMonth = "2028-01";
    tx.annualBudgetItem.updateManyAndReturn.mockResolvedValue([{ ...goal, dueMonth }]);
    await expect(upsertAnnualBudgetItemForUser({ ...input, dueMonth })).resolves.toMatchObject({ dueMonth });
    expect(syncAutomaticAnnualSavingExpenses).toHaveBeenCalledOnce();
  });
});
