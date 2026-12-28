import assert from "node:assert/strict";
import { requireLocalTestDatabase } from "./test-database";

// Called with this test run's disposable household and an unused month.
export async function checkScenarioEdits({ owner, partner, outsider, monthKey }: {
  owner: string; partner: string; outsider: string; monthKey: string;
}) {
  requireLocalTestDatabase();
  const { db } = await import("../src/lib/db");
  const plans = await import("../src/server/services/budget-scenarios");
  const { deleteMonthForUser } = await import("../src/server/services/budget-months");

  const scenario = await plans.createBudgetScenarioForUser({
    actorUserId: owner, name: "Sommar", referenceMonthKey: monthKey,
  });
  const actor = { actorUserId: owner, scenarioId: scenario.id };
  const reviewed = async () => {
    const current = await db.budgetScenario.findUniqueOrThrow({ where: { id: scenario.id } });
    return { ...actor, expectedUpdatedAt: current.updatedAt.toISOString() };
  };

  const source = await db.scenarioPersonSnapshot.findUniqueOrThrow({
    where: { budgetScenarioId_userId: { budgetScenarioId: scenario.id, userId: owner } },
  });
  const income = {
    ...actor, targetUserId: owner, incomeAmount: 12_345, carryOverAmount: 789,
    expectedUpdatedAt: source.updatedAt.toISOString(),
  };
  await plans.updateScenarioSnapshotForUser(income);
  await assert.rejects(plans.updateScenarioSnapshotForUser({ ...income, incomeAmount: 0 }), /ändrats/);

  // Simulate older scenarios where the second member had no income row.
  await db.scenarioPersonSnapshot.delete({
    where: { budgetScenarioId_userId: { budgetScenarioId: scenario.id, userId: partner } },
  });
  const preview = await plans.getBudgetScenarioForUser(partner, scenario.id);
  const partnerAmounts = preview.scenario.personSnapshots.find((row) => row.userId === partner);
  assert.ok(partnerAmounts);
  assert.equal(partnerAmounts.updatedAt, null);
  assert.equal(partnerAmounts.incomeAmount, 0);

  const expense = {
    ...actor, name: "Tåg", amount: 21_001, category: "Resor",
    expenseType: "ONE_TIME" as const, payerType: "SHARED" as const,
  };
  const row = await plans.upsertScenarioExpenseForUser(expense);
  const stale = await reviewed();
  const edit = { ...expense, expenseId: row.id, expectedUpdatedAt: row.updatedAt.toISOString() };
  const race = await Promise.allSettled([owner, partner].map((actorUserId, index) =>
    plans.upsertScenarioExpenseForUser({ ...edit, actorUserId, amount: 22_000 + index }),
  ));
  const winners = race.filter((result) => result.status === "fulfilled");
  const rejected = race.find((result) => result.status === "rejected");
  assert.equal(winners.length, 1);
  assert.ok(rejected && rejected.reason instanceof Error);
  assert.match(rejected.reason.message, /ändrats/);
  const updated = winners[0].value;
  await assert.rejects(plans.deleteScenarioExpenseForUser(edit), /ändrats/);
  await assert.rejects(plans.deleteBudgetScenarioForUser(stale), /ändrats/);
  await assert.rejects(plans.promoteBudgetScenarioForUser({ ...stale, targetMonthKey: monthKey }), /ändrats/);

  const version = await reviewed();
  const promote = { ...version, targetMonthKey: monthKey };
  await assert.rejects(plans.promoteBudgetScenarioForUser({ ...promote, actorUserId: outsider }), /hittades inte/);
  const real = await plans.promoteBudgetScenarioForUser(promote);
  await assert.rejects(plans.promoteBudgetScenarioForUser(promote), /finns redan/);
  const balances = await db.monthlyPersonSnapshot.findMany({ where: { budgetMonthId: real.id } });
  assert.equal(balances.length, 2);
  assert.equal(balances.find((entry) => entry.userId === owner)?.incomeAmount, 12_345);
  assert.equal(balances.find((entry) => entry.userId === owner)?.carryOverAmount, 789);
  assert.equal(balances.find((entry) => entry.userId === partner)?.incomeAmount, 0);
  const copied = await db.expense.findMany({ where: { budgetMonthId: real.id, name: expense.name } });
  assert.equal(copied.length, 1);
  assert.equal(copied[0].amount, updated.amount);

  const missing = { ...income, targetUserId: partner, expectedUpdatedAt: null };
  await plans.updateScenarioSnapshotForUser(missing);
  await assert.rejects(plans.updateScenarioSnapshotForUser(missing), /ändrats/);
  await assert.rejects(plans.deleteBudgetScenarioForUser(version), /ändrats/);
  await plans.deleteScenarioExpenseForUser({ ...edit, expectedUpdatedAt: updated.updatedAt.toISOString() });
  await plans.deleteBudgetScenarioForUser(await reviewed());
  assert.equal(await db.expense.count({ where: { id: copied[0].id } }), 1);
  await deleteMonthForUser({ actorUserId: owner, monthId: real.id });
  console.log("OK  Shared Playground edits, stale removal, legacy balances and real-month promotion");
}
