import { PendingLink } from "@/components/pending-link";
import { cn } from "@/lib/utils";

type MonthTabsProps = {
  tabs: Array<{
    id: string;
    label: string;
    href: string;
  }>;
  activeTabId: string;
};

export function MonthTabs({ tabs, activeTabId }: MonthTabsProps) {
  return (
    <nav className="month-tabs" aria-label="Testbudgetens innehåll">
        {tabs.map((tab) => (
          <PendingLink
            key={tab.id}
            href={tab.href}
            aria-current={tab.id === activeTabId ? "page" : undefined}
            className={cn("month-tab", tab.id === activeTabId && "month-tab-active")}
          >
            {tab.label}
          </PendingLink>
        ))}
    </nav>
  );
}
