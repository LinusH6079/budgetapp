import {
  AnnualBudgetRecurrence,
  ExpenseOrigin,
  ExpenseType,
  PayerType,
  PlanningType,
  Prisma,
} from "@prisma/client";

import {
  allocateAnnualSavingByMonth,
  annualBudgetCurrentMonthKey,
  annualSavingMonthKeys,
  buildGuaranteedAnnualSavingSchedule,
  effectiveAnnualSavingRate,
  expenseAnnualContributionAmount,
  futureYearlySavingCycles,
  netReservedAmount,
} from "@/lib/annual-budget-calculations";
import { annualPlanRelations, type AnnualPlanItem } from "@/lib/types";

type SyncAutomaticAnnualSavingExpensesInput = {
  tx: Prisma.TransactionClient;
  householdId: string;
  actorUserId: string;
  now?: Date;
  annualBudgetItemIds?: string[];
  loadedItems?: AnnualPlanItem[];
};

export async function syncAutomaticAnnualSavingExpenses({
  tx,
  householdId,
  actorUserId,
  now = new Date(),
  annualBudgetItemIds,
  loadedItems,
}: SyncAutomaticAnnualSavingExpensesInput) {
  const remainingThisMonth = new Map<string, number>();
  if (annualBudgetItemIds && annualBudgetItemIds.length === 0) {
    return remainingThisMonth;
  }

  const currentMonthKey = annualBudgetCurrentMonthKey(now);
  const [items, months, memberCount] = await Promise.all([
    loadedItems ?? tx.annualBudgetItem.findMany({
      where: {
        householdId,
        isArchived: false,
        id: annualBudgetItemIds ? { in: annualBudgetItemIds } : undefined,
      },
      include: annualPlanRelations,
    }),
    tx.budgetMonth.findMany({
      where: {
        householdId,
        monthKey: {
          gte: currentMonthKey,
        },
      },
      select: {
        id: true,
        monthKey: true,
        isLocked: true,
        expenses: {
          where: {
            origin: ExpenseOrigin.ANNUAL_SAVING,
            annualBudgetItemId: annualBudgetItemIds
              ? { in: annualBudgetItemIds }
              : undefined,
          },
          select: {
            id: true,
            annualBudgetItemId: true,
            name: true,
            amount: true,
            category: true,
            expenseType: true,
            payerType: true,
            firstPersonSharePercent: true,
            isPaid: true,
            firstPersonPaidAt: true,
            secondPersonPaidAt: true,
            annualSavingSchedule: {
              select: { budgetMonthId: true, annualBudgetItemId: true },
            },
          },
        },
      },
      orderBy: {
        monthKey: "asc",
      },
    }),
    tx.householdMember.count({
      where: {
        householdId,
      },
    }),
  ]);

  // Recheck at write time. Either partner can pay or lock a month while
  // a dashboard request is calculating a replacement schedule.
  const editableExpense = {
    origin: ExpenseOrigin.ANNUAL_SAVING,
    isPaid: false,
    firstPersonPaidAt: null,
    secondPersonPaidAt: null,
    budgetMonth: { householdId, isLocked: false },
  } as const;

  const activeItemIds = new Set(items.map((item) => item.id));
  const retainedExpenseIds = new Set<string>();

  for (const item of items) {
    const firstPersonSharePercent = memberCount >= 2
      ? item.firstPersonSharePercent
      : 100;
    const payerType =
      firstPersonSharePercent === 100
        ? PayerType.FIRST_PERSON
        : firstPersonSharePercent === 0
          ? PayerType.SECOND_PERSON
          : PayerType.SHARED;
    const overrideAmounts = new Map(
      item.savingOverrides.map((override) => [
        override.budgetMonth.monthKey,
        override.amount,
      ]),
    );
    const itemExpenses = months.flatMap((month) =>
      month.expenses
        .filter((expense) => expense.annualBudgetItemId === item.id)
        .map((expense) => ({ ...expense, month })),
    );
    const immutableExpenses = itemExpenses.filter(
      (expense) =>
        expense.isPaid ||
        expense.month.isLocked ||
        Boolean(expense.firstPersonPaidAt || expense.secondPersonPaidAt),
    );
    const immutableMonthKeys = new Set(
      immutableExpenses.map((expense) => expense.month.monthKey),
    );
    immutableExpenses.forEach((expense) => retainedExpenseIds.add(expense.id));
    const committedUnfundedAmount = immutableExpenses.reduce(
      (sum, expense) =>
        sum +
        (expense.month.monthKey <= item.dueMonth && !expense.isPaid
          ? expense.amount -
            expenseAnnualContributionAmount({
              amount: expense.amount,
              isPaid: expense.isPaid,
              hasActiveAnnualBudgetItem: true,
              payerType: expense.payerType,
              firstPersonSharePercent: expense.firstPersonSharePercent,
              firstPersonPaidAt: expense.firstPersonPaidAt,
              secondPersonPaidAt: expense.secondPersonPaidAt,
            })
          : 0),
      0,
    );
    const reservedThroughCurrentDue = netReservedAmount(
      item.entries.filter((entry) => {
        if (entry.entryType === "WITHDRAWAL") {
          return true;
        }

        const contributionMonth =
          entry.sourceExpense?.budgetMonth.monthKey ??
          annualBudgetCurrentMonthKey(entry.createdAt);
        return contributionMonth <= item.dueMonth;
      }),
    );
    const allTargetMonthKeys = annualSavingMonthKeys(
      item.savingStartMonth && item.savingStartMonth > currentMonthKey
        ? item.savingStartMonth
        : currentMonthKey,
      item.dueMonth,
    );
    const fixedOverrideTotal = allTargetMonthKeys.reduce(
      (sum, monthKey) =>
        sum +
        (immutableMonthKeys.has(monthKey)
          ? 0
          : Math.max(0, overrideAmounts.get(monthKey) ?? 0)),
      0,
    );
    const availableTargetMonthKeys = allTargetMonthKeys.filter(
      (monthKey) =>
        !overrideAmounts.has(monthKey) &&
        !immutableMonthKeys.has(monthKey),
    );
    const remainingTargetAmount =
      item.targetAmount -
      reservedThroughCurrentDue -
      committedUnfundedAmount -
      fixedOverrideTotal;
    const allocationByMonth =
      item.savingMode === "CUSTOM_SCHEDULE"
        ? new Map([
            ...buildGuaranteedAnnualSavingSchedule({
              remainingAmount: remainingTargetAmount,
              monthKeys: availableTargetMonthKeys,
              rates: item.savingRates,
            }).schedule.map((allocation) => [
              allocation.monthKey,
              allocation.amount,
            ] as const),
            ...months
              .filter(
                (month) =>
                  month.monthKey > item.dueMonth &&
                  !overrideAmounts.has(month.monthKey) &&
                  !immutableMonthKeys.has(month.monthKey),
              )
              .map((month) => [
                month.monthKey,
                effectiveAnnualSavingRate(
                  item.savingRates,
                  month.monthKey,
                ),
              ] as const),
          ])
        : new Map(
            allocateAnnualSavingByMonth({
              remainingAmount: remainingTargetAmount,
              monthKeys: availableTargetMonthKeys,
            }).map((allocation) => [
              allocation.monthKey,
              allocation.amount,
            ] as const),
          );

    const latestBudgetMonth = months.at(-1)?.monthKey;
    if (
      item.recurrence === AnnualBudgetRecurrence.YEARLY &&
      latestBudgetMonth
    ) {
      const futureCycles = futureYearlySavingCycles({
        currentDueMonth: item.dueMonth,
        singleMonthOnly: item.singleMonthOnly,
        throughMonth: latestBudgetMonth,
      });

      for (const cycle of futureCycles) {
        const cycleMonthKeys = annualSavingMonthKeys(
          cycle.savingStartMonth,
          cycle.dueMonth,
        );
        const cycleReservedAmount = item.entries.reduce((sum, entry) => {
          if (entry.entryType !== "CONTRIBUTION") {
            return sum;
          }

          const contributionMonth =
            entry.sourceExpense?.budgetMonth.monthKey ??
            annualBudgetCurrentMonthKey(entry.createdAt);
          return contributionMonth >= cycle.savingStartMonth &&
            contributionMonth <= cycle.dueMonth
            ? sum + entry.amount
            : sum;
        }, 0);
        const cycleCommittedAmount = immutableExpenses.reduce(
          (sum, expense) =>
            sum +
            (!expense.isPaid &&
            expense.month.monthKey >= cycle.savingStartMonth &&
            expense.month.monthKey <= cycle.dueMonth
              ? expense.amount -
                expenseAnnualContributionAmount({
                  amount: expense.amount,
                  isPaid: expense.isPaid,
                  hasActiveAnnualBudgetItem: true,
                  payerType: expense.payerType,
                  firstPersonSharePercent: expense.firstPersonSharePercent,
                  firstPersonPaidAt: expense.firstPersonPaidAt,
                  secondPersonPaidAt: expense.secondPersonPaidAt,
                })
              : 0),
          0,
        );
        const cycleOverrideTotal = cycleMonthKeys.reduce(
          (sum, monthKey) =>
            sum +
            (immutableMonthKeys.has(monthKey)
              ? 0
              : Math.max(0, overrideAmounts.get(monthKey) ?? 0)),
          0,
        );
        const availableCycleMonthKeys = cycleMonthKeys.filter(
          (monthKey) =>
            !overrideAmounts.has(monthKey) &&
            !immutableMonthKeys.has(monthKey),
        );
        const cycleAllocations = allocateAnnualSavingByMonth({
          remainingAmount:
            item.targetAmount -
            cycleReservedAmount -
            cycleCommittedAmount -
            cycleOverrideTotal,
          monthKeys: availableCycleMonthKeys,
        });

        for (const allocation of cycleAllocations) {
          allocationByMonth.set(allocation.monthKey, allocation.amount);
        }
      }
    }

    for (const [monthKey, amount] of overrideAmounts) {
      if (!immutableMonthKeys.has(monthKey)) {
        allocationByMonth.set(monthKey, amount);
      }
    }

    // The automatic row already accounts for manual deposits, overrides and
    // paid future months. A fixed row only needs its still-unpaid shares.
    if (immutableMonthKeys.has(currentMonthKey)) {
      const outstanding = immutableExpenses.reduce((total, expense) => {
        if (expense.month.monthKey !== currentMonthKey) return total;
        return total + expense.amount - expenseAnnualContributionAmount({
          ...expense, hasActiveAnnualBudgetItem: true,
        });
      }, 0);
      remainingThisMonth.set(item.id, outstanding);
    } else if (allocationByMonth.has(currentMonthKey)) {
      remainingThisMonth.set(item.id, allocationByMonth.get(currentMonthKey)!);
    }

    for (const month of months) {
      if (month.isLocked || immutableMonthKeys.has(month.monthKey)) {
        continue;
      }

      const amount = allocationByMonth.get(month.monthKey) ?? 0;
      const existingExpenses = month.expenses.filter(
        (expense) =>
          expense.annualBudgetItemId === item.id && !expense.isPaid,
      );
      const existingExpense = existingExpenses[0];

      if (amount <= 0) {
        continue;
      }

      const data = {
        name: item.name,
        amount,
        category: "Årssparande",
        expenseType: ExpenseType.ONE_TIME,
        origin: ExpenseOrigin.ANNUAL_SAVING,
        planningType: PlanningType.PLANNED,
        payerType,
        firstPersonSharePercent,
        dueDate: null,
        note: null,
        annualBudgetItemId: item.id,
        updatedByUserId: actorUserId,
      } as const;

      if (existingExpense) {
        retainedExpenseIds.add(existingExpense.id);
        if (
          existingExpense.name !== data.name ||
          existingExpense.amount !== amount ||
          existingExpense.category !== data.category ||
          existingExpense.expenseType !== data.expenseType ||
          existingExpense.payerType !== data.payerType ||
          existingExpense.firstPersonSharePercent !== data.firstPersonSharePercent
        ) {
          await tx.expense.updateMany({
            where: { id: existingExpense.id, ...editableExpense },
            data,
          });
        }
        // A dashboard visit should repair missing links, without rewriting
        // every correctly linked schedule in the household.
        const link = existingExpense.annualSavingSchedule;
        if (link?.budgetMonthId === month.id && link.annualBudgetItemId === item.id) {
          continue;
        }
        await tx.annualSavingSchedule.upsert({
          where: {
            budgetMonthId_annualBudgetItemId: {
              budgetMonthId: month.id,
              annualBudgetItemId: item.id,
            },
          },
          create: {
            budgetMonthId: month.id,
            annualBudgetItemId: item.id,
            expenseId: existingExpense.id,
          },
          update: {
            expenseId: existingExpense.id,
          },
        });
      } else {
        const created = await tx.expense.create({
          data: { budgetMonthId: month.id, ...data },
          select: { id: true },
        });
        // A second request may already have created this month's schedule.
        // Leave the winner's amount and payment history untouched.
        const claim = await tx.annualSavingSchedule.createMany({
          data: [{ budgetMonthId: month.id, annualBudgetItemId: item.id, expenseId: created.id }],
          skipDuplicates: true,
        });
        if (!claim.count) {
          await tx.expense.delete({ where: { id: created.id } });
        }
      }
    }
  }

  const staleExpenseIds = months.flatMap((month) =>
    month.isLocked
      ? []
      : month.expenses
          .filter(
            (expense) =>
              !expense.isPaid && !expense.firstPersonPaidAt && !expense.secondPersonPaidAt &&
              (!expense.annualBudgetItemId ||
                !activeItemIds.has(expense.annualBudgetItemId) ||
                !retainedExpenseIds.has(expense.id)),
          )
          .map((expense) => expense.id),
  );

  if (staleExpenseIds.length > 0) {
    await tx.expense.deleteMany({
      where: {
        id: { in: staleExpenseIds },
        ...editableExpense,
      },
    });
  }
  return remainingThisMonth;
}
