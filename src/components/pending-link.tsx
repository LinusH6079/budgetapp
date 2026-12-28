"use client";

import Link, { useLinkStatus } from "next/link";
import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

function LinkStatus() {
  const { pending } = useLinkStatus();

  return pending ? (
    <span role="status" className="pending-link-status sr-only">Laddar sidan…</span>
  ) : null;
}

export function PendingLink({ children, className, prefetch = false, ...props }: ComponentProps<typeof Link>) {
  return (
    <Link
      {...props}
      prefetch={prefetch}
      className={cn("pending-link touch-manipulation", className)}
    >
      {children}
      <LinkStatus />
    </Link>
  );
}
