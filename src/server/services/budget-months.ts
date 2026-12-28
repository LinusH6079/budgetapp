import { cache } from "react";
import type { ExpenseOrigin, Prisma } from "@prisma/client";
import { buildMonthSummary } from "@/lib/budget-calculations";
import { compareMonthKeys, getNextMonthKey, getPreviousMonthKey, isMonthKey } from "@/lib/date";
import { db } from "@/lib/db";
import { getBudgetMonthKeyForPayCycle } from "@/lib/pay-cycle";
import { budgetMonthDetailsArgs, expenseAmounts, snapshotAmounts } from "@/lib/types";
import { BudgetError, assertMonthEditable } from "@/server/services/access";
import { syncAutomaticAnnualSavingExpenses } from "@/server/services/annual-saving-expenses";
import { getHouseholdForUser, mapMembersToSlots } from "@/server/services/households";
import { syncLoanExpenses } from "@/server/services/loan-payment-sync";
import { runSerializable } from "@/server/services/transactions";

type RecurringExpenseSource = {
  id: string;
  name: string;
  amount: number;
  category: string;
  expenseType: "RECURRING" | "ONE_TIME";
  origin: ExpenseOrigin;
  planningType: "PLANNED" | "UNPLANNED";
  payerType: "FIRST_PERSON" | "SECOND_PERSON" | "SHARED";
  firstPersonSharePercent?: number | null;
  dueDate: Date | null;
  note: string | null;
};

function dueDateForMonth(sourceDate: Date | null, monthKey: string) {
  if (!sourceDate) {
    return null;
  }

  const [year, month] = monthKey.split("-").map(Number);
  const maxDay = new Date(year, month, 0).getDate();
  const originalDay = sourceDate.getUTCDate();
  return new Date(Date.UTC(year, month - 1, Math.min(originalDay, maxDay), 12));
}

export function buildRecurringExpenseCopyData(
  expense: RecurringExpenseSource,
  targetMonthId: string,
  targetMonthKey: string,
  updatedByUserId: string,
) {
  return {
    budgetMonthId: targetMonthId,
    recurringSourceExpenseId: expense.id,
    name: expense.name,
    amount: expense.amount,
    category: expense.category,
    expenseType: expense.expenseType,
    origin: "STANDARD" as const,
    planningType: expense.planningType,
    payerType: expense.payerType,
    firstPersonSharePercent: expense.firstPersonSharePercent ?? null,
    dueDate: dueDateForMonth(expense.dueDate, targetMonthKey),
    isPaid: false,
    paidAt: null,
    firstPersonPaidAt: null,
    secondPersonPaidAt: null,
    firstPersonSwishId: null,
    secondPersonSwishId: null,
    note: expense.note,
    updatedByUserId,
  };
}

export function buildRecurringExpenseCopies<T extends RecurringExpenseSource>(
  month: { expenses: T[] },
  targetMonthId: string,
  targetMonthKey: string,
  updatedByUserId: string,
) {
  return month.expenses
    .filter(
      (expense) =>
        expense.expenseType === "RECURRING" && expense.origin === "STANDARD",
    )
    .map((expense) =>
      buildRecurringExpenseCopyData(expense, targetMonthId, targetMonthKey, updatedByUserId),
    );
}

async function requireMonthAccessById(userId: string, monthId: string, tx: Prisma.TransactionClient = db) {
  const month = await tx.budgetMonth.findFirst({
    where: { id: monthId, household: { members: { some: { userId } } } },
    select: {
      householdId: true, monthKey: true, isLocked: true,
      household: { select: { members: { select: { userId: true } } } },
    },
  });
  if (!month) throw new BudgetError("Månaden hittades inte.");
  return month;
}

export const getMonthsForUser = cache(async (userId: string) => {
  const household = await getHouseholdForUser(userId);

  if (!household) {
    return [];
  }

  return db.budgetMonth.findMany({
    where: {
      householdId: household.id,
    },
    orderBy: {
      monthKey: "desc",
    },
    select: {
      id: true,
      monthKey: true,
      isLocked: true,
      updatedAt: true,
    },
  });
});

export const getMonthPageData = cache(async (userId: string, monthKey: string) => {
  if (!isMonthKey(monthKey)) return null;

  const household = await getHouseholdForUser(userId);

  if (!household) {
    return null;
  }

  const [activeMonth, previousMonth] = await Promise.all([
    db.budgetMonth.findUnique({
      where: {
        householdId_monthKey: { householdId: household.id, monthKey },
      },
      ...budgetMonthDetailsArgs,
    }),
    db.budgetMonth.findUnique({
      where: {
        householdId_monthKey: {
          householdId: household.id,
          monthKey: getPreviousMonthKey(monthKey),
        },
      },
      select: {
        monthKey: true,
        personSnapshots: { select: snapshotAmounts },
        expenses: { select: expenseAmounts },
      },
    }),
  ]);

  if (!activeMonth) return null;

  const orderedMembers = mapMembersToSlots(household);
  // Old files can omit one person. Use the same zero balance for both
  // the income form and the prior month's carry-over comparison.
  const personSnapshots = orderedMembers.map(({ userId, name }) => ({
    userId, incomeAmount: 0, carryOverAmount: 0, updatedAt: null,
    ...activeMonth.personSnapshots.find((row) => row.userId === userId),
    user: { name },
  }));

  const summary = buildMonthSummary({
    monthKey: activeMonth.monthKey,
    snapshots: personSnapshots,
    expenses: activeMonth.expenses,
    orderedMembers,
  });

  const previousSummary = previousMonth
    ? buildMonthSummary({
        monthKey: previousMonth.monthKey,
        snapshots: previousMonth.personSnapshots,
        expenses: previousMonth.expenses,
        orderedMembers,
        nextMonthSnapshots: personSnapshots,
      })
    : null;

  return {
    household,
    activeMonth: { ...activeMonth, personSnapshots },
    summary,
    previousSummary,
  };
});

export async function createMonthForUser(input: {
  userId: string;
  monthKey: string;
  copyRecurringFromMonthId?: string | null;
}) {
  return runSerializable(
    async (tx) => {
      // The invite transaction reads existing months and creates snapshots for
      // the new member. A simultaneous month creation must see that member too.
      const household = await tx.household.findFirst({
        where: { members: { some: { userId: input.userId } } },
        select: { id: true, members: { select: { userId: true } } },
      });

      if (!household) {
        throw new BudgetError("Du behöver ett hushåll innan du kan skapa månader.");
      }

      const sourceMonth = input.copyRecurringFromMonthId
        ? await tx.budgetMonth.findFirst({
            where: { id: input.copyRecurringFromMonthId, householdId: household.id },
            select: {
              expenses: {
                where: { expenseType: "RECURRING", origin: "STANDARD" },
                select: {
                  id: true, name: true, amount: true, category: true, expenseType: true,
                  origin: true, planningType: true, payerType: true, firstPersonSharePercent: true,
                  dueDate: true, note: true,
                },
              },
            },
          })
        : null;

      if (input.copyRecurringFromMonthId && !sourceMonth) {
        throw new BudgetError("Källmånaden hittades inte i hushållet.");
      }

      const [month] = await tx.budgetMonth.createManyAndReturn({
        data: [{
          householdId: household.id,
          monthKey: input.monthKey,
          updatedByUserId: input.userId,
        }],
        skipDuplicates: true,
      });
      if (!month) throw new BudgetError("Den månaden finns redan.");

      const snapshotData = household.members.map((member) => ({
        budgetMonthId: month.id,
        userId: member.userId,
        updatedByUserId: input.userId,
        incomeAmount: 0,
        carryOverAmount: 0,
      }));

      if (snapshotData.length > 0) {
        await tx.monthlyPersonSnapshot.createMany({
          data: snapshotData,
        });
      }

      if (sourceMonth) {
        const recurringExpenses = buildRecurringExpenseCopies(
          sourceMonth,
          month.id,
          input.monthKey,
          input.userId,
        );

        if (recurringExpenses.length > 0) {
          await tx.expense.createMany({
            data: recurringExpenses,
          });
        }
      }

      await syncAutomaticAnnualSavingExpenses({
        tx,
        householdId: household.id,
        actorUserId: input.userId,
      });
      await syncLoanExpenses({
        tx,
        householdId: household.id,
        actorUserId: input.userId,
      });

      return month;
    },
    {
      maxWait: 5_000,
      timeout: 20_000,
    },
  );
}

export async function createNextMonthForUser(userId: string, currentMonthKey: string) {
  const household = await getHouseholdForUser(userId);

  if (!household) {
    throw new BudgetError("Du behöver ett hushåll innan du kan skapa nästa månad.");
  }

  const currentMonth = await db.budgetMonth.findUnique({
    where: {
      householdId_monthKey: {
        householdId: household.id,
        monthKey: currentMonthKey,
      },
    },
  });

  if (!currentMonth) {
    throw new BudgetError("Nuvarande månad hittades inte.");
  }

  return createMonthForUser({
    userId,
    monthKey: getNextMonthKey(currentMonthKey),
    copyRecurringFromMonthId: currentMonth.id,
  });
}

export async function updateSnapshotValuesForUser(input: {
  actorUserId: string;
  monthId: string;
  targetUserId: string;
  incomeAmount: number;
  carryOverAmount: number;
  expectedUpdatedAt: string | null;
}) {
  return runSerializable(async (tx) => {
    const month = await requireMonthAccessById(input.actorUserId, input.monthId, tx);
    assertMonthEditable(month.isLocked);
    if (!month.household.members.some((member) => member.userId === input.targetUserId)) {
      throw new BudgetError("Användaren hör inte till hushållet.");
    }

    const identity = { budgetMonthId: input.monthId, userId: input.targetUserId };
    const data = {
      incomeAmount: input.incomeAmount,
      carryOverAmount: input.carryOverAmount,
      updatedByUserId: input.actorUserId,
    };
    const [snapshot] = input.expectedUpdatedAt === null
      ? await tx.monthlyPersonSnapshot.createManyAndReturn({
          data: [{ ...identity, ...data }], skipDuplicates: true,
        })
      : await tx.monthlyPersonSnapshot.updateManyAndReturn({
          where: {
            ...identity, updatedAt: new Date(input.expectedUpdatedAt), budgetMonth: { isLocked: false },
          },
          data,
        });
    if (!snapshot) throw new BudgetError("Månadsvärdena har ändrats. Kontrollera beloppen och försök igen.");
    return snapshot;
  });
}

export async function updateMonthNoteForUser(input: {
  actorUserId: string;
  monthId: string;
  note: string;
  expectedUpdatedAt: string;
}) {
  const [month] = await db.budgetMonth.updateManyAndReturn({
    where: {
      id: input.monthId,
      household: { members: { some: { userId: input.actorUserId } } },
      isLocked: false,
      updatedAt: new Date(input.expectedUpdatedAt),
    },
    data: {
      note: input.note,
      updatedByUserId: input.actorUserId,
    },
  });
  if (!month) {
    const current = await requireMonthAccessById(input.actorUserId, input.monthId);
    assertMonthEditable(current.isLocked);
    throw new BudgetError("Månaden har ändrats. Läs den senaste anteckningen och försök igen.");
  }
  return month;
}

export async function toggleMonthLockForUser(input: {
  actorUserId: string;
  monthId: string;
  nextLockedState: "lock" | "unlock";
}) {
  await requireMonthAccessById(input.actorUserId, input.monthId);

  return db.budgetMonth.update({
    where: {
      id: input.monthId,
    },
    data: {
      isLocked: input.nextLockedState === "lock",
      updatedByUserId: input.actorUserId,
    },
  });
}

export function getRedirectMonthKeyAfterDeletion(
  monthKeys: string[],
  deletedMonthKey: string,
) {
  const remainingMonthKeys = monthKeys
    .filter((monthKey) => monthKey !== deletedMonthKey)
    .sort(compareMonthKeys);

  const previousMonthKey = [...remainingMonthKeys]
    .reverse()
    .find((monthKey) => compareMonthKeys(monthKey, deletedMonthKey) < 0);

  if (previousMonthKey) {
    return previousMonthKey;
  }

  return remainingMonthKeys.find((monthKey) => compareMonthKeys(monthKey, deletedMonthKey) > 0) ?? null;
}

export async function deleteMonthForUser(input: {
  actorUserId: string;
  monthId: string;
}) {
  const month = await requireMonthAccessById(input.actorUserId, input.monthId);
  assertMonthEditable(month.isLocked);
  const householdMonthKeys = await db.budgetMonth.findMany({
    where: {
      householdId: month.householdId,
    },
    select: {
      monthKey: true,
    },
  });
  const redirectMonthKey = getRedirectMonthKeyAfterDeletion(
    householdMonthKeys.map((row) => row.monthKey),
    month.monthKey,
  );

  const deleted = await db.budgetMonth.deleteMany({
    where: { id: input.monthId, householdId: month.householdId, isLocked: false },
  });
  if (!deleted.count) throw new BudgetError("Månaden har ändrats eller låsts. Kontrollera den på nytt.");

  return {
    deletedMonthKey: month.monthKey,
    redirectMonthKey,
  };
}

export function sortExpenseItems<T extends { amount: number; name: string }>(
  expenses: T[],
  sort: string,
) {
  const sorted = [...expenses];

  if (sort === "amount") {
    sorted.sort((a, b) => b.amount - a.amount);
    return sorted;
  }

  if (sort === "name") {
    sorted.sort((a, b) => a.name.localeCompare(b.name, "sv"));
    return sorted;
  }

  sorted.sort((a, b) => a.name.localeCompare(b.name, "sv"));
  return sorted;
}

export function filterExpenseItems<
  T extends {
    isPaid: boolean;
    expenseType: string;
    origin: string;
    category: string;
    payerType: string;
  },
>(
  expenses: T[],
  filters: {
    status?: string;
    type?: string;
    category?: string;
    payer?: string;
  },
) {
  return expenses.filter((expense) => {
    if (filters.status === "paid" && !expense.isPaid) {
      return false;
    }

    if (filters.status === "unpaid" && expense.isPaid) {
      return false;
    }

    if (filters.type && filters.type !== "all") {
      if (
        filters.type === "ANNUAL_SAVING" &&
        expense.origin !== "ANNUAL_SAVING"
      ) {
        return false;
      }

      if (
        filters.type !== "ANNUAL_SAVING" &&
        (expense.origin !== "STANDARD" ||
          expense.expenseType !== filters.type)
      ) {
        return false;
      }
    }

    if (filters.category && filters.category !== "all" && expense.category !== filters.category) {
      return false;
    }

    if (filters.payer && filters.payer !== "all" && expense.payerType !== filters.payer) {
      return false;
    }

    return true;
  });
}

export async function getActiveMonthKeyForUser(
  userId: string,
  now = new Date(),
) {
  const activeMonthKey = getBudgetMonthKeyForPayCycle(now);
  const household = await getHouseholdForUser(userId);
  if (!household) return null;
  const month = await db.budgetMonth.findUnique({
    where: { householdId_monthKey: { householdId: household.id, monthKey: activeMonthKey } },
    select: { monthKey: true },
  });
  return month?.monthKey ?? null;
}
