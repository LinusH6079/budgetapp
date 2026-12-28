import { ExportImportCard } from "@/components/export-import-card";
import { FlashMessage } from "@/components/flash-message";
import { HouseholdSetupCard } from "@/components/household-setup-card";
import { InviteCard } from "@/components/invite-card";
import { PendingLink } from "@/components/pending-link";
import { SwishHistoryList } from "@/components/swish-history-list";
import { db } from "@/lib/db";
import { formatMonthLabel } from "@/lib/date";
import { formatCurrency } from "@/lib/money";
import { requireUser } from "@/lib/session";
import { swishSearchSchema } from "@/lib/validations";
import {
  getExpensesBySwishIdForUser,
  getSwishHistoryForUser,
} from "@/server/services/expenses";
import { getHouseholdForUser, mapMembersToSlots } from "@/server/services/households";

export const metadata = { title: "Hushåll" };

type HouseholdPageProps = {
  searchParams: Promise<{
    notice?: string;
    error?: string;
    swishId?: string;
    invite?: string;
  }>;
};

export default async function HouseholdPage({ searchParams }: HouseholdPageProps) {
  const user = await requireUser();
  const household = await getHouseholdForUser(user.id);
  const { notice, error, swishId, invite } = await searchParams;
  const inviteCode = typeof invite === "string" && invite.length <= 32 ? invite : undefined;

  if (!household) {
    return (
      <div className="viewport-page">
        <FlashMessage notice={notice} error={error} />
        <HouseholdSetupCard inviteCode={inviteCode} />
      </div>
    );
  }

  const members = mapMembersToSlots(household);
  const memberNameBySlot = new Map(
    members.map((member) => [member.slot, member.name]),
  );
  const parsedSwishSearch = swishId ? swishSearchSchema.safeParse({ swishId }) : null;
  const canInvite = members.length < 2;
  const [latestInvite, swishHistory, swishSearchResult] = await Promise.all([
    canInvite ? db.householdInvite.findFirst({
      where: {
        householdId: household.id,
        usedAt: null,
        expiresAt: {
          gt: new Date(),
        },
      },
      orderBy: {
        createdAt: "desc",
      },
      select: { code: true, expiresAt: true },
    }) : null,
    getSwishHistoryForUser(user.id),
    parsedSwishSearch?.success
      ? getExpensesBySwishIdForUser({
          actorUserId: user.id,
          swishId: parsedSwishSearch.data.swishId,
        })
      : Promise.resolve(null),
  ]);

  return (
    <div className="viewport-page">
      <FlashMessage notice={notice} error={error} />
      {inviteCode ? <p className="muted" role="status">Du tillhör redan ett hushåll. En inbjudan kan bara användas av någon som saknar ett hushåll.</p> : null}
      <section className="app-panel px-4 py-4 sm:px-5">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold tracking-[-0.03em]">{household.name}</h2>
            <p className="muted mt-1">{canInvite ? "Plats för en till" : "Båda platserna är fyllda"}</p>
          </div>
          <span className="text-sm text-[var(--color-muted)]">{members.length}/2</span>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {members.map((member) => (
            <div key={member.userId} className="surface-card content-auto">
              <p className="text-xs uppercase tracking-[0.16em] text-[var(--color-muted)]">
                {member.slot === "FIRST_PERSON" ? "Person 1" : "Person 2"}
              </p>
              <h3 className="mt-2 font-semibold">{member.name}</h3>
              <p className="muted mt-1">{member.email}</p>
            </div>
          ))}

        </div>
      </section>

      {canInvite ? (
        <InviteCard
          inviteCode={latestInvite?.code}
          expiresLabel={latestInvite?.expiresAt.toLocaleString("sv-SE", { timeZone: "Europe/Stockholm" })}
        />
      ) : null}

      <section id="swish-historik" className="app-panel px-4 py-4 sm:px-5">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="eyebrow-label">Swish-historik</p>
            <h2 className="mt-2 text-lg font-semibold tracking-[-0.03em]">Sparade Swish-ID:n</h2>
          </div>
          <span className="pb-0.5 text-sm text-[var(--color-muted)]">{swishHistory.length}</span>
        </div>

        <SwishHistoryList items={swishHistory} selectedId={parsedSwishSearch?.data?.swishId} />
        {parsedSwishSearch && !parsedSwishSearch.success ? (
          <p role="alert" className="mt-3 text-sm text-[var(--color-danger)]">Ogiltigt Swish-ID. Sök bland sparade ID:n ovan.</p>
        ) : null}

        {swishSearchResult ? (
          <div id="swish-resultat" tabIndex={-1} className="mt-4 rounded-[18px] border border-[var(--color-line)] bg-[var(--color-elevated)] px-4 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold [overflow-wrap:anywhere]">Swish {swishSearchResult.swishId}</h3>
                <p className="mt-1 text-[12px] text-[var(--color-muted)]">
                  {swishSearchResult.expenses.length} {swishSearchResult.expenses.length === 1 ? "utgift" : "utgifter"}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-base font-semibold tabular-nums">{formatCurrency(swishSearchResult.totalAmount)}</p>
                <PendingLink
                  href="/app/household#swish-historik"
                  aria-label="Stäng Swish-detaljer"
                  className="action-button action-secondary"
                >
                  Stäng
                </PendingLink>
              </div>
            </div>

            <div className="mt-4 grid gap-2.5">
              {swishSearchResult.expenses.length > 0 ? (
                swishSearchResult.expenses.map((expense) => (
                  <div
                    key={expense.id}
                    className="rounded-[16px] border border-[var(--color-line)] bg-[rgba(255,255,255,0.02)] px-3.5 py-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold">{expense.name}</p>
                        <p className="mt-1 text-[12px] text-[var(--color-muted)]">
                          {formatMonthLabel(expense.budgetMonth.monthKey)} · {expense.category} ·{" "}
                          {expense.settlementPayerType === "SHARED"
                            ? "Båda"
                            : memberNameBySlot.get(expense.settlementPayerType) ??
                              "Person"}
                        </p>
                      </div>
                      <p className="shrink-0 text-sm font-semibold">
                        {formatCurrency(expense.settlementAmount)}
                      </p>
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-[var(--color-muted)]">Ingen utgift hittades för det ID:t.</p>
              )}
            </div>
          </div>
        ) : null}
      </section>
      <ExportImportCard householdId={household.id} exportUrl="/api/export" returnTo="/app/household" />
    </div>
  );
}
