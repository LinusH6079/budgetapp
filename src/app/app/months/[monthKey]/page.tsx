import type { Metadata } from "next";
import { PayerType } from "@prisma/client";
import { Lock, Plus } from "lucide-react";
import { notFound } from "next/navigation";

import { ExpenseForm } from "@/components/expense-form";
import { ExpenseList } from "@/components/expense-list";
import { FlashMessage } from "@/components/flash-message";
import { IncomeCarryOverForm } from "@/components/income-carry-over-form";
import { ModalLauncher } from "@/components/modal-launcher";
import { MonthDetailTabs, MonthNavigation } from "@/components/month-detail-tabs";
import { MonthExpenses } from "@/components/month-expenses";
import { MonthNotesCard } from "@/components/month-notes-card";
import { MonthSummaryCards } from "@/components/month-summary-cards";
import { formatMonthLabel, isMonthKey } from "@/lib/date";
import { requireUser } from "@/lib/session";
import { getAnnualBudgetOptionsForUser } from "@/server/services/annual-budget";
import { getMonthPageData, getMonthsForUser, sortExpenseItems } from "@/server/services/budget-months";
import { mapMembersToSlots } from "@/server/services/households";

type MonthDetailPageProps = {
  params: Promise<{ monthKey: string }>;
  searchParams: Promise<{
    notice?: string;
    error?: string;
    tab?: string;
    status?: string;
    type?: string;
    category?: string;
  }>;
};

export async function generateMetadata({ params }: MonthDetailPageProps): Promise<Metadata> {
  const { monthKey } = await params;
  return { title: isMonthKey(monthKey) ? formatMonthLabel(monthKey) : "Månad" };
}

const tabOptions = [
  { id: "summary", label: "Översikt" },
  { id: "income", label: "Inkomst" },
  { id: "expenses", label: "Utgifter" },
  { id: "notes", label: "Notering" },
] as const;

export default async function MonthDetailPage({ params, searchParams }: MonthDetailPageProps) {
  const [user, { monthKey }, query] = await Promise.all([requireUser(), params, searchParams]);
  if (!isMonthKey(monthKey)) notFound();

  const [annualBudgetOptions, pageData, months] = await Promise.all([
    getAnnualBudgetOptionsForUser(user.id),
    getMonthPageData(user.id, monthKey),
    getMonthsForUser(user.id),
  ]);
  if (!pageData) notFound();

  const { activeMonth: month, summary, previousSummary } = pageData;
  const activeTab = tabOptions.find((tab) => tab.id === query.tab)?.id ?? "summary";
  const monthIndex = months.findIndex((entry) => entry.id === month.id);
  const older = months[monthIndex + 1];
  const newer = months[monthIndex - 1];
  const filters = {
    status: query.status ?? "all",
    type: query.type ?? "all",
    category: query.category ?? "all",
  };

  function tabHref(tab: (typeof tabOptions)[number]["id"]) {
    const params = new URLSearchParams({ tab });
    for (const [key, value] of Object.entries(filters)) {
      if (value !== "all") params.set(key, value);
    }
    return `/app/months/${monthKey}?${params}`;
  }

  const orderedMembers = mapMembersToSlots(pageData.household);
  const memberOptions = orderedMembers.map(({ name, slot }) => ({ label: name, value: slot }));
  const currentUserPayerType = orderedMembers.find((member) => member.userId === user.id)?.slot ?? "FIRST_PERSON";
  const payerLabels: Record<PayerType, string> = {
    FIRST_PERSON: memberOptions[0]?.label ?? "Person 1",
    SECOND_PERSON: memberOptions[1]?.label ?? "Person 2",
    SHARED: "Båda",
  };
  const sharedProps = {
    monthId: month.id,
    isLocked: month.isLocked,
  };
  const expenseProps = {
    ...sharedProps,
    returnTo: tabHref("expenses"),
    memberOptions,
    currentUserPayerType,
    annualBudgetOptions,
  };

  return (
    <div className="viewport-page">
      <FlashMessage notice={query.notice} error={query.error} />
      <MonthNavigation older={older?.monthKey} newer={newer?.monthKey} />
      {month.isLocked ? (
        <p className="flex items-center gap-2 rounded-xl bg-[var(--color-warning-soft)] px-4 py-3 text-sm text-[var(--color-warning)]">
          <Lock className="h-4 w-4 shrink-0" aria-hidden /> Månaden är låst. Lås upp den under Månader för att göra ändringar.
        </p>
      ) : null}

      <MonthExpenses key={month.id} expenses={sortExpenseItems(month.expenses, "amount")}>
        <MonthDetailTabs
          initialActiveTabId={activeTab}
          tabs={tabOptions.map((tab) => ({ ...tab, href: tabHref(tab.id) }))}
          panels={[
            {
              id: "summary",
              content: (
                <MonthSummaryCards
                  monthKey={monthKey}
                  orderedMembers={orderedMembers.map(({ userId, name, slot }) => ({ userId, name, slot }))}
                  snapshots={month.personSnapshots}
                  previousSummary={previousSummary}
                />
              ),
            },
            {
              id: "income",
              content: (
                <IncomeCarryOverForm
                  {...sharedProps}
                  returnTo={tabHref("income")}
                  personSnapshots={month.personSnapshots}
                />
              ),
            },
            {
              id: "expenses",
              content: (
                <ExpenseList
                  {...expenseProps}
                  addExpense={!month.isLocked ? (
                    <ModalLauncher
                      title="Ny utgift"
                      description={`Lägg till en utgift för ${formatMonthLabel(monthKey)}.`}
                      dialogClassName="sm:max-w-xl"
                      triggerClassName="action-button action-primary max-sm:!w-11 max-sm:!px-0"
                      trigger={<><Plus className="h-5 w-5" aria-hidden /><span className="hidden sm:inline">Ny utgift</span></>}
                    >
                      <ExpenseForm {...expenseProps} />
                    </ModalLauncher>
                  ) : null}
                  payerLabels={payerLabels}
                  currentFilters={filters}
                  categories={summary.categories.map((row) => row.category).sort((a, b) => a.localeCompare(b, "sv"))}
                  quickFilters={[
                    { label: "Alla", status: "all" },
                    { label: "Obetalda", status: "unpaid" },
                    { label: "Betalda", status: "paid" },
                  ]}
                />
              ),
            },
            {
              id: "notes",
              content: <MonthNotesCard {...sharedProps} note={month.note} updatedAt={month.updatedAt} returnTo={tabHref("notes")} />,
            },
          ]}
        />
      </MonthExpenses>
    </div>
  );
}
