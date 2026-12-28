"use client";

import { usePathname } from "next/navigation";
import { Beaker, House, Landmark, LogOut, MoreHorizontal, Settings2, WalletCards, PiggyBank } from "lucide-react";

import { Brand } from "@/components/brand";
import { FormStatusButton } from "@/components/form-status-button";
import { PaymentErrors, PaymentSaveStatus } from "@/components/payment-feedback";
import { PendingLink } from "@/components/pending-link";
import { formatMonthLabel, isMonthKey } from "@/lib/date";
import { cn } from "@/lib/utils";
import { logoutAction } from "@/server/actions/auth-actions";

type AppShellProps = {
  children: React.ReactNode;
  userName: string;
  householdName?: string | null;
};

const navigation = [
  { href: "/app", label: "Översikt", icon: House },
  { href: "/app/months", label: "Månader", icon: WalletCards },
  { href: "/app/annual", label: "Årsbudget", icon: PiggyBank },
  { href: "/app/more", label: "Mer", icon: MoreHorizontal },
];

const tools = [
  { href: "/app/playground", label: "Playground", icon: Beaker },
  { href: "/app/loans", label: "Lån & finansiering", icon: Landmark },
  { href: "/app/household", label: "Hushåll", icon: Settings2 },
];

function getPageTitle(pathname: string) {
  if (pathname.startsWith("/app/months/")) {
    const key = pathname.split("/")[3];
    if (!isMonthKey(key)) return "Månad";
    const label = formatMonthLabel(key);
    return label[0].toLocaleUpperCase("sv-SE") + label.slice(1);
  }
  return [...navigation, ...tools].find(({ href }) =>
    pathname === href || (href !== "/app" && pathname.startsWith(href + "/")),
  )?.label ?? "Översikt";
}

export function AppShell({ children, userName, householdName }: AppShellProps) {
  const pathname = usePathname();
  const pageTitle = getPageTitle(pathname);
  const isActive = (href: string) =>
    pathname === href || (href !== "/app" && pathname.startsWith(href + "/"));
  const inTools = tools.some(({ href }) => isActive(href));
  // The index is read-only and inexpensive. Warm this one frequent next step
  // from the dashboard without requesting the data for every budget month.
  const warmMonthIndex = (href: string) =>
    Boolean(householdName) && pathname === "/app" && href === "/app/months";

  function desktopLink(item: (typeof navigation)[number]) {
    const active = isActive(item.href);
    return (
      <PendingLink
        key={item.href}
        href={item.href}
        prefetch={warmMonthIndex(item.href)}
        aria-current={active ? "page" : undefined}
        className={cn(
          "flex min-h-11 items-center gap-3 rounded-xl px-3 text-[15px] font-medium",
          active
            ? "bg-white/[0.075] text-[var(--color-ink)]"
            : "text-[var(--color-muted)] hover:bg-white/4 hover:text-[var(--color-ink)]",
        )}
      >
        <item.icon className={cn("h-[18px] w-[18px]", active && "text-[var(--color-mint)]")} aria-hidden />
        {item.label}
      </PendingLink>
    );
  }

  return (
    <div className="min-h-dvh">
      <a href="#innehall" className="skip-link action-button action-primary">Till innehållet</a>
      <header className="mobile-top-chrome sticky top-0 z-40 border-b border-[var(--color-line)] px-4 pb-2.5 pt-[calc(env(safe-area-inset-top)+0.625rem)] lg:hidden">
        <div className="mx-auto flex max-w-[680px] items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-xs text-[var(--color-muted)]">{householdName || "Budgetkompis"}</p>
            <h1 className="text-lg font-semibold leading-tight tracking-tight">{pageTitle}</h1>
          </div>
          <PaymentSaveStatus />
          <form action={logoutAction}>
            <FormStatusButton className="icon-action-button" pendingLabel="" aria-label="Logga ut" title="Logga ut">
              <LogOut className="h-[18px] w-[18px]" />
            </FormStatusButton>
          </form>
        </div>
      </header>

      <nav aria-label="Huvudmeny" className="mobile-bottom-nav mobile-bottom-chrome fixed inset-x-0 bottom-0 z-40 border-t border-[var(--color-line)] px-3 pb-[calc(env(safe-area-inset-bottom)+0.5rem)] pt-1.5 lg:hidden">
        <div className="mx-auto grid max-w-md grid-cols-4 gap-1">
          {navigation.map((item) => {
            const active = isActive(item.href) || (item.href === "/app/more" && inTools);
            return (
              <PendingLink
                key={item.href}
                href={item.href}
                prefetch={warmMonthIndex(item.href)}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex min-h-14 flex-col items-center justify-center gap-1 rounded-2xl text-xs font-medium",
                  active ? "bg-white/[0.075] text-[var(--color-ink)]" : "text-[var(--color-muted)]",
                )}
              >
                <item.icon className={cn("h-5 w-5", active && "text-[var(--color-mint)]")} aria-hidden />
                {item.label}
              </PendingLink>
            );
          })}
        </div>
      </nav>

      <aside className="fixed inset-y-0 left-0 hidden w-[268px] flex-col overflow-y-auto border-r border-[var(--color-line)] bg-[var(--color-surface-strong)] px-4 py-6 lg:flex">
        <div className="px-2"><Brand /></div>
        <nav className="mt-9 grid gap-1" aria-label="Huvudmeny">
          {navigation.map(desktopLink)}
        </nav>
        <nav className="mt-6 grid gap-1 border-t border-[var(--color-line)] pt-6" aria-label="Genvägar">
          <p className="eyebrow-label mb-2 px-3">Genvägar</p>
          {tools.map(desktopLink)}
        </nav>
        <div className="mt-auto pt-8">
          <PaymentSaveStatus />
          <div className="flex items-center gap-3 border-t border-[var(--color-line)] px-2 pt-5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-semibold">{householdName || "Mitt hushåll"}</p>
              <p className="mt-1 truncate text-sm text-[var(--color-muted)]">{userName}</p>
            </div>
            <form action={logoutAction}>
              <FormStatusButton className="icon-action-button" pendingLabel="" title="Logga ut" aria-label="Logga ut">
                <LogOut className="h-[18px] w-[18px]" />
              </FormStatusButton>
            </form>
          </div>
        </div>
      </aside>

      <div className="min-w-0 lg:pl-[268px]">
        <main id="innehall" tabIndex={-1} className="mx-auto flex w-full max-w-[960px] min-w-0 flex-col gap-4 px-3 pb-[calc(env(safe-area-inset-bottom)+7rem)] pt-4 sm:px-5 lg:px-8 lg:py-8">
          <h1 className="mb-1 hidden text-[1.8rem] font-semibold tracking-[-0.04em] lg:block">{pageTitle}</h1>
          <PaymentErrors />
          {children}
        </main>
      </div>
    </div>
  );
}
