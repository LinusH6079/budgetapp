import type { PersonSlot } from "@/lib/budget-calculations";

export type PaymentTarget = PersonSlot | "FULL";

export type PaymentStatus = {
  updatedAt?: Date;
  isPaid: boolean;
  paidAt: Date | null;
  firstPersonPaidAt: Date | null;
  secondPersonPaidAt: Date | null;
  swishId: string | null;
};

function isTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isOptionalTimestamp(value: unknown): value is string | null {
  return value === null || isTimestamp(value);
}

// Only the guarded, unlinked save returns JSON here. Don't accept an error
// page or partial receipt as confirmation of a change to the user's budget.
export function readPaymentReceipt(status: number, body: unknown) {
  const invalid = { ok: false as const, message: "Ladda om sidan och kontrollera betalstatusen." };
  if (!body || typeof body !== "object") return invalid;
  const result = body as Record<string, unknown>;
  if (status >= 400 && status < 500 && result.ok === false &&
    typeof result.message === "string" && result.message.trim()) {
    return { ok: false as const, message: result.message };
  }
  const { ok, changed, updatedAt, isPaid, paidAt, firstPersonPaidAt, secondPersonPaidAt, swishId } = result;
  if (status !== 200 || ok !== true || changed !== true || swishId !== null ||
    typeof isPaid !== "boolean" || !isTimestamp(updatedAt) || !isOptionalTimestamp(paidAt) ||
    !isOptionalTimestamp(firstPersonPaidAt) || !isOptionalTimestamp(secondPersonPaidAt)) {
    return invalid;
  }
  return { ok, changed, updatedAt, isPaid, paidAt, firstPersonPaidAt, secondPersonPaidAt, swishId } as const;
}

type PaymentChange = {
  target: PaymentTarget;
  paid: boolean;
  at: Date;
};

// Only send the fields needed to compare against the original database row.
// The second tap on a row must use the first receipt, not the optimistic dates.
export function paymentSnapshot(
  expense: { origin: string; amount: number; firstPersonSharePercent: number | null },
  confirmed: PaymentStatus,
) {
  const { updatedAt, isPaid, paidAt, firstPersonPaidAt, secondPersonPaidAt } = confirmed;
  if (expense.origin !== "STANDARD" || !updatedAt || confirmed.swishId !== null) return undefined;
  return {
    amount: expense.amount, firstPersonSharePercent: expense.firstPersonSharePercent,
    updatedAt, isPaid, paidAt, firstPersonPaidAt, secondPersonPaidAt,
  };
}

export type PaymentQueue = {
  confirmed: PaymentStatus;
  // The first change is in flight. Only explicit clicks belong in this queue.
  changes: PaymentChange[];
};

export function isTargetPaid(status: PaymentStatus, target: PaymentTarget) {
  // Older shared expenses can be paid without individual timestamps.
  if (target === "FULL" || status.isPaid) return status.isPaid;
  return Boolean(target === "FIRST_PERSON" ? status.firstPersonPaidAt : status.secondPersonPaidAt);
}

// An undo applies to the specific payment the user saw. The partner's
// timestamp can change independently and must not invalidate this one.
export function paymentTimestamp(status: PaymentStatus, target: PaymentTarget) {
  const paidAt = target === "FULL" ? status.paidAt
    : target === "FIRST_PERSON" ? status.firstPersonPaidAt : status.secondPersonPaidAt;
  return (paidAt ?? (status.isPaid ? status.paidAt : null))?.toISOString() ?? null;
}

export function queuePaymentToggle(
  queue: PaymentQueue,
  target: PaymentTarget,
  at: Date,
): PaymentQueue {
  const { confirmed, changes } = queue;
  const [inFlight, ...waiting] = changes;

  // Two further taps on the same part cancel each other before it is sent.
  if (waiting.some((change) => change.target === target)) {
    return { confirmed, changes: [inFlight, ...waiting.filter((change) => change.target !== target)] };
  }

  const wasPaid = inFlight?.target === target ? inFlight.paid : isTargetPaid(confirmed, target);
  return { confirmed, changes: [...changes, { target, paid: !wasPaid, at }] };
}

export function confirmPayment(
  queue: PaymentQueue,
  confirmed: PaymentStatus,
  changed: boolean,
): PaymentQueue & { needsReview?: boolean } {
  const [submitted, ...waiting] = queue.changes;
  let needsReview = false;
  const changes = waiting.filter((change) => {
    if (change.paid === isTargetPaid(confirmed, change.target)) return false;

    // Only a write we just made can authorize its queued inverse. A replay
    // may have found someone else's payment or lost the original response.
    // An undo of the other share is bound to the date the user reviewed.
    const safe = change.target === submitted.target
      ? changed
      : change.paid || paymentTimestamp(queue.confirmed, change.target) === paymentTimestamp(confirmed, change.target);
    if (!safe) needsReview = true;
    return safe;
  });
  return needsReview ? { confirmed, changes, needsReview } : { confirmed, changes };
}

export function projectedPayment({ confirmed, changes }: PaymentQueue): PaymentStatus {
  return changes.reduce<PaymentStatus>((status, { target, paid, at }) => {
    const nextPaidAt = paid ? at : null;
    if (target === "FULL") {
      return { ...status, isPaid: paid, paidAt: nextPaidAt, swishId: paid ? status.swishId : null };
    }

    const legacy = status.isPaid ? status.paidAt ?? at : null;
    const first = target === "FIRST_PERSON" ? nextPaidAt : status.firstPersonPaidAt ?? legacy;
    const second = target === "SECOND_PERSON" ? nextPaidAt : status.secondPersonPaidAt ?? legacy;
    const isPaid = Boolean(first && second);
    return {
      updatedAt: status.updatedAt,
      isPaid,
      paidAt: isPaid ? at : null,
      firstPersonPaidAt: first,
      secondPersonPaidAt: second,
      swishId: null,
    };
  }, confirmed);
}

export type PaymentOverride = {
  status: PaymentStatus;
  pending: boolean;
  sourceUpdatedAt: number;
};

export function applyPaymentOverride<T extends PaymentStatus & { updatedAt: Date }>(
  expense: T,
  override?: PaymentOverride,
): T {
  if (!override) return expense;
  const version = override.status.updatedAt;
  // Several confirmed writes can arrive before the next page render. Keep
  // the latest receipt for edits, but let a newer server snapshot win.
  if (!override.pending) {
    if (version ? expense.updatedAt >= version : expense.updatedAt.getTime() !== override.sourceUpdatedAt) {
      return expense;
    }
  }
  const { isPaid, paidAt, firstPersonPaidAt, secondPersonPaidAt, swishId } = override.status;
  const updatedAt = version && version > expense.updatedAt ? version : expense.updatedAt;
  return { ...expense, updatedAt, isPaid, paidAt, firstPersonPaidAt, secondPersonPaidAt, swishId };
}
