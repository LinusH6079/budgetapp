"use client";

import { CalendarClock, Gauge, TrendingDown } from "lucide-react";
import { useState } from "react";

import { AmountInput } from "@/components/amount-input";
import { FormStatusButton } from "@/components/form-status-button";
import { ModalLauncher } from "@/components/modal-launcher";
import { PendingLink } from "@/components/pending-link";
import { formatMonthLabel } from "@/lib/date";
import { effectiveRate, type LoanRateInput } from "@/lib/loan-calculations";
import { formatEditableAmount, formatCurrency } from "@/lib/money";
import {
  addLoanExtraPaymentAction,
  adjustLoanInstallmentAction,
  changeLoanRateAction,
} from "@/server/actions/loan-actions";

type Installment = {
  id: string;
  monthKey: string;
  principalAmount: number;
  interestAmount: number;
  feeAmount: number;
  totalAmount: number;
  isPaid: boolean;
  isPartial: boolean;
  isLocked: boolean;
};
type LoanCardProps = {
  loan: {
    id: string;
    name: string;
    initialPrincipal: number;
    remainingPrincipal: number;
    amortizationType: "ANNUITY" | "STRAIGHT";
    startMonth: string;
    ratePeriods: LoanRateInput[];
    installments: Installment[];
    nextInstallment: Installment | null;
  };
  months: Array<{ id: string; monthKey: string }>;
  currentMonth: string;
};

function PaymentPlan({ rows, name }: { rows: Installment[]; name: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="mt-4 border-t border-[var(--color-line)] pt-1" onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary className="cursor-pointer py-3 text-sm font-medium text-[var(--color-muted)]">
        {expanded ? "Dölj" : "Visa"} betalplan · {rows.length} {rows.length === 1 ? "månad" : "månader"}
      </summary>
      {expanded ? (
        <ol
          tabIndex={0}
          aria-label={`Betalplan för ${name}`}
          className="max-h-80 divide-y divide-[var(--color-line)] overflow-y-auto overscroll-contain px-1 pb-2"
        >
          {rows.map((row) => (
            <li key={row.id} className="py-2 text-sm [content-visibility:auto] [contain-intrinsic-size:auto_5rem]">
              <div className="flex flex-wrap justify-between gap-1">
                <p className="font-medium capitalize">{formatMonthLabel(row.monthKey)}</p>
                <p className="font-semibold">{formatCurrency(row.totalAmount)}</p>
              </div>
              <p className="mt-1 text-xs leading-5 text-[var(--color-muted)]">
                Amortering {formatCurrency(row.principalAmount)} · Ränta {formatCurrency(row.interestAmount)}
                {row.feeAmount > 0 ? ` · Avgift ${formatCurrency(row.feeAmount)}` : ""}
              </p>
              <p className={`text-xs ${row.isPaid ? "text-[var(--color-mint)]" : "text-[var(--color-muted)]"}`}>
                {row.isPaid ? "Betald" : row.isPartial ? "Delvis betald" : "Planerad"}{row.isLocked && " · Låst månad"}
              </p>
            </li>
          ))}
        </ol>
      ) : null}
    </details>
  );
}

export function LoanCard({ loan, months, currentMonth }: LoanCardProps) {
  const paidFraction = loan.initialPrincipal > 0
    ? Math.min(1, 1 - loan.remainingPrincipal / loan.initialPrincipal) : 1;
  const upcoming = loan.startMonth > currentMonth;
  const rate = effectiveRate(loan.ratePeriods, upcoming ? loan.startMonth : currentMonth);
  const nextRate = loan.ratePeriods.find((row) => row.startMonth > currentMonth && row.startMonth > loan.startMonth);
  const next = loan.nextInstallment;
  const lastProtected = loan.installments.reduce((latest, row, index) =>
    row.isPaid || row.isPartial || row.isLocked ? index : latest, -1,
  );
  const editable = loan.installments.slice(lastProtected + 1);
  const planKeys = new Set(loan.installments.map((row) => row.monthKey));
  const extraMonths = months.filter((month) => planKeys.has(month.monthKey));
  const previous = loan.installments[loan.installments.findIndex((row) => row.id === next?.id) - 1];
  const targets = months.filter((month) =>
    month.monthKey >= loan.startMonth && (!previous || month.monthKey > previous.monthKey),
  );
  const canAdjust = next && editable[0]?.id === next.id && targets.length > 0;
  const formatRate = (value: number) => (value / 100).toLocaleString("sv-SE", { minimumFractionDigits: 2 }) + " %";

  return (
    <article className="app-panel min-w-0 px-4 pb-1 pt-4 sm:px-5">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-semibold tracking-tight">{loan.name}</h3>
          <p className="mt-1 text-sm text-[var(--color-muted)]">
            {loan.amortizationType === "ANNUITY" ? "Annuitet" : "Rak amortering"} · {formatRate(rate)}
          </p>
          {nextRate && (
            <p className="mt-1 text-xs text-[var(--color-lilac)]">
              {formatRate(nextRate.annualInterestBps)} från {formatMonthLabel(nextRate.startMonth)}
            </p>
          )}
        </div>
        <span className="pill-tag bg-white/5 text-[var(--color-mint)]">{upcoming ? "Kommande" : "Aktivt"}</span>
      </div>
      <dl className="mt-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <dt className="eyebrow-label">Restskuld</dt>
          <dd className="mt-1 text-xl font-semibold tracking-tight">{formatCurrency(loan.remainingPrincipal)}</dd>
        </div>
        {next && (
          <div className="text-right">
            <dt className="text-xs text-[var(--color-muted)]">Nästa · {formatMonthLabel(next.monthKey, "short")}</dt>
            <dd className="mt-1 font-semibold">{formatCurrency(next.totalAmount)}</dd>
          </div>
        )}
      </dl>
      <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
        <div className="h-full rounded-full bg-[var(--color-mint)]" style={{ width: `${paidFraction * 100}%` }} />
      </div>

      <div className="mt-4 flex flex-wrap gap-2">
        {editable.length > 0 ? (
          <ModalLauncher
            title="Ändra ränta"
            triggerLabel={`Ändra ränta för ${loan.name}`}
            description="Obetalda månader räknas om från vald månad. Senare ränteändringar behålls."
            triggerClassName="action-button action-secondary grow"
            trigger={<><Gauge className="h-4 w-4" aria-hidden /> Ränta</>}
          >
            <form action={changeLoanRateAction} className="grid gap-3">
              <input type="hidden" name="loanId" value={loan.id} />
              <label>
                <span className="mb-1.5 block text-sm font-medium">Från budgetmånad</span>
                <select name="startMonth" required>
                  {editable.map((row) => <option key={row.id} value={row.monthKey}>{formatMonthLabel(row.monthKey)}</option>)}
                </select>
              </label>
              <label>
                <span className="mb-1.5 block text-sm font-medium">Ny ränta i procent</span>
                <AmountInput name="annualInterestRate" interestRate placeholder={(rate / 100).toFixed(2).replace(".", ",")} required />
              </label>
              <FormStatusButton className="action-primary" pendingLabel="Räknar om…">Spara ny ränta</FormStatusButton>
            </form>
          </ModalLauncher>
        ) : null}
        {extraMonths.length > 0 ? (
          <ModalLauncher
            title="Extra amortering"
            triggerLabel={`Extra amortering för ${loan.name}`}
            description="När utgiften markeras som betald räknas lånets återstående löptid om."
            triggerClassName="action-button action-secondary grow"
            trigger={<><TrendingDown className="h-4 w-4" aria-hidden /> Extra</>}
          >
            <form action={addLoanExtraPaymentAction} className="grid gap-3">
              <input type="hidden" name="loanId" value={loan.id} />
              <label>
                <span className="mb-1.5 block text-sm font-medium">Budgetmånad</span>
                <select name="monthId" required defaultValue="">
                  <option value="" disabled>Välj månad</option>
                  {extraMonths.map((month) => <option key={month.id} value={month.id}>{formatMonthLabel(month.monthKey)}</option>)}
                </select>
              </label>
              <label>
                <span className="mb-1.5 block text-sm font-medium">Belopp (kr)</span>
                <AmountInput name="amount" positive placeholder="5000" required />
              </label>
              <FormStatusButton className="action-primary" pendingLabel="Lägger till…">Lägg till i budgeten</FormStatusButton>
            </form>
          </ModalLauncher>
        ) : null}
        {canAdjust && next ? (
          <ModalLauncher
            title="Justera betalning"
            triggerLabel={`Justera betalning för ${loan.name}`}
            description={`Flytta betalningen för ${formatMonthLabel(next.monthKey)} eller ändra beloppet. Senare månader räknas om.`}
            triggerClassName="action-button action-secondary grow"
            trigger={<><CalendarClock className="h-4 w-4" aria-hidden /> Justera</>}
          >
            <form action={adjustLoanInstallmentAction} className="grid gap-3">
              <input type="hidden" name="loanId" value={loan.id} />
              <input type="hidden" name="installmentId" value={next.id} />
              <label>
                <span className="mb-1.5 block text-sm font-medium">Budgetmånad</span>
                <select name="monthId" defaultValue={targets.find((month) => month.monthKey === next.monthKey)?.id ?? ""} required>
                  <option value="" disabled>Välj månad</option>
                  {targets.map((month) => <option key={month.id} value={month.id}>{formatMonthLabel(month.monthKey)}</option>)}
                </select>
              </label>
              <label>
                <span className="mb-1.5 block text-sm font-medium">Totalt belopp (kr)</span>
                <AmountInput name="totalAmount" positive defaultValue={formatEditableAmount(next.totalAmount)} required />
              </label>
              <FormStatusButton className="action-primary" pendingLabel="Räknar om…">Spara justering</FormStatusButton>
            </form>
          </ModalLauncher>
        ) : null}
      </div>
      {!extraMonths.length ? (
        <p className="muted mt-3">
          Extra amortering kräver en öppen <PendingLink href="/app/months" className="underline underline-offset-2">budgetmånad</PendingLink> i betalplanen.
        </p>
      ) : null}
      {next && !canAdjust && lastProtected >= 0 && (
        <p className="muted mt-3">En registrerad betalning eller låst månad hindrar justering av nästa betalning.</p>
      )}
      <PaymentPlan rows={loan.installments} name={loan.name} />
    </article>
  );
}
