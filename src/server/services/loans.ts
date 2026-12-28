import {
  ExpenseOrigin,
  ExpenseType,
  FinancingDecision,
  LoanAmortizationType,
  LoanStatus,
  PayerType,
  PlanningType,
  Prisma,
} from "@prisma/client";

import {
  buildLoanSchedule,
  calculateFinancingComparison,
  type LoanScheduleRow,
  nextLoanMonthKey,
} from "@/lib/loan-calculations";
import { db } from "@/lib/db";
import { BudgetError, assertMonthEditable } from "@/server/services/access";
import { getHouseholdForUser } from "@/server/services/households";
import { syncLoanExpenses } from "@/server/services/loan-payment-sync";

type LoanSetupInput = {
  name: string;
  principal: number;
  annualInterestBps: number;
  termMonths: number;
  setupFee: number;
  monthlyFee: number;
  amortizationType: LoanAmortizationType;
  startMonth: string;
  payerType: PayerType;
  initialCashAmount?: number;
};

const loanPlanDetails = {
  ratePeriods: {
    orderBy: { startMonth: "asc" },
    select: { startMonth: true, annualInterestBps: true },
  },
  installments: {
    orderBy: { sequence: "asc" },
    include: {
      expense: {
        select: {
          isPaid: true,
          firstPersonPaidAt: true,
          secondPersonPaidAt: true,
          budgetMonth: { select: { isLocked: true } },
        },
      },
    },
  },
  extraPayments: {
    select: {
      monthKey: true, amount: true,
      expense: { select: { isPaid: true, firstPersonPaidAt: true, secondPersonPaidAt: true } },
    },
  },
} satisfies Prisma.LoanInclude;

type LoanPlan = Prisma.LoanGetPayload<{ include: typeof loanPlanDetails }>;
type Installment = LoanPlan["installments"][number];

async function requireLoanAccess(tx: Prisma.TransactionClient, actorUserId: string, loanId: string) {
  const loan = await tx.loan.findFirst({
    where: {
      id: loanId,
      household: { members: { some: { userId: actorUserId } } },
    },
    include: loanPlanDetails,
  });

  if (!loan) throw new BudgetError("Lånet hittades inte.");
  return loan;
}

async function assertInstallmentsEditable(
  tx: Prisma.TransactionClient,
  loan: LoanPlan,
  rows: Installment[],
) {
  const protectedPayment = rows.some(({ expense }) => expense && (
    expense.isPaid || expense.firstPersonPaidAt || expense.secondPersonPaidAt ||
    expense.budgetMonth.isLocked
  ));
  if (protectedPayment) {
    throw new BudgetError("Betalda, delbetalda eller låsta månader hindrar omräkningen.");
  }
  // An installment can predate an open budget month. Sync also deliberately
  // leaves it unlinked if the household has already locked that month.
  const unlinked = rows.filter((row) => !row.expenseId).map((row) => row.monthKey);
  if (unlinked.length && await tx.budgetMonth.findFirst({
    where: { householdId: loan.householdId, isLocked: true, monthKey: { in: unlinked } },
    select: { id: true },
  })) {
    throw new BudgetError("En låst månad hindrar omräkningen.");
  }
}

function paidExtrasByMonth(loan: LoanPlan) {
  const amounts: Record<string, number> = {};
  for (const payment of loan.extraPayments) {
    if (payment.expense?.isPaid) {
      amounts[payment.monthKey] = (amounts[payment.monthKey] ?? 0) + payment.amount;
    }
  }
  return amounts;
}

function assertExtraPaymentsRetained(
  loan: LoanPlan,
  replaced: Installment[],
  replacement: { monthKey: string }[],
) {
  const removedMonths = new Set(replaced.map((row) => row.monthKey));
  for (const row of replacement) removedMonths.delete(row.monthKey);
  if (loan.extraPayments.some(({ monthKey, expense }) => removedMonths.has(monthKey) &&
    (expense?.isPaid || expense?.firstPersonPaidAt || expense?.secondPersonPaidAt))) {
    throw new BudgetError("En redan betald eller delbetald extra amortering skulle hamna utanför betalplanen.");
  }
}

async function insertInstallments(
  tx: Prisma.TransactionClient,
  loanId: string,
  schedule: LoanScheduleRow[],
  sequenceOffset = 0,
) {
  if (!schedule.length) return;
  await tx.loanInstallment.createMany({
    data: schedule.map((row) => ({
      loanId,
      sequence: sequenceOffset + row.sequence,
      monthKey: row.monthKey,
      openingPrincipal: row.openingPrincipal,
      principalAmount: row.principalAmount,
      interestAmount: row.interestAmount,
      feeAmount: row.feeAmount,
      totalAmount: row.totalAmount,
    })),
  });
}

function unpaidExpenseIn(householdId: string) {
  return {
    isPaid: false,
    firstPersonPaidAt: null,
    secondPersonPaidAt: null,
    budgetMonth: { householdId, isLocked: false },
  };
}

const changedPlanMessage = "Betalplanen har ändrats. Ladda om sidan och försök igen.";

async function removeUnpaidInstallments(
  tx: Prisma.TransactionClient,
  loan: LoanPlan,
  rows: Installment[],
) {
  if (!rows.length) return;
  await assertInstallmentsEditable(tx, loan, rows);

  // Repeat the payment checks at write time. A partner can pay a share
  // between loading the plan and replacing these rows.
  const expenseIds = rows.flatMap((row) => row.expenseId ? [row.expenseId] : []);
  if (expenseIds.length) {
    const deleted = await tx.expense.deleteMany({
      where: { id: { in: expenseIds }, ...unpaidExpenseIn(loan.householdId) },
    });
    if (deleted.count !== expenseIds.length) throw new BudgetError(changedPlanMessage);
  }
  // Expense deletion clears the link via ON DELETE SET NULL. A new link
  // or replacement installment means the displayed schedule was stale.
  const removed = await tx.loanInstallment.deleteMany({
    where: { loanId: loan.id, id: { in: rows.map((row) => row.id) }, expenseId: null },
  });
  if (removed.count !== rows.length) throw new BudgetError(changedPlanMessage);
}

function assertPayerAvailable(payerType: PayerType, memberCount: number) {
  if (payerType !== PayerType.FIRST_PERSON && memberCount < 2) {
    throw new BudgetError("Den andra personen har inte gått med i hushållet ännu.");
  }
}

async function createLoanWithSchedule(input: {
  tx: Prisma.TransactionClient;
  householdId: string;
  actorUserId: string;
  financingCaseId?: string | null;
  setup: LoanSetupInput;
}) {
  const loan = await input.tx.loan.create({
    data: {
      householdId: input.householdId,
      financingCaseId: input.financingCaseId ?? null,
      name: input.setup.name,
      initialPrincipal: input.setup.principal,
      termMonths: input.setup.termMonths,
      setupFee: input.setup.setupFee,
      monthlyFee: input.setup.monthlyFee,
      amortizationType: input.setup.amortizationType,
      startMonth: input.setup.startMonth,
      payerType: input.setup.payerType,
      updatedByUserId: input.actorUserId,
      ratePeriods: {
        create: {
          startMonth: input.setup.startMonth,
          annualInterestBps: input.setup.annualInterestBps,
          updatedByUserId: input.actorUserId,
        },
      },
    },
  });
  if ((input.setup.initialCashAmount ?? 0) > 0) {
    const startMonth = await input.tx.budgetMonth.findUnique({
      where: {
        householdId_monthKey: {
          householdId: input.householdId,
          monthKey: input.setup.startMonth,
        },
      },
    });
    if (!startMonth) {
      throw new BudgetError("Skapa lånets första budgetmånad innan lånet aktiveras.");
    }
    assertMonthEditable(startMonth.isLocked);
    await input.tx.expense.create({
      data: {
        budgetMonthId: startMonth.id,
        name: `Kontantinsats: ${input.setup.name}`,
        amount: input.setup.initialCashAmount!,
        category: "Finansiering",
        expenseType: ExpenseType.ONE_TIME,
        origin: ExpenseOrigin.FINANCING_CASH,
        planningType: PlanningType.PLANNED,
        payerType: input.setup.payerType,
        updatedByUserId: input.actorUserId,
      },
    });
  }
  const schedule = buildLoanSchedule({
    principal: input.setup.principal,
    termMonths: input.setup.termMonths,
    amortizationType: input.setup.amortizationType,
    monthlyFee: input.setup.monthlyFee,
    startMonth: input.setup.startMonth,
    rates: [{
      startMonth: input.setup.startMonth,
      annualInterestBps: input.setup.annualInterestBps,
    }],
  });
  await insertInstallments(input.tx, loan.id, schedule);
  await syncLoanExpenses({
    tx: input.tx,
    householdId: input.householdId,
    actorUserId: input.actorUserId,
  });
  return loan;
}

export async function createFinancingCaseForUser(input: {
  actorUserId: string;
  name: string;
  purchasePrice: number;
  downPayment: number;
  annualInterestBps: number;
  termMonths: number;
  setupFee: number;
  monthlyFee: number;
  amortizationType: LoanAmortizationType;
  startMonth: string;
  payerType: PayerType;
}) {
  const household = await getHouseholdForUser(input.actorUserId);
  if (!household) throw new BudgetError("Du behöver ett hushåll först.");
  assertPayerAvailable(input.payerType, household.members.length);

  return db.financingCase.create({
    data: {
      householdId: household.id,
      name: input.name,
      purchasePrice: input.purchasePrice,
      downPayment: input.downPayment,
      annualInterestBps: input.annualInterestBps,
      termMonths: input.termMonths,
      setupFee: input.setupFee,
      monthlyFee: input.monthlyFee,
      amortizationType: input.amortizationType,
      startMonth: input.startMonth,
      payerType: input.payerType,
      updatedByUserId: input.actorUserId,
    },
  });
}

export async function deleteFinancingCaseForUser(input: {
  actorUserId: string;
  caseId: string;
}) {
  const financingCase = await db.financingCase.findFirst({
    where: {
      id: input.caseId,
      household: { members: { some: { userId: input.actorUserId } } },
    },
  });
  if (!financingCase) throw new BudgetError("Jämförelsen hittades inte.");
  if (financingCase.decision !== FinancingDecision.UNDECIDED) {
    throw new BudgetError("En aktiverad jämförelse kan inte tas bort från historiken.");
  }
  const deleted = await db.financingCase.deleteMany({
    where: { id: financingCase.id, decision: FinancingDecision.UNDECIDED },
  });
  if (!deleted.count) {
    throw new BudgetError("En aktiverad jämförelse kan inte tas bort från historiken.");
  }
  return financingCase;
}

export async function activateFinancingCaseForUser(input: {
  actorUserId: string;
  caseId: string;
  decision: "LOAN" | "CASH";
  monthId?: string | null;
}) {
  return db.$transaction(async (tx) => {
    // Both household members can have the same comparison open. Only the
    // transaction that changes UNDECIDED may create an expense or loan.
    const [financingCase] = await tx.financingCase.updateManyAndReturn({
      where: {
        id: input.caseId,
        decision: FinancingDecision.UNDECIDED,
        isArchived: false,
        household: { members: { some: { userId: input.actorUserId } } },
      },
      data: { decision: input.decision, updatedByUserId: input.actorUserId },
    });
    if (!financingCase) {
      throw new BudgetError("Jämförelsen hittades inte eller har redan aktiverats.");
    }

    if (input.decision === "CASH") {
      const month = input.monthId
        ? await tx.budgetMonth.findFirst({
            where: { id: input.monthId, householdId: financingCase.householdId },
          })
        : null;
      if (!month) throw new BudgetError("Budgetmånaden hittades inte.");
      assertMonthEditable(month.isLocked);
      const expense = await tx.expense.create({
        data: {
          budgetMonthId: month.id,
          name: financingCase.name,
          amount: financingCase.purchasePrice,
          category: "Finansiering",
          expenseType: ExpenseType.ONE_TIME,
          origin: ExpenseOrigin.FINANCING_CASH,
          planningType: PlanningType.PLANNED,
          payerType: financingCase.payerType,
          updatedByUserId: input.actorUserId,
        },
      });
      return tx.financingCase.update({
        where: { id: financingCase.id },
        data: { cashExpenseId: expense.id },
      });
    }

    return createLoanWithSchedule({
      tx,
      householdId: financingCase.householdId,
      actorUserId: input.actorUserId,
      financingCaseId: financingCase.id,
      setup: {
        name: financingCase.name,
        principal: financingCase.purchasePrice - financingCase.downPayment,
        annualInterestBps: financingCase.annualInterestBps,
        termMonths: financingCase.termMonths,
        setupFee: financingCase.setupFee,
        monthlyFee: financingCase.monthlyFee,
        amortizationType: financingCase.amortizationType,
        startMonth: financingCase.startMonth,
        payerType: financingCase.payerType,
        initialCashAmount: financingCase.downPayment + financingCase.setupFee,
      },
    });
  });
}

export async function registerExistingLoanForUser(input: {
  actorUserId: string;
  setup: LoanSetupInput;
}) {
  const household = await getHouseholdForUser(input.actorUserId);
  if (!household) throw new BudgetError("Du behöver ett hushåll först.");
  assertPayerAvailable(input.setup.payerType, household.members.length);

  return db.$transaction((tx) =>
    createLoanWithSchedule({
      tx,
      householdId: household.id,
      actorUserId: input.actorUserId,
      setup: input.setup,
    }),
  );
}

export async function getLoanDashboardForUser(
  actorUserId: string,
  view: "compare" | "active" | "history",
) {
  const household = await getHouseholdForUser(actorUserId);
  if (!household) return null;
  await db.$transaction((tx) =>
    syncLoanExpenses({ tx, householdId: household.id, actorUserId }),
  );
  const [cases, loans, months, decisions, historicalLoans] = await Promise.all([
    view !== "compare" ? [] : db.financingCase.findMany({
      where: { householdId: household.id, isArchived: false, decision: "UNDECIDED" },
      select: {
        id: true, name: true, purchasePrice: true, downPayment: true,
        annualInterestBps: true, termMonths: true, setupFee: true, monthlyFee: true,
        amortizationType: true, startMonth: true, decision: true,
      },
      orderBy: { updatedAt: "desc" },
    }),
    view !== "active" ? [] : db.loan.findMany({
      where: { householdId: household.id, status: LoanStatus.ACTIVE },
      select: {
        id: true, name: true, initialPrincipal: true, startMonth: true, amortizationType: true,
        termMonths: true,
        ratePeriods: {
          orderBy: { startMonth: "asc" },
          select: { startMonth: true, annualInterestBps: true },
        },
        installments: {
          orderBy: { sequence: "asc" },
          select: {
            id: true,
            monthKey: true,
            principalAmount: true,
            interestAmount: true,
            feeAmount: true,
            totalAmount: true,
            expense: { select: { isPaid: true, firstPersonPaidAt: true, secondPersonPaidAt: true } },
          },
        },
        extraPayments: {
          select: { amount: true, expense: { select: { isPaid: true } } },
        },
      },
      orderBy: { updatedAt: "desc" },
    }),
    view === "history" ? [] : db.budgetMonth.findMany({
      where: { householdId: household.id },
      select: { id: true, monthKey: true, isLocked: true },
      orderBy: { monthKey: "asc" },
    }),
    view !== "history" ? [] : db.financingCase.findMany({
      where: { householdId: household.id, isArchived: false, decision: { not: "UNDECIDED" } },
      select: {
        id: true, name: true, decision: true, purchasePrice: true, startMonth: true,
        cashExpense: { select: { budgetMonth: { select: { monthKey: true } } } },
      },
      orderBy: { updatedAt: "desc" },
    }),
    view !== "history" ? [] : db.loan.findMany({
      where: { householdId: household.id, status: { not: LoanStatus.ACTIVE } },
      select: { id: true, name: true, status: true, initialPrincipal: true, startMonth: true },
      orderBy: { updatedAt: "desc" },
    }),
  ]);

  const locked = new Set(months.filter((month) => month.isLocked).map((month) => month.monthKey));
  return {
    household,
    decisions,
    historicalLoans,
    months: months.filter((month) => !month.isLocked).map(({ id, monthKey }) => ({ id, monthKey })),
    cases: cases.map((item) => {
      const comparison = calculateFinancingComparison(item);
      return {
        ...item,
        // A saved comparison needs the totals only, even for a 50-year loan.
        comparison: {
          principal: comparison.principal,
          initialCashPayment: comparison.initialCashPayment,
          firstMonthlyPayment: comparison.firstMonthlyPayment,
          averageMonthlyPayment: comparison.averageMonthlyPayment,
          lastMonthlyPayment: comparison.lastMonthlyPayment,
          totalInterest: comparison.totalInterest,
          totalFees: comparison.totalFees,
          totalLoanCost: comparison.totalLoanCost,
          extraCostComparedWithCash: comparison.extraCostComparedWithCash,
        },
      };
    }),
    loans: loans.map((loan) => {
      const installments = loan.installments.map(({ expense, ...row }) => ({
        ...row,
        isLocked: locked.has(row.monthKey),
        isPaid: Boolean(expense?.isPaid),
        isPartial: !expense?.isPaid && Boolean(expense?.firstPersonPaidAt || expense?.secondPersonPaidAt),
      }));
      const paidPrincipal = loan.installments.reduce(
        (sum, installment) =>
          sum + (installment.expense?.isPaid ? installment.principalAmount : 0),
        0,
      );
      const paidExtras = loan.extraPayments.reduce(
        (sum, payment) => sum + (payment.expense?.isPaid ? payment.amount : 0),
        0,
      );
      return {
        id: loan.id, name: loan.name, initialPrincipal: loan.initialPrincipal,
        amortizationType: loan.amortizationType, startMonth: loan.startMonth,
        termMonths: loan.termMonths, ratePeriods: loan.ratePeriods, installments,
        remainingPrincipal: Math.max(
          0,
          loan.initialPrincipal - paidPrincipal - paidExtras,
        ),
        nextInstallment: installments.find((row) => !row.isPaid) ?? null,
      };
    }),
  };
}

export async function changeLoanRateForUser(input: {
  actorUserId: string;
  loanId: string;
  startMonth: string;
  annualInterestBps: number;
}) {
  return db.$transaction(async (tx) => {
    const loan = await requireLoanAccess(tx, input.actorUserId, input.loanId);
    if (loan.status !== LoanStatus.ACTIVE) throw new BudgetError("Lånet är inte aktivt.");
    const target = loan.installments.find((row) => row.monthKey === input.startMonth);
    if (!target) throw new BudgetError("Startmånaden finns inte i den återstående planen.");
    const replaced = loan.installments.filter((row) => row.sequence >= target.sequence);
    const schedule = buildLoanSchedule({
      principal: target.openingPrincipal,
      termMonths: Math.max(1, loan.termMonths - target.sequence + 1),
      amortizationType: loan.amortizationType,
      monthlyFee: loan.monthlyFee,
      startMonth: input.startMonth,
      rates: [
        { startMonth: input.startMonth, annualInterestBps: input.annualInterestBps },
        ...loan.ratePeriods.filter((row) => row.startMonth > input.startMonth),
      ],
      extraPayments: paidExtrasByMonth(loan),
    });
    assertExtraPaymentsRetained(loan, replaced, schedule);
    await removeUnpaidInstallments(tx, loan, replaced);
    const period = { loanId: loan.id, startMonth: input.startMonth };
    const rate = { annualInterestBps: input.annualInterestBps, updatedByUserId: input.actorUserId };
    await tx.loanRatePeriod.upsert({
      where: { loanId_startMonth: period },
      create: { ...period, ...rate },
      update: rate,
    });
    await insertInstallments(tx, loan.id, schedule, target.sequence - 1);
    await tx.loan.update({
      where: { id: loan.id },
      data: { updatedByUserId: input.actorUserId },
    });
    await syncLoanExpenses({ tx, householdId: loan.householdId, actorUserId: input.actorUserId });
  });
}

export async function addLoanExtraPaymentForUser(input: {
  actorUserId: string;
  loanId: string;
  monthId: string;
  amount: number;
}) {
  return db.$transaction(async (tx) => {
    const month = await tx.budgetMonth.findFirst({
      where: {
        id: input.monthId,
        household: { members: { some: { userId: input.actorUserId } } },
      },
      select: { id: true, householdId: true, monthKey: true, isLocked: true },
    });
    if (!month) throw new BudgetError("Budgetmånaden hittades inte.");
    assertMonthEditable(month.isLocked);

    const loan = await tx.loan.findFirst({
      where: { id: input.loanId, householdId: month.householdId },
      select: {
        id: true, name: true, payerType: true, status: true,
        installments: { where: { monthKey: month.monthKey }, select: { id: true }, take: 1 },
      },
    });
    if (!loan) throw new BudgetError("Lånet hittades inte.");
    if (loan.status !== LoanStatus.ACTIVE) throw new BudgetError("Lånet är inte aktivt.");
    if (!loan.installments.length) {
      throw new BudgetError("Välj en budgetmånad som ingår i lånets betalplan.");
    }

    const expense = await tx.expense.create({
      data: {
        budgetMonthId: month.id,
        name: `Extra amortering: ${loan.name}`,
        amount: input.amount,
        category: "Lån",
        expenseType: ExpenseType.ONE_TIME,
        origin: ExpenseOrigin.LOAN_EXTRA_PAYMENT,
        planningType: PlanningType.PLANNED,
        payerType: loan.payerType,
        updatedByUserId: input.actorUserId,
      },
    });
    return tx.loanExtraPayment.create({
      data: {
        loanId: loan.id,
        monthKey: month.monthKey,
        amount: input.amount,
        expenseId: expense.id,
        updatedByUserId: input.actorUserId,
      },
    });
  });
}

export async function adjustLoanInstallmentForUser(input: {
  actorUserId: string;
  loanId: string;
  installmentId: string;
  monthId: string;
  totalAmount: number;
}) {
  return db.$transaction(async (tx) => {
    const loan = await requireLoanAccess(tx, input.actorUserId, input.loanId);
    if (loan.status !== LoanStatus.ACTIVE) throw new BudgetError("Lånet är inte aktivt.");
    const target = loan.installments.find((row) => row.id === input.installmentId);
    if (!target) throw new BudgetError("Betalningen hittades inte.");
    await assertInstallmentsEditable(tx, loan, [target]);
    const destinationMonth = await tx.budgetMonth.findFirst({
      where: { id: input.monthId, householdId: loan.householdId },
      select: { id: true, monthKey: true, isLocked: true },
    });
    if (!destinationMonth) throw new BudgetError("Budgetmånaden hittades inte.");
    assertMonthEditable(destinationMonth.isLocked);
    if (destinationMonth.monthKey < loan.startMonth) {
      throw new BudgetError("Betalningen kan inte flyttas före lånets startmånad.");
    }
    if (loan.installments.some((row) =>
      row.sequence < target.sequence && row.monthKey >= destinationMonth.monthKey
    )) {
      throw new BudgetError("Välj en månad efter föregående betalning.");
    }
    const minimumAmount = target.interestAmount + target.feeAmount + 1;
    if (input.totalAmount < minimumAmount) {
      throw new BudgetError("Beloppet måste täcka ränta, avgift och minst ett öre amortering.");
    }
    const principalAmount = Math.min(
      target.openingPrincipal,
      input.totalAmount - target.interestAmount - target.feeAmount,
    );
    const normalizedTotal = principalAmount + target.interestAmount + target.feeAmount;
    const future = loan.installments.filter((row) => row.sequence > target.sequence);
    const extraPayments = paidExtrasByMonth(loan);
    const schedule = buildLoanSchedule({
      principal: target.openingPrincipal - principalAmount - (extraPayments[destinationMonth.monthKey] ?? 0),
      termMonths: Math.max(1, loan.termMonths - target.sequence),
      amortizationType: loan.amortizationType,
      monthlyFee: loan.monthlyFee,
      startMonth: nextLoanMonthKey(destinationMonth.monthKey),
      rates: loan.ratePeriods,
      extraPayments,
    });
    assertExtraPaymentsRetained(loan, [target, ...future], [destinationMonth, ...schedule]);
    await removeUnpaidInstallments(tx, loan, future);
    let expenseId = target.expenseId;
    if (expenseId) {
      const moved = await tx.expense.updateMany({
        where: { id: expenseId, ...unpaidExpenseIn(loan.householdId) },
        data: {
          budgetMonthId: destinationMonth.id,
          amount: normalizedTotal,
          updatedByUserId: input.actorUserId,
        },
      });
      if (!moved.count) throw new BudgetError(changedPlanMessage);
    } else {
      const expense = await tx.expense.create({
        data: {
          budgetMonthId: destinationMonth.id,
          name: `Lån: ${loan.name}`,
          amount: normalizedTotal,
          category: "Lån",
          expenseType: ExpenseType.ONE_TIME,
          origin: ExpenseOrigin.LOAN_PAYMENT,
          planningType: PlanningType.PLANNED,
          payerType: loan.payerType,
          updatedByUserId: input.actorUserId,
        },
      });
      expenseId = expense.id;
    }
    const adjusted = await tx.loanInstallment.updateMany({
      where: { id: target.id, expenseId: target.expenseId, updatedAt: target.updatedAt },
      data: {
        monthKey: destinationMonth.monthKey,
        principalAmount,
        totalAmount: normalizedTotal,
        expenseId,
      },
    });
    if (!adjusted.count) throw new BudgetError(changedPlanMessage);

    await insertInstallments(tx, loan.id, schedule, target.sequence);
    await tx.loan.update({
      where: { id: loan.id },
      data: { updatedByUserId: input.actorUserId },
    });
    await syncLoanExpenses({ tx, householdId: loan.householdId, actorUserId: input.actorUserId });
  });
}

// The payment transaction syncs household expenses once, after all affected
// loans have been rebuilt (a Swish transfer can cover multiple loans).
export async function rebuildLoanAfterExtraPayment(input: {
  tx: Prisma.TransactionClient;
  actorUserId: string;
  loanId: string;
  monthKey: string;
}) {
  const loan = await input.tx.loan.findUnique({
    where: { id: input.loanId },
    include: loanPlanDetails,
  });
  if (!loan || loan.status === LoanStatus.CANCELLED) return;
  const current = loan.installments.find((row) => row.monthKey === input.monthKey);
  const extraPayments = paidExtrasByMonth(loan);
  if (!current) {
    // A previous extra payment may have shortened the plan since this
    // expense was added. Still permit undoing a payment in a removed month.
    if (extraPayments[input.monthKey]) {
      throw new BudgetError("Månaden ingår inte längre i lånets betalplan.");
    }
    return;
  }
  const future = loan.installments.filter((row) => row.sequence > current.sequence);
  const beforeExtras = current.openingPrincipal - current.principalAmount;
  const principal = Math.max(0, beforeExtras - (extraPayments[input.monthKey] ?? 0));
  const terms = {
    termMonths: Math.max(1, loan.termMonths - current.sequence),
    amortizationType: loan.amortizationType,
    monthlyFee: loan.monthlyFee,
    startMonth: nextLoanMonthKey(input.monthKey),
    rates: loan.ratePeriods,
  };
  // Reversing an extra payment can leave only a reduced final installment
  // as a reference. Reusing that amount would inflate the last bill. If
  // other extras remain, derive the regular payment before deducting them.
  const reducedFinal = future.length === 1 && principal > future[0].openingPrincipal;
  const regularPayment = (reducedFinal ? undefined : future[0]) ??
    (principal > 0 && principal < beforeExtras
      ? buildLoanSchedule({ ...terms, principal: beforeExtras })[0]
      : undefined);
  const schedule = buildLoanSchedule({
    ...terms,
    principal,
    extraPayments,
    annuityPaymentAmount:
      loan.amortizationType === LoanAmortizationType.ANNUITY && regularPayment
        ? regularPayment.totalAmount - regularPayment.feeAmount
        : undefined,
    straightPrincipalAmount:
      loan.amortizationType === LoanAmortizationType.STRAIGHT && regularPayment
        ? regularPayment.principalAmount
        : undefined,
  });
  assertExtraPaymentsRetained(loan, future, schedule);
  await removeUnpaidInstallments(input.tx, loan, future);
  await insertInstallments(input.tx, loan.id, schedule, current.sequence);
  const paidOff = principal === 0 && loan.installments
    .filter((row) => row.sequence <= current.sequence)
    .every((row) => row.expense?.isPaid);
  await input.tx.loan.update({
    where: { id: loan.id },
    data: {
      status: paidOff ? LoanStatus.PAID_OFF : LoanStatus.ACTIVE,
      updatedByUserId: input.actorUserId,
    },
  });
}

export async function syncLoanStatusFromInstallments(input: {
  tx: Prisma.TransactionClient;
  actorUserId: string;
  loanId: string;
}) {
  const loan = await input.tx.loan.findUnique({
    where: { id: input.loanId },
    select: {
      id: true,
      status: true,
      installments: {
        select: { expense: { select: { isPaid: true } } },
      },
    },
  });
  if (!loan || loan.status === LoanStatus.CANCELLED) return;
  const isPaidOff =
    loan.installments.length > 0 &&
    loan.installments.every((row) => row.expense?.isPaid);
  await input.tx.loan.update({
    where: { id: loan.id },
    data: {
      status: isPaidOff ? LoanStatus.PAID_OFF : LoanStatus.ACTIVE,
      updatedByUserId: input.actorUserId,
    },
  });
}
