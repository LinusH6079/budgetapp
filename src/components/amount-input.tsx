"use client";

import type { ComponentProps } from "react";

import { parseCurrencyInput, parseInterestRate } from "@/lib/money";

type AmountInputProps = Omit<ComponentProps<"input">, "type" | "inputMode" | "onChange"> & {
  positive?: boolean;
  interestRate?: boolean;
};

// Use the same parsing rules as the server. Native form validation keeps the
// dialog, the other values and the user's focus when a number needs correction.
export function AmountInput({ positive, interestRate, ...props }: AmountInputProps) {
  return (
    <input
      {...props}
      inputMode="decimal"
      onChange={({ currentTarget: field }) => {
        let message = "";
        try {
          const value = interestRate ? parseInterestRate(field.value) : parseCurrencyInput(field.value);
          if (field.required && !field.value.trim()) message = "Fyll i ett värde.";
          else if (positive && !value) message = "Beloppet måste vara större än 0.";
        } catch (error) {
          message = error instanceof Error ? error.message : "Kontrollera beloppet.";
        }
        field.setCustomValidity(message);
      }}
    />
  );
}
