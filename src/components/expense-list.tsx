"use client";

import type { PayerType } from "@prisma/client";
import { Search, SlidersHorizontal, X } from "lucide-react";
import { unstable_isUnrecognizedActionError, useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";

import { ExpenseItem } from "@/components/expense-item";
import { ModalLauncher } from "@/components/modal-launcher";
import { useMonthExpenses } from "@/components/month-expenses";
import { usePaymentFeedback } from "@/components/payment-feedback";
import type { PersonSlot } from "@/lib/budget-calculations";
import {
  filterExpenses,
  getExpensePart,
  reviewSwishSelection,
  togglePart,
  type ExpenseFilters,
  type ExpenseRow,
  type SelectedPart,
} from "@/lib/expense-list";
import {
  confirmPayment,
  paymentSnapshot,
  paymentTimestamp,
  projectedPayment,
  queuePaymentToggle,
  readPaymentReceipt,
  type PaymentQueue,
  type PaymentTarget,
} from "@/lib/expense-payments";
import { formatCurrency } from "@/lib/money";
import {
  settleExpensesWithSwishAction,
  toggleExpensePaidOptimisticAction,
} from "@/server/actions/expense-actions";

type ExpenseListProps = {
  addExpense: ReactNode;
  monthId: string;
  returnTo: string;
  isLocked: boolean;
  memberOptions: Array<{ label: string; value: PersonSlot }>;
  currentUserPayerType: PersonSlot;
  annualBudgetOptions: Array<{ id: string; name: string }>;
  payerLabels: Record<PayerType, string>;
  currentFilters: Pick<ExpenseFilters, "status" | "type" | "category">;
  categories: string[];
  quickFilters: Array<{ label: string; status: string }>;
};

const defaultFilters: ExpenseFilters = {
  status: "all",
  type: "all",
  category: "all",
  payers: [],
  search: "",
};

const typeOptions = [
  ["all", "Alla typer"],
  ["RECURRING", "Återkommande"],
  ["ONE_TIME", "Engångs"],
  ["ANNUAL_SAVING", "Årssparande"],
  ["LOAN_PAYMENT", "Lånebetalning"],
  ["LOAN_EXTRA_PAYMENT", "Extra amortering"],
  ["FINANCING_CASH", "Direktbetalning"],
];

async function saveWithRetry<T extends { ok: boolean }>(save: () => Promise<T>) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // Only a dropped connection can warrant replaying an action. A rejected
      // amount, changed payer or locked month needs a fresh review.
      return await save();
    } catch (error) {
      if (unstable_isUnrecognizedActionError(error)) {
        return { ok: false as const, message: "En ny version finns. Ladda om sidan och kontrollera posten." };
      }
      if (!(error instanceof TypeError) || attempt === 2) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 180 * (attempt + 1)));
  }
  return { ok: false as const, message: "Anslutningen bröts. Kontrollera statusen och försök igen." };
}

type PaymentAction = typeof toggleExpensePaidOptimisticAction;

// Server actions share a navigation queue. Independent expenses should not
// wait behind a loan recalculation or a slow save for a different person.
async function savePayment(input: Parameters<PaymentAction>[0]): ReturnType<PaymentAction> {
  if (!input.snapshot) return toggleExpensePaidOptimisticAction(input);
  const { returnTo, ...payment } = input;
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch("/api/expense-payments", {
      method: "POST",
      mode: "same-origin",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-Budgetkompis": "payment" },
      body: JSON.stringify(payment),
      signal: controller.signal,
      keepalive: true,
    });
    if (response.status === 204) {
      return toggleExpensePaidOptimisticAction({ ...payment, snapshot: undefined, returnTo });
    }
    const body = response.headers.get("content-type")?.includes("application/json")
      ? await response.json().catch((error) => {
        if (error instanceof SyntaxError) return null;
        throw error;
      }) : null;
    return readPaymentReceipt(response.status, body);
  } catch (error) {
    if (controller.signal.aborted) {
      return { ok: false, message: "Inget svar från servern. Kontrollera statusen innan du försöker igen." };
    }
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

// Keep pending writes above the filtered rows. A paid item can disappear from
// the unpaid view immediately, but its queue and any error must survive.
function useExpensePayments(monthId: string, returnTo: string) {
  const router = useRouter();
  const { rows, originals, stale } = useMonthExpenses();
  const { queues, updates, publish } = usePaymentFeedback();

  const togglePaid = useCallback(async (expense: ExpenseRow, target: PaymentTarget) => {
    const { id } = expense;
    let error: string | undefined;
    const show = (queue: PaymentQueue, stalled = false) => {
      const pending = queue.changes.length > 0;
      if (pending) queues.current.set(id, queue);
      else queues.current.delete(id);
      publish(id, {
        path: returnTo.split("?")[0],
        error: stalled ? `${expense.name} – Inget svar ännu. Du kan kontrollera statusen i en ny flik.` : error,
        stalled,
        status: projectedPayment(queue),
        sourceUpdatedAt: (originals.get(id) ?? expense).updatedAt.getTime(),
        pending,
      });
    };

    const previous = queues.current.get(id);
    let queue = queuePaymentToggle(previous ?? { confirmed: expense, changes: [] }, target, new Date());
    show(queue);
    if (previous) return;

    while (queue.changes.length) {
      const change = queue.changes[0];
      // Next server actions cannot be aborted. Keep a late receipt authoritative
      // and prevent more taps on this row until the outcome is known.
      const watchdog = window.setTimeout(() => {
        const current = queues.current.get(id);
        if (current) show(current, true);
      }, 16_000);
      const result = await saveWithRetry(() => savePayment({
        monthId,
        expenseId: id,
        expected: {
          name: expense.name,
          payerType: expense.payerType,
          amount: getExpensePart(expense, change.target).amount,
        },
        nextPaidState: change.paid ? "paid" : "unpaid",
        snapshot: expense.annualBudgetItem ? undefined : paymentSnapshot(expense, queue.confirmed),
        expectedPaidAt: paymentTimestamp(queue.confirmed, change.target),
        targetPayerType: change.target === "FULL" ? undefined : change.target,
        returnTo,
      })).finally(() => window.clearTimeout(watchdog));
      const latest = queues.current.get(id) ?? queue;
      if (!result.ok) {
        error = `${expense.name} – ${result.message}`;
        show({ confirmed: latest.confirmed, changes: [] });
        router.refresh();
        break;
      }
      const confirmed = confirmPayment(latest, {
        updatedAt: result.updatedAt ? new Date(result.updatedAt) : undefined,
        isPaid: result.isPaid,
        paidAt: result.paidAt ? new Date(result.paidAt) : null,
        firstPersonPaidAt: result.firstPersonPaidAt ? new Date(result.firstPersonPaidAt) : null,
        secondPersonPaidAt: result.secondPersonPaidAt ? new Date(result.secondPersonPaidAt) : null,
        swishId: result.swishId,
      }, result.changed);
      if (confirmed.needsReview) {
        error = `${expense.name} – Betalningen har ändrats. Kontrollera statusen innan du ändrar den igen.`;
      }
      queue = confirmed;
      show(queue);
    }
  }, [monthId, returnTo, router, queues, publish, originals]);

  const saving = stale.size > 0 || rows.some((row) => updates.get(row.id)?.pending);
  return { rows, originals, updates, stale, saving, togglePaid };
}

function SwishIdForm({
  locked, pending, ready, error, onEdit, onSave,
}: {
  locked: boolean;
  pending: boolean;
  ready: boolean;
  error: string | null;
  onEdit: () => void;
  onSave: (id: string) => void;
}) {
  // Keep typing local, independent of the number of expense rows.
  const [swishId, setSwishId] = useState("");
  const canSave = ready && !pending && !locked && Boolean(swishId.trim());
  return (
    <form
      className="mt-3 grid gap-2 sm:grid-cols-2 sm:items-end"
      onSubmit={(event) => {
        event.preventDefault();
        if (canSave) onSave(swishId);
      }}
    >
      <label>
        <span className="mb-1.5 block text-sm font-medium">Swish-ID</span>
        <input
          value={swishId}
          onChange={(event) => {
            setSwishId(event.target.value);
            if (error) onEdit();
          }}
          placeholder="SWISH-2026-001"
          disabled={pending || locked}
          maxLength={64}
          autoComplete="off"
          required
        />
      </label>
      <button
        type="submit"
        aria-busy={pending}
        disabled={!canSave}
        className="action-button action-primary min-h-12 w-full"
      >
        {pending ? "Markerar..." : "Markera valda som klara"}
      </button>
      {error ? <p role="alert" className="text-sm font-medium text-[var(--color-danger)] sm:col-span-2">{error}</p> : null}
    </form>
  );
}

// Search and selection always use every matching row. Defer the controls for
// off-screen rows until they approach the viewport, with a keyboard fallback.
const initialRows = 6;
const batchSize = 10;

function useVisibleRowLimit(count: number) {
  const [limit, setLimit] = useState(initialRows);
  const more = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const button = more.current;
    if (!button || count <= limit || !("IntersectionObserver" in window)) return;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting || document.activeElement === button) return;
      observer.disconnect();
      setLimit((previous) => previous + batchSize);
    }, { rootMargin: "0px 0px 240px" });
    observer.observe(button);
    return () => observer.disconnect();
  }, [count, limit]);
  return { limit, more, showAll: () => setLimit(count) };
}

export function ExpenseList({
  addExpense,
  monthId,
  returnTo,
  isLocked,
  memberOptions,
  currentUserPayerType,
  annualBudgetOptions,
  payerLabels,
  currentFilters,
  categories,
  quickFilters,
}: ExpenseListProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const { rows: expenses, originals, updates, stale, saving, togglePaid } = useExpensePayments(monthId, returnTo);
  const [filters, setFilters] = useState<ExpenseFilters>(() => ({
    ...defaultFilters,
    status: quickFilters.some((option) => option.status === currentFilters.status) ? currentFilters.status : "all",
    type: typeOptions.some(([type]) => type === currentFilters.type) ? currentFilters.type : "all",
    category: categories.includes(currentFilters.category) ? currentFilters.category : "all",
  }));
  const [selectionMode, setSelectionMode] = useState(false);
  const [parts, setParts] = useState<SelectedPart[]>([]);
  const [settleError, setSettleError] = useState<string | null>(null);
  const [settleNotice, setSettleNotice] = useState<string | null>(null);
  const selectionStart = useRef<HTMLDivElement>(null);

  const visible = useMemo(() => filterExpenses(expenses, filters), [expenses, filters]);
  const count = `${visible.length} av ${expenses.length} ${expenses.length === 1 ? "post" : "poster"}`;
  const { limit, more, showAll } = useVisibleRowLimit(visible.length);
  const review = useMemo(() => reviewSwishSelection(parts, expenses, visible), [parts, expenses, visible]);
  const canStartSelection = !isLocked && !saving && visible.some((expense) => !expense.isPaid);
  const advanced = filters.type !== "all" || filters.category !== "all";
  const filtered = advanced || filters.status !== "all" || filters.payers.length > 0 || Boolean(filters.search);

  function changeFilters(change: Partial<ExpenseFilters>) {
    setFilters((previous) => ({ ...previous, ...change }));
  }

  function togglePayer(payer: PersonSlot) {
    const { payers } = filters;
    changeFilters({ payers: payers.includes(payer) ? payers.filter((item) => item !== payer) : [...payers, payer] });
  }

  function toggleSelectionMode() {
    setSelectionMode(!selectionMode);
    setParts([]);
    setSettleError(null);
    setSettleNotice(null);
  }

  const toggleSelect = useCallback((part: SelectedPart) => {
    setParts((current) => togglePart(current, part));
    setSettleError(null);
  }, []);

  function settleSelectedExpenses(swishId: string) {
    if (!review.canSettle || isPending || isLocked) return;
    setSettleError(null);
    const selections = parts.map(({ expenseId, target, ...expected }) => ({
      expenseId,
      expected,
      targetPayerType: target === "FULL" ? undefined : target,
    }));
    startTransition(async () => {
      const result = await saveWithRetry(() => settleExpensesWithSwishAction({
        monthId, selections, swishId, returnTo,
      }));
      if (!result.ok) {
        setSettleError(result.message);
        router.refresh();
        return;
      }

      setSelectionMode(false);
      setParts([]);
      const count = result.count === 1 ? "1 del" : `${result.count} delar`;
      setSettleNotice(`Swish ${result.swishId} sparades för ${count} · ${formatCurrency(result.totalAmount)}`);
    });
  }

  return (
    <section className="grid min-w-0 gap-3">
      <div className="app-panel min-w-0 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-lg font-semibold tracking-[-0.03em]">Utgifter</h2>
            <p className="text-xs tabular-nums text-[var(--color-muted)]" role="status">
              {count}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {selectionMode || (!isLocked && expenses.length > 0) ? (
              <button
                type="button"
                onClick={toggleSelectionMode}
                disabled={isPending || (!selectionMode && !canStartSelection)}
                aria-pressed={selectionMode}
                className={`action-button min-h-10 max-sm:!px-2.5 ${selectionMode ? "action-primary" : "action-secondary"}`}
              >
                {selectionMode ? "Avsluta" : "Välj flera"}
              </button>
            ) : null}
            {expenses.length > 0 ? (
              <ModalLauncher
                title="Filter"
                triggerLabel="Filtrera utgifter"
                description="Justera vilka utgifter som visas."
                trigger={(
                  <span className="icon-action-button relative">
                    <SlidersHorizontal className="h-4 w-4" />
                    {advanced ? <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-[var(--color-ink)]" /> : null}
                  </span>
                )}
              >
                <form method="dialog" className="grid gap-3">
                  <label>
                    <span className="mb-1.5 block text-sm font-medium">Status</span>
                    <select value={filters.status} onChange={(event) => changeFilters({ status: event.target.value })}>
                      {quickFilters.map(({ status, label }) => <option key={status} value={status}>{label}</option>)}
                    </select>
                  </label>
                  <label>
                    <span className="mb-1.5 block text-sm font-medium">Typ</span>
                    <select value={filters.type} onChange={(event) => changeFilters({ type: event.target.value })}>
                      {typeOptions.map(([type, label]) => <option key={type} value={type}>{label}</option>)}
                    </select>
                  </label>
                  <label>
                    <span className="mb-1.5 block text-sm font-medium">Kategori</span>
                    <select value={filters.category} onChange={(event) => changeFilters({ category: event.target.value })}>
                      <option value="all">Alla kategorier</option>
                      {categories.map((category) => <option key={category} value={category}>{category}</option>)}
                    </select>
                  </label>
                  <p role="status" className="text-xs text-[var(--color-muted)]">
                    {visible.length} av {expenses.length} {expenses.length === 1 ? "post" : "poster"} matchar.
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    <button type="button" className="action-button action-secondary" disabled={!filtered} onClick={() => setFilters(defaultFilters)}>
                      Rensa
                    </button>
                    <button type="submit" className="action-button action-primary !px-2">Visa resultat</button>
                  </div>
                </form>
              </ModalLauncher>
            ) : null}
            {!selectionMode && addExpense}
          </div>
        </div>

        {expenses.length > 0 ? (
          <>
            <label className="relative mt-3 block">
              <span className="sr-only">Sök utgifter på namn eller kategori</span>
              <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--color-muted)]" />
              <input
                type="search"
                placeholder="Namn eller kategori"
                value={filters.search}
                onChange={(event) => changeFilters({ search: event.target.value })}
                className="!py-2.5 !pl-10"
                autoComplete="off"
              />
            </label>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <div role="group" aria-label="Betalstatus" className="flex max-w-full flex-wrap gap-1">
                {quickFilters.map(({ status, label }) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => changeFilters({ status })}
                    aria-pressed={filters.status === status}
                    className="min-h-10 rounded-full bg-[var(--color-elevated)] px-3 text-sm font-medium text-[var(--color-muted)] aria-pressed:bg-[var(--color-accent-strong)] aria-pressed:text-[#09090b]"
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div role="group" aria-label="Betalas av" className="flex min-w-0 flex-wrap gap-1 sm:ml-auto">
                {memberOptions.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => togglePayer(option.value)}
                    aria-pressed={filters.payers.includes(option.value)}
                    className="min-h-10 max-w-full truncate rounded-full border border-[var(--color-line)] px-3 text-sm font-medium text-[var(--color-muted)] aria-pressed:bg-[var(--color-accent-strong)] aria-pressed:text-[#09090b]"
                  >
                    <span
                      aria-hidden
                      className={`mr-1.5 inline-block h-2 w-2 rounded-full border border-black/15 ${option.value === "FIRST_PERSON" ? "bg-[var(--color-mint)]" : "bg-[var(--color-lilac)]"}`}
                    />
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </>
        ) : null}

        {filtered ? (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs">
            {filters.type !== "all" ? <span>{typeOptions.find(([type]) => type === filters.type)?.[1]}</span> : null}
            {filters.category !== "all" ? <span className="[overflow-wrap:anywhere]">{filters.category}</span> : null}
            <button type="button" className="min-h-10 font-medium underline underline-offset-4" onClick={() => setFilters(defaultFilters)}>
              Rensa alla filter
            </button>
          </div>
        ) : null}

        {settleNotice ? (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-sm font-medium text-[#86efac]">
            <p role="status" className="min-w-0 [overflow-wrap:anywhere]">{settleNotice}</p>
            <button type="button" onClick={() => setSettleNotice(null)} aria-label="Stäng Swish-bekräftelsen" className="icon-action-button">
              <X className="h-4 w-4" />
            </button>
          </div>
        ) : null}

        {selectionMode ? (
          <div
            className="mt-4 scroll-mt-24 rounded-[18px] border border-[var(--color-line)] bg-[var(--color-elevated)] px-3.5 py-3"
            ref={selectionStart}
            tabIndex={-1}
          >
            <h3 className="text-sm font-semibold">Markera med Swish-ID</h3>
            <p className="mt-1 text-xs leading-relaxed text-[var(--color-muted)]">
              Välj utgifter eller andelar i listan. Spara sedan ID:t från Swish. Inga pengar skickas här.
            </p>
            {parts.length > 0 ? (
              <ul className="mt-2 grid max-h-48 gap-1 overflow-y-auto">
                {review.items.map(({ part, changed }) => (
                  <li key={`${part.expenseId}-${part.target}`} className="flex flex-wrap items-center justify-between gap-1 border-b border-[var(--color-line)] py-1 text-xs">
                    <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                      {part.name} · {payerLabels[part.target === "FULL" ? part.payerType : part.target]}
                      {changed ? <span className="block text-[var(--color-danger)]">Ändrad eller inte längre tillgänglig</span> : null}
                    </div>
                    <span className="font-medium tabular-nums">{formatCurrency(part.amount)}</span>
                    <button
                      type="button"
                      aria-label={`Ta bort ${part.name} för ${payerLabels[part.target === "FULL" ? part.payerType : part.target]} från urvalet`}
                      onClick={() => toggleSelect(part)}
                      disabled={isPending}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[var(--color-muted)] hover:bg-white/5"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2" role="status">
              <p className="text-sm text-[var(--color-muted)]">{parts.length === 1 ? "1 vald del" : `${parts.length} valda delar`}</p>
              <p className="text-base font-semibold tabular-nums">Totalt {formatCurrency(review.total)}</p>
            </div>
            {review.hidden > 0 ? (
              <p role="status" className="mt-2 text-sm text-[var(--color-warning)]">
                {review.hidden} av dina val döljs av filter.{" "}
                <button className="min-h-10 font-semibold underline underline-offset-4" type="button" onClick={() => setFilters(defaultFilters)}>
                  Visa alla före registrering
                </button>
              </p>
            ) : null}
            {review.invalid > 0 && !isPending ? (
              <p role="alert" className="mt-2 text-sm text-[var(--color-danger)]">
                Ta bort ändrade poster från urvalet och kontrollera beloppen.
              </p>
            ) : null}
            <SwishIdForm
              locked={isLocked}
              pending={isPending}
              ready={review.canSettle}
              error={settleError}
              onEdit={() => setSettleError(null)}
              onSave={settleSelectedExpenses}
            />
          </div>
        ) : null}
      </div>

      {visible.length > 0 ? (
        <div className="grid min-w-0 gap-2">
          {visible.slice(0, limit).map((expense) => (
            <ExpenseItem
              key={expense.id}
              expense={originals.get(expense.id) ?? expense}
              payment={stale.has(expense.id) ? undefined : updates.get(expense.id)}
              monthId={monthId}
              returnTo={returnTo}
              isLocked={isLocked || stale.has(expense.id) || Boolean(updates.get(expense.id)?.stalled)}
              payerLabels={payerLabels}
              memberOptions={memberOptions}
              currentUserPayerType={currentUserPayerType}
              annualBudgetOptions={annualBudgetOptions}
              selectionMode={selectionMode}
              selected={review.selected.get(expense.id)}
              isSaving={isPending || Boolean(updates.get(expense.id)?.pending)}
              onToggleSelect={toggleSelect}
              onTogglePaid={togglePaid}
            />
          ))}
          {limit < visible.length ? (
            <button type="button" ref={more} className="action-button action-secondary" onClick={showAll}>
              Visa alla {visible.length} utgifter
            </button>
          ) : null}
          {selectionMode && parts.length > 0 ? (
            <button
              type="button"
              className="action-button action-secondary mt-2 min-h-11"
              onClick={() => {
                selectionStart.current?.focus({ preventScroll: true });
                selectionStart.current?.scrollIntoView({ block: "start" });
              }}
            >
              Granska urvalet · {formatCurrency(review.total)}
            </button>
          ) : null}
        </div>
      ) : (
        <div className="app-panel px-4 py-6 text-center text-sm text-[var(--color-muted)]">
          {expenses.length > 0 ? (
            <p>Inga utgifter matchar din sökning eller dina filter.</p>
          ) : (
            <>
              <p className="font-medium text-[var(--color-ink)]">Inga utgifter den här månaden.</p>
              {!isLocked ? <p className="mt-1">Tryck på plus för att lägga till en utgift.</p> : null}
            </>
          )}
        </div>
      )}
    </section>
  );
}
