import {
  type Prisma,
  AnnualBudgetRecurrence,
  AnnualSavingMode,
  AnnualSavingEntryType,
  ExpenseType,
  PayerType,
  PlanningType,
} from "@prisma/client";
import { cache } from "react";

import {
  annualBudgetCurrentMonthKey as stockholmMonthKey,
  calculateAnnualBudget,
  netReservedAmount,
  nextYearlySavingStartMonth,
} from "@/lib/annual-budget-calculations";
import { db } from "@/lib/db";
import { annualPlanRelations } from "@/lib/types";
import { BudgetError, assertMonthEditable } from "@/server/services/access";
import { syncAutomaticAnnualSavingExpenses } from "@/server/services/annual-saving-expenses";
import { getHouseholdForUser } from "@/server/services/households";

function nextYearDueMonth(monthKey: string, now: Date) {
  const [year, month] = monthKey.split("-");
  let nextYear = Number(year) + 1;

  while (`${nextYear}-${month}` <= stockholmMonthKey(now)) {
    nextYear += 1;
  }

  return `${nextYear}-${month}`;
}

export async function getAnnualBudgetForUser(
  userId: string,
  now = new Date(),
) {
  const household = await getHouseholdForUser(userId);

  if (!household) {
    return null;
  }

  const { items, remainingThisMonth } = await db.$transaction(async (tx) => {
    const items = await tx.annualBudgetItem.findMany({
      where: { householdId: household.id, isArchived: false },
      include: {
        ...annualPlanRelations,
        updatedByUser: { select: { name: true } },
      },
      orderBy: [{ dueMonth: "asc" }, { name: "asc" }],
    });
    const remainingThisMonth = await syncAutomaticAnnualSavingExpenses({
      tx, householdId: household.id, actorUserId: userId, now, loadedItems: items,
    });
    return { items, remainingThisMonth };
  }, { maxWait: 5_000, timeout: 20_000 });
  const itemsById = new Map(items.map((item) => [item.id, item]));
  const calculation = calculateAnnualBudget(
    items.map((item) => ({
      ...item,
      plannedThisMonth: remainingThisMonth.get(item.id),
      entries: item.entries.filter((entry) => {
        if (entry.entryType === AnnualSavingEntryType.WITHDRAWAL) {
          return true;
        }

        const contributionMonth =
          entry.sourceExpense?.budgetMonth.monthKey ??
          stockholmMonthKey(entry.createdAt);
        return contributionMonth <= item.dueMonth;
      }),
      monthlyOverrides: item.savingOverrides.map((override) => ({
        monthKey: override.budgetMonth.monthKey,
        amount: override.amount,
      })),
    })),
    now,
  );
  const activeMonthKey = stockholmMonthKey(now);
  const contributedThisMonth = items.reduce(
    (total, item) =>
      total +
      item.entries.reduce(
        (sum, entry) =>
          sum +
          (entry.entryType === AnnualSavingEntryType.CONTRIBUTION &&
          stockholmMonthKey(entry.createdAt) === activeMonthKey
            ? entry.amount
            : 0),
        0,
      ),
    0,
  );

  return {
    ...calculation,
    contributedThisMonth,
    // Paid shares and direct deposits have already reduced each plan.
    // They cannot pay for an unrelated goal a second time.
    remainingRecommendedThisMonth: calculation.recommendedThisMonth,
    items: calculation.items.map((calculated) => {
      const source = itemsById.get(calculated.id)!;
      // A withdrawal consumes the previous cycle's manual contributions.
      // Keep the same (createdAt, id) order as the transactional undo check.
      const latestManualEntry = [...source.entries].reverse().find((entry) => !entry.sourceExpenseId);

      return {
        ...source,
        ...calculated,
        savingRates: source.savingRates,
        latestContribution: latestManualEntry?.entryType === AnnualSavingEntryType.CONTRIBUTION
          ? { id: latestManualEntry.id, amount: latestManualEntry.amount }
          : null,
      };
    }),
  };
}

export const getAnnualBudgetOptionsForUser = cache(async (userId: string) => {
  const household = await getHouseholdForUser(userId);

  if (!household) {
    return [];
  }

  return db.annualBudgetItem.findMany({
    where: {
      householdId: household.id,
      isArchived: false,
    },
    select: {
      id: true,
      name: true,
    },
    orderBy: [
      { dueMonth: "asc" },
      { name: "asc" },
    ],
  });
});

export async function upsertAnnualBudgetItemForUser(input: {
  actorUserId: string;
  itemId?: string | null;
  expectedUpdatedAt?: string;
  name: string;
  targetAmount: number;
  savingStartMonth: string;
  dueMonth: string;
  category: string;
  recurrence: AnnualBudgetRecurrence;
  savingMode: AnnualSavingMode;
  firstPersonSharePercent: number;
  singleMonthOnly: boolean;
  initialSavingMonth?: string | null;
  initialSavingEndMonth?: string | null;
  initialMonthlyAmount?: number | null;
}) {
  const household = await getHouseholdForUser(input.actorUserId);

  if (!household) {
    throw new BudgetError("Du behöver ett hushåll innan du kan skapa en årskostnad.");
  }

  const data = {
    name: input.name,
    targetAmount: input.targetAmount,
    savingStartMonth: input.savingStartMonth,
    dueMonth: input.dueMonth,
    category: input.category || null,
    recurrence: input.recurrence,
    savingMode: input.savingMode,
    firstPersonSharePercent: input.firstPersonSharePercent,
    singleMonthOnly: input.singleMonthOnly,
    updatedByUserId: input.actorUserId,
  };

  if (!input.itemId) {
    return db.$transaction(async (tx) => {
      const createdItem = await tx.annualBudgetItem.create({
        data: {
          householdId: household.id,
          ...data,
        },
      });
      if (
        input.savingMode === AnnualSavingMode.CUSTOM_SCHEDULE &&
        input.initialSavingMonth &&
        input.initialMonthlyAmount
      ) {
        await tx.annualSavingRate.create({
          data: {
            annualBudgetItemId: createdItem.id,
            startMonth: input.initialSavingMonth,
            endMonth: input.initialSavingEndMonth ?? null,
            monthlyAmount: input.initialMonthlyAmount,
            updatedByUserId: input.actorUserId,
          },
        });
      }
      await syncAutomaticAnnualSavingExpenses({
        tx,
        householdId: household.id,
        actorUserId: input.actorUserId,
      });
      return createdItem;
    }, { maxWait: 5_000, timeout: 20_000 });
  }

  const { itemId, expectedUpdatedAt } = input;
  if (!expectedUpdatedAt) {
    throw new BudgetError("Öppna årskostnaden igen innan du sparar ändringarna.");
  }

  return db.$transaction(async (tx) => {
    // Apply the version check in the write itself so an old form cannot
    // reset a yearly goal after another member has settled it.
    const [updatedItem] = await tx.annualBudgetItem.updateManyAndReturn({
      where: {
        id: itemId,
        householdId: household.id,
        isArchived: false,
        updatedAt: new Date(expectedUpdatedAt),
      },
      data,
    });
    if (!updatedItem) {
      throw new BudgetError("Årskostnaden har ändrats eller avslutats. Kontrollera planen igen.");
    }
    if (
      input.savingMode === AnnualSavingMode.CUSTOM_SCHEDULE &&
      input.initialSavingMonth &&
      input.initialMonthlyAmount
    ) {
      await tx.annualSavingRate.upsert({
        where: {
          annualBudgetItemId_startMonth: {
            annualBudgetItemId: itemId,
            startMonth: input.initialSavingMonth,
          },
        },
        create: {
          annualBudgetItemId: itemId,
          startMonth: input.initialSavingMonth,
          endMonth: input.initialSavingEndMonth ?? null,
          monthlyAmount: input.initialMonthlyAmount,
          updatedByUserId: input.actorUserId,
        },
        update: {
          monthlyAmount: input.initialMonthlyAmount,
          endMonth: input.initialSavingEndMonth ?? null,
          updatedByUserId: input.actorUserId,
        },
      });
    }
    await syncAutomaticAnnualSavingExpenses({
      tx,
      householdId: household.id,
      actorUserId: input.actorUserId,
    });
    return updatedItem;
  }, { maxWait: 5_000, timeout: 20_000 });
}

// Claim the reviewed version and check membership in the same statement.
// Deposits can be independent. Plan changes must match the displayed version.
async function claimActiveItem(
  tx: Prisma.TransactionClient,
  input: { itemId: string; actorUserId: string; expectedUpdatedAt?: string; dueMonth?: string },
  changes: { savingMode?: AnnualSavingMode; isArchived?: boolean } = {},
) {
  const [item] = await tx.annualBudgetItem.updateManyAndReturn({
    where: {
      id: input.itemId,
      isArchived: false,
      dueMonth: input.dueMonth,
      updatedAt: input.expectedUpdatedAt ? new Date(input.expectedUpdatedAt) : undefined,
      household: { members: { some: { userId: input.actorUserId } } },
    },
    data: { updatedByUserId: input.actorUserId, ...changes },
  });
  if (!item) {
    throw new BudgetError("Årskostnaden har ändrats eller avslutats. Kontrollera planen igen.");
  }
  return item;
}

export async function addAnnualContributionForUser(input: {
  actorUserId: string;
  itemId: string;
  amount: number;
}) {
  return db.$transaction(async (tx) => {
    const item = await claimActiveItem(tx, input);
    const entry = await tx.annualSavingEntry.create({
      data: {
        annualBudgetItemId: item.id,
        amount: input.amount,
        entryType: AnnualSavingEntryType.CONTRIBUTION,
        updatedByUserId: input.actorUserId,
      },
    });

    await syncAutomaticAnnualSavingExpenses({
      tx,
      householdId: item.householdId,
      actorUserId: input.actorUserId,
    });

    return entry;
  });
}

export async function upsertAnnualSavingRateForUser(input: {
  expectedUpdatedAt: string;
  actorUserId: string;
  itemId: string;
  startMonth: string;
  endMonth?: string | null;
  monthlyAmount: number;
}) {
  return db.$transaction(async (tx) => {
    const item = await claimActiveItem(tx, input, { savingMode: AnnualSavingMode.CUSTOM_SCHEDULE });
    if (input.startMonth < item.dueMonth && !input.endMonth) {
      throw new BudgetError(
        "Ange när det tillfälliga beloppet ska sluta så att målet kan räknas om.",
      );
    }
    const rate = await tx.annualSavingRate.upsert({
      where: {
        annualBudgetItemId_startMonth: {
          annualBudgetItemId: item.id,
          startMonth: input.startMonth,
        },
      },
      create: {
        annualBudgetItemId: item.id,
        startMonth: input.startMonth,
        endMonth: input.endMonth ?? null,
        monthlyAmount: input.monthlyAmount,
        updatedByUserId: input.actorUserId,
      },
      update: {
        monthlyAmount: input.monthlyAmount,
        endMonth: input.endMonth ?? null,
        updatedByUserId: input.actorUserId,
      },
    });

    await syncAutomaticAnnualSavingExpenses({
      tx,
      householdId: item.householdId,
      actorUserId: input.actorUserId,
    });

    return rate;
  });
}

export async function deleteAnnualSavingRateForUser(input: {
  expectedUpdatedAt: string;
  actorUserId: string;
  itemId: string;
  rateId: string;
}) {
  return db.$transaction(async (tx) => {
    const item = await claimActiveItem(tx, input);
    const deleted = await tx.annualSavingRate.deleteMany({
      where: {
        id: input.rateId,
        annualBudgetItemId: item.id,
      },
    });

    if (deleted.count === 0) {
      throw new BudgetError("Sparsteget hittades inte.");
    }

    await syncAutomaticAnnualSavingExpenses({
      tx,
      householdId: item.householdId,
      actorUserId: input.actorUserId,
    });

    return deleted;
  });
}

export async function undoLatestAnnualContributionForUser(input: {
  actorUserId: string;
  itemId: string;
  entryId: string;
}) {
  return db.$transaction(async (tx) => {
    const item = await claimActiveItem(tx, input);
    const latest = await tx.annualSavingEntry.findFirst({
      where: {
        annualBudgetItemId: item.id,
        sourceExpenseId: null,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: { id: true, entryType: true },
    });
    if (latest?.entryType !== AnnualSavingEntryType.CONTRIBUTION || latest.id !== input.entryId) {
      throw new BudgetError("Den senaste insättningen har ändrats. Kontrollera beloppet igen.");
    }
    const entry = await tx.annualSavingEntry.delete({ where: { id: latest.id } });
    await syncAutomaticAnnualSavingExpenses({
      tx,
      householdId: item.householdId,
      actorUserId: input.actorUserId,
    });
    return entry;
  });
}

export async function archiveAnnualBudgetItemForUser(input: {
  actorUserId: string;
  itemId: string;
  expectedUpdatedAt: string;
}) {
  return db.$transaction(async (tx) => {
    const archivedItem = await claimActiveItem(tx, input, { isArchived: true });
    await syncAutomaticAnnualSavingExpenses({
      tx,
      householdId: archivedItem.householdId,
      actorUserId: input.actorUserId,
    });
    return archivedItem;
  });
}

export async function settleAnnualBudgetItemForUser(input: {
  expectedUpdatedAt: string;
  actorUserId: string;
  itemId: string;
  dueMonth: string;
  monthId: string;
  amount: number;
  payerType: PayerType;
}) {
  return db.$transaction(async (tx) => {
    // Bind the form to the displayed cycle, including on a yearly goal.
    // The second submission cannot consume the next year's savings.
    await claimActiveItem(tx, input);
    const item = await tx.annualBudgetItem.findUniqueOrThrow({
      where: { id: input.itemId },
      include: {
        entries: {
          include: {
            sourceExpense: { select: { budgetMonth: { select: { monthKey: true } } } },
          },
        },
        household: { select: { _count: { select: { members: true } } } },
      },
    });
    const month = await tx.budgetMonth.findFirst({
      where: { id: input.monthId, householdId: item.householdId },
      select: { id: true, isLocked: true },
    });
    if (!month) throw new BudgetError("Månaden hittades inte.");
    assertMonthEditable(month.isLocked);
    if (input.payerType !== PayerType.FIRST_PERSON && item.household._count.members < 2) {
      throw new BudgetError("Den andra personen har inte gått med i hushållet ännu.");
    }

    const paidAt = new Date();
    const reservedAmount = netReservedAmount(
      item.entries.filter((entry) => {
        if (entry.entryType === AnnualSavingEntryType.WITHDRAWAL) return true;
        const contributionMonth = entry.sourceExpense?.budgetMonth.monthKey ??
          stockholmMonthKey(entry.createdAt);
        return contributionMonth <= item.dueMonth;
      }),
    );

    const expense = await tx.expense.create({
      data: {
        budgetMonthId: month.id,
        name: item.name,
        amount: input.amount,
        category: item.category || "Årskostnad",
        expenseType: ExpenseType.ONE_TIME,
        planningType: PlanningType.PLANNED,
        payerType: input.payerType,
        isPaid: true,
        paidAt,
        firstPersonPaidAt:
          input.payerType === PayerType.SECOND_PERSON ? null : paidAt,
        secondPersonPaidAt:
          input.payerType === PayerType.FIRST_PERSON ? null : paidAt,
        updatedByUserId: input.actorUserId,
      },
    });

    if (reservedAmount > 0) {
      await tx.annualSavingEntry.create({
        data: {
          annualBudgetItemId: item.id,
          amount: reservedAmount,
          entryType: AnnualSavingEntryType.WITHDRAWAL,
          updatedByUserId: input.actorUserId,
        },
      });
    }

    const isYearly = item.recurrence === AnnualBudgetRecurrence.YEARLY;
    const nextDueMonth = isYearly
      ? nextYearDueMonth(item.dueMonth, paidAt)
      : item.dueMonth;
    await tx.annualBudgetItem.update({
      where: {
        id: item.id,
      },
      data: {
        isArchived: !isYearly,
        savingStartMonth:
          isYearly
            ? nextYearlySavingStartMonth({
                currentDueMonth: item.dueMonth,
                nextDueMonth,
                singleMonthOnly: item.singleMonthOnly,
              })
            : item.savingStartMonth,
        dueMonth: nextDueMonth,
        updatedByUserId: input.actorUserId,
      },
    });

    await syncAutomaticAnnualSavingExpenses({
      tx,
      householdId: item.householdId,
      actorUserId: input.actorUserId,
    });

    return expense;
  });
}
