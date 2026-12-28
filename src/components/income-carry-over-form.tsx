import { AmountInput } from "@/components/amount-input";
import { FormStatusButton } from "@/components/form-status-button";
import { formatEditableAmount, formatCurrency } from "@/lib/money";
import { updateSnapshotAction } from "@/server/actions/month-actions";

type IncomeCarryOverFormProps = {
  monthId: string;
  returnTo: string;
  isLocked: boolean;
  personSnapshots: Array<{
    userId: string;
    incomeAmount: number;
    carryOverAmount: number;
    updatedAt: Date | null;
    user: {
      name: string;
    };
  }>;
};

export function IncomeCarryOverForm({
  monthId,
  returnTo,
  isLocked,
  personSnapshots,
}: IncomeCarryOverFormProps) {
  return (
    <section className="app-panel px-4 py-4 sm:px-5">
      <div className="px-1">
        <p className="eyebrow-label">Personer</p>
        <h2 className="mt-2 text-lg font-semibold tracking-[-0.03em]">Inkomst och saldo in</h2>
      </div>

      <div className="mt-4 grid gap-3 lg:grid-cols-2">
        {personSnapshots.map((snapshot) => (
          <form key={snapshot.userId + (snapshot.updatedAt?.toISOString() ?? "")} action={updateSnapshotAction} className="surface-card px-4 py-4">
            <input type="hidden" name="monthId" value={monthId} />
            <input type="hidden" name="updatedAt" value={snapshot.updatedAt?.toISOString() ?? ""} />
            <input type="hidden" name="userId" value={snapshot.userId} />
            <input type="hidden" name="returnTo" value={returnTo} />

            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="font-semibold">{snapshot.user.name}</h3>
                <p className="mt-1 text-[13px] text-[var(--color-muted)]">
                  {snapshot.updatedAt
                    ? `Uppdaterad ${snapshot.updatedAt.toLocaleDateString("sv-SE", { timeZone: "Europe/Stockholm" })}`
                    : "Inga belopp sparade"}
                </p>
              </div>
            </div>

            <div className="mt-4 grid gap-3">
              <label className="block">
                <span className="mb-2 block text-sm font-medium">Inkomst</span>
                <AmountInput
                  name="incomeAmount"
                  defaultValue={formatEditableAmount(snapshot.incomeAmount)}
                  disabled={isLocked}
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-medium">Saldo in</span>
                <AmountInput
                  name="carryOverAmount"
                  defaultValue={formatEditableAmount(snapshot.carryOverAmount)}
                  disabled={isLocked}
                />
              </label>
            </div>

            <div className="mt-4 flex items-center justify-between gap-3">
              <p className="text-sm text-[var(--color-muted)]">
                Totalt {formatCurrency(snapshot.incomeAmount + snapshot.carryOverAmount)}
              </p>
              <FormStatusButton disabled={isLocked} className="action-secondary" pendingLabel="Sparar...">
                Spara
              </FormStatusButton>
            </div>
          </form>
        ))}
      </div>
    </section>
  );
}
