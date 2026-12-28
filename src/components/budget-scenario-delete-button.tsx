import { Trash2 } from "lucide-react";

import { FormStatusButton } from "@/components/form-status-button";
import { ModalLauncher } from "@/components/modal-launcher";
import { deleteBudgetScenarioAction } from "@/server/actions/budget-scenario-actions";

export function BudgetScenarioDeleteButton({ scenarioId, name, version, returnTo }: {
  scenarioId: string;
  name: string;
  version: string;
  returnTo: string;
}) {
  return (
    <ModalLauncher
      title="Ta bort testbudgeten?"
      description={name}
      triggerLabel="Ta bort testbudget"
      triggerClassName="icon-action-button icon-action-danger"
      trigger={<Trash2 className="h-4 w-4" aria-hidden />}
      dialogClassName="sm:max-w-sm"
    >
      <p className="muted">
        Alla belopp och anteckningar i testbudgeten tas bort. Dina riktiga månader finns kvar.
        Det går inte att ångra.
      </p>
      <div className="mt-4 grid gap-2 sm:grid-cols-[auto_1fr]">
        <form method="dialog">
          <button className="action-button action-secondary w-full">Avbryt</button>
        </form>
        <form action={deleteBudgetScenarioAction}>
          <input type="hidden" name="scenarioId" value={scenarioId} />
          <input type="hidden" name="expectedUpdatedAt" value={version} />
          <input type="hidden" name="returnTo" value={returnTo} />
          <FormStatusButton className="action-danger w-full" pendingLabel="Tar bort…">Ta bort testbudget</FormStatusButton>
        </form>
      </div>
    </ModalLauncher>
  );
}
