"use client";

import { X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

import type { PaymentOverride, PaymentQueue } from "@/lib/expense-payments";
import { getNextMonthKey, isMonthKey } from "@/lib/date";

type Update = PaymentOverride & { path: string; error?: string; stalled: boolean };

const Feedback = createContext<{
  updates: Map<string, Update>;
  queues: React.RefObject<Map<string, PaymentQueue>>;
  publish: (id: string, update: Update) => void;
  dismiss: (id: string) => void;
  saving: boolean;
} | null>(null);

export function usePaymentFeedback() {
  const context = useContext(Feedback);
  if (!context) throw new Error("Missing PaymentFeedback provider");
  return context;
}

function DelayedSaveNotice() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 600);
    return () => window.clearTimeout(timer);
  }, []);
  return slow ? (
    <span role="status" className="ml-auto shrink-0 text-xs font-medium text-[var(--color-muted)] lg:mb-3 lg:block lg:px-2">
      Sparar…
    </span>
  ) : null;
}

export function PaymentSaveStatus() {
  const { saving } = usePaymentFeedback();
  return saving ? <DelayedSaveNotice /> : null;
}

// A save can outlive the filtered list, the tab or the month itself.
// Keep feedback inside the signed-in layout and never persist it to disk.
export function PaymentFeedback({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const staleComparisons = useRef(new Set<string>());
  const queues = useRef(new Map<string, PaymentQueue>());
  const [updates, setUpdates] = useState(() => new Map<string, Update>());

  // A standard payment affects this month's rows and the next month's
  // carry-over comparison. Only that comparison needs a new server read.
  useEffect(() => {
    if (staleComparisons.current.delete(pathname)) router.refresh();
  }, [pathname, router]);

  const publish = useCallback((id: string, update: Update) => {
    if (!update.pending && !update.error && update.status.updatedAt) {
      const month = update.path.split("/").at(-1);
      if (month && isMonthKey(month)) {
        const next = `/app/months/${getNextMonthKey(month)}`;
        if (window.location.pathname === next) router.refresh();
        else staleComparisons.current.add(next);
      }
    }
    // Keep the latest receipt for cached month visits, including history
    // navigation across multiple months. This map is scoped to the user.
    setUpdates((before) => new Map(before).set(id, update));
  }, [router]);

  function dismiss(id: string) {
    setUpdates((before) => {
      const current = new Map(before);
      const entry = current.get(id);
      if (entry?.error) current.set(id, { ...entry, error: undefined });
      return current;
    });
  }

  const saving = Array.from(updates.values()).some((entry) => entry.pending && !entry.stalled);
  return (
    <Feedback.Provider value={{ updates, queues, publish, dismiss, saving }}>
      {children}
    </Feedback.Provider>
  );
}

export function PaymentErrors() {
  const { updates, dismiss } = usePaymentFeedback();
  const errors = Array.from(updates).filter(([, entry]) => entry.error);
  if (!errors.length) return null;
  return (
    <div className="sticky top-[calc(4.5rem+env(safe-area-inset-top))] z-30 grid max-h-[30dvh] gap-1 overflow-y-auto rounded-2xl bg-[#301a1d] text-sm text-[var(--color-danger)] shadow-lg lg:top-3">
      {errors.map(([id, entry]) => (
        <div key={id} role="alert" className="flex items-center justify-between gap-2 py-1 pl-3 pr-1">
          <span className="min-w-0 [overflow-wrap:anywhere]">{entry.error}</span>
          {entry.stalled ? (
            <a href={`${entry.path}?tab=expenses`} target="_blank" rel="noopener noreferrer"
              className="inline-flex min-h-11 shrink-0 items-center px-2 underline" aria-label="Kontrollera i ny flik">
              Kontrollera
            </a>
          ) : (
            <button type="button" onClick={() => dismiss(id)} aria-label="Stäng felmeddelande" className="icon-action-button">
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
