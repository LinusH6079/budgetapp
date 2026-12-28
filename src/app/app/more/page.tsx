import { Beaker, ChevronRight, Landmark, Settings2 } from "lucide-react";

import { PendingLink } from "@/components/pending-link";

export const metadata = { title: "Mer" };

const links = [
  {
    href: "/app/playground",
    label: "Playground",
    description: "Testa en annan budget utan att ändra era månader.",
    icon: Beaker,
  },
  {
    href: "/app/loans",
    label: "Lån & finansiering",
    description: "Jämför ett köp med lån och följ era betalplaner.",
    icon: Landmark,
  },
  {
    href: "/app/household",
    label: "Hushåll",
    description: "Hantera medlemmar, se Swish-historik och säkerhetskopiera.",
    icon: Settings2,
  },
];

export default function MorePage() {
  return (
    <section className="app-panel px-4 py-4 sm:px-5">
      <h2 className="section-title">Verktyg och inställningar</h2>
      <ul className="mt-3 divide-y divide-[var(--color-line)]">
        {links.map(({ href, label, description, icon: Icon }) => (
          <li key={href}>
            <PendingLink href={href} className="flex min-w-0 items-center gap-3 rounded-xl py-4 transition hover:bg-white/5 sm:px-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/5">
                <Icon className="h-[18px] w-[18px]" aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[15px] font-semibold">{label}</span>
                <span className="mt-0.5 block text-[13px] leading-5 text-[var(--color-muted)]">{description}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-[var(--color-muted)]" aria-hidden />
            </PendingLink>
          </li>
        ))}
      </ul>
    </section>
  );
}
