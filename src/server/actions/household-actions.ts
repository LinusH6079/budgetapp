"use server";

import { ZodError } from "zod";

import { backupInputError } from "@/lib/backup-input";
import { safeAppPath } from "@/lib/app-path";
import { createHouseholdSchema, joinHouseholdSchema } from "@/lib/validations";
import { requireUser } from "@/lib/session";
import { AccessError } from "@/server/services/access";
import { importHouseholdDataForUser } from "@/server/services/import-export";
import {
  createHouseholdForUser,
  createInviteForUser,
  joinHouseholdByCode,
} from "@/server/services/households";

import { redirectWithMessage, revalidateBudgetPaths } from "./shared";

export async function createHouseholdAction(formData: FormData) {
  const user = await requireUser();
  const parsed = createHouseholdSchema.safeParse({
    name: formData.get("name"),
  });

  if (!parsed.success) {
    redirectWithMessage("/app/household", "error", parsed.error.issues[0]?.message ?? "Ogiltigt hushållsnamn.");
  }

  try {
    await createHouseholdForUser(user.id, parsed.data.name);
  } catch (error) {
    redirectWithMessage(
      "/app/household",
      "error",
      error instanceof AccessError ? error.message : "Kunde inte skapa hushåll.",
    );
  }

  revalidateBudgetPaths("/app/household");
  redirectWithMessage("/app/household", "notice", "Hushållet skapades.");
}

export async function createInviteAction() {
  const user = await requireUser();

  try {
    await createInviteForUser(user.id);
  } catch (error) {
    redirectWithMessage(
      "/app/household",
      "error",
      error instanceof AccessError ? error.message : "Kunde inte skapa inbjudningskod.",
    );
  }

  revalidateBudgetPaths("/app/household");
  redirectWithMessage("/app/household", "notice", "Ny inbjudningskod skapades.");
}

export async function joinHouseholdAction(formData: FormData) {
  const user = await requireUser();
  const parsed = joinHouseholdSchema.safeParse({
    code: formData.get("code"),
  });

  if (!parsed.success) {
    redirectWithMessage("/app/household", "error", parsed.error.issues[0]?.message ?? "Ogiltig inbjudningskod.");
  }

  try {
    await joinHouseholdByCode(user.id, parsed.data.code);
  } catch (error) {
    redirectWithMessage(
      "/app/household",
      "error",
      error instanceof AccessError ? error.message : "Kunde inte gå med i hushållet.",
    );
  }

  revalidateBudgetPaths("/app/household");
  redirectWithMessage("/app/household", "notice", "Du gick med i hushållet.");
}

export async function importHouseholdAction(formData: FormData) {
  const user = await requireUser();
  const returnTo = safeAppPath(String(formData.get("returnTo") ?? ""), "/app/household");
  if (formData.get("confirmImport") !== "yes") {
    redirectWithMessage(returnTo, "error", "Bekräfta att du vill ersätta hushållets data.");
  }
  const expectedHouseholdId = formData.get("expectedHouseholdId");
  if (typeof expectedHouseholdId !== "string" || !expectedHouseholdId) {
    redirectWithMessage(returnTo, "error", "Ladda om sidan och kontrollera hushållet innan du importerar.");
  }

  try {
    const jsonText = String(formData.get("jsonText") ?? "").trim();
    const file = formData.get("jsonFile");
    const problem = backupInputError(jsonText, file instanceof File ? file.size : 0);
    if (problem) throw new AccessError(problem);
    const rawJson = jsonText || (file instanceof File ? (await file.text()).trim() : "");
    if (!rawJson) {
      throw new AccessError("Lägg till JSON-text eller välj en JSON-fil.");
    }

    await importHouseholdDataForUser(user.id, expectedHouseholdId, rawJson);
  } catch (error) {
    // Neither input fragments nor internal database errors belong in redirect URLs.
    if (error instanceof SyntaxError || error instanceof ZodError) {
      redirectWithMessage(returnTo, "error", "Kontrollera att filen är en giltig JSON-backup från Budgetkompis.");
    }
    redirectWithMessage(
      returnTo,
      "error",
      error instanceof AccessError ? error.message : "Importen misslyckades. Försök igen.",
    );
  }

  revalidateBudgetPaths(returnTo);
  redirectWithMessage(returnTo, "notice", "Importen är klar.");
}
