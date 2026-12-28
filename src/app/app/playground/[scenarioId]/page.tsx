import { ChevronLeft, Plus, RefreshCw } from "lucide-react";
import { notFound } from "next/navigation";

import { BudgetScenarioDeleteButton } from "@/components/budget-scenario-delete-button";
import { ScenarioExpenseActions, ScenarioExpenseForm, ScenarioIncomeForms, ScenarioManagement, ScenarioNotesForm } from "@/components/budget-scenario-forms";
import { FlashMessage } from "@/components/flash-message";
import { ModalLauncher } from "@/components/modal-launcher";
import { MonthTabs } from "@/components/month-tabs";
import { PendingLink } from "@/components/pending-link";
import { formatMonthLabel } from "@/lib/date";
import { formatCurrency } from "@/lib/money";
import { requireUser } from "@/lib/session";
import { BudgetError } from "@/server/services/access";
import { getBudgetScenarioForUser } from "@/server/services/budget-scenarios";

export const metadata = { title: "Testbudget" };

type Tab = "summary" | "income" | "expenses" | "notes";

export default async function BudgetScenarioPage({ params, searchParams }: {
  params: Promise<{ scenarioId: string }>;
  searchParams: Promise<{ tab?: string; notice?: string; error?: string }>;
}) {
  const user = await requireUser();
  const [{ scenarioId }, query] = await Promise.all([params, searchParams]);
  const data = await getBudgetScenarioForUser(user.id, scenarioId).catch((error: unknown) => {
    if (error instanceof BudgetError) notFound();
    throw error;
  });
  const activeTab: Tab = query.tab === "income" || query.tab === "expenses" || query.tab === "notes" ? query.tab : "summary";
  const basePath = `/app/playground/${scenarioId}`;
  const returnTo = `${basePath}?tab=${activeTab}`;
  const tabs = [
    { id: "summary", label: "Översikt" }, { id: "income", label: "Inkomst" },
    { id: "expenses", label: "Utgifter" }, { id: "notes", label: "Notering" },
  ].map((tab) => ({ ...tab, href: `${basePath}?tab=${tab.id}` }));
  const memberOptions = data.members.map((member) => ({ userId: member.userId, name: member.name, slot: member.slot }));
  const { scenario, summary } = data;
  const version = scenario.updatedAt.toISOString();
  const needsPayer = memberOptions.length < 2 && scenario.expenses.some((row) => row.payerType !== "FIRST_PERSON");

  function payerName(expense: (typeof scenario.expenses)[number]) {
    if (memberOptions.length < 2 && expense.payerType !== "FIRST_PERSON") return "Kontrollera betalare";
    if (expense.payerType !== "SHARED") {
      return memberOptions.find((member) => member.slot === expense.payerType)?.name;
    }
    const first = expense.firstPersonSharePercent ?? 50;
    return first === 50
      ? "Båda, 50/50"
      : `${memberOptions[0].name} ${first} % / ${memberOptions[1].name} ${100 - first} %`;
  }

  return (
    <div className="viewport-page">
      <FlashMessage notice={query.notice} error={query.error} />
      <section>
        <PendingLink href="/app/playground" className="inline-flex min-h-11 items-center gap-1 text-sm text-[var(--color-muted)] hover:text-white">
          <ChevronLeft className="h-4 w-4" aria-hidden /> Alla testbudgetar
        </PendingLink>
        <div className="mt-1 flex flex-col items-start justify-between gap-3 sm:flex-row sm:items-center">
          <div className="min-w-0 max-w-full">
            <h2 className="text-xl font-semibold tracking-tight">{scenario.name}</h2>
            <p className="mt-1 text-[13px] text-[var(--color-muted)]">
              <span className="mr-2 rounded-full bg-violet-300/10 px-2 py-0.5 text-xs font-medium text-[var(--color-lilac)]">Testbudget</span>
              {scenario.sourceMonthKey ? "Kopia av " : ""}{formatMonthLabel(scenario.referenceMonthKey)}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <ScenarioManagement key={version} scenarioId={scenarioId} version={version} name={scenario.name} referenceMonthKey={scenario.referenceMonthKey} returnTo={returnTo} />
            <BudgetScenarioDeleteButton key={`delete-${version}`} scenarioId={scenarioId} name={scenario.name} version={version} returnTo={returnTo} />
          </div>
        </div>
      </section>
      <MonthTabs activeTabId={activeTab} tabs={tabs} />
      {needsPayer ? (
        <p className="rounded-xl bg-[var(--color-warning-soft)] px-4 py-3 text-sm text-[var(--color-warning)]">
          Översikten räknar alla utgifter på dig eftersom du är ensam i hushållet. Kontrollera betalare under Utgifter innan du skapar en riktig månad.
        </p>
      ) : null}

      {activeTab === "summary" ? (
        <section className="grid gap-3 sm:gap-4">
          <div className="app-panel grid items-center gap-3 px-4 py-5 sm:grid-cols-2 sm:gap-8 sm:px-6">
            <div>
              <h3 className="eyebrow-label">Kvar efter utgifter</h3>
              <p className={`mt-1 text-[2rem] font-semibold tracking-[-0.05em] ${summary.remainingPlanned < 0 ? "text-[var(--color-danger)]" : ""}`}>
                {formatCurrency(summary.remainingPlanned)}
              </p>
            </div>
            <dl className="grid gap-1.5 border-t border-[var(--color-line)] pt-3 text-[13px] sm:border-t-0 sm:border-l sm:pl-6 sm:pt-0">
              {summary.perPerson.map((person) => (
                <div key={person.userId} className="flex flex-wrap justify-between gap-x-3">
                  <dt className="text-[var(--color-muted)]">{person.name}</dt>
                  <dd className="font-medium">{formatCurrency(person.remainingPlanned)}</dd>
                </div>
              ))}
            </dl>
          </div>
          <dl className="grid grid-cols-2 gap-2.5 sm:gap-4">
            {[
              { label: "Tillgängligt", amount: summary.totalAvailable },
              { label: "Utgifter", amount: summary.totalExpenses },
              { label: "Inkomst", amount: summary.totalIncome },
              { label: "Saldo in", amount: summary.totalCarryOver },
            ].map(({ label, amount }) => (
              <div key={label} className="stat-tile">
                <dt className="eyebrow-label">{label}</dt>
                <dd className="stat-value">{formatCurrency(amount)}</dd>
              </div>
            ))}
          </dl>
          {summary.categories.length ? (
            <div className="app-panel px-4 py-4">
              <h3 className="section-title">Utgifter per kategori</h3>
              <dl className="mt-3 grid gap-2">
                {summary.categories.map((item) => (
                  <div key={item.category} className="flex justify-between gap-3 text-sm">
                    <dt className="text-[var(--color-muted)]">{item.category}</dt>
                    <dd className="shrink-0 font-medium">{formatCurrency(item.amount)}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
        </section>
      ) : null}

      {activeTab === "income" ? (
        <ScenarioIncomeForms scenarioId={scenarioId} returnTo={returnTo} snapshots={scenario.personSnapshots} />
      ) : null}

      {activeTab === "expenses" ? (
        <>
          <section className="app-panel px-3 py-4 sm:px-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="section-title">Utgifter</h3>
              <ModalLauncher
                title="Ny testutgift"
                triggerClassName="action-button action-primary order-last"
                trigger={<><Plus className="h-5 w-5" aria-hidden /> Ny testutgift</>}
              >
                <ScenarioExpenseForm scenarioId={scenarioId} returnTo={returnTo} members={memberOptions} />
              </ModalLauncher>
              <p className="text-sm text-[var(--color-muted)]">
                {scenario.expenses.length} {scenario.expenses.length === 1 ? "post" : "poster"} · {formatCurrency(summary.totalExpenses)}
              </p>
            </div>
            {scenario.expenses.length ? (
              <div className="mt-3 divide-y divide-[var(--color-line)] border-t border-[var(--color-line)]">
                {scenario.expenses.map((expense) => (
                  <article key={expense.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-3 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                    <div className="col-span-2 min-w-0 sm:col-span-1">
                      <h4 className="text-sm font-semibold">{expense.name}</h4>
                      <p className="mt-1 text-xs leading-5 text-[var(--color-muted)]">
                        {expense.category} · {payerName(expense)} · {expense.expenseType === "RECURRING" ? "Återkommande" : "Engångs"}
                      </p>
                      {expense.isSystemGenerated ? (
                        <p className="mt-1 inline-flex items-center gap-1 text-xs text-[var(--color-lilac)]">
                          <RefreshCw className="h-3 w-3 shrink-0" aria-hidden />
                          Automatisk post
                        </p>
                      ) : null}
                    </div>
                    <p className="text-base font-semibold">{formatCurrency(expense.amount)}</p>
                    <ScenarioExpenseActions key={expense.updatedAt.toISOString()} scenarioId={scenarioId} returnTo={returnTo} members={memberOptions} expense={expense} />
                  </article>
                ))}
              </div>
            ) : (
              <p className="mt-3 border-t border-[var(--color-line)] px-3 py-7 text-center text-sm text-[var(--color-muted)]">
                Inga utgifter i scenariot. Tryck på plus för att lägga till en testutgift.
              </p>
            )}
          </section>
        </>
      ) : null}

      {activeTab === "notes" ? (
        <ScenarioNotesForm scenarioId={scenarioId} note={scenario.note} version={version} returnTo={returnTo} />
      ) : null}
    </div>
  );
}
