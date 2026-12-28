/**
 * Run with "npx tsx scripts/test-backup-roundtrip.ts" after applying the schema
 * to a disposable local PostgreSQL database. Set BUDGETKOMPIS_TEST_DATABASE_URL
 * explicitly, e.g. postgresql://postgres:postgres@127.0.0.1:5432/budget_test.
 * The test owns one synthetic household and deletes only its generated records.
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { requireLocalTestDatabase } from "./test-database";

async function main() {
  requireLocalTestDatabase();
  const { db } = await import("../src/lib/db");
  const { exportHouseholdDataForUser, importHouseholdDataForUser } =
    await import("../src/server/services/import-export");

  const key = randomUUID();
  const name = `Backup test ${key}`;
  const timestamp = new Date("2023-01-21T11:25:00.000Z");
  const household = await db.household.create({
    data: {
      name,
      members: {
        create: (["OWNER", "MEMBER"] as const).map((role, index) => ({
          role,
          joinedAt: new Date(timestamp.getTime() + index * 1000),
          user: {
            create: {
              name: `Test ${index}`,
              email: `${key}-${index}@example.test`,
              passwordHash: "fixture-with-no-credentials",
            },
          },
        })),
      },
    },
    include: { members: { orderBy: { joinedAt: "asc" } } },
  });
  const householdId = household.id;
  const [ownerId, memberId] = household.members.map((member) => member.userId);
  try {
    const january = await db.budgetMonth.create({
      data: {
        householdId,
        monthKey: "2023-01",
        isLocked: true,
        note: "Låst månad",
        personSnapshots: {
          create: [
            { userId: ownerId, incomeAmount: 123_400 },
            { userId: memberId, carryOverAmount: 2_500 },
          ],
        },
      },
    });
    const february = await db.budgetMonth.create({ data: { householdId, monthKey: "2023-02" } });
    const recurring = {
      name: "Hyra",
      amount: 51_223,
      category: "Boende",
      expenseType: "RECURRING",
      payerType: "SHARED",
    } as const;
    const source = await db.expense.create({ data: { ...recurring, budgetMonthId: january.id } });
    await db.expense.create({
      data: { ...recurring, budgetMonthId: february.id, recurringSourceExpenseId: source.id },
    });
    const goal = await db.annualBudgetItem.create({
      data: {
        householdId, name: "Delat sparande", targetAmount: 50_000, dueMonth: "2023-03",
        firstPersonSharePercent: 70,
        savingOverrides: {
          create: [
            { budgetMonthId: january.id, amount: 10_003, createdByUserId: ownerId },
            { budgetMonthId: february.id, amount: 0, createdByUserId: ownerId },
          ],
        },
      },
    });
    await db.expense.create({
      data: {
        budgetMonthId: january.id, name: goal.name, amount: 10_003, category: "Årssparande",
        expenseType: "ONE_TIME", origin: "ANNUAL_SAVING", annualBudgetItemId: goal.id,
        payerType: "SHARED", firstPersonSharePercent: 70,
        firstPersonPaidAt: timestamp, firstPersonSwishId: "TEST-SAVING",
        annualSavingEntries: {
          create: { annualBudgetItemId: goal.id, amount: 7_002, createdAt: timestamp },
        },
      },
    });
    const payment = await db.expense.create({
      data: {
        budgetMonthId: january.id, name: "Lån: Cykel", amount: 8_000, category: "Lån",
        expenseType: "ONE_TIME", origin: "LOAN_PAYMENT", payerType: "SHARED",
        isPaid: true, paidAt: timestamp, firstPersonPaidAt: timestamp, secondPersonPaidAt: timestamp,
        firstPersonSwishId: "TEST-LOAN-1", secondPersonSwishId: "TEST-LOAN-2",
      },
    });
    const extra = await db.expense.create({
      data: {
        budgetMonthId: january.id, name: "Extra amortering: Cykel", amount: 1_000, category: "Lån",
        expenseType: "ONE_TIME", origin: "LOAN_EXTRA_PAYMENT", payerType: "SHARED",
        isPaid: true, paidAt: timestamp, swishId: "TEST-EXTRA",
      },
    });
    await db.loan.create({
      data: {
        householdId, name: "Cykel", initialPrincipal: 9_000, termMonths: 1,
        amortizationType: "STRAIGHT", startMonth: january.monthKey, payerType: "SHARED",
        status: "PAID_OFF", ratePeriods: { create: { startMonth: january.monthKey, annualInterestBps: 0 } },
        installments: {
          create: {
            sequence: 1, monthKey: january.monthKey, openingPrincipal: 9_000,
            principalAmount: 8_000, interestAmount: 0, feeAmount: 0, totalAmount: 8_000,
            expenseId: payment.id,
          },
        },
        extraPayments: { create: { monthKey: january.monthKey, amount: 1_000, expenseId: extra.id } },
      },
    });
    await db.spendingPaceEntry.create({
      data: { householdId, amount: 450, cycleStartKey: "2022-12-23", weekStartKey: "2023-01-16", createdAt: timestamp },
    });

    const before = await exportHouseholdDataForUser(ownerId);
    assert(!JSON.stringify(before).includes("fixture-with-no-credentials"));
    // Copies can appear before their sources in a valid v1 file.
    before.months.reverse();
    await importHouseholdDataForUser(ownerId, householdId, JSON.stringify(before));
    const after = await exportHouseholdDataForUser(memberId);
    const [first, second] = after.months;
    assert.equal(first.monthKey, january.monthKey);
    assert.equal(first.isLocked, true);
    assert.equal(first.note, january.note);
    assert.equal(first.snapshots.find((row) => row.slot === "FIRST_PERSON")?.incomeAmount, 123_400);
    assert.equal(first.snapshots.find((row) => row.slot === "SECOND_PERSON")?.carryOverAmount, 2_500);
    assert.equal(second.snapshots.length, 2);
    assert(second.snapshots.every((row) => row.incomeAmount === 0 && row.carryOverAmount === 0));
    const restoredSource = first.expenses.find((row) => row.name === recurring.name);
    assert(restoredSource?.backupKey);
    assert.notEqual(restoredSource.backupKey, source.id);
    assert.equal(second.expenses[0].recurringSourceExpenseId, restoredSource.backupKey);
    assert.equal(first.annualSavingOverrides?.[0].amount, 10_003);
    assert.equal(second.annualSavingOverrides?.[0].amount, 0);
    const saving = first.expenses.find((row) => row.origin === "ANNUAL_SAVING");
    const entries = after.annualBudget?.[0].linkedEntries;
    assert.equal(saving?.firstPersonSwishId, "TEST-SAVING");
    assert.equal(entries?.length, 1);
    assert.equal(entries?.[0].amount, 7_002);
    assert.equal(entries?.[0].sourceExpenseBackupKey, saving?.backupKey);
    assert.equal(entries?.[0].createdAt, timestamp.toISOString());
    assert.equal(after.spendingPace?.entries[0].createdAt, timestamp.toISOString());
    assert.equal(after.loans?.[0].status, "PAID_OFF");
    assert.equal(after.loans?.[0].installments[0].expense?.firstPersonSwishId, "TEST-LOAN-1");
    assert.equal(after.loans?.[0].installments[0].expense?.secondPersonSwishId, "TEST-LOAN-2");
    assert.equal(after.loans?.[0].extraPayments[0].expense?.swishId, "TEST-EXTRA");
    assert.equal(await db.expense.count({ where: { budgetMonthId: january.id } }), 4);

    const broken = structuredClone(after);
    broken.householdName = "Should roll back";
    broken.annualBudget![0].linkedEntries![0].sourceExpenseBackupKey = "missing";
    await assert.rejects(importHouseholdDataForUser(ownerId, householdId, JSON.stringify(broken)), /länkad post/);
    // This reference is resolved while writing. It must roll back both the
    // replacement household name and all deletions earlier in the transaction.
    const invalidOverride = structuredClone(after);
    invalidOverride.householdName = "Should also roll back";
    invalidOverride.months[0].annualSavingOverrides![0].annualBudgetItemBackupKey = "missing";
    await assert.rejects(importHouseholdDataForUser(memberId, householdId, JSON.stringify(invalidOverride)), /länkad post/);
    const unchanged = await exportHouseholdDataForUser(ownerId);
    assert.equal(unchanged.householdName, name);
    assert.equal(unchanged.annualBudget?.[0].backupKey, after.annualBudget?.[0].backupKey);
    assert.equal(unchanged.loans?.[0].backupKey, after.loans?.[0].backupKey);

    // The next month's copy is not in this file. Keep its link to the replaced
    // February source without touching the actual payment or its timestamp.
    const march = await db.budgetMonth.create({
      data: { householdId, monthKey: "2023-03", isLocked: true },
    });
    const februaryKey = second.expenses[0].backupKey;
    assert(februaryKey);
    const marchRent = await db.expense.create({
      data: {
        ...recurring, budgetMonthId: march.id, recurringSourceExpenseId: februaryKey,
        firstPersonPaidAt: timestamp, firstPersonSwishId: "TEST-RENT",
      },
    });
    const convertedCopy = await db.expense.create({
      data: {
        ...recurring, budgetMonthId: march.id, recurringSourceExpenseId: restoredSource.backupKey,
        expenseType: "ONE_TIME", name: "One-off replacement", amount: 800,
      },
    });
    const olderFile = JSON.stringify(after);
    await importHouseholdDataForUser(ownerId, householdId, olderFile);
    const restoredFebruary = await db.expense.findFirstOrThrow({
      where: { budgetMonthId: february.id, name: recurring.name },
    });
    assert.notEqual(restoredFebruary.id, februaryKey);
    const preservedRent = await db.expense.findUniqueOrThrow({ where: { id: marchRent.id } });
    assert.deepEqual(preservedRent, { ...marchRent, recurringSourceExpenseId: restoredFebruary.id });
    const restoredJanuary = await db.expense.findFirstOrThrow({
      where: { budgetMonthId: january.id, name: recurring.name },
    });
    assert.notEqual(restoredJanuary.id, restoredSource.backupKey);
    assert.deepEqual(await db.expense.findUniqueOrThrow({ where: { id: convertedCopy.id } }), {
      ...convertedCopy, recurringSourceExpenseId: restoredJanuary.id,
    });

    // A household-wide loan replacement must not erase this locked installment
    // or either person's paid share, even when replacing the rest of the plan.
    const marchPayment = await db.expense.create({
      data: {
        budgetMonthId: march.id, name: "Lån: Mars", amount: 1_000, category: "Lån",
        expenseType: "ONE_TIME", origin: "LOAN_PAYMENT", payerType: "SHARED",
      },
    });
    const marchLoan = await db.loan.create({
      data: {
        householdId, name: "Mars", initialPrincipal: 1_000, termMonths: 1,
        amortizationType: "STRAIGHT", startMonth: march.monthKey, payerType: "SHARED",
        ratePeriods: { create: { startMonth: march.monthKey, annualInterestBps: 0 } },
        installments: {
          create: {
            sequence: 1, monthKey: march.monthKey, openingPrincipal: 1_000, principalAmount: 1_000,
            interestAmount: 0, feeAmount: 0, totalAmount: 1_000, expenseId: marchPayment.id,
          },
        },
      },
    });
    await assert.rejects(importHouseholdDataForUser(ownerId, householdId, olderFile), /2023-03/);
    await db.budgetMonth.update({ where: { id: march.id }, data: { isLocked: false } });
    // Even before anyone pays, the earlier file has no way to recreate this
    // historical installment. Ensure the payment guard precedes copy handling.
    await assert.rejects(importHouseholdDataForUser(ownerId, householdId, olderFile), /sparande eller betalningar i 2023-03/);
    const unpaid = await db.loanInstallment.findUniqueOrThrow({ where: { expenseId: marchPayment.id } });
    assert.equal(unpaid.loanId, marchLoan.id);
    await db.expense.update({
      where: { id: marchPayment.id },
      data: { firstPersonPaidAt: timestamp, firstPersonSwishId: "TEST-MARCH" },
    });
    await assert.rejects(importHouseholdDataForUser(memberId, householdId, olderFile), /2023-03/);
    const retained = await db.loanInstallment.findUniqueOrThrow({
      where: { expenseId: marchPayment.id }, include: { expense: true },
    });
    assert.equal(retained.loanId, marchLoan.id);
    assert.equal(retained.expense?.firstPersonSwishId, "TEST-MARCH");

    // A skipped savings month has no expense row to warn us of the override.
    const april = await db.budgetMonth.create({
      data: { householdId, monthKey: "2023-04" },
    });
    const currentGoal = await db.annualBudgetItem.findFirstOrThrow({ where: { householdId } });
    const skipped = await db.annualSavingOverride.create({
      data: {
        budgetMonthId: april.id, annualBudgetItemId: currentGoal.id,
        amount: 0, createdByUserId: ownerId,
      },
    });
    await assert.rejects(importHouseholdDataForUser(ownerId, householdId, JSON.stringify({ ...after, loans: undefined })), /2023-04/);
    assert.equal(await db.annualSavingOverride.count({ where: { id: skipped.id } }), 1);

    // This open month has no override or payment. Replacing the goal would
    // still sever the link, and savings sync never revisits historical months.
    const throughApril = await exportHouseholdDataForUser(ownerId);
    const may = await db.budgetMonth.create({ data: { householdId, monthKey: "2023-05" } });
    const mayGoal = await db.annualBudgetItem.create({
      data: { householdId, name: "Majsparande", targetAmount: 2_500, dueMonth: may.monthKey },
    });
    const maySaving = await db.expense.create({
      data: {
        budgetMonthId: may.id, name: mayGoal.name, amount: mayGoal.targetAmount, category: "Årssparande",
        expenseType: "ONE_TIME", origin: "ANNUAL_SAVING", annualBudgetItemId: mayGoal.id, payerType: "SHARED",
        annualSavingSchedule: { create: { budgetMonthId: may.id, annualBudgetItemId: mayGoal.id } },
      },
    });
    await assert.rejects(importHouseholdDataForUser(memberId, householdId, JSON.stringify(throughApril)), /2023-05/);
    const preservedSaving = await db.expense.findUniqueOrThrow({
      where: { id: maySaving.id }, include: { annualSavingSchedule: true },
    });
    assert.equal(preservedSaving.annualBudgetItemId, mayGoal.id);
    assert.equal(preservedSaving.annualSavingSchedule?.annualBudgetItemId, mayGoal.id);
    console.log("Backup round-trip, isolated references, rollback and omitted months passed.");
  } finally {
    try {
      await db.$transaction([
        db.household.delete({ where: { id: householdId } }),
        db.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } }),
      ]);
    } finally {
      await db.$disconnect();
    }
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
