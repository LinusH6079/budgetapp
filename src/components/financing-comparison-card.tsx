import { FormStatusButton } from "@/components/form-status-button";
import { DeleteFinancingCaseButton } from "@/components/delete-financing-case-button";
import { PendingLink } from "@/components/pending-link";
import { formatMonthLabel } from "@/lib/date";
import { formatCurrency } from "@/lib/money";
import { activateFinancingCaseAction } from "@/server/actions/loan-actions";

export type FinancingComparisonItem = {
  id: string;
  name: string;
  purchasePrice: number;
  downPayment: number;
  annualInterestBps: number;
  startMonth: string;
  termMonths: number;
  amortizationType: "ANNUITY" | "STRAIGHT";
  comparison: {
    principal: number;
    initialCashPayment: number;
    firstMonthlyPayment: number;
    averageMonthlyPayment: number;
    lastMonthlyPayment: number;
    totalInterest: number;
    totalFees: number;
    totalLoanCost: number;
    extraCostComparedWithCash: number;
  };
};

type ComparisonCardProps = {
  item: FinancingComparisonItem;
  months: Array<{ id: string; monthKey: string }>;
};

export function FinancingComparisonCard({ item, months }: ComparisonCardProps) {
  const requiresStartMonth = item.comparison.initialCashPayment > 0 &&
    !months.some((month) => month.monthKey === item.startMonth);
  const { comparison } = item;
  const details = [
    ["Lånebelopp", formatCurrency(comparison.principal)],
    ["Ränta", (item.annualInterestBps / 100).toLocaleString("sv-SE", { minimumFractionDigits: 2 }) + " %"],
    ["Betalas vid start", formatCurrency(comparison.initialCashPayment)],
    ["Första månaden", formatCurrency(comparison.firstMonthlyPayment)],
    ["Total ränta", formatCurrency(comparison.totalInterest)],
    ["Avgifter", formatCurrency(comparison.totalFees)],
    ["Totalt med lån", formatCurrency(comparison.totalLoanCost)],
    ["Merkostnad", formatCurrency(comparison.extraCostComparedWithCash)],
  ];

  return (
    <section className="app-panel px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow-label">Beslutsunderlag</p>
          <h2 aria-live="polite" className="mt-2 text-lg font-semibold tracking-[-0.03em]">{item.name}</h2>
        </div>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-white/5 px-2.5 py-1 text-xs text-[var(--color-muted)]">
            {item.amortizationType === "ANNUITY" ? "Annuitet" : "Rak"}
          </span>
          <DeleteFinancingCaseButton caseId={item.id} name={item.name} />
        </div>
      </div>

      <div className="stat-grid mt-4 grid grid-cols-2 gap-2.5">
        <div className="rounded-[17px] border border-[var(--color-line)] bg-white/[0.02] px-3.5 py-3">
          <p className="eyebrow-label">Direktköp</p>
          <p className="mt-1 text-lg font-semibold">{formatCurrency(item.purchasePrice)}</p>
          <p className="mt-1 text-xs text-[var(--color-muted)]">Hela beloppet i en budgetmånad</p>
        </div>
        <div className="rounded-[17px] bg-[var(--color-elevated)] px-3.5 py-3">
          <p className="eyebrow-label">Lån i snitt</p>
          <p className="mt-1 text-lg font-semibold">{formatCurrency(item.comparison.averageMonthlyPayment)}</p>
          <p className="mt-1 text-xs text-[var(--color-muted)]">per månad i {item.termMonths} {item.termMonths === 1 ? "månad" : "månader"}</p>
        </div>
      </div>

      <dl className="stat-grid mt-3 grid grid-cols-2 gap-x-4 gap-y-3 rounded-[17px] border border-[var(--color-line)] px-3.5 py-3 text-sm md:grid-cols-4">
        {details.map(([label, amount]) => (
          <div key={label}>
            <dt className="text-[var(--color-muted)]">{label}</dt>
            <dd className={`mt-0.5 font-semibold ${label === "Merkostnad" ? "text-[var(--color-lilac)]" : ""}`}>
              {amount}
            </dd>
          </div>
        ))}
      </dl>

      {item.amortizationType === "STRAIGHT" && item.termMonths > 1 && (
        <p className="mt-3 text-sm">
          Med rak amortering är sista betalningen {formatCurrency(item.comparison.lastMonthlyPayment)}.
        </p>
      )}
      <p className="mt-3 text-xs leading-relaxed text-[var(--color-muted)]">
        Beloppen visas före eventuellt ränteavdrag. Räntan beräknas månadsvis.
        {comparison.initialCashPayment > item.downPayment && (
          <> Startbeloppet består av {formatCurrency(item.downPayment)} i kontantinsats och {formatCurrency(comparison.initialCashPayment - item.downPayment)} i uppläggningsavgift.</>
        )}
      </p>

      <div className="mt-4 border-t border-[var(--color-line)] pt-4">
        <h3 className="section-title">Lägg till i budgeten</h3>
        <p className="mt-1 text-[13px] leading-5 text-[var(--color-muted)]">
          Välj hur kostnaden ska registreras. Inga pengar skickas och inget lån tecknas.
        </p>
        <div className="mt-3 grid items-end gap-3 sm:grid-cols-2">
          {months.length > 0 ? (
            <form action={activateFinancingCaseAction} className="grid min-w-0 gap-2">
              <input type="hidden" name="caseId" value={item.id} />
              <input type="hidden" name="decision" value="CASH" />
              <label>
                <span className="mb-1.5 block text-sm font-medium">Budgetmånad för direktköp</span>
                <select name="monthId" required defaultValue="">
                  <option value="" disabled>Välj månad</option>
                  {months.map((month) => <option key={month.id} value={month.id}>{formatMonthLabel(month.monthKey)}</option>)}
                </select>
              </label>
              <FormStatusButton className="action-secondary" pendingLabel="Sparar…">Välj direktköp</FormStatusButton>
            </form>
          ) : (
            <p className="muted">Skapa eller lås upp en <PendingLink href="/app/months" className="underline underline-offset-2">budgetmånad</PendingLink> för ett direktköp.</p>
          )}
          <form action={activateFinancingCaseAction} className="grid gap-2">
            <input type="hidden" name="caseId" value={item.id} />
            <input type="hidden" name="decision" value="LOAN" />
            <p className="text-sm leading-5 text-[var(--color-muted)]">
              {requiresStartMonth ? (
                <>Öppna <PendingLink href="/app/months" className="underline underline-offset-2">{formatMonthLabel(item.startMonth)}</PendingLink> i budgeten för att lägga in startbeloppet.</>
              ) : (
                <>Betalplanen börjar i {formatMonthLabel(item.startMonth)}.</>
              )}
            </p>
            <FormStatusButton className="action-primary" disabled={requiresStartMonth} pendingLabel="Sparar…">Välj lån</FormStatusButton>
          </form>
        </div>
      </div>
    </section>
  );
}
