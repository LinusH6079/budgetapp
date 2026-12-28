"use client";

import { AmountInput } from "@/components/amount-input";
import { FormStatusButton } from "@/components/form-status-button";
import { parseCurrencyInput } from "@/lib/money";
import {
  createFinancingCaseAction,
  registerExistingLoanAction,
} from "@/server/actions/loan-actions";

type OwnerOption = {
  label: string;
  value: "FIRST_PERSON" | "SECOND_PERSON" | "SHARED";
};

function LoanTermsFields({
  defaultStartMonth,
  ownerOptions,
}: {
  defaultStartMonth: string;
  ownerOptions: OwnerOption[];
}) {
  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium">Ränta</span>
          <div className="relative">
            <AmountInput
              name="annualInterestRate"
              interestRate
              placeholder="4,50"
              required
              className="pr-9"
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[var(--color-muted)]">%</span>
          </div>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium">Löptid, månader</span>
          <input name="termMonths" type="number" min={1} max={600} step={1} inputMode="numeric" placeholder="60" required />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium">Uppläggningsavgift</span>
          <AmountInput name="setupFee" defaultValue="0" />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium">Månadsavgift</span>
          <AmountInput name="monthlyFee" defaultValue="0" />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium">Amortering</span>
          <select name="amortizationType" defaultValue="ANNUITY">
            <option value="ANNUITY">Annuitet</option>
            <option value="STRAIGHT">Rak amortering</option>
          </select>
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium">Första budgetmånad</span>
          <input name="startMonth" type="month" defaultValue={defaultStartMonth} required />
        </label>
      </div>

      <label className="block">
        <span className="mb-1.5 block text-xs font-medium">Betalas av</span>
        <select name="payerType" defaultValue={ownerOptions.length > 1 ? "SHARED" : "FIRST_PERSON"}>
          {ownerOptions.map((option) => (
            <option key={option.value} value={option.value}>{option.label}</option>
          ))}
        </select>
      </label>
    </>
  );
}

export function FinancingCaseForm({
  defaultStartMonth,
  ownerOptions,
}: {
  defaultStartMonth: string;
  ownerOptions: OwnerOption[];
}) {
  function checkPurchaseAmounts(form: HTMLFormElement) {
    const price = form.elements.namedItem("purchasePrice");
    const deposit = form.elements.namedItem("downPayment");
    if (!(price instanceof HTMLInputElement && deposit instanceof HTMLInputElement)) return;
    try {
      const cost = parseCurrencyInput(price.value);
      const downPayment = parseCurrencyInput(deposit.value);
      deposit.setCustomValidity(cost && downPayment >= cost
        ? "Kontantinsatsen måste vara lägre än kontantpriset."
        : "");
    } catch {
      // The individual AmountInput already reports the malformed value.
    }
  }

  return (
    <form
      action={createFinancingCaseAction}
      className="grid gap-3"
      onChange={(event) => checkPurchaseAmounts(event.currentTarget)}
    >
      <label className="block">
        <span className="mb-1.5 block text-xs font-medium">Namn</span>
        <input name="name" maxLength={120} placeholder="Bil, renovering..." required />
      </label>
      <div className="grid grid-cols-2 gap-2.5">
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium">Kontantpris</span>
          <AmountInput name="purchasePrice" positive placeholder="250000" required />
        </label>
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium">Kontantinsats</span>
          <AmountInput name="downPayment" defaultValue="0" />
        </label>
      </div>
      <LoanTermsFields defaultStartMonth={defaultStartMonth} ownerOptions={ownerOptions} />
      <FormStatusButton className="action-primary w-full justify-center" pendingLabel="Räknar...">
        Jämför alternativen
      </FormStatusButton>
    </form>
  );
}

export function ExistingLoanForm({
  defaultStartMonth,
  ownerOptions,
}: {
  defaultStartMonth: string;
  ownerOptions: OwnerOption[];
}) {
  return (
    <form action={registerExistingLoanAction} className="grid gap-3">
      <label className="block">
        <span className="mb-1.5 block text-xs font-medium">Lånets namn</span>
        <input name="name" maxLength={120} placeholder="Billån" required />
      </label>
      <label className="block">
        <span className="mb-1.5 block text-xs font-medium">Restskuld</span>
        <AmountInput name="principal" positive placeholder="180000" required />
      </label>
      <LoanTermsFields defaultStartMonth={defaultStartMonth} ownerOptions={ownerOptions} />
      <FormStatusButton className="action-primary w-full justify-center" pendingLabel="Skapar plan...">
        Registrera befintligt lån
      </FormStatusButton>
    </form>
  );
}
