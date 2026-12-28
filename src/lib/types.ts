import { Prisma } from "@prisma/client";

// The dashboard and the expense synchronizer must read the same plan.
export const annualPlanRelations = {
  entries: {
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    include: {
      sourceExpense: {
        select: { budgetMonth: { select: { monthKey: true } } },
      },
    },
  },
  savingRates: { orderBy: { startMonth: "asc" } },
  savingOverrides: {
    include: { budgetMonth: { select: { monthKey: true } } },
  },
} satisfies Prisma.AnnualBudgetItemInclude;

export type AnnualPlanItem = Prisma.AnnualBudgetItemGetPayload<{
  include: typeof annualPlanRelations;
}>;

export const householdMembersInclude = {
  members: {
    include: {
      user: { select: { name: true, email: true } },
    },
    orderBy: {
      joinedAt: "asc",
    },
  },
} satisfies Prisma.HouseholdInclude;

export const householdWithMembersArgs = {
  include: householdMembersInclude,
} satisfies Prisma.HouseholdDefaultArgs;

export type HouseholdWithMembers = Prisma.HouseholdGetPayload<typeof householdWithMembersArgs>;

export const snapshotAmounts = {
  userId: true,
  incomeAmount: true,
  carryOverAmount: true,
} satisfies Prisma.MonthlyPersonSnapshotSelect;

export const expenseAmounts = {
  id: true,
  amount: true,
  category: true,
  planningType: true,
  payerType: true,
  firstPersonSharePercent: true,
  isPaid: true,
  firstPersonPaidAt: true,
  secondPersonPaidAt: true,
  dueDate: true,
} satisfies Prisma.ExpenseSelect;

// Expense rows cross the server/client boundary. Select explicitly so a new
// relation or column can never expose account or audit data by accident.
export const budgetMonthDetailsArgs = {
  select: {
    id: true,
    monthKey: true,
    note: true,
    updatedAt: true,
    isLocked: true,
    personSnapshots: {
      select: {
        ...snapshotAmounts,
        updatedAt: true,
      },
      orderBy: {
        createdAt: "asc",
      },
    },
    expenses: {
      select: {
        ...expenseAmounts,
        name: true,
        expenseType: true,
        origin: true,
        paidAt: true,
        swishId: true,
        updatedAt: true,
        annualBudgetItem: {
          select: {
            id: true,
            name: true,
          },
        },
      },
      orderBy: [
        {
          dueDate: "asc",
        },
        {
          name: "asc",
        },
      ],
    },
  },
} satisfies Prisma.BudgetMonthDefaultArgs;
