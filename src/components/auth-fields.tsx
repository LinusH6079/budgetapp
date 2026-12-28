"use client";

import { Eye, EyeOff } from "lucide-react";
import { useState } from "react";

// Keep only the identity fields while retrying the same form. Never put
// personal data in redirect URLs or retain the password in React state.
export function IdentityFields({ isRegister }: { isRegister: boolean }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  return (
    <>
      {isRegister && (
        <label className="block">
          <span className="mb-2 block text-sm font-medium">Namn</span>
          <input
            name="name"
            autoComplete="name"
            minLength={2}
            placeholder="Ditt namn"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
      )}
      <label className="block">
        <span className="mb-2 block text-sm font-medium">E-post</span>
        <input
          name="email"
          type="email"
          autoComplete={isRegister ? "email" : "username"}
          autoCapitalize="none"
          spellCheck={false}
          placeholder="du@exempel.se"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </label>
    </>
  );
}

export function PasswordField({ isRegister }: { isRegister: boolean }) {
  const [visible, setVisible] = useState(false);
  const Icon = visible ? EyeOff : Eye;
  const label = visible ? "Dölj lösenord" : "Visa lösenord";

  return (
    <div>
      <label htmlFor="password" className="mb-2 block text-sm font-medium">Lösenord</label>
      <div className="relative">
        <input
          id="password"
          name="password"
          type={visible ? "text" : "password"}
          className="!pr-14"
          autoComplete={isRegister ? "new-password" : "current-password"}
          minLength={isRegister ? 8 : undefined}
          maxLength={isRegister ? 72 : undefined}
          onInput={isRegister ? (event) => {
            const field = event.currentTarget;
            field.setCustomValidity(new TextEncoder().encode(field.value).length > 72
              ? "Lösenordet är för långt. Bokstäver som å, ä och ö samt emoji tar mer plats." : "");
          } : undefined}
          aria-describedby={isRegister ? "password-hint" : undefined}
          required
        />
        <button
          type="button"
          className="absolute inset-y-0 right-1 my-auto inline-flex h-11 w-11 items-center justify-center rounded-xl text-[var(--color-muted)] hover:text-white"
          aria-label={label}
          title={label}
          onClick={() => setVisible((value) => !value)}
        >
          <Icon className="h-[18px] w-[18px]" aria-hidden />
        </button>
      </div>
      {isRegister ? <p id="password-hint" className="mt-1.5 text-[13px] text-[var(--color-muted)]">8–72 tecken</p> : null}
    </div>
  );
}
