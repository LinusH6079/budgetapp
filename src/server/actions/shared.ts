import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { messagePath, safeAppPath } from "@/lib/app-path";

export function redirectWithMessage(
  returnTo: string,
  type: "notice" | "error",
  message: string,
): never {
  const path = messagePath(returnTo, type, message);
  if (!path.startsWith("/app")) redirect(path);

  // Identical consecutive saves still need distinct navigation and feedback.
  const url = new URL(path, "http://localhost");
  url.searchParams.set("flash", Date.now().toString(36));
  redirect(url.pathname + url.search);
}

export function revalidateBudgetPaths(returnTo?: string) {
  revalidatePath("/app");
  revalidatePath("/app/household");
  revalidatePath("/app/months");
  revalidatePath("/app/annual");
  revalidatePath("/app/loans");
  revalidatePath("/app/more");
  revalidatePath("/app/playground");

  if (returnTo) {
    const url = new URL(safeAppPath(returnTo), "http://localhost");
    revalidatePath(url.pathname);
  }
}
