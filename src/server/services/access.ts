import { HouseholdInvite } from "@prisma/client";

// Only deliberately written domain messages are safe to show in a response
// or redirect. Internal errors may contain SQL, paths and private form data.
export class BudgetError extends Error {}
export class AccessError extends BudgetError {}

export function actionError(error: unknown, fallback: string) {
  return error instanceof BudgetError ? error.message : fallback;
}

export function assertCanCreateHousehold(hasExistingHousehold: boolean) {
  if (hasExistingHousehold) {
    throw new AccessError("Du tillhör redan ett hushåll.");
  }
}

export function assertHouseholdHasCapacity(memberCount: number) {
  if (memberCount >= 2) {
    throw new AccessError("Hushållet har redan två medlemmar.");
  }
}

export function assertInviteUsable(
  invite: Pick<HouseholdInvite, "usedAt" | "expiresAt">,
  memberCount: number,
) {
  if (invite.usedAt) {
    throw new AccessError("Inbjudningskoden har redan använts.");
  }

  if (invite.expiresAt <= new Date()) {
    throw new AccessError("Inbjudningskoden har gått ut.");
  }

  assertHouseholdHasCapacity(memberCount);
}

export function assertMonthEditable(isLocked: boolean) {
  if (isLocked) {
    throw new AccessError("Månaden är låst och måste låsas upp innan den kan ändras.");
  }
}
