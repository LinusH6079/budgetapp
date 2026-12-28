import Link from "next/link";

import { Brand } from "@/components/brand";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="app-panel w-full max-w-md p-6">
        <Brand />
        <h1 className="mt-6 text-2xl font-semibold">Sidan finns inte</h1>
        <p className="muted mt-2">Kontrollera länken eller gå tillbaka till Budgetkompis.</p>
        <Link className="action-button action-primary mt-5" href="/">Till startsidan</Link>
      </div>
    </main>
  );
}
