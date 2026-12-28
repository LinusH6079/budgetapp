import { Landmark, Plus } from "lucide-react";

import { ExistingLoanForm, FinancingCaseForm } from "@/components/loan-forms";
import { FlashMessage } from "@/components/flash-message";
import { HouseholdSetupCard } from "@/components/household-setup-card";
import { LoanCard } from "@/components/loan-card";
import { ModalLauncher } from "@/components/modal-launcher";
import { PendingLink } from "@/components/pending-link";
import { SavedFinancingCaseSelector } from "@/components/saved-financing-case-selector";
import { formatMonthLabel, getCurrentMonthKey } from "@/lib/date";
import { formatCurrency } from "@/lib/money";
import { requireUser } from "@/lib/session";
import { getLoanDashboardForUser } from "@/server/services/loans";
import { mapMembersToSlots } from "@/server/services/households";

export const metadata = { title: "Lån & finansiering" };

type LoanPageProps = {
  searchParams: Promise<{
    tab?: string;
    caseId?: string;
    notice?: string;
    error?: string;
  }>;
};

function activeTab(tab?: string) {
  return tab === "active" || tab === "history" ? tab : "compare";
}

export default async function LoansPage({ searchParams }: LoanPageProps) {
  const user = await requireUser();
  const params = await searchParams;
  const tab = activeTab(params.tab);
  const dashboard = await getLoanDashboardForUser(user.id, tab);
  if (!dashboard) return <div className="viewport-page"><HouseholdSetupCard /></div>;

  const members = mapMembersToSlots(dashboard.household);
  const ownerOptions = [
    ...members.map((member) => ({ label: member.name, value: member.slot })),
    ...(members.length === 2 ? [{ label: "Gemensamt", value: "SHARED" as const }] : []),
  ];
  const { cases: undecidedCases, loans: activeLoans, decisions, historicalLoans } = dashboard;
  const selectedCase = undecidedCases.find((item) => item.id === params.caseId) ?? undecidedCases[0] ?? null;
  const currentMonth = getCurrentMonthKey();
  const history = [
    ...decisions.map((item) => ({
      id: item.id,
      name: item.name,
      label: item.decision === "CASH"
        ? item.cashExpense ? "Direktköp i budgeten" : "Direktköp utan länkad utgift"
        : "Lån aktiverat",
      amount: item.purchasePrice,
      amountLabel: "Köppris",
      startMonth: item.decision === "LOAN" ? item.startMonth : null,
      expenseMonth: item.cashExpense?.budgetMonth.monthKey,
    })),
    ...historicalLoans.map((loan) => ({
      id: loan.id,
      name: loan.name,
      label: loan.status === "PAID_OFF" ? "Återbetalt" : "Avslutat",
      amount: loan.initialPrincipal,
      amountLabel: "Ursprungligt lån",
      startMonth: loan.startMonth,
      expenseMonth: null,
    })),
  ];
  const tabs = [
    { id: "compare", label: "Jämför" },
    { id: "active", label: "Aktiva" },
    { id: "history", label: "Historik" },
  ];

  return (
    <div className="viewport-page">
      <FlashMessage notice={params.notice} error={params.error} />

      <section className="app-panel px-4 py-4 sm:px-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="eyebrow-label">Finansiering</p>
            <h2 className="mt-2 text-xl font-semibold tracking-[-0.04em]">
              {tab === "active" ? "Aktiva lån" : tab === "history" ? "Historik" : "Lån eller direktköp"}
            </h2>
          </div>
          {tab !== "history" && (
            <ModalLauncher
              key={tab}
              title={tab === "compare" ? "Ny jämförelse" : "Befintligt lån"}
              description={tab === "compare"
                ? "Jämför hela kontantkostnaden med en komplett låneplan."
                : "Starta från dagens restskuld och återstående löptid."}
              trigger={<span className="icon-action-button action-primary"><Plus className="h-4 w-4" /></span>}
              dialogClassName="sm:max-w-md"
            >
              {tab === "compare" ? (
                <FinancingCaseForm defaultStartMonth={currentMonth} ownerOptions={ownerOptions} />
              ) : (
                <ExistingLoanForm defaultStartMonth={currentMonth} ownerOptions={ownerOptions} />
              )}
            </ModalLauncher>
          )}
        </div>
        <nav className="month-tabs !grid-cols-3 mt-4" aria-label="Lån och finansiering">
          {tabs.map((item) => (
            <PendingLink
              key={item.id}
              href={`/app/loans?tab=${item.id}`}
              aria-current={tab === item.id ? "page" : undefined}
              className={`month-tab ${tab === item.id ? "month-tab-active" : ""}`}
            >
              {item.label}
            </PendingLink>
          ))}
        </nav>
      </section>

      {tab === "compare" && (selectedCase ? (
        <SavedFinancingCaseSelector
          cases={undecidedCases}
          initialCaseId={selectedCase.id}
          months={dashboard.months}
        />
      ) : (
        <section className="rounded-[20px] border border-dashed border-[var(--color-line)] px-5 py-8 text-center">
          <Landmark className="mx-auto h-5 w-5 text-[var(--color-muted)]" aria-hidden />
          <p className="mt-3 text-sm font-semibold">Ingen jämförelse ännu</p>
          <p className="mt-1 text-sm text-[var(--color-muted)]">Tryck på plus för att jämföra ett köp.</p>
        </section>
      ))}

      {tab === "active" && (activeLoans.length > 0 ? (
        <section className={activeLoans.length > 1 ? "grid items-start gap-4 xl:grid-cols-2" : "grid"}>
          {activeLoans.map((loan) => (
            <LoanCard key={loan.id} loan={loan} months={dashboard.months} currentMonth={currentMonth} />
          ))}
        </section>
      ) : (
        <section className="rounded-[20px] border border-dashed border-[var(--color-line)] px-5 py-8 text-center">
          <p className="text-sm font-semibold">Inga aktiva lån</p>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            Aktivera en jämförelse eller registrera ett befintligt lån.
          </p>
        </section>
      ))}

      {tab === "history" && (
        <section className="app-panel px-4 py-4 sm:px-5">
          <h3 className="eyebrow-label">Beslut och avslutade lån</h3>
          {history.length ? (
            <ul className="mt-3 grid grid-cols-1 gap-2">
              {history.map((item) => (
                <li
                  key={item.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-[14px] bg-[var(--color-elevated)] px-3.5 py-3"
                >
                  <div className="min-w-0 flex-[1_1_10rem]">
                    <p className="text-sm font-semibold">{item.name}</p>
                    <p className="mt-0.5 text-xs text-[var(--color-muted)]">{item.label}</p>
                    {item.startMonth && (
                      <p className="mt-1 text-xs text-[var(--color-muted)]">
                        Start {formatMonthLabel(item.startMonth)}
                      </p>
                    )}
                    {item.expenseMonth && (
                      <PendingLink
                        className="inline-flex min-h-11 items-center text-sm text-[var(--color-mint)] underline underline-offset-4"
                        href={`/app/months/${item.expenseMonth}?tab=expenses`}
                      >
                        Visa utgifter för {formatMonthLabel(item.expenseMonth)}
                      </PendingLink>
                    )}
                  </div>
                  <div className="sm:text-right">
                    <p className="text-sm font-semibold">{formatCurrency(item.amount)}</p>
                    <p className="mt-0.5 text-xs text-[var(--color-muted)]">{item.amountLabel}</p>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="py-5 text-center text-sm text-[var(--color-muted)]">Ingen historik ännu.</p>
          )}
        </section>
      )}
    </div>
  );
}
