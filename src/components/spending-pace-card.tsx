"use client";

import { ArrowRight, Info, Settings2 } from "lucide-react";
import { useState } from "react";

import { AmountInput } from "@/components/amount-input";
import { FormStatusButton } from "@/components/form-status-button";
import { ModalLauncher } from "@/components/modal-launcher";
import { PendingLink } from "@/components/pending-link";
import { formatCalendarDate, SpendingPaceProgress } from "@/components/spending-pace-progress";
import { SpendingPaceEntryList } from "@/components/spending-pace-entry-list";
import { formatMonthLabel } from "@/lib/date";
import { formatEditableAmount, formatCurrency } from "@/lib/money";
import { type CalendarDate, getIsoWeekNumber } from "@/lib/pay-cycle";
import {
  saveCurrentWeekSpendingAction,
  saveSpendingPaceSettingsAction,
} from "@/server/actions/spending-pace-actions";

type SpendingPaceCardProps = {
  activeMonth?: {
    monthKey: string;
  };
  data: {
    settings: {
      monthlyLimit: number;
      weeklyLimit: number;
    } | null;
    weeklyTotals: Array<{
      weekStartKey: string;
      amount: number;
    }>;
    entries: Array<{
      id: string;
      amount: number;
      weekStartKey: string;
      createdAt: Date;
    }>;
    cycle: {
      startDate: CalendarDate;
      endDate: CalendarDate;
      totalDays: number;
      elapsedDays: number;
      expectedFraction: number;
      ticks: Array<{
        position: number;
        isWeekBoundary: boolean;
      }>;
      weeks: Array<{
        label: string;
        startDate: CalendarDate;
        start: number;
        end: number;
      }>;
    };
    currentWeekAmount: number;
    spent: number;
    remaining: number | null;
    weekRemaining: number | null;
  };
};

export function SpendingPaceCard({ activeMonth, data }: SpendingPaceCardProps) {
  const settings = data.settings;
  const [showDetails, setShowDetails] = useState(false);

  const settingsForm = (
    <form action={saveSpendingPaceSettingsAction} className="grid gap-3">
      <label className="block">
        <span className="mb-1.5 block text-sm font-medium">
          Fick- och matpengar per löneperiod
        </span>
        <AmountInput
          name="monthlyLimit"
          positive
          defaultValue={
            settings ? formatEditableAmount(settings.monthlyLimit) : ""
          }
          placeholder="12000"
          required
        />
      </label>
      <input
        type="hidden"
        name="weeklyLimit"
        value={settings ? formatEditableAmount(settings.weeklyLimit) : "1"}
      />
      <p className="text-[12px] leading-relaxed text-[var(--color-muted)]">
        Löneperioden startar den 25:e, eller på fredagen före om den 25:e
        infaller på en helg.
      </p>
      <FormStatusButton
        className="action-primary w-full justify-center"
        pendingLabel="Sparar..."
      >
        Spara lönebudget
      </FormStatusButton>
    </form>
  );

  return (
    <section className="app-panel px-4 py-4 sm:px-5">
      {activeMonth ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--color-line)] pb-4">
          <div className="min-w-0">
            <p className="eyebrow-label flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--color-mint)]" aria-hidden />
              Aktiv månad
            </p>
            <h2 className="mt-1 text-xl font-semibold capitalize tracking-[-0.03em] sm:text-2xl">
              {formatMonthLabel(activeMonth.monthKey)}
            </h2>
          </div>
          <PendingLink href={`/app/months/${activeMonth.monthKey}`} className="action-button action-secondary">
            Månadsbudget <ArrowRight className="h-4 w-4" aria-hidden />
          </PendingLink>
        </div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="section-title">Lönepuls</h2>
          <p className="mt-1 text-[13px] text-[var(--color-muted)]">
            {formatCalendarDate(data.cycle.startDate)} – {formatCalendarDate(data.cycle.endDate)}
            <span className="ml-1.5 inline-block">· Dag {data.cycle.elapsedDays} av {data.cycle.totalDays}</span>
          </p>
        </div>
        {settings ? (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowDetails((current) => !current)}
              className="icon-action-button aria-expanded:border-[var(--color-mint)] aria-expanded:text-[var(--color-mint)]"
              aria-expanded={showDetails}
              aria-label={showDetails ? "Dölj detaljer om lönepuls" : "Visa detaljer om lönepuls"}
              title={showDetails ? "Dölj detaljer" : "Visa detaljer"}
            >
              <Info className="h-[18px] w-[18px]" />
            </button>
            <ModalLauncher
              title="Lönebudget"
              triggerLabel="Ändra lönebudget"
              description="Ställ in hur mycket ni har att använda till nästa lön."
              triggerClassName="icon-action-button"
              trigger={<Settings2 className="h-[18px] w-[18px]" />}
            >
              {settingsForm}
            </ModalLauncher>
          </div>
        ) : null}
      </div>

      {!settings ? (
        <div className="mt-4 rounded-[18px] border border-[var(--color-line)] bg-[var(--color-elevated)] px-4 py-4">
          <p className="text-sm font-semibold">Ställ in er lönebudget</p>
          <p className="mt-1 text-[12px] leading-relaxed text-[var(--color-muted)]">
            Ange hur mycket ni vill kunna spendera fram till nästa lön.
          </p>
          <ModalLauncher
            title="Lönebudget"
            triggerLabel="Kom igång med lönebudget"
            description="Beloppen kan ändras när som helst."
            trigger={
              <span className="action-button action-primary mt-3">
                Kom igång
              </span>
            }
          >
            {settingsForm}
          </ModalLauncher>
        </div>
      ) : (
        <div className="mt-4 grid min-w-0 items-start gap-5 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] md:gap-6">
          <div className="min-w-0 md:pt-3">
            <p className="text-sm text-[var(--color-muted)]">Kvar till nästa lön</p>
            <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <p className={`text-[2.125rem] font-semibold leading-tight tracking-[-0.045em] sm:text-[2.5rem] ${(data.remaining ?? 0) < 0 ? "text-[var(--color-danger)]" : ""}`}>
                {formatCurrency(data.remaining ?? 0)}
              </p>
              <span className="text-sm text-[var(--color-muted)]">av {formatCurrency(settings.monthlyLimit)}</span>
            </div>
            <SpendingPaceProgress
              cycle={data.cycle}
              monthlyLimit={settings.monthlyLimit}
              spent={data.spent}
              showDetails={showDetails}
            />
          </div>

          <div className="min-w-0 rounded-[18px] bg-[var(--color-elevated)] px-3.5 py-3.5">
            <form
              action={saveCurrentWeekSpendingAction}
              className="flex flex-wrap items-end gap-2"
            >
              <label className="min-w-0 flex-[1_1_8rem]">
                <span className="mb-1.5 block text-sm font-medium">
                  Spenderat belopp (kr)
                </span>
                <AmountInput
                  name="amount"
                  positive
                  defaultValue=""
                  placeholder="0"
                  required
                />
              </label>
              <FormStatusButton
                className="action-primary min-h-[50px] max-w-full grow justify-center px-4"
                pendingLabel=""
                aria-label="Lägg till veckobelopp"
              >
                Lägg till
              </FormStatusButton>
            </form>

            <SpendingPaceEntryList
              entries={data.entries.map((entry) => ({
                id: entry.id,
                amount: entry.amount,
                weekStartKey: entry.weekStartKey,
                createdAt: entry.createdAt.toISOString(),
              }))}
            />

            {data.weeklyTotals.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-1.5">
                {data.weeklyTotals.map((entry) => (
                  <span
                    key={entry.weekStartKey}
                    className="shrink-0 rounded-full bg-white/5 px-2.5 py-1 text-xs text-[var(--color-muted)]"
                  >
                    Vecka {getIsoWeekNumber(entry.weekStartKey)} ·{" "}
                    {formatCurrency(entry.amount)}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
      )}
    </section>
  );
}
