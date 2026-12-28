"use client";

import { ChevronDown, X } from "lucide-react";
import { useState, useTransition } from "react";

import { formatCurrency } from "@/lib/money";
import { getIsoWeekNumber } from "@/lib/pay-cycle";
import { deleteSpendingPaceEntryAction } from "@/server/actions/spending-pace-actions";

type SpendingPaceEntryListProps = {
  entries: Array<{
    id: string;
    amount: number;
    weekStartKey: string;
    createdAt: string;
  }>;
};

const entryDate = new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Stockholm",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
});

function formatEntryDate(value: string) {
  return entryDate.format(new Date(value));
}

export function SpendingPaceEntryList({ entries }: SpendingPaceEntryListProps) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [, startTransition] = useTransition();
  const availableEntries = entries
    .filter((entry) => !deletedIds.includes(entry.id))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const visibleEntries = isExpanded ? availableEntries : availableEntries.slice(0, 1);

  if (availableEntries.length === 0) {
    return null;
  }

  const deleteEntry = (entryId: string) => {
    if (pendingId) {
      return;
    }

    const entry = entries.find((item) => item.id === entryId);
    if (!entry || !window.confirm(`Ta bort ${formatCurrency(entry.amount)} från ${formatEntryDate(entry.createdAt)}?`)) return;

    setPendingId(entryId);
    setErrorMessage(null);
    setDeletedIds((current) => [...current, entryId]);

    startTransition(async () => {
      const result = await deleteSpendingPaceEntryAction({ entryId }).catch(() => ({
        ok: false as const,
        message: "Det gick inte att ta bort utgiften. Kontrollera anslutningen och försök igen.",
      }));

      if (!result.ok) {
        setDeletedIds((current) => current.filter((id) => id !== entryId));
        setErrorMessage(result.message);
        setPendingId(null);
        return;
      }

      setPendingId(null);
    });
  };

  return (
    <div className="mt-3 overflow-hidden rounded-[14px] border border-[var(--color-line)] bg-black/10">
      <button
        type="button"
        onClick={() => setIsExpanded((current) => !current)}
        className="touch-feedback flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2.5 text-left"
        aria-expanded={isExpanded}
      >
        <span className="text-sm font-semibold">Registrerade utgifter</span>
        <span className="flex items-center gap-2 text-xs text-[var(--color-muted)]">
          {availableEntries.length} st
          <ChevronDown
            className={`h-3.5 w-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`}
          />
        </span>
      </button>

      <div className="border-t border-[var(--color-line)]">
        {visibleEntries.map((entry) => (
          <div
            key={entry.id}
            className={`flex min-h-11 items-center gap-3 border-b border-[var(--color-line)] px-3 py-2 last:border-b-0 ${
              pendingId === entry.id ? "opacity-55" : ""
            }`}
          >
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{formatCurrency(entry.amount)}</p>
              <p className="mt-0.5 truncate text-xs text-[var(--color-muted)]">
                {formatEntryDate(entry.createdAt)} · Vecka {getIsoWeekNumber(entry.weekStartKey)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => deleteEntry(entry.id)}
              disabled={pendingId !== null}
              className="touch-feedback inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--color-muted)] hover:bg-[var(--color-danger-soft)] hover:text-[var(--color-danger)] disabled:opacity-45"
              aria-label={`Ta bort ${formatCurrency(entry.amount)} från ${formatEntryDate(entry.createdAt)}`}
              title="Ta bort utgift"
            >
              {pendingId === entry.id ? (
                <span className="spinner !h-3.5 !w-3.5" aria-hidden="true" />
              ) : (
                <X className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        ))}
      </div>

      {!isExpanded && availableEntries.length > 1 ? (
        <button
          type="button"
          onClick={() => setIsExpanded(true)}
          className="touch-feedback min-h-11 w-full border-t border-[var(--color-line)] px-3 py-2 text-center text-xs font-medium text-[var(--color-muted)]"
        >
          Visa alla
        </button>
      ) : null}

      {errorMessage ? (
        <p role="alert" className="border-t border-[var(--color-line)] px-3 py-2 text-sm font-medium text-[var(--color-danger)]">
          {errorMessage}
        </p>
      ) : null}
    </div>
  );
}
