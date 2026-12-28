import { House, Users } from "lucide-react";

import { FormStatusButton } from "@/components/form-status-button";
import { createHouseholdAction, joinHouseholdAction } from "@/server/actions/household-actions";

export function HouseholdSetupCard({ inviteCode }: { inviteCode?: string }) {
  const create = (
    <form key="create" action={createHouseholdAction} className="app-panel flex flex-col gap-4 px-5 py-5">
      <div className="flex-1">
        <House aria-hidden className="mb-3 h-5 w-5 text-[var(--color-mint)]" />
        <h3 className="section-title">Nytt hushåll</h3>
        <p className="muted mt-2">Börja på egen hand och bjud in den andra personen när du vill.</p>
      </div>
      <label>
        <span className="mb-2 block text-sm font-medium">Hushållets namn</span>
        <input name="name" minLength={2} placeholder="Till exempel Hemma hos oss" required />
      </label>
      <FormStatusButton className={inviteCode ? "action-secondary w-full" : "action-primary w-full"} pendingLabel="Skapar hushåll…">
        Skapa hushåll
      </FormStatusButton>
    </form>
  );
  const join = (
    <form key="join" action={joinHouseholdAction} className="app-panel flex flex-col gap-4 px-5 py-5">
      <div className="flex-1">
        <Users aria-hidden className="mb-3 h-5 w-5 text-[var(--color-lilac)]" />
        <h3 className="section-title">Har du fått en inbjudan?</h3>
        <p className="muted mt-2">Ange koden du har fått för att dela budgeten med den andra personen.</p>
      </div>
      <label>
        <span className="mb-2 block text-sm font-medium">Inbjudningskod</span>
        <input name="code" defaultValue={inviteCode} maxLength={32} autoComplete="off" autoCapitalize="characters" spellCheck={false} minLength={4} placeholder="Till exempel 3FA9C1D0" required />
      </label>
      <FormStatusButton className={inviteCode ? "action-primary w-full" : "action-secondary w-full"} pendingLabel="Går med…">
        Gå med i hushåll
      </FormStatusButton>
    </form>
  );

  return (
    <section>
      <h2 className="text-xl font-semibold tracking-tight">Kom igång med er budget</h2>
      <p className="muted mt-2">Skapa ett nytt hushåll eller gå med i ett som redan finns.</p>
      <div className="mt-5 grid items-stretch gap-4 md:grid-cols-2">
        {inviteCode ? [join, create] : [create, join]}
      </div>
    </section>
  );
}
