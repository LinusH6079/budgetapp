"use server";

import {
  createMonthSchema,
  deleteMonthSchema,
  snapshotValueSchema,
  toggleMonthLockSchema,
  updateMonthNoteSchema,
} from "@/lib/validations";
import { requireUser } from "@/lib/session";
import { actionError } from "@/server/services/access";
import {
  createMonthForUser,
  createNextMonthForUser,
  deleteMonthForUser,
  toggleMonthLockForUser,
  updateMonthNoteForUser,
  updateSnapshotValuesForUser,
} from "@/server/services/budget-months";

import { redirectWithMessage, revalidateBudgetPaths } from "./shared";

function readableMonthError(error: unknown, fallback: string) {
  if (!(error instanceof Error)) return fallback;

  if (
    error.message.includes("Transaction already closed") ||
    error.message.includes("timeout for this transaction")
  ) {
    return "Månaden tog för lång tid att skapa. Försök igen om en liten stund.";
  }

  return actionError(error, fallback);
}

export async function createMonthAction(formData: FormData) {
  const user = await requireUser();
  const returnTo = String(formData.get("returnTo") || "/app/months");
  const parsed = createMonthSchema.safeParse({
    monthKey: formData.get("monthKey"),
    copyRecurringFromMonthId: formData.get("copyRecurringFromMonthId"),
  });

  if (!parsed.success) {
    redirectWithMessage(returnTo, "error", parsed.error.issues[0]?.message ?? "Ogiltig månad.");
  }

  try {
    await createMonthForUser({
      userId: user.id,
      monthKey: parsed.data.monthKey,
      copyRecurringFromMonthId: parsed.data.copyRecurringFromMonthId || null,
    });
  } catch (error) {
    redirectWithMessage(
      returnTo,
      "error",
      readableMonthError(error, "Kunde inte skapa månad."),
    );
  }

  revalidateBudgetPaths(returnTo);
  redirectWithMessage(`/app/months/${parsed.data.monthKey}`, "notice", "Månaden skapades.");
}

export async function createNextMonthAction(formData: FormData) {
  const user = await requireUser();
  const currentMonthKey = String(formData.get("currentMonthKey") || "");

  let newMonthKey: string;
  try {
    const month = await createNextMonthForUser(user.id, currentMonthKey);
    newMonthKey = month.monthKey;
  } catch (error) {
    redirectWithMessage(
      `/app/months/${currentMonthKey}`,
      "error",
      readableMonthError(error, "Kunde inte skapa nästa månad."),
    );
  }
  revalidateBudgetPaths(`/app/months/${currentMonthKey}`);
  redirectWithMessage(`/app/months/${newMonthKey}`, "notice", "Nästa månad skapades.");
}

export async function deleteMonthAction(formData: FormData) {
  const user = await requireUser();
  const returnTo = String(formData.get("returnTo") || "/app/months");
  const parsed = deleteMonthSchema.safeParse({
    monthId: formData.get("monthId"),
    monthKey: formData.get("monthKey"),
  });

  if (!parsed.success) {
    redirectWithMessage(returnTo, "error", "Kunde inte ta bort månaden.");
  }

  let redirectTarget = returnTo;

  try {
    const result = await deleteMonthForUser({
      actorUserId: user.id,
      monthId: parsed.data.monthId,
    });

    revalidateBudgetPaths("/app/months");
    redirectTarget = returnTo.includes(`/app/months/${parsed.data.monthKey}`)
      ? result.redirectMonthKey
        ? `/app/months/${result.redirectMonthKey}`
        : "/app/months"
      : returnTo;
  } catch (error) {
    redirectWithMessage(
      returnTo,
      "error",
      actionError(error, "Kunde inte ta bort månaden."),
    );
  }

  redirectWithMessage(redirectTarget, "notice", "Månaden togs bort.");
}

export async function updateSnapshotAction(formData: FormData) {
  const user = await requireUser();
  const returnTo = String(formData.get("returnTo") || "/app");
  const parsed = snapshotValueSchema.safeParse({
    updatedAt: formData.get("updatedAt"),
    monthId: formData.get("monthId"),
    userId: formData.get("userId"),
    incomeAmount: formData.get("incomeAmount"),
    carryOverAmount: formData.get("carryOverAmount"),
  });

  if (!parsed.success) {
    redirectWithMessage(
      returnTo,
      "error",
      parsed.error.issues[0]?.message ?? "Ogiltiga månadsvärden.",
    );
  }

  try {
    await updateSnapshotValuesForUser({
      expectedUpdatedAt: parsed.data.updatedAt || null,
      actorUserId: user.id,
      monthId: parsed.data.monthId,
      targetUserId: parsed.data.userId,
      incomeAmount: parsed.data.incomeAmount,
      carryOverAmount: parsed.data.carryOverAmount,
    });
  } catch (error) {
    redirectWithMessage(
      returnTo,
      "error",
      actionError(error, "Kunde inte spara månadsvärden."),
    );
  }

  revalidateBudgetPaths(returnTo);
  redirectWithMessage(returnTo, "notice", "Månadsvärdena sparades.");
}

export async function updateMonthNoteAction(formData: FormData) {
  const user = await requireUser();
  const returnTo = String(formData.get("returnTo") || "/app");
  const parsed = updateMonthNoteSchema.safeParse({
    updatedAt: formData.get("updatedAt"),
    monthId: formData.get("monthId"),
    note: formData.get("note"),
  });

  if (!parsed.success) {
    redirectWithMessage(returnTo, "error", parsed.error.issues[0]?.message ?? "Anteckningen är ogiltig.");
  }

  try {
    await updateMonthNoteForUser({
      expectedUpdatedAt: parsed.data.updatedAt,
      actorUserId: user.id,
      monthId: parsed.data.monthId,
      note: parsed.data.note,
    });
  } catch (error) {
    redirectWithMessage(
      returnTo,
      "error",
      actionError(error, "Kunde inte spara anteckningen."),
    );
  }

  revalidateBudgetPaths(returnTo);
  redirectWithMessage(returnTo, "notice", "Anteckningen sparades.");
}

export async function toggleMonthLockAction(formData: FormData) {
  const user = await requireUser();
  const returnTo = String(formData.get("returnTo") || "/app");
  const parsed = toggleMonthLockSchema.safeParse({
    monthId: formData.get("monthId"),
    nextLockedState: formData.get("nextLockedState"),
  });

  if (!parsed.success) {
    redirectWithMessage(returnTo, "error", "Kunde inte ändra låsstatus.");
  }

  try {
    await toggleMonthLockForUser({
      actorUserId: user.id,
      monthId: parsed.data.monthId,
      nextLockedState: parsed.data.nextLockedState,
    });
  } catch (error) {
    redirectWithMessage(
      returnTo,
      "error",
      actionError(error, "Kunde inte ändra låsstatus."),
    );
  }

  revalidateBudgetPaths(returnTo);
  redirectWithMessage(
    returnTo,
    "notice",
    parsed.data.nextLockedState === "lock" ? "Månaden låstes." : "Månaden låstes upp.",
  );
}
