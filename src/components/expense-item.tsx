"use client";

import type { PayerType } from "@prisma/client";
import { Check, Pencil, Trash2 } from "lucide-react";
import { memo } from "react";

import { AmountInput } from "@/components/amount-input";
import { ExpenseForm } from "@/components/expense-form";
import { FormStatusButton } from "@/components/form-status-button";
import { ModalLauncher } from "@/components/modal-launcher";
import type { PersonSlot } from "@/lib/budget-calculations";
import { getExpensePart, type ExpenseRow, type SelectedPart } from "@/lib/expense-list";
import { applyPaymentOverride, isTargetPaid, type PaymentOverride, type PaymentTarget } from "@/lib/expense-payments";
import { formatEditableAmount, formatCurrency } from "@/lib/money";
import {
  deleteExpenseAction,
  updateAnnualSavingExpenseAmountAction,
} from "@/server/actions/expense-actions";

type ExpenseItemProps = {
  expense: ExpenseRow;
  payment?: PaymentOverride;
  monthId: string;
  returnTo: string;
  isLocked: boolean;
  payerLabels: Record<PayerType, string>;
  memberOptions: Array<{ label: string; value: PersonSlot }>;
  currentUserPayerType: PersonSlot;
  annualBudgetOptions: Array<{ id: string; name: string }>;
  selectionMode: boolean;
  selected?: PaymentTarget | "BOTH";
  isSaving: boolean;
  onToggleSelect: (part: SelectedPart) => void;
  onTogglePaid: (expense: ExpenseRow, target: PaymentTarget) => void;
};

const shortDate = new Intl.DateTimeFormat("sv-SE", {
  day: "numeric",
  month: "short",
  timeZone: "Europe/Stockholm",
});

const originLabels = {
  ANNUAL_SAVING: "Årssparande",
  LOAN_PAYMENT: "Automatisk lånebetalning",
  LOAN_EXTRA_PAYMENT: "Extra amortering",
  FINANCING_CASH: "Direktbetalning",
  STANDARD: null,
};

function firstInitial(name: string) {
  // Read a Unicode code point, including names beginning with emoji.
  return Array.from(name.trim())[0]?.toLocaleUpperCase("sv-SE") ?? "?";
}

export const ExpenseItem = memo(function ExpenseItem({
  expense: original,
  payment,
  monthId,
  returnTo,
  isLocked,
  payerLabels,
  memberOptions,
  currentUserPayerType,
  annualBudgetOptions,
  selectionMode,
  selected,
  isSaving,
  onToggleSelect,
  onTogglePaid,
}: ExpenseItemProps) {
  // Keep the original and the receipt as separate memo inputs. A click on a
  // different expense shouldn't redraw every row paid during this visit.
  const expense = applyPaymentOverride(original, payment);
  const shared = expense.payerType === "SHARED";
  const partial = shared && !expense.isPaid && Boolean(expense.firstPersonPaidAt || expense.secondPersonPaidAt);
  const annualSaving = expense.origin === "ANNUAL_SAVING";
  const firstShare = expense.firstPersonSharePercent ?? 50;
  const protectedPayment = (annualSaving || expense.origin === "LOAN_EXTRA_PAYMENT") && (expense.isPaid || partial);
  const payer = shared && firstShare !== 50
    ? `${payerLabels.FIRST_PERSON} ${firstShare}% / ${payerLabels.SECOND_PERSON} ${100 - firstShare}%`
    : payerLabels[expense.payerType];
  const details = [
    expense.category,
    payer,
    expense.origin === "STANDARD" && expense.expenseType === "RECURRING" && "Återkommande",
    expense.dueDate && `Förfaller ${shortDate.format(expense.dueDate)}`,
    originLabels[expense.origin] !== expense.category && originLabels[expense.origin],
    !annualSaving && expense.annualBudgetItem && `Sparar till ${expense.annualBudgetItem.name}`,
    expense.swishId
      ? `Swish ${expense.swishId}`
      : expense.isPaid && expense.paidAt && `Betald ${shortDate.format(expense.paidAt)}`,
  ].filter(Boolean).join(" · ");

  function paymentButton(target: PaymentTarget) {
    const person = target === "FULL" ? expense.payerType : target;
    const label = payerLabels[person];
    const initial = firstInitial(label);
    const duplicateInitial = memberOptions.some(
      (option) => option.value !== person && firstInitial(option.label) === initial,
    );
    const position = person === "FIRST_PERSON" ? 1 : 2;
    const personName = duplicateInitial ? `${label} (person ${position})` : label;
    const part = getExpensePart(expense, target);
    const paid = isTargetPaid(expense, target);
    const chosen = selected === target || selected === "BOTH";
    const checked = selectionMode ? chosen : paid;
    const amount = formatCurrency(part.amount);
    const action = selectionMode
      ? paid ? "Redan betald" : chosen ? "Ta bort från Swish-markering" : "Lägg till i Swish-markering"
      : paid ? "Markera som obetald" : "Markera som betald";
    const color = checked
      ? "bg-[#86efac] text-[#052e2b]"
      : person === "FIRST_PERSON"
        ? "bg-[#a7f3d0] text-[#052e2b]"
        : "bg-[#c4b5fd] text-[#24164f]";

    return (
      <button
        key={target}
        type="button"
        onClick={() => selectionMode ? onToggleSelect(part) : onTogglePaid(expense, target)}
        disabled={isLocked || (selectionMode && (paid || isSaving))}
        aria-pressed={checked}
        aria-label={`${action} · ${expense.name} · ${personName} · ${amount}`}
        title={`${personName} · ${amount} · ${action}`}
        className={`inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full text-sm font-medium disabled:cursor-not-allowed disabled:opacity-65 ${
          selectionMode
            ? "max-w-full flex-1 basis-36 rounded-xl border border-[var(--color-line)] bg-white/[0.03] px-2 py-1.5 sm:flex-none"
            : ""
        } ${selectionMode && !shared ? "after:absolute after:inset-0 active:!transform-none" : ""}`}
      >
        <span className={`relative inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${selectionMode ? "h-7 w-7 text-xs" : "h-10 w-10"} ${color}`}>
          {initial}{duplicateInitial ? position : ""}
          {checked || (selectionMode && paid) ? (
            <span className="absolute -bottom-[2px] -right-[2px] inline-flex h-4 w-4 items-center justify-center rounded-full border border-[var(--color-elevated)] bg-[#166534] text-white">
              <Check aria-hidden="true" className="h-3 w-3 stroke-[3]" />
            </span>
          ) : null}
        </span>
        {selectionMode ? (
          <span className="min-w-0 text-left text-xs">
            <span className="block truncate">{label}</span>
            <span className="block tabular-nums text-[var(--color-muted)]">{paid ? "Betald" : amount}</span>
          </span>
        ) : null}
      </button>
    );
  }

  return (
    <article
      aria-busy={isSaving}
      className={`expense-row relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 rounded-[16px] border px-3 py-3 transition-colors ${
        selectionMode ? "" : "sm:grid-cols-[auto_minmax(0,1fr)_auto]"
      } ${
        selected
          ? "border-white/40 bg-white/[0.07]"
          : expense.isPaid
            ? "border-emerald-400/25 bg-emerald-500/[0.06]"
            : "border-[var(--color-line)] bg-[var(--color-elevated)]"
      }`}
    >
      <div className={`col-span-2 min-w-0 ${selectionMode ? "" : "sm:col-span-1 sm:col-start-2 sm:row-start-1"}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <h3 className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{expense.name}</h3>
          <p className="shrink-0 text-base font-semibold tabular-nums tracking-[-0.03em]">
            {formatCurrency(expense.amount)}
          </p>
        </div>

        <div className="mt-1 flex items-start gap-2">
          <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium ${
            expense.isPaid
              ? "bg-emerald-400/15 text-[#86efac]"
              : "bg-[var(--color-warning-soft)] text-[var(--color-warning)]"
          }`}>
            {expense.isPaid ? "Betald" : partial ? "Delvis" : "Obetald"}
          </span>
          <p className="min-w-0 text-xs leading-5 text-[var(--color-muted)] [overflow-wrap:anywhere]">{details}</p>
        </div>
      </div>

      <div className={`flex min-w-0 items-center gap-2 ${
        selectionMode ? "col-span-2 flex-wrap" : "sm:col-start-1 sm:row-start-1 sm:min-w-[88px]"
      }`}>
        {shared ? (
          <>
            {paymentButton("FIRST_PERSON")}
            {paymentButton("SECOND_PERSON")}
          </>
        ) : paymentButton("FULL")}
      </div>

      {!selectionMode && !isLocked ? (
        <div className="flex items-center justify-end gap-1.5 sm:col-start-3 sm:row-start-1">
          {expense.origin === "STANDARD" ? (
            <ModalLauncher
              disabled={isSaving}
              title="Redigera utgift"
              triggerLabel={`Redigera utgift · ${expense.name}`}
              description="Justera namn, belopp, kategori eller typ."
              dialogClassName="sm:max-w-xl"
              trigger={<span className="icon-action-button"><Pencil className="h-4 w-4" /></span>}
            >
              <ExpenseForm
                monthId={monthId}
                returnTo={returnTo}
                isLocked={isLocked}
                expense={expense}
                memberOptions={memberOptions}
                currentUserPayerType={currentUserPayerType}
                annualBudgetOptions={annualBudgetOptions}
              />
            </ModalLauncher>
          ) : null}

          {annualSaving && !expense.isPaid && !partial ? (
            <ModalLauncher
              disabled={isSaving}
              title="Justera månadens sparande"
              triggerLabel={`Justera månadens sparande · ${expense.name}`}
              description="Resterande månader räknas om automatiskt så att målbeloppet fortfarande nås."
              dialogClassName="sm:max-w-sm"
              trigger={<span className="icon-action-button"><Pencil className="h-4 w-4" /></span>}
            >
              <form action={updateAnnualSavingExpenseAmountAction} className="grid gap-3">
                <input type="hidden" name="updatedAt" value={expense.updatedAt.toISOString()} />
                <input type="hidden" name="returnTo" value={returnTo} />
                <input type="hidden" name="monthId" value={monthId} />
                <input type="hidden" name="expenseId" value={expense.id} />
                <label className="block">
                  <span className="mb-1.5 block text-sm font-medium">Sparbelopp denna månad</span>
                  <AmountInput name="amount" positive defaultValue={formatEditableAmount(expense.amount)} required autoFocus />
                </label>
                <p className="text-xs leading-relaxed text-[var(--color-muted)]">
                  Ändringen gäller bara den här månaden. Framtida rekommendationer anpassas direkt efter beloppet.
                </p>
                <FormStatusButton className="action-primary w-full" pendingLabel="Räknar om...">
                  Spara och räkna om
                </FormStatusButton>
              </form>
            </ModalLauncher>
          ) : null}

          {expense.origin !== "LOAN_PAYMENT" && !protectedPayment ? (
            <ModalLauncher
              title={annualSaving ? "Hoppa över månadens sparande?" : "Ta bort utgiften?"}
              description={`${expense.name} · ${formatCurrency(expense.amount)}`}
              triggerLabel={`${annualSaving ? "Hoppa över denna månad" : "Ta bort utgift"} · ${expense.name}`}
              triggerClassName="icon-action-button icon-action-danger"
              trigger={<Trash2 className="h-4 w-4" aria-hidden />}
              dialogClassName="sm:max-w-sm"
              disabled={isSaving}
            >
              <p className="muted">
                {annualSaving
                  ? "Det här sparandet tas bort för månaden. Beloppen för kommande månader räknas om."
                  : "Utgiften och tillhörande betalningsuppgifter tas bort. Det går inte att ångra."}
              </p>
              <div className="mt-4 grid grid-cols-2 gap-2">
                <form method="dialog">
                  <button className="action-button action-secondary w-full">Avbryt</button>
                </form>
                <form action={deleteExpenseAction}>
                  <input type="hidden" name="returnTo" value={returnTo} />
                  <input type="hidden" name="monthId" value={monthId} />
                  <input type="hidden" name="expenseId" value={expense.id} />
                  <input type="hidden" name="updatedAt" value={expense.updatedAt.toISOString()} />
                  <FormStatusButton disabled={isSaving} className="action-danger w-full" pendingLabel="Sparar…">
                    {annualSaving ? "Hoppa över" : "Ta bort"}
                  </FormStatusButton>
                </form>
              </div>
            </ModalLauncher>
          ) : null}
        </div>
      ) : null}
    </article>
  );
});
