"use server";

import bcrypt from "bcryptjs";
import { AuthError } from "next-auth";

import { safeAppPath } from "@/lib/app-path";
import { signIn, signOut } from "@/lib/auth";
import { loginSchema, registerSchema } from "@/lib/validations";
import { AccessError } from "@/server/services/access";
import { registerUser } from "@/server/services/households";

import { redirectWithMessage } from "./shared";

// Return only the message and invite on a retry. The identity fields stay in
// the mounted form and the browser clears the uncontrolled password field.
export type AuthFormState = { error?: string; inviteCode?: string };

export async function loginAction(_: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const returnTo = safeAppPath(String(formData.get("returnTo") ?? ""));
  const invite = new URL(returnTo, "http://localhost").searchParams.get("invite");
  const inviteCode = invite && invite.length <= 32 ? invite : undefined;
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });

  if (!parsed.success) {
    return { inviteCode, error: parsed.error.issues[0]?.message ?? "Ogiltig inloggning." };
  }

  try {
    await signIn("credentials", {
      email: parsed.data.email,
      password: parsed.data.password,
      redirectTo: returnTo,
    });
  } catch (error) {
    if (error instanceof AuthError) {
      return { inviteCode, error: "Fel e-postadress eller lösenord." };
    }

    throw error;
  }
  return {};
}

export async function registerAction(_: AuthFormState, formData: FormData): Promise<AuthFormState> {
  const inviteCode = formData.get("inviteCode") ?? undefined;
  const invite = registerSchema.shape.inviteCode.safeParse(inviteCode);
  const parsed = registerSchema.safeParse({
    name: formData.get("name"),
    email: formData.get("email"),
    password: formData.get("password"),
    inviteCode,
  });

  if (!parsed.success) {
    return {
      inviteCode: invite.success ? invite.data : undefined,
      error: parsed.error.issues[0]?.message ?? "Kunde inte skapa konto.",
    };
  }

  try {
    // Hash before opening a transaction so the database never waits on bcrypt.
    const passwordHash = await bcrypt.hash(parsed.data.password, 12);
    await registerUser({
      name: parsed.data.name,
      email: parsed.data.email,
      passwordHash,
      inviteCode: parsed.data.inviteCode,
    });
  } catch (error) {
    return {
      inviteCode: parsed.data.inviteCode,
      error: error instanceof AccessError ? error.message : "Kunde inte skapa konto. Försök igen.",
    };
  }

  try {
    await signIn("credentials", {
      email: parsed.data.email,
      password: parsed.data.password,
      redirectTo: "/app",
    });
  } catch (error) {
    if (error instanceof AuthError) {
      redirectWithMessage("/login", "error", "Kontot har skapats. Logga in för att fortsätta.");
    }
    throw error;
  }
  return {};
}

export async function logoutAction() {
  await signOut({
    redirectTo: "/login",
  });
}
