import { redirect } from "next/navigation";
import { cache } from "react";

import { auth } from "@/lib/auth";

export const getCurrentUser = cache(async () => {
  const session = await auth();
  return session?.user ?? null;
});

export async function getAuthPageInvite(value: unknown) {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  if (!code || code.length > 32) return undefined;

  // An existing session still needs to confirm the invitation in Hushåll.
  if (code.length >= 4 && (await getCurrentUser())?.id) {
    redirect("/app/household?invite=" + encodeURIComponent(code));
  }
  return code;
}

export async function requireUser() {
  const user = await getCurrentUser();

  if (!user?.id) {
    redirect("/login");
  }

  return user;
}
