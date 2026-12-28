import { Copy, Pencil, Rocket, Trash2 } from "lucide-react";

import { AmountInput } from "@/components/amount-input";
import { FormStatusButton } from "@/components/form-status-button";
import { ModalLauncher } from "@/components/modal-launcher";
import { formatCurrency, formatEditableAmount } from "@/lib/money";
import {
  deleteScenarioExpenseAction,
  duplicateBudgetScenarioAction,
  promoteBudgetScenarioAction,
  renameBudgetScenarioAction,
  saveScenarioExpenseAction,
  updateBudgetScenarioNoteAction,
  updateScenarioSnapshotAction,
} from "@/server/actions/budget-scenario-actions";

type MemberOption = { userId: string; name: string; slot: "FIRST_PERSON" | "SECOND_PERSON" };
type ScenarioExpense = {
  id: string;
  name: string;
  amount: number;
  category: string;
  expenseType: "RECURRING" | "ONE_TIME";
  payerType: "FIRST_PERSON" | "SECOND_PERSON" | "SHARED";
  firstPersonSharePercent: number | null;
  isSystemGenerated: boolean;
  updatedAt: Date;
};

type ScenarioFormProps = { scenarioId: string; returnTo: string };

export function ScenarioExpenseForm({ scenarioId, returnTo, members, expense }: ScenarioFormProps & {
  members: MemberOption[];
  expense?: ScenarioExpense;
}) {
  const hasPartner = members.length === 2;
  const firstShare = expense?.payerType === "SHARED" ? expense.firstPersonSharePercent ?? 50 : 50;
  const payer = hasPartner && expense ? expense.payerType : "FIRST_PERSON";

  return (
    <form action={saveScenarioExpenseAction} className="grid gap-3">
      <input type="hidden" name="scenarioId" value={scenarioId} />
      <input type="hidden" name="expenseId" value={expense?.id ?? ""} />
      {expense ? <input type="hidden" name="expectedUpdatedAt" value={expense.updatedAt.toISOString()} /> : null}
      <input type="hidden" name="returnTo" value={returnTo} />
      <label>
        <span className="mb-1.5 block text-sm font-medium">Namn</span>
        <input name="name" defaultValue={expense?.name ?? ""} maxLength={120} required />
      </label>
      <div className="grid grid-cols-2 gap-2.5">
        <label>
          <span className="mb-1.5 block text-sm font-medium">Belopp</span>
          <AmountInput name="amount" defaultValue={expense ? formatEditableAmount(expense.amount) : ""} required />
        </label>
        <label>
          <span className="mb-1.5 block text-sm font-medium">Kategori</span>
          <input name="category" defaultValue={expense?.category ?? ""} maxLength={50} required />
        </label>
      </div>
      <div className="grid gap-2.5 sm:grid-cols-2">
        <label>
          <span className="mb-1.5 block text-sm font-medium">Typ</span>
          <select name="expenseType" defaultValue={expense?.expenseType ?? "ONE_TIME"}>
            <option value="ONE_TIME">Engångs</option>
            <option value="RECURRING">Återkommande</option>
          </select>
        </label>
        <label>
          <span className="mb-1.5 block text-sm font-medium">Person</span>
          <select name="payerType" defaultValue={payer}>
            {members.map((member) => <option key={member.userId} value={member.slot}>{member.name}</option>)}
            {hasPartner ? <option value="SHARED">Båda, {firstShare}/{100 - firstShare}</option> : null}
          </select>
        </label>
      </div>
      {hasPartner && firstShare !== 50 ? (
        <p className="muted">
          Vid delning betalar {members[0].name} {firstShare} % och {members[1].name} {100 - firstShare} %.
        </p>
      ) : null}
      {expense?.isSystemGenerated ? (
        <p className="muted">Ändringen gäller bara i testbudgeten. En ny riktig månad använder den aktuella planen.</p>
      ) : null}
      <FormStatusButton className="action-primary mt-1 w-full justify-center" pendingLabel="Sparar...">
        {expense ? "Spara ändring" : "Lägg till utgift"}
      </FormStatusButton>
    </form>
  );
}

export function ScenarioIncomeForms({ scenarioId, returnTo, snapshots }: ScenarioFormProps & {
  snapshots: Array<{ userId: string; incomeAmount: number; carryOverAmount: number; updatedAt: Date | null; user: { name: string } }>;
}) {
  return (
    <section className="grid gap-3 lg:grid-cols-2" aria-label="Inkomst och saldo in">
      {snapshots.map((snapshot) => (
        <form key={`${snapshot.userId}:${snapshot.updatedAt?.toISOString()}`} aria-label={`Inkomst för ${snapshot.user.name}`} action={updateScenarioSnapshotAction} className="app-panel px-4 py-4">
          <input type="hidden" name="scenarioId" value={scenarioId} />
          <input type="hidden" name="userId" value={snapshot.userId} />
          <input type="hidden" name="expectedUpdatedAt" value={snapshot.updatedAt?.toISOString() ?? ""} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <h3 className="font-semibold">{snapshot.user.name}</h3>
          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <label>
              <span className="mb-1.5 block text-sm font-medium">Inkomst</span>
              <AmountInput name="incomeAmount" defaultValue={formatEditableAmount(snapshot.incomeAmount)} />
            </label>
            <label>
              <span className="mb-1.5 block text-sm font-medium">Saldo in</span>
              <AmountInput name="carryOverAmount" defaultValue={formatEditableAmount(snapshot.carryOverAmount)} />
            </label>
          </div>
          <div className="mt-3 flex justify-end">
            <FormStatusButton className="action-secondary" pendingLabel="Sparar...">Spara</FormStatusButton>
          </div>
        </form>
      ))}
    </section>
  );
}

export function ScenarioNotesForm({ scenarioId, note, returnTo, version }: ScenarioFormProps & { note: string | null; version: string }) {
  return (
    <form key={version} action={updateBudgetScenarioNoteAction} className="app-panel px-4 py-4">
      <input type="hidden" name="scenarioId" value={scenarioId} />
      <input type="hidden" name="expectedUpdatedAt" value={version} />
      <input type="hidden" name="returnTo" value={returnTo} />
      <label>
        <span className="eyebrow-label">Anteckning för testbudgeten</span>
        <textarea name="note" rows={5} maxLength={2000} defaultValue={note ?? ""} className="mt-3 min-h-36" placeholder="Vad testar ni i scenariot?" />
      </label>
      <div className="mt-3 flex justify-end">
        <FormStatusButton className="action-secondary" pendingLabel="Sparar...">Spara</FormStatusButton>
      </div>
    </form>
  );
}

export function ScenarioManagement({ scenarioId, name, referenceMonthKey, returnTo, version }: ScenarioFormProps & {
  name: string;
  referenceMonthKey: string;
  version: string;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <ModalLauncher title="Byt namn" trigger={<span className="icon-action-button"><Pencil className="h-4 w-4" /></span>}>
        <form action={renameBudgetScenarioAction} className="grid gap-3">
          <input type="hidden" name="scenarioId" value={scenarioId} />
          <input type="hidden" name="expectedUpdatedAt" value={version} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <label>
            <span className="mb-1.5 block text-sm font-medium">Testbudgetens namn</span>
            <input name="name" defaultValue={name} maxLength={120} required />
          </label>
          <FormStatusButton className="action-primary justify-center">Spara namn</FormStatusButton>
        </form>
      </ModalLauncher>
      <form action={duplicateBudgetScenarioAction}>
        <input type="hidden" name="scenarioId" value={scenarioId} />
        <FormStatusButton className="icon-action-button" pendingLabel="" title="Duplicera" aria-label="Duplicera">
          <Copy className="h-4 w-4" />
        </FormStatusButton>
      </form>
      <ModalLauncher
        title="Skapa riktig månad"
        description="Välj en månad som inte finns än. Automatiska lån och årssparanden hämtas från aktuella planer."
        trigger={<span className="icon-action-button action-primary"><Rocket className="h-4 w-4" /></span>}
      >
        <form action={promoteBudgetScenarioAction} className="grid gap-3">
          <input type="hidden" name="scenarioId" value={scenarioId} />
          <input type="hidden" name="expectedUpdatedAt" value={version} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <label>
            <span className="mb-1.5 block text-sm font-medium">Ny månad</span>
            <input type="month" name="targetMonthKey" defaultValue={referenceMonthKey} required />
          </label>
          <FormStatusButton className="action-primary justify-center" pendingLabel="Skapar...">Skapa månad</FormStatusButton>
        </form>
      </ModalLauncher>
    </div>
  );
}

export function ScenarioExpenseActions({ scenarioId, returnTo, members, expense }: ScenarioFormProps & {
  members: MemberOption[];
  expense: ScenarioExpense;
}) {
  return (
    <div className="flex items-center gap-1">
      <ModalLauncher
        title="Redigera utgift"
        triggerLabel={`Redigera ${expense.name}`}
        trigger={<span className="icon-action-button"><Pencil className="h-4 w-4" /></span>}
      >
        <ScenarioExpenseForm scenarioId={scenarioId} returnTo={returnTo} members={members} expense={expense} />
      </ModalLauncher>
      <ModalLauncher
        title="Ta bort testutgiften?"
        description={`${expense.name} · ${formatCurrency(expense.amount)}`}
        triggerLabel={`Ta bort ${expense.name}`}
        triggerClassName="icon-action-button icon-action-danger"
        trigger={<Trash2 className="h-4 w-4" aria-hidden />}
        dialogClassName="sm:max-w-sm"
      >
        <p className="muted">Bara testbudgeten påverkas. Det går inte att ångra.</p>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <form method="dialog">
            <button className="action-button action-secondary w-full">Avbryt</button>
          </form>
          <form action={deleteScenarioExpenseAction}>
            <input type="hidden" name="scenarioId" value={scenarioId} />
            <input type="hidden" name="expenseId" value={expense.id} />
            <input type="hidden" name="expectedUpdatedAt" value={expense.updatedAt.toISOString()} />
            <input type="hidden" name="returnTo" value={returnTo} />
            <FormStatusButton className="action-danger w-full" pendingLabel="Tar bort…">Ta bort</FormStatusButton>
          </form>
        </div>
      </ModalLauncher>
    </div>
  );
}
