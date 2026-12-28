"use client";

import type { ExpenseType, PayerType } from "@prisma/client";
import { Check } from "lucide-react";
import { useState } from "react";

import { AmountInput } from "@/components/amount-input";
import { FormStatusButton } from "@/components/form-status-button";
import { formatEditableAmount } from "@/lib/money";
import { saveExpenseAction } from "@/server/actions/expense-actions";

type ExpenseFormProps = {
  monthId: string;
  returnTo: string;
  isLocked: boolean;
  expense?: {
    id: string;
    name: string;
    amount: number;
    category: string;
    expenseType: ExpenseType;
    payerType: PayerType;
    firstPersonSharePercent: number | null;
    isPaid: boolean;
    firstPersonPaidAt: Date | null;
    secondPersonPaidAt: Date | null;
    updatedAt: Date;
    annualBudgetItem: {
      id: string;
      name: string;
    } | null;
  };
  memberOptions: Array<{
    label: string;
    value: "FIRST_PERSON" | "SECOND_PERSON";
  }>;
  currentUserPayerType: "FIRST_PERSON" | "SECOND_PERSON";
  annualBudgetOptions: Array<{
    id: string;
    name: string;
  }>;
};

export function ExpenseForm({
  monthId,
  returnTo,
  isLocked,
  expense: currentExpense,
  memberOptions,
  currentUserPayerType,
  annualBudgetOptions,
}: ExpenseFormProps) {
  // Keep the form and its version together even if another save finishes
  // in the background while this dialog is open.
  const [expense] = useState(currentExpense);
  const hasPayment = Boolean(expense?.isPaid || expense?.firstPersonPaidAt || expense?.secondPersonPaidAt);
  const goal = expense?.annualBudgetItem;
  const archivedGoal = goal && !annualBudgetOptions.some((item) => item.id === goal.id);
  const initialPayers =
    expense?.payerType === "SHARED"
      ? memberOptions.map((option) => option.value)
      : [expense?.payerType ?? currentUserPayerType];
  const [selectedPayers, setSelectedPayers] = useState<
    Array<"FIRST_PERSON" | "SECOND_PERSON">
  >(initialPayers);
  const payerType =
    selectedPayers.length === 2 ? "SHARED" : selectedPayers[0];

  const togglePayer = (
    value: "FIRST_PERSON" | "SECOND_PERSON",
  ) => {
    setSelectedPayers((current) => {
      if (current.includes(value)) {
        return current.length === 1
          ? current
          : current.filter((payer) => payer !== value);
      }

      return [...current, value];
    });
  };

  return (
    <form
      action={saveExpenseAction}
      className="grid gap-2.5"
    >
      <input type="hidden" name="monthId" value={monthId} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <input type="hidden" name="expenseId" value={expense?.id ?? ""} />
      {expense && <input type="hidden" name="updatedAt" value={expense.updatedAt.toISOString()} />}
      <input type="hidden" name="payerType" value={payerType} />

      <div className="grid gap-2.5 sm:grid-cols-2">
        <label className="block sm:col-span-2">
          <span className="mb-1.5 block text-sm font-medium">Namn</span>
          <input name="name" defaultValue={expense?.name} placeholder="Hyra" maxLength={120} disabled={isLocked} required />
        </label>

        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Belopp</span>
          <AmountInput
            name="amount"
            defaultValue={expense ? formatEditableAmount(expense.amount) : ""}
            placeholder="1200"
            readOnly={hasPayment}
            disabled={isLocked}
            required
          />
        </label>

        <label className="block">
          <span className="mb-1.5 block text-sm font-medium">Kategori</span>
          <input
            name="category"
            defaultValue={expense?.category}
            placeholder="Boende"
            maxLength={50}
            disabled={isLocked}
            required
          />
        </label>

        <label className="block sm:col-span-2">
          <span className="mb-1.5 block text-sm font-medium">Typ</span>
          <select name="expenseType" defaultValue={expense?.expenseType ?? "ONE_TIME"} disabled={isLocked}>
            <option value="ONE_TIME">Engångs</option>
            <option value="RECURRING">Återkommande</option>
          </select>
        </label>

        <label className="block sm:col-span-2">
          <span className="mb-1.5 block text-sm font-medium">
            Spara till årskostnad <span className="text-[var(--color-muted)]">(valfritt)</span>
          </span>
          <select
            name="annualBudgetItemId"
            defaultValue={goal?.id ?? ""}
            disabled={isLocked}
          >
            <option value="">Ingen årskostnad</option>
            {archivedGoal ? <option value={goal.id}>{goal.name} (avslutad)</option> : null}
            {annualBudgetOptions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-xs leading-relaxed text-[var(--color-muted)]">
            {archivedGoal
              ? "Det tidigare sparmålet är avslutat. Kopplingen finns kvar i historiken."
              : "Beloppet räknas som sparat när utgiften markeras betald."}
          </p>
        </label>

        {hasPayment && (
          <p className="text-sm text-[var(--color-muted)] sm:col-span-2">
            Markera utgiften som obetald innan du ändrar belopp eller betalare. Då tas även sparade Swish-ID:n bort.
          </p>
        )}
        <fieldset className="sm:col-span-2">
          <legend className="mb-1.5 text-sm font-medium">Tilldelad</legend>
          <div className="grid grid-cols-2 gap-2">
            {memberOptions.map((option) => {
              const selected = selectedPayers.includes(option.value);

              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => togglePayer(option.value)}
                  disabled={isLocked || hasPayment}
                  aria-pressed={selected}
                  className={`flex min-h-11 items-center justify-between gap-2 rounded-[12px] border px-3 text-left text-sm font-medium transition ${
                    selected
                      ? "border-[rgba(244,244,245,0.34)] bg-[var(--color-accent-soft)] text-[var(--color-ink)]"
                      : "border-[var(--color-line)] bg-[var(--color-elevated)] text-[var(--color-muted)]"
                  }`}
                >
                  <span className="truncate">{option.label}</span>
                  <span
                    className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                      selected
                        ? "bg-[var(--color-accent-strong)] text-[#09090b]"
                        : "border border-[var(--color-line)]"
                    }`}
                  >
                    {selected ? <Check className="h-3 w-3" /> : null}
                  </span>
                </button>
              );
            })}
          </div>
          {selectedPayers.length === 2 ? (
            <p className="mt-1.5 text-xs text-[var(--color-muted)]">
              {expense?.payerType === "SHARED" && expense.firstPersonSharePercent != null && expense.firstPersonSharePercent !== 50
                ? `${memberOptions[0].label} ${expense.firstPersonSharePercent} % · ${memberOptions[1].label} ${100 - expense.firstPersonSharePercent} %`
                : "Beloppet delas lika mellan båda."}
            </p>
          ) : null}
        </fieldset>
      </div>

      <FormStatusButton
        disabled={isLocked}
        className="action-primary mt-1 w-full justify-center"
        pendingLabel={expense ? "Sparar..." : "Lägger till..."}
      >
        {expense ? "Spara" : "Lägg till"}
      </FormStatusButton>
    </form>
  );
}
