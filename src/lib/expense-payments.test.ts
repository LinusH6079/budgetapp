import { describe, expect, it } from "vitest";

import {
  applyPaymentOverride,
  confirmPayment,
  isTargetPaid,
  paymentTimestamp,
  projectedPayment,
  queuePaymentToggle,
  readPaymentReceipt,
  type PaymentQueue,
  type PaymentStatus,
} from "@/lib/expense-payments";

const initial = new Date("2026-01-02T03:04:05.000Z");
const next = new Date("2026-01-02T03:04:07.000Z");

function queue(confirmed: Partial<PaymentStatus> = {}): PaymentQueue {
  return {
    confirmed: {
      isPaid: false,
      paidAt: null,
      firstPersonPaidAt: null,
      secondPersonPaidAt: null,
      swishId: null,
      ...confirmed,
    },
    changes: [],
  };
}

describe("independent payment receipts", () => {
  const saved = {
    ok: true, changed: true, updatedAt: next.toISOString(), isPaid: false,
    paidAt: null, firstPersonPaidAt: initial.toISOString(), secondPersonPaidAt: null, swishId: null,
  };
  it("accepts a complete receipt or an explicit application error", () => {
    expect(readPaymentReceipt(200, saved)).toEqual(saved);
    const error = { ok: false, message: "Månaden är låst." };
    expect(readPaymentReceipt(409, error)).toEqual(error);
  });
  it.each([
    [200, null],
    [200, { ok: true }],
    [200, { ...saved, updatedAt: "invalid" }],
    [200, { ...saved, secondPersonPaidAt: undefined }],
    [403, { ok: false, message: " " }],
    [500, saved],
    [502, { error: "platform failure" }],
  ] as const)("fails safely for an unexpected %s response", (status, body) => {
    expect(readPaymentReceipt(status, body)).toEqual({
      ok: false, message: "Ladda om sidan och kontrollera betalstatusen.",
    });
  });
});

describe("expense payment intents", () => {
  it("uses the reviewed share timestamp for undo, including legacy shared payments", () => {
    const paid = queue({ isPaid: true, paidAt: next, firstPersonPaidAt: initial }).confirmed;
    expect(paymentTimestamp(paid, "FIRST_PERSON")).toBe(initial.toISOString());
    expect(paymentTimestamp(paid, "SECOND_PERSON")).toBe(next.toISOString());
    expect(paymentTimestamp(paid, "FULL")).toBe(next.toISOString());
    expect(paymentTimestamp(queue().confirmed, "FULL")).toBeNull();
  });

  it("uses the server payment time for a rapid queued undo", () => {
    const pending = queuePaymentToggle(queue(), "FULL", initial);
    const undo = queuePaymentToggle(pending, "FULL", initial);
    const confirmed = confirmPayment(undo, { ...pending.confirmed, isPaid: true, paidAt: next }, true);
    expect(confirmed.changes).toHaveLength(1);
    expect(confirmed.changes[0].paid).toBe(false);
    expect(paymentTimestamp(confirmed.confirmed, "FULL")).toBe(next.toISOString());
  });

  it("preserves a partner's replacement payment when an undo was queued against the old one", () => {
    const previous = queue({ secondPersonPaidAt: initial });
    const ownPayment = queuePaymentToggle(previous, "FIRST_PERSON", next);
    const pending = queuePaymentToggle(ownPayment, "SECOND_PERSON", next);
    const received = queue({
      isPaid: true, paidAt: next, firstPersonPaidAt: next, secondPersonPaidAt: next,
    }).confirmed;
    expect(confirmPayment(pending, received, true)).toEqual({
      confirmed: received, changes: [], needsReview: true,
    });
    // The other person's timestamp was unchanged in this response.
    const original = { ...received, secondPersonPaidAt: initial };
    expect(confirmPayment(pending, original, true).changes).toEqual([
      { target: "SECOND_PERSON", paid: false, at: next },
    ]);
  });

  it("does not undo a payment already present when a double tap reaches the server", () => {
    const pay = queuePaymentToggle(queue(), "FULL", initial);
    const pending = queuePaymentToggle(pay, "FULL", initial);
    const received = queue({ isPaid: true, paidAt: next, swishId: "KEPT" }).confirmed;
    const result = confirmPayment(pending, received, false);
    expect(result).toEqual({ confirmed: received, changes: [], needsReview: true });
    expect(projectedPayment(result)).toEqual(received);
  });

  it("checks a reviewed timestamp after every intervening confirmation", () => {
    let payments = queuePaymentToggle(queue(), "FIRST_PERSON", initial);
    payments = queuePaymentToggle(payments, "SECOND_PERSON", next);
    payments = queuePaymentToggle(payments, "FIRST_PERSON", next);
    payments = confirmPayment(payments, queue({ firstPersonPaidAt: initial }).confirmed, true);
    const received = queue({
      isPaid: true, paidAt: next, firstPersonPaidAt: next, secondPersonPaidAt: next,
    }).confirmed;
    expect(confirmPayment(payments, received, true)).toEqual({
      confirmed: received, changes: [], needsReview: true,
    });
  });

  it("accepts a partner's newly paid share without queuing an inverse payment", () => {
    const first = queuePaymentToggle(queue(), "FIRST_PERSON", initial);
    expect(projectedPayment(first)).toMatchObject({
      isPaid: false,
      firstPersonPaidAt: initial,
      secondPersonPaidAt: null,
    });

    const latest = {
      ...first.confirmed,
      isPaid: true,
      paidAt: next,
      firstPersonPaidAt: next,
      secondPersonPaidAt: initial,
    };
    const done = confirmPayment(first, latest, true);
    expect(done.changes).toEqual([]);
    expect(projectedPayment(done)).toEqual(latest);
  });

  it("accepts a partner undoing a share while another share is being paid", () => {
    const second = queuePaymentToggle(queue({ firstPersonPaidAt: initial }), "SECOND_PERSON", next);
    const done = confirmPayment(second, queue({ secondPersonPaidAt: next }).confirmed, true);
    expect(done.changes).toEqual([]);
    expect(projectedPayment(done)).toMatchObject({ isPaid: false, firstPersonPaidAt: null });
  });

  it("preserves the latest tap for both people during an in-flight write", () => {
    let payments = queuePaymentToggle(queue(), "FIRST_PERSON", initial);
    payments = queuePaymentToggle(payments, "SECOND_PERSON", next);
    expect(projectedPayment(payments).isPaid).toBe(true);
    payments = queuePaymentToggle(payments, "FIRST_PERSON", next);
    expect(projectedPayment(payments)).toMatchObject({
      isPaid: false,
      firstPersonPaidAt: null,
      secondPersonPaidAt: next,
    });
    payments = confirmPayment(payments, queue({ firstPersonPaidAt: initial }).confirmed, true);
    expect(payments.changes.map(({ target }) => target)).toEqual(["SECOND_PERSON", "FIRST_PERSON"]);
    payments = confirmPayment(payments, queue({
      isPaid: true, paidAt: next, firstPersonPaidAt: initial, secondPersonPaidAt: next,
    }).confirmed, true);
    expect(payments.changes).toEqual([{ target: "FIRST_PERSON", paid: false, at: next }]);
    payments = confirmPayment(payments, queue({ secondPersonPaidAt: next }).confirmed, true);
    expect(payments.changes).toEqual([]);
    expect(projectedPayment(payments).secondPersonPaidAt).toEqual(next);
  });

  it("coalesces repeated taps on a single expense without dropping the in-flight write", () => {
    const once = queuePaymentToggle(queue(), "FULL", initial);
    const twice = queuePaymentToggle(once, "FULL", next);
    expect(projectedPayment(twice).isPaid).toBe(false);
    const thrice = queuePaymentToggle(twice, "FULL", next);
    expect(thrice.changes).toEqual(once.changes);
    const paid = queue({ isPaid: true, paidAt: next }).confirmed;
    expect(confirmPayment(thrice, paid, true).changes).toHaveLength(0);
    expect(confirmPayment(twice, paid, true).changes).toEqual([{ target: "FULL", paid: false, at: next }]);
  });

  it("does not resend an already satisfied queued request", () => {
    const first = queuePaymentToggle(queue(), "FIRST_PERSON", initial);
    const both = queuePaymentToggle(first, "SECOND_PERSON", next);
    expect(confirmPayment(both, projectedPayment(both), true).changes).toEqual([]);
  });

  it("cancels a pair of taps on a waiting share without touching a partner's intervening change", () => {
    let payments = queuePaymentToggle(queue(), "FIRST_PERSON", initial);
    payments = queuePaymentToggle(payments, "SECOND_PERSON", next);
    payments = queuePaymentToggle(payments, "SECOND_PERSON", next);
    expect(payments.changes.map((change) => change.target)).toEqual(["FIRST_PERSON"]);
    const both = queue({
      isPaid: true, paidAt: next, firstPersonPaidAt: initial, secondPersonPaidAt: next,
    }).confirmed;
    expect(confirmPayment(payments, both, true)).toEqual({ confirmed: both, changes: [] });
  });

  it("discards unsaved changes without losing the last confirmed state", () => {
    const saved = queue({ isPaid: true, swishId: "REF", paidAt: initial });
    const undo = queuePaymentToggle(saved, "FULL", next);
    expect(projectedPayment(undo).swishId).toBeNull();
    expect(projectedPayment({ ...undo, changes: [] })).toEqual(saved.confirmed);
  });

  it("keeps the other share paid for a legacy whole-expense payment", () => {
    const legacy = queue({ isPaid: true, paidAt: initial });
    expect(isTargetPaid(legacy.confirmed, "SECOND_PERSON")).toBe(true);
    const partial = queuePaymentToggle(legacy, "FIRST_PERSON", next);
    expect(projectedPayment(partial)).toMatchObject({
      isPaid: false, paidAt: null, firstPersonPaidAt: null, secondPersonPaidAt: initial,
    });
  });
});

describe("expense refresh", () => {
  it("does not grant a new edit version to stale fields when an authoritative refresh is due", () => {
    const base = { ...queue().confirmed, updatedAt: initial, category: "Old" };
    const partnerEdit = { ...base, updatedAt: next, category: "New" };
    const override = {
      status: queue({ firstPersonPaidAt: next }).confirmed, pending: false, sourceUpdatedAt: initial.getTime(),
    };
    expect(applyPaymentOverride(base, override)).toMatchObject({ firstPersonPaidAt: next, updatedAt: initial });
    expect(applyPaymentOverride(partnerEdit, override)).toBe(partnerEdit);
  });

  it("uses the last confirmed row version for edits across several saves without a page refresh", () => {
    const base = { ...queue().confirmed, updatedAt: initial };
    const first = { ...base, firstPersonPaidAt: next, updatedAt: next };
    const saved = applyPaymentOverride(base, {
      status: first, pending: false, sourceUpdatedAt: initial.getTime(),
    });
    expect(saved).toEqual(first);
    const pending = queuePaymentToggle({ confirmed: saved, changes: [] }, "SECOND_PERSON", next);
    expect(projectedPayment(pending).updatedAt).toEqual(next);
    const last = new Date(next.getTime() + 100);
    const second = { ...projectedPayment(pending), updatedAt: last };
    const receipt = { status: second, pending: false, sourceUpdatedAt: next.getTime() };
    expect(applyPaymentOverride(base, receipt)).toEqual(second);
    expect(applyPaymentOverride(first, receipt)).toEqual(second);
    const current = { ...second, swishId: "SERVER" };
    expect(applyPaymentOverride(current, receipt)).toBe(current);
  });

  it("uses fresh Swish results instead of retaining a previous optimistic override", () => {
    const previous = { ...queue().confirmed, updatedAt: initial };
    const refreshed = { ...previous, isPaid: true, paidAt: next, swishId: "ABC", updatedAt: next };
    const override = { status: previous, pending: false, sourceUpdatedAt: initial.getTime() };
    expect(applyPaymentOverride(refreshed, override)).toBe(refreshed);
    expect(applyPaymentOverride(refreshed, { ...override, pending: true })).toMatchObject({
      isPaid: false, swishId: null, updatedAt: next,
    });
  });
});
