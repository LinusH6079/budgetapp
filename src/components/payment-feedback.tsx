"use client";

import { X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from "react";

import type { PaymentOverride, PaymentQueue } from "@/lib/expense-payments";

type Update = PaymentOverride & { path: string; error?: string };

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
  const changedMonth = useRef<string | null>(null);
  const queues = useRef(new Map<string, PaymentQueue>());
  const [updates, setUpdates] = useState(() => new Map<string, Update>());

  // A small receipt doesn't invalidate prefetched months or Back/Forward.
  // Refresh once when leaving the month, not on every click or tab change.
  useEffect(() => {
    if (changedMonth.current && changedMonth.current !== pathname) {
      changedMonth.current = null;
      router.refresh();
    }
  }, [pathname, router]);

  const publish = useCallback((id: string, update: Update) => {
    const active = window.location.pathname;
    if (!update.pending && !update.error && update.status.updatedAt) {
      if (update.path === active) changedMonth.current = update.path;
      else router.refresh();
    }
    setUpdates((before) => {
      // Only this month's receipts and any outstanding work need to survive.
      const current = new Map(Array.from(before).filter(([, entry]) =>
        entry.path === active || entry.pending || entry.error,
      ));
      return current.set(id, update);
    });
  }, [router]);

  function dismiss(id: string) {
    setUpdates((before) => {
      const current = new Map(before);
      const entry = current.get(id);
      if (entry?.error) current.set(id, { ...entry, error: undefined });
      return current;
    });
  }

  const saving = Array.from(updates.values()).some((entry) => entry.pending);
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
          <button type="button" onClick={() => dismiss(id)} aria-label="Stäng felmeddelande" className="icon-action-button">
            <X className="h-4 w-4" />
          </button>
        </div>
      ))}
    </div>
  );
}
