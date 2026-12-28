import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { BudgetScenarioDeleteButton } from "@/components/budget-scenario-delete-button";
import { ScenarioExpenseActions, ScenarioExpenseForm, ScenarioIncomeForms } from "@/components/budget-scenario-forms";

vi.mock("@/server/actions/budget-scenario-actions", () => ({
  saveScenarioExpenseAction: vi.fn(),
  deleteScenarioExpenseAction: vi.fn(),
  deleteBudgetScenarioAction: vi.fn(),
  updateScenarioSnapshotAction: vi.fn(),
}));
vi.mock("@/components/modal-launcher", () => ({
  ModalLauncher: ({ title, children }: { title: string; children: ReactNode }) => <dialog open>{title}{children}</dialog>,
}));

const members = [
  { userId: "a", slot: "FIRST_PERSON" as const, name: "Alex" },
  { userId: "b", slot: "SECOND_PERSON" as const, name: "Kim" },
];
const form = { scenarioId: "scenario", returnTo: "/app/playground/scenario?tab=expenses" };
const expense = {
  id: "shared", name: "Bilservice", category: "Bil", amount: 10_001,
  updatedAt: new Date("2026-10-12T08:13:46.193Z"),
  expenseType: "ONE_TIME", payerType: "SHARED", firstPersonSharePercent: 70, isSystemGenerated: true,
} as const;

describe("betalare i formuläret för en testutgift", () => {
  it("erbjuder endast den som är med i hushållet när en betalare saknas", () => {
    const html = renderToStaticMarkup(<ScenarioExpenseForm {...form} members={members.slice(0, 1)} expense={expense} />);
    expect(html).toContain("FIRST_PERSON");
    expect(html).not.toContain("SECOND_PERSON");
    expect(html).not.toContain("SHARED");
  });

  it("visar den sparade fördelningen vid redigering av en kopierad rad", () => {
    const html = renderToStaticMarkup(<ScenarioExpenseForm {...form} members={members} expense={expense} />);
    expect(html).toContain("Båda, 70/30");
    expect(html).toContain(`name="expectedUpdatedAt" value="${expense.updatedAt.toISOString()}"`);
    expect(html).toContain("Alex 70 % och Kim 30 %");
    expect(html).not.toContain("50/50");
  });

  it("erbjuder lika fördelning för ett nytt par", () => {
    const html = renderToStaticMarkup(<ScenarioExpenseForm {...form} members={members} />);
    expect(html).toContain("Båda, 50/50");
    expect(html).not.toContain("expectedUpdatedAt");
  });
});

describe("granskade ändringar", () => {
  it("bekräftar borttagning av rätt testutgift med samma version som i redigeringen", () => {
    const html = renderToStaticMarkup(<ScenarioExpenseActions {...form} members={members} expense={expense} />);
    expect(html).toContain("Ta bort testutgiften?");
    expect(html).toContain('method="dialog"');
    expect(html).toContain("Avbryt");
    expect(html.match(/name="expectedUpdatedAt" value="2026-10-12T08:13:46.193Z"/g)).toHaveLength(2);
  });

  it("beskriver vad som finns kvar och skickar den öppna testbudgetens version", () => {
    const version = "2026-12-01T10:00:00.001Z";
    const html = renderToStaticMarkup(<BudgetScenarioDeleteButton {...form} name="Semester" version={version} />);
    expect(html).toContain("Dina riktiga månader finns kvar");
    expect(html).toContain('method="dialog"');
    expect(html).toContain(`name="expectedUpdatedAt" value="${version}"`);
  });

  it("skiljer på en sparad inkomst och en saknad rad i en äldre testbudget", () => {
    const html = renderToStaticMarkup(<ScenarioIncomeForms {...form} snapshots={[
      { userId: "a", incomeAmount: 0, carryOverAmount: 0, updatedAt: expense.updatedAt, user: { name: "Alex" } },
      { userId: "b", incomeAmount: 0, carryOverAmount: 0, updatedAt: null, user: { name: "Kim" } },
    ]} />);
    expect(html).toContain(`name="expectedUpdatedAt" value="${expense.updatedAt.toISOString()}"`);
    expect(html).toContain('name="expectedUpdatedAt" value=""');
  });
});
