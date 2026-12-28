import { formatCurrency } from "@/lib/money";

type CategoryBreakdownProps = {
  categories: Array<{ category: string; amount: number }>;
};

export function CategoryBreakdown({ categories }: CategoryBreakdownProps) {
  if (!categories.length) return null;
  const total = categories.reduce((sum, item) => sum + item.amount, 0);

  function row({ category, amount }: CategoryBreakdownProps["categories"][number]) {
    const share = total ? (100 * amount) / total : 0;
    return (
      <li key={category} className="grid gap-1.5">
        <div className="flex items-start justify-between gap-3 text-sm">
          <span>{category}</span>
          <span className="shrink-0 font-semibold">{formatCurrency(amount)}</span>
        </div>
        <div className="h-1 overflow-hidden rounded-full bg-white/10" aria-hidden>
          <div className="h-full rounded-full bg-[var(--color-lilac)]" style={{ width: `${share}%` }} />
        </div>
      </li>
    );
  }

  return (
    <section className="app-panel px-4 py-4 sm:px-5">
      <h2 className="section-title">Utgifter per kategori</h2>
      <ul className="mt-4 grid gap-3.5">{categories.slice(0, 4).map(row)}</ul>
      {categories.length > 4 ? (
        <details className="group mt-3">
          <summary className="py-2 text-sm text-[var(--color-muted)]">
            <span className="group-open:hidden">Visa alla {categories.length} kategorier</span>
            <span className="hidden group-open:inline">Visa färre</span>
          </summary>
          <ul className="mt-2 grid gap-3.5">{categories.slice(4).map(row)}</ul>
        </details>
      ) : null}
    </section>
  );
}
