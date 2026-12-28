import { ChevronLeft, ChevronRight, Lock, LockOpen, Plus } from "lucide-react";

import { FlashMessage } from "@/components/flash-message";
import { CreateMonthForm } from "@/components/create-month-form";
import { HouseholdSetupCard } from "@/components/household-setup-card";
import { ModalLauncher } from "@/components/modal-launcher";
import { MonthOverflowActions } from "@/components/month-overflow-actions";
import { PendingLink } from "@/components/pending-link";
import { formatMonthLabel, getNextMonthKey } from "@/lib/date";
import { getBudgetMonthKeyForPayCycle } from "@/lib/pay-cycle";
import { requireUser } from "@/lib/session";
import { getMonthsForUser } from "@/server/services/budget-months";
import { getHouseholdForUser } from "@/server/services/households";

export const metadata = { title: "Månader" };
const MONTHS_PER_PAGE = 8;

type MonthsPageProps = {
  searchParams: Promise<{ notice?: string; error?: string; page?: string; new?: string }>;
};

function pageHref(page: number) {
  return page <= 1 ? "/app/months" : `/app/months?page=${page}`;
}

export default async function MonthsPage({ searchParams }: MonthsPageProps) {
  const user = await requireUser();
  const [household, months, params] = await Promise.all([
    getHouseholdForUser(user.id),
    getMonthsForUser(user.id),
    searchParams,
  ]);
  const message = <FlashMessage notice={params.notice} error={params.error} />;
  if (!household) {
    return <div className="viewport-page">{message}<HouseholdSetupCard /></div>;
  }

  const activeKey = getBudgetMonthKeyForPayCycle();
  const activeIndex = months.findIndex((month) => month.monthKey === activeKey);
  const addActive = params.new === "active" && activeIndex === -1;
  const suggestedKey = addActive || !months.length ? activeKey : getNextMonthKey(months[0].monthKey);
  const pageCount = Math.max(1, Math.ceil(months.length / MONTHS_PER_PAGE));
  const page = Math.min(pageCount, Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1));
  const pageStart = (page - 1) * MONTHS_PER_PAGE;
  const visible = months.slice(pageStart, pageStart + MONTHS_PER_PAGE);
  const showActiveLink = activeIndex !== -1 && Math.floor(activeIndex / MONTHS_PER_PAGE) !== page - 1;

  return (
    <div className="viewport-page">
      {message}
      <section className="app-panel px-4 py-4 sm:px-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold tracking-tight">Alla månader</h2>
            {months.length > 0 ? (
              <p className="mt-1 text-[13px] text-[var(--color-muted)]">
                Visar {pageStart + 1}–{pageStart + visible.length} av {months.length}
              </p>
            ) : null}
          </div>
          <ModalLauncher
            key={suggestedKey}
            title="Ny månad"
            description="Börja med en tom budget eller kopiera återkommande utgifter."
            initiallyOpen={addActive}
            trigger={<span className="action-button action-primary"><Plus className="h-4 w-4" /> Ny månad</span>}
            dialogClassName="sm:max-w-md"
          >
            <CreateMonthForm
              months={months.map(({ id, monthKey }) => ({ id, monthKey }))}
              suggestedKey={suggestedKey}
              returnTo={pageHref(page)}
            />
          </ModalLauncher>
        </div>

        {showActiveLink ? (
          <PendingLink href={`/app/months/${activeKey}`} prefetch className="mb-3 inline-flex min-h-11 items-center gap-1 text-sm text-[var(--color-mint)]">
            Till aktiv månad · {formatMonthLabel(activeKey)}
            <ChevronRight className="h-4 w-4" />
          </PendingLink>
        ) : null}

        {visible.length ? (
          <ul className="divide-y divide-[var(--color-line)] border-y border-[var(--color-line)]">
            {visible.map((month) => {
              const active = month.monthKey === activeKey;
              const StateIcon = month.isLocked ? Lock : LockOpen;
              return (
                <li key={month.id} className="flex items-center gap-2 py-1.5">
                  <PendingLink
                    href={`/app/months/${month.monthKey}`}
                    prefetch={month.monthKey === activeKey}
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl px-1 py-2 hover:bg-white/5 sm:px-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-[15px] font-semibold capitalize">{formatMonthLabel(month.monthKey)}</span>
                        {active ? <span className="rounded-full bg-emerald-300/10 px-2 py-0.5 text-xs font-medium text-[var(--color-mint)]">Aktiv</span> : null}
                      </div>
                      <span className="mt-1 flex items-center gap-1.5 text-[13px] text-[var(--color-muted)]">
                        <StateIcon className="h-3.5 w-3.5" aria-hidden />
                        {month.isLocked ? "Låst" : "Öppen"}
                      </span>
                    </div>
                    <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-muted)]" aria-hidden />
                  </PendingLink>
                  <MonthOverflowActions
                    monthId={month.id}
                    monthKey={month.monthKey}
                    isLocked={month.isLocked}
                    returnTo={pageHref(page)}
                  />
                </li>
              );
            })}
          </ul>
        ) : (
          <div className="ghost-panel px-4 py-8 text-center">
            <h3 className="font-semibold">Inga månader ännu</h3>
            <p className="muted mt-2">Välj Ny månad för att börja med {formatMonthLabel(suggestedKey)}.</p>
          </div>
        )}

        {pageCount > 1 ? (
          <nav aria-label="Bläddra bland månader" className="mt-4 grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm">
            {page > 1 ? (
              <PendingLink className="action-button action-secondary justify-self-start" href={pageHref(page - 1)}>
                <ChevronLeft className="h-4 w-4" /> Nyare
              </PendingLink>
            ) : <span />}
            <span className="text-[var(--color-muted)]" aria-current="page">{page} av {pageCount}</span>
            {page < pageCount ? (
              <PendingLink className="action-button action-secondary justify-self-end" href={pageHref(page + 1)}>
                Äldre <ChevronRight className="h-4 w-4" />
              </PendingLink>
            ) : null}
          </nav>
        ) : null}
      </section>
    </div>
  );
}
