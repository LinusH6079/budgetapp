import { type Expense, Prisma } from "@prisma/client";
import type { z } from "zod";

import { annualBudgetCurrentMonthKey, expenseAnnualContributionAmount } from "@/lib/annual-budget-calculations";
import { db } from "@/lib/db";
import { householdImportSchema } from "@/lib/validations";
import { AccessError } from "@/server/services/access";
import { syncAutomaticAnnualSavingExpenses } from "@/server/services/annual-saving-expenses";
import { getHouseholdForUser, mapMembersToSlots } from "@/server/services/households";
import { syncLoanExpenses } from "@/server/services/loan-payment-sync";

type Backup = z.infer<typeof householdImportSchema>;
type BackupMonth = Backup["months"][number];
type BackupExpense = BackupMonth["expenses"][number];
type BackupLoan = NonNullable<Backup["loans"]>[number];
type BackupPayment = BackupLoan["installments"][number] | BackupLoan["extraPayments"][number];

function exportExpenseDetails(expense: Expense) {
  return {
    backupKey: expense.id,
    name: expense.name,
    category: expense.category,
    payerType: expense.payerType,
    firstPersonSharePercent: expense.firstPersonSharePercent,
    swishId: expense.swishId,
    firstPersonSwishId: expense.firstPersonSwishId,
    secondPersonSwishId: expense.secondPersonSwishId,
    dueDate: expense.dueDate?.toISOString() ?? null,
    note: expense.note,
    createdAt: expense.createdAt.toISOString(),
    updatedAt: expense.updatedAt.toISOString(),
  };
}

function exportPaidState(expense?: Expense) {
  return {
    isPaid: expense?.isPaid ?? false,
    paidAt: expense?.paidAt?.toISOString() ?? null,
    firstPersonPaidAt: expense?.firstPersonPaidAt?.toISOString() ?? null,
    secondPersonPaidAt: expense?.secondPersonPaidAt?.toISOString() ?? null,
  };
}

export async function exportHouseholdDataForUser(userId: string): Promise<Backup> {
  const household = await getHouseholdForUser(userId);

  if (!household) {
    throw new AccessError("Du behöver ett hushåll innan du kan exportera data.");
  }

  // Keep the expense, loan and savings views consistent during a concurrent payment.
  const [
    months,
    spendingPaceSettings,
    spendingPaceEntries,
    annualBudgetItems,
    financingCases,
    loans,
    budgetScenarios,
  ] =
    await db.$transaction([
      db.budgetMonth.findMany({
        where: {
          householdId: household.id,
        },
        include: {
          personSnapshots: true,
          annualSavingOverrides: {
            select: {
              annualBudgetItemId: true,
              amount: true,
            },
          },
          expenses: true,
        },
        orderBy: {
          monthKey: "asc",
        },
      }),
      db.spendingPaceSettings.findUnique({
        where: {
          householdId: household.id,
        },
      }),
      db.spendingPaceEntry.findMany({
        where: {
          householdId: household.id,
        },
        orderBy: [
          {
            cycleStartKey: "asc",
          },
          {
            weekStartKey: "asc",
          },
        ],
      }),
      db.annualBudgetItem.findMany({
        where: {
          householdId: household.id,
        },
        include: {
          entries: {
            orderBy: {
              createdAt: "asc",
            },
          },
          savingRates: {
            orderBy: {
              startMonth: "asc",
            },
          },
        },
        orderBy: {
          dueMonth: "asc",
        },
      }),
      db.financingCase.findMany({
        where: { householdId: household.id },
        orderBy: { createdAt: "asc" },
      }),
      db.loan.findMany({
        where: { householdId: household.id },
        include: {
          ratePeriods: { orderBy: { startMonth: "asc" } },
          installments: { orderBy: { sequence: "asc" } },
          extraPayments: { orderBy: { createdAt: "asc" } },
        },
        orderBy: { createdAt: "asc" },
      }),
      db.budgetScenario.findMany({
        where: { householdId: household.id },
        include: { personSnapshots: true, expenses: true },
        orderBy: { createdAt: "asc" },
      }),
    ], { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });

  const members = mapMembersToSlots(household);
  const slots = new Map(members.map((member) => [member.userId, member.slot]));
  function snapshotSlot(snapshotUserId: string) {
    const slot = slots.get(snapshotUserId);
    // A second person may have joined between the membership check and export.
    // Never label that person's income as the first person's in a backup.
    if (!slot) throw new Error("Hushållet ändrades under exporten.");
    return slot;
  }
  const expensesById = new Map<string, Expense>();
  for (const month of months) {
    for (const expense of month.expenses) expensesById.set(expense.id, expense);
  }
  const loanExpenseIds = new Set(loans.flatMap((loan) => [
    ...loan.installments.map((row) => row.expenseId),
    ...loan.extraPayments.map((row) => row.expenseId),
  ]));

  function exportLoanPayment(expenseId: string | null) {
    const expense = expenseId ? expensesById.get(expenseId) : undefined;
    if (expenseId && !expense) throw new Error("En låneutgift saknas i hushållet.");
    return {
      ...exportPaidState(expense),
      expense: expense ? exportExpenseDetails(expense) : null,
    };
  }

  return {
    version: 1 as const,
    householdName: household.name,
    exportedAt: new Date().toISOString(),
    members: members.map((member) => ({
      slot: member.slot,
      name: member.name,
      email: member.email,
      role: member.role,
      joinedAt: member.joinedAt.toISOString(),
    })),
    spendingPace: {
      settings: spendingPaceSettings
        ? {
            monthlyLimit: spendingPaceSettings.monthlyLimit,
            weeklyLimit: spendingPaceSettings.weeklyLimit,
          }
        : null,
      entries: spendingPaceEntries.map((entry) => ({
        cycleStartKey: entry.cycleStartKey,
        weekStartKey: entry.weekStartKey,
        amount: entry.amount,
        createdAt: entry.createdAt.toISOString(),
      })),
    },
    annualBudget: annualBudgetItems.map((item) => ({
      backupKey: item.id,
      name: item.name,
      targetAmount: item.targetAmount,
      savingStartMonth: item.savingStartMonth,
      dueMonth: item.dueMonth,
      category: item.category,
      recurrence: item.recurrence,
      savingMode: item.savingMode,
      firstPersonSharePercent: item.firstPersonSharePercent,
      singleMonthOnly: item.singleMonthOnly,
      savingRates: item.savingRates.map((rate) => ({
        startMonth: rate.startMonth,
        endMonth: rate.endMonth,
        monthlyAmount: rate.monthlyAmount,
      })),
      isArchived: item.isArchived,
      entries: item.entries
        .filter((entry) => !entry.sourceExpenseId)
        .map((entry) => ({
          amount: entry.amount,
          entryType: entry.entryType,
          createdAt: entry.createdAt.toISOString(),
        })),
      linkedEntries: item.entries.flatMap((entry) => entry.sourceExpenseId ? [{
        sourceExpenseBackupKey: entry.sourceExpenseId,
        amount: entry.amount,
        entryType: entry.entryType,
        createdAt: entry.createdAt.toISOString(),
      }] : []),
    })),
    financingCases: financingCases.map((item) => ({
      backupKey: item.id,
      cashExpenseBackupKey: item.cashExpenseId,
      name: item.name,
      purchasePrice: item.purchasePrice,
      downPayment: item.downPayment,
      annualInterestBps: item.annualInterestBps,
      termMonths: item.termMonths,
      setupFee: item.setupFee,
      monthlyFee: item.monthlyFee,
      amortizationType: item.amortizationType,
      startMonth: item.startMonth,
      payerType: item.payerType,
      decision: item.decision,
      isArchived: item.isArchived,
    })),
    loans: loans.map((loan) => ({
      backupKey: loan.id,
      financingCaseBackupKey: loan.financingCaseId,
      name: loan.name,
      initialPrincipal: loan.initialPrincipal,
      termMonths: loan.termMonths,
      setupFee: loan.setupFee,
      monthlyFee: loan.monthlyFee,
      amortizationType: loan.amortizationType,
      startMonth: loan.startMonth,
      payerType: loan.payerType,
      status: loan.status,
      ratePeriods: loan.ratePeriods.map((rate) => ({
        startMonth: rate.startMonth,
        annualInterestBps: rate.annualInterestBps,
      })),
      installments: loan.installments.map((row) => ({
        sequence: row.sequence,
        monthKey: row.monthKey,
        openingPrincipal: row.openingPrincipal,
        principalAmount: row.principalAmount,
        interestAmount: row.interestAmount,
        feeAmount: row.feeAmount,
        totalAmount: row.totalAmount,
        ...exportLoanPayment(row.expenseId),
      })),
      extraPayments: loan.extraPayments.map((payment) => ({
        monthKey: payment.monthKey,
        amount: payment.amount,
        ...exportLoanPayment(payment.expenseId),
      })),
    })),
    playground: budgetScenarios.map((scenario) => ({
      name: scenario.name,
      referenceMonthKey: scenario.referenceMonthKey,
      sourceMonthKey: scenario.sourceMonthKey,
      note: scenario.note,
      snapshots: scenario.personSnapshots.map((snapshot) => ({
        slot: snapshotSlot(snapshot.userId),
        incomeAmount: snapshot.incomeAmount,
        carryOverAmount: snapshot.carryOverAmount,
      })),
      expenses: scenario.expenses.map((expense) => ({
        sourceExpenseBackupKey: expense.sourceExpenseId,
        name: expense.name,
        amount: expense.amount,
        category: expense.category,
        expenseType: expense.expenseType,
        sourceOrigin: expense.sourceOrigin,
        planningType: expense.planningType,
        payerType: expense.payerType,
        firstPersonSharePercent: expense.firstPersonSharePercent,
        dueDate: expense.dueDate?.toISOString() ?? null,
        isSystemGenerated: expense.isSystemGenerated,
      })),
    })),
    months: months.map((month) => ({
      monthKey: month.monthKey,
      note: month.note,
      isLocked: month.isLocked,
      createdAt: month.createdAt.toISOString(),
      updatedAt: month.updatedAt.toISOString(),
      annualSavingOverrideBackupKeys: month.annualSavingOverrides.map(
        (override) => override.annualBudgetItemId,
      ),
      annualSavingOverrides: month.annualSavingOverrides.map((override) => ({
        annualBudgetItemBackupKey: override.annualBudgetItemId,
        amount: override.amount,
      })),
      snapshots: month.personSnapshots.map((snapshot) => ({
        slot: snapshotSlot(snapshot.userId),
        incomeAmount: snapshot.incomeAmount,
        carryOverAmount: snapshot.carryOverAmount,
        createdAt: snapshot.createdAt.toISOString(),
        updatedAt: snapshot.updatedAt.toISOString(),
      })),
      expenses: month.expenses
        .filter((expense) => !loanExpenseIds.has(expense.id))
        .map((expense) => ({
          ...exportExpenseDetails(expense),
          ...exportPaidState(expense),
          recurringSourceExpenseId: expense.recurringSourceExpenseId,
          annualBudgetItemBackupKey: expense.annualBudgetItemId,
          amount: expense.amount,
          expenseType: expense.expenseType,
          origin: expense.origin,
          planningType: expense.planningType,
        })),
    })),
  };
}

function assertDistinct(values: (string | undefined)[]) {
  const keys = values.filter((value) => value !== undefined);
  if (new Set(keys).size !== keys.length) {
    throw new AccessError("Backupen innehåller dubbletter. Kontrollera filen och försök igen.");
  }
}

function validateReferences(backup: Backup, members: Map<string, string>) {
  assertDistinct(backup.members.map((member) => member.slot));
  const memberSlots = new Set(backup.members.map((member) => member.slot));
  if (!memberSlots.has("FIRST_PERSON")) {
    throw new AccessError("Backupen saknar hushållets första person.");
  }
  assertDistinct(backup.months.map((month) => month.monthKey));
  assertDistinct(backup.annualBudget?.map((item) => item.backupKey) ?? []);
  assertDistinct(backup.financingCases?.map((item) => item.backupKey) ?? []);
  assertDistinct(backup.loans?.map((loan) => loan.backupKey) ?? []);
  assertDistinct([
    ...backup.months.flatMap((month) => month.expenses.map((expense) => expense.backupKey)),
    ...(backup.loans ?? []).flatMap((loan) => [
      ...loan.installments.map((row) => row.expense?.backupKey),
      ...loan.extraPayments.map((row) => row.expense?.backupKey),
    ]),
  ]);

  for (const { snapshots } of [...backup.months, ...(backup.playground ?? [])]) {
    assertDistinct(snapshots.map((row) => row.slot));
    if (snapshots.some((row) => !memberSlots.has(row.slot) || !members.has(row.slot))) {
      throw new AccessError("En inkomst i backupen hör inte till någon av de angivna personerna.");
    }
  }

  const expenses = new Map<string, BackupExpense>();
  for (const month of backup.months) {
    assertDistinct(monthlyOverrides(month).map((row) => row.annualBudgetItemBackupKey));
    for (const row of month.expenses) {
      if (row.backupKey) expenses.set(row.backupKey, row);
    }
  }
  for (const goal of backup.annualBudget ?? []) {
    const linked = goal.linkedEntries ?? [];
    assertDistinct(linked.map((entry) => entry.sourceExpenseBackupKey));
    for (const entry of linked) {
      const source = expenses.get(entry.sourceExpenseBackupKey);
      if (!goal.backupKey || source?.annualBudgetItemBackupKey !== goal.backupKey) {
        throw new AccessError("En länkad post i backupen saknas eller tillhör ett annat sparmål.");
      }
    }
  }
  const cases = new Map((backup.financingCases ?? []).map((item) => [item.backupKey, item]));
  for (const item of cases.values()) {
    if (item.downPayment >= item.purchasePrice) {
      throw new AccessError("En kontantinsats i backupen är för hög för kontantpriset.");
    }
    if (item.cashExpenseBackupKey && (item.decision !== "CASH" || !expenses.has(item.cashExpenseBackupKey))) {
      throw new AccessError("En direktbetalning i backupen saknar rätt lånejämförelse.");
    }
  }
  for (const loan of backup.loans ?? []) {
    if (loan.financingCaseBackupKey && cases.get(loan.financingCaseBackupKey)?.decision !== "LOAN") {
      throw new AccessError("Ett lån i backupen saknar rätt lånejämförelse.");
    }
  }
}

async function guardOmittedMonths(tx: Prisma.TransactionClient, householdId: string, backup: Backup, now: Date) {
  // Replacing a household-wide plan can cascade into months absent from an
  // older backup. Savings sync starts at the current Stockholm month. Keep
  // earlier installments too, since the incoming loan may no longer cover them.
  const automatic: Expense["origin"][] = [];
  const protectedRows: Prisma.ExpenseWhereInput[] = [];
  if (backup.loans) {
    automatic.push("LOAN_PAYMENT");
    protectedRows.push({ origin: "LOAN_EXTRA_PAYMENT" });
  }
  if (backup.annualBudget) {
    automatic.push("ANNUAL_SAVING");
    protectedRows.push({ annualBudgetItemId: { not: null }, origin: { not: "ANNUAL_SAVING" } });
  }
  if (backup.financingCases) {
    protectedRows.push({ financingCashCase: { isNot: null } });
  }
  if (automatic.length) {
    protectedRows.push({
      origin: { in: automatic },
      OR: [
        { budgetMonth: { monthKey: { lt: annualBudgetCurrentMonthKey(now) } } },
        { budgetMonth: { isLocked: true } },
        { isPaid: true },
        { firstPersonPaidAt: { not: null } },
        { secondPersonPaidAt: { not: null } },
      ],
    });
  }
  if (!protectedRows.length) return;

  const conflict = await tx.budgetMonth.findFirst({
    where: {
      householdId,
      monthKey: { notIn: backup.months.map((month) => month.monthKey) },
      OR: [
        { expenses: { some: { OR: protectedRows } } },
        ...(backup.annualBudget ? [{ annualSavingOverrides: { some: {} } }] : []),
      ],
    },
    select: { monthKey: true },
    orderBy: { monthKey: "asc" },
  });
  if (conflict) {
    throw new AccessError(
      `Importen skulle ändra sparande eller betalningar i ${conflict.monthKey}. Välj en backup som innehåller den månaden. Inget har ändrats.`,
    );
  }
}

function restoredId(ids: Map<string, string>, backupKey: string) {
  const id = ids.get(backupKey);
  if (!id) {
    throw new AccessError("Backupen saknar en länkad post. Kontrollera att filen är komplett.");
  }
  return id;
}

function restorePaidState(row: BackupExpense | BackupPayment) {
  return {
    isPaid: row.isPaid,
    paidAt: row.paidAt ? new Date(row.paidAt) : null,
    firstPersonPaidAt: row.firstPersonPaidAt ? new Date(row.firstPersonPaidAt) : null,
    secondPersonPaidAt: row.secondPersonPaidAt ? new Date(row.secondPersonPaidAt) : null,
  };
}

function restoreExpenseDetails(row: NonNullable<BackupPayment["expense"]>) {
  return {
    name: row.name,
    category: row.category,
    payerType: row.payerType,
    firstPersonSharePercent: row.firstPersonSharePercent ?? null,
    swishId: row.swishId ?? null,
    firstPersonSwishId: row.firstPersonSwishId ?? null,
    secondPersonSwishId: row.secondPersonSwishId ?? null,
    dueDate: row.dueDate ? new Date(row.dueDate) : null,
    note: row.note,
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
  };
}

function monthlyOverrides(month: BackupMonth) {
  if (month.annualSavingOverrides) return month.annualSavingOverrides;
  // Early v1 backups only stored the affected goal IDs. An existing automatic
  // expense records the adjusted amount, while an absent one means "skip".
  const amounts = new Map(
    month.expenses
      .filter((expense) => expense.origin === "ANNUAL_SAVING")
      .map((expense) => [expense.annualBudgetItemBackupKey, expense.amount]),
  );
  return (month.annualSavingOverrideBackupKeys ?? []).map((key) => ({
    annualBudgetItemBackupKey: key,
    amount: amounts.get(key) ?? 0,
  }));
}

async function restoreLoans(
  tx: Prisma.TransactionClient,
  householdId: string,
  userId: string,
  loans: BackupLoan[],
  caseIds: Map<string, string>,
  expenseIds: Map<string, string>,
  monthIds: Map<string, string>,
) {
  if (!loans.length) return;

  async function restorePayment(loan: BackupLoan, row: BackupPayment) {
    const installment = "sequence" in row;
    const paid = row.isPaid || row.firstPersonPaidAt || row.secondPersonPaidAt;
    // Null means there was no linked expense. Legacy v1 omitted the field
    // altogether; leave unrecorded installments to the normal open-month sync.
    if (!row.expense && !paid && (row.expense === null || installment)) return null;
    const budgetMonthId = monthIds.get(row.monthKey);
    if (!budgetMonthId) {
      if (!row.expense && !paid) return null;
      throw new AccessError("Det saknas en budgetmånad för en lånebetalning i backupen.");
    }

    const expense = await tx.expense.create({
      data: {
        budgetMonthId,
        name: `${installment ? "Lån" : "Extra amortering"}: ${loan.name}`,
        amount: installment ? row.totalAmount : row.amount,
        category: "Lån",
        expenseType: "ONE_TIME",
        origin: installment ? "LOAN_PAYMENT" : "LOAN_EXTRA_PAYMENT",
        planningType: "PLANNED",
        payerType: loan.payerType,
        ...(row.expense ? restoreExpenseDetails(row.expense) : {}),
        ...restorePaidState(row),
        updatedByUserId: userId,
      },
      select: { id: true },
    });
    if (row.expense?.backupKey) expenseIds.set(row.expense.backupKey, expense.id);
    return expense.id;
  }

  for (const loan of loans) {
    const installments: Prisma.LoanInstallmentCreateManyLoanInput[] = [];
    const extraPayments: Prisma.LoanExtraPaymentCreateManyLoanInput[] = [];
    for (const row of loan.installments) {
      installments.push({
        sequence: row.sequence,
        monthKey: row.monthKey,
        openingPrincipal: row.openingPrincipal,
        principalAmount: row.principalAmount,
        interestAmount: row.interestAmount,
        feeAmount: row.feeAmount,
        totalAmount: row.totalAmount,
        expenseId: await restorePayment(loan, row),
      });
    }
    for (const row of loan.extraPayments) {
      extraPayments.push({
        monthKey: row.monthKey,
        amount: row.amount,
        expenseId: await restorePayment(loan, row),
        updatedByUserId: userId,
      });
    }
    await tx.loan.create({
      data: {
        householdId,
        financingCaseId: loan.financingCaseBackupKey
          ? restoredId(caseIds, loan.financingCaseBackupKey)
          : null,
        name: loan.name,
        initialPrincipal: loan.initialPrincipal,
        termMonths: loan.termMonths,
        setupFee: loan.setupFee,
        monthlyFee: loan.monthlyFee,
        amortizationType: loan.amortizationType,
        startMonth: loan.startMonth,
        payerType: loan.payerType,
        status: loan.status,
        updatedByUserId: userId,
        ratePeriods: {
          create: loan.ratePeriods.map((rate) => ({
            startMonth: rate.startMonth,
            annualInterestBps: rate.annualInterestBps,
            updatedByUserId: userId,
          })),
        },
        installments: installments.length ? { createMany: { data: installments } } : undefined,
        extraPayments: extraPayments.length ? { createMany: { data: extraPayments } } : undefined,
      },
    });
  }
}

async function findOmittedRecurringCopies(tx: Prisma.TransactionClient, householdId: string, backup: Backup) {
  if (!backup.months.length) return [];
  const monthKeys = new Set(backup.months.map((month) => month.monthKey));
  const sourceMonths = new Map<string, string>();
  for (const month of backup.months) {
    for (const row of month.expenses) {
      if (row.backupKey && row.expenseType === "RECURRING" && (row.origin ?? "STANDARD") === "STANDARD") {
        sourceMonths.set(row.backupKey, month.monthKey);
      }
    }
  }
  // recurringSourceExpenseId isn't a foreign key. Without a remap, the next
  // edit of a restored source inserts a second rent in the newer month.
  const current = await tx.expense.findMany({
    where: {
      budgetMonth: { householdId },
      origin: "STANDARD",
      OR: [{ expenseType: "RECURRING" }, { recurringSourceExpenseId: { not: null } }],
    },
    select: { id: true, recurringSourceExpenseId: true, updatedAt: true, budgetMonth: { select: { monthKey: true } } },
  });
  const currentMonths = new Map(current.map((row) => [row.id, row.budgetMonth.monthKey]));
  return current.flatMap((row) => {
    const source = row.recurringSourceExpenseId;
    if (!source || monthKeys.has(row.budgetMonth.monthKey)) return [];
    const sourceMonth = currentMonths.get(source);
    if (!sourceMonth || !monthKeys.has(sourceMonth)) return [];
    if (sourceMonths.get(source) !== sourceMonth) {
      // Replaying an older backup can change the original's ID a second
      // time. Never guess which of two similar household bills is the source.
      throw new AccessError(
        `En återkommande utgift i ${row.budgetMonth.monthKey} skulle förlora sin koppling. Välj en backup som innehåller båda månaderna.`,
      );
    }
    return [{ id: row.id, source, updatedAt: row.updatedAt }];
  });
}

async function restoreMonths(
  tx: Prisma.TransactionClient,
  backup: Backup,
  householdId: string,
  userId: string,
  memberIds: Map<string, string>,
  annualIds: Map<string, string>,
) {
  const monthIds = new Map<string, string>();
  const expenseIds = new Map<string, string>();
  const pendingCopies = await findOmittedRecurringCopies(tx, householdId, backup);
  const referencedKeys = new Set([
    ...pendingCopies.map((row) => row.source),
    ...backup.months.flatMap((month) => month.expenses.map((row) => row.recurringSourceExpenseId)),
    ...(backup.financingCases ?? []).map((item) => item.cashExpenseBackupKey),
    ...(backup.playground ?? []).flatMap((test) => test.expenses.map((row) => row.sourceExpenseBackupKey)),
    ...(backup.annualBudget ?? []).flatMap((item) =>
      (item.linkedEntries ?? []).map((entry) => entry.sourceExpenseBackupKey)),
  ]);
  const legacyGoals = new Set(
    (backup.annualBudget ?? []).filter((item) => !item.linkedEntries).map((item) => item.backupKey),
  );
  const standalone: Prisma.ExpenseCreateManyInput[] = [];
  const entries: Prisma.AnnualSavingEntryCreateManyInput[] = [];
  const overrides: Prisma.AnnualSavingOverrideCreateManyInput[] = [];
  const schedules = new Map<string, Prisma.AnnualSavingScheduleCreateManyInput>();

  // Older exports can omit whole features. Don't erase their generated
  // payments, especially in locked months where sync won't recreate them.
  const keepOrigins: Expense["origin"][] = [];
  if (!backup.loans) keepOrigins.push("LOAN_PAYMENT", "LOAN_EXTRA_PAYMENT");
  if (!backup.financingCases && !backup.loans) keepOrigins.push("FINANCING_CASH");
  if (!backup.annualBudget) keepOrigins.push("ANNUAL_SAVING");

  for (const month of backup.months) {
    const monthData = {
      note: month.note,
      isLocked: month.isLocked,
      createdAt: new Date(month.createdAt),
      updatedAt: new Date(month.updatedAt),
      updatedByUserId: userId,
    };
    const { id: budgetMonthId } = await tx.budgetMonth.upsert({
      where: { householdId_monthKey: { householdId, monthKey: month.monthKey } },
      create: { householdId, monthKey: month.monthKey, ...monthData },
      update: monthData,
      select: { id: true },
    });
    monthIds.set(month.monthKey, budgetMonthId);

    await tx.expense.deleteMany({
      where: {
        budgetMonthId,
        origin: keepOrigins.length ? { notIn: keepOrigins } : undefined,
        annualBudgetItemId: backup.annualBudget ? undefined : null,
        financingCashCase: backup.financingCases ? undefined : null,
      },
    });

    // A one-person backup can be restored into a two-person household. Keep
    // the other member's existing income, or provide their empty form on a new month.
    for (const [slot, targetUserId] of memberIds) {
      const snapshot = month.snapshots.find((row) => row.slot === slot);
      const values = snapshot ? {
        incomeAmount: snapshot.incomeAmount,
        carryOverAmount: snapshot.carryOverAmount,
        createdAt: new Date(snapshot.createdAt),
        updatedAt: new Date(snapshot.updatedAt),
        updatedByUserId: userId,
      } : {};
      await tx.monthlyPersonSnapshot.upsert({
        where: { budgetMonthId_userId: { budgetMonthId, userId: targetUserId } },
        create: { budgetMonthId, userId: targetUserId, ...values },
        update: values,
      });
    }

    for (const row of month.expenses) {
      const annualBudgetItemId = row.annualBudgetItemBackupKey
        ? restoredId(annualIds, row.annualBudgetItemBackupKey)
        : null;
      const source = row.recurringSourceExpenseId;
      // Original v1 files omitted expense backup keys. Keep their detached
      // source IDs, but never use a backup ID to look up a database record.
      const recurringSourceExpenseId = source
        ? expenseIds.get(source) ?? (row.backupKey ? null : source)
        : null;
      const data = {
        budgetMonthId,
        recurringSourceExpenseId,
        annualBudgetItemId,
        amount: row.amount,
        expenseType: row.expenseType,
        origin: row.origin ?? "STANDARD",
        planningType: row.planningType,
        ...restoreExpenseDetails(row),
        ...restorePaidState(row),
        updatedByUserId: userId,
      };

      // Most one-off expenses have no dependants and can be inserted in bulk.
      const pendingSource = source && !recurringSourceExpenseId;
      if (!pendingSource && !annualBudgetItemId && !(row.backupKey && referencedKeys.has(row.backupKey))) {
        standalone.push(data);
        continue;
      }

      const { id } = await tx.expense.create({ data, select: { id: true } });
      if (row.backupKey) expenseIds.set(row.backupKey, id);
      if (source && pendingSource) pendingCopies.push({ id, source, updatedAt: data.updatedAt });
      if (!annualBudgetItemId) continue;

      if (row.origin === "ANNUAL_SAVING") {
        schedules.set(`${budgetMonthId}:${annualBudgetItemId}`, {
          budgetMonthId, annualBudgetItemId, expenseId: id,
        });
      }
      if (legacyGoals.has(row.annualBudgetItemBackupKey ?? undefined)) {
        const amount = expenseAnnualContributionAmount({ ...data, hasActiveAnnualBudgetItem: true });
        if (amount > 0) {
          entries.push({
            annualBudgetItemId,
            sourceExpenseId: id,
            amount,
            entryType: "CONTRIBUTION",
            createdAt: data.paidAt ?? data.firstPersonPaidAt ?? data.secondPersonPaidAt ?? data.updatedAt,
            updatedByUserId: userId,
          });
        }
      }
    }

    for (const override of monthlyOverrides(month)) {
      overrides.push({
        budgetMonthId,
        annualBudgetItemId: restoredId(annualIds, override.annualBudgetItemBackupKey),
        amount: override.amount,
        createdByUserId: userId,
      });
    }
  }

  if (standalone.length) await tx.expense.createMany({ data: standalone });
  // A copy may precede its source when importing months in arbitrary order.
  for (const copy of pendingCopies) {
    const source = expenseIds.get(copy.source);
    if (source) {
      await tx.expense.update({
        where: { id: copy.id },
        data: { recurringSourceExpenseId: source, updatedAt: copy.updatedAt },
      });
    }
  }

  for (const goal of backup.annualBudget ?? []) {
    for (const entry of goal.linkedEntries ?? []) {
      entries.push({
        annualBudgetItemId: restoredId(annualIds, goal.backupKey ?? ""),
        sourceExpenseId: restoredId(expenseIds, entry.sourceExpenseBackupKey),
        amount: entry.amount,
        entryType: entry.entryType,
        createdAt: new Date(entry.createdAt),
        updatedByUserId: userId,
      });
    }
  }

  if (entries.length) await tx.annualSavingEntry.createMany({ data: entries });
  if (schedules.size) await tx.annualSavingSchedule.createMany({ data: [...schedules.values()] });
  if (overrides.length) await tx.annualSavingOverride.createMany({ data: overrides });
  return { monthIds, expenseIds };
}

export async function importHouseholdDataForUser(userId: string, expectedHouseholdId: string, rawJson: string) {
  const household = await getHouseholdForUser(userId);

  if (!household) {
    throw new AccessError("Du behöver ett hushåll innan du kan importera data.");
  }
  // Another tab may have switched accounts since the confirmation form opened.
  // Always choose the destination from the signed-in user's membership.
  if (household.id !== expectedHouseholdId) {
    throw new AccessError("Du är nu inloggad i ett annat hushåll. Inget har ändrats. Ladda om sidan och kontrollera hushållet.");
  }

  const parsedJson = JSON.parse(rawJson) as unknown;
  const imported = householdImportSchema.parse(parsedJson);
  const members = mapMembersToSlots(household);

  if (imported.members.length > members.length) {
    throw new AccessError("Nuvarande hushåll har för få medlemmar för att ta emot den här backupen.");
  }

  const slotToUserId = new Map(members.map((member) => [member.slot, member.userId]));

  validateReferences(imported, slotToUserId);

  await db.$transaction(async (tx) => {
    // Use the same calendar month for the guard and rebuild across midnight.
    const now = new Date();
    await guardOmittedMonths(tx, household.id, imported, now);

    await tx.household.update({
      where: {
        id: household.id,
      },
      data: {
        name: imported.householdName,
      },
    });

    if (imported.spendingPace) {
      if (imported.spendingPace.settings) {
        await tx.spendingPaceSettings.upsert({
          where: {
            householdId: household.id,
          },
          create: {
            householdId: household.id,
            monthlyLimit: imported.spendingPace.settings.monthlyLimit,
            weeklyLimit: imported.spendingPace.settings.weeklyLimit,
            updatedByUserId: userId,
          },
          update: {
            monthlyLimit: imported.spendingPace.settings.monthlyLimit,
            weeklyLimit: imported.spendingPace.settings.weeklyLimit,
            updatedByUserId: userId,
          },
        });
      } else {
        await tx.spendingPaceSettings.deleteMany({
          where: {
            householdId: household.id,
          },
        });
      }

      await tx.spendingPaceEntry.deleteMany({
        where: {
          householdId: household.id,
        },
      });

      if (imported.spendingPace.entries.length > 0) {
        await tx.spendingPaceEntry.createMany({
          data: imported.spendingPace.entries.map((entry) => ({
            householdId: household.id,
            cycleStartKey: entry.cycleStartKey,
            weekStartKey: entry.weekStartKey,
            amount: entry.amount,
            createdAt: entry.createdAt ? new Date(entry.createdAt) : undefined,
            updatedByUserId: userId,
          })),
        });
      }
    }

    const annualBudgetIdByBackupKey = new Map<string, string>();
    const financingCaseIdByBackupKey = new Map<string, string>();

    if (imported.loans) {
      await tx.expense.deleteMany({
        where: {
          budgetMonth: { householdId: household.id },
          origin: { in: ["LOAN_PAYMENT", "LOAN_EXTRA_PAYMENT"] },
        },
      });
      await tx.loan.deleteMany({ where: { householdId: household.id } });
    }

    if (imported.annualBudget) {
      await tx.annualBudgetItem.deleteMany({
        where: {
          householdId: household.id,
        },
      });

      for (const importedItem of imported.annualBudget) {
        const createdItem = await tx.annualBudgetItem.create({
          data: {
            householdId: household.id,
            name: importedItem.name,
            targetAmount: importedItem.targetAmount,
            savingStartMonth: importedItem.savingStartMonth ?? null,
            dueMonth: importedItem.dueMonth,
            category: importedItem.category,
            recurrence: importedItem.recurrence ?? "ONE_TIME",
            savingMode: importedItem.savingMode ?? "TARGET_BY_DATE",
            firstPersonSharePercent: importedItem.firstPersonSharePercent ?? 50,
            singleMonthOnly: importedItem.singleMonthOnly ?? false,
            isArchived: importedItem.isArchived,
            updatedByUserId: userId,
            entries: {
              create: importedItem.entries.map((entry) => ({
                amount: entry.amount,
                entryType: entry.entryType,
                createdAt: new Date(entry.createdAt),
                updatedByUserId: userId,
              })),
            },
            savingRates: {
              create: (importedItem.savingRates ?? []).map((rate) => ({
                startMonth: rate.startMonth,
                endMonth: rate.endMonth ?? null,
                monthlyAmount: rate.monthlyAmount,
                updatedByUserId: userId,
              })),
            },
          },
        });

        if (importedItem.backupKey) {
          annualBudgetIdByBackupKey.set(importedItem.backupKey, createdItem.id);
        }
      }
    }

    const { monthIds, expenseIds } = await restoreMonths(
      tx,
      imported,
      household.id,
      userId,
      slotToUserId,
      annualBudgetIdByBackupKey,
    );

    if (imported.financingCases) {
      await tx.financingCase.deleteMany({ where: { householdId: household.id } });
      for (const item of imported.financingCases) {
        const created = await tx.financingCase.create({
          data: {
            householdId: household.id,
            cashExpenseId: item.cashExpenseBackupKey
              ? restoredId(expenseIds, item.cashExpenseBackupKey)
              : null,
            name: item.name,
            purchasePrice: item.purchasePrice,
            downPayment: item.downPayment,
            annualInterestBps: item.annualInterestBps,
            termMonths: item.termMonths,
            setupFee: item.setupFee,
            monthlyFee: item.monthlyFee,
            amortizationType: item.amortizationType,
            startMonth: item.startMonth,
            payerType: item.payerType,
            decision: item.decision,
            isArchived: item.isArchived,
            updatedByUserId: userId,
          },
        });
        financingCaseIdByBackupKey.set(item.backupKey, created.id);
      }
    }

    await restoreLoans(
      tx,
      household.id,
      userId,
      imported.loans ?? [],
      financingCaseIdByBackupKey,
      expenseIds,
      monthIds,
    );

    if (imported.playground) {
      await tx.budgetScenario.deleteMany({ where: { householdId: household.id } });

      for (const scenario of imported.playground) {
        await tx.budgetScenario.create({
          data: {
            householdId: household.id,
            name: scenario.name,
            referenceMonthKey: scenario.referenceMonthKey,
            sourceMonthKey: scenario.sourceMonthKey,
            note: scenario.note,
            updatedByUserId: userId,
            personSnapshots: {
              create: members.map((member) => {
                const snapshot = scenario.snapshots.find((row) => row.slot === member.slot);
                return {
                  userId: member.userId,
                  incomeAmount: snapshot?.incomeAmount ?? 0,
                  carryOverAmount: snapshot?.carryOverAmount ?? 0,
                  updatedByUserId: userId,
                };
              }),
            },
            expenses: {
              create: scenario.expenses.map((expense) => ({
                sourceExpenseId: expense.sourceExpenseBackupKey
                  ? expenseIds.get(expense.sourceExpenseBackupKey) ?? null
                  : null,
                name: expense.name,
                amount: expense.amount,
                category: expense.category,
                expenseType: expense.expenseType,
                sourceOrigin: expense.sourceOrigin,
                planningType: expense.planningType,
                payerType: expense.payerType,
                firstPersonSharePercent: expense.firstPersonSharePercent ?? null,
                dueDate: expense.dueDate ? new Date(expense.dueDate) : null,
                isSystemGenerated: expense.isSystemGenerated,
                updatedByUserId: userId,
              })),
            },
          },
        });
      }
    }

    await syncLoanExpenses({ tx, householdId: household.id, actorUserId: userId });
    await syncAutomaticAnnualSavingExpenses({ tx, householdId: household.id, actorUserId: userId, now });
  }, {
    maxWait: 5_000,
    timeout: 30_000,
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
  });
}
