"use client";

import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";

import { Brand } from "@/components/brand";
import { FormStatusButton } from "@/components/form-status-button";
import { IdentityFields, PasswordField } from "@/components/auth-fields";
import type { AuthFormState } from "@/server/actions/auth-actions";

type AuthFormProps = {
  mode: "login" | "register";
  action: (state: AuthFormState, formData: FormData) => Promise<AuthFormState>;
  inviteCode?: string;
  error?: string;
};

export function AuthForm({ mode, action, inviteCode, error: initialError }: AuthFormProps) {
  const [state, submit] = useActionState(action, { inviteCode, error: initialError });
  const { error, inviteCode: invite = "" } = state;
  const [draftCode, setDraftCode] = useState(invite);
  const alert = useRef<HTMLDivElement>(null);
  const isRegister = mode === "register";
  const linkCode = isRegister ? draftCode.trim().toUpperCase() : invite;
  const query = linkCode ? "?invite=" + encodeURIComponent(linkCode) : "";

  // A phone can still be scrolled to the submit button after a failed attempt.
  // Focus the result even when a second attempt returns the same message.
  useEffect(() => {
    if (state.error) alert.current?.focus();
  }, [state]);

  return (
    <div className="app-panel w-full max-w-md px-5 py-6 sm:p-8">
      <div className="mb-6">
        <Brand />
        <h1 className="mt-7 text-3xl font-semibold tracking-[-0.04em]">
          {isRegister ? "Skapa konto" : "Logga in"}
        </h1>
        <p className="muted mt-2">
          {isRegister
            ? "Planera vardagsutgifter och sparmål tillsammans. Ett hushåll har plats för två."
            : invite
              ? "Logga in för att bekräfta inbjudan till hushållet."
              : "Fortsätt till hushållets gemensamma budget."}
        </p>
      </div>

      {error ? (
        <div ref={alert} tabIndex={-1} role="alert" className="mb-5 rounded-xl border border-[var(--color-danger)]/20 bg-[var(--color-danger-soft)] px-4 py-3 text-sm text-[var(--color-danger)]">
          {error}
        </div>
      ) : null}

      <form action={submit} className="space-y-4">
        <IdentityFields key={mode} isRegister={isRegister} />
        <PasswordField key={error} isRegister={isRegister} />

        {isRegister ? (
          <label className="block">
            <span className="mb-2 block text-sm font-medium">Inbjudningskod <span className="text-[var(--color-muted)]">(valfritt)</span></span>
            <input
              key={invite}
              name="inviteCode"
              placeholder="Om du har fått en kod"
              maxLength={32}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              defaultValue={invite}
              onChange={(event) => setDraftCode(event.target.value)}
            />
            <span className="mt-1.5 block text-[13px] text-[var(--color-muted)]">
              Med en kod går du direkt med i det befintliga hushållet.
            </span>
          </label>
        ) : null}

        {!isRegister ? <input type="hidden" name="returnTo" value={invite ? "/app/household" + query : "/app"} /> : null}

        <FormStatusButton
          className="action-primary w-full"
          pendingLabel={isRegister ? "Skapar konto..." : "Loggar in..."}
        >
          {isRegister ? "Skapa konto" : "Logga in"}
        </FormStatusButton>
      </form>

      <p className="muted mt-5 text-center">
        {isRegister ? "Har du redan konto?" : "Saknar du konto?"}{" "}
        <Link
          href={(isRegister ? "/login" : "/register") + query}
          prefetch={false}
          className="font-semibold text-[var(--color-mint)] underline-offset-4 hover:underline"
        >
          {isRegister ? "Logga in" : "Registrera dig"}
        </Link>
      </p>
    </div>
  );
}
