import { PendingLink } from "@/components/pending-link";

export default function BudgetNotFound() {
  return (
    <section className="app-panel p-5">
      <h2 className="text-xl font-semibold">Budgeten hittades inte</h2>
      <p className="muted mt-2">Den kan ha tagits bort eller tillhöra ett annat hushåll.</p>
      <div className="mt-5 flex flex-wrap gap-3">
        <PendingLink className="action-button action-primary" href="/app/months">Alla månader</PendingLink>
        <PendingLink className="action-button action-secondary" href="/app/playground">Testbudgetar</PendingLink>
      </div>
    </section>
  );
}
