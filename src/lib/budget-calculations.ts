import type { PayerType, PlanningType } from "@prisma/client";

export type BudgetExpenseLike = {
  id: string;
  amount: number;
  category: string;
  planningType: PlanningType;
  payerType: PayerType;
  firstPersonSharePercent?: number | null;
  isPaid: boolean;
  firstPersonPaidAt?: Date | null;
  secondPersonPaidAt?: Date | null;
  dueDate: Date | null;
};

export type BudgetPersonSnapshotLike = {
  userId: string;
  incomeAmount: number;
  carryOverAmount: number;
};

export type PersonSlot = "FIRST_PERSON" | "SECOND_PERSON";

export function expensePartAmount(
  amount: number,
  payerType?: PersonSlot,
  firstPersonSharePercent = 50,
) {
  if (!payerType) {
    return amount;
  }

  const normalizedFirstShare = Math.min(100, Math.max(0, firstPersonSharePercent));
  const firstPersonAmount = Math.floor((amount * normalizedFirstShare) / 100);
  return payerType === "FIRST_PERSON"
    ? firstPersonAmount
    : amount - firstPersonAmount;
}

export type OrderedMember = {
  userId: string;
  name: string;
  email?: string;
  slot: PersonSlot;
};

export type BudgetComputationInput = {
  monthKey: string;
  snapshots: BudgetPersonSnapshotLike[];
  expenses: BudgetExpenseLike[];
  orderedMembers: OrderedMember[];
  nextMonthSnapshots?: BudgetPersonSnapshotLike[];
  now?: Date;
};

export type PersonSummary = {
  userId: string;
  slot: PersonSlot;
  name: string;
  income: number;
  carryOver: number;
  plannedExpenses: number;
  totalExpenses: number;
  paidExpenses: number;
  remainingPlanned: number;
  remainingActual: number;
  unexplainedDifferenceFromPreviousMonth?: number | null;
};

function amountForPerson(expense: BudgetExpenseLike, slot: PersonSlot) {
  if (expense.payerType === "SHARED") {
    return expensePartAmount(
      expense.amount,
      slot,
      expense.firstPersonSharePercent ?? 50,
    );
  }

  if (expense.payerType === "FIRST_PERSON") {
    return slot === "FIRST_PERSON" ? expense.amount : 0;
  }

  return slot === "SECOND_PERSON" ? expense.amount : 0;
}

function isPaidForPerson(expense: BudgetExpenseLike, slot: PersonSlot) {
  if (expense.payerType === "SHARED") {
    // Older rows can have only one (or neither) of the per-share dates.
    if (expense.isPaid) return true;

    return slot === "FIRST_PERSON"
      ? expense.firstPersonPaidAt !== null && expense.firstPersonPaidAt !== undefined
      : expense.secondPersonPaidAt !== null && expense.secondPersonPaidAt !== undefined;
  }

  return expense.isPaid;
}

function paidAmount(expense: BudgetExpenseLike) {
  if (expense.payerType !== "SHARED") {
    return expense.isPaid ? expense.amount : 0;
  }

  return (["FIRST_PERSON", "SECOND_PERSON"] as const).reduce(
    (sum, slot) =>
      isPaidForPerson(expense, slot)
        ? sum + amountForPerson(expense, slot)
        : sum,
    0,
  );
}

export function totalIncome(input: BudgetComputationInput) {
  return input.snapshots.reduce((sum, row) => sum + row.incomeAmount, 0);
}

export function totalCarryOver(input: BudgetComputationInput) {
  return input.snapshots.reduce((sum, row) => sum + row.carryOverAmount, 0);
}

export function totalAvailable(input: BudgetComputationInput) {
  return totalIncome(input) + totalCarryOver(input);
}

export function plannedExpensesTotal(input: BudgetComputationInput) {
  return input.expenses.reduce((sum, expense) => {
    return expense.planningType === "PLANNED" ? sum + expense.amount : sum;
  }, 0);
}

export function unplannedExpensesTotal(input: BudgetComputationInput) {
  return input.expenses.reduce((sum, expense) => {
    return expense.planningType === "UNPLANNED" ? sum + expense.amount : sum;
  }, 0);
}

export function paidExpensesTotal(input: BudgetComputationInput) {
  return input.expenses.reduce((sum, expense) => sum + paidAmount(expense), 0);
}

export function unpaidExpensesTotal(input: BudgetComputationInput) {
  return input.expenses.reduce((sum, expense) => sum + expense.amount - paidAmount(expense), 0);
}

export function expensesTotal(input: BudgetComputationInput) {
  return input.expenses.reduce((sum, expense) => sum + expense.amount, 0);
}

export function remainingPlanned(input: BudgetComputationInput) {
  return totalAvailable(input) - plannedExpensesTotal(input);
}

export function remainingActual(input: BudgetComputationInput) {
  return totalAvailable(input) - paidExpensesTotal(input);
}

export function overdueExpensesCount(input: BudgetComputationInput) {
  const now = input.now ?? new Date();

  return input.expenses.filter((expense) => {
    return !expense.isPaid && expense.dueDate !== null && expense.dueDate < now;
  }).length;
}

export function unexplainedDifferenceFromPreviousMonth(input: BudgetComputationInput, actual?: number) {
  if (!input.nextMonthSnapshots || input.nextMonthSnapshots.length === 0) {
    return null;
  }

  const nextCarryOver = input.nextMonthSnapshots.reduce(
    (sum, row) => sum + row.carryOverAmount,
    0,
  );

  return (actual ?? remainingActual(input)) - nextCarryOver;
}

export function perPersonTotals(input: BudgetComputationInput): PersonSummary[] {
  return input.orderedMembers.map((member) => {
    const snapshot = input.snapshots.find((row) => row.userId === member.userId);
    const nextSnapshot = input.nextMonthSnapshots?.find((row) => row.userId === member.userId);
    const income = snapshot?.incomeAmount ?? 0;
    const carryOver = snapshot?.carryOverAmount ?? 0;
    const plannedExpenses = input.expenses.reduce((sum, expense) => {
      if (expense.planningType !== "PLANNED") {
        return sum;
      }

      return sum + amountForPerson(expense, member.slot);
    }, 0);
    const totalExpenses = input.expenses.reduce(
      (sum, expense) => sum + amountForPerson(expense, member.slot),
      0,
    );
    const paidExpenses = input.expenses.reduce((sum, expense) => {
      if (!isPaidForPerson(expense, member.slot)) {
        return sum;
      }

      return sum + amountForPerson(expense, member.slot);
    }, 0);
    const available = income + carryOver;
    const nextCarry = nextSnapshot?.carryOverAmount ?? null;

    return {
      userId: member.userId,
      slot: member.slot,
      name: member.name,
      income,
      carryOver,
      plannedExpenses,
      totalExpenses,
      paidExpenses,
      remainingPlanned: available - plannedExpenses,
      remainingActual: available - paidExpenses,
      unexplainedDifferenceFromPreviousMonth:
        nextCarry === null ? null : available - paidExpenses - nextCarry,
    };
  });
}

export function categoryTotals(input: BudgetComputationInput) {
  const amounts = new Map<string, number>();
  for (const { category, amount } of input.expenses) {
    amounts.set(category, (amounts.get(category) ?? 0) + amount);
  }
  return Array.from(amounts, ([category, amount]) => ({ category, amount }))
    .sort((a, b) => b.amount - a.amount);
}

export function buildMonthSummary(input: BudgetComputationInput) {
  const income = totalIncome(input);
  const carryOver = totalCarryOver(input);
  const available = income + carryOver;
  const planned = plannedExpensesTotal(input);
  const unplanned = unplannedExpensesTotal(input);
  const expenses = planned + unplanned;
  const paid = paidExpensesTotal(input);
  const actual = available - paid;
  return {
    totalIncome: income,
    totalCarryOver: carryOver,
    totalAvailable: available,
    totalPlannedExpenses: planned,
    totalUnplannedExpenses: unplanned,
    totalExpenses: expenses,
    totalPaidExpenses: paid,
    totalUnpaidExpenses: expenses - paid,
    remainingPlanned: available - planned,
    remainingActual: actual,
    overdueExpensesCount: overdueExpensesCount(input),
    unexplainedDifferenceFromPreviousMonth: unexplainedDifferenceFromPreviousMonth(input, actual),
    perPerson: perPersonTotals(input),
    categories: categoryTotals(input),
    unpaidCount: input.expenses.filter((expense) => !expense.isPaid).length,
  };
}
