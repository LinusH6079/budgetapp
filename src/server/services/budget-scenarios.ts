import { ExpenseOrigin, PlanningType, type PayerType, Prisma } from "@prisma/client";

import { buildMonthSummary } from "@/lib/budget-calculations";
import {
  editableScenarioExpenses,
  isSystemScenarioOrigin,
  moveScenarioDueDate,
} from "@/lib/budget-scenario";
import { db } from "@/lib/db";
import { snapshotAmounts } from "@/lib/types";
import { BudgetError } from "@/server/services/access";
import { syncAutomaticAnnualSavingExpenses } from "@/server/services/annual-saving-expenses";
import { getHouseholdForUser, mapMembersToSlots } from "@/server/services/households";
import { syncLoanExpenses } from "@/server/services/loan-payment-sync";
import { runSerializable } from "@/server/services/transactions";

const scenarioDetailsArgs = {
  include: {
    personSnapshots: {
      select: { ...snapshotAmounts, updatedAt: true },
      orderBy: { createdAt: "asc" },
    },
    expenses: {
      orderBy: [{ amount: "desc" }, { name: "asc" }],
    },
  },
} satisfies Prisma.BudgetScenarioDefaultArgs;

export type BudgetScenarioWithDetails = Prisma.BudgetScenarioGetPayload<
  typeof scenarioDetailsArgs
>;

function copyName(original: string) {
  const suffix = " – kopia";
  // The form's 120-character limit uses UTF-16. Avoid slicing through an emoji.
  const name = original.slice(0, 120 - suffix.length).replace(/[\uD800-\uDBFF]$/, "");
  return name.trimEnd() + suffix;
}

function assertPayerAvailable(payer: PayerType, memberCount: number) {
  if (payer !== "FIRST_PERSON" && memberCount < 2) {
    throw new BudgetError("Välj dig själv som betalare under Utgifter eller bjud in den andra personen först.");
  }
}

function buildScenarioSummary(
  scenario: BudgetScenarioWithDetails,
  members: ReturnType<typeof mapMembersToSlots>,
) {
  const summary = buildMonthSummary({
    monthKey: scenario.referenceMonthKey,
    snapshots: scenario.personSnapshots,
    expenses: scenario.expenses.map((expense) => ({
      ...expense,
      // Older solo scenarios could contain split expenses. Preview the full
      // cost for the only member without rewriting the saved allocation.
      payerType: members.length === 1 ? "FIRST_PERSON" : expense.payerType,
      isPaid: false,
      firstPersonPaidAt: null,
      secondPersonPaidAt: null,
    })),
    orderedMembers: members,
  });

  return {
    ...summary,
    remainingPlanned: summary.totalAvailable - summary.totalExpenses,
    perPerson: summary.perPerson.map((person) => ({
      ...person,
      remainingPlanned: person.income + person.carryOver - person.totalExpenses,
    })),
  };
}

type ScenarioActor = { actorUserId: string; scenarioId: string };
type ReviewedScenario = ScenarioActor & { expectedUpdatedAt: string };
const staleScenario = "Testbudgeten har ändrats eller tagits bort. Kontrollera de senaste uppgifterna.";
const staleExpense = "Testutgiften har ändrats eller tagits bort. Kontrollera den senaste versionen.";

async function readScenario(tx: Prisma.TransactionClient, householdId: string, scenarioId: string) {
  const scenario = await tx.budgetScenario.findFirst({
    where: { id: scenarioId, householdId },
    ...scenarioDetailsArgs,
  });
  if (!scenario) throw new BudgetError("Testbudgeten hittades inte.");
  return scenario;
}

// Read membership inside every transaction attempt. An invitation can add the
// second person while a test budget or a real month is being created.
async function writeHousehold(tx: Prisma.TransactionClient, userId: string) {
  const membership = await tx.householdMember.findUnique({
    where: { userId },
    select: { household: { select: { id: true, members: { select: { userId: true } } } } },
  });
  if (!membership) throw new BudgetError("Du behöver ett hushåll för att använda Playground.");
  return membership.household;
}

function copyMemberAmounts(
  members: Array<{ userId: string }>,
  snapshots: Array<{ userId: string; incomeAmount: number; carryOverAmount: number }>,
  updatedByUserId: string,
) {
  return members.map(({ userId }) => {
    const source = snapshots.find((snapshot) => snapshot.userId === userId);
    return {
      userId,
      incomeAmount: source?.incomeAmount ?? 0,
      carryOverAmount: source?.carryOverAmount ?? 0,
      updatedByUserId,
    };
  });
}

// A child edit and the parent version belong to one commit. A stale copy of
// the whole test budget must never silently become a real household month.
async function changeScenarioRow<T>(
  input: ScenarioActor,
  change: (tx: Prisma.TransactionClient, members: Array<{ userId: string }>) => Promise<T>,
) {
  return runSerializable(async (tx) => {
    const household = await writeHousehold(tx, input.actorUserId);
    const scenario = await tx.budgetScenario.findFirst({
      where: { id: input.scenarioId, householdId: household.id },
      select: { id: true },
    });
    if (!scenario) throw new BudgetError("Testbudgeten hittades inte.");
    const result = await change(tx, household.members);
    await tx.budgetScenario.update({
      where: { id: input.scenarioId },
      data: { updatedByUserId: input.actorUserId },
    });
    return result;
  });
}

export async function getBudgetScenariosForUser(userId: string) {
  const household = await getHouseholdForUser(userId);

  if (!household) {
    return null;
  }

  const [scenarios, expenseTotals] = await Promise.all([
    db.budgetScenario.findMany({
      where: { householdId: household.id },
      select: {
        id: true,
        name: true,
        referenceMonthKey: true,
        personSnapshots: { select: { incomeAmount: true, carryOverAmount: true } },
      },
      orderBy: [{ updatedAt: "desc" }, { id: "desc" }],
    }),
    db.scenarioExpense.groupBy({
      by: ["budgetScenarioId"],
      where: { budgetScenario: { householdId: household.id } },
      _sum: { amount: true },
    }),
  ]);
  const totals = new Map(expenseTotals.map((row) => [row.budgetScenarioId, row._sum.amount ?? 0]));

  return {
    household,
    scenarios: scenarios.map(({ personSnapshots, ...scenario }) => {
      const available = personSnapshots.reduce(
        (sum, person) => sum + person.incomeAmount + person.carryOverAmount,
        0,
      );
      const totalExpenses = totals.get(scenario.id) ?? 0;
      return {
        ...scenario,
        summary: { totalExpenses, remainingPlanned: available - totalExpenses },
      };
    }),
  };
}

export async function getBudgetScenarioForUser(userId: string, scenarioId: string) {
  const household = await getHouseholdForUser(userId);
  if (!household) throw new BudgetError("Du behöver ett hushåll för att använda Playground.");
  const scenario = await readScenario(db, household.id, scenarioId);
  const members = mapMembersToSlots(household);
  const personSnapshots = members.map(({ userId, name }) => {
    const row = scenario.personSnapshots.find((snapshot) => snapshot.userId === userId);
    return {
      userId, user: { name }, incomeAmount: row?.incomeAmount ?? 0,
      carryOverAmount: row?.carryOverAmount ?? 0, updatedAt: row?.updatedAt ?? null,
    };
  });

  return {
    household,
    scenario: { ...scenario, personSnapshots },
    members,
    summary: buildScenarioSummary(scenario, members),
  };
}

export async function createBudgetScenarioForUser(input: {
  actorUserId: string;
  name: string;
  referenceMonthKey: string;
  sourceMonthId?: string | null;
}) {
  return runSerializable(async (tx) => {
    const household = await writeHousehold(tx, input.actorUserId);
    const sourceMonth = input.sourceMonthId
      ? await tx.budgetMonth.findFirst({
          where: { id: input.sourceMonthId, householdId: household.id },
          select: {
            monthKey: true,
            note: true,
            personSnapshots: { select: snapshotAmounts },
            expenses: {
              select: {
                id: true, name: true, amount: true, category: true, expenseType: true,
                origin: true, planningType: true, payerType: true, firstPersonSharePercent: true,
                dueDate: true,
              },
            },
          },
        })
      : null;

    if (input.sourceMonthId && !sourceMonth) {
      throw new BudgetError("Källmånaden hittades inte i hushållet.");
    }

    const referenceMonthKey = sourceMonth?.monthKey ?? input.referenceMonthKey;

    return tx.budgetScenario.create({
      data: {
        householdId: household.id,
        name: input.name,
        referenceMonthKey,
        sourceMonthKey: sourceMonth?.monthKey ?? null,
        note: sourceMonth?.note ?? null,
        updatedByUserId: input.actorUserId,
        personSnapshots: {
          create: copyMemberAmounts(household.members, sourceMonth?.personSnapshots ?? [], input.actorUserId),
        },
        expenses: sourceMonth
          ? {
              create: sourceMonth.expenses.map((expense) => ({
                sourceExpenseId: expense.id,
                name: expense.name,
                amount: expense.amount,
                category: expense.category,
                expenseType: expense.expenseType,
                sourceOrigin: expense.origin,
                planningType: expense.planningType,
                payerType: expense.payerType,
                firstPersonSharePercent: expense.firstPersonSharePercent,
                dueDate: expense.dueDate,
                isSystemGenerated: isSystemScenarioOrigin(expense.origin),
                updatedByUserId: input.actorUserId,
              })),
            }
          : undefined,
      },
    });
  });
}

export async function duplicateBudgetScenarioForUser(input: ScenarioActor) {
  return runSerializable(async (tx) => {
    const household = await writeHousehold(tx, input.actorUserId);
    const scenario = await readScenario(tx, household.id, input.scenarioId);
    return tx.budgetScenario.create({
      data: {
        householdId: household.id,
        name: copyName(scenario.name),
        referenceMonthKey: scenario.referenceMonthKey,
        sourceMonthKey: scenario.sourceMonthKey,
        note: scenario.note,
        updatedByUserId: input.actorUserId,
        personSnapshots: {
          create: copyMemberAmounts(household.members, scenario.personSnapshots, input.actorUserId),
        },
        expenses: {
          create: scenario.expenses.map((expense) => ({
            sourceExpenseId: expense.sourceExpenseId,
            name: expense.name,
            amount: expense.amount,
            category: expense.category,
            expenseType: expense.expenseType,
            sourceOrigin: expense.sourceOrigin,
            planningType: expense.planningType,
            payerType: expense.payerType,
            firstPersonSharePercent: expense.firstPersonSharePercent,
            dueDate: expense.dueDate,
            isSystemGenerated: expense.isSystemGenerated,
            updatedByUserId: input.actorUserId,
          })),
        },
      },
    });
  });
}

function reviewedScenarioWhere(input: ReviewedScenario) {
  return {
    id: input.scenarioId,
    household: { members: { some: { userId: input.actorUserId } } },
    updatedAt: new Date(input.expectedUpdatedAt),
  };
}

export async function renameBudgetScenarioForUser(input: ReviewedScenario & { name: string }) {
  const [scenario] = await db.budgetScenario.updateManyAndReturn({
    where: reviewedScenarioWhere(input),
    data: { name: input.name, updatedByUserId: input.actorUserId },
  });
  if (!scenario) throw new BudgetError(staleScenario);
  return scenario;
}

export async function updateBudgetScenarioNoteForUser(input: ReviewedScenario & { note: string }) {
  const [scenario] = await db.budgetScenario.updateManyAndReturn({
    where: reviewedScenarioWhere(input),
    data: { note: input.note || null, updatedByUserId: input.actorUserId },
  });
  if (!scenario) throw new BudgetError(staleScenario);
  return scenario;
}

export async function updateScenarioSnapshotForUser(input: ScenarioActor & {
  targetUserId: string;
  incomeAmount: number;
  carryOverAmount: number;
  expectedUpdatedAt: string | null;
}) {
  return changeScenarioRow(input, async (tx, members) => {
    if (!members.some((member) => member.userId === input.targetUserId)) {
      throw new BudgetError("Personen tillhör inte hushållet.");
    }
    const identity = { budgetScenarioId: input.scenarioId, userId: input.targetUserId };
    const data = {
      incomeAmount: input.incomeAmount,
      carryOverAmount: input.carryOverAmount,
      updatedByUserId: input.actorUserId,
    };
    const [snapshot] = input.expectedUpdatedAt === null
      ? await tx.scenarioPersonSnapshot.createManyAndReturn({
          data: [{ ...identity, ...data }], skipDuplicates: true,
        })
      : await tx.scenarioPersonSnapshot.updateManyAndReturn({
          where: { ...identity, updatedAt: new Date(input.expectedUpdatedAt) },
          data,
        });
    if (!snapshot) throw new BudgetError("Beloppen har ändrats. Kontrollera de senaste uppgifterna.");
    return snapshot;
  });
}

export async function upsertScenarioExpenseForUser(input: ScenarioActor & {
  expenseId?: string | null;
  expectedUpdatedAt?: string;
  name: string;
  amount: number;
  category: string;
  expenseType: "RECURRING" | "ONE_TIME";
  payerType: "FIRST_PERSON" | "SECOND_PERSON" | "SHARED";
}) {
  return changeScenarioRow(input, async (tx, members) => {
    assertPayerAvailable(input.payerType, members.length);
    const data = {
      name: input.name,
      amount: input.amount,
      category: input.category,
      expenseType: input.expenseType,
      payerType: input.payerType,
      updatedByUserId: input.actorUserId,
    };
    if (!input.expenseId) {
      return tx.scenarioExpense.create({
        data: {
          ...data,
          budgetScenarioId: input.scenarioId,
          sourceOrigin: ExpenseOrigin.STANDARD,
          planningType: PlanningType.PLANNED,
        },
      });
    }

    const identity = { id: input.expenseId, budgetScenarioId: input.scenarioId };
    const existing = await tx.scenarioExpense.findFirst({
      where: identity,
      select: { payerType: true, updatedAt: true },
    });
    if (!existing || existing.updatedAt.toISOString() !== input.expectedUpdatedAt) {
      throw new BudgetError(staleExpense);
    }
    return tx.scenarioExpense.update({
      where: { ...identity, updatedAt: existing.updatedAt },
      data: {
        ...data,
        // Keep a copied split when editing the same payers. A new pair starts at 50/50.
        firstPersonSharePercent: existing.payerType === input.payerType ? undefined : null,
      },
    });
  });
}

export async function deleteScenarioExpenseForUser(input: ScenarioActor & {
  expenseId: string;
  expectedUpdatedAt: string;
}) {
  return changeScenarioRow(input, async (tx) => {
    const deleted = await tx.scenarioExpense.deleteMany({
      where: {
        id: input.expenseId,
        budgetScenarioId: input.scenarioId,
        updatedAt: new Date(input.expectedUpdatedAt),
      },
    });
    if (!deleted.count) throw new BudgetError(staleExpense);
    return deleted;
  });
}

export async function deleteBudgetScenarioForUser(input: ReviewedScenario) {
  const deleted = await db.budgetScenario.deleteMany({
    where: reviewedScenarioWhere(input),
  });
  if (!deleted.count) throw new BudgetError(staleScenario);
  return deleted;
}

export async function promoteBudgetScenarioForUser(input: ReviewedScenario & { targetMonthKey: string }) {
  return runSerializable(
    async (tx) => {
      const household = await writeHousehold(tx, input.actorUserId);
      const scenario = await readScenario(tx, household.id, input.scenarioId);
      if (scenario.updatedAt.toISOString() !== input.expectedUpdatedAt) throw new BudgetError(staleScenario);
      const expenses = editableScenarioExpenses(scenario.expenses);
      for (const expense of expenses) {
        assertPayerAvailable(expense.payerType, household.members.length);
      }

      const existing = await tx.budgetMonth.findUnique({
        where: {
          householdId_monthKey: {
            householdId: household.id,
            monthKey: input.targetMonthKey,
          },
        },
        select: { id: true },
      });
      if (existing) throw new BudgetError("Den riktiga månaden finns redan.");

      const month = await tx.budgetMonth.create({
        data: {
          householdId: household.id,
          monthKey: input.targetMonthKey,
          note: scenario.note,
          updatedByUserId: input.actorUserId,
          personSnapshots: {
            create: copyMemberAmounts(household.members, scenario.personSnapshots, input.actorUserId),
          },
          expenses: {
            create: expenses.map((expense) => ({
              name: expense.name,
              amount: expense.amount,
              category: expense.category,
              expenseType: expense.expenseType,
              origin: ExpenseOrigin.STANDARD,
              planningType: expense.planningType,
              payerType: expense.payerType,
              firstPersonSharePercent: expense.firstPersonSharePercent,
              dueDate: moveScenarioDueDate(expense.dueDate, input.targetMonthKey),
              updatedByUserId: input.actorUserId,
            })),
          },
        },
      });

      await syncAutomaticAnnualSavingExpenses({
        tx,
        householdId: household.id,
        actorUserId: input.actorUserId,
      });
      await syncLoanExpenses({
        tx,
        householdId: household.id,
        actorUserId: input.actorUserId,
      });

      return month;
    },
    {
      maxWait: 5_000,
      timeout: 20_000,
    },
  );
}
