import { Beaker, ChevronRight, Plus } from "lucide-react";

import { FlashMessage } from "@/components/flash-message";
import { FormStatusButton } from "@/components/form-status-button";
import { HouseholdSetupCard } from "@/components/household-setup-card";
import { ModalLauncher } from "@/components/modal-launcher";
import { PendingLink } from "@/components/pending-link";
import { formatMonthLabel, getCurrentMonthKey } from "@/lib/date";
import { formatCurrency } from "@/lib/money";
import { requireUser } from "@/lib/session";
import { createBudgetScenarioAction } from "@/server/actions/budget-scenario-actions";
import { getBudgetScenariosForUser } from "@/server/services/budget-scenarios";
import { getMonthsForUser } from "@/server/services/budget-months";

export const metadata = { title: "Playground" };

export default async function PlaygroundPage({ searchParams }: {
  searchParams: Promise<{ notice?: string; error?: string }>;
}) {
  const user = await requireUser();
  const [data, params, months] = await Promise.all([
    getBudgetScenariosForUser(user.id),
    searchParams,
    getMonthsForUser(user.id),
  ]);
  const message = <FlashMessage notice={params.notice} error={params.error} />;
  if (!data) return <div className="viewport-page">{message}<HouseholdSetupCard /></div>;

  return (
    <div className="viewport-page">
      {message}
      <section className="app-panel px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-xl font-semibold tracking-tight">Testbudgetar</h2>
          <ModalLauncher
            title="Ny testbudget"
            description="Börja tomt eller skapa en fristående kopia av en månad."
            trigger={<span className="action-button action-primary"><Plus className="h-4 w-4" /> Ny testbudget</span>}
          >
            <form action={createBudgetScenarioAction} className="grid gap-3">
              <label>
                <span className="mb-1.5 block text-sm font-medium">Namn</span>
                <input name="name" maxLength={120} placeholder="Till exempel Lägre matbudget" required />
              </label>
              <label>
                <span className="mb-1.5 block text-sm font-medium">Kopiera månad</span>
                <select name="sourceMonthId" defaultValue="">
                  <option value="">Börja tomt</option>
                  {months.map((month) => <option key={month.id} value={month.id}>{formatMonthLabel(month.monthKey)}</option>)}
                </select>
              </label>
              <label>
                <span className="mb-1.5 block text-sm font-medium">Referensmånad</span>
                <input type="month" name="referenceMonthKey" defaultValue={getCurrentMonthKey()} required />
              </label>
              <p className="text-[13px] text-[var(--color-muted)]">För en kopia används källmånaden automatiskt.</p>
              <FormStatusButton className="action-primary justify-center" pendingLabel="Skapar...">Skapa testbudget</FormStatusButton>
            </form>
          </ModalLauncher>
        </div>
        <p className="muted mt-2">Prova olika inkomster och utgifter utan att påverka riktiga månader.</p>

        {data.scenarios.length ? (
          <ul className="mt-4 divide-y divide-[var(--color-line)] border-y border-[var(--color-line)]">
            {data.scenarios.map((scenario) => (
              <li key={scenario.id}>
                <PendingLink
                  href={`/app/playground/${scenario.id}`}
                  className="my-1 flex items-center gap-2 rounded-xl py-3 hover:bg-white/5 sm:gap-3 sm:px-3"
                >
                  <span className="hidden h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/[0.05] text-[var(--color-lilac)] sm:flex">
                    <Beaker aria-hidden className="h-4 w-4" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-semibold">{scenario.name}</span>
                    <span className="mt-1 block text-[13px] text-[var(--color-muted)]">
                      {formatMonthLabel(scenario.referenceMonthKey)} · {formatCurrency(scenario.summary.totalExpenses)} i utgifter
                    </span>
                  </span>
                  <span className="max-w-[45%] text-right">
                    <span className={`block text-sm font-semibold ${scenario.summary.remainingPlanned < 0 ? "text-[var(--color-danger)]" : ""}`}>
                      {formatCurrency(scenario.summary.remainingPlanned)}
                    </span>
                    <span className="text-xs text-[var(--color-muted)]">kvar</span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-muted)]" aria-hidden />
                </PendingLink>
              </li>
            ))}
          </ul>
        ) : (
          <div className="ghost-panel mt-4 px-4 py-8 text-center">
            <Beaker aria-hidden className="mx-auto h-5 w-5 text-[var(--color-lilac)]" />
            <h3 className="mt-2 font-semibold">Inga testbudgetar ännu</h3>
            <p className="muted mt-2">Välj Ny testbudget för att börja med en tom budget eller en kopia.</p>
          </div>
        )}
      </section>
    </div>
  );
}
