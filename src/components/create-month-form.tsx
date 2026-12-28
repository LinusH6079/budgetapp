"use client";

import { useState } from "react";

import { FormStatusButton } from "@/components/form-status-button";
import { formatMonthLabel, isMonthKey } from "@/lib/date";
import { createMonthAction } from "@/server/actions/month-actions";

type MonthChoice = { id: string; monthKey: string };

export function CreateMonthForm({
  months, suggestedKey, returnTo,
}: {
  months: MonthChoice[];
  suggestedKey: string;
  returnTo: string;
}) {
  const [target, setTarget] = useState(suggestedKey);
  const [chosenSource, setChosenSource] = useState<string>();
  // The list is newest first. Adjust only the suggested source, preserving an
  // explicit choice (including a blank month) when the date is changed.
  const source = chosenSource ?? months.find((month) => month.monthKey < target)?.id ?? "";
  const exists = months.some((month) => month.monthKey === target);

  return (
    <form action={createMonthAction} className="grid grid-cols-1 gap-4">
      <input type="hidden" name="returnTo" value={returnTo} />
      <label>
        <span className="mb-2 block text-sm font-medium">Månad</span>
        <input
          type="month"
          name="monthKey"
          defaultValue={suggestedKey}
          onChange={(event) => setTarget(event.target.value)}
          placeholder="ÅÅÅÅ-MM"
          aria-invalid={exists}
          required
        />
      </label>
      {exists ? <p role="status" className="text-sm text-[var(--color-warning)]">Månaden finns redan. Välj en annan månad.</p> : null}
      <label>
        <span className="mb-2 block text-sm font-medium">Kopiera återkommande utgifter från</span>
        <select
          name="copyRecurringFromMonthId"
          value={source}
          onChange={(event) => setChosenSource(event.target.value)}
        >
          <option value="">Ingen månad</option>
          {months.map((month) => (
            <option key={month.id} value={month.id}>{formatMonthLabel(month.monthKey)}</option>
          ))}
        </select>
      </label>
      <FormStatusButton disabled={exists || !isMonthKey(target)} className="action-primary w-full" pendingLabel="Skapar…">
        Skapa månad
      </FormStatusButton>
    </form>
  );
}
