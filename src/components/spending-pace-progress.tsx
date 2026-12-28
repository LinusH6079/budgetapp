"use client";

import { useState } from "react";

import { formatCurrency } from "@/lib/money";
import { addCalendarDays, type CalendarDate } from "@/lib/pay-cycle";

type SpendingPaceProgressProps = {
  cycle: {
    startDate: CalendarDate;
    endDate: CalendarDate;
    totalDays: number;
    elapsedDays: number;
    expectedFraction: number;
    ticks: Array<{ position: number; isWeekBoundary: boolean }>;
    weeks: Array<{ label: string; startDate: CalendarDate; start: number; end: number }>;
  };
  monthlyLimit: number;
  spent: number;
  showDetails?: boolean;
};

const dateLabel = new Intl.DateTimeFormat("sv-SE", { day: "numeric", month: "short", timeZone: "UTC" });
export function formatCalendarDate(date: CalendarDate) {
  return dateLabel.format(Date.UTC(date.year, date.month - 1, date.day));
}

export function SpendingPaceProgress({
  cycle,
  monthlyLimit,
  spent,
  showDetails,
}: SpendingPaceProgressProps) {
  const [selected, setSelected] = useState<number | null>(null);
  const day = selected ?? cycle.elapsedDays;
  const fraction = day / cycle.totalDays;
  const date = formatCalendarDate(addCalendarDays(cycle.startDate, Math.max(0, day - 1)));
  const guideline = Math.round(monthlyLimit * fraction);
  const difference = guideline - spent;
  const actual = monthlyLimit > 0 ? Math.min(1, spent / monthlyLimit) : 0;
  const label = day === cycle.elapsedDays ? "idag" : day === 0 ? "vid start" : date;
  const dateText = day === 0 ? "Periodens start" : date;
  const overBudget = spent > monthlyLimit;

  return (
    <div className="mt-4">
      <dl className="flex flex-wrap justify-between gap-3 text-sm">
        <div>
          <dt className="flex items-center gap-1.5 text-[var(--color-muted)]">
            <span aria-hidden className={`h-2 w-2 rounded-full ${overBudget ? "bg-[var(--color-danger)]" : "bg-[var(--color-mint)]"}`} />
            Spenderat
          </dt>
          <dd className="mt-0.5 text-base font-semibold">{formatCurrency(spent)}</dd>
        </div>
        <div className="text-right">
          <dt className="flex items-center justify-end gap-1.5 text-[var(--color-muted)]">
            <span aria-hidden className="h-3 w-0.5 rounded bg-white" />
            Riktbelopp {label}
          </dt>
          <dd className="mt-0.5 text-base font-semibold">{formatCurrency(guideline)}</dd>
        </div>
      </dl>

      <div className="relative my-1 flex min-h-11 items-center rounded-xl focus-within:outline-2 focus-within:outline-[var(--color-mint)]">
        <div className="relative h-6 w-full overflow-hidden rounded-lg border border-[var(--color-line)] bg-white/[0.065]" aria-hidden>
          <div
            className={`absolute inset-y-0 left-0 rounded-l-md transition-[width] motion-reduce:transition-none ${overBudget ? "bg-[var(--color-danger)]/65" : "bg-[var(--color-mint)]/60"}`}
            style={{ width: `${actual * 100}%` }}
          />
          {cycle.ticks.map((tick) => (
            <span
              key={tick.position}
              className={`absolute bottom-0 w-px ${tick.isWeekBoundary ? "top-0 bg-white/40" : "top-2.5 bg-white/20"}`}
              style={{ left: `${tick.position}%` }}
            />
          ))}
        </div>
        <span
          aria-hidden
          className="pointer-events-none absolute h-8 w-0.5 -translate-x-1/2 rounded-full bg-white shadow-[0_0_3px_1px_#0009]"
          style={{ left: `${fraction * 100}%` }}
        />
        <input
          type="range"
          min={0}
          max={cycle.totalDays}
          value={day}
          className="absolute inset-0 !h-full w-full cursor-ew-resize touch-pan-y opacity-0"
          aria-label="Visa riktbelopp för ett datum"
          aria-valuetext={`${dateText}, riktbelopp ${formatCurrency(guideline)}, ${formatCurrency(difference)} kvar`}
          onChange={(event) => setSelected(Number(event.currentTarget.value))}
          onBlur={() => setSelected(null)}
          onPointerMove={(event) => {
            if (event.pointerType !== "mouse" || event.buttons) return;
            const rect = event.currentTarget.getBoundingClientRect();
            const position = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
            setSelected(Math.round(position * cycle.totalDays));
          }}
          onPointerLeave={(event) => { if (event.pointerType === "mouse") setSelected(null); }}
          onKeyDown={(event) => { if (event.key === "Escape") setSelected(null); }}
        />
      </div>
      <p className={`text-sm font-medium ${difference < 0 ? "text-[var(--color-danger)]" : "text-[var(--color-mint)]"}`}>
        {day === cycle.elapsedDays
          ? difference === 0
            ? "Ni följer dagens takt"
            : `${formatCurrency(Math.abs(difference))} ${difference < 0 ? "över" : "under"} dagens takt`
          : `${dateText} · ${formatCurrency(Math.abs(difference))} ${difference < 0 ? "över riktbeloppet" : "kvar att använda"}`}
      </p>
      {showDetails ? (
        <div className="mt-3 border-t border-[var(--color-line)] pt-3">
          <p className="text-sm leading-5 text-[var(--color-muted)]">
            Riktbeloppet visar hur mycket ni kan ha använt om ni fördelar budgeten jämnt över perioden.
            Dra i skalan eller använd piltangenterna för att se andra dagar.
          </p>
          <ul className="mt-3 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[var(--color-muted)]">
            {cycle.weeks.map((week) => (
              <li key={week.start}>{week.label} · {formatCalendarDate(week.startDate)}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
