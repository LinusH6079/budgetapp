"use server";

import { revalidatePath } from "next/cache";

import type { ReviewedExpense } from "@/lib/expense-list";
import { safeAppPath } from "@/lib/app-path";
import {
  annualSavingExpenseOverrideSchema,
  deleteExpenseSchema,
  expenseSchema,
  settleExpensesWithSwishSchema,
  toggleExpensePaidSchema,
} from "@/lib/validations";
import { requireUser } from "@/lib/session";
import { actionError } from "@/server/services/access";
import {
  deleteExpenseForUser,
  settleExpensesWithSwishForUser,
  setExpensePaidStateForUser,
  updateAnnualSavingExpenseAmountForUser,
  upsertExpenseForUser,
} from "@/server/services/expenses";

import { redirectWithMessage, revalidateBudgetPaths } from "./shared";

export async function saveExpenseAction(formData: FormData) {
  const user = await requireUser();
  const returnTo = String(formData.get("returnTo") || "/app");
  const parsed = expenseSchema.safeParse({
    updatedAt: formData.get("updatedAt") ?? undefined,
    monthId: formData.get("monthId"),
    expenseId: formData.get("expenseId"),
    name: formData.get("name"),
    amount: formData.get("amount"),
    category: formData.get("category"),
    expenseType: formData.get("expenseType"),
    payerType: formData.get("payerType"),
    annualBudgetItemId: formData.get("annualBudgetItemId"),
  });

  if (!parsed.success) {
    redirectWithMessage(returnTo, "error", parsed.error.issues[0]?.message ?? "Utgiften är ogiltig.");
  }

  try {
    await upsertExpenseForUser({
      expectedUpdatedAt: parsed.data.updatedAt,
      actorUserId: user.id,
      monthId: parsed.data.monthId,
      expenseId: parsed.data.expenseId || null,
      name: parsed.data.name,
      amount: parsed.data.amount,
      category: parsed.data.category,
      expenseType: parsed.data.expenseType,
      payerType: parsed.data.payerType,
      annualBudgetItemId: parsed.data.annualBudgetItemId || null,
    });
  } catch (error) {
    redirectWithMessage(
      returnTo,
      "error",
      actionError(error, "Kunde inte spara utgiften."),
    );
  }

  revalidateBudgetPaths(returnTo);
  redirectWithMessage(returnTo, "notice", "Utgiften sparades.");
}

export async function updateAnnualSavingExpenseAmountAction(formData: FormData) {
  const user = await requireUser();
  const returnTo = String(formData.get("returnTo") || "/app");
  const parsed = annualSavingExpenseOverrideSchema.safeParse({
    updatedAt: formData.get("updatedAt"),
    monthId: formData.get("monthId"),
    expenseId: formData.get("expenseId"),
    amount: formData.get("amount"),
  });

  if (!parsed.success) {
    redirectWithMessage(
      returnTo,
      "error",
      parsed.error.issues[0]?.message ?? "Sparbeloppet är ogiltigt.",
    );
  }

  try {
    await updateAnnualSavingExpenseAmountForUser({
      expectedUpdatedAt: parsed.data.updatedAt,
      actorUserId: user.id,
      monthId: parsed.data.monthId,
      expenseId: parsed.data.expenseId,
      amount: parsed.data.amount,
    });
  } catch (error) {
    redirectWithMessage(
      returnTo,
      "error",
      actionError(error, "Kunde inte justera sparbeloppet."),
    );
  }

  revalidateBudgetPaths(returnTo);
  redirectWithMessage(
    returnTo,
    "notice",
    "Sparbeloppet ändrades och planen räknades om.",
  );
}

export async function deleteExpenseAction(formData: FormData) {
  const user = await requireUser();
  const returnTo = String(formData.get("returnTo") || "/app");
  const parsed = deleteExpenseSchema.safeParse({
    updatedAt: formData.get("updatedAt"),
    expenseId: formData.get("expenseId"),
    monthId: formData.get("monthId"),
  });

  if (!parsed.success) {
    redirectWithMessage(returnTo, "error", "Kunde inte ta bort utgiften.");
  }

  try {
    await deleteExpenseForUser({
      expectedUpdatedAt: parsed.data.updatedAt,
      actorUserId: user.id,
      monthId: parsed.data.monthId,
      expenseId: parsed.data.expenseId,
    });
  } catch (error) {
    redirectWithMessage(
      returnTo,
      "error",
      actionError(error, "Kunde inte ta bort utgiften."),
    );
  }

  revalidateBudgetPaths(returnTo);
  redirectWithMessage(returnTo, "notice", "Utgiften togs bort.");
}

export async function toggleExpensePaidOptimisticAction(input: {
  expectedPaidAt: string | null;
  expenseId: string;
  monthId: string;
  nextPaidState: "paid" | "unpaid";
  expected: ReviewedExpense;
  targetPayerType?: "FIRST_PERSON" | "SECOND_PERSON";
  returnTo?: string;
}) {
  const user = await requireUser();
  const parsed = toggleExpensePaidSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false as const,
      message: "Kunde inte ändra betalstatus.",
    };
  }

  try {
    const { expense, changed } = await setExpensePaidStateForUser({
      expectedPaidAt: parsed.data.expectedPaidAt,
      actorUserId: user.id,
      monthId: parsed.data.monthId,
      expenseId: parsed.data.expenseId,
      nextPaidState: parsed.data.nextPaidState,
      expected: parsed.data.expected,
      targetPayerType: parsed.data.targetPayerType,
    });

    revalidatePath("/app");
    if (input.returnTo) {
      revalidatePath(new URL(safeAppPath(input.returnTo), "http://localhost").pathname);
    }
    if (expense.annualBudgetItemId) {
      revalidatePath("/app/annual");
    }

    return {
      ok: true as const,
      changed,
      isPaid: expense.isPaid,
      swishId: expense.swishId,
      paidAt: expense.paidAt ? expense.paidAt.toISOString() : null,
      firstPersonPaidAt: expense.firstPersonPaidAt?.toISOString() ?? null,
      secondPersonPaidAt: expense.secondPersonPaidAt?.toISOString() ?? null,
    };
  } catch (error) {
    return {
      ok: false as const,
      message: actionError(error, "Kunde inte ändra betalstatus."),
    };
  }
}

export async function settleExpensesWithSwishAction(input: {
  monthId: string;
  selections: Array<{
    expenseId: string;
    expected: ReviewedExpense;
    targetPayerType?: "FIRST_PERSON" | "SECOND_PERSON";
  }>;
  swishId: string;
  returnTo?: string;
}) {
  const user = await requireUser();
  const parsed = settleExpensesWithSwishSchema.safeParse(input);

  if (!parsed.success) {
    return {
      ok: false as const,
      message: parsed.error.issues[0]?.message ?? "Kunde inte markera utgifterna.",
    };
  }

  try {
    const result = await settleExpensesWithSwishForUser({
      actorUserId: user.id,
      monthId: parsed.data.monthId,
      selections: parsed.data.selections,
      swishId: parsed.data.swishId,
    });

    revalidateBudgetPaths(input.returnTo);

    return {
      ok: true as const,
      count: result.count,
      totalAmount: result.totalAmount,
      swishId: result.swishId,
      paidAt: result.paidAt.toISOString(),
    };
  } catch (error) {
    return {
      ok: false as const,
      message: actionError(error, "Kunde inte markera utgifterna."),
    };
  }
}
