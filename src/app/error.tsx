"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <section role="alert" className="app-panel w-full max-w-md p-6">
        <h1 className="text-xl font-semibold">Det gick inte att läsa in sidan</h1>
        <p className="muted mt-2">Försök igen. Om du precis sparade något, kontrollera att ändringen finns kvar innan du gör om den.</p>
        <button type="button" className="action-button action-primary mt-5" onClick={reset}>Försök igen</button>
      </section>
    </main>
  );
}
