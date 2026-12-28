"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type KeyboardEvent, type ReactNode, useId, useState } from "react";

import { PendingLink } from "@/components/pending-link";
import { formatMonthLabel } from "@/lib/date";
import { cn } from "@/lib/utils";

export function MonthNavigation({ older, newer }: { older?: string; newer?: string }) {
  const tab = useSearchParams().get("tab");
  const selected = tab && ["summary", "income", "expenses", "notes"].includes(tab) ? tab : "summary";

  return (
    <nav className="grid grid-cols-[1fr_auto_1fr] items-center gap-1 text-[13px] sm:gap-2 sm:text-sm" aria-label="Byt budgetmånad">
      {older ? (
        <PendingLink href={`/app/months/${older}?tab=${selected}`} className="inline-flex min-h-11 items-center gap-1 justify-self-start capitalize text-[var(--color-muted)] hover:text-white">
          <ChevronLeft className="h-4 w-4 shrink-0" aria-hidden />
          <span>{formatMonthLabel(older, "short")}</span>
        </PendingLink>
      ) : <span />}
      <PendingLink href="/app/months" className="inline-flex min-h-11 items-center gap-1.5 px-1 font-medium">
        Alla månader
      </PendingLink>
      {newer ? (
        <PendingLink href={`/app/months/${newer}?tab=${selected}`} className="inline-flex min-h-11 items-center gap-1 justify-self-end capitalize text-[var(--color-muted)] hover:text-white">
          <span>{formatMonthLabel(newer, "short")}</span>
          <ChevronRight className="h-4 w-4 shrink-0" aria-hidden />
        </PendingLink>
      ) : null}
    </nav>
  );
}

type MonthDetailTabsProps = {
  initialActiveTabId: string;
  tabs: Array<{ id: string; label: string; href: string }>;
  panels: Array<{ id: string; content: ReactNode }>;
};

export function MonthDetailTabs({ initialActiveTabId, tabs, panels }: MonthDetailTabsProps) {
  const id = useId();
  const search = useSearchParams();
  const selected = search.get("tab") ?? "summary";
  const activeTab = tabs.some((tab) => tab.id === selected) ? selected : initialActiveTabId;
  const [visited, setVisited] = useState([initialActiveTabId]);

  // Record the panel when its URL becomes active, including Back/Forward.
  // Rendering a hidden list on click used to add a separate render before
  // the URL changed. Keep mounted panels so drafts and filters survive.
  if (!visited.includes(activeTab)) setVisited([...visited, activeTab]);

  function select(index: number) {
    const tab = tabs[index];
    if (tab.id === activeTab) return;
    window.history.pushState(null, "", tab.href);
  }

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next;
    switch (event.key) {
      case "ArrowRight": next = (index + 1) % tabs.length; break;
      case "ArrowLeft": next = (index - 1 + tabs.length) % tabs.length; break;
      case "Home": next = 0; break;
      case "End": next = tabs.length - 1; break;
      default: return;
    }
    event.preventDefault();
    document.getElementById(`${id}-tab-${tabs[next].id}`)?.focus();
    select(next);
  }

  return (
    <>
      <div className="month-tabs" role="tablist" aria-label="Månadsinnehåll">
        {tabs.map((tab, index) => {
          const active = tab.id === activeTab;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              id={`${id}-tab-${tab.id}`}
              aria-selected={active}
              aria-controls={`${id}-panel-${tab.id}`}
              tabIndex={active ? 0 : -1}
              onClick={() => select(index)}
              onKeyDown={(event) => navigate(event, index)}
              className={cn("month-tab", active && "month-tab-active")}
            >
              {tab.label}
            </button>
          );
        })}
      </div>
      {panels.map((panel) => {
        const active = panel.id === activeTab;
        return (
          <div
            key={panel.id}
            role="tabpanel"
            tabIndex={active ? 0 : -1}
            id={`${id}-panel-${panel.id}`}
            aria-labelledby={`${id}-tab-${panel.id}`}
            hidden={!active}
            className={active ? "tab-panel-enter" : undefined}
          >
            {active || visited.includes(panel.id) ? panel.content : null}
          </div>
        );
      })}
    </>
  );
}
