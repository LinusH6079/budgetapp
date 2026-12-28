import { FormStatusButton } from "@/components/form-status-button";
import { InviteLink } from "@/components/invite-link";
import { createInviteAction } from "@/server/actions/household-actions";

type InviteCardProps = {
  inviteCode?: string;
  expiresLabel?: string;
};

function inviteHref(code: string) {
  const path = `/register?invite=${encodeURIComponent(code)}`;
  const configured = process.env.APP_URL;
  if (!configured || !URL.canParse(configured)) return path;
  const url = new URL(configured);
  return ["http:", "https:"].includes(url.protocol) ? url.origin + path : path;
}

export function InviteCard({ inviteCode, expiresLabel }: InviteCardProps) {
  return (
    <section className="app-panel px-4 py-4 sm:px-5">
      <h2 className="section-title">Bjud in en person</h2>
      <p className="muted mt-1">Dela koden eller länken med den som ska ha tillgång till er budget.</p>
      {inviteCode ? (
        <div className="mt-4 grid gap-4">
          <div className="rounded-2xl bg-[var(--color-elevated)] px-4 py-3.5">
            <p className="eyebrow-label">Inbjudningskod</p>
            <p className="mt-2 select-all font-mono text-2xl font-semibold tracking-[0.08em]">{inviteCode}</p>
            {expiresLabel ? <p className="muted mt-2">Giltig till {expiresLabel}</p> : null}
          </div>
          <InviteLink key={inviteCode} href={inviteHref(inviteCode)} />
          <p className="muted">Äldre koder gäller tills de går ut eller hushållet är fullt.</p>
        </div>
      ) : null}
      <form action={createInviteAction} className="mt-4">
        <FormStatusButton className={inviteCode ? "action-secondary" : "action-primary"} pendingLabel="Skapar…">
          {inviteCode ? "Skapa ny kod" : "Skapa inbjudan"}
        </FormStatusButton>
      </form>
    </section>
  );
}
