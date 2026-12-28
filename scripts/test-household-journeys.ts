/**
 * Integration tests for real PostgreSQL transactions. See PROGRESS.md for setup.
 * The only records removed in cleanup are this run's generated test records.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Expense } from "@prisma/client";
import { paymentSnapshot } from "../src/lib/expense-payments";
import { getCurrentMonthKey, getNextMonthKey, getPreviousMonthKey } from "../src/lib/date";
import { requireLocalTestDatabase } from "./test-database";

function oneWinner(results: PromiseSettledResult<unknown>[]) {
  const wins = results.filter((result) => result.status === "fulfilled");
  assert.equal(wins.length, 1, "Exactly one competing transaction should succeed");
  const failed = results.find((result) => result.status === "rejected");
  assert.ok(failed && failed.reason instanceof Error, "The competing operation should be rejected");
  return wins[0].value;
}

type Target = "FIRST_PERSON" | "SECOND_PERSON";

function selection(expense: Expense, amount: number, targetPayerType?: Target) {
  return {
    expenseId: expense.id,
    expected: { payerType: expense.payerType, name: expense.name, amount },
    targetPayerType,
  };
}

async function main() {
  requireLocalTestDatabase();
  const { db } = await import("../src/lib/db");
  const accounts = await import("../src/server/services/households");
  const months = await import("../src/server/services/budget-months");
  const expenses = await import("../src/server/services/expenses");
  const annual = await import("../src/server/services/annual-budget");
  const loans = await import("../src/server/services/loans");
  const key = randomUUID();
  const account = (name: string) => ({
    name, email: key + "-" + name + "@example.test", passwordHash: "fixture-with-no-credentials",
  });
  const emails = ["owner", "member1", "member2", "outsider", "invalid"].map((n) => account(n).email);
  const firstKey = getCurrentMonthKey();
  const secondKey = getNextMonthKey(firstKey);
  const thirdKey = getNextMonthKey(secondKey);
  const households: string[] = [];
  try {
    const { id: owner } = await accounts.registerUser(account("owner"));
    const { id: outsider } = await accounts.registerUser(account("outsider"));
    const household = await accounts.createHouseholdForUser(owner, "Test " + key);
    households.push(household.id);
    households.push((await accounts.createHouseholdForUser(outsider, "Other " + key)).id);
    const first = await months.createMonthForUser({ userId: owner, monthKey: firstKey });
    const base = {
      actorUserId: owner, monthId: first.id, name: "Vatten", amount: 10_001, category: "Boende",
      expenseType: "RECURRING" as const, payerType: "SHARED" as const,
    };
    await assert.rejects(expenses.upsertExpenseForUser(base), /andra personen/);
    await assert.rejects(accounts.registerUser({ ...account("invalid"), inviteCode: "invalid-" + key }), /hittades inte/);
    assert.equal(await db.user.count({ where: { email: account("invalid").email } }), 0);
    const invites = await Promise.all([accounts.createInviteForUser(owner), accounts.createInviteForUser(owner)]);
    const [applications, simultaneousMonth] = await Promise.all([
      Promise.allSettled(invites.map((invite, i) =>
        accounts.registerUser({ ...account("member" + (i + 1)), inviteCode: invite.code }),
      )),
      months.createMonthForUser({ userId: owner, monthKey: getNextMonthKey(thirdKey) }),
    ]);
    const winner = oneWinner(applications) as { id: string };
    const partner = winner.id;
    assert.equal(await db.user.count({ where: { email: { in: emails } } }), 3, "No orphan account from failed join");
    assert.equal(await db.householdMember.count({ where: { householdId: household.id } }), 2);
    assert.equal(await db.householdInvite.count({ where: { householdId: household.id, usedAt: { not: null } } }), 1);
    assert.equal(await db.monthlyPersonSnapshot.count({ where: { budgetMonthId: first.id } }), 2);
    assert.equal(await db.monthlyPersonSnapshot.count({ where: { budgetMonthId: simultaneousMonth.id } }), 2);
    await assert.rejects(months.createMonthForUser({ userId: partner, monthKey: simultaneousMonth.monthKey }), /finns redan/);
    await months.deleteMonthForUser({ actorUserId: owner, monthId: simultaneousMonth.id });
    const { checkScenarioEdits } = await import("./scenario-checks");
    await checkScenarioEdits({ owner, partner, outsider, monthKey: simultaneousMonth.monthKey });
    await assert.rejects(expenses.upsertExpenseForUser({ ...base, actorUserId: outsider }), /hittades inte/);
    await assert.rejects(months.createMonthForUser({
      userId: outsider, monthKey: secondKey, copyRecurringFromMonthId: first.id,
    }), /Källmånaden/);
    await assert.rejects(months.updateSnapshotValuesForUser({
      expectedUpdatedAt: first.updatedAt.toISOString(),
      actorUserId: owner, monthId: first.id, targetUserId: outsider, incomeAmount: 99, carryOverAmount: 0,
    }), /hör inte/);
    console.log("OK  Registration rollback, simultaneous invitations, isolation and snapshot creation");

    const recurring = await expenses.upsertExpenseForUser(base);
    const dueDate = new Date(firstKey + "-24T12:00:00Z");
    await db.expense.update({ where: { id: recurring.id }, data: { dueDate, note: "Behåll", firstPersonSharePercent: 70 } });
    const second = await months.createMonthForUser({
      userId: owner, monthKey: secondKey, copyRecurringFromMonthId: first.id,
    });
    const third = await months.createMonthForUser({ userId: partner, monthKey: thirdKey });
    const record = (id: string) => db.expense.findUniqueOrThrow({ where: { id } });
    const copy = await db.expense.findFirstOrThrow({ where: { budgetMonthId: second.id, recurringSourceExpenseId: recurring.id } });
    assert.equal(copy.firstPersonSharePercent, 70);
    assert.equal(copy.dueDate?.toISOString().slice(0, 10), secondKey + "-24");
    for (const [monthId, person, incomeAmount, carryOverAmount] of [
      [first.id, owner, 90_000, 3_000], [first.id, partner, 50_000, 1_000],
      [second.id, owner, 45_000, 1_000], [second.id, partner, 50_000, 2_500],
      [third.id, owner, 20_000, 300],
    ] as const) {
      const current = await db.monthlyPersonSnapshot.findUniqueOrThrow({
        where: { budgetMonthId_userId: { budgetMonthId: monthId, userId: person } },
      });
      const values = {
        actorUserId: owner, monthId, targetUserId: person, incomeAmount, carryOverAmount,
        expectedUpdatedAt: current.updatedAt.toISOString(),
      };
      await months.updateSnapshotValuesForUser(values);
      await assert.rejects(months.updateSnapshotValuesForUser({ ...values, actorUserId: partner, incomeAmount: 123 }), /ändrats/);
    }
    const toggle = (
      row: Expense, amount: number, target?: Target, actorUserId = owner, nextPaidState: "paid" | "unpaid" = "paid",
    ) => expenses.setExpensePaidStateForUser({
      snapshot: paymentSnapshot(row, row),
      expectedPaidAt: (target === "FIRST_PERSON" ? row.firstPersonPaidAt
        : target === "SECOND_PERSON" ? row.secondPersonPaidAt : row.paidAt)?.toISOString() ?? null,
      actorUserId, monthId: row.budgetMonthId, nextPaidState, ...selection(row, amount, target),
    });
    const reviewed = await record(recurring.id);
    await assert.rejects(toggle(reviewed, 7_000, "FIRST_PERSON", outsider), /hittades inte/);
    await assert.rejects(toggle({ ...reviewed, budgetMonthId: second.id }, 7_000, "FIRST_PERSON"), /hittades inte/);
    await assert.rejects(toggle(reviewed, 7_001, "FIRST_PERSON"), /ändrats/);
    await assert.rejects(toggle({ ...reviewed, firstPersonSharePercent: 50 }, 5_000, "FIRST_PERSON"), /ändrats/);
    await assert.rejects(toggle({ ...reviewed, amount: 2_000 }, 1_400, "FIRST_PERSON"), /ändrats/);
    await assert.rejects(toggle({ ...reviewed, name: "Annat namn" }, 7_000, "FIRST_PERSON"), /ändrats/);
    assert.deepEqual(await record(reviewed.id), reviewed, "Unverified snapshot fields must never authorize a payment");
    const payments = await Promise.all([
      toggle(reviewed, 7_000, "FIRST_PERSON"),
      toggle(reviewed, 3_001, "SECOND_PERSON", partner),
    ]);
    assert.ok(payments.every((payment) => payment.changed));
    assert.equal(payments.filter((payment) => payment.refresh).length, 1, "The second writer needs the first writer's changes");
    const paid = await record(recurring.id);
    assert.ok(paid.isPaid && paid.firstPersonPaidAt && paid.secondPersonPaidAt);
    assert.equal((await toggle(paid, 7_000, "FIRST_PERSON")).changed, false);
    assert.deepEqual(await record(paid.id), paid, "An identical payment replay should not rewrite history");
    const page = await months.getMonthPageData(owner, secondKey);
    assert.ok(page?.previousSummary);
    assert.equal(page.previousSummary.unexplainedDifferenceFromPreviousMonth, 130_499);
    assert.deepEqual(page.previousSummary.perPerson.map((person) => person.unexplainedDifferenceFromPreviousMonth), [85_000, 45_499]);
    assert.ok(!JSON.stringify(page).includes("passwordHash"));
    // A legacy backup can lack the second member's income row. Both views
    // count a zero carry-over, and simply viewing the month must not write it.
    const snapshotWhere = { budgetMonthId_userId: { budgetMonthId: second.id, userId: partner } };
    await db.monthlyPersonSnapshot.delete({ where: snapshotWhere });
    const incomplete = await months.getMonthPageData(partner, secondKey);
    assert.ok(incomplete?.previousSummary);
    assert.equal(incomplete.previousSummary.unexplainedDifferenceFromPreviousMonth, 132_999);
    assert.deepEqual(incomplete.previousSummary.perPerson.map((p) => p.unexplainedDifferenceFromPreviousMonth), [85_000, 47_999]);
    assert.equal(incomplete.activeMonth.personSnapshots[1].updatedAt, null);
    assert.equal(await db.monthlyPersonSnapshot.findUnique({ where: snapshotWhere }), null);
    const missingIncome = {
      actorUserId: owner, monthId: second.id, targetUserId: partner,
      expectedUpdatedAt: null, incomeAmount: 50_000, carryOverAmount: 2_500,
    };
    await months.updateSnapshotValuesForUser(missingIncome);
    await assert.rejects(months.updateSnapshotValuesForUser({ ...missingIncome, incomeAmount: 0 }), /ändrats/);
    console.log("OK  Independent share updates, exact öre, private fields and previous-period balances");

    const batch = {
      actorUserId: partner, monthId: second.id, swishId: "TEST-" + key,
      selections: [selection(copy, 7_000, "FIRST_PERSON")],
    };
    await assert.rejects(expenses.settleExpensesWithSwishForUser({
      ...batch, selections: [selection(copy, 7_000, "FIRST_PERSON"), selection(copy, 9_999, "SECOND_PERSON")],
    }), /ändrats/);
    assert.deepEqual(await record(copy.id), copy, "Stale total must reject the entire selection");
    assert.equal((await expenses.settleExpensesWithSwishForUser(batch)).totalAmount, 7_000);
    const partial = await record(copy.id);
    assert.equal(partial.isPaid, false);
    assert.equal(partial.firstPersonSwishId, batch.swishId);
    await expenses.settleExpensesWithSwishForUser(batch);
    assert.deepEqual(await record(copy.id), partial);
    const edit = { ...base, monthId: second.id, expenseId: copy.id, expectedUpdatedAt: partial.updatedAt.toISOString() };
    await assert.rejects(expenses.upsertExpenseForUser({ ...edit, expectedUpdatedAt: copy.updatedAt.toISOString() }), /ändrats/);
    await assert.rejects(expenses.upsertExpenseForUser({ ...edit, payerType: "SECOND_PERSON" }), /obetald/);
    await assert.rejects(expenses.upsertExpenseForUser({ ...edit, amount: 123 }), /obetald/);
    assert.deepEqual(await record(copy.id), partial);
    const saved = await expenses.upsertExpenseForUser({
      ...base, expenseId: recurring.id, name: "El", expectedUpdatedAt: paid.updatedAt.toISOString(),
    });
    assert.equal(saved.note, "Behåll");
    assert.deepEqual(saved.dueDate, dueDate);
    assert.deepEqual(saved.firstPersonPaidAt, paid.firstPersonPaidAt);
    assert.deepEqual(await record(copy.id), partial, "Updating a parent must preserve a partially paid child");
    await expenses.deleteExpenseForUser({ actorUserId: owner, monthId: first.id, expenseId: recurring.id });
    assert.deepEqual(await record(copy.id), partial, "Deleting a parent must preserve a partially paid child");
    const history = await expenses.getExpensesBySwishIdForUser({ actorUserId: owner, swishId: batch.swishId });
    assert.equal(history.totalAmount, 7_000);
    assert.equal((await expenses.getExpensesBySwishIdForUser({ actorUserId: outsider, swishId: batch.swishId })).totalAmount, 0);
    assert.equal((await toggle(partial, 7_000, "FIRST_PERSON", partner, "unpaid")).changed, true);
    const newerBatch = { ...batch, swishId: "NEW-" + key };
    await expenses.settleExpensesWithSwishForUser(newerBatch);
    const newPayment = await record(copy.id);
    assert.equal(newPayment.firstPersonSwishId, newerBatch.swishId);
    await assert.rejects(toggle(partial, 7_000, "FIRST_PERSON", owner, "unpaid"), /ändrats/);
    assert.deepEqual(await record(copy.id), newPayment, "A stale undo must not erase a later Swish payment");
    const single = await expenses.upsertExpenseForUser({ ...base, name: "Elbolag", payerType: "FIRST_PERSON", expenseType: "ONE_TIME" });
    await expenses.settleExpensesWithSwishForUser({
      ...batch, monthId: first.id, selections: [selection(single, single.amount)],
    });
    const soloPaid = await record(single.id);
    await assert.rejects(expenses.upsertExpenseForUser({
      ...base, expenseId: single.id, expectedUpdatedAt: soloPaid.updatedAt.toISOString(),
    }), /obetald/);
    assert.equal((await expenses.getExpensesBySwishIdForUser({ actorUserId: owner, swishId: batch.swishId })).totalAmount, single.amount);
    const lock = (monthId: string, locked: boolean) => months.toggleMonthLockForUser({
      actorUserId: owner, monthId, nextLockedState: locked ? "lock" : "unlock",
    });
    const noteArgs = { actorUserId: owner, monthId: second.id, note: "Ändring", expectedUpdatedAt: second.updatedAt.toISOString() };
    oneWinner(await Promise.allSettled([
      months.updateMonthNoteForUser(noteArgs),
      months.updateMonthNoteForUser({ ...noteArgs, actorUserId: partner, note: "Annan ändring" }),
    ]));
    const regular = await expenses.upsertExpenseForUser({
      ...base, monthId: second.id, name: "Obetald", expenseType: "ONE_TIME", payerType: "FIRST_PERSON",
    });
    const lockedMonth = await lock(second.id, true);
    await assert.rejects(toggle(regular, regular.amount), /låst/);
    assert.deepEqual(await record(regular.id), regular);
    await assert.rejects(months.updateMonthNoteForUser({ ...noteArgs, expectedUpdatedAt: lockedMonth.updatedAt.toISOString() }), /låst/);
    await assert.rejects(months.updateSnapshotValuesForUser({
      actorUserId: partner, monthId: second.id, targetUserId: partner,
      expectedUpdatedAt: lockedMonth.updatedAt.toISOString(), incomeAmount: 500, carryOverAmount: 0,
    }), /låst/);
    await assert.rejects(months.deleteMonthForUser({ actorUserId: partner, monthId: second.id }), /låst/);
    await assert.rejects(toggle(copy, 3_001, "SECOND_PERSON"), /låst/);
    await assert.rejects(expenses.settleExpensesWithSwishForUser(batch), /låst/);
    await assert.rejects(expenses.deleteExpenseForUser({ actorUserId: owner, monthId: second.id, expenseId: copy.id }), /låst/);
    await lock(second.id, false);
    const marked = await toggle(regular, regular.amount);
    assert.ok(marked.changed && !marked.refresh && marked.expense.isPaid);
    const undone = await toggle(marked.expense, regular.amount, undefined, owner, "unpaid");
    assert.ok(undone.changed && !undone.refresh && !undone.expense.isPaid);
    assert.equal(undone.expense.paidAt, null);
    assert.equal(undone.expense.firstPersonPaidAt, null);
    await expenses.deleteExpenseForUser({ actorUserId: owner, monthId: second.id, expenseId: regular.id });
    console.log("OK  Stale selection rollback, Swish retries and history, recurring copies and locks");

    const rent = await expenses.upsertExpenseForUser({ ...base, name: "Hyra" });
    const future = await db.expense.findFirstOrThrow({ where: { recurringSourceExpenseId: rent.id } });
    const converted = await expenses.upsertExpenseForUser({
      ...base, expenseId: future.id, monthId: second.id, name: "Slutavgift", amount: 800,
      expenseType: "ONE_TIME", expectedUpdatedAt: future.updatedAt.toISOString(),
    });
    await expenses.upsertExpenseForUser({
      ...base, expenseId: rent.id, name: "Ny hyra", amount: 12_345, expectedUpdatedAt: rent.updatedAt.toISOString(),
    });
    assert.deepEqual(await record(converted.id), converted, "A converted one-off must stay independent");
    const backfill = await months.createMonthForUser({
      userId: owner, monthKey: getPreviousMonthKey(firstKey), copyRecurringFromMonthId: first.id,
    });
    const earlierRent = await db.expense.findFirstOrThrow({ where: { budgetMonthId: backfill.id, recurringSourceExpenseId: rent.id } });
    await expenses.upsertExpenseForUser({
      ...base, monthId: backfill.id, expenseId: earlierRent.id, name: "Föregående hyra",
      expectedUpdatedAt: earlierRent.updatedAt.toISOString(),
    });
    assert.equal(await db.expense.count({ where: { budgetMonthId: first.id, recurringSourceExpenseId: earlierRent.id } }), 0);
    await expenses.deleteExpenseForUser({ actorUserId: owner, monthId: first.id, expenseId: rent.id });
    assert.deepEqual(await record(converted.id), converted, "Deleting the source must preserve the one-off");
    await months.deleteMonthForUser({ actorUserId: owner, monthId: backfill.id });
    console.log("OK  Backfilling and changing a recurring copy to a one-off");

    const goal = {
      actorUserId: owner, name: "Årsavgift", category: "Bil", targetAmount: 30_003,
      savingStartMonth: firstKey, dueMonth: thirdKey, firstPersonSharePercent: 70,
      singleMonthOnly: false, savingMode: "TARGET_BY_DATE" as const, recurrence: "ONE_TIME" as const,
    };
    const item = await annual.upsertAnnualBudgetItemForUser(goal);
    const automatic = await db.expense.findFirstOrThrow({
      where: { budgetMonthId: first.id, annualBudgetItemId: item.id, origin: "ANNUAL_SAVING" },
      include: { annualSavingSchedule: true },
    });
    assert.equal(automatic.amount, 10_001);
    assert.ok(automatic.annualSavingSchedule);
    await annual.getAnnualBudgetForUser(partner);
    const schedule = await db.annualSavingSchedule.findUniqueOrThrow({ where: { expenseId: automatic.id } });
    assert.deepEqual(schedule, automatic.annualSavingSchedule);
    await db.annualSavingSchedule.delete({ where: { expenseId: automatic.id } });
    await annual.getAnnualBudgetForUser(owner);
    assert.equal(await db.annualSavingSchedule.count({ where: { expenseId: automatic.id } }), 1);
    assert.equal((await toggle(automatic, 7_000, "FIRST_PERSON")).refresh, true);
    const contribution = await db.annualSavingEntry.findFirstOrThrow({ where: { sourceExpenseId: automatic.id } });
    assert.equal(contribution.amount, 7_000);
    const another = await annual.upsertAnnualBudgetItemForUser({ ...goal, name: "Veterinär" });
    await annual.addAnnualContributionForUser({ actorUserId: partner, itemId: another.id, amount: 6_000 });
    const plans = await annual.getAnnualBudgetForUser(owner);
    assert.equal(plans?.items.find((plan) => plan.id === item.id)?.recommendedMonthlyAmount, 3_001);
    assert.equal(plans?.items.find((plan) => plan.id === another.id)?.recommendedMonthlyAmount, 8_001);
    assert.equal(plans?.remainingRecommendedThisMonth, 11_002, "Deposits on one goal cannot pay another goal twice");
    assert.equal(plans?.contributedThisMonth, 13_000);
    async function goalVersion(itemId: string) {
      const current = await db.annualBudgetItem.findUniqueOrThrow({ where: { id: itemId } });
      return current.updatedAt.toISOString();
    }
    const changeRate = {
      actorUserId: owner, itemId: another.id, startMonth: firstKey, endMonth: secondKey,
      monthlyAmount: 5_000, expectedUpdatedAt: await goalVersion(another.id),
    };
    const rate = await annual.upsertAnnualSavingRateForUser(changeRate);
    await assert.rejects(annual.upsertAnnualSavingRateForUser({ ...changeRate, monthlyAmount: 900 }), /ändrats/);
    const removeRate = {
      actorUserId: partner, itemId: another.id, rateId: rate.id, expectedUpdatedAt: changeRate.expectedUpdatedAt,
    };
    await assert.rejects(annual.deleteAnnualSavingRateForUser(removeRate), /ändrats/);
    assert.equal((await db.annualSavingRate.findUniqueOrThrow({ where: { id: rate.id } })).monthlyAmount, 5_000);
    await annual.deleteAnnualSavingRateForUser({ ...removeRate, expectedUpdatedAt: await goalVersion(another.id) });
    assert.equal(await db.annualSavingRate.findUnique({ where: { id: rate.id } }), null);
    const linkedInput = {
      ...base, name: "Eget sparande", annualBudgetItemId: item.id, amount: 300,
      payerType: "FIRST_PERSON" as const, expenseType: "ONE_TIME" as const,
    };
    const linkedExpense = await expenses.upsertExpenseForUser(linkedInput);
    assert.equal((await toggle(linkedExpense, 300)).refresh, true);
    const linkedPaid = await record(linkedExpense.id);
    const linkedContribution = await db.annualSavingEntry.findFirstOrThrow({ where: { sourceExpenseId: linkedExpense.id } });
    await toggle(automatic, 7_000, "FIRST_PERSON");
    assert.deepEqual(await db.annualSavingEntry.findFirstOrThrow({ where: { sourceExpenseId: automatic.id } }), contribution);
    await assert.rejects(expenses.updateAnnualSavingExpenseAmountForUser({
      expectedUpdatedAt: automatic.updatedAt.toISOString(),
      actorUserId: owner, monthId: first.id, expenseId: automatic.id, amount: 99,
    }), /obetalt/);
    const paidSaving = await record(automatic.id);
    const archive = {
      actorUserId: partner, itemId: item.id, expectedUpdatedAt: item.updatedAt.toISOString(),
    };
    await assert.rejects(annual.archiveAnnualBudgetItemForUser(archive), /ändrats/);
    const changed = await db.annualBudgetItem.findUniqueOrThrow({ where: { id: item.id } });
    assert.equal(changed.isArchived, false);
    const confirmedArchive = { ...archive, expectedUpdatedAt: changed.updatedAt.toISOString() };
    await annual.archiveAnnualBudgetItemForUser(confirmedArchive);
    await assert.rejects(annual.archiveAnnualBudgetItemForUser(confirmedArchive), /avslutats/);
    await annual.getAnnualBudgetForUser(owner);
    assert.deepEqual(await record(automatic.id), paidSaving, "Archiving must not remove a partial expense");
    assert.deepEqual(await db.annualSavingEntry.findFirstOrThrow({ where: { sourceExpenseId: automatic.id } }), contribution);
    await toggle(paidSaving, 3_001, "SECOND_PERSON", partner);
    assert.deepEqual(await db.annualSavingEntry.findFirstOrThrow({ where: { sourceExpenseId: automatic.id } }), contribution);
    await expenses.upsertExpenseForUser({
      ...linkedInput, expenseId: linkedExpense.id, expectedUpdatedAt: linkedPaid.updatedAt.toISOString(), name: "Tidigare sparande",
    });
    assert.deepEqual(await db.annualSavingEntry.findFirstOrThrow({ where: { sourceExpenseId: linkedExpense.id } }), linkedContribution);
    await assert.rejects(expenses.upsertExpenseForUser(linkedInput), /avslutad/);

    const yearly = await annual.upsertAnnualBudgetItemForUser({ ...goal, name: "Försäkring", recurrence: "YEARLY" });
    const credit = { actorUserId: owner, itemId: yearly.id, amount: 1_000 };
    const older = await annual.addAnnualContributionForUser(credit);
    const latest = await annual.addAnnualContributionForUser({ ...credit, actorUserId: partner, amount: 2_500 });
    await assert.rejects(annual.undoLatestAnnualContributionForUser({ ...credit, entryId: older.id }), /ändrats/);
    await annual.undoLatestAnnualContributionForUser({ ...credit, entryId: latest.id });
    await assert.rejects(annual.undoLatestAnnualContributionForUser({ ...credit, entryId: latest.id }), /ändrats/);
    const charge = {
      actorUserId: owner, itemId: yearly.id, dueMonth: yearly.dueMonth,
      expectedUpdatedAt: await goalVersion(yearly.id),
      monthId: first.id, amount: 30_003, payerType: "FIRST_PERSON" as const,
    };
    await assert.rejects(annual.settleAnnualBudgetItemForUser({
      ...charge, expectedUpdatedAt: yearly.updatedAt.toISOString(),
    }), /ändrats/);
    await lock(first.id, true);
    await assert.rejects(annual.settleAnnualBudgetItemForUser(charge), /låst/);
    await lock(first.id, false);
    oneWinner(await Promise.allSettled([owner, partner].map((actorUserId) =>
      annual.settleAnnualBudgetItemForUser({ ...charge, actorUserId }),
    )));
    await assert.rejects(annual.settleAnnualBudgetItemForUser(charge), /ändrats/);
    assert.equal(await db.expense.count({ where: { budgetMonthId: first.id, name: yearly.name, origin: "STANDARD" } }), 1);
    const withdrawals = await db.annualSavingEntry.findMany({ where: { annualBudgetItemId: yearly.id, entryType: "WITHDRAWAL" } });
    assert.deepEqual(withdrawals.map((entry) => entry.amount), [1_000]);
    await assert.rejects(annual.undoLatestAnnualContributionForUser({ ...credit, entryId: older.id }), /ändrats/);
    await assert.rejects(annual.upsertAnnualBudgetItemForUser({
      ...goal, itemId: yearly.id, expectedUpdatedAt: yearly.updatedAt.toISOString(),
    }), /ändrats/);
    const fresh = await annual.addAnnualContributionForUser(credit);
    await annual.undoLatestAnnualContributionForUser({ ...credit, entryId: fresh.id });
    assert.equal(await db.annualSavingEntry.count({ where: { id: older.id } }), 1);
    console.log("OK  Savings link repair, contribution preservation, stale undo and yearly settlement race");

    const comparison = {
      actorUserId: owner, name: "Dator", purchasePrice: 120_000, downPayment: 0, annualInterestBps: 360,
      termMonths: 6, setupFee: 0, monthlyFee: 0, amortizationType: "STRAIGHT" as const,
      startMonth: firstKey, payerType: "SHARED" as const,
    };
    for (const otherDecision of ["CASH", "LOAN"] as const) {
      const offer = await loans.createFinancingCaseForUser({ ...comparison, name: comparison.name + " " + otherDecision });
      const decision = { actorUserId: owner, caseId: offer.id, decision: "CASH" as const, monthId: first.id };
      await lock(first.id, true);
      await assert.rejects(loans.activateFinancingCaseForUser(decision), /låst/);
      assert.equal((await db.financingCase.findUniqueOrThrow({ where: { id: offer.id } })).decision, "UNDECIDED");
      await lock(first.id, false);
      oneWinner(await Promise.allSettled([
        loans.activateFinancingCaseForUser(decision),
        loans.activateFinancingCaseForUser({ ...decision, actorUserId: partner, decision: otherDecision }),
      ]));
      const cash = await db.expense.findMany({ where: { budgetMonthId: first.id, name: offer.name, origin: "FINANCING_CASH" } });
      assert.equal(cash.length + await db.loan.count({ where: { financingCaseId: offer.id } }), 1);
      if (cash.length) {
        const adjusted = await expenses.upsertExpenseForUser({
          expectedUpdatedAt: cash[0].updatedAt.toISOString(),
          ...base, expenseId: cash[0].id, expenseType: "ONE_TIME", amount: cash[0].amount, name: offer.name,
        });
        assert.equal(adjusted.origin, "FINANCING_CASH");
      }
    }

    const loan = await loans.registerExistingLoanForUser({
      actorUserId: owner,
      setup: { ...comparison, name: "Prov", principal: 120_000, startMonth: secondKey },
    });
    const extra = { actorUserId: owner, loanId: loan.id, monthId: first.id, amount: 6_000 };
    await assert.rejects(loans.addLoanExtraPaymentForUser(extra), /betalplan/);
    const linked = await loans.addLoanExtraPaymentForUser({ ...extra, monthId: second.id });
    assert.ok(linked.expenseId);
    const extraRow = await record(linked.expenseId);
    const installments = () => db.loanInstallment.findMany({ where: { loanId: loan.id }, orderBy: { monthKey: "asc" } });
    const initial = await installments();
    assert.equal(initial.length, 6);
    await toggle(extraRow, 3_000, "FIRST_PERSON");
    await assert.rejects(expenses.deleteExpenseForUser({ actorUserId: owner, monthId: second.id, expenseId: extraRow.id }), /obetald/);
    assert.deepEqual(await installments(), initial, "First share must not rebuild the loan");
    await toggle(extraRow, 3_000, "SECOND_PERSON", partner);
    const afterExtra = await installments();
    assert.equal(afterExtra.reduce((sum, row) => sum + row.principalAmount, 0), 114_000);
    const later = afterExtra.find((row) => row.monthKey === thirdKey);
    assert.ok(later?.expenseId);
    const payment = await record(later.expenseId);
    assert.equal((await toggle(payment, Math.floor(payment.amount / 2), "FIRST_PERSON")).refresh, true);
    const beforeRateEdit = await record(later.expenseId);
    await assert.rejects(loans.changeLoanRateForUser({
      actorUserId: owner, loanId: loan.id, startMonth: secondKey, annualInterestBps: 510,
    }));
    assert.deepEqual(await record(later.expenseId), beforeRateEdit);
    assert.deepEqual(await installments(), afterExtra);
    console.log("OK  Cash/loan races, locked decisions, extra payments, protected partial installments");
  } finally {
    try {
      await db.household.deleteMany({ where: { id: { in: households } } });
      await db.user.deleteMany({ where: { email: { in: emails } } });
    } finally {
      await db.$disconnect();
    }
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
