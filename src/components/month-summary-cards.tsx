"use client";

import { useDeferredValue, useMemo } from "react";

import { CategoryBreakdown } from "@/components/category-breakdown";
import { useMonthExpenses } from "@/components/month-expenses";
import { buildMonthSummary, type BudgetComputationInput, type PersonSummary } from "@/lib/budget-calculations";
import { formatMonthLabel, getPreviousMonthKey } from "@/lib/date";
import { formatCurrency } from "@/lib/money";

type Summary = ReturnType<typeof buildMonthSummary>;

function Breakdown({
  people, amount,
}: {
  people: PersonSummary[];
  amount: (person: PersonSummary) => number | null | undefined;
}) {
  return (
    <dl className="mt-2 grid gap-1.5 text-[13px]">
      {people.map((person) => {
        const value = amount(person);
        if (value == null) return null;
        return (
          <div key={person.userId} className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
            <dt className="inline-flex min-w-0 items-center gap-1.5 text-[var(--color-muted)]">
              <span
                aria-hidden
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${person.slot === "FIRST_PERSON" ? "bg-[var(--color-mint)]" : "bg-[var(--color-lilac)]"}`}
              />
              <span className="truncate">{person.name}</span>
            </dt>
            <dd className="font-medium">{formatCurrency(value)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

export function MonthSummaryCards({ orderedMembers, snapshots, previousSummary, monthKey }: {
  orderedMembers: BudgetComputationInput["orderedMembers"];
  snapshots: BudgetComputationInput["snapshots"];
  previousSummary: Summary | null;
  monthKey: string;
}) {
  // Prioritize the tapped row over recomputing a previously visited, hidden tab.
  const rows = useDeferredValue(useMonthExpenses().rows);
  const summary = useMemo(() => buildMonthSummary({
    monthKey, orderedMembers, snapshots, expenses: rows,
  }), [monthKey, orderedMembers, snapshots, rows]);
  const difference = previousSummary?.unexplainedDifferenceFromPreviousMonth;
  const previousMonth = formatMonthLabel(getPreviousMonthKey(monthKey));

  return (
    <div className="grid gap-3 sm:gap-4">
      <section className="app-panel grid items-center gap-3 px-4 py-5 sm:grid-cols-2 sm:gap-8 sm:px-6">
        <div>
          <h2 className="eyebrow-label">Kvar just nu</h2>
          <p className={`mt-1 text-[2.1rem] font-semibold leading-tight tracking-[-0.045em] ${summary.remainingActual < 0 ? "text-[var(--color-danger)]" : ""}`}>
            {formatCurrency(summary.remainingActual)}
          </p>
        </div>
        <div className="border-t border-[var(--color-line)] pt-1 sm:border-t-0 sm:border-l sm:pl-6 sm:pt-0">
          <Breakdown people={summary.perPerson} amount={(person) => person.remainingActual} />
        </div>
      </section>

      <section aria-label="Månadsbelopp" className="stat-grid grid grid-cols-2 gap-2.5 sm:gap-4">
        <div className="stat-tile">
          <h2 className="eyebrow-label">Tillgängligt</h2>
          <p className="stat-value">{formatCurrency(summary.totalAvailable)}</p>
          <Breakdown people={summary.perPerson} amount={(person) => person.income + person.carryOver} />
        </div>
        <div className="stat-tile">
          <h2 className="eyebrow-label">Totala utgifter</h2>
          <p className="stat-value">{formatCurrency(summary.totalExpenses)}</p>
          <Breakdown people={summary.perPerson} amount={(person) => person.totalExpenses} />
        </div>
        <div className="stat-tile">
          <h2 className="eyebrow-label">Obetalt</h2>
          <p className="stat-value">{formatCurrency(summary.totalUnpaidExpenses)}</p>
          <p className="mt-2 text-[13px] text-[var(--color-muted)]">
            {summary.unpaidCount === 0 ? "Allt betalt" : `${summary.unpaidCount} ${summary.unpaidCount === 1 ? "utgift" : "utgifter"} kvar`}
          </p>
        </div>
        <div className="stat-tile">
          <h2 className="eyebrow-label">Planerat kvar</h2>
          <p className="stat-value">{formatCurrency(summary.remainingPlanned)}</p>
          <Breakdown people={summary.perPerson} amount={(person) => person.remainingPlanned} />
        </div>
      </section>

      <div className="grid items-start gap-3 sm:grid-cols-2 sm:gap-4">
        <section className="app-panel px-4 py-4 sm:px-5">
          <h2 className="section-title">Skillnad från {previousMonth}</h2>
          {previousSummary && difference != null ? (
            <>
              <p className="stat-value">{formatCurrency(difference)}</p>
              <Breakdown
                people={previousSummary.perPerson}
                amount={(person) => person.unexplainedDifferenceFromPreviousMonth}
              />
              <p className="mt-3 border-t border-[var(--color-line)] pt-3 text-[13px] leading-relaxed text-[var(--color-muted)]">
                Förra månadens kvarvarande belopp minus ingående saldo. En positiv skillnad kan bero på utgifter ni inte har registrerat.
              </p>
            </>
          ) : (
            <p className="muted mt-2">Jämförelsen visas när det finns en budget för föregående månad och ett ingående saldo här.</p>
          )}
        </section>
        <CategoryBreakdown categories={summary.categories} />
      </div>
    </div>
  );
}
