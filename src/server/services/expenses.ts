import {
  type AnnualSavingEntry,
  type Expense,
  ExpenseOrigin,
  Prisma,
  PayerType,
  PlanningType,
} from "@prisma/client";

import { db } from "@/lib/db";
import { getNextMonthKey } from "@/lib/date";
import { isTargetPaid, paymentTimestamp } from "@/lib/expense-payments";
import type { ToggleExpensePaidInput } from "@/lib/validations";
import type { ReviewedExpense } from "@/lib/expense-list";
import { expensePartAmount } from "@/lib/budget-calculations";
import { expenseAnnualContributionAmount } from "@/lib/annual-budget-calculations";
import { buildSwishHistory } from "@/lib/swish-history";
import { BudgetError, assertMonthEditable } from "@/server/services/access";
import { syncAutomaticAnnualSavingExpenses } from "@/server/services/annual-saving-expenses";
import { buildRecurringExpenseCopyData } from "@/server/services/budget-months";
import { getHouseholdForUser } from "@/server/services/households";
import { isRetryableTransactionError, runSerializable } from "@/server/services/transactions";
import { syncLoanExpenses } from "@/server/services/loan-payment-sync";
import {
  rebuildLoanAfterExtraPayment,
  syncLoanStatusFromInstallments,
} from "@/server/services/loans";

// Read membership, the lock and the current payment state in the same
// transaction as the write, including on a serialization retry.
async function requireExpenseAccess(
  tx: Prisma.TransactionClient,
  actorUserId: string,
  monthId: string,
) {
  const month = await tx.budgetMonth.findFirst({
    where: { id: monthId, household: { members: { some: { userId: actorUserId } } } },
    select: { householdId: true, monthKey: true, isLocked: true },
  });
  if (!month) throw new BudgetError("Månaden hittades inte.");
  assertMonthEditable(month.isLocked);
  return month;
}

async function requireExpenseInMonth(tx: Prisma.TransactionClient, expenseId: string, monthId: string) {
  const expense = await tx.expense.findFirst({
    where: { id: expenseId, budgetMonthId: monthId },
    include: {
      annualSavingEntries: { select: { id: true, annualBudgetItemId: true, amount: true, entryType: true } },
      loanExtraPayment: { select: { id: true, loanId: true, monthKey: true } },
      loanInstallment: { select: { loanId: true } },
    },
  });

  if (!expense) throw new BudgetError("Utgiften hittades inte.");
  return expense;
}

// A payment reviewed on one device must still match the name, payer and
// exact share when another household member has edited the row.
function assertPaymentMatches(
  expense: Pick<Expense, "amount" | "name" | "payerType" | "firstPersonSharePercent">,
  target: "FIRST_PERSON" | "SECOND_PERSON" | undefined,
  expected: ReviewedExpense,
) {
  const amount = expensePartAmount(
    expense.amount,
    expense.payerType === PayerType.SHARED ? target : undefined,
    expense.firstPersonSharePercent ?? 50,
  );
  if (expense.payerType !== expected.payerType || expense.name !== expected.name || amount !== expected.amount) {
    throw new BudgetError("Utgiften har ändrats. Kontrollera beloppet och välj på nytt.");
  }
}

async function assertAnnualBudgetItemAvailable(input: {
  tx: Prisma.TransactionClient;
  annualBudgetItemId: string;
  householdId: string;
}) {
  const item = await input.tx.annualBudgetItem.findFirst({
    where: {
      id: input.annualBudgetItemId,
      householdId: input.householdId,
      isArchived: false,
    },
    select: {
      id: true,
    },
  });

  if (!item) {
    throw new BudgetError("Årskostnaden hittades inte eller är redan avslutad.");
  }
}

async function syncExpenseAnnualContribution(input: {
  tx: Prisma.TransactionClient;
  actorUserId: string;
  householdId: string;
  existingEntry?: Pick<AnnualSavingEntry, "id" | "annualBudgetItemId" | "amount" | "entryType"> | null;
  expense: {
    id: string;
    amount: number;
    isPaid: boolean;
    annualBudgetItemId: string | null;
    payerType: PayerType;
    firstPersonSharePercent: number | null;
    firstPersonPaidAt: Date | null;
    secondPersonPaidAt: Date | null;
  };
}) {
  const existingEntry = input.existingEntry === undefined
    ? await input.tx.annualSavingEntry.findFirst({ where: { sourceExpenseId: input.expense.id } })
    : input.existingEntry;
  const targetItem = input.expense.annualBudgetItemId
    ? await input.tx.annualBudgetItem.findFirst({
        where: {
          id: input.expense.annualBudgetItemId,
          householdId: input.householdId,
          isArchived: false,
        },
        select: {
          id: true,
        },
      })
    : null;
  // Once a goal is closed, a later change to a share must not erase the
  // contribution recorded at closure or add money to the archived plan.
  if (!targetItem && existingEntry && existingEntry.annualBudgetItemId === input.expense.annualBudgetItemId) {
    return;
  }
  const contributionAmount = expenseAnnualContributionAmount({
    amount: input.expense.amount,
    isPaid: input.expense.isPaid,
    hasActiveAnnualBudgetItem: Boolean(targetItem),
    payerType: input.expense.payerType,
    firstPersonSharePercent: input.expense.firstPersonSharePercent,
    firstPersonPaidAt: input.expense.firstPersonPaidAt,
    secondPersonPaidAt: input.expense.secondPersonPaidAt,
  });

  if (contributionAmount === 0 || !targetItem) {
    if (existingEntry) {
      await input.tx.annualSavingEntry.delete({
        where: {
          id: existingEntry.id,
        },
      });
      await input.tx.annualBudgetItem.update({
        where: {
          id: existingEntry.annualBudgetItemId,
        },
        data: {
          updatedByUserId: input.actorUserId,
        },
      });
    }
    return;
  }

  if (
    existingEntry?.annualBudgetItemId === targetItem.id &&
    existingEntry.amount === contributionAmount &&
    existingEntry.entryType === "CONTRIBUTION"
  ) {
    return;
  }

  if (existingEntry) {
    await input.tx.annualSavingEntry.deleteMany({ where: { sourceExpenseId: input.expense.id } });
  }
  await input.tx.annualSavingEntry.create({
    data: {
      annualBudgetItemId: targetItem.id,
      sourceExpenseId: input.expense.id,
      amount: contributionAmount,
      entryType: "CONTRIBUTION",
      updatedByUserId: input.actorUserId,
    },
  });

  const touchedItemIds = new Set([
    targetItem.id,
    existingEntry?.annualBudgetItemId,
  ]);
  await input.tx.annualBudgetItem.updateMany({
    where: {
      id: {
        in: [...touchedItemIds].filter((id): id is string => Boolean(id)),
      },
    },
    data: {
      updatedByUserId: input.actorUserId,
    },
  });
}

async function syncAnnualSavingPlanWithRetry(input: {
  householdId: string;
  actorUserId: string;
  annualBudgetItemIds?: string[];
}) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      await db.$transaction(
        (tx) =>
          syncAutomaticAnnualSavingExpenses({
            tx,
            householdId: input.householdId,
            actorUserId: input.actorUserId,
            annualBudgetItemIds: input.annualBudgetItemIds,
          }),
        { maxWait: 10_000, timeout: 30_000 },
      );
      return;
    } catch (error) {
      if (!isRetryableTransactionError(error) || attempt === 2) {
        // The paid state and contribution are already committed. A later annual
        // budget read retries the derived schedule without reverting the payment.
        console.error("Kunde inte räkna om årssparplanen efter betalning.", error);
        return;
      }

      await new Promise((resolve) => setTimeout(resolve, 150 * (attempt + 1)));
    }
  }
}

async function syncRecurringExpenseToNextMonth(input: {
  tx: Prisma.TransactionClient;
  actorUserId: string;
  sourceMonth: Awaited<ReturnType<typeof requireExpenseAccess>>;
  sourceExpense: {
    id: string;
    recurringSourceExpenseId: string | null;
    name: string;
    amount: number;
    category: string;
    expenseType: "RECURRING" | "ONE_TIME";
    origin: ExpenseOrigin;
    planningType: "PLANNED" | "UNPLANNED";
    payerType: "FIRST_PERSON" | "SECOND_PERSON" | "SHARED";
    dueDate: Date | null;
    note: string | null;
  };
}) {
  const nextMonth = await input.tx.budgetMonth.findUnique({
    where: {
      householdId_monthKey: {
        householdId: input.sourceMonth.householdId,
        monthKey: getNextMonthKey(input.sourceMonth.monthKey),
      },
      // When backfilling from a later month, never copy a row back onto
      // its original. That month already contains this expense.
      ...(input.sourceExpense.recurringSourceExpenseId ? {
        expenses: { none: { id: input.sourceExpense.recurringSourceExpenseId } },
      } : {}),
    },
    select: {
      id: true,
      isLocked: true,
      monthKey: true,
    },
  });

  if (!nextMonth || nextMonth.isLocked) {
    return;
  }

  const copy = {
    budgetMonthId: nextMonth.id,
    recurringSourceExpenseId: input.sourceExpense.id,
  };
  const unpaidCopy = {
    ...copy,
    origin: ExpenseOrigin.STANDARD,
    expenseType: "RECURRING" as const,
    isPaid: false,
    firstPersonPaidAt: null,
    secondPersonPaidAt: null,
    budgetMonth: { isLocked: false },
  };
  if (input.sourceExpense.expenseType !== "RECURRING" || input.sourceExpense.origin !== "STANDARD") {
    await input.tx.expense.deleteMany({ where: unpaidCopy });
    return;
  }

  const recurringCopy = buildRecurringExpenseCopyData(
    input.sourceExpense,
    nextMonth.id,
    nextMonth.monthKey,
    input.actorUserId,
  );

  // A copy becomes its own payment record as soon as either share is paid.
  // Never apply create-time payment defaults to that record.
  const updated = await input.tx.expense.updateMany({ where: unpaidCopy, data: recurringCopy });
  if (!updated.count) {
    await input.tx.expense.createMany({ data: [recurringCopy], skipDuplicates: true });
  }
}

export async function upsertExpenseForUser(input: {
  actorUserId: string;
  monthId: string;
  expenseId?: string | null;
  expectedUpdatedAt?: string;
  name: string;
  amount: number;
  category: string;
  expenseType: "RECURRING" | "ONE_TIME";
  payerType: "FIRST_PERSON" | "SECOND_PERSON" | "SHARED";
  annualBudgetItemId?: string | null;
}) {
  return runSerializable(async (tx) => {
    const month = await requireExpenseAccess(tx, input.actorUserId, input.monthId);
    const existingExpense = input.expenseId
      ? await requireExpenseInMonth(tx, input.expenseId, input.monthId)
      : null;

    if (existingExpense && input.expectedUpdatedAt !== existingExpense.updatedAt.toISOString()) {
      throw new BudgetError("Utgiften har ändrats. Öppna den igen och kontrollera uppgifterna.");
    }
    if (existingExpense &&
      (existingExpense.isPaid || existingExpense.firstPersonPaidAt || existingExpense.secondPersonPaidAt) &&
      (input.amount !== existingExpense.amount || input.payerType !== existingExpense.payerType)) {
      throw new BudgetError("Markera utgiften som obetald innan du ändrar belopp eller betalare.");
    }
    if (existingExpense?.origin === ExpenseOrigin.ANNUAL_SAVING) {
      throw new BudgetError("Automatiskt årssparande justeras från årsbudgeten.");
    }
    if (
      existingExpense?.origin === ExpenseOrigin.LOAN_PAYMENT ||
      existingExpense?.origin === ExpenseOrigin.LOAN_EXTRA_PAYMENT
    ) {
      throw new BudgetError("Låneutgiften justeras från Lån & finansiering.");
    }

    const shouldSyncAnnualSavings = Boolean(
      input.annualBudgetItemId || existingExpense?.annualBudgetItemId,
    );

    if (input.annualBudgetItemId && input.annualBudgetItemId !== existingExpense?.annualBudgetItemId) {
      await assertAnnualBudgetItemAvailable({
        tx,
        annualBudgetItemId: input.annualBudgetItemId,
        householdId: month.householdId,
      });
    }

    if (
      input.payerType !== PayerType.FIRST_PERSON &&
      await tx.householdMember.count({ where: { householdId: month.householdId } }) < 2
    ) {
      throw new BudgetError("Den andra personen har inte gått med i hushållet ännu.");
    }

    // Editing a description must leave the entire payment record intact.
    // New expenses start unpaid using the database defaults.
    const expensePayload = {
      name: input.name,
      amount: input.amount,
      category: input.category,
      expenseType: input.expenseType,
      origin: existingExpense?.origin ?? ExpenseOrigin.STANDARD,
      planningType: existingExpense?.planningType ?? PlanningType.PLANNED,
      payerType: input.payerType,
      dueDate: existingExpense?.dueDate ?? null,
      firstPersonSharePercent: input.payerType === PayerType.SHARED
        ? existingExpense?.firstPersonSharePercent ?? null : null,
      note: existingExpense?.note ?? null,
      annualBudgetItemId: input.annualBudgetItemId ?? null,
      updatedByUserId: input.actorUserId,
    } as const;

    const expense = existingExpense
      ? await tx.expense.update({
          where: {
            id: existingExpense.id,
          },
          data: expensePayload,
        })
      : await tx.expense.create({
          data: {
            budgetMonthId: input.monthId,
            ...expensePayload,
          },
        });

    if (shouldSyncAnnualSavings) {
      await syncExpenseAnnualContribution({
        tx,
        actorUserId: input.actorUserId,
        householdId: month.householdId,
        expense,
      });
    }

    if (
      input.expenseType === "RECURRING" ||
      existingExpense?.expenseType === "RECURRING"
    ) {
      await syncRecurringExpenseToNextMonth({
        tx,
        actorUserId: input.actorUserId,
        sourceMonth: month,
        sourceExpense: expense,
      });
    }

    if (shouldSyncAnnualSavings) {
      await syncAutomaticAnnualSavingExpenses({
        tx,
        householdId: month.householdId,
        actorUserId: input.actorUserId,
      });
    }

    return expense;
  });
}

export async function updateAnnualSavingExpenseAmountForUser(input: {
  expectedUpdatedAt: string;
  actorUserId: string;
  monthId: string;
  expenseId: string;
  amount: number;
}) {
  return runSerializable(async (tx) => {
    const month = await requireExpenseAccess(tx, input.actorUserId, input.monthId);
    const expense = await requireExpenseInMonth(tx, input.expenseId, input.monthId);

    if (
      expense.origin !== ExpenseOrigin.ANNUAL_SAVING ||
      !expense.annualBudgetItemId
    ) {
      throw new BudgetError("Endast automatiskt årssparande kan justeras här.");
    }

    if (
      expense.isPaid ||
      expense.firstPersonPaidAt ||
      expense.secondPersonPaidAt
    ) {
      throw new BudgetError("Markera sparandet som obetalt innan beloppet ändras.");
    }
    if (input.expectedUpdatedAt !== expense.updatedAt.toISOString()) {
      throw new BudgetError("Sparbeloppet har ändrats. Kontrollera beloppet innan du justerar det.");
    }

    await tx.annualSavingOverride.upsert({
      where: {
        budgetMonthId_annualBudgetItemId: {
          budgetMonthId: input.monthId,
          annualBudgetItemId: expense.annualBudgetItemId,
        },
      },
      create: {
        budgetMonthId: input.monthId,
        annualBudgetItemId: expense.annualBudgetItemId,
        amount: input.amount,
        createdByUserId: input.actorUserId,
      },
      update: {
        amount: input.amount,
        createdByUserId: input.actorUserId,
      },
    });

    await tx.annualBudgetItem.update({
      where: { id: expense.annualBudgetItemId },
      data: { updatedByUserId: input.actorUserId },
    });

    await syncAutomaticAnnualSavingExpenses({
      tx,
      householdId: month.householdId,
      actorUserId: input.actorUserId,
    });

    return tx.expense.findUnique({ where: { id: input.expenseId } });
  });
}

export async function deleteExpenseForUser(input: {
  expectedUpdatedAt?: string;
  actorUserId: string;
  monthId: string;
  expenseId: string;
}) {
  return runSerializable(async (tx) => {
    const month = await requireExpenseAccess(tx, input.actorUserId, input.monthId);
    const expense = await requireExpenseInMonth(tx, input.expenseId, input.monthId);

    if (input.expectedUpdatedAt && input.expectedUpdatedAt !== expense.updatedAt.toISOString()) {
      throw new BudgetError("Utgiften har ändrats. Kontrollera uppgifterna innan du tar bort den.");
    }
    if (expense.loanInstallment) {
      throw new BudgetError("Lånebetalningen hanteras från Lån & finansiering.");
    }

    if (
      expense.origin === ExpenseOrigin.ANNUAL_SAVING &&
      (expense.isPaid || expense.firstPersonPaidAt || expense.secondPersonPaidAt)
    ) {
      throw new BudgetError("Markera sparandet som obetalt innan du hoppar över månaden.");
    }
    if (expense.loanExtraPayment) {
      if (expense.isPaid || expense.firstPersonPaidAt || expense.secondPersonPaidAt) {
        throw new BudgetError("Markera extra amorteringen som obetald innan den tas bort.");
      }
      await tx.loanExtraPayment.delete({
        where: { id: expense.loanExtraPayment.id },
      });
    }
    if (
      expense.origin === ExpenseOrigin.ANNUAL_SAVING &&
      expense.annualBudgetItemId
    ) {
      await tx.annualSavingOverride.upsert({
        where: {
          budgetMonthId_annualBudgetItemId: {
            budgetMonthId: input.monthId,
            annualBudgetItemId: expense.annualBudgetItemId,
          },
        },
        create: {
          budgetMonthId: input.monthId,
          annualBudgetItemId: expense.annualBudgetItemId,
          amount: 0,
          createdByUserId: input.actorUserId,
        },
        update: {
          amount: 0,
          createdByUserId: input.actorUserId,
        },
      });
    }

    const deletedExpense = await tx.expense.delete({
      where: {
        id: input.expenseId,
      },
    });

    const annualSavingEntry = expense.annualSavingEntries[0];
    if (annualSavingEntry) {
      await tx.annualBudgetItem.update({
        where: {
          id: annualSavingEntry.annualBudgetItemId,
        },
        data: {
          updatedByUserId: input.actorUserId,
        },
      });
    }

    if (expense.expenseType === "RECURRING") {
      await syncRecurringExpenseToNextMonth({
        tx,
        actorUserId: input.actorUserId,
        sourceMonth: month,
        sourceExpense: { ...expense, expenseType: "ONE_TIME" },
      });
    }
    if (expense.annualBudgetItemId || annualSavingEntry) {
      await syncAutomaticAnnualSavingExpenses({
        tx,
        householdId: month.householdId,
        actorUserId: input.actorUserId,
      });
    }

    return deletedExpense;
  });
}

type PaymentInput = ToggleExpensePaidInput & { actorUserId: string };
type PaymentFields = Pick<Expense,
  "amount" | "payerType" | "firstPersonSharePercent" | "name" | "isPaid" | "paidAt" |
  "firstPersonPaidAt" | "secondPersonPaidAt" | "firstPersonSwishId" | "secondPersonSwishId" | "swishId"
>;

function paymentChange(expense: PaymentFields, input: PaymentInput) {
  const target = input.targetPayerType;
  const shared = expense.payerType === PayerType.SHARED;
  if (shared && !target) {
    throw new BudgetError("Välj vilken persons del som ska ändras.");
  }
  if (!shared && target && target !== expense.payerType) {
    throw new BudgetError("Personen är inte tilldelad den här utgiften.");
  }
  assertPaymentMatches(expense, target, input.expected);

  const paid = input.nextPaidState === "paid";
  // Replayed requests must not change paidAt, detach a Swish ID or rebuild a loan.
  if (isTargetPaid(expense, target ?? "FULL") === paid) {
    return null;
  }
  if (!paid && input.expectedPaidAt !== paymentTimestamp(expense, shared && target ? target : "FULL")) {
    throw new BudgetError("Betalningen har ändrats. Kontrollera den innan du markerar som obetald.");
  }

  const now = new Date();
  const nextPaidAt = paid ? now : null;
  const legacy = expense.isPaid ? expense.paidAt ?? now : null;
  const firstPersonPaidAt = shared
    ? target === PayerType.FIRST_PERSON ? nextPaidAt : expense.firstPersonPaidAt ?? legacy
    : expense.payerType === PayerType.FIRST_PERSON ? nextPaidAt : null;
  const secondPersonPaidAt = shared
    ? target === PayerType.SECOND_PERSON ? nextPaidAt : expense.secondPersonPaidAt ?? legacy
    : expense.payerType === PayerType.SECOND_PERSON ? nextPaidAt : null;
  const isPaid = shared ? Boolean(firstPersonPaidAt && secondPersonPaidAt) : paid;
  return {
    isPaid,
    paidAt: isPaid ? now : null,
    firstPersonPaidAt,
    secondPersonPaidAt,
    firstPersonSwishId: shared && firstPersonPaidAt ? expense.firstPersonSwishId ?? expense.swishId : null,
    secondPersonSwishId: shared && secondPersonPaidAt ? expense.secondPersonSwishId ?? expense.swishId : null,
    swishId: null,
    updatedByUserId: input.actorUserId,
  };
}

// A single UPDATE ... WHERE ... RETURNING is atomic. Every field used to
// calculate this change is also a predicate, including both people's dates.
// No client assertion grants access or decides whether a record is linked.
export async function updateUnlinkedPayment(input: PaymentInput) {
  if (!input.snapshot) return null;
  const reviewed = {
    ...input.snapshot,
    name: input.expected.name,
    payerType: input.expected.payerType,
    swishId: null,
    firstPersonSwishId: null,
    secondPersonSwishId: null,
  };
  const data = paymentChange(reviewed, input);
  if (!data) return null;
  try {
    return await db.expense.update({
      where: {
        ...reviewed,
        id: input.expenseId,
        budgetMonthId: input.monthId,
        budgetMonth: {
          isLocked: false,
          household: { members: { some: { userId: input.actorUserId } } },
        },
        origin: ExpenseOrigin.STANDARD,
        annualBudgetItemId: null,
        annualSavingEntries: { none: {} },
        annualSavingSchedule: null,
        financingCashCase: null,
        loanInstallment: null,
        loanExtraPayment: null,
      },
      data,
    });
  } catch (error) {
    // No match can mean a lock, a partner edit or a linked record. Read
    // authoritative data in the full transaction before deciding what to do.
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2025") return null;
    throw error;
  }
}

// A mismatched snapshot cannot borrow the new version for edits. Those
// clients receive the full row from a fresh render instead.
export function paymentReceipt(expense: Expense, changed: boolean, refresh: boolean) {
  return {
    ok: true as const,
    changed,
    updatedAt: refresh ? null : expense.updatedAt.toISOString(),
    isPaid: expense.isPaid,
    swishId: expense.swishId,
    paidAt: expense.paidAt?.toISOString() ?? null,
    firstPersonPaidAt: expense.firstPersonPaidAt?.toISOString() ?? null,
    secondPersonPaidAt: expense.secondPersonPaidAt?.toISOString() ?? null,
  };
}

export async function setExpensePaidStateForUser(input: PaymentInput) {
  const saved = await updateUnlinkedPayment(input);
  if (saved) return { expense: saved, changed: true, refresh: false };

  const result = await runSerializable(async (tx) => {
    const month = await requireExpenseAccess(tx, input.actorUserId, input.monthId);
    const expense = await requireExpenseInMonth(tx, input.expenseId, input.monthId);
    const data = paymentChange(expense, input);
    if (!data) {
      return { expense, changed: false, householdId: month.householdId, annualBudgetItemIds: [] };
    }
    const updatedExpense = await tx.expense.update({ where: { id: expense.id }, data });

    const annualBudgetItemIds = [
      expense.annualBudgetItemId,
      ...expense.annualSavingEntries.map((entry) => entry.annualBudgetItemId),
    ].filter((id): id is string => Boolean(id));
    if (annualBudgetItemIds.length) {
      await syncExpenseAnnualContribution({
        tx,
        actorUserId: input.actorUserId,
        householdId: month.householdId,
        expense: updatedExpense,
        existingEntry: expense.annualSavingEntries.length > 1 ? undefined : expense.annualSavingEntries[0] ?? null,
      });
    }

    if (expense.isPaid !== data.isPaid && (expense.loanExtraPayment || expense.loanInstallment)) {
      if (expense.loanExtraPayment) {
        await rebuildLoanAfterExtraPayment({
          tx,
          actorUserId: input.actorUserId,
          loanId: expense.loanExtraPayment.loanId,
          monthKey: expense.loanExtraPayment.monthKey,
        });
      }
      if (expense.loanInstallment) {
        await syncLoanStatusFromInstallments({
          tx,
          actorUserId: input.actorUserId,
          loanId: expense.loanInstallment.loanId,
        });
      }
      await syncLoanExpenses({ tx, householdId: month.householdId, actorUserId: input.actorUserId });
    }
    return { expense: updatedExpense, changed: true, householdId: month.householdId, annualBudgetItemIds };
  });

  if (result.annualBudgetItemIds.length) {
    await syncAnnualSavingPlanWithRetry({
      householdId: result.householdId,
      actorUserId: input.actorUserId,
      annualBudgetItemIds: [...new Set(result.annualBudgetItemIds)],
    });
  }
  return { expense: result.expense, changed: result.changed, refresh: true };
}

export async function settleExpensesWithSwishForUser(input: {
  actorUserId: string;
  monthId: string;
  selections: Array<{
    expenseId: string;
    targetPayerType?: "FIRST_PERSON" | "SECOND_PERSON";
    expected: ReviewedExpense;
  }>;
  swishId: string;
}) {
  const result = await runSerializable(async (tx) => {
    const month = await requireExpenseAccess(tx, input.actorUserId, input.monthId);
    const expenseIds = [
      ...new Set(input.selections.map((selection) => selection.expenseId)),
    ];
    const expenses = await tx.expense.findMany({
      where: {
        budgetMonthId: input.monthId,
        id: {
          in: expenseIds,
        },
      },
    });

    if (expenses.length !== expenseIds.length) {
      throw new BudgetError("Någon av utgifterna hittades inte.");
    }

    const paidAt = new Date();
    const states = new Map(
      expenses.map((expense) => [
        expense.id,
        {
          expense,
          firstPersonPaidAt:
            expense.firstPersonPaidAt ??
            (expense.payerType === PayerType.SHARED && expense.isPaid
              ? expense.paidAt ?? paidAt
              : null),
          secondPersonPaidAt:
            expense.secondPersonPaidAt ??
            (expense.payerType === PayerType.SHARED && expense.isPaid
              ? expense.paidAt ?? paidAt
              : null),
          firstPersonSwishId: expense.firstPersonSwishId,
          secondPersonSwishId: expense.secondPersonSwishId,
          selectedSingle: false,
        },
      ]),
    );
    let totalAmount = 0;
    const seen = new Set<string>();

    for (const selection of input.selections) {
      const state = states.get(selection.expenseId);

      if (!state) {
        throw new BudgetError("Utgiften hittades inte.");
      }

      const key = selection.expenseId + ":" + (selection.targetPayerType ?? "FULL");
      if (seen.has(key)) throw new BudgetError("Samma utgiftsdel kan bara väljas en gång.");
      seen.add(key);
      assertPaymentMatches(state.expense, selection.targetPayerType, selection.expected);

      if (state.expense.payerType === PayerType.SHARED) {
        if (!selection.targetPayerType) {
          throw new BudgetError("Välj vilken persons andel som ska Swish-markeras.");
        }

        if (selection.targetPayerType === PayerType.FIRST_PERSON) {
          if (state.firstPersonPaidAt) {
            if (state.firstPersonSwishId !== input.swishId) {
              throw new BudgetError("Den valda delen är redan betald.");
            }
          } else {
            state.firstPersonPaidAt = paidAt;
            state.firstPersonSwishId = input.swishId;
          }
          totalAmount += expensePartAmount(
            state.expense.amount,
            PayerType.FIRST_PERSON,
            state.expense.firstPersonSharePercent ?? 50,
          );
        } else {
          if (state.secondPersonPaidAt) {
            if (state.secondPersonSwishId !== input.swishId) {
              throw new BudgetError("Den valda delen är redan betald.");
            }
          } else {
            state.secondPersonPaidAt = paidAt;
            state.secondPersonSwishId = input.swishId;
          }
          totalAmount += expensePartAmount(
            state.expense.amount,
            PayerType.SECOND_PERSON,
            state.expense.firstPersonSharePercent ?? 50,
          );
        }
      } else {
        if (
          selection.targetPayerType &&
          selection.targetPayerType !== state.expense.payerType
        ) {
          throw new BudgetError("Personen är inte tilldelad den här utgiften.");
        }
        if (
          (state.expense.isPaid && state.expense.swishId !== input.swishId) ||
          state.selectedSingle
        ) {
          throw new BudgetError("Den valda utgiften är redan betald.");
        }
        state.selectedSingle = true;
        totalAmount += state.expense.amount;
      }
    }

    const newlyPaidLoans: string[] = [];
    const annualBudgetItemIds: string[] = [];
    for (const state of states.values()) {
      const isShared = state.expense.payerType === PayerType.SHARED;
      if (isShared
        ? state.expense.firstPersonPaidAt === state.firstPersonPaidAt &&
          state.expense.secondPersonPaidAt === state.secondPersonPaidAt
        : state.expense.isPaid
      ) continue;
      const isPaid = isShared
        ? Boolean(state.firstPersonPaidAt && state.secondPersonPaidAt)
        : state.selectedSingle;
      const sharedSwishId =
        isShared &&
        state.firstPersonSwishId &&
        state.firstPersonSwishId === state.secondPersonSwishId
          ? state.firstPersonSwishId
          : null;

      const updatedExpense = await tx.expense.update({
        where: {
          id: state.expense.id,
        },
        data: {
          isPaid,
          paidAt: isPaid ? paidAt : null,
          firstPersonPaidAt: isShared
            ? state.firstPersonPaidAt
            : state.expense.payerType === PayerType.FIRST_PERSON
              ? paidAt
              : null,
          secondPersonPaidAt: isShared
            ? state.secondPersonPaidAt
            : state.expense.payerType === PayerType.SECOND_PERSON
              ? paidAt
              : null,
          firstPersonSwishId: isShared
            ? state.firstPersonSwishId
            : null,
          secondPersonSwishId: isShared
            ? state.secondPersonSwishId
            : null,
          swishId: isShared ? sharedSwishId : input.swishId,
          updatedByUserId: input.actorUserId,
        },
      });

      if (updatedExpense.annualBudgetItemId) {
        annualBudgetItemIds.push(updatedExpense.annualBudgetItemId);
        await syncExpenseAnnualContribution({
          tx,
          actorUserId: input.actorUserId,
          householdId: month.householdId,
          expense: updatedExpense,
        });
      }

      if (isPaid && !state.expense.isPaid && (
        updatedExpense.origin === ExpenseOrigin.LOAN_PAYMENT ||
        updatedExpense.origin === ExpenseOrigin.LOAN_EXTRA_PAYMENT
      )) {
        newlyPaidLoans.push(updatedExpense.id);
      }
    }

    if (newlyPaidLoans.length) {
      const affectedExtraPayments = await tx.loanExtraPayment.findMany({
        where: { expenseId: { in: newlyPaidLoans } },
        select: { loanId: true, monthKey: true },
        distinct: ["loanId", "monthKey"],
      });
      for (const payment of affectedExtraPayments) {
        await rebuildLoanAfterExtraPayment({
          tx,
          actorUserId: input.actorUserId,
          loanId: payment.loanId,
          monthKey: payment.monthKey,
        });
      }
      const affectedInstallments = await tx.loanInstallment.findMany({
        where: { expenseId: { in: newlyPaidLoans } },
        select: { loanId: true },
      });
      for (const loanId of new Set(affectedInstallments.map((row) => row.loanId))) {
        await syncLoanStatusFromInstallments({
          tx,
          actorUserId: input.actorUserId,
          loanId,
        });
      }
      await syncLoanExpenses({
        tx,
        householdId: month.householdId,
        actorUserId: input.actorUserId,
      });
    }

    return {
      count: input.selections.length,
      totalAmount,
      paidAt,
      swishId: input.swishId,
      householdId: month.householdId,
      annualBudgetItemIds,
    };
  });

  if (result.annualBudgetItemIds.length > 0) {
    await syncAnnualSavingPlanWithRetry({
      householdId: result.householdId,
      actorUserId: input.actorUserId,
      annualBudgetItemIds: [...new Set(result.annualBudgetItemIds)],
    });
  }

  return {
    count: result.count,
    totalAmount: result.totalAmount,
    paidAt: result.paidAt,
    swishId: result.swishId,
  };
}

export async function getExpensesBySwishIdForUser(input: {
  actorUserId: string;
  swishId: string;
}) {
  const household = await getHouseholdForUser(input.actorUserId);

  if (!household) {
    throw new BudgetError("Du behöver ett hushåll innan du kan söka på Swish ID.");
  }

  const expenses = await db.expense.findMany({
    where: {
      OR: [
        { swishId: input.swishId },
        { firstPersonSwishId: input.swishId },
        { secondPersonSwishId: input.swishId },
      ],
      budgetMonth: {
        householdId: household.id,
      },
    },
    select: {
      id: true,
      name: true,
      category: true,
      amount: true,
      payerType: true,
      firstPersonSharePercent: true,
      swishId: true,
      firstPersonSwishId: true,
      secondPersonSwishId: true,
      budgetMonth: {
        select: {
          monthKey: true,
        },
      },
    },
    orderBy: [
      {
        paidAt: "desc",
      },
      {
        createdAt: "desc",
      },
    ],
  });

  const matches = expenses.map((expense) => {
    const firstMatches = expense.firstPersonSwishId === input.swishId;
    const secondMatches = expense.secondPersonSwishId === input.swishId;
    const matchedByWholeExpense = expense.swishId === input.swishId;
    if (
      expense.payerType === PayerType.SHARED &&
      !matchedByWholeExpense &&
      firstMatches !== secondMatches
    ) {
      return {
        ...expense,
        settlementAmount: expensePartAmount(
          expense.amount,
          firstMatches ? PayerType.FIRST_PERSON : PayerType.SECOND_PERSON,
          expense.firstPersonSharePercent ?? 50,
        ),
        settlementPayerType: firstMatches
          ? PayerType.FIRST_PERSON
          : PayerType.SECOND_PERSON,
      };
    }

    return {
      ...expense,
      settlementAmount: expense.amount,
      settlementPayerType: expense.payerType,
    };
  });

  return {
    swishId: input.swishId,
    totalAmount: matches.reduce(
      (sum, expense) => sum + expense.settlementAmount,
      0,
    ),
    expenses: matches,
  };
}

export async function getSwishHistoryForUser(actorUserId: string) {
  const household = await getHouseholdForUser(actorUserId);

  if (!household) {
    throw new BudgetError("Du behöver ett hushåll innan du kan se Swish-historik.");
  }

  const expenses = await db.expense.findMany({
    where: {
      budgetMonth: {
        householdId: household.id,
      },
      OR: [
        { swishId: { not: null } },
        { firstPersonSwishId: { not: null } },
        { secondPersonSwishId: { not: null } },
      ],
    },
    select: {
      id: true,
      amount: true,
      payerType: true,
      firstPersonSharePercent: true,
      swishId: true,
      firstPersonSwishId: true,
      secondPersonSwishId: true,
      firstPersonPaidAt: true,
      secondPersonPaidAt: true,
      paidAt: true,
      updatedAt: true,
      budgetMonth: {
        select: {
          monthKey: true,
        },
      },
    },
  });

  return buildSwishHistory(expenses);
}
